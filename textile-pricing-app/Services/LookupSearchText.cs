using System.Text.RegularExpressions;

namespace TextilePricingApp.Services;

internal static partial class LookupSearchText
{
    [GeneratedRegex(@"(?<=[0-9])\s*[/⁄∕.٫]\s*(?=[0-9])")]
    private static partial Regex NumberSeparator();

    [GeneratedRegex(@"(?<![0-9/])[0-9]+(?:/[0-9]+)+(?![0-9/])")]
    private static partial Regex CompoundNumber();

    public static string NormalizeNumbers(string value)
    {
        var digits = new string(value.Select(character => character switch
        {
            >= '۰' and <= '۹' => (char)('0' + character - '۰'),
            >= '٠' and <= '٩' => (char)('0' + character - '٠'),
            _ => character
        }).ToArray());
        return NumberSeparator().Replace(digits, "/");
    }

    public static bool MatchesCompoundNumbers(string value, string query)
    {
        var compounds = CompoundNumber().Matches(NormalizeNumbers(query));
        if (compounds.Count == 0) return true;
        var available = CompoundNumber().Matches(NormalizeNumbers(value)).Select(match => match.Value).ToHashSet();
        return compounds.All(match => available.Contains(match.Value));
    }

    public static int Rank(string code, string name, string query)
    {
        var normalized = NormalizeNumbers(CatalogGrid.NormalizeFabricText(query));
        if (NormalizeNumbers(CatalogGrid.NormalizeFabricText(code)) == normalized) return 0;
        var label = NormalizeNumbers(CatalogGrid.NormalizeFabricText(name));
        if (label == normalized) return 1;
        if (label.Contains(normalized, StringComparison.Ordinal)) return 2;
        return 3;
    }
}
