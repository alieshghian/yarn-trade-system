using System.Globalization;
using Microsoft.AspNetCore.Mvc;
using System.Text.Json.Serialization;

namespace TextilePricingApp.Models;

public sealed record YarnCountUnit(string Name, YarnCountSystem System);

public sealed record CatalogYarnReviewRow(int Id, string OriginalName, CatalogYarnDefinition Definition);

public sealed class CatalogYarnDefinition
{
    public const int DefaultWireMicrons = 25;
    public const int MaxWireMicrons = 30;
    public const int MaxNm = 20;
    public const int MaxNe = 100;
    public const int MaxOtherCount = 1_000_000;

    public static int MaximumCount(YarnCountSystem? system) => system switch
    {
        YarnCountSystem.Micron => MaxWireMicrons,
        YarnCountSystem.Nm => MaxNm,
        YarnCountSystem.Ne => MaxNe,
        _ => MaxOtherCount
    };
    public static bool IsWireName(string? name) =>
        System.Text.RegularExpressions.Regex.IsMatch(name ?? "", @"(?<![\p{L}\p{N}])س[یيى]م(?![\p{L}\p{N}])");

    [System.ComponentModel.DataAnnotations.DisplayFormat(ConvertEmptyStringToNull = false)]
    public string Code { get; set; } = "";
    public string ShortName { get; set; } = "";
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool GeneratedName { get; set; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Description { get; set; }
    public ProductionYarnKind Kind { get; set; }
    [ModelBinder(typeof(ProductionDecimalBinder))]
    public decimal Count { get; set; }
    public YarnCountSystem? CountSystem { get; set; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? CountUnitName { get; set; }
    public int? Plies { get; set; }
    public bool SinglePlyCount { get; set; }
    public bool Estimated { get; set; }
    public int? ThicknessMicrons { get; set; }
    public int? CutsPerInch { get; set; }

    [JsonIgnore]
    public bool UnratedLame => Kind == ProductionYarnKind.Lame && Count <= 0;

    [JsonIgnore]
    public decimal? EquivalentDenier => CountSystem == YarnCountSystem.Micron
        ? Count is >= 1 and <= MaxWireMicrons && CutsPerInch is >= 1 and <= 10_000
            ? Services.ProductionYarnMass.FlatStripTex(Count, CutsPerInch.Value, Services.ProductionYarnMass.PetFilmDensity) * 9
            : null
        : Count >= 0.000001m && Count <= MaximumCount(CountSystem) && CountSystem is { } system &&
        (system is >= YarnCountSystem.Denier and <= YarnCountSystem.Ne) && (Plies is null or (>= 1 and <= 100)) && (!SinglePlyCount || Plies.HasValue)
        ? Services.ProductionEstimator.Tex(system, Count, Plies ?? 1, SinglePlyCount) * 9 : null;

    [JsonIgnore]
    public string FullName => string.Join(" ", new string?[] {
        ShortName,
        Count > 0 ? Count.ToString("0.######", CultureInfo.InvariantCulture) : null,
        Count > 0 ? CountUnitName ?? UnitLabel(CountSystem) : null,
        CountSystem == YarnCountSystem.Micron && CutsPerInch is > 0 ? $"۱/{CutsPerInch} اینچ" : null,
        CountSystem != YarnCountSystem.Micron && Plies is > 0 ? $"{Plies} لا" : null
    }.Where(part => !string.IsNullOrWhiteSpace(part)));

    public static string UnitLabel(YarnCountSystem? system) => system switch
    {
        YarnCountSystem.Denier => "دنیر",
        YarnCountSystem.Nm => "Nm",
        YarnCountSystem.Dtex => "dtex",
        YarnCountSystem.Tex => "Tex",
        YarnCountSystem.Ne => "Ne",
        YarnCountSystem.Micron => "میکرون",
        YarnCountSystem.LameUnrated => "لمه بدون نمره",
        _ => ""
    };
}
