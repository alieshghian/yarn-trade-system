using System.Text.RegularExpressions;

namespace TextilePricingApp.Models;

public enum ProductStatus
{
    ReadyForSale,
    SemiFinished
}

public enum ProductType
{
    Commercial,
    WeavingAndFinishing,
    Lining,
    Laminated,
    LegacyProduction,
    Dyeing
}

public static class ProductionColor
{
    public const string Colored = "رنگی";
    public const string Dyed = "رنگشو";
    public const string White = "سفید";

    public static bool Supports(ProductType type) => type is ProductType.WeavingAndFinishing
        or ProductType.Lining or ProductType.Laminated or ProductType.Dyeing;

    public static bool RequiresDyeing(ProductType type, string? color) =>
        color?.Trim() == Dyed || color?.Contains("رنگرزی", StringComparison.Ordinal) == true ||
        (type == ProductType.Dyeing && string.IsNullOrWhiteSpace(color));

    public static string Normalize(ProductType type, string? color) =>
        type == ProductType.Lining && color?.Trim() == White ? White :
        Supports(type) && RequiresDyeing(type, color) ? Dyed : Colored;

    public static string? FromProductName(string? name)
    {
        if (string.IsNullOrWhiteSpace(name)) return null;
        var dyed = Regex.IsMatch(name, @"(?<![\p{L}\p{M}])رنگ[\s\u200c\u200d]*شو(?![\p{L}\p{M}])");
        var colored = Regex.IsMatch(name, @"(?<![\p{L}\p{M}])رنگ[یيى](?![\p{L}\p{M}])");
        if (dyed == colored) return null;
        return dyed ? Dyed : Colored;
    }

    public static string ForPricing(ProductType type, string? name, string? recordedColor, string? catalogColor = null) =>
        Normalize(type, catalogColor ?? (type == ProductType.Lining && recordedColor == White
            ? White : FromProductName(name) ?? recordedColor));

    public static ProductType Family(ProductType type) =>
        type is ProductType.Lining or ProductType.Laminated ? type : ProductType.WeavingAndFinishing;

    public static string Selection(ProductType type, string? color) =>
        Normalize(type, color) switch
        {
            White => "LiningWhite",
            Dyed => $"{Family(type)}Dyed",
            _ => Family(type).ToString()
        };

    public static string Label(ProductType type, string? color) => Supports(type)
        ? Options.First(option => option.Value == Selection(type, color)).Label
        : ProductTypeCatalog.Label(type);

    public static string FabricCatalogLabel(string selection)
    {
        if (!TryParseSelection(selection, out var family, out var color))
            return ProductTypeCatalog.Label(ProductType.LegacyProduction);
        return family == ProductType.Lining ? Label(family, color) : color == Dyed ? "رنگ‌شو" : Colored;
    }

    public static bool TryParseSelection(string? value, out ProductType type, out string color)
    {
        if (value == "LiningWhite")
        {
            type = ProductType.Lining;
            color = White;
            return true;
        }

        var dyed = value?.EndsWith("Dyed", StringComparison.Ordinal) == true;
        type = ProductType.LegacyProduction;
        color = dyed ? Dyed : Colored;
        return value is not null && Options.Any(option => option.Value == value) &&
            Enum.TryParse(dyed ? value[..^4] : value, out type);
    }

    public static IReadOnlyList<(string Value, string Label)> Options { get; } =
        new[] { ProductType.WeavingAndFinishing, ProductType.Lining, ProductType.Laminated }
            .SelectMany(type => (type == ProductType.Lining ? new[] { Colored, White, Dyed } : [Colored, Dyed])
                .Select(color => (Selection(type, color), $"{ProductTypeCatalog.Label(type)} {(color == Dyed ? "رنگرزی" : color)}")))
            .ToArray();
}

public sealed record ProductTypeOption(ProductType Value, string Label);

public static class ProductTypeCatalog
{
    public static IReadOnlyList<ProductTypeOption> SaveOptions { get; } =
    [
        new(ProductType.Commercial, "بازرگانی"),
        new(ProductType.WeavingAndFinishing, "بافت و تکمیل"),
        new(ProductType.Lining, "آستری"),
        new(ProductType.Laminated, "لمینتی"),
        new(ProductType.Dyeing, "رنگرزی")
    ];

    public static string Label(ProductType value) => value switch
    {
        ProductType.Commercial => "بازرگانی",
        ProductType.WeavingAndFinishing => "بافت و تکمیل",
        ProductType.Lining => "آستری",
        ProductType.Laminated => "لمینتی",
        ProductType.Dyeing => "رنگرزی",
        ProductType.LegacyProduction => "نوع قدیمی تعیین‌نشده",
        _ => "نوع نامعتبر"
    };

    public static ProductType FromStorage(string? value) => value?.Trim() switch
    {
        "بازرگانی" => ProductType.Commercial,
        "بافت و تکمیل" => ProductType.WeavingAndFinishing,
        "آستری" => ProductType.Lining,
        "لمینتی" => ProductType.Laminated,
        "رنگرزی" => ProductType.Dyeing,
        "تولیدی" => ProductType.LegacyProduction,
        _ => ProductType.LegacyProduction
    };

    public static string ToStorage(ProductType value) => value switch
    {
        ProductType.Commercial => "بازرگانی",
        ProductType.WeavingAndFinishing => "بافت و تکمیل",
        ProductType.Lining => "آستری",
        ProductType.Laminated => "لمینتی",
        ProductType.Dyeing => "رنگرزی",
        _ => throw new InvalidOperationException("نوع قدیمی یا نامعتبر محصول قابل ذخیره نیست.")
    };

    public static bool CanSave(ProductType value) => value is
        ProductType.Commercial or
        ProductType.WeavingAndFinishing or
        ProductType.Lining or
        ProductType.Laminated or ProductType.Dyeing;
}

public sealed record ProductStatusOption(ProductStatus Value, string Label);

public static class ProductStatusCatalog
{
    public static IReadOnlyList<ProductStatusOption> Options { get; } =
    [
        new(ProductStatus.ReadyForSale, "آماده فروش"),
        new(ProductStatus.SemiFinished, "نیمه‌آماده")
    ];
}

public enum ProductRuleGroup
{
    Unknown,
    Commercial,
    WeavingAndFinishing,
    Lining,
    Laminated
}

public enum AnalysisRowType
{
    Material,
    Service,
    Packaging,
    Transport
}

public enum AnalysisSelectionScope
{
    MaterialsOrSemiFinished,
    YarnOrSemiFinished,
    SemiFinishedOnly,
    ServicesOnly,
    PackagingOnly
}

public enum ExpectedAnalysisRowStatus
{
    Completed,
    Incomplete,
    Missing
}

public sealed record AnalysisRuleContext(
    int ProductId,
    ProductType ProductType,
    ProductStatus ProductStatus,
    string LayerType,
    string DyeType,
    string ChainType,
    decimal WeftCount,
    decimal GramPerMeter,
    decimal FaceGramPerMeter,
    decimal LiningGramPerMeter,
    string BrushingMode, int? ProductionBeamCount = null);

public sealed record AnalysisRuleRowDefinition(
    string Key,
    string Title,
    bool IsRequired,
    AnalysisRowType RowType,
    AnalysisSelectionScope SelectionScope,
    int AllowedCount,
    IReadOnlyList<string> SuggestedKeywords);

public sealed record MaterialSuggestion(
    MaterialItem Material,
    int Rank);

public sealed record AnalysisRuleRowEvaluation(
    AnalysisRuleRowDefinition Definition,
    ExpectedAnalysisRowStatus Status,
    ProductComponent? MatchedComponent,
    IReadOnlyList<MaterialSuggestion> Suggestions,
    IReadOnlyList<MaterialItem> AllowedMaterials);

public sealed class AnalysisRuleComponentInput
{
    public string RowKey { get; set; } = "";
    public int? ExistingComponentId { get; set; }
    public int? MaterialId { get; set; }
    public decimal Quantity { get; set; }
    public string Notes { get; set; } = "";
}

public sealed record AnalysisRuleComponentSaveItem(
    string RowKey,
    int? ExistingComponentId,
    int MaterialId,
    string MaterialName,
    decimal StoredQuantity,
    string Notes);

public sealed record AnalysisRuleResult(
    AnalysisRuleContext Context,
    ProductRuleGroup Group,
    IReadOnlyList<AnalysisRuleRowEvaluation> Rows,
    IReadOnlyList<ProductComponent> UnmatchedComponents,
    IReadOnlyList<string> Warnings);

public static class AnalysisRuleLabels
{
    public static string Group(ProductRuleGroup value) => value switch
    {
        ProductRuleGroup.Commercial => "بازرگانی",
        ProductRuleGroup.WeavingAndFinishing => "بافت و تکمیل",
        ProductRuleGroup.Lining => "آستری",
        ProductRuleGroup.Laminated => "لمینتی",
        _ => "بدون قاعده"
    };

    public static string RowType(AnalysisRowType value) => value switch
    {
        AnalysisRowType.Material => "ماده / کالا",
        AnalysisRowType.Service => "خدمت",
        AnalysisRowType.Packaging => "بسته‌بندی",
        AnalysisRowType.Transport => "حمل",
        _ => value.ToString()
    };

    public static string SelectionScope(AnalysisSelectionScope value) => value switch
    {
        AnalysisSelectionScope.MaterialsOrSemiFinished => "مواد اولیه / کالای نیمه‌آماده",
        AnalysisSelectionScope.YarnOrSemiFinished => "نخ / مواد اولیه مجاز / کالای نیمه‌آماده",
        AnalysisSelectionScope.SemiFinishedOnly => "فقط کالای نیمه‌آماده",
        AnalysisSelectionScope.ServicesOnly => "فقط خدمات",
        AnalysisSelectionScope.PackagingOnly => "فقط اقلام مرتبط با بسته‌بندی",
        _ => value.ToString()
    };

    public static string Status(ExpectedAnalysisRowStatus value) => value switch
    {
        ExpectedAnalysisRowStatus.Completed => "تکمیل‌شده",
        ExpectedAnalysisRowStatus.Incomplete => "ناقص",
        ExpectedAnalysisRowStatus.Missing => "مفقود",
        _ => value.ToString()
    };
}
