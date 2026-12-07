using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Data;

namespace YarnTrade.Api.Controllers;

internal sealed record PersonRoleCoding(string Role, string Prefix, int Digits, int Start)
{
    public static PersonRoleCoding? ForJob(string? job) => job?.ToUpperInvariant() switch
    {
        "CUSTOMER" => new("Customer", "", 5, 10001),
        "SUPPLIER" => new("Supplier", "", 4, 1001),
        "SELLER" => new("Seller", "S", 3, 1),
        "EMPLOYEE" or "MANAGEMENT" or "ORDERS" or "COMMERCE" or "WAREHOUSE" or "FINANCE" => new("Employee", "P", 3, 1),
        _ => null
    };

    public bool Matches(string code) =>
        code.Length == Prefix.Length + Digits && code.StartsWith(Prefix, StringComparison.Ordinal)
        && code.AsSpan(Prefix.Length).IndexOfAnyExceptInRange('0', '9') < 0;

    public static bool IsNationalCode(string code) => code.Length == 10 && code.AsSpan().IndexOfAnyExceptInRange('0', '9') < 0;

    public async Task<CodeSuggestion> SuggestAsync(AppDbContext db, CancellationToken ct)
    {
        var jobs = Role switch
        {
            "Employee" => new[] { "EMPLOYEE", "MANAGEMENT", "ORDERS", "COMMERCE", "WAREHOUSE", "FINANCE" },
            _ => new[] { Role.ToUpperInvariant() }
        };
        var legacyRole = Role switch { "Supplier" => "ForeignSupplier", "Seller" => "InternalSeller", _ => Role };
        var primary = db.Persons.Where(person => jobs.Contains(person.Job!.Code)
            || person.Roles.Any(role => (role.Role == Role || role.Role == legacyRole) && role.Code == null)).Select(x => x.PersonCode);
        var roleCodes = db.PersonRoles.Where(x => x.Role == Role && x.Code != null).Select(x => x.Code!);
        var last = await LastCodeAsync(db, primary.Concat(roleCodes), ct);
        var candidate = Next(last);
        if (candidate.Value.Length > 0 &&
            (await db.Persons.AnyAsync(x => x.PersonCode == candidate.Value, ct)
             || await db.PersonRoles.AnyAsync(x => x.Code == candidate.Value, ct)
             || await db.Investors.AnyAsync(x => x.InvestorCode == candidate.Value, ct)))
            return new("", "کد پیشنهادی قبلاً استفاده شده است. کد آزاد دیگری وارد کنید.");
        return candidate;
    }

    public async Task<string?> LastCodeAsync(AppDbContext db, IQueryable<string> codes, CancellationToken ct)
    {
        if (db.Database.IsSqlServer())
        {
            var pattern = Prefix + string.Concat(Enumerable.Repeat("[0-9]", Digits));
            return await codes.Where(code => code.Length == Prefix.Length + Digits &&
                EF.Functions.Like(EF.Functions.Collate(code, "Latin1_General_100_BIN2"), pattern))
                .OrderByDescending(code => code).FirstOrDefaultAsync(ct);
        }

        var candidates = await codes.Where(code => code.Length == Prefix.Length + Digits).ToListAsync(ct);
        return candidates.Where(Matches).Max(StringComparer.Ordinal);
    }

    public CodeSuggestion Next(string? last)
    {
        var next = last is null ? Start : int.Parse(last.AsSpan(Prefix.Length), System.Globalization.CultureInfo.InvariantCulture) + 1;
        if (next.ToString(System.Globalization.CultureInfo.InvariantCulture).Length > Digits)
            return new("", "کد بعدی در محدودهٔ این نقش وجود ندارد.");
        return new(Prefix + next.ToString($"D{Digits}", System.Globalization.CultureInfo.InvariantCulture));
    }
}
