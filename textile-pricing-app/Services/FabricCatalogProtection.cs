using Microsoft.Data.Sqlite;

namespace TextilePricingApp.Services;

public sealed partial class AnalysisRepository
{
    public const string CatalogNameOnlyMessage = "این پارچه به آنالیز، قیمت یا سوابق عملیاتی متصل است. نام، نوع رنگ و گروه محصول قابل ویرایش‌اند.";

    private static HashSet<string> CatalogTables(SqliteConnection connection, SqliteTransaction? transaction = null)
    {
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = "SELECT name FROM sqlite_master WHERE type='table'";
        using var reader = command.ExecuteReader();
        var tables = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        while (reader.Read()) tables.Add(reader.GetString(0));
        return tables;
    }

    private static string CatalogProtectionSql(IReadOnlySet<string> tables)
    {
        const string operational = """
            (CAST(catalog.ProductPurchasePrice AS REAL)>0
                OR (CAST(catalog.GramPerMeter AS REAL)>0 AND catalog.CircularKnitMetersPerKg IS NULL)
                OR CAST(catalog.FaceGramPerMeter AS REAL)>0 OR CAST(catalog.LiningGramPerMeter AS REAL)>0
                OR CAST(catalog.WarpDensity AS REAL)>0 OR CAST(catalog.WeftDensity AS REAL)>0
                OR CAST(catalog.WeftCount AS REAL)>0 OR CAST(catalog.ContainerMeters AS REAL)>0)
            """;
        var references = new (string Table, string Condition)[]
        {
            ("ProductComponents", "linked.ProductRecipeId=catalog.Id"),
            ("ProductionProducts", "linked.LegacyRecipeId=catalog.Id OR linked.Code=catalog.Code COLLATE NOCASE"),
            ("CustomerProductAssignments", "linked.ProductId=catalog.Id"),
            ("FactorySalePrices", "linked.ProductCode=catalog.Code COLLATE NOCASE"),
            ("CustomerSalePrices", "linked.ProductCode=catalog.Code COLLATE NOCASE"),
            ("CustomerProductDiscounts", "linked.ProductCode=catalog.Code COLLATE NOCASE"),
            ("PriceSnapshotLines", "linked.ProductCode=catalog.Code COLLATE NOCASE"),
            ("RubikaSentPrices", "linked.ProductCode=catalog.Code COLLATE NOCASE")
        };
        var checks = references.Where(reference => tables.Contains(reference.Table))
            .Select(reference => $"EXISTS(SELECT 1 FROM {reference.Table} AS linked WHERE {reference.Condition})");
        return "(" + string.Join(" OR ", checks.Prepend(operational)) + ")";
    }
}
