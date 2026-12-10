using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using TextilePricingApp.Models;

namespace TextilePricingApp.Services;

public sealed record ProductionHistorySample(int DraftId, int? RecipeId, ProductionAnalysisInput Input, ProductionEstimate Estimate);
public sealed record LegacyYarnConsumption(int RecipeId, string Code, int MaterialId, decimal Grams);
public sealed record ProductionQualityIssue(string Message, bool Blocking, int[]? YarnIds = null,
    bool ConfirmLowWeft = false, bool? Weft = null)
{
    public bool Affects(ProductionEstimateLine line) =>
        YarnIds?.Contains(line.YarnId) == true && (Weft is null || Weft == (line.Field == "Weft"));
}
public sealed record ProductionLengthSuggestion(decimal Value, int Samples);
public sealed record ProductionQualityReview(IReadOnlyList<ProductionQualityIssue> Issues,
    ProductionLengthSuggestion? WarpExtra, ProductionLengthSuggestion? PickExtra, IReadOnlyList<string>? LegacyReferences = null)
{
    public bool Blocked => Issues.Any(issue => issue.Blocking);

    public string? LowWeftConfirmation
    {
        get
        {
            var warnings = Issues.Where(issue => issue.ConfirmLowWeft).Select(issue => issue.Message).Order(StringComparer.Ordinal).ToArray();
            return warnings.Length == 0 ? null : Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(string.Join("\n", warnings))));
        }
    }
}

public static class ProductionAnalysisQuality
{
    public const int MinimumYarnGrams = 20;
    public const decimal UnusualFabricGrams = 1000;
    public const decimal MaximumFabricGrams = 1200;
    private const int MinimumSamples = 3;

    public static bool CanLearnFrom(ProductionEstimate estimate) =>
        !estimate.NeedsConfirmation && estimate.GramsPerMeter is > 0 and <= UnusualFabricGrams &&
        estimate.YarnGramsWithWastePerMeter <= MaximumFabricGrams;

    public static ProductionQualityReview Review(ProductionAnalysisInput input, ProductionEstimate? estimate,
        IReadOnlyDictionary<int, ProductionYarn> yarns, IReadOnlyList<ProductionHistorySample> history,
        IReadOnlyList<LegacyYarnConsumption>? legacyHistory = null, int lowWeftWarningGrams = MinimumYarnGrams,
        int fixedYarnMinimumGrams = MinimumYarnGrams)
    {
        var comparable = history.Where(sample =>
            sample.DraftId != input.DraftProductId &&
            (!input.ExistingProductId.HasValue || sample.RecipeId != input.ExistingProductId) &&
            sample.Input.ProductType == input.ProductType &&
            Near(sample.Input.ReedCm, input.ReedCm, 0.15m)).ToArray();

        var density = estimate?.WeftPattern?.EffectiveDensity ?? input.WeftPerCm;
        var weftHistory = comparable.Where(sample => Near(sample.Estimate.WeftPattern?.EffectiveDensity ?? sample.Input.WeftPerCm, density, 0.20m)).ToArray();
        var warpHistory = comparable.Where(sample => sample.Input.Beams.Count == input.Beams.Count).ToArray();

        var pickExtra = Suggest(weftHistory, input.Weft.Select(step => step.YarnId),
            sample => sample.Weft.Select(step => step.YarnId), sample => sample.PickExtraCm, yarns);
        var warpExtra = Suggest(warpHistory, input.Beams.SelectMany(beam => beam.Steps).Select(step => step.YarnId),
            sample => sample.Beams.SelectMany(beam => beam.Steps).Select(step => step.YarnId), sample => sample.WarpExtraPercent, yarns);

        var issues = new List<ProductionQualityIssue>();
        if (estimate is null) return new(issues, warpExtra, pickExtra);
        if (estimate.GramsPerMeter >= MaximumFabricGrams)
            issues.Add(new($"وزن یک متر پارچه {Grams(estimate.GramsPerMeter)} گرم است. ثبت از ۱٬۲۰۰ گرم به بالا مجاز نیست. سرنخ، تراکم پود، عرض شانه و نمرهٔ نخ را بررسی کنید.", true));
        else if (estimate.GramsPerMeter > UnusualFabricGrams)
            issues.Add(new($"وزن یک متر پارچه {Grams(estimate.GramsPerMeter)} گرم است. بیش از ۱٬۰۰۰ گرم غیرمعمول است.", false));

        if (estimate.YarnGramsWithWastePerMeter > MaximumFabricGrams && estimate.GramsPerMeter < MaximumFabricGrams)
            issues.Add(new($"جمع مصرف تار و پود با ضایعات {Grams(estimate.YarnGramsWithWastePerMeter)} گرم است و از سقف ۱٬۲۰۰ گرم بیشتر است.", true));

        foreach (var yarnGroup in estimate.Lines.GroupBy(line => Material(line.YarnId, yarns)))
        {
            var name = yarns.GetValueOrDefault(yarnGroup.First().YarnId)?.Name ?? yarnGroup.Key.ToString(CultureInfo.InvariantCulture);
            var total = yarnGroup.Sum(line => line.Grams);
            var variableWeft = input.WeftDesign?.Variable == true && yarnGroup.All(line => line.Field == "Weft");
            if (variableWeft && lowWeftWarningGrams > 0 && total <= lowWeftWarningGrams)
            {
                issues.Add(new($"مصرف پود «{name}» در یک متر {Grams(total)} گرم است. این مقدار در محدودهٔ کم‌مصرف ({Grams(lowWeftWarningGrams)} گرم یا کمتر) است.",
                    false, yarnGroup.Select(line => line.YarnId).Distinct().ToArray(), ConfirmLowWeft: true, Weft: true));
                continue;
            }
            var minimum = input.KnittedGsm.HasValue || input.WeftDesign?.Variable == true ? MinimumYarnGrams : fixedYarnMinimumGrams;
            if (total < minimum && !variableWeft)
            {
                issues.Add(new($"مصرف «{name}» در یک متر {Grams(total)} گرم است و به حداقل {Grams(minimum)} گرم نمی‌رسد. تعداد سرنخ، تکرار یا نمرهٔ نخ را بررسی کنید.", true,
                    yarnGroup.Select(line => line.YarnId).Distinct().ToArray()));
                continue;
            }

            foreach (var role in yarnGroup.GroupBy(line => line.Field == "Weft"))
            {
                var grams = role.Sum(line => line.Grams);
                var meters = role.Sum(line => line.Meters);
                var roleMeters = estimate.Lines.Where(line => (line.Field == "Weft") == role.Key).Sum(line => line.Meters);
                var share = roleMeters > 0 ? meters / roleMeters : 0;
                var references = role.Key ? weftHistory : warpHistory;

                var values = ComparableConsumption(references, yarns, role.Key, yarnGroup.Key, share);
                if (values.Length < MinimumSamples || grams >= values.Min() / 2 && grams <= values.Max() * 1.5m)
                    continue;
                var roleLabel = role.Key ? "پود" : "تار";
                issues.Add(new($"مصرف «{name}» در {roleLabel} {Grams(grams)} گرم است. در {Grams(values.Length)} آنالیز قابل‌مقایسه، بازهٔ ثبت‌شده {Grams(values.Min())} تا {Grams(values.Max())} گرم بوده است.", true,
                    role.Select(line => line.YarnId).Distinct().ToArray(), Weft: role.Key));
            }
        }

        var legacyReferences = new List<string>();
        foreach (var group in estimate.Lines.GroupBy(line => Material(line.YarnId, yarns)))
        {
            var references = (legacyHistory ?? []).Where(sample => sample.MaterialId == group.Key && sample.RecipeId != input.ExistingProductId).ToArray();
            if (references.Length == 0) continue;
            var low = references.Min(item => item.Grams);
            var high = references.Max(item => item.Grams);
            var grams = group.Sum(line => line.Grams);
            var name = yarns.GetValueOrDefault(group.First().YarnId)?.Name ?? group.Key.ToString(CultureInfo.InvariantCulture);
            var observed = low == high ? Grams(low) : $"{Grams(low)} تا {Grams(high)}";
            legacyReferences.Add($"«{name}» در {Grams(references.Length)} آنالیز قیمت‌دهی، {observed} گرم در هر متر مصرف داشته است.");
            if (references.Length >= MinimumSamples && grams > high * 2)
                issues.Add(new($"مصرف «{name}» {Grams(grams)} گرم است و بیش از دو برابر بیشترین مصرف ثبت‌شده در سابقهٔ قیمت‌دهی است. نمرهٔ نخ و مقدار استفاده در الگو را بررسی کنید.", true,
                    group.Select(line => line.YarnId).Distinct().ToArray()));
        }

        return new(issues, warpExtra, pickExtra, legacyReferences);
    }

    private static decimal[] ComparableConsumption(ProductionHistorySample[] references,
        IReadOnlyDictionary<int, ProductionYarn> yarns, bool weft, int material, decimal share)
    {
        var values = new List<decimal>();
        foreach (var sample in references)
        {
            var role = sample.Estimate.Lines.Where(line => (line.Field == "Weft") == weft).ToArray();
            var meters = role.Sum(line => line.Meters);
            if (meters <= 0) continue;
            var matching = role.Where(line => Material(line.YarnId, yarns) == material).ToArray();
            if (Math.Abs(matching.Sum(line => line.Meters) / meters - share) > 0.15m) continue;
            var grams = matching.Sum(line => line.Grams);
            if (grams >= MinimumYarnGrams) values.Add(grams);
        }
        return values.ToArray();
    }

    private static ProductionLengthSuggestion? Suggest(ProductionHistorySample[] history, IEnumerable<int?> currentYarns,
        Func<ProductionAnalysisInput, IEnumerable<int?>> getYarns, Func<ProductionAnalysisInput, decimal> getValue,
        IReadOnlyDictionary<int, ProductionYarn> yarns)
    {
        var current = currentYarns.ToArray();
        if (current.Length == 0 || current.Any(id => !id.HasValue)) return null;
        var signature = current.Select(id => Material(id!.Value, yarns)).ToHashSet();
        var values = history.Where(sample => signature.SetEquals(getYarns(sample.Input)
            .Where(id => id.HasValue).Select(id => Material(id!.Value, yarns))))
            .Select(sample => getValue(sample.Input)).Order().ToArray();
        if (values.Length < MinimumSamples) return null;
        var median = (values[(values.Length - 1) / 2] + values[values.Length / 2]) / 2;
        return new(decimal.Round(median, 2, MidpointRounding.AwayFromZero), values.Length);
    }

    internal static int Material(int yarnId, IReadOnlyDictionary<int, ProductionYarn> yarns) =>
        yarns.GetValueOrDefault(yarnId)?.MaterialId ?? yarnId;

    private static bool Near(decimal reference, decimal input, decimal tolerance) =>
        reference > 0 && input > 0 && Math.Abs(reference - input) <= reference * tolerance;

    private static string Grams(decimal value)
    {
        var formatted = value.ToString("#,0.##", CultureInfo.GetCultureInfo("fa-IR"));
        return new string(formatted.Select(character => character is >= '0' and <= '9'
            ? (char)('۰' + character - '0')
            : character).ToArray());
    }
}
