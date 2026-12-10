using System.Text.RegularExpressions;
using TextilePricingApp.Models;

namespace TextilePricingApp.Services;

public enum LiningYarnRole { Under, Face }

internal static class LiningYarnRules
{
    private static readonly Regex Dty = new(@"\b(?:DTY|دی\s*تی\s*وای)\b", RegexOptions.CultureInvariant);
    private static readonly Regex Fdy = new(@"\b(?:FDY|اف\s*دی\s*وای)\b", RegexOptions.CultureInvariant);
    private static readonly Regex White = new(@"\b(?:سفید|WHITE)\b", RegexOptions.CultureInvariant);
    private static readonly Regex Raw = new(@"\b(?:خام|RAW)\b", RegexOptions.CultureInvariant);
    private static readonly Regex Colored = new(@"\b(?:رنگی|دوب\s*داید|COLOU?RED)\b", RegexOptions.CultureInvariant);
    private static readonly Regex OtherFiber = new(
        @"\b(?:شانل|شنیل|شنل|بوکله|اسپان|لمه|سیم|متالیک|CHENILLE|BOUCL[EÉ]|SPUN|WIRE|METALLIC)\b",
        RegexOptions.CultureInvariant);

    internal static bool Allows(ProductionYarn yarn, LiningYarnRole role, string? color)
    {
        if (yarn.UnratedLame || yarn.CatalogKind != ProductionYarnKind.Ordinary ||
            yarn.Details?.Specification.Kind is ProductionYarnKind.Lame or ProductionYarnKind.Metallic ||
            yarn.CountSystem is < YarnCountSystem.Denier or > YarnCountSystem.Ne ||
            yarn.Count is < 0.000001m or > 1_000_000m)
            return false;

        var name = CatalogGrid.NormalizeFabricText(yarn.Name);
        var dty = Dty.IsMatch(name);
        var fdy = Fdy.IsMatch(name);
        if (dty == fdy || OtherFiber.IsMatch(name)) return false;

        var white = White.IsMatch(name);
        var raw = Raw.IsMatch(name);
        var colored = Colored.IsMatch(name);
        var denier = yarn.CountSystem == YarnCountSystem.Denier
            ? yarn.Count : ProductionEstimator.Tex(yarn.CountSystem, yarn.Count, 1, false) * 9m;
        return role switch
        {
            LiningYarnRole.Under => white && !raw && !colored && denier is 75 or 100 or 150,
            LiningYarnRole.Face when color == ProductionColor.White => dty && (white || raw) && !colored && denier is > 0 and <= 150,
            LiningYarnRole.Face when color == ProductionColor.Dyed => (white || raw) && !colored,
            LiningYarnRole.Face when color == ProductionColor.Colored => dty && colored && !white && !raw,
            _ => false
        };
    }

    internal static string Message(LiningYarnRole role, string color) => role switch
    {
        LiningYarnRole.Under => "نخ زیر آستری باید FDY یا DTY سفید با نمرهٔ ۷۵، ۱۰۰ یا ۱۵۰ دنیر باشد.",
        LiningYarnRole.Face when color == ProductionColor.White => "نخ روی آستری سفید باید DTY سفید یا خام تا ۱۵۰ دنیر باشد.",
        LiningYarnRole.Face when color == ProductionColor.Dyed => "نخ روی آستری رنگرزی باید FDY یا DTY سفید یا خام باشد.",
        _ => "نخ روی آستری رنگی باید DTY رنگی یا دوب داید باشد."
    };
}
