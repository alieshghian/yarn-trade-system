using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using TextilePricingApp.Models;

namespace TextilePricingApp.Services;

public sealed record FabricGridRequest(int Page = 1, int PageSize = 100, string? Search = null,
    string? SearchMode = null, bool ReverseSearch = false, Dictionary<string, FabricGridFilter>? Filters = null,
    FabricGridSort[]? Sort = null, string? OptionsColumn = null, string? OptionsSearch = null, int? FocusId = null, bool LookupOrder = false);
public sealed record FabricGridSort(string Id, string Direction);
public sealed record FabricGridFilter(string[]? SelectedValues, string? SelectionMode, FabricGridCustom? Custom, FabricGridValueRule? ValueRule = null);
public sealed record FabricGridCustom(string Logic, FabricGridCondition? First, FabricGridCondition? Second);
public sealed record FabricGridCondition(string Operator, string? Value, string? SecondValue = null);
public sealed record FabricGridValueRule(string Kind, int Count = 10);
public sealed record FabricGridRow(int Id, string Code, string Name, string Group, string Type, string TypeLabel, string Unit, string Status, string StatusLabel, FabricWeftDesign? WeftDesign = null, decimal LegacyDensity = 0, decimal? KnittedGsm = null, decimal? KnitMetersPerKg = null, decimal? KnitGramsPerMeter = null, decimal? KnitFinishedWidthCm = null, string CreatedOn = "", string EditedOn = "", string LatestDate = "", bool NameOnly = false, string? ProductionKind = null, string? LayerType = null, int? BomDigitIndex = null, bool StandardBomCode = false, bool IsLegacy = false, bool CatalogColorDefined = false);
public sealed record CatalogGridPage<T>(IReadOnlyList<T> Items, int Total, int Page, int PageSize,
    IReadOnlyList<string>? FilterValues = null);

public sealed partial class AnalysisRepository
{
    private const string FabricLabel = "catalog_production_label(ProductType,COALESCE(CatalogDyeType,DyeType))";
    private const string FabricStatus = "CASE WHEN trim(ProductType)='لمینتی' THEN 'لمینتی' WHEN ProductStatus='SemiFinished' OR LayerType='نیمه آماده' THEN 'نیمه‌آماده' ELSE 'آماده' END";
    private const string FabricLatestDate = "catalog_persian_day(COALESCE(CatalogEditedOn,CatalogCreatedOn,''))";
    private static readonly Dictionary<string, string> FabricGridColumns = new(StringComparer.Ordinal)
    {
        ["code"] = "Code", ["name"] = "Name", ["group"] = "ProductGroupName", ["type"] = FabricLabel, ["status"] = FabricStatus,
        ["latestDate"] = FabricLatestDate,
        ["knitMetersPerKg"] = "COALESCE(CircularKnitMetersPerKg,'')",
        ["knitGramsPerMeter"] = "CASE WHEN CircularKnitMetersPerKg IS NOT NULL THEN GramPerMeter ELSE '' END"
    };
    public CatalogGridPage<FabricGridRow> QueryFabricCatalog(FabricGridRequest request)
    {
        EnsureInitialized();
        using var connection = OpenConnection();
        var dates = new Dictionary<string, string>(StringComparer.Ordinal);
        connection.CreateFunction<string, string>("catalog_persian_day", value =>
        {
            if (dates.TryGetValue(value, out var day)) return day;
            day = CatalogPersianDay(value);
            if (dates.Count < 1024) dates.Add(value, day);
            return day;
        }, isDeterministic: true);
        var labels = new Dictionary<(string Type, string Color), string>();
        connection.CreateFunction<string, string, string>("catalog_production_label",
            (type, color) =>
            {
                if (labels.TryGetValue((type, color), out var label)) return label;
                label = ProductionColor.Label(ProductTypeCatalog.FromStorage(type), color);
                if (labels.Count < 128) labels.Add((type, color), label);
                return label;
            }, isDeterministic: true);
        var protection = CatalogProtectionSql(CatalogTables(connection));
        using var schema = connection.CreateCommand();
        schema.CommandText = "SELECT COUNT(*) FROM pragma_table_info('ProductRecipes') WHERE name IN ('ProductionBomNumber','ProductionBomStem')";
        var bomColumns = Convert.ToInt32(schema.ExecuteScalar(), CultureInfo.InvariantCulture) == 2
            ? "ProductionBomNumber,ProductionBomStem" : "NULL,NULL";
        return CatalogGrid.Query(connection, request, FabricGridColumns, "ProductRecipes AS catalog",
            "trim(ProductType)<>'بازرگانی'", "Id,Code,Name,ProductGroupName,ProductType,MeasurementUnit,ProductStatus,LayerType,ProductionWeftDesign,WeftDensity,CircularKnitGsm,CircularKnitMetersPerKg,GramPerMeter,CircularKnitFinishedWidthCm," +
            "catalog_persian_day(COALESCE(CatalogCreatedOn,'')),catalog_persian_day(COALESCE(CatalogEditedOn,''))," + FabricLatestDate + "," + protection + ",COALESCE(CatalogDyeType,DyeType)," + bomColumns +
            ",COALESCE(CatalogCreatedOn,'')<'2026-11-27',CatalogDyeType IS NOT NULL", reader =>
        {
            var code = reader.GetString(1);
            var digitIndex = ProductionAnalysisRepository.WorkbenchBomDigitIndex(code,
                reader.IsDBNull(19) ? null : reader.GetInt32(19), reader.IsDBNull(20) ? null : reader.GetString(20));
            var type = ProductTypeCatalog.FromStorage(reader.GetString(4));
            var status = reader.GetString(7) == "نیمه آماده" ? ProductStatus.SemiFinished : ReadProductStatus(reader.GetString(6));
            return new FabricGridRow(reader.GetInt32(0), code, reader.GetString(2), reader.GetString(3),
                type.ToString(), ProductionColor.Label(type, reader.GetString(18)), reader.GetString(5), type == ProductType.Laminated ? "Laminated" : status.ToString(), FabricCatalogView.StatusLabel(type, status),
                reader.IsDBNull(8) ? null : JsonSerializer.Deserialize<FabricWeftDesign>(reader.GetString(8)),
                decimal.TryParse(reader.GetString(9), NumberStyles.Number, CultureInfo.InvariantCulture, out var density) ? density : 0,
                reader.IsDBNull(10) ? null : decimal.Parse(reader.GetString(10), CultureInfo.InvariantCulture),
                reader.IsDBNull(11) ? null : ReadDecimal(reader, 11),
                reader.IsDBNull(11) ? null : ReadDecimal(reader, 12),
                reader.IsDBNull(13) ? null : ReadDecimal(reader, 13), reader.GetString(14), reader.GetString(15), reader.GetString(16), reader.GetBoolean(17), ProductionColor.Selection(type, reader.GetString(18)), reader.GetString(7),
                digitIndex, ProductionAnalysisRepository.IsStandardBomCode(code, digitIndex), reader.GetBoolean(21), reader.GetBoolean(22));
        }, new HashSet<string> { "knitMetersPerKg", "knitGramsPerMeter" });
    }
}

internal static class CatalogGrid
{
    private static readonly Regex FabricWords = new(@"[^\p{L}\p{N}]+", RegexOptions.Compiled);
    private static readonly Regex FabricSpaces = new(@"\s+", RegexOptions.Compiled);

    // The count, page and filter choices share one database snapshot.
    public static CatalogGridPage<T> Query<T>(SqliteConnection connection, FabricGridRequest request,
        IReadOnlyDictionary<string, string> columns, string source, string restriction, string projection,
        Func<SqliteDataReader, T> readRow, IReadOnlySet<string>? numericColumns = null, string fallbackOrder = "Id DESC", string? priorityOrder = null)
    {
        // Display text repeats across rows and across the count and result queries.
        // Keep the cache request-local and bounded for large catalogs.
        var normalizedText = new Dictionary<string, string>(StringComparer.Ordinal);
        string Normalize(string value)
        {
            if (normalizedText.TryGetValue(value, out var normalized)) return normalized;
            normalized = NormalizeFabricText(value);
            if (normalizedText.Count < 4096) normalizedText.Add(value, normalized);
            return normalized;
        }
        connection.CreateFunction<string, string, string, bool>("fabric_match",
            (value, target, mode) => FabricMatch(Normalize(value), Normalize(target), mode), isDeterministic: true);
        connection.CreateFunction<string, string, string, int>("lookup_rank", LookupSearchText.Rank, isDeterministic: true);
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
            var lookup = request.LookupOrder && request.SearchMode == "contains";
            if (lookup) search = LookupSearchText.NormalizeNumbers(search);
            var mode = Parameter(lookup ? "lookupContains" : request.SearchMode is "contains" or "exact" ? request.SearchMode : "startsWith");
            string[] terms = request.SearchMode == "exact" ? [search] : search.Split(' ');
            var matches = new List<string>();
            foreach (var term in terms)
            {
                var value = Parameter(term);
                matches.Add("(" + string.Join(" OR ", columns.Values.Select(column => $"fabric_match({column},{value},{mode})")) + ")");
            }
            clauses.Add((request.ReverseSearch ? "NOT " : "") + "(" + string.Join(" AND ", matches) + ")");
        }

        var searchWhere = string.Join(" AND ", clauses);

        string Condition(string column, bool numeric, FabricGridCondition condition)
        {
            if (!numeric)
                return $"fabric_match({column},{Parameter(condition.Value ?? "")},{Parameter(condition.Operator)})";
            if (!TryNumber(condition.Value, out var value)) return "0";
            var number = $"CAST(NULLIF({column},'') AS REAL)";
            if (condition.Operator == "between")
            {
                if (!TryNumber(condition.SecondValue, out var end)) return "0";
                return $"{number} BETWEEN {Parameter(Math.Min(value, end))} AND {Parameter(Math.Max(value, end))}";
            }
            var comparison = condition.Operator switch
            {
                "equals" => "=", "notEquals" => "<>", "greaterThan" => ">", "greaterOrEqual" => ">=",
                "lessThan" => "<", "lessOrEqual" => "<=", _ => null
            };
            return comparison is null ? "0" : $"{number} {comparison} {Parameter(value)}";
        }

        foreach (var (key, filter) in request.Filters ?? [])
        {
            if (key == request.OptionsColumn || filter is null || !columns.TryGetValue(key, out var column)) continue;
            var numeric = numericColumns?.Contains(key) == true;
            if (filter.SelectedValues is { } values)
            {
                var checklist = Parameter(JsonSerializer.Serialize(values.Select(value => value == "\0blank" ? "" : value)));
                var valueKey = $"CASE WHEN coalesce({column},'')='' THEN '' ELSE 'string:'||{column} END";
                clauses.Add($"({valueKey}) {(filter.SelectionMode == "exclude" ? "NOT IN" : "IN")} (SELECT value FROM json_each({checklist}))");
            }
            if (filter.Custom is { First: { } first } custom)
            {
                var firstSql = Condition(column, numeric, first);
                clauses.Add(custom.Second is { } second
                    ? $"({firstSql} {(custom.Logic == "and" ? "AND" : "OR")} {Condition(column, numeric, second)})"
                    : firstSql);
            }
            if (numeric && filter.ValueRule is { } rule)
            {
                var number = $"CAST(NULLIF({column},'') AS REAL)";
                var numbers = $"FROM {source} WHERE {searchWhere} AND {number} IS NOT NULL";
                if (rule.Kind is "aboveAverage" or "belowAverage")
                    clauses.Add($"{number} {(rule.Kind == "aboveAverage" ? ">" : "<")} (SELECT AVG({number}) {numbers})");
                else if (rule.Kind is "top" or "bottom")
                {
                    var top = rule.Kind == "top";
                    var count = Parameter(Math.Clamp(rule.Count, 1, 500));
                    clauses.Add($"{number} {(top ? ">=" : "<=")} (SELECT {(top ? "MIN" : "MAX")}(value) FROM (SELECT {number} AS value {numbers} ORDER BY value {(top ? "DESC" : "ASC")} LIMIT {count}))");
                }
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
        if (total <= ((long)page - 1) * size)
            return new CatalogGridPage<T>([], total, page, size);
        var sort = new List<string>();
        foreach (var criterion in request.Sort ?? [])
        {
            if (criterion?.Id is { } key && columns.TryGetValue(key, out var column))
                sort.Add($"{(numericColumns?.Contains(key) == true ? $"CAST({column} AS REAL)" : $"{column} COLLATE fabric_order")} {(criterion.Direction == "desc" ? "DESC" : "ASC")}");
        }
        if (sort.Count == 0 && request.LookupOrder && search.Length > 0 && !request.ReverseSearch &&
            columns.TryGetValue("code", out var code) && columns.TryGetValue("name", out var name))
            sort.Add($"lookup_rank({code},{name},{Parameter(search)})");
        if (sort.Count == 0 && request.FocusId is not null and not 0)
            sort.Add($"(Id={Parameter(request.FocusId.Value)}) DESC");
        if (priorityOrder is not null) sort.Insert(0, priorityOrder);
        sort.Add(fallbackOrder);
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

    private static bool TryNumber(string? value, out double number) =>
        double.TryParse(NormalizeFabricText(value ?? "").Replace('٫', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out number)
        && double.IsFinite(number);

    internal static string NormalizeFabricText(string value)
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
        return mode switch
        {
            "exact" or "equals" => value == target,
            "notEquals" => value != target,
            "contains" => value.Contains(target, StringComparison.Ordinal),
            "lookupContains" => LookupSearchText.NormalizeNumbers(value).Contains(target, StringComparison.Ordinal)
                && LookupSearchText.MatchesCompoundNumbers(value, target),
            "notContains" => !value.Contains(target, StringComparison.Ordinal),
            "beginsWith" => value.StartsWith(target, StringComparison.Ordinal),
            "endsWith" => value.EndsWith(target, StringComparison.Ordinal),
            "startsWith" => StartsWithWord(value, target),
            _ => false
        };
    }

    private static bool StartsWithWord(string value, string target)
    {
        var remainder = value.AsSpan();
        if (remainder.StartsWith(target, StringComparison.Ordinal)) return true;
        if (FabricWords.IsMatch(target)) return false;
        foreach (var separator in FabricWords.EnumerateMatches(remainder))
        {
            var start = separator.Index + separator.Length;
            if (remainder[start..].StartsWith(target, StringComparison.Ordinal)) return true;
        }
        return false;
    }
}
