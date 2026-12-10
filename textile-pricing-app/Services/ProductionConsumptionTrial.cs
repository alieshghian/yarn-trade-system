using System.Globalization;
using TextilePricingApp.Models;

namespace TextilePricingApp.Services;

public static class ProductionConsumptionTrial
{
    public static ProductionTrialResult Verify(IReadOnlyList<ProductionTrialStage> plan, ProductionTrialInput input,
        IReadOnlyList<FabricWeftZone>? plannedZones = null)
    {
        if (input.TargetMeters is <= 0 or > 100_000 || input.ActualMeters is <= 0 or > 100_000 ||
            input.SampleMeters is <= 0 || input.SampleMeters > input.ActualMeters || input.SampleGrams is <= 0 or > 100_000_000)
            throw new ArgumentException("متراژ هدف و بافته‌شده، طول نمونه و وزن نمونه را بررسی کنید.");
        if (plan.Count == 0 || input.Feeds.Count != plan.Count ||
            !input.Feeds.Select(item => item.Stage).Order().SequenceEqual(plan.Select(stage => stage.Index)))
            throw new ArgumentException("مرحله‌های توزین باید با مرحله‌های همین نسخه برابر باشند.");

        var zones = plannedZones ?? [];
        var zoneChecks = VerifyZoneDensities(zones, input.ZoneDensities);
        var entries = input.Feeds.OrderBy(item => item.Stage).ToDictionary(item => item.Stage);
        var stages = plan.ToDictionary(stage => stage.Index);
        var independent = entries.Values.Where(entry => entry.Stage == entry.Feed).ToDictionary(entry => entry.Stage);
        foreach (var entry in entries.Values)
        {
            if (!independent.TryGetValue(entry.Feed, out var feed) || feed.Stage > entry.Stage ||
                stages[feed.Stage].MaterialId != stages[entry.Stage].MaterialId)
                throw new ArgumentException("تغذیهٔ مشترک فقط برای مرحله‌های همین نخ مجاز است.");
        }

        var allotments = new List<ProductionTrialAllotment>();
        foreach (var feed in independent.Values)
        {
            var stage = stages[feed.Stage];
            if (feed.Bobbins is < 1 or > 500 || feed.NetPerBobbin is < 1 or > 100_000)
                throw new ArgumentException($"برای تغذیهٔ {feed.Stage} تعداد و وزن خالص هر بوبین را وارد کنید.");
            var required = decimal.Ceiling(entries.Values.Where(item => item.Feed == feed.Stage)
                .Sum(item => stages[item.Stage].PlannedGramsPerMeter) * Math.Max(input.TargetMeters, input.ActualMeters));
            var supplied = (long)feed.Bobbins * feed.NetPerBobbin;
            if (supplied < required)
                throw new ArgumentException($"نخ تغذیهٔ {feed.Stage} کافی نیست. حداقل {required:N0} گرم برای متراژ واردشده لازم است.");
            allotments.Add(new(feed.Stage, stage.Yarn, feed.Bobbins, supplied, required));
        }

        foreach (var yarn in independent.Values.GroupBy(feed => stages[feed.Stage].MaterialId))
        {
            if (yarn.Select(feed => feed.NetPerBobbin).Distinct().Skip(1).Any())
                throw new ArgumentException($"وزن خالص هر بوبین «{stages[yarn.First().Stage].Yarn}» در تغذیه‌های مستقل باید برابر باشد.");
        }

        var packs = new List<ProductionTrialPack>();
        foreach (var group in independent.Values.GroupBy(feed => feed.Pack))
        {
            if (!independent.TryGetValue(group.Key, out var pack) || pack.Pack != pack.Stage ||
                group.Any(feed => feed.Stage < pack.Stage || stages[feed.Stage].MaterialId != stages[pack.Stage].MaterialId))
                throw new ArgumentException("بستهٔ مشترک فقط برای تغذیه‌های مستقل همین نخ مجاز است.");
            var count = group.Sum(feed => (long)feed.Bobbins);
            var net = group.Sum(feed => (long)feed.Bobbins * feed.NetPerBobbin);
            if (string.IsNullOrWhiteSpace(pack.PackDescription) || pack.PackDescription.Length > 200 ||
                pack.Tare <= 0 || pack.GrossOut <= pack.Tare || pack.GrossBack < pack.Tare || pack.GrossBack >= pack.GrossOut ||
                pack.ReturnedBobbins != count || pack.GrossOut - (long)pack.Tare != net)
                throw new ArgumentException($"وزن و شمار بوبینِ بستهٔ {pack.Stage} سازگار نیست. گونی و همهٔ بوبین‌ها، از جمله بوبین خالی، باید در برگشت وزن شوند.");
            var consumed = pack.GrossOut - pack.GrossBack;
            if (pack.Waste < 0 || pack.Waste > consumed)
                throw new ArgumentException($"ضایعات بستهٔ {pack.Stage} باید بین صفر و مصرف واقعی باشد.");
            packs.Add(new(pack.Stage, stages[pack.Stage].Yarn, consumed, pack.Waste, count));
        }

        var total = packs.Sum(pack => (long)pack.ConsumedGrams);
        var waste = packs.Sum(pack => (long)pack.WasteGrams);
        return new(decimal.Round(input.SampleGrams / input.SampleMeters, 3),
            decimal.Round(total / input.ActualMeters, 3), decimal.Round(waste / input.ActualMeters, 3),
            decimal.Round(100m * waste / total, 2), allotments, packs)
        {
            ZoneDensityChecks = zoneChecks,
            ActualEffectiveDensity = zoneChecks.Count == 0 ? null : decimal.Round(
                zones.Sum(zone => (decimal)zone.Picks) /
                zones.Select((zone, index) => zone.Picks / zoneChecks[index].Actual).Sum(), 3)
        };
    }

    private static IReadOnlyList<ProductionTrialZoneCheck> VerifyZoneDensities(IReadOnlyList<FabricWeftZone> planned,
        IReadOnlyList<ProductionTrialZoneMeasurement> measured)
    {
        if (measured.All(zone => string.IsNullOrWhiteSpace(zone.Actual))) return [];
        if (measured.Count != planned.Count)
            throw new ArgumentException("تراکم واقعی را برای همهٔ زون‌های همین نقشه وارد کنید.");

        var checks = new List<ProductionTrialZoneCheck>(planned.Count);
        for (var index = 0; index < planned.Count; index++)
        {
            if (!decimal.TryParse(measured[index].Actual, NumberStyles.AllowDecimalPoint,
                    CultureInfo.InvariantCulture, out var actual) || !FabricWeftDesign.ValidDensity(actual))
                throw new ArgumentException($"تراکم واقعی زون {index + 1} را بین ۰٫۰۰۵ تا ۲۰۰۰ وارد کنید.");
            checks.Add(new(index + 1, planned[index].Density, actual));
        }
        return checks;
    }
}
