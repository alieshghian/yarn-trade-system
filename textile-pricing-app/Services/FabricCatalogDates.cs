using System.Globalization;
using Microsoft.Data.Sqlite;

namespace TextilePricingApp.Services;

public sealed partial class AnalysisRepository
{
    private static readonly TimeZoneInfo CatalogTimeZone = TimeZoneInfo.FindSystemTimeZoneById("Asia/Tehran");

    private static string CatalogDay(DateTimeOffset time) =>
        DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(time, CatalogTimeZone).DateTime)
            .ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    private static string CatalogToday() => CatalogDay(DateTimeOffset.UtcNow);

    private static string CatalogPersianDay(string? isoDay)
    {
        if (!DateOnly.TryParseExact(isoDay, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var day))
            return "";
        var date = day.ToDateTime(TimeOnly.MinValue);
        var calendar = new PersianCalendar();
        return FormattableString.Invariant($"{calendar.GetYear(date):0000}/{calendar.GetMonth(date):00}/{calendar.GetDayOfMonth(date):00}");
    }

    private static void RestoreCatalogDates(SqliteConnection connection)
    {
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='AuditLogs')";
        if (Convert.ToInt32(command.ExecuteScalar(), CultureInfo.InvariantCulture) == 0) return;

        connection.CreateFunction<string?, string?>("catalog_audit_day", timestamp =>
            DateTimeOffset.TryParse(timestamp, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var time)
                ? CatalogDay(time) : null, isDeterministic: true);
        command.CommandText = """
            WITH catalog_history AS (
                SELECT EntityId,
                    MIN(CASE WHEN Operation='ثبت' THEN ChangedAt END) AS created,
                    MAX(CASE WHEN Operation='ویرایش' THEN ChangedAt END) AS edited
                FROM AuditLogs
                WHERE Area='آنالیز محصولات' AND EntityType='محصول' AND SourcePage='Analyses'
                    AND Operation IN ('ثبت','ویرایش')
                GROUP BY EntityId
            )
            UPDATE ProductRecipes AS catalog
            SET CatalogCreatedOn=COALESCE(catalog.CatalogCreatedOn,catalog_audit_day(history.created)),
                CatalogEditedOn=COALESCE(catalog.CatalogEditedOn,catalog_audit_day(history.edited))
            FROM catalog_history AS history
            WHERE history.EntityId=CAST(catalog.Id AS TEXT)
                AND ((catalog.CatalogCreatedOn IS NULL AND history.created IS NOT NULL)
                    OR (catalog.CatalogEditedOn IS NULL AND history.edited IS NOT NULL))
            """;
        command.ExecuteNonQuery();
    }
}
