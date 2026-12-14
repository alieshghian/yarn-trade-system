using System.Data;
using System.ComponentModel.DataAnnotations;
using System.Globalization;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;
using YarnTrade.Api.Services;

namespace YarnTrade.Api.Controllers;

public sealed record CustomerReceiptLine(string Method, decimal AmountIRR, string? CashOrBankAccount = null,
    string? CheckNumber = null, string? SayadNumber = null, string? OwnerName = null, string? BankName = null,
    string? BranchName = null, string? AccountNumber = null, DateOnly? DueDate = null, string? Description = null,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    string? BranchCode = null,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    string? DrawerNationalCode = null,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    Guid? DepositRecipientId = null,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    string? VoucherNumber = null,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    string? TrackingNumber = null,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    Guid? TreasuryAccountId = null,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    string? ExternalDepositRecipientName = null,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    string? ExternalDepositRecipientNationalCode = null)
{
    internal bool IsCheque => Method is "Check" or "ThirdPartyCheck";
}

public sealed record CustomerReceiptInput(Guid RequestId, Guid CustomerId, DateOnly DocumentDate,
    List<CustomerReceiptLine> Lines, Guid? SaleId = null, string? Description = null,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    Guid? SalesCenterId = null);

[ApiController, Route("api/finance/customer-receipts"), Authorize]
public sealed partial class CustomerReceiptsController(AppDbContext db, PermissionService permissions, IDataScope? scope = null) : ControllerBase
{
    private async Task<bool> AuthorizedReceipt(Guid? center, CancellationToken ct, params string[] required)
    {
        if (!center.HasValue) return await permissions.CanCommitFinance(User, ct, required);
        if (scope?.BusinessEnabled != true) return false;
        var current = await scope.BusinessAsync(User, ct, fresh:true);
        return current.Access == BusinessAccess.Centers && await current.Memberships(db).AnyAsync(m=>m.CenterId == center, ct)
            && (await permissions.GetEffectiveAsync(User, ct, fresh:true)).IsSupersetOf(required);
    }

    private static string FormatReceiptNumber(long sequence) => FormattableString.Invariant($"D{sequence}");

    [CenterScoped, HttpGet("next-number"), RequirePermission("finance.view"), RequirePermission("finance.create"), RequirePermission("finance.post")]
    public async Task<IActionResult> NextNumber(CancellationToken ct)
    {
        Response.Headers.CacheControl = "private, no-store";
        var next = await db.Database.SqlQueryRaw<long>("""
            SELECT COALESCE(CONVERT(bigint, last_used_value) + 1, CONVERT(bigint, start_value)) AS [Value]
            FROM sys.sequences WHERE object_id = OBJECT_ID(N'dbo.ReceiptDocumentNumbers', N'SO')
            """).SingleAsync(ct);
        return Ok(new { Number = FormatReceiptNumber(next) });
    }

    private sealed class Header
    {
        public Guid Id { get; init; }
        public required string DocumentNumber { get; init; }
        public DateOnly DocumentDate { get; init; }
        public DateTime? PostedAtUtc { get; init; }
        public required string Status { get; init; }
        public byte[] RowVersion { get; init; } = [];
        public Guid CustomerId { get; init; }
        public required string CustomerName { get; init; }
        public Guid? SaleId { get; init; }
        public string? SaleNumber { get; init; }
        public decimal TotalIRR { get; init; }
        public string TotalIRRExact => TotalIRR.ToString("0", CultureInfo.InvariantCulture);
        public DateOnly BaseDate { get; init; }
        public string? Description { get; init; }
    }

    private async Task<IQueryable<Header>> Headers(CancellationToken ct, Guid? centerId=null)
    {
        var access=await CurrentUserDataScope.Resolve(scope,User,ct);
        var source=db.MoneyDocuments.AsNoTracking();
        if (centerId.HasValue) source=source.Where(d=>d.SalesCenterId==centerId);
        if (access.Access!=BusinessAccess.AllCenters)
        {
            var members=access.Memberships(db);
            source=source.Where(d=>members.Any(m=>m.CenterId==d.SalesCenterId && (m.ViewTeam || d.CreatedBy==access.UserId)) &&
                db.Set<SalesCenterCustomer>().Any(link=>link.CenterId==d.SalesCenterId && link.CustomerId==d.PersonId && link.ShowIdentity));
        }
        return from d in source
        join p in db.Persons on d.PersonId equals p.Id
        join sale in db.Sales on d.ReceiptSaleId equals sale.Id into sales
        from sale in sales.DefaultIfEmpty()
        where d.ReceiptRequestId != null && d.DocumentType == MoneyDocumentType.Receipt && d.Status != DocumentStatus.Draft
        select new Header { Id = d.Id, DocumentNumber = d.DocumentNumber, DocumentDate = d.DocumentDate, PostedAtUtc = d.PostedAtUtc, Status = d.Status == DocumentStatus.Posted ? "Posted" : "Reversed", RowVersion = d.RowVersion,
            CustomerId = p.Id, CustomerName = p.DisplayName, SaleId = d.ReceiptSaleId,
            SaleNumber = sale == null ? null : sale.SaleNumber, TotalIRR = d.TotalIRR,
            BaseDate = d.ReceiptBaseDate ?? d.DocumentDate, Description = d.Description };
    }

    [HttpGet, RequirePermission("finance.view")]
    public async Task<object> List([StringLength(256)] string? search, Guid? customerId, Guid? saleId, int page = 1, int pageSize = 25,
        CancellationToken ct = default)
    {
        var query = await Headers(ct);
        if (customerId.HasValue) query = query.Where(x => x.CustomerId == customerId);
        if (saleId.HasValue) query = query.Where(x => x.SaleId == saleId);
        foreach (var token in (search ?? "").Trim().Split(' ', StringSplitOptions.RemoveEmptyEntries))
            query = query.Where(x => x.DocumentNumber.Contains(token) || x.CustomerName.Contains(token)
                || (x.SaleNumber != null && x.SaleNumber.Contains(token)));
        return await ListPage.ReadAsync(query.OrderByDescending(x => x.DocumentDate).ThenByDescending(x => x.Id), page, pageSize, ct);
    }

    [CenterScoped, HttpGet("latest"), RequirePermission("finance.view")]
    public async Task<IActionResult> Latest(Guid? saleId, CancellationToken ct, Guid? centerId=null)
    {
        Response.Headers.CacheControl = "private, no-store";
        var id = await (await Headers(ct,centerId)).Where(doc => doc.Status == "Posted" && (!saleId.HasValue || doc.SaleId == saleId))
            .OrderByDescending(doc => doc.PostedAtUtc).ThenByDescending(doc => doc.Id)
            .Select(doc => (Guid?)doc.Id).FirstOrDefaultAsync(ct);
        return id.HasValue ? await Get(id.Value, ct) : NoContent();
    }

    [CenterScoped, HttpGet("{id:guid}"), RequirePermission("finance.view")]
    public async Task<IActionResult> Get(Guid id, CancellationToken ct)
    {
        var doc = await (await Headers(ct)).SingleOrDefaultAsync(x => x.Id == id, ct);
        if (doc is null) return (await CurrentUserDataScope.Resolve(scope,User,ct)).Access==BusinessAccess.AllCenters ? NotFound() : Forbid();
        var rows = await (from line in db.MoneyDocumentLines.AsNoTracking()
            join ch in db.Checks on line.CheckId equals ch.Id into checks
            from ch in checks.DefaultIfEmpty()
            join destination in db.ReceiptThirdPartyDeposits on line.Id equals destination.MoneyDocumentLineId into destinations
            from destination in destinations.DefaultIfEmpty()
            where line.MoneyDocumentId == id
            orderby line.LineNumber, line.Id
            select new { line.Id, line.LineNumber, line.PaymentMethod, line.AmountIRR, line.CashOrBankAccount,
                line.Description, line.CheckId, line.DueDate, line.TreasuryAccountId, line.ExternalDepositRecipientNationalCode, line.ReceiptVoucherNumber, line.ReceiptTrackingNumber, CheckNumber = ch == null ? null : ch.CheckNumber,
                SayadNumber = ch == null ? null : ch.SayadNumber, OwnerName = ch == null ? null : ch.OwnerName,
                BankName = ch == null ? line.ReceiptBankName : ch.BankName, BranchName = ch == null ? line.ReceiptBankBranch : ch.BranchName,
                BranchCode = ch == null ? null : ch.BranchCode,
                AccountNumber = ch == null ? null : ch.AccountNumber,
                DepositRecipientId = destination == null ? (Guid?)null : destination.RecipientId,
                DepositRecipientName = destination == null ? line.ExternalDepositRecipientName : destination.RecipientName }).ToListAsync(ct);
        var lines = rows.Select(r => new { r.Id, r.LineNumber,
            Method = r.DepositRecipientId.HasValue || r.DepositRecipientName != null ? "ThirdPartyBankTransfer" : r.PaymentMethod.ToString(), r.AmountIRR,
            r.CashOrBankAccount, VoucherNumber = r.ReceiptVoucherNumber, TrackingNumber = r.ReceiptTrackingNumber, r.CheckId, r.CheckNumber, r.SayadNumber, r.OwnerName, r.BankName, r.BranchName,
            r.AccountNumber, r.BranchCode, r.DueDate, r.Description, r.DepositRecipientId, r.DepositRecipientName, r.TreasuryAccountId, DepositRecipientNationalCode = r.ExternalDepositRecipientNationalCode,
            AmountIRRExact = r.AmountIRR.ToString("0", CultureInfo.InvariantCulture) }).ToArray();
        var cheques = lines.Where(x => x.CheckId != null).ToArray();
        decimal? checkDays = cheques.Length == 0 ? null : BusinessCalculations.CalculateWeightedDueDays(
            cheques.Select(x => (x.AmountIRR, x.DueDate!.Value.DayNumber - doc.BaseDate.DayNumber)));
        var days = BusinessCalculations.CalculateWeightedDueDays(lines.Select(x =>
            (x.AmountIRR, (x.DueDate ?? doc.DocumentDate).DayNumber - doc.BaseDate.DayNumber)));
        var cashIRR = lines.Where(x => x.Method == "Cash").Sum(x => x.AmountIRR);
        var thirdPartyBankIRR = lines.Where(x => x.Method == "ThirdPartyBankTransfer").Sum(x => x.AmountIRR);
        var bankIRR = thirdPartyBankIRR + lines.Where(x => x.Method == "BankTransfer").Sum(x => x.AmountIRR);
        var checkIRR = cheques.Sum(x => x.AmountIRR);
        return Ok(new { doc.Id, doc.DocumentNumber, doc.DocumentDate, doc.CustomerId, doc.CustomerName,
            doc.SaleId, doc.SaleNumber, doc.Status, doc.RowVersion, doc.Description, doc.BaseDate, doc.TotalIRR, doc.TotalIRRExact,
            cashIRR, CashIRRExact = cashIRR.ToString("0", CultureInfo.InvariantCulture),
            bankIRR, BankIRRExact = bankIRR.ToString("0", CultureInfo.InvariantCulture),
            thirdPartyBankIRR, ThirdPartyBankIRRExact = thirdPartyBankIRR.ToString("0", CultureInfo.InvariantCulture),
            checkIRR, CheckIRRExact = checkIRR.ToString("0", CultureInfo.InvariantCulture),
            CheckCount = cheques.Length, CheckWeightedDays = checkDays,
            CheckWeightedDate = checkDays.HasValue ? BusinessCalculations.CalculateWeightedDueDate(doc.BaseDate, checkDays.Value) : (DateOnly?)null,
            WeightedDays = days, WeightedDate = BusinessCalculations.CalculateWeightedDueDate(doc.BaseDate, days), lines });
    }

    [CenterScoped, HttpGet("customer-position"), RequirePermission("finance.view")]
    public async Task<IActionResult> CustomerPosition(Guid customerId, DateOnly documentDate, CancellationToken ct, Guid? centerId=null)
    {
        var access=await CurrentUserDataScope.Resolve(scope,User,ct);
        if (access.Access!=BusinessAccess.AllCenters)
        {
            var members=access.Memberships(db);
            if(!centerId.HasValue || !await db.Set<SalesCenterCustomer>().AnyAsync(l=>l.ShowIdentity && l.CenterId==centerId &&
                l.CustomerId==customerId && members.Any(m=>m.CenterId==l.CenterId),ct)) return Forbid();
        }
        if (!await db.Persons.AsNoTracking().AnyAsync(person => person.Id == customerId && person.IsActive &&
            (person.Job!.Code == "CUSTOMER" || person.Roles.Any(role => role.Role == "Customer")), ct)) return NotFound();
        Response.Headers.CacheControl = "private, no-store";
        var balance = await new PersonAccountService(db).GetBalanceAsync(customerId, documentDate, ct, centerId);
        return Ok(new { BalanceIRR = balance.ToString("0", CultureInfo.InvariantCulture) });
    }

    [CenterScoped, HttpPost, RequirePermission("finance.create"), RequirePermission("finance.post"), RequirePermission("finance.view")]
    public async Task<IActionResult> Post(CustomerReceiptInput input, CancellationToken ct)
    {
        if (!Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var actor) || actor == Guid.Empty)
            return Unauthorized();
        if (input.RequestId == Guid.Empty || input.CustomerId == Guid.Empty || input.DocumentDate == default ||
            input.DocumentDate > DateOnly.FromDateTime(DateTime.Today) || input.Lines is not { Count: > 0 and <= 2000 } ||
            input.Description?.Length > 2000)
            return BadRequest(new { code = "INVALID_RECEIPT", error = "تاریخ، مشتری و ردیف‌های دریافت را بررسی کنید." });

        var checkNumbers = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var sayadNumbers = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        decimal total = 0;
        for (var i = 0; i < input.Lines.Count; i++)
        {
            var line = input.Lines[i];
            if (line == null || !ValidLine(line))
                return BadRequest(new { code = "INVALID_RECEIPT_LINE", lineNumber = i + 1, error = "مبلغ و مشخصات روش دریافت را بررسی کنید." });
            if (line.IsCheque && (!checkNumbers.Add(AppDbContext.CheckKey(line.CheckNumber)!) ||
                AppDbContext.CheckKey(line.SayadNumber) is { } sayad && !sayadNumbers.Add(sayad)))
                return Duplicate(i + 1);
            total += line.AmountIRR;
        }
        if (total >= 1_000_000_000_000_000_000m)
            return BadRequest(new { code = "TOTAL_OUT_OF_RANGE" });
        if (checkNumbers.Count != 0 && !(await permissions.GetEffectiveAsync(User, ct)).Contains("checks.create"))
            return Forbid();
        var recipientIds = input.Lines.Where(line => line.DepositRecipientId.HasValue)
            .Select(line => line.DepositRecipientId!.Value).Distinct().ToArray();

        var fingerprint = Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(input)));
        return await db.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            db.ChangeTracker.Clear();
            await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
            var resource = $"CustomerReceipt/{input.RequestId:D}";
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                DECLARE @result int;
                EXEC @result = sys.sp_getapplock @Resource={resource}, @LockMode='Exclusive', @LockOwner='Transaction', @LockTimeout=15000;
                IF @result < 0 THROW 51000, 'Receipt is busy.', 1;
                """, ct);
            var access = await CurrentUserDataScope.Resolve(scope, User, ct);
            Guid? settlement = null;
            if (input.SalesCenterId is Guid centerId)
            {
                if (scope?.BusinessEnabled != true || access.Access != BusinessAccess.Centers ||
                    input.Lines.Any(l => !l.TreasuryAccountId.HasValue || l.DepositRecipientId.HasValue ||
                        !string.IsNullOrWhiteSpace(l.CashOrBankAccount))) return Forbid();
                var authorized = await db.Set<SalesCenter>().FromSqlInterpolated($"""
                    SELECT c.* FROM dbo.SalesCenters c WITH (HOLDLOCK)
                    LEFT JOIN dbo.Persons p WITH (HOLDLOCK) ON p.Id=c.SettlementPersonId AND p.IsActive=1
                    JOIN dbo.SalesCenterMembers m WITH (HOLDLOCK) ON m.CenterId=c.Id AND m.UserId={actor}
                    JOIN dbo.SalesCenterCustomers b WITH (HOLDLOCK) ON b.CenterId=c.Id AND b.CustomerId={input.CustomerId} AND b.ShowIdentity=1
                    WHERE c.Id={centerId} AND c.IsActive=1 AND (c.Kind='Internal' OR p.Id IS NOT NULL)
                    """).AsNoTracking().SingleOrDefaultAsync(ct);
                settlement = authorized?.SettlementPersonId;
                if (authorized == null || input.SaleId.HasValue &&
                    !await access.Sales(db).AnyAsync(s => s.Id == input.SaleId && s.SalesCenterId == centerId && s.Status == DocumentStatus.Posted, ct))
                    return Forbid();
            }
            else if (access.Access != BusinessAccess.AllCenters) return Forbid();
            var previous = await db.MoneyDocuments.AsNoTracking().Where(d => d.ReceiptRequestId == input.RequestId)
                .Select(d => new { d.Id, d.CreatedBy, d.ReceiptRequestHash }).SingleOrDefaultAsync(ct);
            if (previous != null)
            {
                if (previous.CreatedBy != actor || previous.ReceiptRequestHash != fingerprint)
                    return Conflict(new { code = "RECEIPT_REQUEST_CONFLICT" });
                await tx.CommitAsync(ct);
                return await Get(previous.Id, ct);
            }

            var account = await new PersonAccountService(db).LockAccountOrDefaultAsync(input.CustomerId, ct);
            if (account?.IsActive != true || !await db.Persons.AnyAsync(p => p.Id == input.CustomerId &&
                (p.Job!.Code == "CUSTOMER" || p.Roles.Any(r => r.Role == "Customer")), ct))
                return BadRequest(new { code = "INVALID_CUSTOMER", error = "مشتری فعال را انتخاب کنید." });
            var customer = account.DisplayName;
            var recipients = recipientIds.Length == 0 ? new Dictionary<Guid, string>() : await db.Persons.AsNoTracking()
                .Where(person => recipientIds.Contains(person.Id) && person.IsActive && person.Id != input.CustomerId)
                .ToDictionaryAsync(person => person.Id, person => person.DisplayName, ct);
            if (recipients.Count != recipientIds.Length || recipients.Values.Any(name => name.Length > 250))
                return BadRequest(new { code = "INVALID_DEPOSIT_RECIPIENT", error = "برای واریز به حساب شخص ثالث، شخص فعال دیگری را انتخاب کنید." });
            var treasury = new TreasuryAccounts(db);
            var defaults = await treasury.Defaults("IRR", ct);
            var destinations = await treasury.Find(input.Lines.Select(line => line.TreasuryAccountId)
                .Concat([defaults.Cash, defaults.Cheque, defaults.Bank]), ct, input.SalesCenterId);
            var selectedAccounts = new List<TreasuryAccount?>();
            foreach (var row in input.Lines)
            {
                var isCashbox = row.Method == "Cash" || row.IsCheque;
                var id = row.TreasuryAccountId ?? (row.IsCheque ? defaults.Cheque : row.Method == "Cash" ? defaults.Cash :
                    row.Method == "BankTransfer" && string.IsNullOrWhiteSpace(row.CashOrBankAccount) ? defaults.Bank : null);
                var selected = TreasuryAccounts.Match(destinations, id, isCashbox ? "Cashbox" : "Bank", "IRR");
                if (selected == null && (input.SalesCenterId.HasValue || id.HasValue || isCashbox || row.Method == "BankTransfer" && string.IsNullOrWhiteSpace(row.CashOrBankAccount)))
                    return BadRequest(new { code = "INVALID_TREASURY_ACCOUNT", error = "یک حساب نقد یا بانک ریالی معتبر انتخاب کنید." });
                selectedAccounts.Add(selected);
            }

            var baseDate = input.DocumentDate;
            if (input.SaleId is Guid saleId)
            {
                var saleDate = await db.Sales.FromSqlInterpolated($"""
                    SELECT * FROM dbo.Sales WITH (HOLDLOCK) WHERE Id={saleId}
                    """).Where(s => s.CustomerId == input.CustomerId && s.SalesCenterId == input.SalesCenterId && s.Status != DocumentStatus.Reversed)
                    .Select(s => (DateOnly?)s.SaleDate).SingleOrDefaultAsync(ct);
                if (!saleDate.HasValue) return BadRequest(new { code = "INVALID_RECEIPT_SALE", error = "فاکتور فعال متعلق به این مشتری را انتخاب کنید." });
                baseDate = saleDate.Value;
            }

            var contract = await new BusinessContractService(db).FindForDateAsync(input.DocumentDate, ct);
            if (contract == null)
                return Conflict(new { code = "RECEIPT_CONTRACT_REQUIRED", error = "برای تاریخ دریافت قرارداد کسب‌وکار تعریف نشده است." });
            var sequence = (await db.Database.SqlQueryRaw<long>("SELECT NEXT VALUE FOR dbo.ReceiptDocumentNumbers AS Value")
                .ToListAsync(ct)).Single();
            var doc = new MoneyDocument { DocumentNumber = FormatReceiptNumber(sequence),
                DocumentType = MoneyDocumentType.Receipt, DocumentDate = input.DocumentDate, PersonId = input.CustomerId,
                ReceiptRequestId = input.RequestId, ReceiptRequestHash = fingerprint, ReceiptBaseDate = baseDate,
                SalesCenterId = input.SalesCenterId, SettlementPersonId = settlement,
                ReceiptSaleId = input.SaleId, TotalIRR = total, Description = input.Description?.Trim(), CreatedBy = actor,
                Status = DocumentStatus.Posted, PostedAtUtc = DateTime.UtcNow,
                BusinessContractVersionId = contract.Id };
            string[] required = checkNumbers.Count != 0
                ? ["finance.view", "finance.create", "finance.post", "checks.create"]
                : ["finance.view", "finance.create", "finance.post"];
            if (!await AuthorizedReceipt(input.SalesCenterId, ct, required)) return Forbid();
            db.MoneyDocuments.Add(doc);
            for (var index = 0; index < input.Lines.Count; index++)
            {
                var row = input.Lines[index];
                var treasuryAccount = selectedAccounts[index];
                var line = new MoneyDocumentLine { MoneyDocumentId = doc.Id, LineNumber = doc.Lines.Count + 1,
                    SaleId = input.SaleId, AmountIRR = row.AmountIRR,
                    PaymentMethod = row.Method == "ThirdPartyBankTransfer" ? PaymentMethod.BankTransfer : Enum.Parse<PaymentMethod>(row.Method),
                    ReceiptVoucherNumber = row.VoucherNumber?.Trim(), ReceiptTrackingNumber = row.TrackingNumber?.Trim(),
                    TreasuryAccountId = treasuryAccount?.Id,
                    ExternalDepositRecipientName = row.ExternalDepositRecipientName?.Trim(),
                    ExternalDepositRecipientNationalCode = AppDbContext.CheckKey(row.ExternalDepositRecipientNationalCode),
                    ReceiptBankName = row.IsCheque ? null : treasuryAccount?.BankName ?? row.BankName?.Trim(),
                    ReceiptBankBranch = row.IsCheque ? null : treasuryAccount?.BranchName ?? row.BranchName?.Trim(),
                    CashOrBankAccount = treasuryAccount?.AccountNumber ?? row.CashOrBankAccount?.Trim(), DueDate = row.DueDate, Description = row.Description?.Trim() };
                doc.Lines.Add(line);
                if (row.DepositRecipientId is Guid recipient)
                    db.ReceiptThirdPartyDeposits.Add(new ReceiptThirdPartyDeposit
                        { MoneyDocumentLineId = line.Id, RecipientId = recipient, RecipientName = recipients[recipient] });
                if (!row.IsCheque) continue;
                var cheque = new Check { CheckNumber = row.CheckNumber!.Trim(), SayadNumber = row.SayadNumber?.Trim(),
                    OwnerName = row.Method == "Check" ? customer : row.OwnerName!.Trim(), CustomerId = input.CustomerId,
                    RelatedSaleId = input.SaleId, BankName = row.BankName!.Trim(), BranchName = row.BranchName?.Trim(),
                    BranchCode = AppDbContext.CheckKey(row.BranchCode), DrawerNationalCode = row.Method == "ThirdPartyCheck" ? AppDbContext.CheckKey(row.DrawerNationalCode) : null,
                    AccountNumber = row.AccountNumber?.Trim(), DueDate = row.DueDate!.Value, ReceivedDate = input.DocumentDate,
                    AmountIRR = row.AmountIRR, TreasuryCashboxId = treasuryAccount?.Id, CurrentStatus = CheckStatus.Received };
                db.Checks.Add(cheque);
                line.CheckId = cheque.Id;
                db.CheckOperations.Add(new CheckOperation { CheckId = cheque.Id, CreatedBy = actor, OperationType = "Received",
                    OperationDateUtc = DateTime.UtcNow, FromStatus = CheckStatus.Received, ToStatus = CheckStatus.Received,
                    RelatedPersonId = input.CustomerId, RelatedMoneyDocumentId = doc.Id });
            }
            db.AuditLogs.Add(new AuditLog { Action = "Post", EntityName = nameof(MoneyDocument), EntityId = doc.Id.ToString(), UserId = actor });
            try { await db.SaveChangesAsync(ct); }
            catch (DbUpdateException e) when (IsDuplicateCheck(e))
            {
                await tx.RollbackAsync(ct);
                var existing = await db.Checks.AsNoTracking().Where(c =>
                    checkNumbers.Contains(c.CheckNumberKey!) || sayadNumbers.Contains(c.SayadNumberKey!))
                    .Select(c => new { c.CheckNumberKey, c.SayadNumberKey }).ToListAsync(ct);
                var existingNumbers = existing.Select(c => c.CheckNumberKey).OfType<string>().ToHashSet(StringComparer.OrdinalIgnoreCase);
                var existingSayad = existing.Select(c => c.SayadNumberKey).OfType<string>().ToHashSet(StringComparer.OrdinalIgnoreCase);
                var lineIndex = input.Lines.FindIndex(l => l.IsCheque &&
                    (existingNumbers.Contains(AppDbContext.CheckKey(l.CheckNumber)!) ||
                     AppDbContext.CheckKey(l.SayadNumber) is { } key && existingSayad.Contains(key)));
                return Duplicate(lineIndex < 0 ? null : lineIndex + 1);
            }
            await tx.CommitAsync(ct);
            return await Get(doc.Id, ct);
        });
    }

    internal static bool IsDuplicateCheck(DbUpdateException e) => e.InnerException is SqlException { Number: 2601 or 2627 } s &&
        (s.Message.Contains("IX_Checks_CheckNumberKey", StringComparison.Ordinal) || s.Message.Contains("IX_Checks_SayadNumberKey", StringComparison.Ordinal));

    private ConflictObjectResult Duplicate(int? lineNumber) =>
        Conflict(new { code = "DUPLICATE_CHECK", lineNumber, error = "شماره چک یا شناسه صیادی تکراری است." });

    private static bool ValidLine(CustomerReceiptLine line)
    {
        var thirdPartyBank = line.Method == "ThirdPartyBankTransfer";
        var bank = thirdPartyBank || line.Method == "BankTransfer";
        if (line.VoucherNumber?.Length > 120 || line.TrackingNumber?.Length > 120 ||
            !bank && (!string.IsNullOrWhiteSpace(line.VoucherNumber) || !string.IsNullOrWhiteSpace(line.TrackingNumber))) return false;
        if (thirdPartyBank)
        {
            if (line.TreasuryAccountId.HasValue || line.DepositRecipientId == Guid.Empty ||
                line.DepositRecipientId.HasValue == !string.IsNullOrWhiteSpace(line.ExternalDepositRecipientName) ||
                line.ExternalDepositRecipientName?.Trim().Length > 250 ||
                !string.IsNullOrWhiteSpace(line.ExternalDepositRecipientNationalCode) &&
                    !ExactNationalCode(AppDbContext.CheckKey(line.ExternalDepositRecipientNationalCode))) return false;
        }
        else if (line.DepositRecipientId.HasValue || !string.IsNullOrWhiteSpace(line.ExternalDepositRecipientName) ||
            !string.IsNullOrWhiteSpace(line.ExternalDepositRecipientNationalCode)) return false;
        if (line.AmountIRR <= 0 || line.AmountIRR >= 1_000_000_000_000_000_000m ||
            decimal.Truncate(line.AmountIRR) != line.AmountIRR || line.Description?.Length > 2000 ||
            line.CashOrBankAccount?.Length > 250 || line.BranchCode?.Trim().Length > 30 ||
            new[] { line.CheckNumber, line.SayadNumber, line.OwnerName, line.BankName, line.BranchName, line.AccountNumber }
                .Any(s => s?.Length > 250)) return false;
        if (!string.IsNullOrWhiteSpace(line.BankName) && !line.BankName.Any(char.IsLetter)) return false;
        if (line.IsCheque)
            return !string.IsNullOrWhiteSpace(line.CheckNumber) && !string.IsNullOrWhiteSpace(line.BankName) &&
                line.DueDate.HasValue && line.DueDate.Value != default &&
                (line.Method != "ThirdPartyCheck" || !string.IsNullOrWhiteSpace(line.OwnerName)) &&
                (string.IsNullOrWhiteSpace(line.DrawerNationalCode) ||
                    line.Method == "ThirdPartyCheck" && ExactNationalCode(AppDbContext.CheckKey(line.DrawerNationalCode)));
        return (line.Method == "Cash" || line.Method == "BankTransfer" || thirdPartyBank && !string.IsNullOrWhiteSpace(line.CashOrBankAccount)) &&
            line.DueDate == null && (bank || string.IsNullOrWhiteSpace(line.BankName) && string.IsNullOrWhiteSpace(line.BranchName)) &&
            new[] { line.CheckNumber, line.SayadNumber, line.OwnerName,
                line.AccountNumber, line.BranchCode, line.DrawerNationalCode }.All(string.IsNullOrWhiteSpace);
    }
}
