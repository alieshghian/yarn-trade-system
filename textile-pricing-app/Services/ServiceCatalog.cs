using System.Globalization;
using System.Text.RegularExpressions;
using Microsoft.Data.Sqlite;
using TextilePricingApp.Models;

namespace TextilePricingApp.Services;

public sealed record ServiceCatalogRow(int Id, string Code, string Name, string Type, string Unit, string Status);

public sealed record ServiceTypeOption(string Name, IReadOnlyList<string> Units);

public sealed record ServiceCatalogInput(int Id, string? Name, string? Type, string? Unit, bool ConfirmSimilar = false);

public sealed record ServiceCatalogSave(int Id = 0, string? Error = null, IReadOnlyList<ServiceCatalogRow>? Similar = null, string? Code = null, bool NameDuplicate = false);

public sealed record ServiceCatalogGridPage(IReadOnlyList<ServiceCatalogRow> Items, int Total, int Page, int PageSize,
    IReadOnlyList<string>? FilterValues, string? Duplicate);

public sealed partial class MaterialRepository
{
    public static IReadOnlyList<ServiceTypeOption> ServiceTypes { get; } =
    [
        new("چله‌کشی", [MeasurementUnitCatalog.Kilogram]),
        new("بافت", [MeasurementUnitCatalog.Meter]),
        new("تکمیل", [MeasurementUnitCatalog.Meter]),
        new("بافت آستری", [MeasurementUnitCatalog.Kilogram]),
        new("تکمیل آستری", [MeasurementUnitCatalog.Kilogram]),
        new("خارزنی آستری", [MeasurementUnitCatalog.Kilogram]),
        new("رنگرزی", [MeasurementUnitCatalog.Kilogram, MeasurementUnitCatalog.Meter]),
        new("لمینیت", []),
        new("بسته‌بندی", [MeasurementUnitCatalog.Meter]),
        new("سایر", [])
    ];

    private const string ServiceSource = "Materials m JOIN CatalogServiceCodes c ON c.MaterialId=m.Id LEFT JOIN CatalogServiceDefinitions d ON d.MaterialId=m.Id";
    private const string ServiceFilter = "trim(m.Kind)='خدمت'";
    private const string ServiceCode = "CAST(c.Code AS TEXT)";
    private const string ServiceType = "coalesce(d.ServiceType,'')";
    private const string ServiceStatus = "CASE WHEN d.IsLegacy=0 THEN 'ثبت‌شده' ELSE 'خدمت قدیمی' END";
    private const string ServiceProjection = "m.Id," + ServiceCode + ",m.Name," + ServiceType + ",m.MeasurementUnit," + ServiceStatus;
    private static readonly Dictionary<string, string> ServiceGridColumns = new()
    {
        ["code"] = ServiceCode, ["name"] = "m.Name", ["type"] = ServiceType,
        ["unit"] = "m.MeasurementUnit", ["status"] = ServiceStatus
    };

    public ServiceCatalogGridPage QueryServiceCatalog(FabricGridRequest request, string? nameQuery = null, int editingId = 0)
    {
        EnsureInitialized();
        using var connection = OpenConnection();
        var filter = ServiceFilter;
        string? priority = null;
        string? duplicate = null;
        var search = ServiceName.Parse(nameQuery is { Length: > 160 } ? nameQuery[..160] : nameQuery ?? "");
        if (search.Words.Length > 0)
        {
            connection.CreateFunction<string, int>("service_name_rank", name => search.Rank(ServiceName.Parse(name)), isDeterministic: true);
            filter += " AND service_name_rank(m.Name)>0";
            priority = "service_name_rank(m.Name) DESC";
            if (request.OptionsColumn is null && request.Page == 1)
            {
                using var command = connection.CreateCommand();
                command.CommandText = $"SELECT {ServiceProjection} FROM {ServiceSource} WHERE {ServiceFilter} ORDER BY c.Code";
                using var reader = command.ExecuteReader();
                var rows = new List<ServiceCatalogRow>();
                while (reader.Read()) rows.Add(ReadServiceCatalogRow(reader));
                duplicate = DuplicateServiceMessage(rows, search, editingId);
            }
        }
        var page = CatalogGrid.Query(connection, request, ServiceGridColumns, ServiceSource, filter,
            ServiceProjection, ReadServiceCatalogRow, new HashSet<string> { "code" }, "c.Code ASC", priority);
        return new(page.Items, page.Total, page.Page, page.PageSize, page.FilterValues, duplicate);
    }

    public ServiceCatalogSave SaveServiceDefinition(ServiceCatalogInput input)
    {
        var name = input.Name?.Trim() ?? "";
        var type = input.Type?.Trim() ?? "";
        var unit = input.Unit?.Trim() ?? "";
        var serviceName = ServiceName.Parse(name);
        if (serviceName.Words.Length == 0 || name.Length > 160)
            return new(Error: "نام خدمت را وارد کنید. حداکثر ۱۶۰ نویسه مجاز است.");
        var definition = ServiceTypes.FirstOrDefault(option => option.Name == type);
        if (type.Length > 0 && definition is null)
            return new(Error: "نوع خدمت را از فهرست انتخاب کنید.");
        if (definition?.Units is { Count: > 0 } allowedUnits)
        {
            if (unit.Length == 0)
                unit = allowedUnits[0];
            else if (!allowedUnits.Contains(unit))
                return new(Error: $"واحد مجاز برای {type} {string.Join(" یا ", allowedUnits)} است.");
        }
        if (!MeasurementUnitCatalog.IsValid(unit))
            return new(Error: "واحد اندازه‌گیری را انتخاب کنید.");

        EnsureInitialized();
        using var connection = OpenConnection();
        using var transaction = connection.BeginTransaction(deferred: false);
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = $"SELECT {ServiceProjection} FROM {ServiceSource} WHERE {ServiceFilter} ORDER BY c.Code";
        var records = new List<ServiceCatalogRow>();
        using (var reader = command.ExecuteReader())
            while (reader.Read()) records.Add(ReadServiceCatalogRow(reader));

        var previous = records.Find(row => row.Id == input.Id);
        if (input.Id != 0 && previous is null)
            return new(Error: "خدمت انتخاب‌شده در فهرست موجود نیست.");
        if (type.Length == 0 && (previous is null || previous.Type.Length > 0))
            return new(Error: "نوع خدمت را انتخاب کنید.");

        var sameIdentity = previous is not null && serviceName.IsDuplicateOf(ServiceName.Parse(previous.Name)) && previous.Type == type;
        if (DuplicateServiceMessage(records, serviceName, input.Id) is { } duplicate)
            return new(Error: duplicate, NameDuplicate: true);
        command.CommandText = "SELECT EXISTS(SELECT 1 FROM Materials WHERE Name=$name AND Id<>$id)";
        command.Parameters.AddWithValue("$name", name);
        command.Parameters.AddWithValue("$id", input.Id);
        if (Convert.ToInt32(command.ExecuteScalar(), CultureInfo.InvariantCulture) != 0)
            return new(Error: "این نام قبلاً استفاده شده است. برای یک خدمت متفاوت، ویژگی متمایز آن را در نام بنویسید.");

        if (!sameIdentity && !input.ConfirmSimilar)
        {
            var similar = records.Where(row => row.Id != input.Id)
                .Select(row => (Row: row, Name: ServiceName.Parse(row.Name)))
                .Where(candidate => serviceName.Rank(candidate.Name) >= ServiceName.AllWordsMatch ||
                    candidate.Name.Rank(serviceName) >= ServiceName.AllWordsMatch)
                .OrderByDescending(candidate => serviceName.Rank(candidate.Name))
                .ThenBy(candidate => candidate.Row.Id)
                .Take(5).Select(candidate => candidate.Row).ToArray();
            if (similar.Length > 0) return new(Similar: similar);
        }

        command.Parameters.AddWithValue("$unit", unit);
        int id;
        if (previous is null)
        {
            command.Parameters.AddWithValue("$unpricedAt", StoreDateTime(DateTime.UnixEpoch));
            command.CommandText = """
                INSERT INTO Materials (Name, Kind, Price, Unit, MeasurementUnit, RialPrice, LastEditedAt)
                VALUES ($name, 'خدمت', '0', 'ریال', $unit, '0', $unpricedAt)
                RETURNING Id
                """;
            id = Convert.ToInt32(command.ExecuteScalar(), CultureInfo.InvariantCulture);
        }
        else
        {
            id = previous.Id;
            command.CommandText = "UPDATE Materials SET Name=$name, MeasurementUnit=$unit WHERE Id=$id";
            command.ExecuteNonQuery();
            if (previous.Name != name) SyncProductComponentMaterialName(connection, id, name, transaction, previous.Name);
        }

        command.Parameters["$id"].Value = id;
        command.Parameters.AddWithValue("$type", type);
        command.Parameters.AddWithValue("$legacy", previous?.Status == "خدمت قدیمی" ? 1 : 0);
        command.CommandText = """
            INSERT INTO CatalogServiceDefinitions (MaterialId, ServiceType, IsLegacy)
            VALUES ($id, $type, $legacy)
            ON CONFLICT(MaterialId) DO UPDATE SET ServiceType=excluded.ServiceType
            """;
        command.ExecuteNonQuery();
        command.CommandText = "SELECT CAST(Code AS TEXT) FROM CatalogServiceCodes WHERE MaterialId=$id";
        var code = (string)command.ExecuteScalar()!;
        transaction.Commit();
        var operation = previous is null ? "ثبت" : "ویرایش";
        _auditLogs.AddMany([
            AuditLogRepository.Create("اطلاعات پایه", "خدمت", id.ToString(CultureInfo.InvariantCulture), name,
                "نام", previous?.Name, name, operation, "Text", "ServiceCatalog"),
            AuditLogRepository.Create("اطلاعات پایه", "خدمت", id.ToString(CultureInfo.InvariantCulture), name,
                "نوع خدمت", previous?.Type, type, operation, "Text", "ServiceCatalog"),
            AuditLogRepository.Create("اطلاعات پایه", "خدمت", id.ToString(CultureInfo.InvariantCulture), name,
                "واحد", previous?.Unit, unit, operation, "Text", "ServiceCatalog")
        ]);
        return new(id, Code: code);
    }

    private static ServiceCatalogRow ReadServiceCatalogRow(SqliteDataReader row) =>
        new(row.GetInt32(0), row.GetString(1), row.GetString(2), row.GetString(3), row.GetString(4), row.GetString(5));

    private static string? DuplicateServiceMessage(IReadOnlyList<ServiceCatalogRow> records, ServiceName name, int editingId)
    {
        var current = records.FirstOrDefault(row => row.Id == editingId);
        if (current is not null && name.Ordered == ServiceName.Parse(current.Name).Ordered)
            return null;
        var duplicate = records.FirstOrDefault(row => row.Id != editingId && name.IsDuplicateOf(ServiceName.Parse(row.Name)));
        return duplicate is null ? null : $"کد {duplicate.Code} قبلاً ثبت شده است.";
    }

    private sealed class ServiceName(string[] words)
    {
        public const int AllWordsMatch = 2_000_000;
        private static readonly Regex WordPattern = new(@"[\p{L}]+|[0-9]+(?:/[0-9]+)*|[\p{N}]+", RegexOptions.Compiled);
        public string[] Words { get; } = words;
        public string Ordered { get; } = string.Join(" ", words);
        private string Compact { get; } = string.Concat(words);
        private string Unordered { get; } = string.Join(" ", words.Order(StringComparer.Ordinal));

        public static ServiceName Parse(string text) =>
            new(WordPattern.Matches(LookupSearchText.NormalizeNumbers(CatalogGrid.NormalizeFabricText(text)))
                .Select(match => match.Value).ToArray());

        public bool IsDuplicateOf(ServiceName other) => Compact == other.Compact || Unordered == other.Unordered;

        public int Rank(ServiceName candidate)
        {
            if (Ordered == candidate.Ordered) return 4_000_000;
            if (IsDuplicateOf(candidate)) return 3_000_000;

            // Count each candidate word once. Match whole words before incomplete words.
            var available = candidate.Words.ToList();
            var partial = new List<string>();
            foreach (var word in Words)
            {
                if (!available.Remove(word)) partial.Add(word);
            }
            var exact = Words.Length - partial.Count;
            var prefixes = 0;
            foreach (var word in partial.OrderByDescending(word => word.Length))
            {
                var index = available.FindIndex(value => value.StartsWith(word, StringComparison.Ordinal));
                if (index < 0) continue;
                available.RemoveAt(index);
                prefixes++;
            }
            if (exact + prefixes == 0) return 0;
            var tier = exact + prefixes == Words.Length ? AllWordsMatch : 1_000_000;
            return tier + exact * 1000 + prefixes * 100 - candidate.Words.Length;
        }
    }
}
