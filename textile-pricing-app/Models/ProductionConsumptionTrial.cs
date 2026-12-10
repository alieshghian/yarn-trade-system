using System.Globalization;

namespace TextilePricingApp.Models;

public sealed record ProductionWorkbenchRow(int Id, int? DraftId, int? Version, int? RecipeId, string Code, string Name,
    string Status, string EstimatedWeight, string ActualWeight, string Difference, bool IsLatest, string AnalysisNumber, int? BomDigitIndex = null, bool StandardBomCode = false)
{
    public const string LegacyNumberPrefix = "L-";

    public static string? DisplayNumber(int? draftId, int? legacyRecipeId) =>
        draftId?.ToString(CultureInfo.InvariantCulture) ?? (legacyRecipeId is int id
            ? LegacyNumberPrefix + id.ToString(CultureInfo.InvariantCulture)
            : null);
}
public sealed record ProductionTrialStage(int Index, int MaterialId, string Yarn, int Repeat, decimal PlannedGramsPerMeter);
public sealed record ProductionTrialContext(int DraftId, int VersionId, int Version, string Code, string Status,
    IReadOnlyList<ProductionTrialStage> Stages, IReadOnlyList<ProductionTrialHistoryRow> History)
{
    public IReadOnlyList<FabricWeftZone> PlannedZones { get; init; } = [];
}
public sealed record ProductionTrialHistoryRow(int Id, int Version, string RecordedAt, string RecordedBy,
    ProductionTrialInput Input, ProductionTrialResult Result);

public sealed class ProductionTrialInput
{
    public int VersionId { get; set; }
    public string RequestKey { get; set; } = "";
    [Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionDecimalBinder))]
    public decimal TargetMeters { get; set; }
    [Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionDecimalBinder))]
    public decimal ActualMeters { get; set; }
    [Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionDecimalBinder))]
    public decimal SampleMeters { get; set; }
    public int SampleGrams { get; set; }
    public List<ProductionTrialFeed> Feeds { get; set; } = [];
    public List<ProductionTrialZoneMeasurement> ZoneDensities { get; set; } = [];
}

public sealed class ProductionTrialZoneMeasurement
{
    public string? Actual { get; set; }
}

public sealed class ProductionTrialFeed
{
    public int Stage { get; set; }
    public int Feed { get; set; }
    public int Pack { get; set; }
    public int Bobbins { get; set; }
    public int NetPerBobbin { get; set; }
    public string PackDescription { get; set; } = "";
    public int GrossOut { get; set; }
    public int GrossBack { get; set; }
    public int Tare { get; set; }
    public int ReturnedBobbins { get; set; }
    public int Waste { get; set; }
}

public sealed record ProductionTrialAllotment(int Feed, string Yarn, int Bobbins, long SuppliedGrams, decimal RequiredGrams);
public sealed record ProductionTrialPack(int Pack, string Yarn, int ConsumedGrams, int WasteGrams, long RequiredBobbins);
public sealed record ProductionTrialResult(decimal FabricGramsPerMeter, decimal ConsumedGramsPerMeter, decimal WasteGramsPerMeter,
    decimal WastePercent, IReadOnlyList<ProductionTrialAllotment> Allotments, IReadOnlyList<ProductionTrialPack> Packs)
{
    public IReadOnlyList<ProductionTrialZoneCheck> ZoneDensityChecks { get; init; } = [];
    public decimal? ActualEffectiveDensity { get; init; }
}

public sealed record ProductionTrialZoneCheck(int Zone, decimal Planned, decimal Actual)
{
    public decimal Difference => Actual - Planned;
}
