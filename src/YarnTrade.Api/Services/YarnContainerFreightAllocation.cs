using System.Numerics;

namespace YarnTrade.Api.Services;

public static class YarnContainerFreightAllocation
{
    private const decimal Scale = 1_000_000m;
    private const decimal AmountLimit = 100_000_000_000_000m;

    public sealed record Cargo(Guid Id, decimal Cbm);
    public sealed record Share(Guid Id, decimal Percent, decimal Amount);

    public static IReadOnlyList<Share>? Calculate(decimal amount, IReadOnlyList<Cargo> cargo,
        IReadOnlyDictionary<Guid, decimal>? manualPercent = null)
    {
        if (amount < 0 || amount >= AmountLimit || !HasScale(amount) || cargo.Count == 0
            || cargo.Any(row => row.Id == Guid.Empty || row.Cbm < 0 || row.Cbm >= AmountLimit || !HasScale(row.Cbm))
            || cargo.Select(row => row.Id).Distinct().Count() != cargo.Count)
            return null;

        BigInteger[] weights;
        if (manualPercent is null)
        {
            if (cargo.Any(row => row.Cbm == 0)) return null;
            weights = cargo.Select(row => Units(row.Cbm)).ToArray();
        }
        else
        {
            if (manualPercent.Count != cargo.Count || cargo.Any(row => !manualPercent.ContainsKey(row.Id))
                || manualPercent.Values.Any(value => value < 0 || value > 100 || !HasScale(value))
                || manualPercent.Values.Sum() != 100)
                return null;
            weights = cargo.Select(row => Units(manualPercent[row.Id])).ToArray();
        }

        var divisor = weights.Aggregate(BigInteger.Zero, (sum, weight) => sum + weight);
        var percentages = Split(Units(100), cargo, weights, divisor);
        var amounts = Split(Units(amount), cargo, weights, divisor);
        return cargo.Select((row, index) => new Share(row.Id, (decimal)percentages[index] / Scale,
            (decimal)amounts[index] / Scale)).ToArray();
    }

    public static Dictionary<Guid, decimal> ConvertTotal(decimal amount, IReadOnlyList<(Guid Id, decimal Amount)> originalShares)
    {
        if (amount == 0) return originalShares.ToDictionary(row => row.Id, _ => 0m);
        var cargo = originalShares.Select(row => new Cargo(row.Id, row.Amount)).ToArray();
        var weights = cargo.Select(row => Units(row.Cbm)).ToArray();
        var divisor = weights.Aggregate(BigInteger.Zero, (sum, weight) => sum + weight);
        var converted = Split(Units(amount), cargo, weights, divisor);
        return cargo.Select((row, index) => (row.Id, Amount: (decimal)converted[index] / Scale))
            .ToDictionary(row => row.Id, row => row.Amount);
    }

    private static BigInteger[] Split(BigInteger total, IReadOnlyList<Cargo> cargo, BigInteger[] weights, BigInteger divisor)
    {
        var amounts = new BigInteger[cargo.Count];
        var remainders = new BigInteger[cargo.Count];
        for (var index = 0; index < cargo.Count; index++)
            amounts[index] = BigInteger.DivRem(total * weights[index], divisor, out remainders[index]);

        var remaining = (int)(total - amounts.Aggregate(BigInteger.Zero, (sum, amount) => sum + amount));
        foreach (var index in Enumerable.Range(0, cargo.Count).OrderByDescending(index => remainders[index])
                     .ThenBy(index => cargo[index].Id).Take(remaining))
            amounts[index]++;
        return amounts;
    }

    private static BigInteger Units(decimal value) => new(value * Scale);
    private static bool HasScale(decimal value) => decimal.Round(value, 6) == value;
}
