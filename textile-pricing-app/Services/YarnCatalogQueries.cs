using System.Globalization;
using System.Text.Json;
using TextilePricingApp.Models;

namespace TextilePricingApp.Services;

public sealed record RegisteredYarn(int Id, string Code, string Name, CatalogYarnDefinition Definition);

public sealed record YarnGridRow(int Id, string Code, string Name, string Count, string CountUnit, string Plies,
    string Denier, string Unit, string Status, CatalogYarnDefinition Definition);

public sealed partial class MaterialRepository
{
    private static readonly IReadOnlySet<string> YarnNumericColumns =
        new HashSet<string>(["count", "plies", "denier"]);
    private static readonly string YarnUnits = "CASE json_extract(d.DefinitionJson,'$.CountSystem') " +
        string.Join(" ", Enum.GetValues<YarnCountSystem>().Select(unit => $"WHEN {(int)unit} THEN '{CatalogYarnDefinition.UnitLabel(unit)}'")) + " ELSE '' END";
    private static readonly IReadOnlyDictionary<string, string> YarnColumns = new Dictionary<string, string>
    {
        ["code"] = "COALESCE(d.Code,CAST(m.Id AS TEXT))",
        ["name"] = "m.Name",
        ["count"] = "CASE WHEN json_extract(d.DefinitionJson,'$.Count') > 0 THEN rtrim(rtrim(printf('%.6f',json_extract(d.DefinitionJson,'$.Count')),'0'),'.') ELSE '' END",
        ["countUnit"] = "COALESCE(json_extract(d.DefinitionJson,'$.CountUnitName')," + YarnUnits + ")",
        ["plies"] = "COALESCE(CAST(json_extract(d.DefinitionJson,'$.Plies') AS TEXT),'')",
        ["denier"] = "yarn_denier(d.DefinitionJson)",
        ["unit"] = "m.MeasurementUnit",
        ["status"] = "yarn_status(d.DefinitionJson)"
    };

    public IReadOnlyList<YarnCountUnit> YarnCountUnits()
    {
        EnsureInitialized();
        using var connection = OpenConnection();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT Name, CountSystem FROM CatalogYarnCountUnits ORDER BY Name";
        using var reader = command.ExecuteReader();
        var units = new List<YarnCountUnit>();
        while (reader.Read()) units.Add(new(reader.GetString(0), (YarnCountSystem)reader.GetInt32(1)));
        return units;
    }

    public static string NormalizeYarnCountUnit(string name) => CatalogGrid.NormalizeFabricText(name);

    public bool TryAddYarnCountUnit(YarnCountUnit unit)
    {
        EnsureInitialized();
        using var connection = OpenConnection();
        using var command = connection.CreateCommand();
        command.CommandText = "INSERT OR IGNORE INTO CatalogYarnCountUnits (NormalizedName, Name, CountSystem) VALUES ($key, $name, $system)";
        command.Parameters.AddWithValue("$key", NormalizeYarnCountUnit(unit.Name));
        command.Parameters.AddWithValue("$name", unit.Name);
        command.Parameters.AddWithValue("$system", (int)unit.System);
        return command.ExecuteNonQuery() == 1;
    }

    // Family synonyms are used to find evidence in saved definitions.
    public static readonly string[][] YarnCountFamilies =
        [["شانل", "شنیل", "شنل"], ["اسپان"], ["DTY", "دی تی وای"], ["FDY", "اف دی وای"]];

    public IReadOnlyDictionary<string, string> YarnCountSuggestions(IReadOnlyDictionary<int, CatalogYarnDefinition> definitions)
    {
        var yarns = GetByKind("نخ", take: -1).Where(row => definitions.ContainsKey(row.Id))
            .Select(row => (Name: NormalizeYarnCountUnit(row.Name), Definition: definitions[row.Id])).ToArray();
        var suggestions = new Dictionary<string, string>();
        foreach (var family in YarnCountFamilies)
        {
            var words = family.Select(NormalizeYarnCountUnit).ToArray();
            var matches = yarns.Where(yarn => yarn.Definition.CountSystem is >= YarnCountSystem.Denier and <= YarnCountSystem.Ne &&
                words.Any(word => ContainsWord(yarn.Name, word)))
                .GroupBy(yarn => yarn.Definition.CountSystem!.Value).OrderByDescending(group => group.Count()).ToArray();
            if (matches.Length != 0 && matches[0].Count() > matches.Skip(1).Sum(group => group.Count()))
                foreach (var word in words) suggestions[word] = matches[0].Key.ToString();
        }
        return suggestions;

        static bool ContainsWord(string text, string word) =>
            (" " + text + " ").Contains(" " + word + " ", StringComparison.OrdinalIgnoreCase);
    }

    public IReadOnlyList<RegisteredYarn> RegisteredYarns()
    {
        EnsureInitialized();
        using var connection = OpenConnection();
        return ReadRegisteredYarns(connection, null);
    }

    private static IReadOnlyList<RegisteredYarn> ReadRegisteredYarns(
        Microsoft.Data.Sqlite.SqliteConnection connection, Microsoft.Data.Sqlite.SqliteTransaction? transaction)
    {
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = """
            SELECT m.Id, COALESCE(d.Code, CAST(m.Id AS TEXT)), m.Name, d.DefinitionJson
            FROM Materials m LEFT JOIN CatalogYarnDefinitions d ON d.MaterialId=m.Id
            WHERE trim(m.Kind)='نخ'
            ORDER BY m.Id
            """;
        using var reader = command.ExecuteReader();
        var rows = new List<RegisteredYarn>();
        while (reader.Read())
        {
            var name = reader.GetString(2);
            var definition = reader.IsDBNull(3) ? new CatalogYarnDefinition { ShortName = name }
                : JsonSerializer.Deserialize<CatalogYarnDefinition>(reader.GetString(3))!;
            rows.Add(new(reader.GetInt32(0), reader.GetString(1), name, definition));
        }
        return rows;
    }

    public static RegisteredYarn? FindYarnDuplicate(IEnumerable<RegisteredYarn> rows, int id,
        CatalogYarnDefinition yarn, string? fullName = null)
    {
        var current = YarnIdentity(yarn);
        var display = CatalogGrid.NormalizeFabricText(fullName ?? "");
        return rows.FirstOrDefault(row => row.Id != id &&
            (display.Length != 0 && CatalogGrid.NormalizeFabricText(row.Name) == display ||
             current.Count > 0 && current.System is not null && row.Definition.Count > 0 && SameYarn(current, YarnIdentity(row.Definition))));

        static bool SameYarn(YarnSpecification a, YarnSpecification b) =>
            a.Count == b.Count && a.System == b.System && a.Plies == b.Plies && a.Cuts == b.Cuts &&
            (a.Name == b.Name || a.Name.StartsWith(b.Name + " ", StringComparison.Ordinal) ||
             b.Name.StartsWith(a.Name + " ", StringComparison.Ordinal));
    }

    internal static bool SameYarnIdentity(CatalogYarnDefinition left, CatalogYarnDefinition right) =>
        YarnIdentity(left) == YarnIdentity(right);

    private sealed record YarnSpecification(string Name, decimal Count, YarnCountSystem? System, int Plies, int? Cuts);

    private static readonly string[] WarpNamePrefixes = ["چله ", "چلهی ", "چله ی ", "چلهٔ ", "چلۀ "];

    private static YarnSpecification YarnIdentity(CatalogYarnDefinition definition)
    {
        var plies = definition.CountSystem == YarnCountSystem.Micron ? 1 : Math.Max(1, definition.Plies ?? 1);
        var count = definition.Count;
        if (definition.SinglePlyCount && plies > 1)
            count = definition.CountSystem is YarnCountSystem.Nm or YarnCountSystem.Ne ? count / plies : count * plies;
        var name = CatalogGrid.NormalizeFabricText(definition.ShortName + " " + definition.Description);
        foreach (var prefix in WarpNamePrefixes)
        {
            if (!name.StartsWith(prefix, StringComparison.Ordinal)) continue;
            name = name[prefix.Length..];
            break;
        }
        return new(name,
            decimal.Round(count, 6), definition.CountSystem, plies,
            definition.CountSystem == YarnCountSystem.Micron ? definition.CutsPerInch : null);
    }

    private static void RejectDuplicateYarn(Microsoft.Data.Sqlite.SqliteConnection connection,
        Microsoft.Data.Sqlite.SqliteTransaction transaction, int id, CatalogYarnDefinition yarn, string? fullName)
    {
        if (FindYarnDuplicate(ReadRegisteredYarns(connection, transaction), id, yarn, fullName) is { } duplicate)
            throw new ArgumentException($"این نخ قبلاً با کد {duplicate.Code} ثبت شده است. {duplicate.Name}", "yarn");
    }

    public CatalogGridPage<YarnGridRow> QueryYarnCatalog(FabricGridRequest request)
    {
        EnsureInitialized();
        using var connection = OpenConnection();
        connection.CreateFunction<string?, string>("yarn_denier", json =>
            json is null ? "" : JsonSerializer.Deserialize<CatalogYarnDefinition>(json)?.EquivalentDenier?
                .ToString("0.##", CultureInfo.InvariantCulture) ?? "", isDeterministic: true);

        connection.CreateFunction<string?, string>("yarn_status", json =>
        {
            var yarn = json is null ? null : JsonSerializer.Deserialize<CatalogYarnDefinition>(json);
            if (yarn?.UnratedLame == true) return "راستی‌آزمایی مصرف در آنالیز";
            var missing = new List<string>();
            if (yarn is null || yarn.CountSystem != YarnCountSystem.Micron &&
                (yarn.Count < 0.000001m || yarn.Count > CatalogYarnDefinition.MaximumCount(yarn.CountSystem))) missing.Add("نمره");
            if (yarn?.CountSystem is not { } system || !Enum.IsDefined(system) ||
                system != YarnCountSystem.Micron && CatalogYarnDefinition.IsWireName(yarn.ShortName)) missing.Add("واحد نمره");
            if (yarn?.SinglePlyCount == true && yarn.Plies is not (>= 1 and <= 100)) missing.Add("تعداد لا");
            if (yarn?.CountSystem == YarnCountSystem.Micron)
            {
                if (yarn.Count is < 1 or > CatalogYarnDefinition.MaxWireMicrons) missing.Add("ضخامت نوار");
                if (!CatalogYarnDefinition.IsWireName(yarn.ShortName)) missing.Add("نام سیم");
                if (yarn.CutsPerInch is not (>= 1 and <= 10_000)) missing.Add("مخرج عرض برش");
            }
            return missing.Count > 0 ? $"نیازمند تکمیل — {string.Join("، ", missing)}"
                : yarn?.CountSystem == YarnCountSystem.Micron ? "دنیر هندسی، نیازمند راستی‌آزمایی" : "کامل";
        }, isDeterministic: true);

        return CatalogGrid.Query(connection, request, YarnColumns,
            "Materials m LEFT JOIN CatalogYarnDefinitions d ON d.MaterialId=m.Id",
            "m.Kind='نخ'", "m.Id," + string.Join(",", YarnColumns.Values) + ",d.DefinitionJson", reader =>
        {
            var definition = reader.IsDBNull(9)
                ? new CatalogYarnDefinition { Code = reader.GetString(1), ShortName = reader.GetString(2),
                    Kind = reader.GetString(2).Trim() is "لمه" or "لامه" ? ProductionYarnKind.Lame : ProductionYarnKind.Ordinary }
                : JsonSerializer.Deserialize<CatalogYarnDefinition>(reader.GetString(9))!;
            return new YarnGridRow(reader.GetInt32(0), reader.GetString(1), reader.GetString(2), reader.GetString(3),
                reader.GetString(4), reader.GetString(5), reader.GetString(6), reader.GetString(7), reader.GetString(8), definition);
        }, YarnNumericColumns);
    }
}
