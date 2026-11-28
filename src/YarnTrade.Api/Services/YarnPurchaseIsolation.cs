using Microsoft.Data.SqlClient;
using System.Text.Json;

namespace YarnTrade.Api.Services;

internal sealed record YarnPurchaseIsolation(string Server, string Database, Guid DatabaseGuid)
{
    internal const string DatabaseName = "YarnTrade_Phase1_20261127_173e8f";
    private const string ExpectedServer = "DESKTOP-GPMG5JH";
    private static readonly Guid ExpectedId = new("B0640345-DAFC-4A46-9D63-9B9A2E168285");

    internal static Task<YarnPurchaseIsolation> VerifyAsync(string? connection)
        => VerifyAsync(connection, DatabaseName, ExpectedId);

    internal static Task<YarnPurchaseIsolation> VerifyLocalAsync(string? connection, bool restore)
        => restore
            ? VerifyAsync(connection, "YarnTrade_LocalPurchaseRestore_ac221c709d", new("477634B1-6254-44CE-9656-0A9CE6D36C86"), true)
            : VerifyAsync(connection, "YarnTrade", new("B2FD3041-7800-4292-A535-1193F8DA9854"), true, true);

    private static async Task<YarnPurchaseIsolation> VerifyAsync(string? explicitConnection, string expectedDatabase, Guid expectedId,
        bool requireSchema = false, bool requireFinancialSetup = false)
    {
        if (string.IsNullOrWhiteSpace(explicitConnection))
            throw new InvalidOperationException("An explicit isolated SQL connection is required.");
        var settings = new SqlConnectionStringBuilder(explicitConnection);
        if (!string.Equals(settings.InitialCatalog, expectedDatabase, StringComparison.Ordinal))
            throw new InvalidOperationException("The configured yarn purchase catalog is not the expected Development catalog.");

        await using var connection = new SqlConnection(settings.ConnectionString);
        await connection.OpenAsync();
        await using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT CONVERT(nvarchar(128), SERVERPROPERTY('ServerName')), DB_NAME(), database_guid,
                CONVERT(bit, CASE WHEN OBJECT_ID('dbo.YarnPurchaseInvoiceHeaders','U') IS NOT NULL
                    AND COL_LENGTH('dbo.YarnPurchaseCurrencySnapshots','FinalizedLinesJson') IS NOT NULL
                    AND OBJECT_ID('dbo.YarnPurchaseContainerReceipts','U') IS NOT NULL THEN 1 ELSE 0 END)
            FROM sys.database_recovery_status WHERE database_id = DB_ID()
            """;
        await using var reader = await command.ExecuteReaderAsync();
        if (!await reader.ReadAsync() || reader.IsDBNull(2))
            throw new InvalidOperationException("SQL did not return a verifiable database identity.");
        var actual = new YarnPurchaseIsolation(reader.GetString(0), reader.GetString(1), reader.GetGuid(2));
        if (!string.Equals(actual.Server, ExpectedServer, StringComparison.OrdinalIgnoreCase)
            || actual.Database != expectedDatabase || actual.DatabaseGuid != expectedId || (requireSchema && !reader.GetBoolean(3)))
            throw new InvalidOperationException("The SQL identity or required yarn purchase schema could not be verified.");
        await reader.DisposeAsync();
        if (requireFinancialSetup)
        {
            command.CommandText = """
                SELECT CONVERT(bit, CASE WHEN
                    EXISTS (SELECT 1 FROM dbo.BusinessContractVersions WHERE PartnerPersonId IS NOT NULL AND EffectiveFrom <= CAST(GETDATE() AS date))
                    AND EXISTS (SELECT 1 FROM dbo.YarnPurchaseTaxTerms WHERE EffectiveFrom <= CAST(GETDATE() AS date))
                    AND EXISTS (SELECT 1 FROM dbo.ExchangeRates WHERE FromCurrency = 1 AND ToCurrency = 2 AND IsFinal = 1 AND Rate > 0)
                    THEN 1 ELSE 0 END)
                """;
            if (await command.ExecuteScalarAsync() is not true)
                throw new InvalidOperationException("Local yarn purchase requires a partner agreement, valid tax terms and a confirmed USD/CNY rate.");
        }
        return actual;
    }
}

public sealed record YarnPurchaseRuntime(bool Enabled, bool Restored = false, JsonElement? Evidence = null);
