using Microsoft.Data.SqlClient;

namespace YarnTrade.Tests;

public sealed class ReusableA4SqlFixtureTests
{
    private const string Catalog = "YarnTrade_A4_Test_0123456789abcdef0123456789abcdef";
    private const string Identity = "decafbad-1234-4556-8899-abcdef012345";

    [Theory]
    [InlineData(null, Identity)]
    [InlineData("master", Identity)]
    [InlineData("YarnTrade_LocalPurchaseRestore_ac221c709d", Identity)]
    [InlineData("GlobalTradePerfPhase2_Barcode", Identity)]
    [InlineData("YarnTrade_A4_Test_0123456789abcdef0123456789abcdef;Server=remote", Identity)]
    [InlineData(Catalog, null)]
    [InlineData(Catalog, "00000000-0000-0000-0000-000000000000")]
    public void Reusable_A4_fixture_rejects_unverified_catalogs(string? catalog, string? identity)
        => Assert.Throws<InvalidOperationException>(() => ReusableA4SqlFixture.Configuration(catalog, identity));

    [Fact]
    public void Reusable_A4_fixture_connection_is_local_and_nonpooled()
    {
        var (connection, identity) = ReusableA4SqlFixture.Configuration(Catalog, Identity);
        var settings = new SqlConnectionStringBuilder(connection);
        Assert.Equal(".", settings.DataSource);
        Assert.Equal(Catalog, settings.InitialCatalog);
        Assert.True(settings.IntegratedSecurity);
        Assert.False(settings.Pooling);
        Assert.Equal(0, settings.ConnectRetryCount);
        Assert.Equal(Guid.Parse(Identity), identity);
    }
}
