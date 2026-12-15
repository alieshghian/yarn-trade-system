using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;
using YarnTrade.Api.Services;

namespace YarnTrade.Api.Controllers;

[ApiController, Authorize, Route("api/finance/treasury")]
public sealed class TreasuryAccountsController(AppDbContext db) : ControllerBase
{
    private readonly TreasuryAccounts treasury = new(db);
    public sealed record AccountInput(string? Code, string? Name, string? Kind, string? CurrencyCode,
        string? BankName, string? BranchName, string? AccountNumber, string? BankAccountType,
        string? OwnerType, string? OwnerName, string? OwnerIdentifier, string? RowVersion = null,
        string? CashboxCurrencies = null, string? BranchCode = null, string? BranchAddress = null, Guid? SalesCenterId = null);

    [HttpGet("banks"), RequirePermission("finance.view")]
    public IActionResult Banks(string? q) =>
        q?.Length > 150 ? BadRequest() : Ok(CustomerReceiptsController.IranianChequeBanks.Where(bank => bank.Contains(q?.Trim() ?? "")));

    public sealed record CodePrefixes(string? Bank, string? RialCashbox, string? ForeignCashbox);

    [HttpGet("code-prefixes"), RequirePermission("finance.view")]
    public async Task<IActionResult> GetCodePrefixes(CancellationToken ct) =>
        Ok(await treasury.Read<CodePrefixes>(TreasuryAccounts.CodePrefixesKey, ct) ?? new(null, null, null));

    [HttpPut("code-prefixes"), RequirePermission("treasury.edit"), RequirePermission("finance.view")]
    public async Task<IActionResult> SaveCodePrefixes(CodePrefixes input, CancellationToken ct)
    {
        var prefixes = new CodePrefixes(Clean(input.Bank)?.ToUpperInvariant(), Clean(input.RialCashbox)?.ToUpperInvariant(),
            Clean(input.ForeignCashbox)?.ToUpperInvariant());
        var values = new[] { prefixes.Bank, prefixes.RialCashbox, prefixes.ForeignCashbox }.OfType<string>().ToArray();
        if (values.Any(value => value.Length > 8 || !value.All(char.IsAsciiLetter)) || values.Distinct().Count() != values.Length)
            return BadRequest(new { error = "پیشوندها باید با هم فرق کنند و حداکثر هشت حرف انگلیسی داشته باشند." });
        return await WriteLocked(async () =>
        {
            await treasury.Write(TreasuryAccounts.CodePrefixesKey, prefixes, ct);
            Audit("TreasuryCodePrefixes", "global");
            return Ok(prefixes);
        }, ct);
    }

    [HttpGet("suggest-code"), RequirePermission("finance.view")]
    public async Task<IActionResult> SuggestCode(string kind, string currency, CancellationToken ct)
    {
        if (kind is not ("Bank" or "Cashbox") || !TreasuryAccounts.IsCurrency(currency)) return BadRequest();
        var rules = await treasury.Read<CodePrefixes>(TreasuryAccounts.CodePrefixesKey, ct);
        var prefix = kind == "Bank" ? rules?.Bank : currency == "IRR" ? rules?.RialCashbox : rules?.ForeignCashbox;
        if (prefix == null) return Ok(new { code = "" });
        var codes = await db.TreasuryAccounts.Where(x => x.Code.StartsWith(prefix)).Select(x => x.Code).ToArrayAsync(ct);
        var used = codes.ToHashSet(StringComparer.OrdinalIgnoreCase);
        var next = 1;
        while (used.Contains(prefix + next.ToString("D3"))) next++;
        return Ok(new { code = prefix + next.ToString("D3") });
    }

    private static string? Clean(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
    private static string? Digits(string? value) =>
        Clean(value) is { } text ? string.Concat(text.Select(c => c is >= '۰' and <= '۹' ? (char)('0' + c - '۰') :
            c is >= '٠' and <= '٩' ? (char)('0' + c - '٠') : c)) : null;

    [HttpGet("company"), RequirePermission("finance.view")]
    public async Task<IActionResult> Company(CancellationToken ct) =>
        Ok(await treasury.Read<TreasuryCompany>(TreasuryAccounts.CompanyKey, ct) ?? new("", ""));

    [HttpGet("defaults/{currency}"), RequirePermission("finance.view")]
    public async Task<IActionResult> Defaults(string currency, CancellationToken ct) =>
        TreasuryAccounts.IsCurrency(currency) ? Ok(await treasury.Defaults(currency, ct)) : BadRequest();

    [HttpPut("defaults/{currency}"), RequirePermission("finance.view"), RequirePermission("treasury.edit")]
    public async Task<IActionResult> UpdateDefaults(string currency, TreasuryDefaults input, CancellationToken ct)
    {
        if (!TreasuryAccounts.IsCurrency(currency)) return BadRequest();
        return await WriteLocked(async () =>
        {
            var available = await treasury.Find([input.Cash, input.Cheque, input.Bank], ct);
            if (currency == "IRR" && (!input.Cash.HasValue || !input.Cheque.HasValue)
                || input.Cash.HasValue && TreasuryAccounts.Match(available, input.Cash, "Cashbox", currency) == null
                || input.Cheque.HasValue && TreasuryAccounts.Match(available, input.Cheque, "Cashbox", currency) == null
                || input.Bank.HasValue && TreasuryAccounts.Match(available, input.Bank, "Bank", currency) == null)
                return BadRequest(new { error = "نوع یا ارز حساب پیش‌فرض معتبر نیست." });
            await treasury.Write(TreasuryAccounts.DefaultsKey(currency), input, ct);
            Audit("TreasuryDefaults", currency);
            return Ok(input);
        }, ct);
    }

    [CenterScoped, HttpGet("accounts/{id:guid}"), RequirePermission("finance.view")]
    public async Task<IActionResult> Account(Guid id, CancellationToken ct)
    {
        var access = await HttpContext.RequestServices.GetRequiredService<IDataScope>().BusinessAsync(User, ct);
        var source = db.TreasuryAccounts.AsNoTracking().Where(x=>x.Id==id);
        if (access.Access==BusinessAccess.AllCenters) return await source.SingleOrDefaultAsync(ct) is { } row ? Ok(row) : NotFound();
        var memberships=access.Memberships(db);
        return await source.Where(x=>memberships.Any(m=>m.CenterId==x.SalesCenterId))
            .Select(x=>new{x.Id,x.Code,x.Name}).SingleOrDefaultAsync(ct) is { } item ? Ok(item) : NotFound();
    }

    [HttpPost("accounts/query"), RequirePermission("finance.view")]
    public async Task<IActionResult> Query(WarehouseGridRequest request, CancellationToken ct)
    {
        var result = await ServerReportQuery.Run(db.TreasuryAccounts.AsNoTracking(), request, ct,
            ["Code", "Name", "BankName", "BranchName", "AccountNumber", "OwnerName"], defaultSortColumn: "Code", financialRowId: row => row.Id);
        return result.Result ?? Ok(result.Value);
    }

    public sealed class Movement
    {
        public Guid Id { get; init; }
        public required string DocumentNumber { get; init; }
        public DateOnly Date { get; init; }
        public required string Method { get; init; }
        public decimal Amount { get; init; }
        public required string CurrencyCode { get; init; }
    }

    [HttpPost("accounts/{id:guid}/movements"), RequirePermission("finance.view")]
    public async Task<IActionResult> Movements(Guid id, WarehouseGridRequest request, CancellationToken ct)
    {
        var source = Ledger(db,id);
        var result = await ServerReportQuery.Run(source, request, ct, ["DocumentNumber","Date","Method","CurrencyCode","Amount"], recencyColumn:"Date", financialRowId: row => row.Id);
        return result.Result ?? Ok(result.Value);
    }

    internal static async Task<bool> CanDebit(AppDbContext db, IEnumerable<MoneyDocumentLine> lines,
        CancellationToken ct, IReadOnlyDictionary<Guid,decimal>? replacement=null)
    {
        if(db.Database.CurrentTransaction==null) throw new InvalidOperationException("Treasury debit requires a transaction.");
        var groups=lines.Where(l=>l.CheckId==null && l.TreasuryAccountId!=null)
            .GroupBy(l=>new{Account=l.TreasuryAccountId!.Value,Usd=l.AmountUSD>0})
            .OrderBy(g=>g.Key.Account).ThenBy(g=>g.Key.Usd);
        foreach(var group in groups)
        {
            var debit=group.Sum(l=>group.Key.Usd ? l.AmountUSD : l.AmountIRR-(replacement?[l.Id]??0m));
            if(debit<=0) continue;
            var id=group.Key.Account;
            // Serialize withdrawals before starting the balance statement, including under RCSI.
            var kind=await db.Database.SqlQuery<string>($"SELECT Kind AS [Value] FROM dbo.TreasuryAccounts WITH(UPDLOCK,HOLDLOCK) WHERE Id={id}")
                .SingleOrDefaultAsync(ct);
            if(kind==null) return false;
            if(kind!="Cashbox") continue;
            var currency=group.Key.Usd?"USD":"IRR";
            var available=await Ledger(db,id,true).Where(m=>m.CurrencyCode==currency).SumAsync(m=>m.Amount,ct);
            if(debit>available) return false;
        }
        return true;
    }

    internal static readonly object Insufficient=new {code="INSUFFICIENT_CASH",error="مانده صندوق برای این برداشت کافی نیست."};

    internal static IQueryable<Movement> Ledger(AppDbContext db,Guid id,bool fundsOnly=false)
    {
        return db.Database.SqlQuery<Movement>($"""
            SELECT l.Id,d.DocumentNumber,d.DocumentDate AS [Date],
                CASE WHEN l.CheckId IS NOT NULL THEN N'چک' WHEN l.PaymentMethod={(int)PaymentMethod.BankTransfer}
                    THEN N'واریز بانکی' ELSE N'نقد' END AS Method,
                CASE WHEN l.AmountUSD>0 THEN N'USD' ELSE N'IRR' END AS CurrencyCode,
                CASE WHEN d.DocumentType={(int)MoneyDocumentType.Receipt} THEN 1 ELSE -1 END *
                    CASE WHEN l.AmountUSD>0 THEN l.AmountUSD ELSE l.AmountIRR END AS Amount
            FROM dbo.MoneyDocumentLines l JOIN dbo.MoneyDocuments d ON d.Id=l.MoneyDocumentId
            WHERE l.TreasuryAccountId={id} AND ({fundsOnly}=0 OR l.CheckId IS NULL) AND d.Status={(int)DocumentStatus.Posted}
            UNION ALL
            SELECT Id,CONVERT(nvarchar(36),OrderId) AS DocumentNumber,PaidOn AS [Date],N'انتقال مرکز' AS Method,
                N'IRR' AS CurrencyCode,CASE WHEN SourceAccountId={id} THEN -Amount ELSE Amount END AS Amount
            FROM dbo.CenterDeposits WHERE ConfirmedAt IS NOT NULL AND ReversedAt IS NULL
                AND (SourceAccountId={id} OR DestinationAccountId={id})
            """);
    }

    [CenterScoped, HttpGet("lookup"), RequirePermission("finance.view")]
    public async Task<IActionResult> Lookup(string kind, string currency, string? q, int page = 1, CancellationToken ct = default, Guid? centerId = null)
    {
        if (kind is not ("Bank" or "Cashbox") || !TreasuryAccounts.IsCurrency(currency) || q?.Length > 150) return BadRequest();
        var access = await HttpContext.RequestServices.GetRequiredService<IDataScope>().BusinessAsync(User, ct);
        if (access.Access!=BusinessAccess.AllCenters && !await access.Memberships(db).AnyAsync(m=>m.CenterId==centerId,ct)) return Forbid();
        var source = db.TreasuryAccounts.AsNoTracking().Where(x => x.SalesCenterId == centerId && x.Kind == kind &&
            (x.Kind == "Cashbox" && x.CashboxCurrencies != null
                ? x.CashboxCurrencies == "*" || x.CashboxCurrencies.Contains(currency)
                : x.CurrencyCode == currency));
        if (Clean(q) is { } term)
        {
            var code = Digits(term)!;
            source = source.Where(x => x.Code.Contains(code) || x.Name.Contains(term) || x.BankName!.Contains(term) || x.AccountNumber!.Contains(code));
        }
        var total = await source.CountAsync(ct);
        var items = await source.OrderBy(x => x.Code).Skip((Math.Clamp(page, 1, 10000) - 1) * 25).Take(25)
            .Select(x => new { x.Id, x.Code, x.Name }).ToArrayAsync(ct);
        return Ok(new { items, total });
    }

    [HttpPost("accounts"), RequirePermission("finance.view"), RequirePermission("treasury.edit")]
    public Task<IActionResult> Create(AccountInput input, CancellationToken ct) => Save(null, input, ct);

    [HttpPut("accounts/{id:guid}"), RequirePermission("finance.view"), RequirePermission("treasury.edit")]
    public Task<IActionResult> Edit(Guid id, AccountInput input, CancellationToken ct) => Save(id, input, ct);

    private async Task<IActionResult> Save(Guid? id, AccountInput input, CancellationToken ct)
    {
        if (input.SalesCenterId is Guid owner &&
            (!HttpContext.RequestServices.GetRequiredService<IDataScope>().BusinessEnabled ||
             !await db.Set<SalesCenter>().AnyAsync(x => x.Id == owner && x.IsActive, ct))) return Forbid();
        var code = Digits(input.Code);
        var name = Clean(input.Name);
        if (code == null || code.Length > 20 || !code.All(char.IsAsciiLetterOrDigit)
            || name == null || name.Length > 160 || input.Kind is not ("Cashbox" or "Bank")
            || !TreasuryAccounts.IsCurrency(input.CurrencyCode ?? ""))
            return BadRequest(new { error = "کد، نام، نوع و ارز حساب را بررسی کنید." });
        return await WriteLocked(async () =>
        {
            var account = id.HasValue ? await db.TreasuryAccounts.SingleOrDefaultAsync(x => x.Id == id.Value, ct) : null;
            if (id.HasValue && account == null) return NotFound();
            if (account != null)
            {
                if (account.SalesCenterId != input.SalesCenterId || account.Code != code || account.Kind != input.Kind || account.CurrencyCode != input.CurrencyCode)
                    return BadRequest(new { error = "کد، نوع و ارز حساب هنگام ویرایش ثابت هستند." });
                if (AggregateConcurrency.Apply(db, account, input.RowVersion) is { } conflict) return conflict;
            }
            else if (await db.TreasuryAccounts.AnyAsync(x => x.Code == code, ct))
                return Conflict(new { error = "این کد حساب قبلاً ثبت شده است." });

            var allowed = Clean(input.CashboxCurrencies);
            if (input.Kind == "Cashbox")
            {
                if (input.CashboxCurrencies != null && allowed == null)
                    return BadRequest(new { error = "حداقل یک ارز برای صندوق انتخاب کنید." });
                allowed ??= account?.CashboxCurrencies ?? input.CurrencyCode!;
                if (allowed != "*")
                {
                    var codes = allowed.Split(',').Distinct().ToArray();
                    if (codes.Length == 0 || codes.Any(code => !TreasuryAccounts.IsCurrency(code)))
                        return BadRequest(new { error = "حداقل یک ارز معتبر برای صندوق انتخاب کنید." });
                    if (account != null)
                    {
                        foreach (var currency in TreasuryAccounts.Currencies.Except(codes))
                        {
                            var defaults = await treasury.Defaults(currency, ct);
                            if (account.Id == defaults.Cash || account.Id == defaults.Cheque)
                                return Conflict(new { error = "ابتدا صندوق پیش‌فرض ارز حذف‌شده را در تنظیمات عوض کنید." });
                        }
                    }
                    allowed = string.Join(",", TreasuryAccounts.Currencies.Where(codes.Contains));
                }
            }
            var branchCode = Digits(input.BranchCode);
            var branchAddress = Clean(input.BranchAddress);
            var bank = Clean(input.BankName);
            var branch = Clean(input.BranchName);
            var number = Digits(input.AccountNumber);
            var owner = Clean(input.OwnerName);
            var identifier = Digits(input.OwnerIdentifier);
            if (input.Kind == "Bank")
            {
                if (bank == null || bank.Length > 160 || (!CustomerReceiptsController.IranianChequeBanks.Contains(bank) && bank != account?.BankName) || branch == null || branch.Length > 160
                    || branchCode?.Length > 30 || branchAddress?.Length > 400
                    || number == null || number.Length > 60 || !number.Any(char.IsAsciiDigit)
                    || input.BankAccountType is not ("Current" or "Savings" or "Qard")
                    || input.OwnerType is not ("Company" or "Person"))
                    return BadRequest(new { error = "نام بانک، شعبه، شماره و نوع حساب و نوع مالک را وارد کنید." });
                if (await db.TreasuryAccounts.AnyAsync(x => x.Kind == "Bank" && x.BankName == bank
                        && x.AccountNumber == number && x.CurrencyCode == input.CurrencyCode && x.Id != id, ct))
                    return Conflict(new { error = "این حساب بانکی قبلاً ثبت شده است." });
                if (input.OwnerType == "Company")
                {
                    var company = await treasury.Read<TreasuryCompany>(TreasuryAccounts.CompanyKey, ct);
                    if (company is null)
                    {
                        if (owner == null || owner.Length > 160 || (!ValidIdentifier(identifier, 11) && !ValidIdentifier(identifier, 12)))
                            return BadRequest(new { error = "برای اولین حساب شرکتی، نام و شناسهٔ ۱۱ یا ۱۲ رقمی شرکت را وارد کنید." });
                        company = new(owner, identifier!);
                        await treasury.Write(TreasuryAccounts.CompanyKey, company, ct);
                    }
                    else if (identifier != null && identifier != company.Identifier)
                        return Conflict(new { error = "شناسهٔ شرکت قبلاً ثبت شده است." });
                    (owner, identifier) = (company.Name, company.Identifier);
                }
                else if (owner == null || owner.Length > 160 || !ValidIdentifier(identifier, 10))
                    return BadRequest(new { error = "نام و کد ملی ده‌رقمی صاحب حساب را وارد کنید." });
            }
            account ??= new TreasuryAccount { SalesCenterId = input.SalesCenterId, Code = code, Name = name, Kind = input.Kind!, CurrencyCode = input.CurrencyCode! };
            account.Name = name;
            if (account.Kind == "Cashbox") account.CashboxCurrencies = allowed;
            if (account.Kind == "Bank")
            {
                (account.BankName, account.BranchName, account.AccountNumber) = (bank, branch, number);
                (account.BranchCode, account.BranchAddress) = (branchCode, branchAddress);
                (account.BankAccountType, account.OwnerType, account.OwnerName, account.OwnerIdentifier) =
                    (input.BankAccountType, input.OwnerType, owner, identifier);
            }
            if (!id.HasValue) db.TreasuryAccounts.Add(account);
            Audit(id.HasValue ? "Edit" : "Create", account.Id.ToString());
            return Ok(account);
        }, ct);
    }

    private static bool ValidIdentifier(string? value, int length) =>
        value?.Length == length && value.All(char.IsAsciiDigit);

    private Task<IActionResult> WriteLocked(Func<Task<IActionResult>> action, CancellationToken ct) =>
        db.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            db.ChangeTracker.Clear();
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            await db.Database.ExecuteSqlRawAsync("""
                DECLARE @result int;
                EXEC @result = sys.sp_getapplock @Resource='Treasury.AccountDefinitions', @LockMode='Exclusive', @LockOwner='Transaction', @LockTimeout=10000;
                IF @result < 0 THROW 51000, 'Treasury definitions are busy.', 1;
                """, ct);
            var result = await action();
            if (result is OkObjectResult)
            {
                await db.SaveChangesAsync(ct);
                await tx.CommitAsync(ct);
            }
            return result;
        });

    private void Audit(string action, string id)
    {
        if (Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var actor))
            db.AuditLogs.Add(new AuditLog { Action = action, EntityName = nameof(TreasuryAccount), EntityId = id, UserId = actor });
    }
}
