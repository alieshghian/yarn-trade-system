using System.Globalization;
using System.Text.Json;
using TextilePricingApp.Models;

namespace TextilePricingApp.Services;

public sealed record YarnGridRow(int Id, string Code, string Name, string Count, string CountUnit, string Plies,
    string Denier, string Unit, string ShortName, CatalogYarnDefinition Definition);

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
        ["countUnit"] = YarnUnits,
        ["plies"] = "COALESCE(CAST(json_extract(d.DefinitionJson,'$.Plies') AS TEXT),'نامشخص')",
        ["denier"] = "yarn_denier(d.DefinitionJson)",
        ["unit"] = "m.MeasurementUnit",
        ["shortName"] = "COALESCE(NULLIF(json_extract(d.DefinitionJson,'$.ShortName'),''),m.Name)"
    };

    public CatalogGridPage<YarnGridRow> QueryYarnCatalog(FabricGridRequest request)
    {
        EnsureInitialized();
        using var connection = OpenConnection();
        connection.CreateFunction<string?, string>("yarn_denier", json =>
            json is null ? "" : JsonSerializer.Deserialize<CatalogYarnDefinition>(json)?.EquivalentDenier?
                .ToString("0.##", CultureInfo.InvariantCulture) ?? "", isDeterministic: true);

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
