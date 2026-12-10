using System.Text.RegularExpressions;
using Microsoft.Data.Sqlite;

namespace TextilePricingApp.Services;

public sealed partial class AnalysisRepository
{
    private static readonly Regex WovenCatalogCode = new(
        @"\A([0-9]{4})0?(?:([A-Z])([0-9]{1,2}))?\z", RegexOptions.CultureInvariant);

    private static string CatalogCodeKey(string code)
    {
        var normalized = CatalogGrid.NormalizeFabricText(code);
        var match = WovenCatalogCode.Match(normalized);
        if (!match.Success) return normalized;
        var suffix = match.Groups[3].Value;
        if (suffix.Length == 2 && suffix[0] == '0') suffix = suffix[1..];
        return match.Groups[1].Value + match.Groups[2].Value + suffix;
    }

    private static string CatalogCodeConflicts(SqliteCommand command, string code, int exceptId, bool includeDrafts)
    {
        command.Connection!.CreateFunction<string, string>("catalog_code_key", CatalogCodeKey, isDeterministic: true);
        command.Parameters.AddWithValue("$catalogCodeKey", CatalogCodeKey(code));
        command.Parameters.AddWithValue("$exceptId", exceptId);
        const string catalog = "SELECT Code FROM ProductRecipes WHERE Id<>$exceptId AND catalog_code_key(Code)=$catalogCodeKey";
        const string drafts = "SELECT Code FROM ProductionProducts WHERE ($exceptId=0 OR LegacyRecipeId IS NOT $exceptId) AND catalog_code_key(Code)=$catalogCodeKey";
        return includeDrafts ? catalog + " UNION ALL " + drafts : catalog;
    }

    public string? FindCatalogCodeConflict(string code, int exceptId = 0)
    {
        EnsureInitialized();
        using var connection = OpenConnection();
        using var command = connection.CreateCommand();
        command.CommandText = CatalogCodeConflicts(command, code, exceptId, CatalogTables(connection).Contains("ProductionProducts")) + " LIMIT 1";
        return command.ExecuteScalar() as string;
    }
}
