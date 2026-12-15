using System.Security.Claims;
using YarnTrade.Api.Security;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Services;

namespace YarnTrade.Api.Controllers;

[ApiController, Route("api/finance"), Authorize]
public sealed class FinanceController(AppDbContext db, PersonAccountService personAccounts) : ControllerBase
{
    private readonly BusinessContractService contracts = new(db);
    [RequirePermission("finance.view")]
    [HttpGet("money-documents")]
    public async Task<object> Documents([FromQuery] MoneyDocumentType? type, [FromQuery] Guid? personId, [FromQuery] int page = 1, [FromQuery] int pageSize = 25, CancellationToken ct = default)
    {
        var q = db.MoneyDocuments.AsNoTracking().Where(d=>!db.MaskIndependentCustomers || db.Persons.Any(p=>p.Id==d.PersonId));
        if (type.HasValue) q = q.Where(x => x.DocumentType == type);
        if (personId.HasValue) q = q.Where(x => x.PersonId == personId);
        return await ListPage.ReadAsync(q.OrderByDescending(x => x.DocumentDate).ThenBy(x => x.Id), page, pageSize, ct);
    }

    [RequirePermission("finance.create")]
    [HttpPost("money-documents")]
    public async Task<ActionResult<MoneyDocument>> CreateDocument(MoneyDocument document, CancellationToken ct)
    {
        if (!Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var actorId) || actorId == Guid.Empty) return Unauthorized();
        var ids = document.Lines.Select(l => l.TreasuryAccountId).OfType<Guid>().ToArray();
        if (ids.Length > 0 && await db.TreasuryAccounts.AnyAsync(a => ids.Contains(a.Id) && a.SalesCenterId != null, ct)) return Forbid();
        document.CreatedBy = actorId;
        document.Id = Guid.NewGuid(); document.Status = DocumentStatus.Draft;
        foreach (var line in document.Lines) { line.Id = Guid.NewGuid(); line.MoneyDocumentId = document.Id; }
        document.TotalIRR = document.Lines.Sum(x => x.AmountIRR + x.AmountUSD * x.ExchangeRate);
        document.TotalUSD = document.Lines.Sum(x => x.AmountUSD);
        db.MoneyDocuments.Add(document); await db.SaveChangesAsync(ct); return Ok(document);
    }

    [RequirePermission("finance.post")]
    [HttpPost("money-documents/{id:guid}/post")]
    public async Task<IActionResult> PostDocument(Guid id, [FromQuery] string? rowVersion, CancellationToken ct)
    {
        var doc = await db.MoneyDocuments.Include(x => x.Lines).SingleOrDefaultAsync(x => x.Id == id, ct);
        if (doc is null) return NotFound();
        if (doc.SalesCenterId.HasValue) return Forbid();
        if (AggregateConcurrency.Apply(db, doc, rowVersion) is { } concurrencyError) return concurrencyError;
        var expectedVersion = db.Entry(doc).Property(x => x.RowVersion).OriginalValue.ToArray();
        var retry = false;
        return await db.Database.CreateExecutionStrategy().ExecuteAsync<IActionResult>(async () =>
        {
            if (retry) db.ChangeTracker.Clear();
            retry = true;
            await using var transaction = await db.Database.BeginTransactionAsync(ct);
            var current = await db.MoneyDocuments.Include(x => x.Lines).SingleOrDefaultAsync(x => x.Id == id, ct);
            if (current is null) return NotFound();
            if (!current.RowVersion.SequenceEqual(expectedVersion)) throw new DbUpdateConcurrencyException("Money document changed before posting.");
            db.Entry(current).Property(x => x.RowVersion).OriginalValue = expectedVersion;
            if (current.Status != DocumentStatus.Draft) return Conflict();
            if (current.Lines.Count == 0 || current.Lines.Any(x => x.AmountIRR < 0 || x.AmountUSD < 0)) return BadRequest();
            current.BusinessContractVersionId = (await contracts.ResolveForDateAsync(current.DocumentDate, ct)).Id;
            if (current.DocumentType is MoneyDocumentType.Receipt or MoneyDocumentType.Payment)
                await personAccounts.LockAccountAsync(current.PersonId, ct);
            if(current.DocumentType==MoneyDocumentType.Payment && db.MaskIndependentCustomers &&
                current.Lines.Any(l=>!l.CheckId.HasValue && !l.TreasuryAccountId.HasValue &&
                    l.PaymentMethod is PaymentMethod.Cash or PaymentMethod.USD)) return BadRequest();
            if(current.DocumentType==MoneyDocumentType.Payment && !await TreasuryAccountsController.CanDebit(db,current.Lines,ct))
                return Conflict(TreasuryAccountsController.Insufficient);
            // A payment check must be transferred by the versioned payments endpoint.
            if (current.DocumentType == MoneyDocumentType.Payment &&
                current.Lines.Any(l => l.CheckId.HasValue || l.PaymentMethod is PaymentMethod.Check or PaymentMethod.ThirdPartyCheck))
                return Conflict(new { code = "PAYMENT_CHECK_TRANSFER_REQUIRED" });
            if (current.DocumentType == MoneyDocumentType.Receipt)
            {
                var ids = current.Lines.Where(l => l.CheckId.HasValue).Select(l => l.CheckId!.Value).ToArray();
                if (ids.Length > 0)
                {
                    if (ids.Distinct().Count() != ids.Length || await db.MoneyDocuments.AnyAsync(d =>
                        d.DocumentType == MoneyDocumentType.Receipt && d.Status == DocumentStatus.Posted &&
                        d.Lines.Any(l => l.CheckId.HasValue && ids.Contains(l.CheckId.Value)), ct))
                        return Conflict(new { code = "DUPLICATE_CHECK", error = "این چک قبلاً در سند دریافت ثبت شده است." });
                    if (await db.Checks.CountAsync(c => ids.Contains(c.Id) && c.CustomerId == current.PersonId && c.CurrentStatus == CheckStatus.Received && !db.TreasuryAccounts.Any(a => a.Id == c.TreasuryCashboxId && a.SalesCenterId != null), ct) != ids.Length)
                        return BadRequest(new { code = "RECEIPT_CHECK_CUSTOMER_MISMATCH" });
                }
            }
            current.Status = DocumentStatus.Posted; current.PostedAtUtc = DateTime.UtcNow;
            db.AuditLogs.Add(new AuditLog { Action = "Post", EntityName = nameof(MoneyDocument), EntityId = id.ToString() });
            await db.SaveChangesAsync(ct); await transaction.CommitAsync(ct);
            return Ok(new { current.Id, current.RowVersion });
        });
    }

    [RequirePermission("checks.view")]
    [HttpGet("checks")]
    public async Task<object> Checks([FromQuery] CheckStatus? status, [FromQuery] DateOnly? dueFrom, [FromQuery] DateOnly? dueTo, [FromQuery] int page = 1, [FromQuery] int pageSize = 25, CancellationToken ct = default)
    {
        var q = db.Checks.AsNoTracking().Where(c=>!db.MaskIndependentCustomers || db.Persons.Any(p=>p.Id==c.CustomerId));
        if (status.HasValue) q = q.Where(x => x.CurrentStatus == status);
        if (dueFrom.HasValue) q = q.Where(x => x.DueDate >= dueFrom);
        if (dueTo.HasValue) q = q.Where(x => x.DueDate <= dueTo);
        return await ListPage.ReadAsync(q.OrderBy(x => x.DueDate).ThenBy(x => x.Id), page, pageSize, ct);
    }

    [RequirePermission("checks.create")]
    [HttpPost("checks")]
    public async Task<ActionResult<Check>> CreateCheck(Check item, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(item.CheckNumber) || item.CheckNumber.Trim().Length > 450 || item.SayadNumber?.Trim().Length > 450)
            return BadRequest(new { code = "INVALID_CHECK_NUMBER" });
        if (item.TreasuryCashboxId.HasValue && !await db.TreasuryAccounts.AnyAsync(a =>
            a.Id == item.TreasuryCashboxId && a.SalesCenterId == null, ct)) return Forbid();
        item.Id = Guid.NewGuid();
        item.CurrentStatus = CheckStatus.Received;
        db.Checks.Add(item);
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateException e) when (CustomerReceiptsController.IsDuplicateCheck(e))
        { return Conflict(new { code = "DUPLICATE_CHECK", error = "شماره چک یا شناسه صیادی تکراری است." }); }
        return Ok(item);
    }

    [CenterScoped, RequirePermission("checks.edit"), RequirePermission("finance.post"), RequirePermission("finance.view")]
    [HttpPost("checks/{id:guid}/handover")]
    public Task<IActionResult> Handover(Guid id, [FromQuery] string? rowVersion, CancellationToken ct) =>
        ChangeCheck(id, null, rowVersion, ct);

    [CenterScoped, RequirePermission("checks.edit")]
    [HttpPost("checks/{id:guid}/transition")]
    public Task<IActionResult> TransitionCheck(Guid id, CheckTransitionRequest input, [FromQuery] string? rowVersion, CancellationToken ct) =>
        ChangeCheck(id, input, rowVersion, ct);

    private async Task<IActionResult> ChangeCheck(Guid id, CheckTransitionRequest? input, string? rowVersion, CancellationToken ct)
    {
        if (!Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var actorId) || actorId == Guid.Empty) return Unauthorized();
        var scope = HttpContext.RequestServices.GetRequiredService<IDataScope>();
        var access = await scope.BusinessAsync(User, ct, fresh:true);
        var company = access.Access == BusinessAccess.AllCenters;
        var check = await db.Checks.SingleOrDefaultAsync(x => x.Id == id, ct);
        if (check is null) return NotFound();
        var center = await db.TreasuryAccounts.Where(a=>a.Id==check.TreasuryCashboxId).Select(a=>a.SalesCenterId).SingleOrDefaultAsync(ct);
        if (center.HasValue)
        {
            var permissions = HttpContext.RequestServices.GetRequiredService<PermissionService>();
            if (!scope.BusinessEnabled || !(await permissions.GetEffectiveAsync(User,ct,fresh:true))
                .IsSupersetOf(["checks.edit","finance.post","finance.view"]) ||
                !company && (access.Access!=BusinessAccess.Centers || !await access.Memberships(db).AnyAsync(m=>m.CenterId==center &&
                    (m.ViewTeam || db.CheckOperations.Any(o=>o.CheckId==id && o.OperationType=="Received" && o.CreatedBy==actorId)) &&
                    db.Set<SalesCenterCustomer>().Any(l=>l.CenterId==center && l.CustomerId==check.CustomerId && l.ShowIdentity),ct)))
                return Forbid();
            var events = db.CheckOperations.Where(o=>o.CheckId==id);
            var offered = await events.AnyAsync(o=>o.OperationType=="CenterHandover",ct);
            var confirmed = await events.AnyAsync(o=>o.OperationType=="CompanyAccepted",ct);
            if (input == null)
            {
                if (!(await permissions.GetEffectiveAsync(User,ct,fresh:true)).Contains(company?"center.approve":"center.transfer")) return Forbid();
                if (check.CurrentStatus != CheckStatus.InCashbox || confirmed || company != offered) return Conflict();
                if (company && await events.AnyAsync(o=>o.OperationType=="CenterHandover" && o.CreatedBy==actorId,ct)) return Forbid();
                if (AggregateConcurrency.Apply(db,check,rowVersion) is { } error) return error;
                var receipt = await events.Where(o=>o.OperationType=="Received").Select(o=>o.RelatedMoneyDocumentId).SingleOrDefaultAsync(ct);
                if (receipt==null || !await db.MoneyDocuments.AnyAsync(d=>d.Id==receipt && d.Status==DocumentStatus.Posted &&
                    d.SalesCenterId==center,ct)) return Conflict();
                db.Entry(check).Property(c=>c.CurrentStatus).IsModified=true;
                db.CheckOperations.Add(new CheckOperation { CheckId=id, RelatedMoneyDocumentId=receipt,
                    CreatedBy=actorId, OperationType=company?"CompanyAccepted":"CenterHandover", OperationDateUtc=DateTime.UtcNow,
                    FromStatus=check.CurrentStatus, ToStatus=check.CurrentStatus });
                try { await db.SaveChangesAsync(ct); }
                catch(DbUpdateConcurrencyException) { return Conflict(); }
                return Ok(new { check.Id, check.RowVersion });
            }
            if (company != confirmed || offered != confirmed ||
                input.ToStatus is not (CheckStatus.InCashbox or CheckStatus.Deposited or CheckStatus.Bounced or CheckStatus.Collected))
                return Forbid();
        }
        else if (!company || input == null) return Forbid();
        if (AggregateConcurrency.Apply(db, check, rowVersion) is { } concurrencyError) return concurrencyError;
        if (!CheckTransitions.IsAllowed(check.CurrentStatus, input.ToStatus)) return Conflict(new { error = "Invalid check status transition." });
        if (input.ToStatus == CheckStatus.Cancelled && await db.MoneyDocumentLines.AnyAsync(l => l.CheckId == id &&
            db.MoneyDocuments.Any(d => d.Id == l.MoneyDocumentId && d.Status == DocumentStatus.Posted &&
                d.DocumentType == MoneyDocumentType.Receipt), ct))
            return Conflict(new { code = "REVERSE_LINKED_RECEIPT", error = "چک را از مسیر ابطال سند دریافت مرتبط پیگیری کنید." });
        var from = check.CurrentStatus; check.CurrentStatus = input.ToStatus;
        db.CheckOperations.Add(new CheckOperation { CheckId = id, OperationDateUtc = DateTime.UtcNow, OperationType = input.ToStatus.ToString(), FromStatus = from, ToStatus = input.ToStatus, Description = input.Description, CreatedBy = actorId });
        db.AuditLogs.Add(new AuditLog { UserId = actorId, Action = "CheckStatusChanged", EntityName = nameof(Check), EntityId = id.ToString(), PreviousValueJson = $"\"{from}\"", NewValueJson = $"\"{input.ToStatus}\"" });
        await db.SaveChangesAsync(ct); return Ok(new { check.Id, check.RowVersion });
    }

    [RequirePermission("finance.create")]
    [HttpPost("settlements")]
    public async Task<ActionResult<PartnerSettlement>> CreateSettlement(PartnerSettlement item, CancellationToken ct)
    {
        item.Id = Guid.NewGuid(); item.Status = DocumentStatus.Draft; item.EquivalentIRR = BusinessCalculations.ConvertUsdToIrr(item.PaidUSD, item.ExchangeRate, 2);
        foreach (var row in item.Allocations) { row.Id = Guid.NewGuid(); row.PartnerSettlementId = item.Id; }
        db.PartnerSettlements.Add(item); await db.SaveChangesAsync(ct); return Ok(item);
    }

    [RequirePermission("finance.post")]
    [HttpPost("settlements/{id:guid}/post")]
    public async Task<IActionResult> PostSettlement(Guid id, [FromQuery] string? rowVersion, CancellationToken ct)
    {
        var item = await db.PartnerSettlements.Include(x => x.Allocations).SingleOrDefaultAsync(x => x.Id == id, ct);
        if (item is null) return NotFound();
        if (AggregateConcurrency.Apply(db, item, rowVersion) is { } concurrencyError) return concurrencyError;
        var expectedVersion = db.Entry(item).Property(x => x.RowVersion).OriginalValue.ToArray();
        var retry = false;
        return await db.Database.CreateExecutionStrategy().ExecuteAsync<IActionResult>(async () =>
        {
            if (retry) db.ChangeTracker.Clear();
            retry = true;
            await using var transaction = await db.Database.BeginTransactionAsync(ct);
            var current = await db.PartnerSettlements.Include(x => x.Allocations).SingleOrDefaultAsync(x => x.Id == id, ct);
            if (current is null) return NotFound();
            if (!current.RowVersion.SequenceEqual(expectedVersion)) throw new DbUpdateConcurrencyException("Settlement changed before posting.");
            db.Entry(current).Property(x => x.RowVersion).OriginalValue = expectedVersion;
            if (current.Status != DocumentStatus.Draft) return Conflict();
            if (Math.Abs(current.Allocations.Sum(x => x.ConvertedUSD) - current.PaidUSD) > 0.01m) return BadRequest(new { error = "Allocation total must equal paid USD." });
            current.BusinessContractVersionId = (await contracts.ResolveForDateAsync(current.SettlementDate, ct)).Id;
            db.PartnerLedgerEntries.Add(new PartnerLedgerEntry { PartnerId = current.PartnerId, EntryDate = current.SettlementDate, EntryType = "Settlement", DescriptionFa = $"تسویه {current.SettlementNumber}", DescriptionEn = $"Settlement {current.SettlementNumber}", DebitUSD = current.PaidUSD, SourceDocumentType = nameof(PartnerSettlement), SourceDocumentId = current.Id, IsPosted = true });
            current.Status = DocumentStatus.Posted;
            db.AuditLogs.Add(new AuditLog { Action = "Post", EntityName = nameof(PartnerSettlement), EntityId = id.ToString() });
            await db.SaveChangesAsync(ct); await transaction.CommitAsync(ct);
            return Ok(new { current.Id, current.RowVersion });
        });
    }
}

public sealed record CheckTransitionRequest(CheckStatus ToStatus, string? Description);

public static class CheckTransitions
{
    private static readonly Dictionary<CheckStatus, CheckStatus[]> Allowed = new()
    {
        [CheckStatus.Received] = [CheckStatus.InCashbox, CheckStatus.Returned, CheckStatus.Cancelled],
        [CheckStatus.InCashbox] = [CheckStatus.Deposited, CheckStatus.TransferredToThirdParty, CheckStatus.Returned],
        [CheckStatus.Deposited] = [CheckStatus.Collected, CheckStatus.Bounced],
        [CheckStatus.Bounced] = [CheckStatus.Deposited, CheckStatus.Replaced, CheckStatus.Returned],
        [CheckStatus.TransferredToThirdParty] = [CheckStatus.Returned, CheckStatus.Collected],
        [CheckStatus.Replaced] = [CheckStatus.Cancelled],
        [CheckStatus.Collected] = [], [CheckStatus.Returned] = [], [CheckStatus.Cancelled] = []
    };
    public static bool IsAllowed(CheckStatus from, CheckStatus to) => Allowed.TryGetValue(from, out var next) && next.Contains(to);
}
