using System.Globalization;

namespace TextilePricingApp.Models;

public sealed record ProductionWeightAmount(string Net, string Waste, string Total);

public sealed class ProductionWeightReport(ProductionEstimate estimate)
{
    private readonly bool variableDensity = estimate.WeftPattern is not null;
    private readonly (ProductionEstimateLine Line, decimal Net, decimal Waste)[] lines = estimate.Lines
        .Select(line => estimate.WeftPattern is null
            ? (line, RoundWeight(line.Grams), RoundWeight(line.PlannedWasteGrams))
            : (line, line.Grams, line.PlannedWasteGrams)).ToArray();

    public ProductionWeightAmount Total => Sum(lines);
    public ProductionWeightAmount Warp => Sum(lines.Where(item => item.Line.Field != "Weft"));
    public ProductionWeightAmount Weft => Sum(lines.Where(item => item.Line.Field == "Weft"));
    public ProductionWeightAmount[] Lines => lines.Select(item => Amount(item.Net, item.Waste)).ToArray();
    public ProductionWeightAmount[] WeftRows => lines.Where(item => item.Line.Field == "Weft")
        .Select(item => Amount(item.Net, item.Waste)).ToArray();
    public ProductionWeightAmount?[][]? ZoneWeftRows => estimate.WeftZoneUsages?.Select(zone => zone.Yarns
        .Select(usage => usage is null ? null : Amount(usage.Grams, usage.WasteGrams)).ToArray()).ToArray();

    public Dictionary<string, ProductionWeightAmount[]> WarpRows => lines
        .Where(item => item.Line.Field != "Weft")
        .GroupBy(item => item.Line.Field)
        .ToDictionary(group => group.Key, group => group.Select(item => Amount(item.Net, item.Waste)).ToArray());

    public Dictionary<string, ProductionWeightAmount> Beams => lines
        .Where(item => item.Line.Field != "Weft")
        .GroupBy(item => item.Line.Field)
        .ToDictionary(group => group.Key, Sum);

    private ProductionWeightAmount Sum(IEnumerable<(ProductionEstimateLine Line, decimal Net, decimal Waste)> items)
    {
        var net = 0m;
        var waste = 0m;
        foreach (var item in items)
        {
            net += item.Net;
            waste += item.Waste;
        }
        return Amount(net, waste);
    }

    private ProductionWeightAmount Amount(decimal net, decimal waste) =>
        new(Format(net), Format(waste), Format(net + waste));

    private static decimal RoundWeight(decimal grams) =>
        decimal.Round(grams, 0, MidpointRounding.AwayFromZero);

    private string Format(decimal grams)
    {
        var formatted = grams.ToString(variableDensity ? "#,0.##" : "N0", CultureInfo.GetCultureInfo("fa-IR"));
        return new string(formatted.Select(character => character is >= '0' and <= '9'
            ? (char)('۰' + character - '0')
            : character).ToArray());
    }
}
