using TextilePricingApp.Models;

namespace TextilePricingApp.Services;

public static partial class ProductionEstimator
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

    public const string WeftRepeatTotalError = "جمع تکرار ردیف‌های پود باید دقیقاً با تعداد پود سیکل برابر باشد.";

    public static string? WeftPickCountError(ProductionAnalysisInput input)
    {
        if (input.WeftDesign?.Variable == true) return null;
        if (input.WeftPickCount is not int count)
            return input.RequireEnteredWeftCycle ? "تعداد پود در سیکل را وارد کنید." : null;
        if (count is < 1 or > FabricWeftDesign.MaximumPicks)
            return "تعداد پود در سیکل خارج از محدودهٔ مجاز است.";
        if (input.Weft.Count > count)
            return "تعداد ردیف‌های نخ نمی‌تواند از تعداد پود سیکل بیشتر باشد.";
        if (input.Weft.Any(step => step.Repeat is not (>= 1 and <= FabricWeftDesign.MaximumPicks)))
            return "برای هر ردیف پود، تکرار صحیح و مثبت وارد کنید.";
        if (input.Weft.Sum(step => (long)step.Repeat!.Value) != count)
            return WeftRepeatTotalError;
        return null;
    }

    public static string? WeftPlanPickCountError(ProductionAnalysisInput input)
    {
        if (input.KnittedGsm.HasValue || input.WeftDesign?.Variable == true || input.WeftPlanPickCount is not int plan)
            return null;
        if (plan is < 1 or > FabricWeftDesign.MaximumPicks)
            return "تعداد کل پود نقشه خارج از محدودهٔ مجاز است.";
        var cycle = input.Weft.Sum(step => (long)(step.Repeat ?? 0));
        return cycle > 0 && plan % cycle != 0
            ? $"تعداد کل پود نقشه ({plan}) بر طول سیکل ({cycle}) بخش‌پذیر نیست. باقی‌مانده: {plan % cycle} پود."
            : null;
    }

    public static ProductionEstimateResult Calculate(ProductionAnalysisInput input, IReadOnlyDictionary<int, ProductionYarn> yarns,
        bool requireKnitConsumption = true, bool preview = false)
    {
        var errors = new Dictionary<string, string>();
        var previewOnlyErrors = new HashSet<string>();
        void Check(string field, bool valid, string message)
        {
            if (!valid)
            {
                errors.TryAdd("Input." + field, message);
            }
        }

        if (input.KnittedGsm.HasValue)
        {
            Check(nameof(input.KnittedGsm), input.KnittedGsm > 0, "وزن اسمی گردباف معتبر نیست.");
            Check(nameof(input.KnitUnderYarnId), input.KnitUnderYarnId.HasValue || input.KnitFaceYarnId.HasValue,
                "دست‌کم یک نخ برای گردباف انتخاب کنید.");
            var twoKnitYarns = input.KnitUnderYarnId.HasValue && input.KnitFaceYarnId.HasValue;
            if (twoKnitYarns && (requireKnitConsumption || input.KnitUnderGrams.HasValue))
                Check(nameof(input.KnitUnderGrams), input.KnitUnderGrams is > 0 and < ProductionAnalysisInput.KnitBasisGrams,
                    "با انتخاب دو نخ، وزن نخ زیر باید بیشتر از صفر و کمتر از ۱۰۰۰ گرم باشد.");
            foreach (var (yarnField, id, gramsField, consumption) in new[] {
                (nameof(input.KnitUnderYarnId), input.KnitUnderYarnId, nameof(input.KnitUnderGrams), input.KnitUnderGrams),
                (nameof(input.KnitFaceYarnId), input.KnitFaceYarnId, nameof(input.KnitFaceGrams), input.KnitFaceGrams) })
            {
                if (id.HasValue)
                {
                    Check(yarnField, yarns.ContainsKey(id.Value), "نخ معتبر و تأییدشده انتخاب کنید.");
                    if (requireKnitConsumption || consumption.HasValue)
                        Check(gramsField, consumption is > 0, "مصرف نخ انتخاب‌شده را به گرم و بیشتر از صفر وارد کنید.");
                }
                else if (consumption.HasValue)
                    Check(yarnField, false, "برای مقدار مصرف واردشده، نخ را انتخاب کنید.");
            }
            if (requireKnitConsumption && errors.Count == 0)
                Check(twoKnitYarns || input.KnitUnderYarnId.HasValue ? nameof(input.KnitUnderGrams) : nameof(input.KnitFaceGrams),
                    input.KnitUnderGrams.GetValueOrDefault() <= ProductionAnalysisInput.KnitBasisGrams &&
                    input.KnitFaceGrams.GetValueOrDefault() == ProductionAnalysisInput.KnitBasisGrams - input.KnitUnderGrams.GetValueOrDefault(),
                    "مجموع مصرف نخ‌های گردباف باید دقیقاً ۱۰۰۰ گرم باشد.");
            if (requireKnitConsumption || input.KnitWastePercent.HasValue)
                Check(nameof(input.KnitWastePercent), input.KnitWastePercent is >= 0 and <= 100,
                    "درصد ضایعات گردباف را بین صفر تا صد وارد کنید.");
            return new(null, errors);
        }

        Check(nameof(input.ReedCm), input.ReedCm is > 0 and <= 2000, "عرض شانه باید مثبت و حداکثر ۲۰۰۰ سانتی‌متر باشد.");
        Check(nameof(input.RawWidthCm), input.RawWidthCm >= 0.000001m, "عرض خام باید مثبت باشد.");
        if (WidthConflict(input.ReedCm, input.RawWidthCm) is { } widthError)
            Check(nameof(input.RawWidthCm), false, widthError);
        Check(nameof(input.FinishedWidthCm), input.FinishedWidthCm == 0 || input.FinishedWidthCm is >= 0.000001m and <= 2000,
            "عرض پارچهٔ تمام‌شده باید مثبت و حداکثر ۲۰۰۰ سانتی‌متر باشد.");
        var variable = input.WeftDesign?.Variable == true;
        if (!variable)
        {
            Check(nameof(input.WeftPerCm), FabricWeftDesign.ValidDensity(input.WeftPerCm), "تراکم پود باید دست‌کم یک پود در الگوی یک‌متری ایجاد کند.");
            if (input.WeftDesign?.FixedDensity is decimal nominal && FabricWeftDesign.ValidDensity(input.WeftPerCm))
            {
                Check(nameof(input.WeftPerCm), FabricWeftDesign.WithinTolerance(input.WeftPerCm, nominal, input.DensityTolerance),
                    $"تراکم پود باید در محدودهٔ ±{input.DensityTolerance}٪ تراکم تعریف‌شدهٔ کالا باشد.");
                previewOnlyErrors.Add("Input.WeftPerCm");
            }
        }
        Check(nameof(input.PickExtraCm), input.PickExtraCm is >= 0 and <= 3000, "اضافه‌طول پود معتبر نیست.");
        Check(nameof(input.WarpExtraPercent), Percent(input.WarpExtraPercent), "اضافه‌طول تار باید بین صفر تا صد باشد.");
        Check(nameof(input.WarpWastePercent), Percent(input.WarpWastePercent), "ضایعات برنامه‌ریزی‌شدهٔ تار باید بین صفر تا صد باشد.");
        var weftWastePercent = EffectiveWeftWastePercent(input);
        Check(nameof(input.WeftWastePercent), Percent(weftWastePercent), "ضایعات برنامه‌ریزی‌شدهٔ پود باید بین صفر تا صد باشد.");
        var capacity = Math.Clamp(input.CycleCapacity, 1, FabricWeftDesign.MaximumYarns);
        Check(nameof(input.Weft), input.Weft.Select(step => step.YarnId).OfType<int>().Distinct().Count() <= capacity,
            $"تعداد نخ‌های متفاوت پود از ظرفیت دستگاه ({capacity}) بیشتر است.");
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
            Check(field + ".PatternStageCount", beam.Allocation != WarpAllocation.Pattern || !beam.PatternStageCount.HasValue ||
                beam.PatternStageCount == beam.Steps.Count, "تعداد مراحل الگوی تار باید با ردیف‌های واردشده برابر باشد.");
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

        if (variable)
            ValidateVariableWeft(input, yarns, Check);
        else
        {
            var cycle = input.Weft.Sum(step => (long)(step.Repeat ?? 0));
            Check("WeftStageCount", !input.WeftStageCount.HasValue || input.WeftStageCount == input.Weft.Count,
                "تعداد مراحل پودگذاری باید با ردیف‌های واردشده برابر باشد.");
            if (WeftPickCountError(input) is { } weftError)
                Check(nameof(input.WeftPickCount), false, weftError);
            if (WeftPlanPickCountError(input) is { } planError)
            {
                Check(nameof(input.WeftPlanPickCount), false, planError);
                if (input.WeftPlanPickCount is >= 1 and <= FabricWeftDesign.MaximumPicks)
                    previewOnlyErrors.Add("Input.WeftPlanPickCount");
            }
            Check(nameof(input.Weft), input.Weft.Count > 0 && cycle is > 0 and <= FabricWeftDesign.MaximumPicks,
                "مجموع تکرارهای پود باید مثبت و در محدودهٔ مجاز باشد.");
            Check(nameof(input.StartPick), input.StartPick > 0 && input.StartPick <= cycle, "نقطهٔ شروع خارج از سیکل پود است.");
            for (var i = 0; i < input.Weft.Count; i++)
            {
                var step = input.Weft[i];
                Check($"Weft[{i}].YarnId", step.YarnId is int id && yarns.ContainsKey(id), step.YarnId < 0 ? "مشخصات فنی نخ انتخاب‌شده باید تأیید شود." : "نخ معتبر و تأییدشده انتخاب کنید.");
                Check($"Weft[{i}].Repeat", step.Repeat is > 0 and <= FabricWeftDesign.MaximumPicks, "تعداد تکرار پود معتبر نیست.");
            }

        }

        var unrated = SelectedLame(input, yarns);
        foreach (var yarn in unrated)
        {
            var key = $"LameUsages[{yarn.Id}]";
            var usage = input.LameUsages.GetValueOrDefault(yarn.Id);
            Check(key + ".MeasuredGrams", usage is null || usage.MeasuredGrams is >= 0 and <= 100_000,
                "مصرف اندازه‌گیری‌شدهٔ لمه باید بین صفر و ۱۰۰٬۰۰۰ گرم در متر باشد.");
            Check(key + ".EstimatedGrams", (usage?.EstimatedGrams ?? 0) is >= 0 and <= 100_000 &&
                (usage?.MeasuredGrams > 0 || yarn.VerifiedGramsPerYarnMeter.HasValue || usage?.EstimatedGrams > 0),
                $"برای {yarn.Name} مصرف تخمینی یا اندازه‌گیری‌شده در یک متر پارچه را وارد کنید.");
        }

        var canEstimate = errors.Count == 0 || preview && errors.Keys.All(previewOnlyErrors.Contains);
        if (!canEstimate)
        {
            return new(null, errors);
        }

        var lines = new List<ProductionEstimateLine>();
        foreach (var beam in input.Beams)
        {
            var quantities = AllocateCycle(beam.Ends!.Value, BeamRepeats(beam));
            foreach (var (step, index) in beam.Steps.Select((step, index) => (step, index)))
            {
                var ends = quantities[index];
                var meters = ends * (1 + (input.WarpExtraPercent + step.ExtraPercent) / 100);
                lines.Add(Line(beam.Slot.ToString(), step.YarnId!.Value, ends, meters, input.WarpWastePercent, yarns));
            }
        }

        ProductionWeftPattern? pattern = null;
        decimal[] stepPicks;
        (int CyclePicks, int CompleteCycles, int[] YarnPicks)[]? zonePicks = null;
        if (variable)
        {
            var zones = input.WeftDesign!.Zones;
            var length = zones.Select((zone, i) => zone.Picks / input.WeftZones[i].Density).Sum();
            var repetitions = 100 / length;
            pattern = new(length, repetitions, input.WeftDesign.TotalPicks!.Value / length);
            zonePicks = zones.Select((zone, index) =>
            {
                var repeats = input.Weft.Select(step => step.ZoneRepeats[index] ?? 0).ToArray();
                var cyclePicks = repeats.Sum();
                var completeCycles = zone.Picks / cyclePicks;
                return (cyclePicks, completeCycles, repeats.Select(repeat => repeat * completeCycles).ToArray());
            }).ToArray();
            stepPicks = input.Weft.Select((_, index) =>
                zonePicks.Sum(zone => (decimal)zone.YarnPicks[index]) * repetitions).ToArray();
        }
        else
        {
            stepPicks = AllocateCycle(PicksPerMeter(input), input.Weft.Select(step => step.Repeat!.Value).ToArray(),
                input.StartPick - 1).Select(picks => (decimal)picks).ToArray();
        }

        var (pickLength, retainedPickLength, weftLossOnRetainedYarn) = WeftLengths(input, weftWastePercent);
        var firstWeftLine = lines.Count;
        for (var i = 0; i < input.Weft.Count; i++)
        {
            lines.Add(Line("Weft", input.Weft[i].YarnId!.Value, (int)decimal.Round(stepPicks[i], 0, MidpointRounding.AwayFromZero), stepPicks[i] * retainedPickLength / 100, weftLossOnRetainedYarn, yarns));
        }

        var measurements = new List<ProductionLameMeasurement>();
        foreach (var yarn in unrated)
        {
            var totalMeters = lines.Where(line => line.YarnId == yarn.Id).Sum(line => line.Meters);
            if (totalMeters <= 0)
            {
                errors[$"Input.LameUsages[{yarn.Id}].EstimatedGrams"] = $"در الگوی یک متر پارچه طول مصرف {yarn.Name} صفر است.";
                return new(null, errors);
            }

            var usage = input.LameUsages.GetValueOrDefault(yarn.Id);
            var measured = usage?.MeasuredGrams > 0;
            var rate = measured ? usage!.MeasuredGrams / totalMeters : yarn.VerifiedGramsPerYarnMeter;
            if (measured) measurements.Add(new(yarn.Id, rate!.Value));
            for (var i = 0; i < lines.Count; i++)
            {
                var line = lines[i];
                if (line.YarnId != yarn.Id) continue;
                var waste = line.Field == "Weft" ? weftLossOnRetainedYarn : input.WarpWastePercent;
                var lineGrams = rate.HasValue ? rate.Value * line.Meters : usage!.EstimatedGrams * line.Meters / totalMeters;
                lines[i] = line with { Grams = lineGrams, PlannedWasteGrams = lineGrams * waste / 100, NeedsConfirmation = !rate.HasValue };
            }
        }

        // Use the final line mass so measured and estimated lamé are allocated consistently.
        var zoneUsages = zonePicks?.Select(zone => new ProductionWeftZoneUsage(zone.CyclePicks, zone.CompleteCycles,
            zone.YarnPicks.Select((picks, index) =>
            {
                if (picks <= 0) return null;
                var line = lines[firstWeftLine + index];
                var fraction = picks / stepPicks[index];
                return new ProductionWeftZoneYarnUsage(picks, line.Grams * fraction, line.PlannedWasteGrams * fraction);
            }).ToArray())).ToArray();

        var grams = lines.Sum(line => line.Grams);
        var densities = input.Beams.Select(beam => new ProductionBeamDensity(beam.Slot.ToString(), beam.Ends!.Value,
            beam.Ends.Value / input.ReedCm, beam.Ends.Value / input.RawWidthCm)).ToArray();
        var totalEnds = input.Beams.Sum(beam => beam.Ends!.Value);
        var density = totalEnds / input.RawWidthCm;
        return new(new(density, pickLength, grams, grams / (input.RawWidthCm / 100),
            lines.Sum(line => line.PlannedWasteGrams), lines, totalEnds / input.ReedCm, densities,
            lines.Any(line => line.NeedsConfirmation), measurements.Count == 0 ? null : measurements,
            input.FinishedWidthCm > 0 ? grams / (input.FinishedWidthCm / 100) : null, pattern, zoneUsages), errors);
    }

    private static void ValidateVariableWeft(ProductionAnalysisInput input, IReadOnlyDictionary<int, ProductionYarn> yarns,
        Action<string, bool, string> check)
    {
        var design = input.WeftDesign!;
        if (design.ValidationError() is { } designError)
        {
            check("WeftZones", false, designError);
            return;
        }

        check("WeftStageCount", input.Weft.Count is >= 1 and <= FabricWeftDesign.MaximumYarns &&
            input.WeftStageCount == input.Weft.Count, "برای کل طرح، یک تا هشت نخ پود انتخاب کنید.");
        var selected = new HashSet<int>();
        for (var i = 0; i < input.Weft.Count; i++)
        {
            var step = input.Weft[i];
            check($"Weft[{i}].YarnId", step.YarnId is int id && yarns.ContainsKey(id) && selected.Add(id),
                "برای طرح نخ معتبر انتخاب کنید. هر نخ فقط یک‌بار در فهرست ثبت می‌شود.");
            check($"Weft[{i}].ZoneRepeats", step.ZoneRepeats.Count == design.Zones.Count &&
                step.ZoneRepeats.All(repeat => repeat is null or (>= 0 and <= FabricWeftDesign.MaximumPicks)) &&
                step.ZoneRepeats.Any(repeat => repeat > 0), "تکرار این نخ را دست‌کم در یک زون وارد کنید.");
        }

        check("WeftZones", input.WeftZones.Count == design.Zones.Count, "تراکم همهٔ زون‌ها الزامی است.");
        for (var i = 0; i < design.Zones.Count; i++)
        {
            var zone = design.Zones[i];
            var key = $"WeftZones[{i}]";
            var density = input.WeftZones.ElementAtOrDefault(i)?.Density ?? 0;
            check(key + ".Density", FabricWeftDesign.WithinTolerance(density, zone.Density, input.DensityTolerance),
                $"تراکم زون {i + 1} باید در محدودهٔ ±{input.DensityTolerance}٪ تراکم تعریف‌شده باشد.");
            var repeats = input.Weft.Sum(step => (long)(step.ZoneRepeats.ElementAtOrDefault(i) ?? 0));
            var target = input.WeftZones.ElementAtOrDefault(i)?.CyclePicks;
            if (input.RequireEnteredWeftCycle || target.HasValue)
                check(key + ".CyclePicks", target is > 0 && target <= zone.Picks && target == repeats,
                    $"طول سیکل زون {i + 1} را وارد کنید. این عدد باید دقیقاً با جمع تکرارهای همان زون برابر باشد.");
            check(key + ".Picks", repeats > 0 && zone.Picks % repeats == 0,
                repeats <= 0 ? $"تکرار نخ‌های زون {i + 1} را وارد کنید." :
                $"مغایرت زون {i + 1}: تعداد پود زون ({zone.Picks}) بر جمع تکرارها ({repeats}) بخش‌پذیر نیست. باقی‌مانده: {zone.Picks % repeats}.");
        }
    }

    public static IReadOnlyList<ProductionYarn> SelectedLame(ProductionAnalysisInput input,
        IReadOnlyDictionary<int, ProductionYarn> yarns) =>
        input.Beams.SelectMany(beam => beam.Steps.Select(step => step.YarnId))
            .Concat(input.Weft.Select(step => step.YarnId))
            .OfType<int>().Distinct().Select(id => yarns.GetValueOrDefault(id))
            .OfType<ProductionYarn>().Where(yarn => yarn.UnratedLame).ToArray();

    private static bool AutomaticSingleYarn(ProductionBeamInput beam) => beam.YarnTypes == 1 && beam.Steps.Count == 1;
    private static bool Percent(decimal value) => value is >= 0 and <= 100;

    private static ProductionEstimateLine Line(string field, int yarnId, int count, decimal meters, decimal wastePercent,
        IReadOnlyDictionary<int, ProductionYarn> yarns)
    {
        var yarn = yarns[yarnId];
        var rate = yarn.VerifiedGramsPerYarnMeter ?? (yarn.UnratedLame ? 0 :
            Tex(yarn.CountSystem, yarn.Count, yarn.Plies, yarn.SinglePlyCount) / 1000);
        var grams = meters * rate;
        return new(field, yarnId, count, meters, grams, grams * wastePercent / 100,
            !yarn.VerifiedGramsPerYarnMeter.HasValue && yarn.Details?.NeedsConfirmation == true);
    }
}
