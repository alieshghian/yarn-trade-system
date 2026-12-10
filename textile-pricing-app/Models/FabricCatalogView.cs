namespace TextilePricingApp.Models;

public sealed record FabricCatalogView(IReadOnlyList<ProductGroup> Groups, IReadOnlyList<ProductTypeOption> ProductTypes,
    int UserId, bool CanEdit, bool Picker, bool RequireFixedPlanPicks = false)
{
    public const string CircularKnitGroup = "آستری";
    public const ProductType CircularKnitProductType = ProductType.Lining;
    public const ProductStatus CircularKnitStatus = ProductStatus.SemiFinished;
    public const decimal MinimumKnitMetersPerKg = 0.001m;
    public const decimal DefaultKnitFinishedWidthCm = 160m;
    public const decimal KnitWeightTolerance = 0.05m;
    public const string KnitWeightError = "اختلاف وزن واقعی و وزن اسمی گردباف بیش از ۵٪ است. متراژ و عرض پارچه را بررسی کنید.";

    public const string KnitCodePattern = "[0-9۰-۹٠-٩]{3}";
    public const string WovenCodePattern = "[0-9۰-۹٠-٩]{4}[0۰٠](?:[A-Za-z][0-9۰-۹٠-٩]{2})?";
    public const string KnitCodeError = "کد گردباف باید دقیقاً سه رقم و بدون حرف باشد. نمونه: ۱۲۵.";
    public const string WovenCodeError = "کد تاری‌پودی باید چهار رقم و سپس صفر داشته باشد. بعد از صفر می‌توانید یک حرف انگلیسی و دو رقم وارد کنید. نمونه: 21520 یا 21520K01.";

    public static string? NewCodeError(string code, bool knit) =>
        System.Text.RegularExpressions.Regex.IsMatch(code, @"\A" + (knit ? KnitCodePattern : WovenCodePattern) + @"\z")
            ? null : knit ? KnitCodeError : WovenCodeError;

    public static decimal? KnitActualGsm(decimal? metersPerKg, decimal? finishedWidthCm) =>
        finishedWidthCm is >= 0.001m and <= 2000m && KnitGramsPerMeter(metersPerKg) is decimal linear
            ? linear / (finishedWidthCm.Value / 100m) : null;

    public static decimal KnitNominalGsm(decimal actualGsm) =>
        Math.Round(actualGsm / 5m, MidpointRounding.AwayFromZero) * 5m;

    public static bool KnitWeightMatches(decimal actualGsm, decimal nominalGsm) =>
        nominalGsm > 0 && Math.Abs(actualGsm - nominalGsm) <= nominalGsm * KnitWeightTolerance;

    private static readonly System.Text.RegularExpressions.Regex FabricNameSuffix = new(
        @" · (?:[0-9]+ گرم|تراکم (?:متغیر )?[0-9]+(?:\.[0-9]+)?)$", System.Text.RegularExpressions.RegexOptions.CultureInvariant);

    public static string FabricShortName(string name) => FabricNameSuffix.Replace(name.Trim(), "");

    public static string FabricFullName(string name, decimal? knittedGsm, FabricWeftDesign? design, decimal legacyDensity = 0)
    {
        var shortName = FabricShortName(name);
        if (knittedGsm is decimal nominal) return FormattableString.Invariant($"{shortName} · {nominal:0} گرم");
        if (design?.VariableAverageDensity() is decimal density)
            return FormattableString.Invariant($"{shortName} · تراکم متغیر {density:0.###}");
        var fixedDensity = design?.FixedDensity ?? legacyDensity;
        return FabricWeftDesign.ValidDensity(fixedDensity)
            ? FormattableString.Invariant($"{shortName} · تراکم {fixedDensity:0.###}") : shortName;
    }



    public static decimal? KnitGramsPerMeter(decimal? metersPerKg) => metersPerKg is >= MinimumKnitMetersPerKg
        ? ProductionAnalysisInput.KnitBasisGrams / metersPerKg.Value : null;

    public static IReadOnlyList<ProductTypeOption> Types { get; } = ProductTypeCatalog.SaveOptions
        .Where(option => Includes(option.Value)).ToArray();

    public static string StatusLabel(ProductType type, ProductStatus status) => type == ProductType.Laminated
        ? "لمینتی" : status == ProductStatus.SemiFinished ? "نیمه‌آماده" : "آماده";

    public static bool Includes(ProductType type) => type != ProductType.Commercial;
}
