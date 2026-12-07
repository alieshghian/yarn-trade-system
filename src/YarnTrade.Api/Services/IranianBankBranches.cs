using System.IO.Compression;
using YarnTrade.Api.Data;

namespace YarnTrade.Api.Services;

internal static class IranianBankBranches
{
    private sealed record SourceBranch(string Code, string LegacyCode, string Name, string SearchName);
    internal sealed record BranchOption(string? BranchCode, string? BranchName);
    private static readonly Lazy<Dictionary<string, SourceBranch[]>> Directory = new(ReadDirectory);

    internal static IEnumerable<BranchOption> Find(string bank, string? term)
    {
        if (!Directory.Value.TryGetValue(BankKey(bank), out var branches)) return [];
        var search = Key(term ?? "");
        var byCode = search.Length > 0 && search.All(char.IsAsciiDigit);
        if (byCode)
            return branches.Select(branch =>
            {
                (string Code, int Priority) match = branch.Code == search ? (branch.Code, 0)
                    : branch.LegacyCode == search ? (branch.LegacyCode, 0)
                    : branch.Code.StartsWith(search, StringComparison.Ordinal) ? (branch.Code, 1)
                    : branch.LegacyCode.StartsWith(search, StringComparison.Ordinal) ? (branch.LegacyCode, 1)
                    : ("", 2);
                return (match.Code, match.Priority, branch.Name);
            }).Where(branch => branch.Code.Length > 0).OrderBy(branch => branch.Priority).ThenBy(branch => branch.Code, StringComparer.Ordinal)
                .Select(branch => new BranchOption(branch.Code, branch.Name)).Distinct().Take(30);

        return branches.Where(branch => branch.SearchName.Contains(search, StringComparison.OrdinalIgnoreCase))
            .OrderByDescending(branch => search.Length > 0 && branch.SearchName.StartsWith(search, StringComparison.OrdinalIgnoreCase))
            .ThenBy(branch => branch.Name, StringComparer.Ordinal)
            .Select(branch => new BranchOption(branch.Code.Length > 0 ? branch.Code : branch.LegacyCode, branch.Name))
            .Distinct().Take(30);
    }

    private static Dictionary<string, SourceBranch[]> ReadDirectory()
    {
        using var resource = typeof(IranianBankBranches).Assembly.GetManifestResourceStream("YarnTrade.IranianBankBranches")
            ?? throw new InvalidOperationException("The Central Bank branch catalogue is missing.");
        using var zip = new GZipStream(resource, CompressionMode.Decompress);
        using var reader = new StreamReader(zip);
        var banks = new Dictionary<string, List<SourceBranch>>(StringComparer.Ordinal);
        while (reader.ReadLine() is { } line)
        {
            var cells = line.Split('\t');
            var bank = BankKey(cells[0]);
            if (!banks.TryGetValue(bank, out var branches)) banks.Add(bank, branches = []);
            branches.Add(new(Key(cells[1]), Key(cells[2]), cells[3], Key(cells[3])));
        }
        return banks.ToDictionary(bank => bank.Key, bank => bank.Value.ToArray(), StringComparer.Ordinal);
    }

    private static string Key(string value) =>
        string.Join(' ', (AppDbContext.CheckKey(value) ?? "").Replace('\u200c', ' ').Split(' ', StringSplitOptions.RemoveEmptyEntries));

    private static string BankKey(string value) => Key(value) switch
    {
        "بانک مشترک ایران و ونزوئلا" => "بانک مشترک ایران - ونزوئلا",
        "مؤسسه اعتباری ملل" => "مؤسسه اعتباری غیربانکی ملل",
        var key => key
    };

    internal static string[] EquivalentBankNames(string bank) => BankKey(bank) switch
    {
        "بانک مشترک ایران - ونزوئلا" => [bank, "بانک مشترک ایران - ونزوئلا", "بانک مشترک ایران و ونزوئلا"],
        "مؤسسه اعتباری غیربانکی ملل" => [bank, "مؤسسه اعتباری غیربانکی ملل", "مؤسسه اعتباری ملل"],
        var key when key != bank => [bank, key],
        _ => [bank]
    };
}
