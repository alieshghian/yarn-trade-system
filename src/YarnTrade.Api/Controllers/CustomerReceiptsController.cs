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
    Guid? DepositRecipientId = null)
{
    internal bool IsCheque => Method is "Check" or "ThirdPartyCheck";
}

public sealed record CustomerReceiptInput(Guid RequestId, Guid CustomerId, DateOnly DocumentDate,
    List<CustomerReceiptLine> Lines, Guid? SaleId = null, string? Description = null);

[ApiController, Route("api/finance/customer-receipts"), Authorize]
public sealed partial class CustomerReceiptsController(AppDbContext db, PermissionService permissions) : ControllerBase
{
    private sealed class Header
    {
        public Guid Id { get; init; }
        public required string DocumentNumber { get; init; }
        public DateOnly DocumentDate { get; init; }
        public Guid CustomerId { get; init; }
        public required string CustomerName { get; init; }
        public Guid? SaleId { get; init; }
        public string? SaleNumber { get; init; }
        public decimal TotalIRR { get; init; }
        public string TotalIRRExact => TotalIRR.ToString("0", CultureInfo.InvariantCulture);
        public DateOnly BaseDate { get; init; }
        public string? Description { get; init; }
    }

    private IQueryable<Header> Headers() =>
        from d in db.MoneyDocuments.AsNoTracking()
        join p in db.Persons on d.PersonId equals p.Id
        join sale in db.Sales on d.ReceiptSaleId equals sale.Id into sales
        from sale in sales.DefaultIfEmpty()
        where d.ReceiptRequestId != null && d.DocumentType == MoneyDocumentType.Receipt && d.Status == DocumentStatus.Posted
        select new Header { Id = d.Id, DocumentNumber = d.DocumentNumber, DocumentDate = d.DocumentDate,
            CustomerId = p.Id, CustomerName = p.DisplayName, SaleId = d.ReceiptSaleId,
            SaleNumber = sale == null ? null : sale.SaleNumber, TotalIRR = d.TotalIRR,
            BaseDate = d.ReceiptBaseDate ?? d.DocumentDate, Description = d.Description };

    [HttpGet, RequirePermission("finance.view")]
    public async Task<object> List([StringLength(256)] string? search, Guid? customerId, Guid? saleId, int page = 1, int pageSize = 25,
        CancellationToken ct = default)
    {
        var query = Headers();
        if (customerId.HasValue) query = query.Where(x => x.CustomerId == customerId);
        if (saleId.HasValue) query = query.Where(x => x.SaleId == saleId);
        foreach (var token in (search ?? "").Trim().Split(' ', StringSplitOptions.RemoveEmptyEntries))
            query = query.Where(x => x.DocumentNumber.Contains(token) || x.CustomerName.Contains(token)
                || (x.SaleNumber != null && x.SaleNumber.Contains(token)));
        return await ListPage.ReadAsync(query.OrderByDescending(x => x.DocumentDate).ThenByDescending(x => x.Id), page, pageSize, ct);
    }

    [HttpGet("{id:guid}"), RequirePermission("finance.view")]
    public async Task<IActionResult> Get(Guid id, CancellationToken ct)
    {
        var doc = await Headers().SingleOrDefaultAsync(x => x.Id == id, ct);
        if (doc is null) return NotFound();
        var rows = await (from line in db.MoneyDocumentLines.AsNoTracking()
            join ch in db.Checks on line.CheckId equals ch.Id into checks
            from ch in checks.DefaultIfEmpty()
            join destination in db.ReceiptThirdPartyDeposits on line.Id equals destination.MoneyDocumentLineId into destinations
            from destination in destinations.DefaultIfEmpty()
            where line.MoneyDocumentId == id
            orderby line.LineNumber, line.Id
            select new { line.Id, line.LineNumber, line.PaymentMethod, line.AmountIRR, line.CashOrBankAccount,
                line.Description, line.CheckId, line.DueDate, CheckNumber = ch == null ? null : ch.CheckNumber,
                SayadNumber = ch == null ? null : ch.SayadNumber, OwnerName = ch == null ? null : ch.OwnerName,
                BankName = ch == null ? null : ch.BankName, BranchName = ch == null ? null : ch.BranchName,
                BranchCode = ch == null ? null : ch.BranchCode,
                AccountNumber = ch == null ? null : ch.AccountNumber,
                DepositRecipientId = destination == null ? (Guid?)null : destination.RecipientId,
                DepositRecipientName = destination == null ? null : destination.RecipientName }).ToListAsync(ct);
        var lines = rows.Select(r => new { r.Id, r.LineNumber,
            Method = r.DepositRecipientId.HasValue ? "ThirdPartyBankTransfer" : r.PaymentMethod.ToString(), r.AmountIRR,
            r.CashOrBankAccount, r.CheckId, r.CheckNumber, r.SayadNumber, r.OwnerName, r.BankName, r.BranchName,
            r.AccountNumber, r.BranchCode, r.DueDate, r.Description, r.DepositRecipientId, r.DepositRecipientName,
            AmountIRRExact = r.AmountIRR.ToString("0", CultureInfo.InvariantCulture) }).ToArray();
        var cheques = lines.Where(x => x.CheckId != null).ToArray();
        decimal? checkDays = cheques.Length == 0 ? null : BusinessCalculations.CalculateWeightedDueDays(
            cheques.Select(x => (x.AmountIRR, x.DueDate!.Value.DayNumber - doc.BaseDate.DayNumber)));
        var days = BusinessCalculations.CalculateWeightedDueDays(lines.Select(x =>
            (x.AmountIRR, (x.DueDate ?? doc.DocumentDate).DayNumber - doc.BaseDate.DayNumber)));
        var cashIRR = lines.Where(x => x.Method == "Cash").Sum(x => x.AmountIRR);
        var thirdPartyBankIRR = lines.Where(x => x.DepositRecipientId.HasValue).Sum(x => x.AmountIRR);
        var bankIRR = thirdPartyBankIRR + lines.Where(x => x.Method == "BankTransfer").Sum(x => x.AmountIRR);
        var checkIRR = cheques.Sum(x => x.AmountIRR);
        return Ok(new { doc.Id, doc.DocumentNumber, doc.DocumentDate, doc.CustomerId, doc.CustomerName,
            doc.SaleId, doc.SaleNumber, doc.Description, doc.BaseDate, doc.TotalIRR, doc.TotalIRRExact,
            cashIRR, CashIRRExact = cashIRR.ToString("0", CultureInfo.InvariantCulture),
            bankIRR, BankIRRExact = bankIRR.ToString("0", CultureInfo.InvariantCulture),
            thirdPartyBankIRR, ThirdPartyBankIRRExact = thirdPartyBankIRR.ToString("0", CultureInfo.InvariantCulture),
            checkIRR, CheckIRRExact = checkIRR.ToString("0", CultureInfo.InvariantCulture),
            CheckCount = cheques.Length, CheckWeightedDays = checkDays,
            CheckWeightedDate = checkDays.HasValue ? BusinessCalculations.CalculateWeightedDueDate(doc.BaseDate, checkDays.Value) : (DateOnly?)null,
            WeightedDays = days, WeightedDate = BusinessCalculations.CalculateWeightedDueDate(doc.BaseDate, days), lines });
    }

    [HttpPost, RequirePermission("finance.create"), RequirePermission("finance.post"), RequirePermission("finance.view")]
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
            var baseDate = input.DocumentDate;
            if (input.SaleId is Guid saleId)
            {
                var saleDate = await db.Sales.FromSqlInterpolated($"""
                    SELECT * FROM dbo.Sales WITH (HOLDLOCK) WHERE Id={saleId}
                    """).Where(s => s.CustomerId == input.CustomerId && s.Status != DocumentStatus.Reversed)
                    .Select(s => (DateOnly?)s.SaleDate).SingleOrDefaultAsync(ct);
                if (!saleDate.HasValue) return BadRequest(new { code = "INVALID_RECEIPT_SALE", error = "فاکتور فعال متعلق به این مشتری را انتخاب کنید." });
                baseDate = saleDate.Value;
            }

            var contract = await new BusinessContractService(db).FindForDateAsync(input.DocumentDate, ct);
            if (contract == null)
                return Conflict(new { code = "RECEIPT_CONTRACT_REQUIRED", error = "برای تاریخ دریافت قرارداد کسب‌وکار تعریف نشده است." });
            var sequence = (await db.Database.SqlQueryRaw<long>("SELECT NEXT VALUE FOR dbo.CustomerReceiptNumbers AS Value")
                .ToListAsync(ct)).Single();
            var doc = new MoneyDocument { DocumentNumber = FormattableString.Invariant($"CR-{sequence:D7}"),
                DocumentType = MoneyDocumentType.Receipt, DocumentDate = input.DocumentDate, PersonId = input.CustomerId,
                ReceiptRequestId = input.RequestId, ReceiptRequestHash = fingerprint, ReceiptBaseDate = baseDate,
                ReceiptSaleId = input.SaleId, TotalIRR = total, Description = input.Description?.Trim(), CreatedBy = actor,
                Status = DocumentStatus.Posted, PostedAtUtc = DateTime.UtcNow,
                BusinessContractVersionId = contract.Id };
            db.MoneyDocuments.Add(doc);
            foreach (var row in input.Lines)
            {
                var line = new MoneyDocumentLine { MoneyDocumentId = doc.Id, LineNumber = doc.Lines.Count + 1,
                    SaleId = input.SaleId, AmountIRR = row.AmountIRR,
                    PaymentMethod = row.DepositRecipientId.HasValue ? PaymentMethod.BankTransfer : Enum.Parse<PaymentMethod>(row.Method),
                    CashOrBankAccount = row.CashOrBankAccount?.Trim(), DueDate = row.DueDate, Description = row.Description?.Trim() };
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
                    AmountIRR = row.AmountIRR, CurrentStatus = CheckStatus.Received };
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
        if (thirdPartyBank ? line.DepositRecipientId is null || line.DepositRecipientId == Guid.Empty : line.DepositRecipientId.HasValue)
            return false;
        if (line.AmountIRR <= 0 || line.AmountIRR >= 1_000_000_000_000_000_000m ||
            decimal.Truncate(line.AmountIRR) != line.AmountIRR || line.Description?.Length > 2000 ||
            line.CashOrBankAccount?.Length > 250 || line.BranchCode?.Trim().Length > 30 ||
            new[] { line.CheckNumber, line.SayadNumber, line.OwnerName, line.BankName, line.BranchName, line.AccountNumber }
                .Any(s => s?.Length > 250)) return false;
        if (line.IsCheque)
            return !string.IsNullOrWhiteSpace(line.CheckNumber) && !string.IsNullOrWhiteSpace(line.BankName) &&
                line.DueDate.HasValue && line.DueDate.Value != default &&
                (line.Method != "ThirdPartyCheck" || !string.IsNullOrWhiteSpace(line.OwnerName)) &&
                (string.IsNullOrWhiteSpace(line.DrawerNationalCode) ||
                    line.Method == "ThirdPartyCheck" && ExactNationalCode(AppDbContext.CheckKey(line.DrawerNationalCode)));
        return (line.Method == "Cash" || (line.Method == "BankTransfer" || thirdPartyBank) && !string.IsNullOrWhiteSpace(line.CashOrBankAccount)) &&
            line.DueDate == null && new[] { line.CheckNumber, line.SayadNumber, line.OwnerName, line.BankName, line.BranchName,
                line.AccountNumber, line.BranchCode, line.DrawerNationalCode }.All(string.IsNullOrWhiteSpace);
    }
}
