using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;
using YarnTrade.Api.Services;

namespace YarnTrade.Api.Controllers;

[ApiController, Authorize, Route("api/finance/payments")]
public sealed class PaymentsController(AppDbContext db, PersonAccountService accounts, PermissionService permissions) : ControllerBase
{
    private const decimal MaximumIRR = 999_999_999_999_999m;
    public sealed record PaymentLine(string Method, decimal AmountIRR, string? Account, string? Description,
        decimal AmountUSD = 0, Guid? CheckId = null, byte[]? CheckVersion = null, Guid? TreasuryAccountId = null);
    public sealed record PaymentInput(Guid RequestId, Guid PersonId, DateOnly Date, string? Description, List<PaymentLine> Lines, Guid? SalesCenterId=null);
    public sealed class PaymentHeader
    {
        public Guid Id { get; init; }
        public required string Number { get; init; }
        public DateOnly Date { get; init; }
        public required string Person { get; init; }
        public decimal Total { get; init; }
        public byte[] RowVersion { get; init; } = [];
        public bool Reversed { get; init; }
    }

    public sealed class CashboxCheck
    {
        public Guid Id { get; init; }
        public required string Number { get; init; }
        public string? SayadNumber { get; init; }
        public required string Owner { get; init; }
        public required string Bank { get; init; }
        public decimal Amount { get; init; }
        public DateOnly DueDate { get; init; }
        public required byte[] RowVersion { get; init; }
    }

    [HttpPost("cashbox-checks/query"), RequirePermission("finance.view"), RequirePermission("checks.view")]
    public async Task<IActionResult> QueryCashbox(WarehouseGridRequest request, CancellationToken ct)
    {
        var source = db.Checks.AsNoTracking().Where(check => check.CurrentStatus == CheckStatus.InCashbox
            && (!db.MaskIndependentCustomers || db.Persons.Any(p=>p.Id==check.CustomerId))
            && !db.TreasuryAccounts.Any(a=>a.Id==check.TreasuryCashboxId && a.SalesCenterId!=null)
            && !db.MoneyDocumentLines.Any(line => line.CheckId == check.Id && db.MoneyDocuments.Any(doc =>
                doc.Id == line.MoneyDocumentId && doc.DocumentType == MoneyDocumentType.Payment && doc.Status == DocumentStatus.Posted)))
            .Select(check => new CashboxCheck
            {
                Id = check.Id, Number = check.CheckNumber, SayadNumber = check.SayadNumber, Owner = check.OwnerName, Bank = check.BankName,
                Amount = check.AmountIRR, DueDate = check.DueDate, RowVersion = check.RowVersion
            });
        var result = await ServerReportQuery.Run(source, request, ct, ["Number", "SayadNumber", "Owner", "Bank", "Amount", "DueDate"],
            defaultSortColumn: "DueDate", financialRowId: row => row.Id);
        return result.Result ?? Ok(result.Value);
    }

    private IQueryable<PaymentHeader> Documents() =>
        from doc in db.MoneyDocuments.AsNoTracking()
        join person in db.Persons on doc.PersonId equals person.Id
        where doc.DocumentType == MoneyDocumentType.Payment && doc.Status != DocumentStatus.Draft
        select new PaymentHeader { Id = doc.Id, Number = doc.DocumentNumber, Date = doc.DocumentDate, Person = person.DisplayName, Total = doc.TotalIRR, RowVersion = doc.RowVersion, Reversed = doc.Status == DocumentStatus.Reversed };

    [HttpPost("query"), RequirePermission("finance.view")]
    public async Task<IActionResult> Query(WarehouseGridRequest request, CancellationToken ct)
    {
        var result = await ServerReportQuery.Run(Documents().Where(doc => !doc.Reversed), request, ct, ["Number", "Person", "Date", "Total"], recencyColumn: "Date", financialRowId: row => row.Id);
        return result.Result ?? Ok(result.Value);
    }

    [HttpGet("{id:guid}"), RequirePermission("finance.view")]
    public async Task<IActionResult> Get(Guid id, CancellationToken ct)
    {
        var header = await Documents().SingleOrDefaultAsync(row => row.Id == id, ct);
        if (header is null) return NotFound();
        var lines = await db.MoneyDocumentLines.AsNoTracking().Where(row => row.MoneyDocumentId == id)
            .OrderBy(row => row.LineNumber).ThenBy(row => row.Id)
            .Select(row => new { row.Id, row.PaymentMethod, Amount = row.AmountIRR, row.AmountUSD, row.ExchangeRate, row.CheckId,
                row.TreasuryAccountId,
                Account = row.CashOrBankAccount ?? db.TreasuryAccounts.Where(account => account.Id == row.TreasuryAccountId)
                    .Select(account => account.Code + " — " + account.Name).FirstOrDefault(), row.Description })
            .ToListAsync(ct);
        return Ok(new { header, lines = lines.Select(row => new { row.Id, Method = row.PaymentMethod.ToString(), row.Amount,
            row.AmountUSD, row.ExchangeRate, row.CheckId, row.TreasuryAccountId, row.Account, row.Description }) });
    }

    public sealed record Approval(Guid DocumentId, Guid CenterId, Guid RecipientId, decimal AmountIRR);

    [HttpPost("center-approval"), RequirePermission("center.approve"), RequirePermission("finance.post"), RequirePermission("finance.view")]
    public async Task<IActionResult> Approve(Approval input, CancellationToken ct)
    {
        var scope=HttpContext.RequestServices.GetRequiredService<IDataScope>();
        var actor=await scope.BusinessAsync(User,ct,true);
        if (!scope.BusinessEnabled || actor.Access!=BusinessAccess.AllCenters) return Forbid();
        if (input.DocumentId==Guid.Empty || input.AmountIRR<=0 || input.AmountIRR>MaximumIRR ||
            decimal.Truncate(input.AmountIRR)!=input.AmountIRR ||
            !await db.Persons.AnyAsync(p=>p.Id==input.RecipientId && p.IsActive,ct)) return BadRequest();
        var center=await db.Set<SalesCenter>().SingleOrDefaultAsync(c=>c.Id==input.CenterId && c.IsActive,ct);
        if (center==null) return NotFound();
        var doc=new MoneyDocument { Id=input.DocumentId, DocumentNumber=$"PAY-{input.DocumentId:N}",
            DocumentType=MoneyDocumentType.Payment, Status=DocumentStatus.Draft, DocumentDate=DateOnly.FromDateTime(DateTime.Today),
            PersonId=input.RecipientId, TotalIRR=input.AmountIRR, SalesCenterId=center.Id,
            SettlementPersonId=center.SettlementPersonId, CreatedBy=actor.UserId };
        db.Add(doc);
        db.AuditLogs.Add(new AuditLog { Action="CenterPaymentApproved", EntityName=nameof(MoneyDocument),
            EntityId=doc.Id.ToString(),UserId=actor.UserId,NewValueJson=System.Text.Json.JsonSerializer.Serialize(input) });
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateException e) when(e.InnerException is Microsoft.Data.SqlClient.SqlException {Number:2627 or 2601}) { return Conflict(); }
        return Ok(new {doc.Id,doc.DocumentNumber});
    }

    [CenterScoped, HttpPost, RequirePermission("finance.create"), RequirePermission("finance.post"), RequirePermission("finance.view")]
    public async Task<IActionResult> Post(PaymentInput input, CancellationToken ct)
    {
        if (!Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var actor)) return Unauthorized();
        if (input.RequestId == Guid.Empty || input.PersonId == Guid.Empty || input.Date == default
            || input.Date > DateOnly.FromDateTime(DateTime.Today) || input.Description?.Length > 500
            || input.Lines is not { Count: > 0 and <= 100 }
            || input.Lines.Any(line => line is null || !ValidLine(line)))
            return BadRequest(new { error = "گیرنده، تاریخ، مبلغ و اطلاعات لازم هر روش پرداخت را بررسی کنید." });
        var lines = input.Lines.Select(line => line with { Account = Clean(line.Account), Description = Clean(line.Description) }).ToArray();
        var checkIds = lines.Where(line => line.CheckId.HasValue).Select(line => line.CheckId!.Value).ToArray();
        if (checkIds.Distinct().Count() != checkIds.Length)
            return BadRequest(new { error = "هر چک فقط یک بار در سند پرداخت قابل انتخاب است." });
        if (checkIds.Length > 0 && !(await permissions.GetEffectiveAsync(User, ct)).IsSupersetOf(["checks.view", "checks.edit"]))
            return Forbid();
        var description = Clean(input.Description);
        return await db.Database.CreateExecutionStrategy().ExecuteAsync<IActionResult>(async () =>
        {
            db.ChangeTracker.Clear();
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var resource = $"Payment/{input.RequestId:N}";
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                DECLARE @result int;
                EXEC @result=sys.sp_getapplock @Resource={resource},@LockMode='Exclusive',@LockOwner='Transaction',@LockTimeout=10000;
                IF @result < 0 THROW 51000,'Payment is busy.',1;
                """, ct);
            var previous = await db.MoneyDocuments.Include(doc => doc.Lines).SingleOrDefaultAsync(doc => doc.Id == input.RequestId, ct);
            var centerId=input.SalesCenterId;
            var scope=HttpContext.RequestServices.GetRequiredService<IDataScope>();
            var access=await scope.BusinessAsync(User,ct,true);
            if (centerId.HasValue)
            {
                if (access.Access!=BusinessAccess.Centers || previous==null || previous.SalesCenterId!=centerId ||
                    previous.DocumentType!=MoneyDocumentType.Payment || previous.PersonId!=input.PersonId ||
                    !await access.Memberships(db).AnyAsync(m=>m.CenterId==centerId,ct) ||
                    lines.Any(l=>!l.CheckId.HasValue && !l.TreasuryAccountId.HasValue) ||
                    !(await permissions.GetEffectiveAsync(User,ct,fresh:true)).IsSupersetOf(["center.withdraw","center.transfer"]))
                    return Forbid();
            }
            else if (access.Access!=BusinessAccess.AllCenters || previous?.SalesCenterId!=null) return Forbid();
            var approved=centerId.HasValue && previous?.Status==DocumentStatus.Draft;
            if (approved && (previous!.CreatedBy==actor || previous.Lines.Count!=0)) return Forbid();
            if (previous is not null && !approved)
            {
                var stored = previous.Lines.OrderBy(line => line.LineNumber).Select(StoredIntent).ToArray();
                if (previous.DocumentType != MoneyDocumentType.Payment || previous.Status != DocumentStatus.Posted
                    || previous.CreatedBy != actor || previous.PersonId != input.PersonId || previous.DocumentDate != input.Date
                    || previous.Description != description || stored.Length != lines.Length ||
                    !stored.SequenceEqual(lines.Select((line, i) => line with { CheckVersion = null,
                        TreasuryAccountId = line.Method == "Cash" ? line.TreasuryAccountId ?? stored[i].TreasuryAccountId : line.TreasuryAccountId })))
                    return Conflict(new { error = "شناسهٔ این ثبت قبلاً برای اطلاعات دیگری استفاده شده است." });
                await tx.CommitAsync(ct);
                return Ok(new { previous.Id, previous.DocumentNumber, previous.TotalIRR });
            }
            if (await accounts.LockAccountOrDefaultAsync(input.PersonId, ct) is not { IsActive: true })
                return BadRequest(new { error = "گیرندهٔ فعال را انتخاب کنید." });
            var usdRate = 0m;
            if (lines.Any(line => line.Method == "USD"))
            {
                var rate = await db.ExchangeRates.AsNoTracking().Where(row => row.RateDate == input.Date &&
                    row.FromCurrency == Currency.USD && row.ToCurrency == Currency.IRR && row.IsFinal)
                    .Select(row => row.Rate).Take(2).ToListAsync(ct);
                if (rate is not [> 0])
                    return Conflict(new { error = "یک نرخ قطعی و معتبر دلار به ریال برای تاریخ همین پرداخت لازم است." });
                usdRate = rate[0];
            }
            var checks = checkIds.Length == 0 ? new Dictionary<Guid, Check>()
                : await db.Checks.Where(check => checkIds.Contains(check.Id) &&
                    (centerId.HasValue ? db.TreasuryAccounts.Any(a=>a.Id==check.TreasuryCashboxId && a.SalesCenterId==centerId) &&
                        !db.CheckOperations.Any(o=>o.CheckId==check.Id && o.OperationType=="CenterHandover")
                    : !db.TreasuryAccounts.Any(a => a.Id == check.TreasuryCashboxId && a.SalesCenterId != null))).ToDictionaryAsync(check => check.Id, ct);
            foreach (var line in lines.Where(row => row.CheckId.HasValue))
            {
                if (!checks.TryGetValue(line.CheckId!.Value, out var check) || check.CurrentStatus != CheckStatus.InCashbox
                    || !check.RowVersion.AsSpan().SequenceEqual(line.CheckVersion) || check.AmountIRR <= 0
                    || check.ReceivedDate > input.Date)
                    return Conflict(new { error = "چک انتخاب‌شده برای این پرداخت در صندوق در دسترس نیست یا نسخهٔ آن تغییر کرده است." });
                AggregateConcurrency.Expect(db, check, line.CheckVersion!);
            }
            if (checkIds.Length > 0 && await db.MoneyDocumentLines.AnyAsync(line => line.CheckId.HasValue
                && checkIds.Contains(line.CheckId.Value) && db.MoneyDocuments.Any(doc => doc.Id == line.MoneyDocumentId
                    && doc.DocumentType == MoneyDocumentType.Payment && doc.Status == DocumentStatus.Posted), ct))
                return Conflict(new { error = "یکی از چک‌ها قبلاً به سند پرداخت دیگری واگذار شده است." });

            var treasury = new TreasuryAccounts(db);
            var cashDefault = lines.Any(l => l.Method == "Cash" && !l.TreasuryAccountId.HasValue)
                ? (await treasury.Defaults("IRR", ct)).Cash : null;
            var treasuryAccounts = await treasury.Find(lines.Select(line => line.TreasuryAccountId).Append(cashDefault), ct, centerId);
            if (cashDefault.HasValue && TreasuryAccounts.Match(treasuryAccounts, cashDefault, "Cashbox", "IRR") is null)
                return BadRequest(new { error = "صندوق پیش‌فرض معتبر نیست." });
            if (lines.Any(line => line.TreasuryAccountId.HasValue && TreasuryAccounts.Match(treasuryAccounts, line.TreasuryAccountId,
                line.Method == "BankTransfer" ? "Bank" : "Cashbox", line.Method == "USD" ? "USD" : "IRR") is null))
                return BadRequest(new { error = "نوع یا ارز حساب پرداخت معتبر نیست." });

            var amounts = lines.Select(line => line.Method switch
            {
                "USD" => BusinessCalculations.ConvertUsdToIrr(line.AmountUSD, usdRate),
                "ThirdPartyCheck" => checks[line.CheckId!.Value].AmountIRR,
                _ => line.AmountIRR
            }).ToArray();
            if (amounts.Any(amount => amount <= 0 || amount > MaximumIRR) || amounts.Sum() > MaximumIRR)
                return BadRequest(new { error = "جمع یا معادل ریالی پرداخت خارج از دامنهٔ پشتیبانی است." });
            var contract = await new BusinessContractService(db).ResolveForDateAsync(input.Date, ct);
            var document = new MoneyDocument
            {
                Id = input.RequestId, DocumentNumber = $"PAY-{input.RequestId:N}", DocumentType = MoneyDocumentType.Payment,
                PersonId = input.PersonId, DocumentDate = input.Date, Description = description,
                CreatedBy = actor, Status = DocumentStatus.Posted, PostedAtUtc = DateTime.UtcNow,
                TotalIRR = amounts.Sum(), TotalUSD = lines.Sum(line => line.AmountUSD), BusinessContractVersionId = contract.Id,
                Lines = lines.Select((line, index) => new MoneyDocumentLine
                {
                    LineNumber = index + 1, PaymentMethod = Enum.Parse<PaymentMethod>(line.Method), AmountIRR = amounts[index],
                    AmountUSD = line.AmountUSD, ExchangeRate = line.Method == "USD" ? usdRate : 0,
                    CheckId = line.CheckId, DueDate = line.CheckId is Guid id ? checks[id].DueDate : null,
                    TreasuryAccountId = line.TreasuryAccountId ?? (line.CheckId is Guid checkId ? checks[checkId].TreasuryCashboxId : line.Method == "Cash" ? cashDefault : null),
                    CashOrBankAccount = line.Account, Description = line.Description
                }).ToList()
            };
            if(document.Lines.Any(l=>l.PaymentMethod==PaymentMethod.Cash && !l.TreasuryAccountId.HasValue))
                return BadRequest(new {error="صندوق پرداخت را مشخص کنید."});
            string[] required=checkIds.Length>0
                ? ["finance.view","finance.create","finance.post","checks.view","checks.edit"]
                : ["finance.view","finance.create","finance.post"];
            if (approved)
            {
                if (document.TotalIRR!=previous!.TotalIRR ||
                    !(await permissions.GetEffectiveAsync(User,ct,fresh:true)).IsSupersetOf(required.Concat(["center.withdraw","center.transfer"])) ||
                    (await scope.BusinessAsync(User,ct,true))!=access ||
                    !await access.Memberships(db).AnyAsync(m=>m.CenterId==centerId,ct)) return Forbid();
                previous.Status=document.Status;
                previous.DocumentDate=document.DocumentDate;
                previous.CreatedBy=actor;
                previous.PostedAtUtc=document.PostedAtUtc;
                previous.Description=document.Description;
                previous.TotalUSD=document.TotalUSD;
                previous.BusinessContractVersionId=contract.Id;
                previous.Lines=document.Lines;
                db.MoneyDocumentLines.AddRange(document.Lines);
            }
            else
            {
                if (!await permissions.CanCommitFinance(User,ct,required)) return Forbid();
                db.MoneyDocuments.Add(document);
            }
            foreach (var check in checks.Values)
            {
                check.CurrentStatus = CheckStatus.TransferredToThirdParty;
                db.CheckOperations.Add(new CheckOperation
                {
                    CheckId = check.Id, OperationDateUtc = document.PostedAtUtc!.Value, OperationType = nameof(CheckStatus.TransferredToThirdParty),
                    FromStatus = CheckStatus.InCashbox, ToStatus = CheckStatus.TransferredToThirdParty, RelatedPersonId = document.PersonId,
                    RelatedMoneyDocumentId = document.Id, CreatedBy = actor
                });
            }
            db.AuditLogs.Add(new AuditLog { Action = "Post", EntityName = nameof(MoneyDocument), EntityId = document.Id.ToString(), UserId = actor });
            if(!await TreasuryAccountsController.CanDebit(db,document.Lines,ct)) return Conflict(TreasuryAccountsController.Insufficient);
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
            return Ok(new { document.Id, document.DocumentNumber, document.TotalIRR });
        });
    }

    [HttpPost("{id:guid}/reversal"), RequirePermission("finance.view"), RequirePermission("finance.edit"), RequirePermission("finance.post")]
    public async Task<IActionResult> Reverse(Guid id, ReceiptReversal input, CancellationToken ct)
    {
        if (!Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var actor)) return Unauthorized();
        if (string.IsNullOrWhiteSpace(input.Reason) || input.Reason.Length > 500) return BadRequest();
        if (AggregateConcurrency.Parse(input.RowVersion, out var version) is { } invalid) return invalid;
        return await db.Database.CreateExecutionStrategy().ExecuteAsync<IActionResult>(async () =>
        {
            db.ChangeTracker.Clear();
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var doc = await db.MoneyDocuments.Include(d => d.Lines).SingleOrDefaultAsync(d =>
                d.Id == id && d.DocumentType == MoneyDocumentType.Payment, ct);
            if (doc is null || doc.DocumentNumber != $"PAY-{id:N}") return NotFound();
            if (doc.SalesCenterId.HasValue) return Forbid();
            if (doc.Status != DocumentStatus.Posted || !doc.RowVersion.SequenceEqual(version)) return Conflict();
            await accounts.LockAccountAsync(doc.PersonId, ct);
            var ids = doc.Lines.Where(l => l.CheckId.HasValue).Select(l => l.CheckId!.Value).ToArray();
            if (ids.Length > 0)
            {
                if (!(await permissions.GetEffectiveAsync(User, ct, fresh: true)).IsSupersetOf(["checks.edit", "checks.view"])) return Forbid();
                // Physical return is an explicit operation. Never put a transferred or collected check back in stock.
                if (await db.Checks.CountAsync(c => ids.Contains(c.Id) && c.CurrentStatus == CheckStatus.Returned &&
                    db.CheckOperations.Any(op => op.CheckId == c.Id && op.RelatedMoneyDocumentId == id &&
                        op.ToStatus == CheckStatus.TransferredToThirdParty), ct) != ids.Length)
                    return Conflict(new { error = "ابتدا عودت چک‌های واگذارشده را در گردش چک ثبت کنید." });
            }
            if (!await permissions.CanCommitFinance(User, ct, "finance.view", "finance.edit", "finance.post")) return Forbid();
            AggregateConcurrency.Expect(db, doc, version);
            doc.Status = DocumentStatus.Reversed;
            db.AuditLogs.Add(new AuditLog { Action = "Reverse", EntityName = nameof(MoneyDocument), EntityId = id.ToString(),
                UserId = actor, PreviousValueJson = System.Text.Json.JsonSerializer.Serialize(new { Status = DocumentStatus.Posted, doc.TotalIRR, doc.TotalUSD }),
                NewValueJson = System.Text.Json.JsonSerializer.Serialize(new { doc.Status, Reason = input.Reason.Trim() }) });
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
            return Ok(new { doc.Id, doc.RowVersion });
        });
    }

    private static bool ValidLine(PaymentLine line)
    {
        if (line.Description?.Length > 500 || line.Account?.Length > 120) return false;
        if (line.Method == "ThirdPartyCheck")
            return line.CheckId is Guid id && id != Guid.Empty && line.CheckVersion is { Length: 8 }
                && !line.TreasuryAccountId.HasValue && line.AmountUSD == 0 && line.AmountIRR == 0 && string.IsNullOrWhiteSpace(line.Account);
        if (line.CheckId.HasValue || line.CheckVersion is not null) return false;
        if (line.Method == "USD")
            return line.AmountIRR == 0 && line.AmountUSD is > 0 and <= 999_999_999m
                && decimal.Round(line.AmountUSD, 2) == line.AmountUSD && (line.TreasuryAccountId.HasValue || !string.IsNullOrWhiteSpace(line.Account));
        return line.Method is "Cash" or "BankTransfer" && line.AmountUSD == 0
            && line.AmountIRR is > 0 and <= MaximumIRR && decimal.Truncate(line.AmountIRR) == line.AmountIRR
            && (line.Method == "Cash" || line.TreasuryAccountId.HasValue || !string.IsNullOrWhiteSpace(line.Account));
    }

    private static PaymentLine StoredIntent(MoneyDocumentLine line) => new(line.PaymentMethod.ToString(),
        line.PaymentMethod is PaymentMethod.USD or PaymentMethod.ThirdPartyCheck ? 0 : line.AmountIRR,
        line.CashOrBankAccount, line.Description, line.AmountUSD, line.CheckId, TreasuryAccountId: line.CheckId.HasValue ? null : line.TreasuryAccountId);

    private static string? Clean(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}
