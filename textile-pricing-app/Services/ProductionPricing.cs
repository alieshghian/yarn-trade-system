using System.Globalization;
using System.Text.Json;
using TextilePricingApp.Models;

namespace TextilePricingApp.Services;

public sealed record ProductionPricingVersion(int DraftId, int Version, string Status, ProductionAnalysisInput Input,
    ProductionEstimate? Estimate, ProductionTrialInput? TrialInput, ProductionTrialResult? Trial);

public sealed record ProductionPricingRow(string Key, string Label, string MaterialName, int? MaterialId,
    decimal? Quantity, string Unit, decimal UnitPrice, bool Required, bool IsProduction, int? ExistingComponentId = null,
    IReadOnlyList<MaterialItem>? Choices = null, bool QuantityIsDerived = false, long? RepeatCount = null,
    decimal? WasteQuantity = null, decimal? DollarUnitPrice = null);

public sealed record ProductionPricingSheet(ProductionPricingVersion Version, IReadOnlyList<ProductionPricingRow> Rows,
    AnalysisRuleContext Context, decimal WarpDensity, decimal WeftDensity);
public sealed record TemporaryPricingProduct(int DraftId, string Code, string Name, string Group, string Status);

public sealed partial class ProductionAnalysisRepository
{
    private const string PricingVersions = """
        FROM ProductionProducts p
        JOIN ProductionAnalysisVersions v ON v.ProductId=p.Id
        LEFT JOIN ProductionConsumptionTrials t ON t.Id=(
            SELECT MAX(test.Id) FROM ProductionConsumptionTrials test WHERE test.VersionId=v.Id)
        WHERE v.Version=(
            SELECT MAX(last.Version) FROM ProductionAnalysisVersions last WHERE last.ProductId=p.Id)
        """;
    private const string PricingStatus = """
        CASE WHEN t.Id IS NOT NULL THEN 'قطعی · راستی‌آزمایی‌شده'
             WHEN v.WorkflowStatus='Estimated' THEN 'تخمینی' ELSE 'آنالیز قدیمی' END
        """;

    public IReadOnlyDictionary<int, string> PricingStatuses()
    {
        using var db = Open();
        using var command = Command(db, null, $"SELECT p.LegacyRecipeId, {PricingStatus} {PricingVersions} AND p.LegacyRecipeId IS NOT NULL");
        using var reader = command.ExecuteReader();
        var result = new Dictionary<int, string>();
        while (reader.Read()) result[reader.GetInt32(0)] = reader.GetString(1);
        return result;
    }

    public ProductionPricingVersion? LatestPricingVersion(int productId)
        => ReadPricingVersion("p.LegacyRecipeId=$product", productId);

    public ProductionPricingVersion? TemporaryPricingVersion(int draftId)
        => ReadPricingVersion("p.Id=$product AND " + TemporaryPricingFilter, draftId);

    private const string TemporaryPricingFilter =
        "p.LegacyRecipeId IS NULL AND json_extract(v.InputJson,'$.TemporaryCode')=1";

    private ProductionPricingVersion? ReadPricingVersion(string filter, int id)
    {
        using var db = Open();
        using var command = Command(db, null, $"""
            SELECT p.Id, v.Version, {PricingStatus}, v.InputJson, v.EstimateJson, t.InputJson, t.ResultJson
            {PricingVersions} AND {filter} ORDER BY v.Id DESC LIMIT 1
            """, ("$product", id));
        using var reader = command.ExecuteReader();
        if (!reader.Read()) return null;
        var input = JsonSerializer.Deserialize<ProductionAnalysisInput>(reader.GetString(3));
        return input is null ? null : new(reader.GetInt32(0), reader.GetInt32(1), reader.GetString(2), input,
            reader.IsDBNull(4) ? null : JsonSerializer.Deserialize<ProductionEstimate>(reader.GetString(4)),
            reader.IsDBNull(5) ? null : JsonSerializer.Deserialize<ProductionTrialInput>(reader.GetString(5)),
            reader.IsDBNull(6) ? null : JsonSerializer.Deserialize<ProductionTrialResult>(reader.GetString(6)));
    }

    public IReadOnlyList<TemporaryPricingProduct> TemporaryPricingProducts(string? query)
    {
        using var db = Open();
        using var command = Command(db, null, $"""
            SELECT p.Id,p.Code,COALESCE(json_extract(v.InputJson,'$.TemporaryDescription'), ''),
                   COALESCE(json_extract(v.InputJson,'$.Group'), ''), {PricingStatus}
            {PricingVersions} AND {TemporaryPricingFilter} ORDER BY v.Id DESC
            """);
        using var reader = command.ExecuteReader();
        var term = CatalogGrid.NormalizeFabricText(query ?? "");
        var products = new List<TemporaryPricingProduct>();
        while (reader.Read() && products.Count < 300)
        {
            var product = new TemporaryPricingProduct(reader.GetInt32(0), reader.GetString(1), reader.GetString(2), reader.GetString(3), reader.GetString(4));
            if (CatalogGrid.NormalizeFabricText($"{product.Code} {product.Name} {product.Group} موقت {product.Status}").Contains(term, StringComparison.Ordinal))
                products.Add(product);
        }
        return products;
    }

    internal IReadOnlyList<(string Key, ProductComponent Component)> TemporaryPricingComponents(int draftId)
    {
        using var db = Open();
        using var command = Command(db, null, """
            SELECT Id,RuleKey,MaterialId,Quantity FROM ProductionTemporaryPricing WHERE DraftId=$draft
            """, ("$draft", draftId));
        using var reader = command.ExecuteReader();
        var components = new List<(string, ProductComponent)>();
        while (reader.Read())
            components.Add((reader.GetString(1), new() { Id = reader.GetInt32(0), MaterialId = reader.GetInt32(2),
                Quantity = decimal.Parse(reader.GetString(3), CultureInfo.InvariantCulture) }));
        return components;
    }

    public bool SaveTemporaryPricing(int draftId, int version, IReadOnlyList<AnalysisRuleComponentSaveItem> components)
    {
        using var db = Open();
        using var transaction = db.BeginTransaction(deferred: false);
        using var current = Command(db, transaction, $"SELECT v.Version {PricingVersions} AND p.Id=$draft AND {TemporaryPricingFilter}", ("$draft", draftId));
        if (current.ExecuteScalar() is not long savedVersion || savedVersion != version) return false;
        using var clear = Command(db, transaction, "DELETE FROM ProductionTemporaryPricing WHERE DraftId=$draft", ("$draft", draftId));
        clear.ExecuteNonQuery();
        foreach (var component in components)
        {
            using var insert = Command(db, transaction, """
                INSERT INTO ProductionTemporaryPricing(DraftId,RuleKey,MaterialId,Quantity)
                VALUES ($draft,$key,$material,$quantity)
                """, ("$draft", draftId), ("$key", component.RowKey), ("$material", component.MaterialId),
                ("$quantity", component.StoredQuantity.ToString(CultureInfo.InvariantCulture)));
            insert.ExecuteNonQuery();
        }
        transaction.Commit();
        return true;
    }
}

public sealed class ProductionPricing(ProductionAnalysisRepository production, ProductAnalysisRuleEngine rules,
    MaterialRepository materials, IConfiguration configuration)
{
    public bool Manages(ProductRecipe product) => Enabled && product.ProductType != ProductType.Commercial;
    private bool Enabled => configuration.GetValue<bool>("Features:ProductionAnalysis");
    public IReadOnlyDictionary<int, string> Statuses() => Enabled ? production.PricingStatuses() : new Dictionary<int, string>();

    public static string Status(ProductRecipe product, IReadOnlyDictionary<int, string> statuses) =>
        Status(product.Id, product.Components.Count > 0 || product.KnitMetersPerKg is null && product.GramPerMeter > 0, statuses);

    public static string Status(int productId, bool hasHistoricalAnalysis, IReadOnlyDictionary<int, string> statuses) =>
        statuses.GetValueOrDefault(productId) ?? (hasHistoricalAnalysis ? "آنالیز قدیمی" : "بدون آنالیز تولید");

    public static decimal BillableWeftDensity(decimal density) => density % 1m == 0.5m
        ? density : decimal.Round(density, 0, MidpointRounding.AwayFromZero);

    public ProductionPricingSheet? Read(ProductRecipe product)
    {
        if (!Manages(product) || production.LatestPricingVersion(product.Id) is not { } version) return null;
        return BuildSheet(product, version);
    }

    public ProductionPricingSheet? ReadTemporary(int draftId)
    {
        if (!Enabled || production.TemporaryPricingVersion(draftId) is not { } version ||
            version.Estimate is null && version.Input.KnittedGsm is null) return null;
        var source = version.Input;
        var saved = production.TemporaryPricingComponents(draftId);
        var product = new ProductRecipe
        {
            Code = source.Code,
            Name = source.TemporaryDescription ?? source.Description,
            ProductType = source.ProductType,
            ProductStatus = ProductStatus.SemiFinished,
            DyeType = source.DyeType ?? ProductionColor.Colored,
            Components = saved.Select(item => item.Component).ToList()
        };
        return BuildSheet(product, version, saved.ToDictionary(item => item.Key, item => item.Component.Id));
    }

    private ProductionPricingSheet? BuildSheet(ProductRecipe product, ProductionPricingVersion version,
        IReadOnlyDictionary<string, int>? storedMappings = null)
    {
        var input = version.Input;
        var estimate = version.Estimate;
        var knitted = input.KnittedGsm.HasValue;
        if (version.Status == "آنالیز قدیمی" && estimate is null && !knitted) return null;
        var layer = product.ProductType == ProductType.Laminated || product.LayerType == "دولایه" ? "دولایه" : "تک لایه";
        var weight = version.Trial?.FabricGramsPerMeter ?? estimate?.GramsPerMeter ??
            (input.KnitMetersPerKg is > 0 ? 1000 / input.KnitMetersPerKg.Value : product.GramPerMeter);
        var design = input.WeftDesign ?? product.WeftDesign;
        var density = BillableWeftDensity(version.Trial?.ActualEffectiveDensity ?? estimate?.WeftPattern?.EffectiveDensity ??
            design?.VariableAverageDensity() ?? input.WeftPerCm);
        var type = ProductionColor.Supports(input.ProductType) ? input.ProductType : product.ProductType;
        var color = ProductionColor.ForPricing(type, product.Name,
            string.IsNullOrWhiteSpace(input.DyeType) ? product.DyeType : input.DyeType, product.CatalogDyeType);
        var faceWeight = layer == "دولایه" && product.FaceGramPerMeter > 0 ? product.FaceGramPerMeter : weight;
        var context = new AnalysisRuleContext(product.Id, type, product.ProductStatus, layer, color,
            input.Beams.Count switch { 2 => "دوچله", 3 => "سه‌چله", _ => "تک چله" },
            input.Weft.Select(step => step.YarnId).Distinct().Count(), weight, faceWeight, product.LiningGramPerMeter,
            product.BrushingMode, knitted ? 0 : input.Beams.Count);
        var materialLookup = materials.GetAll().ToDictionary(item => item.Id);
        var yarns = production.Yarns();
        var rows = new List<ProductionPricingRow>();
        if (knitted)
        {
            var wasteRate = input.KnitWastePercent / 100m;
            AddYarn("knit-under", "نخ زیر", input.KnitUnderYarnId, input.KnitUnderGrams, input.KnitUnderGrams * wasteRate);
            AddYarn("knit-face", "نخ رو", input.KnitFaceYarnId, input.KnitFaceGrams, input.KnitFaceGrams * wasteRate);
        }
        else
        {
            var weftLines = estimate?.Lines.Where(line => line.Field == "Weft").ToArray() ?? [];
            var verifiedWeights = MeasuredWeft(version, weftLines);
            AddYarnTotals("weft", "پود", input.Weft.Select((step, index) => (
                step.YarnId,
                Grams: verifiedWeights.GetValueOrDefault(index).Grams ?? weftLines.ElementAtOrDefault(index)?.Grams,
                WasteGrams: verifiedWeights.GetValueOrDefault(index).WasteGrams ?? weftLines.ElementAtOrDefault(index)?.PlannedWasteGrams,
                Repeats: design?.Variable == true ? step.ZoneRepeats.Sum(repeat => (long)(repeat ?? 0)) : step.Repeat ?? 0)));

            var warpLines = input.Beams.SelectMany(beam =>
            {
                var lines = estimate?.Lines.Where(line => line.Field == beam.Slot.ToString()).ToArray() ?? [];
                return beam.Steps.Select((step, index) => (step.YarnId, Grams: lines.ElementAtOrDefault(index)?.Grams,
                    WasteGrams: lines.ElementAtOrDefault(index)?.PlannedWasteGrams, Repeats: (long)(step.Repeat ?? 1)));
            });
            AddYarnTotals("warp", "تار", warpLines);
        }
        var ruleRows = rules.Evaluate(context, product.Components, storedMappings).Rows;
        foreach (var row in ruleRows)
        {
            var definition = row.Definition;
            var matched = row.MatchedComponent;
            var choices = row.AllowedMaterials.Where(item => MatchesOperation(definition.Key, item, knitted)).ToArray();
            var choice = choices.FirstOrDefault(item => item.Id == matched?.MaterialId) ??
                choices.FirstOrDefault(item => item.Name == matched?.MaterialName);
            if (choice is null && definition.IsRequired && row.Suggestions.Count == 1)
                choice = choices.FirstOrDefault(item => item.Id == row.Suggestions[0].Material.Id);
            if (choice is null && definition.Key == "packaging")
            {
                var preferredName = knitted ? "بسته بندی استری" : "بسته بندی";
                var priced = choices.Where(item => Price(item) > 0);
                choice = priced.FirstOrDefault(item => CatalogGrid.NormalizeFabricText(item.Name) == preferredName)
                    ?? priced.FirstOrDefault();
            }
            var stored = matched?.Quantity;
            var quantity = definition.Key switch
            {
                "weaving-fee" => density,
                "airo" or "packaging" => 1m,
                "dyeing" => knitted ? 1m : faceWeight / 1000m,
                "lining" when product.LiningGramPerMeter > 0 && choice?.MeasurementUnit == "کیلوگرم" => product.LiningGramPerMeter / 1000m,
                "warping-service" => WarpQuantity(0),
                "warping-service-1" => WarpQuantity(0),
                "warping-service-2" => WarpQuantity(1),
                "warping-service-3" => WarpQuantity(2),
                _ when definition.RowType == AnalysisRowType.Service && definition.IsRequired =>
                    choice?.MeasurementUnit == "کیلوگرم" && !knitted ? weight / 1000m : 1m,
                _ => stored
            };
            rows.Add(new(definition.Key, definition.Title, choice?.Name ?? "", choice?.Id, quantity,
                definition.Key is "airo" or "packaging" ? "متر" : choice?.MeasurementUnit ?? "",
                Price(choice), definition.IsRequired, false, matched?.Id, choices,
                definition.Key is "airo" or "packaging" || definition.RowType == AnalysisRowType.Service && definition.IsRequired ||
                definition.Key == "lining" && product.LiningGramPerMeter > 0,
                DollarUnitPrice: SourceDollarPrice(choice)));
        }
        return new(version, rows, context, estimate?.ReedWarpDensity ?? 0, density);

        decimal? WarpQuantity(int index) => index < input.Beams.Count ? estimate?.Lines
            .Where(line => line.Field == input.Beams[index].Slot.ToString()).Sum(line => line.Grams) / 1000m : null;

        void AddYarnTotals(string prefix, string label, IEnumerable<(int? YarnId, decimal? Grams, decimal? WasteGrams, long Repeats)> lines)
        {
            var groups = lines.GroupBy(line => line.YarnId);
            var number = 0;
            foreach (var group in groups)
            {
                number++;
                decimal? grams = group.All(line => line.Grams.HasValue) ? group.Sum(line => line.Grams) : null;
                decimal? waste = group.All(line => line.WasteGrams.HasValue) ? group.Sum(line => line.WasteGrams) : null;
                AddYarn($"{prefix}-{number}", $"{label} {number}", group.Key, grams, waste, group.Sum(line => line.Repeats));
            }
        }

        void AddYarn(string key, string label, int? yarnId, decimal? grams, decimal? wasteGrams, long? repeats = null)
        {
            if (knitted && yarnId is null) return;
            var yarn = yarns.GetValueOrDefault(yarnId ?? 0);
            var material = materialLookup.GetValueOrDefault(yarn?.MaterialId ?? 0);
            rows.Add(new(key, label, material?.Name ?? yarn?.Name ?? "", material?.Id, grams / 1000m,
                "کیلوگرم", Price(material), true, true, RepeatCount: repeats, WasteQuantity: wasteGrams / 1000m,
                DollarUnitPrice: SourceDollarPrice(material)));
        }
    }

    public static decimal? SourceDollarPrice(MaterialItem? material) => material?.Unit == "دلار" ? material.Price : null;

    public static string? FormatDollarPrice(decimal? price) => price?.ToString("#,0.######", CultureInfo.InvariantCulture);

    public static decimal? DerivedQuantity(ProductionPricingSheet sheet, ProductionPricingRow row, MaterialItem? material) =>
        row.Key switch
        {
            "weaving-fee" or "dyeing" or "warping-service" or "warping-service-1" or "warping-service-2" or "warping-service-3" or "airo" or "packaging" => row.Quantity,
            "lining" => material?.MeasurementUnit == "کیلوگرم" ? sheet.Context.LiningGramPerMeter / 1000m : row.Quantity,
            _ => material?.MeasurementUnit == "کیلوگرم" && !sheet.Version.Input.KnittedGsm.HasValue
                ? sheet.Context.GramPerMeter / 1000m : 1m
        };

    private static bool MatchesOperation(string key, MaterialItem material, bool knitted)
    {
        var name = CatalogGrid.NormalizeFabricText(material.Name);
        bool Includes(string word) => name.Contains(word, StringComparison.Ordinal);
        var service = material.Kind.Trim() is "خدمت" or "خدمات";
        var lining = Includes("استر");
        var weaving = Includes("بافت");
        var finishing = Includes("تکمیل") || Includes("فینیش");
        return key switch
        {
            "warping-service" or "warping-service-1" or "warping-service-2" or "warping-service-3" =>
                service && name.Replace(" ", "").Contains("چلهکشی", StringComparison.Ordinal),
            "weaving-fee" => service && weaving && !lining,
            "lining-weaving-fee" => service && weaving && lining,
            "finishing" => service && finishing && !weaving && !Includes("رنگرزی") && knitted == lining,
            "dyeing" => service && Includes("رنگرزی") && !weaving && (knitted || !lining),
            "lamination-service" => service && Includes("لمینت"),
            "brushing" => service && Includes("خار"),
            "airo" => service && (Includes("ایرو") || Includes("اتو") || Includes("پرس")) && !finishing && !weaving,
            "packaging" => (Includes("بسته") || Includes("کارتن") || Includes("لفاف")) && (knitted || !lining),
            _ => true
        };
    }

    internal static decimal Price(MaterialItem? item) => item is null ? 0 : item.RialPrice > 0 ? item.RialPrice : item.Price;

    private static Dictionary<int, (decimal? Grams, decimal? WasteGrams)> MeasuredWeft(ProductionPricingVersion version, ProductionEstimateLine[] lines)
    {
        var measured = new Dictionary<int, (decimal?, decimal?)>();
        if (version.TrialInput is not { ActualMeters: > 0 } trial || version.Trial is null) return measured;
        var feeds = trial.Feeds.ToDictionary(feed => feed.Stage);
        foreach (var pack in version.Trial.Packs)
        {
            var stages = trial.Feeds.Where(feed => feeds.GetValueOrDefault(feed.Feed)?.Pack == pack.Pack)
                .Select(feed => feed.Stage - 1).Where(index => index >= 0 && index < lines.Length).ToArray();
            var planned = stages.Sum(index => lines[index].Grams + lines[index].PlannedWasteGrams);
            if (planned <= 0) continue;
            foreach (var index in stages)
            {
                var share = (lines[index].Grams + lines[index].PlannedWasteGrams) / planned;
                measured[index] = ((pack.ConsumedGrams - pack.WasteGrams) / trial.ActualMeters * share,
                    pack.WasteGrams / trial.ActualMeters * share);
            }
        }
        return measured;
    }
}
