namespace YarnTrade.Api.Services;

/// <summary>The approved partnership settlement formula. Rates are CNY per USD.</summary>
public static class YarnPurchaseCurrency
{
    // Commercial adjustment in percentage points, not a statutory tax refund.
    public const decimal AgreedAdjustmentPercentagePoints = 0.10442477876106m;

    public sealed record Calculation(decimal EffectivePercent, decimal EffectiveRate, decimal InvoiceUsd);
    public sealed record LineCny(Guid InvoiceLineId, decimal AmountCny);
    public sealed record LineUsd(Guid InvoiceLineId, decimal AmountCny, decimal AmountUsd, decimal UnitPriceUsd = 0)
    {
        public string AmountCnyText => AmountCny.ToString("0.######", System.Globalization.CultureInfo.InvariantCulture);
        public string AmountUsdText => AmountUsd.ToString("F2", System.Globalization.CultureInfo.InvariantCulture);
    }

    public static IReadOnlyList<LineUsd> AllocateLines(IReadOnlyList<LineCny> orderedLines, Calculation calculation)
    {
        var cents = orderedLines.Select(line => decimal.Floor(line.AmountCny * 100 / calculation.EffectiveRate)).ToArray();
        var remaining = (int)(calculation.InvoiceUsd * 100 - cents.Sum());
        if (remaining < 0 || remaining > cents.Length) throw new InvalidOperationException("Invoice and line currency totals do not reconcile.");
        // Ties retain the input order, which the caller sorts by line number and stable ID.
        var byRemainder = Enumerable.Range(0, cents.Length)
            .OrderByDescending(index => (orderedLines[index].AmountCny * 100) % calculation.EffectiveRate);
        foreach (var index in byRemainder.Take(remaining)) cents[index]++;
        return orderedLines.Select((line, index) => new LineUsd(line.InvoiceLineId, line.AmountCny, cents[index] / 100)).ToArray();
    }

    public static Calculation Calculate(decimal baseCnyPerUsd, decimal totalCny, decimal vatPercent)
    {
        if (baseCnyPerUsd <= 0 || totalCny < 0 || vatPercent is < 0 or > 100)
            throw new ArgumentOutOfRangeException(nameof(baseCnyPerUsd), "Check the rate, invoice amount and VAT.");
        var effectivePercent = decimal.Round(vatPercent / (100 + vatPercent) * 100
            - AgreedAdjustmentPercentagePoints, 1, MidpointRounding.AwayFromZero);
        var effectiveRate = decimal.Round(baseCnyPerUsd * (1 + effectivePercent / 100), 2, MidpointRounding.AwayFromZero);
        if (effectiveRate <= 0)
            throw new ArgumentOutOfRangeException(nameof(baseCnyPerUsd), "Rounded rate must be positive.");
        return new(effectivePercent, effectiveRate,
            decimal.Round(totalCny / effectiveRate, 2, MidpointRounding.AwayFromZero));
    }
}
