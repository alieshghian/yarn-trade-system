using YarnTrade.Api.Services;
using Xunit;

namespace YarnTrade.Tests;

public sealed class YarnContainerFreightAllocationTests
{
    private static readonly Guid First = new("00000000-0000-0000-0000-000000000001");
    private static readonly Guid Second = new("00000000-0000-0000-0000-000000000002");
    private static readonly Guid Third = new("00000000-0000-0000-0000-000000000003");

    [Fact]
    public void UsesCbmAndKeepsContainerTotalsIndependent()
    {
        var first = YarnContainerFreightAllocation.Calculate(2000, [new(First, 30), new(Second, 20)])!;
        var second = YarnContainerFreightAllocation.Calculate(900, [new(Third, 10)])!;
        Assert.Equal((60m, 1200m), (first[0].Percent, first[0].Amount));
        Assert.Equal((40m, 800m), (first[1].Percent, first[1].Amount));
        Assert.Equal(900m, second.Single().Amount);
    }

    [Fact]
    public void RoundsToExactTotalsAndBreaksTiesByStableId()
    {
        var shares = YarnContainerFreightAllocation.Calculate(0.000001m,
            [new(Third, 1), new(Second, 1), new(First, 1)])!;
        Assert.Equal(100m, shares.Sum(share => share.Percent));
        Assert.Equal(0.000001m, shares.Sum(share => share.Amount));
        Assert.Equal(First, shares.Single(share => share.Amount > 0).Id);
        var large = YarnContainerFreightAllocation.Calculate(99999999999999.999999m,
            [new(First, 99999999999999.999999m), new(Second, 1)])!;
        Assert.Equal(99999999999999.999999m, large.Sum(share => share.Amount));
    }

    [Fact]
    public void MissingCbmRequiresExactManualSharesInsteadOfAnInventedRatio()
    {
        YarnContainerFreightAllocation.Cargo[] cargo = [new(First, 0), new(Second, 20)];
        Assert.Null(YarnContainerFreightAllocation.Calculate(2000, cargo));
        Assert.Null(YarnContainerFreightAllocation.Calculate(2000, cargo, new Dictionary<Guid, decimal> { [First] = 40, [Second] = 59 }));
        Assert.Null(YarnContainerFreightAllocation.Calculate(2000, cargo, new Dictionary<Guid, decimal> { [First] = 40, [Third] = 60 }));
        var approved = YarnContainerFreightAllocation.Calculate(2000, cargo, new Dictionary<Guid, decimal> { [First] = 25, [Second] = 75 })!;
        Assert.Equal(500m, approved[0].Amount);
        Assert.Equal(1500m, approved[1].Amount);
    }
}
