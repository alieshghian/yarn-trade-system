namespace TextilePricingApp.Models;

public sealed record FabricWeftZone(int Picks, decimal Density);

public sealed record FabricWeftDesign(decimal? FixedDensity, int? TotalPicks, IReadOnlyList<FabricWeftZone> Zones, int? FixedTotalPicks = null)
{
    public const int MaximumZones = 5;
    public const int MaximumPicks = 4_000_000;
    public const int MaximumYarns = 8;
    public bool Variable => TotalPicks.HasValue;

    public const string MissingCatalogTotalPicks = "تعداد کل پود نقشه را در تعریف این پارچه وارد کنید.";
    public int? PlanTotalPicks => Variable ? TotalPicks : FixedTotalPicks;

    public string? ValidationError(bool requireFixedTotalPicks = false)
    {
        if (Zones is null) return "زون‌های طرح معتبر نیستند.";
        if (!Variable)
        {
            if (Zones.Count != 0 || !ValidDensity(FixedDensity ?? 0)) return "تراکم ثابت معتبر را وارد کنید.";
            if (FixedTotalPicks.HasValue && FixedTotalPicks is not (>= 1 and <= MaximumPicks))
                return "تعداد کل پود نقشه خارج از محدودهٔ مجاز است.";
            return requireFixedTotalPicks && FixedTotalPicks is null ? MissingCatalogTotalPicks : null;
        }
        if (FixedTotalPicks.HasValue) return "اطلاعات طرح پود معتبر نیست.";
        if (Zones.Count > MaximumZones) return "هر طرح تراکم متغیر حداکثر ۵ زون دارد.";
        if (FixedDensity.HasValue || TotalPicks is not (> 0 and <= MaximumPicks) ||
            Zones.Count < 1 ||
            Zones.Any(zone => zone is null || zone.Picks < 1 || !ValidDensity(zone.Density)))
            return "تعداد پود طرح، تعداد زون‌ها و تراکم و تعداد پود هر زون را کامل کنید.";
        return Zones.Sum(zone => (long)zone.Picks) == TotalPicks
            ? null : "جمع تعداد پود زون‌ها باید دقیقاً با تعداد کل پود طرح برابر باشد.";
    }

    public decimal? VariableAverageDensity() =>
        Variable && ValidationError() is null
            ? TotalPicks!.Value / Zones.Sum(zone => zone.Picks / zone.Density)
            : null;

    public static bool ValidDensity(decimal density) => density is >= 0.005m and <= 2000m;

    public static bool WithinTolerance(decimal actual, decimal nominal, int tolerance) =>
        ValidDensity(actual) && Math.Abs(actual - nominal) <= nominal * tolerance / 100;
}

public sealed class FabricWeftZoneInput
{
    public int? CyclePicks { get; set; }

    [Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionDecimalBinder))]
    public decimal Density { get; set; }
}

public sealed record ProductionWeftPattern(decimal LengthCm, decimal RepetitionsPerMeter, decimal EffectiveDensity);

public sealed record ProductionWeftZoneYarnUsage(int Picks, decimal Grams, decimal WasteGrams);
public sealed record ProductionWeftZoneUsage(int CyclePicks, int CompleteCycles, IReadOnlyList<ProductionWeftZoneYarnUsage?> Yarns);
