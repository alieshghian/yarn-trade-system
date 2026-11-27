using TextilePricingApp.Models;

namespace TextilePricingApp.Services;

public static class ProductionEstimator
{
    public const decimal MaximumWidthDifferenceCm = 15;

    public static string? WidthConflict(decimal reedWidth, decimal rawWidth)
    {
        if (reedWidth <= 0 || rawWidth <= 0) return null;
        if (rawWidth > reedWidth) return "عرض خام نمی‌تواند از عرض شانه بیشتر باشد.";
        return reedWidth - rawWidth > MaximumWidthDifferenceCm
            ? "اختلاف عرض شانه و عرض خام نباید از ۱۵ سانتی‌متر بیشتر باشد."
            : null;
    }

    public static decimal? SuggestedWeftWastePercent(decimal reedWidth, decimal extraLength) =>
        reedWidth is > 0 and <= 2000 && extraLength is >= 0 and <= 3000
            ? decimal.Round(extraLength * 100 / (reedWidth + extraLength), 3, MidpointRounding.AwayFromZero)
            : null;

    public static decimal EffectiveWeftWastePercent(ProductionAnalysisInput input) =>
        input.UseSuggestedWeftWaste
            ? SuggestedWeftWastePercent(input.ReedCm, input.PickExtraCm) ?? 0
            : input.WeftWastePercent;

    public static decimal Tex(YarnCountSystem system, decimal count, int plies, bool singlePly)
    {
        if (count is < 0.000001m or > 1_000_000 || plies is < 1 or > 100)
        {
            throw new ArgumentOutOfRangeException(nameof(count), "نمره یا تعداد لا معتبر نیست.");
        }

        var tex = system switch
        {
            YarnCountSystem.Denier => count / 9,
            YarnCountSystem.Dtex => count / 10,
            YarnCountSystem.Tex => count,
            YarnCountSystem.Nm => 1000 / count,
            YarnCountSystem.Ne => 590.541247m / count,
            _ => throw new ArgumentOutOfRangeException(nameof(system), "سیستم نمره‌گذاری معتبر نیست.")
        };
        return singlePly ? tex * plies : tex;
    }

    public static ProductionEstimateResult Calculate(ProductionAnalysisInput input, IReadOnlyDictionary<int, ProductionYarn> yarns)
    {
        var errors = new Dictionary<string, string>();
        void Check(string field, bool valid, string message)
        {
            if (!valid)
            {
                errors.TryAdd("Input." + field, message);
            }
        }

        Check(nameof(input.ReedCm), input.ReedCm is > 0 and <= 2000, "عرض شانه باید مثبت و حداکثر ۲۰۰۰ سانتی‌متر باشد.");
        Check(nameof(input.RawWidthCm), input.RawWidthCm >= 0.000001m, "عرض خام باید مثبت باشد.");
        if (WidthConflict(input.ReedCm, input.RawWidthCm) is { } widthError)
            Check(nameof(input.RawWidthCm), false, widthError);
        Check(nameof(input.WeftPerCm), input.WeftPerCm is >= 0.005m and <= 2000, "تراکم پود باید دست‌کم یک پود در الگوی یک‌متری ایجاد کند.");
        Check(nameof(input.PickExtraCm), input.PickExtraCm is >= 0 and <= 3000, "اضافه‌طول پود معتبر نیست.");
        Check(nameof(input.WarpExtraPercent), Percent(input.WarpExtraPercent), "اضافه‌طول تار باید بین صفر تا صد باشد.");
        Check(nameof(input.WarpWastePercent), Percent(input.WarpWastePercent), "ضایعات برنامه‌ریزی‌شدهٔ تار باید بین صفر تا صد باشد.");
        var weftWastePercent = EffectiveWeftWastePercent(input);
        Check(nameof(input.WeftWastePercent), Percent(weftWastePercent), "ضایعات برنامه‌ریزی‌شدهٔ پود باید بین صفر تا صد باشد.");
        Check(nameof(input.CycleCapacity), input.CycleCapacity is >= 1 and <= 12, "ظرفیت پود باید بین ۱ و ۱۲ باشد.");
        var slots = input.Beams.Select(beam => beam.Slot).ToHashSet();
        var validSlots = input.Beams.Count == 1 && slots.SetEquals([ProductionBeamSlot.Single]) ||
            input.Beams.Count == 2 && slots.SetEquals([ProductionBeamSlot.Upper, ProductionBeamSlot.Lower]) ||
            input.Beams.Count == 3 && slots.SetEquals([ProductionBeamSlot.Upper, ProductionBeamSlot.Lower, ProductionBeamSlot.Third]);
        Check(nameof(input.Beams), validSlots, "تعداد یا ترتیب چله‌ها معتبر نیست.");

        for (var i = 0; i < input.Beams.Count; i++)
        {
            var beam = input.Beams[i];
            var field = $"Beams[{i}]";
            Check(field + ".Ends", beam.Ends is > 0 and <= 4_000_000, "تعداد سرنخ این چله معتبر نیست.");
            Check(field + ".Steps", beam.Steps.Count is > 0 and <= 120, "حداقل یک مرحله برای این چله وارد کنید.");
            var automatic = AutomaticSingleYarn(beam);
            var period = beam.Steps.Sum(step => (long)(step.Repeat ?? 0));
            var distinct = ProductionYarnMass.CountTypes(beam, yarns);
            Check(field + ".Allocation", Enum.IsDefined(beam.Allocation), "روش تخصیص سرنخ معتبر نیست.");
            Check(field + ".YarnTypes", beam.YarnTypes is null || beam.YarnTypes == distinct && distinct is >= 1 and <= 120,
                "تعداد نوع نخ باید با نخ‌های متفاوت انتخاب‌شده برابر باشد.");
            if (!automatic)
                Check(field + ".Ends", beam.Allocation == WarpAllocation.Exact ? period == beam.Ends : period <= (beam.Ends ?? 0),
                    beam.Allocation == WarpAllocation.Exact ? "جمع سرنخ نخ‌ها باید با تعداد سرنخ چله برابر باشد." : "طول الگو از تعداد سرنخ این چله بیشتر است.");
            if (beam.Allocation == WarpAllocation.Exact)
                Check(field + ".Steps", distinct == beam.Steps.Count, "در روش سرنخ دقیق، هر نخ را فقط یک بار وارد کنید.");
            for (var j = 0; j < beam.Steps.Count; j++)
            {
                var step = beam.Steps[j];
                var stepField = $"{field}.Steps[{j}]";
                Check(stepField + ".YarnId", step.YarnId is int id && yarns.ContainsKey(id), step.YarnId < 0 ? "مشخصات فنی نخ انتخاب‌شده باید تأیید شود." : "نخ معتبر و تأییدشده انتخاب کنید.");
                Check(stepField + ".Repeat", automatic || step.Repeat is > 0 and <= 4_000_000, "تعداد سرنخ یا تکرار باید مثبت باشد.");
                Check(stepField + ".ExtraPercent", Percent(step.ExtraPercent), "اضافه‌طول این نخ باید بین صفر تا صد باشد.");
            }
        }

        var cycle = input.Weft.Sum(step => (long)(step.Repeat ?? 0));
        Check(nameof(input.Weft), input.Weft.Count > 0 && cycle > 0 && cycle <= input.CycleCapacity, "مجموع تکرارهای پود از ظرفیت دستگاه بیشتر است یا خالی است.");
        Check(nameof(input.StartPick), input.StartPick > 0 && input.StartPick <= cycle, "نقطهٔ شروع خارج از سیکل پود است.");
        for (var i = 0; i < input.Weft.Count; i++)
        {
            var step = input.Weft[i];
            Check($"Weft[{i}].YarnId", step.YarnId is int id && yarns.ContainsKey(id), step.YarnId < 0 ? "مشخصات فنی نخ انتخاب‌شده باید تأیید شود." : "نخ معتبر و تأییدشده انتخاب کنید.");
            Check($"Weft[{i}].Repeat", step.Repeat is > 0 and <= 12, "تعداد تکرار پود معتبر نیست.");
        }

        if (errors.Count > 0)
        {
            return new(null, errors);
        }

        var lines = new List<ProductionEstimateLine>();
        foreach (var beam in input.Beams)
        {
            var automatic = AutomaticSingleYarn(beam);
            var period = automatic ? 1 : beam.Steps.Sum(step => step.Repeat!.Value);
            var (loops, remainder) = Math.DivRem(beam.Ends!.Value, period);
            foreach (var step in beam.Steps)
            {
                var quantity = automatic ? 1 : step.Repeat!.Value;
                var partial = Math.Min(remainder, quantity);
                remainder -= partial;
                var ends = loops * quantity + partial;
                var meters = ends * (1 + (input.WarpExtraPercent + step.ExtraPercent) / 100);
                lines.Add(Line(beam.Slot.ToString(), step.YarnId!.Value, ends, meters, input.WarpWastePercent, yarns));
            }
        }

        var sequence = input.Weft.SelectMany((step, index) => Enumerable.Repeat(index, step.Repeat!.Value)).ToArray();
        var picks = (int)decimal.Round(input.WeftPerCm * 100, 0, MidpointRounding.AwayFromZero);
        var (cycles, remaining) = Math.DivRem(picks, sequence.Length);
        var stepPicks = input.Weft.Select(step => cycles * step.Repeat!.Value).ToArray();
        for (var i = 0; i < remaining; i++)
        {
            stepPicks[sequence[(input.StartPick - 1 + i) % sequence.Length]]++;
        }

        var pickLength = input.ReedCm + input.PickExtraCm;
        for (var i = 0; i < input.Weft.Count; i++)
        {
            lines.Add(Line("Weft", input.Weft[i].YarnId!.Value, stepPicks[i], stepPicks[i] * pickLength / 100, weftWastePercent, yarns));
        }

        var grams = lines.Sum(line => line.Grams);
        var densities = input.Beams.Select(beam => new ProductionBeamDensity(beam.Slot.ToString(), beam.Ends!.Value,
            beam.Ends.Value / input.ReedCm, beam.Ends.Value / input.RawWidthCm)).ToArray();
        var totalEnds = input.Beams.Sum(beam => beam.Ends!.Value);
        var density = totalEnds / input.RawWidthCm;
        return new(new(density, pickLength, grams, grams / (input.RawWidthCm / 100),
            lines.Sum(line => line.PlannedWasteGrams), lines, totalEnds / input.ReedCm, densities,
            lines.Any(line => line.NeedsConfirmation)), errors);
    }

    private static bool AutomaticSingleYarn(ProductionBeamInput beam) => beam.YarnTypes == 1 && beam.Steps.Count == 1;
    private static bool Percent(decimal value) => value is >= 0 and <= 100;

    private static ProductionEstimateLine Line(string field, int yarnId, int count, decimal meters, decimal wastePercent,
        IReadOnlyDictionary<int, ProductionYarn> yarns)
    {
        var yarn = yarns[yarnId];
        var grams = meters * Tex(yarn.CountSystem, yarn.Count, yarn.Plies, yarn.SinglePlyCount) / 1000;
        return new(field, yarnId, count, meters, grams, grams * wastePercent / 100, yarn.Details?.NeedsConfirmation == true);
    }
}
