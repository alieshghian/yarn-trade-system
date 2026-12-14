using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;

namespace YarnTrade.Api.Services;

public sealed record TreasuryDefaults(Guid? Cash, Guid? Cheque, Guid? Bank);
public sealed record TreasuryCompany(string Name, string Identifier);

public sealed class TreasuryAccounts(AppDbContext db)
{
    internal static readonly DateOnly SettingsDate = new(2000, 1, 1);
    internal const string CompanyKey = "Treasury.Company";
    internal static string DefaultsKey(string currency) => $"Treasury.Defaults.{currency}";
    internal static readonly string[] Currencies = Enum.GetNames<Currency>();
    internal static bool IsCurrency(string value) => Currencies.Contains(value);
    internal const string CodePrefixesKey = "Treasury.CodePrefixes";

    internal async Task<T?> Read<T>(string key, CancellationToken ct) where T : class
    {
        var json = await db.SystemSettings.AsNoTracking().Where(x => x.Key == key && x.ValidFrom == SettingsDate)
            .Select(x => x.Value).SingleOrDefaultAsync(ct);
        return json == null ? null : JsonSerializer.Deserialize<T>(json);
    }

    internal async Task Write<T>(string key, T value, CancellationToken ct)
    {
        var setting = await db.SystemSettings.SingleOrDefaultAsync(x => x.Key == key && x.ValidFrom == SettingsDate, ct);
        var json = JsonSerializer.Serialize(value);
        if (setting == null) db.SystemSettings.Add(new SystemSetting { Key = key, Value = json, ValidFrom = SettingsDate });
        else setting.Value = json;
    }

    public async Task<TreasuryDefaults> Defaults(string currency, CancellationToken ct) =>
        await Read<TreasuryDefaults>(DefaultsKey(currency), ct) ??
        (currency == "IRR" ? new(TreasuryAccount.DefaultCashboxId, TreasuryAccount.DefaultCashboxId, null) : new(null, null, null));

    public Task<Dictionary<Guid, TreasuryAccount>> Find(IEnumerable<Guid?> ids, CancellationToken ct, Guid? centerId = null)
    {
        var unique = ids.OfType<Guid>().Distinct().ToArray();
        var source = db.Database.CurrentTransaction == null
            ? db.TreasuryAccounts
            : db.TreasuryAccounts.FromSqlRaw("SELECT * FROM dbo.TreasuryAccounts WITH (HOLDLOCK)");
        return source.AsNoTracking().Where(x => x.SalesCenterId == centerId && unique.Contains(x.Id)).ToDictionaryAsync(x => x.Id, ct);
    }

    public static TreasuryAccount? Match(IReadOnlyDictionary<Guid, TreasuryAccount> accounts, Guid? id, string kind, string currency) =>
        id is Guid key && accounts.TryGetValue(key, out var account) && account.Kind == kind &&
        (kind == "Cashbox" && account.CashboxCurrencies is string allowed
            ? allowed == "*" || allowed.Split(',').Contains(currency)
            : account.CurrencyCode == currency) ? account : null;
}
