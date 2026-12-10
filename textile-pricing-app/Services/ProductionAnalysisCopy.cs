using TextilePricingApp.Models;

namespace TextilePricingApp.Services;

public sealed record ProductionCopySource(int Draft, int Version, string Code, string Name);

public sealed partial class ProductionAnalysisRepository
{
    private static readonly Dictionary<string, string> CopyColumns = new() { ["code"] = "Code", ["name"] = "Name" };

    public CatalogGridPage<ProductionCopySource> CopySources(FabricGridRequest query, int target, bool knit, bool variable)
    {
        using var db = Open();
        const string source = """
            (SELECT p.Id, v.Version, p.Code,
                    COALESCE(NULLIF(r.Name,''),json_extract(v.InputJson,'$.Description'),p.Code) AS Name,
                    p.LegacyRecipeId AS RecipeId,
                    json_extract(v.InputJson,'$.KnittedGsm') IS NOT NULL AS IsKnit,
                    json_extract(v.InputJson,'$.WeftDesign.TotalPicks') IS NOT NULL AS IsVariable
             FROM ProductionAnalysisVersions v
             JOIN ProductionProducts p ON p.Id=v.ProductId
             LEFT JOIN ProductRecipes r ON r.Id=p.LegacyRecipeId
             WHERE (v.EstimateJson IS NOT NULL OR (json_extract(v.InputJson,'$.KnittedGsm') > 0
                    AND json_extract(v.InputJson,'$.KnitWastePercent') IS NOT NULL))
               AND COALESCE(trim(r.ProductType),'') <> 'بازرگانی'
               AND COALESCE(json_extract(v.InputJson,'$.ProductType'),-1) <> 0
               AND v.Version=(SELECT MAX(latest.Version) FROM ProductionAnalysisVersions latest WHERE latest.ProductId=p.Id))
            """;
        // The three values are typed numeric literals (integers and booleans).
        var filter = FormattableString.Invariant($"COALESCE(RecipeId,0)<>{target} AND IsKnit={(knit ? 1 : 0)} AND IsVariable={(variable ? 1 : 0)}");
        return CatalogGrid.Query(db, query, CopyColumns, source, filter, "Id,Version,Code,Name",
            row => new ProductionCopySource(row.GetInt32(0), row.GetInt32(1), row.GetString(2), row.GetString(3)));
    }

    public static bool CopySpecifications(ProductionAnalysisInput destination, ProductionAnalysisInput source)
    {
        if (destination.ExistingProductId == source.ExistingProductId ||
            destination.KnittedGsm.HasValue != source.KnittedGsm.HasValue) return false;
        if (destination.KnittedGsm.HasValue)
        {
            destination.KnitUnderYarnId = source.KnitUnderYarnId;
            destination.KnitFaceYarnId = source.KnitFaceYarnId;
            destination.KnitUnderGrams = source.KnitUnderGrams;
            destination.KnitFaceGrams = source.KnitFaceGrams;
            destination.KnitWastePercent = source.KnitWastePercent;
            return true;
        }

        if ((destination.WeftDesign?.Variable == true) != (source.WeftDesign?.Variable == true)) return false;
        if (destination.WeftDesign?.Variable == true &&
            !destination.WeftDesign.Zones.Select(zone => zone.Picks)
                .SequenceEqual(source.WeftDesign!.Zones.Select(zone => zone.Picks))) return false;

        destination.ReedCm = source.ReedCm;
        destination.WeftPerCm = source.WeftPerCm;
        destination.PickExtraCm = source.PickExtraCm;
        destination.StartPick = source.StartPick;
        destination.WarpExtraPercent = source.WarpExtraPercent;
        destination.WeftStageCount = source.Weft.Count;
        if (destination.WeftDesign?.Variable != true)
            destination.WeftPlanPickCount ??= source.WeftPlanPickCount;
        var picks = source.Weft.Sum(step => (long)(step.Repeat ?? 0));
        destination.WeftPickCount = destination.WeftDesign?.Variable == true ? null :
            source.WeftPickCount ?? (picks is > 0 and <= FabricWeftDesign.MaximumPicks ? (int)picks : null);
        destination.Beams = source.Beams;
        destination.Weft = source.Weft;
        destination.WeftZones = source.WeftZones.Select((zone, index) => new FabricWeftZoneInput
        {
            Density = zone.Density,
            CyclePicks = zone.CyclePicks ?? source.Weft.Sum(step => step.ZoneRepeats.ElementAtOrDefault(index) ?? 0)
        }).ToList();
        destination.LameUsages = source.LameUsages.ToDictionary(
            usage => usage.Key, usage => new ProductionLameUsage { EstimatedGrams = usage.Value.EstimatedGrams });
        return true;
    }
}
