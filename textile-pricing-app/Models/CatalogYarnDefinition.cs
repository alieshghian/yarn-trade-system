using System.Globalization;
using Microsoft.AspNetCore.Mvc;
using System.Text.Json.Serialization;

namespace TextilePricingApp.Models;

public sealed record CatalogYarnReviewRow(int Id, string OriginalName, CatalogYarnDefinition Definition);

public sealed class CatalogYarnDefinition
{
    [System.ComponentModel.DataAnnotations.DisplayFormat(ConvertEmptyStringToNull = false)]
    public string Code { get; set; } = "";
    public string ShortName { get; set; } = "";
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Description { get; set; }
    public ProductionYarnKind Kind { get; set; }
    [ModelBinder(typeof(ProductionDecimalBinder))]
    public decimal Count { get; set; }
    public YarnCountSystem? CountSystem { get; set; }
    public int? Plies { get; set; }
    public bool SinglePlyCount { get; set; }
    public bool Estimated { get; set; }
    public int? ThicknessMicrons { get; set; }
    public int? CutsPerInch { get; set; }

    [JsonIgnore]
    public decimal? EquivalentDenier => Count is >= 0.000001m and <= 1_000_000 && CountSystem is { } system &&
        Enum.IsDefined(system) && (Plies is null or (>= 1 and <= 100)) && (!SinglePlyCount || Plies.HasValue)
        ? Services.ProductionEstimator.Tex(system, Count, Plies ?? 1, SinglePlyCount) * 9 : null;

    [JsonIgnore]
    public string FullName => string.Join(" ", new string?[] {
        ShortName,
        Count > 0 ? Count.ToString("0.######", CultureInfo.InvariantCulture) : null,
        Count > 0 ? UnitLabel(CountSystem) : null,
        Plies is > 0 ? $"{Plies} لا" : null
    }.Where(part => !string.IsNullOrWhiteSpace(part)));

    public static string UnitLabel(YarnCountSystem? system) => system switch
    {
        YarnCountSystem.Denier => "دنیر",
        YarnCountSystem.Nm => "Nm",
        YarnCountSystem.Dtex => "dtex",
        YarnCountSystem.Tex => "Tex",
        YarnCountSystem.Ne => "Ne",
        _ => ""
    };
}
