using TextilePricingApp.Models;

namespace TextilePricingApp.Services;

public static partial class ProductionEstimator
{
    public static ProductionEstimate? CalculatePartial(ProductionAnalysisInput input, IReadOnlyDictionary<int, ProductionYarn> yarns)
    {
        if (input.KnittedGsm.HasValue) return null;

        var lines = new List<ProductionEstimateLine>();
        foreach (var beam in input.Beams)
        {
            if (beam.Ends is not (> 0 and <= 4_000_000) || beam.Steps.Count is < 1 or > 120 ||
                !Percent(input.WarpExtraPercent) || !Percent(input.WarpWastePercent))
                continue;

            var repeats = BeamRepeats(beam);
            if (repeats.Any(repeat => repeat is < 1 or > 4_000_000)) continue;
            var ends = AllocateCycle(beam.Ends.Value, repeats);
            for (var index = 0; index < beam.Steps.Count; index++)
            {
                var step = beam.Steps[index];
                if (step.YarnId is not int id || !HasPreviewRate(id, yarns) || !Percent(step.ExtraPercent)) continue;
                var meters = ends[index] * (1 + (input.WarpExtraPercent + step.ExtraPercent) / 100);
                lines.Add(Line(beam.Slot.ToString(), id, ends[index], meters, input.WarpWastePercent, yarns) with { RowIndex = index });
            }
        }

        ProductionWeftPattern? pattern = null;
        ProductionWeftZoneUsage[]? zoneUsages = null;
        var pickLength = 0m;
        var weftWaste = EffectiveWeftWastePercent(input);
        if (input.ReedCm is > 0 and <= 2000 && input.PickExtraCm is >= 0 and <= 3000 &&
            Percent(weftWaste) && input.Weft.Count is > 0 and <= 12)
        {
            decimal retainedLength, loss;
            (pickLength, retainedLength, loss) = WeftLengths(input, weftWaste);
            if (input.WeftDesign is { Variable: true } design && design.ValidationError() is null)
            {
                var length = design.Zones.Sum(zone => zone.Picks / zone.Density);
                pattern = new(length, 100 / length, design.TotalPicks!.Value / length);
                zoneUsages = design.Zones.Select((zone, index) =>
                {
                    var repeats = input.Weft.Select(step => step.ZoneRepeats.ElementAtOrDefault(index) ?? 0).ToArray();
                    var cycle = repeats.All(repeat => repeat is >= 0 and <= FabricWeftDesign.MaximumPicks) ? repeats.Sum() : 0;
                    var valid = cycle > 0;
                    var picks = valid ? AllocateCycle(zone.Picks, repeats) : new int[repeats.Length];
                    return new ProductionWeftZoneUsage(cycle, valid ? zone.Picks / cycle : 0, picks.Select((count, row) =>
                    {
                        if (count == 0 || input.Weft[row].YarnId is not int id || !HasPreviewRate(id, yarns)) return null;
                        var line = Line("Weft", id, count, count * retainedLength / 100, loss, yarns);
                        return new ProductionWeftZoneYarnUsage(count, line.Grams, line.PlannedWasteGrams);
                    }).ToArray());
                }).ToArray();
                for (var index = 0; index < input.Weft.Count; index++)
                {
                    var picks = zoneUsages.Sum(zone => (decimal)(zone.Yarns[index]?.Picks ?? 0)) * pattern.RepetitionsPerMeter;
                    if (picks > 0) AddWeftLine(index, picks, retainedLength, loss);
                }
            }
            else if (input.WeftDesign?.Variable != true && FabricWeftDesign.ValidDensity(input.WeftPerCm))
            {
                var repeats = input.Weft.Select(step => step.Repeat ?? 1).ToArray();
                if (repeats.All(repeat => repeat is >= 1 and <= FabricWeftDesign.MaximumPicks))
                {
                    var start = Math.Clamp(input.StartPick - 1L, 0, repeats.Sum() - 1L);
                    var picks = AllocateCycle(PicksPerMeter(input), repeats, (int)start);
                    for (var index = 0; index < picks.Length; index++) AddWeftLine(index, picks[index], retainedLength, loss);
                }
            }
        }

        var grams = lines.Sum(line => line.Grams);
        return lines.Count == 0 ? null : new(0, pickLength, grams, 0, lines.Sum(line => line.PlannedWasteGrams),
            lines, NeedsConfirmation: lines.Any(line => line.NeedsConfirmation), WeftPattern: pattern,
            WeftZoneUsages: zoneUsages, IsPartial: true);

        void AddWeftLine(int index, decimal picks, decimal length, decimal loss)
        {
            if (input.Weft[index].YarnId is not int id || !HasPreviewRate(id, yarns)) return;
            lines.Add(Line("Weft", id, (int)decimal.Round(picks, 0, MidpointRounding.AwayFromZero),
                picks * length / 100, loss, yarns) with { RowIndex = index });
        }
    }

    private static bool HasPreviewRate(int id, IReadOnlyDictionary<int, ProductionYarn> yarns) =>
        yarns.TryGetValue(id, out var yarn) && (!yarn.UnratedLame || yarn.VerifiedGramsPerYarnMeter.HasValue);

    private static int[] BeamRepeats(ProductionBeamInput beam) =>
        AutomaticSingleYarn(beam) ? [1] : beam.Steps.Select(step => step.Repeat ?? 1).ToArray();

    private static int PicksPerMeter(ProductionAnalysisInput input) =>
        (int)decimal.Round(input.WeftPerCm * 100, 0, MidpointRounding.AwayFromZero);

    private static (decimal PickLength, decimal RetainedLength, decimal Loss) WeftLengths(
        ProductionAnalysisInput input, decimal weftWastePercent)
    {
        var pickLength = input.ReedCm + input.PickExtraCm;
        // The automatic edge allowance contributes to waste once.
        return input.UseSuggestedWeftWaste
            ? (pickLength, input.ReedCm, 100 * input.PickExtraCm / input.ReedCm)
            : (pickLength, pickLength, weftWastePercent);
    }

    private static int[] AllocateCycle(int total, int[] repeats, int start = 0)
    {
        var cycle = repeats.Sum();
        var (loops, remaining) = Math.DivRem(total, cycle);
        var end = start + remaining;
        var stepStart = 0;
        return repeats.Select(repeat =>
        {
            var stepEnd = stepStart + repeat;
            var tail = Math.Max(0, Math.Min(stepEnd, end) - Math.Max(stepStart, start));
            var wrapped = Math.Max(0, Math.Min(stepEnd, end - cycle) - stepStart);
            stepStart = stepEnd;
            return loops * repeat + tail + wrapped;
        }).ToArray();
    }
}
