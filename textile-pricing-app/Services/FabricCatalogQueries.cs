using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using TextilePricingApp.Models;

namespace TextilePricingApp.Services;

public sealed record FabricGridRequest(int Page = 1, int PageSize = 100, string? Search = null,
    string? SearchMode = null, bool ReverseSearch = false, Dictionary<string, FabricGridFilter>? Filters = null,
    FabricGridSort[]? Sort = null, string? OptionsColumn = null, string? OptionsSearch = null, int? FocusId = null);
public sealed record FabricGridSort(string Id, string Direction);
public sealed record FabricGridFilter(string[]? SelectedValues, string? SelectionMode, FabricGridCustom? Custom);
public sealed record FabricGridCustom(string Logic, FabricGridCondition? First, FabricGridCondition? Second);
public sealed record FabricGridCondition(string Operator, string? Value);
public sealed record FabricGridRow(int Id, string Code, string Name, string Group, string Type, string TypeLabel, string Unit, string Status, string StatusLabel);
public sealed record CatalogGridPage<T>(IReadOnlyList<T> Items, int Total, int Page, int PageSize,
    IReadOnlyList<string>? FilterValues = null);

public sealed partial class AnalysisRepository
{
    private const string FabricLabel = "CASE WHEN trim(ProductType) IN ('بافت و تکمیل','آستری','لمینتی','رنگرزی') THEN trim(ProductType) ELSE 'نوع قدیمی تعیین‌نشده' END";
    private const string FabricStatus = "CASE WHEN trim(ProductType)='لمینتی' THEN 'لمینتی' WHEN ProductStatus='SemiFinished' OR LayerType='نیمه آماده' THEN 'نیمه‌آماده' ELSE 'آماده' END";
    private static readonly Dictionary<string, string> FabricGridColumns = new(StringComparer.Ordinal)
    {
        ["code"] = "Code", ["name"] = "Name", ["group"] = "ProductGroupName", ["type"] = FabricLabel, ["status"] = FabricStatus
    };
    public CatalogGridPage<FabricGridRow> QueryFabricCatalog(FabricGridRequest request)
    {
        EnsureInitialized();
        using var connection = OpenConnection();
        return CatalogGrid.Query(connection, request, FabricGridColumns, "ProductRecipes",
            "trim(ProductType)<>'بازرگانی'", "Id,Code,Name,ProductGroupName,ProductType,MeasurementUnit,ProductStatus,LayerType", reader =>
        {
            var type = ProductTypeCatalog.FromStorage(reader.GetString(4));
            var status = reader.GetString(7) == "نیمه آماده" ? ProductStatus.SemiFinished : ReadProductStatus(reader.GetString(6));
            return new FabricGridRow(reader.GetInt32(0), reader.GetString(1), reader.GetString(2), reader.GetString(3),
                type.ToString(), ProductTypeCatalog.Label(type), reader.GetString(5), type == ProductType.Laminated ? "Laminated" : status.ToString(), FabricCatalogView.StatusLabel(type, status));
        });
    }
}

internal static class CatalogGrid
{
    private static readonly Regex FabricWords = new(@"[^\p{L}\p{N}]+", RegexOptions.Compiled);
    private static readonly Regex FabricSpaces = new(@"\s+", RegexOptions.Compiled);

    // The count, page and filter choices share one database snapshot.
    public static CatalogGridPage<T> Query<T>(SqliteConnection connection, FabricGridRequest request,
        IReadOnlyDictionary<string, string> columns, string source, string restriction, string projection,
        Func<SqliteDataReader, T> readRow, IReadOnlySet<string>? numericColumns = null)
    {
        connection.CreateFunction<string, string, string, bool>("fabric_match", FabricMatch, isDeterministic: true);
        connection.CreateCollation("fabric_order", (a, b) => CultureInfo.GetCultureInfo("fa-IR").CompareInfo.Compare(a, b,
            CompareOptions.IgnoreCase | CompareOptions.IgnoreNonSpace));
        using var transaction = connection.BeginTransaction(deferred: true);
        using var command = connection.CreateCommand();
        command.Transaction = transaction;

        string Parameter(object value)
        {
            var name = "$p" + command.Parameters.Count;
            command.Parameters.AddWithValue(name, value);
            return name;
        }

        var clauses = new List<string> { restriction };
        var input = (request.Search ?? "").Trim();
        var search = NormalizeFabricText(input[..Math.Min(input.Length, 300)]);
        if (search.Length > 0)
        {
            var mode = Parameter(request.SearchMode is "contains" or "exact" ? request.SearchMode : "startsWith");
            string[] terms = request.SearchMode == "exact" ? [search] : search.Split(' ');
            var matches = new List<string>();
            foreach (var term in terms)
            {
                var value = Parameter(term);
                matches.Add("(" + string.Join(" OR ", columns.Values.Select(column => $"fabric_match({column},{value},{mode})")) + ")");
            }
            clauses.Add((request.ReverseSearch ? "NOT " : "") + "(" + string.Join(" AND ", matches) + ")");
        }

        string Condition(string column, FabricGridCondition condition) =>
            $"fabric_match({column},{Parameter(condition.Value ?? "")},{Parameter(condition.Operator ?? "")})";

        foreach (var (key, filter) in request.Filters ?? [])
        {
            if (key == request.OptionsColumn || filter is null || !columns.TryGetValue(key, out var column)) continue;
            if (filter.SelectedValues is { } values)
            {
                var checklist = Parameter(JsonSerializer.Serialize(values.Select(value => value == "\0blank" ? "" : value)));
                var valueKey = $"CASE WHEN coalesce({column},'')='' THEN '' ELSE 'string:'||{column} END";
                clauses.Add($"({valueKey}) {(filter.SelectionMode == "exclude" ? "NOT IN" : "IN")} (SELECT value FROM json_each({checklist}))");
            }
            if (filter.Custom is { First: { } first } custom)
            {
                var firstSql = Condition(column, first);
                clauses.Add(custom.Second is { } second
                    ? $"({firstSql} {(custom.Logic == "and" ? "AND" : "OR")} {Condition(column, second)})"
                    : firstSql);
            }
        }

        var page = Math.Max(1, request.Page);
        var size = Math.Clamp(request.PageSize, 1, 100);
        if (request.OptionsColumn is { } optionKey && columns.TryGetValue(optionKey, out var optionColumn))
        {
            if (!string.IsNullOrWhiteSpace(request.OptionsSearch))
            {
                clauses.Add($"fabric_match({optionColumn},{Parameter(NormalizeFabricText(request.OptionsSearch))},'contains')");
            }
            command.CommandText = $"SELECT DISTINCT {optionColumn} FROM {source} WHERE {string.Join(" AND ", clauses)} ORDER BY 1 COLLATE fabric_order LIMIT 100";
            using var options = command.ExecuteReader();
            var values = new List<string>();
            while (options.Read()) values.Add(options.IsDBNull(0) ? "" : options.GetString(0));
            return new CatalogGridPage<T>([], values.Count, page, size, values);
        }

        var where = string.Join(" AND ", clauses);
        command.CommandText = $"SELECT count(*) FROM {source} WHERE {where}";
        var total = Convert.ToInt32(command.ExecuteScalar(), CultureInfo.InvariantCulture);
        var sort = new List<string>();
        foreach (var criterion in request.Sort ?? [])
        {
            if (criterion?.Id is { } key && columns.TryGetValue(key, out var column))
                sort.Add($"{(numericColumns?.Contains(key) == true ? $"CAST({column} AS REAL)" : $"{column} COLLATE fabric_order")} {(criterion.Direction == "desc" ? "DESC" : "ASC")}");
        }
        if (sort.Count == 0 && request.FocusId is > 0)
            sort.Add($"(Id={Parameter(request.FocusId.Value)}) DESC");
        sort.Add("Id DESC");
        command.CommandText = $"""
            SELECT {projection} FROM {source}
            WHERE {where} ORDER BY {string.Join(", ", sort)}
            LIMIT {Parameter(size)} OFFSET {Parameter(((long)page - 1) * size)}
            """;
        using var reader = command.ExecuteReader();
        var rows = new List<T>(size);
        while (reader.Read()) rows.Add(readRow(reader));
        return new CatalogGridPage<T>(rows, total, page, size);
    }

    private static string NormalizeFabricText(string value)
    {
        var text = new StringBuilder(value.Length);
        foreach (var character in value.Normalize(NormalizationForm.FormKC))
        {
            if (character is 'ـ' or '\u200e' or '\u200f' or '\u061c') continue;
            text.Append(character switch
            {
                'ي' or 'ى' => 'ی',
                'ك' => 'ک',
                'آ' or 'أ' or 'إ' or 'ٱ' => 'ا',
                '\u200c' or '\u200d' => ' ',
                >= '۰' and <= '۹' => (char)('0' + character - '۰'),
                >= '٠' and <= '٩' => (char)('0' + character - '٠'),
                _ => char.ToUpperInvariant(character)
            });
        }
        return FabricSpaces.Replace(text.ToString().Trim(), " ");
    }

    private static bool FabricMatch(string value, string target, string mode)
    {
        value = NormalizeFabricText(value);
        target = NormalizeFabricText(target);
        return mode switch
        {
            "exact" or "equals" => value == target,
            "notEquals" => value != target,
            "contains" => value.Contains(target, StringComparison.Ordinal),
            "notContains" => !value.Contains(target, StringComparison.Ordinal),
            "beginsWith" => value.StartsWith(target, StringComparison.Ordinal),
            "endsWith" => value.EndsWith(target, StringComparison.Ordinal),
            "startsWith" => FabricWords.Split(value).Any(word => word.StartsWith(target, StringComparison.Ordinal)),
            _ => false
        };
    }
}
