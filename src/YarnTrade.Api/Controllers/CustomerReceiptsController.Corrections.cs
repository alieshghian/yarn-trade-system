using System.Data;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;
using YarnTrade.Api.Services;

namespace YarnTrade.Api.Controllers;

public sealed record ReceiptCorrectionLine(Guid Id, decimal AmountIRR);
public sealed record ReceiptCorrection(string RowVersion, string Reason, DateOnly DocumentDate, List<ReceiptCorrectionLine> Lines);
public sealed record ReceiptReversal(string RowVersion, string Reason);

public sealed partial class CustomerReceiptsController
{
    [HttpPut("{id:guid}/correction"), RequirePermission("finance.view"), RequirePermission("finance.edit"), RequirePermission("finance.post")]
    public Task<IActionResult> Correct(Guid id, ReceiptCorrection input, CancellationToken ct) =>
        ChangePostedReceipt(id, input.RowVersion, input.Reason, input, ct);

    [CenterScoped, HttpPost("{id:guid}/reversal"), RequirePermission("finance.view"), RequirePermission("finance.edit"), RequirePermission("finance.post")]
    public Task<IActionResult> Reverse(Guid id, ReceiptReversal input, CancellationToken ct) =>
        ChangePostedReceipt(id, input.RowVersion, input.Reason, null, ct);

    private async Task<IActionResult> ChangePostedReceipt(Guid id, string version, string reason, ReceiptCorrection? correction, CancellationToken ct)
    {
        if (!Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var actor) || actor == Guid.Empty)
            return Unauthorized();
        if (string.IsNullOrWhiteSpace(reason) || reason.Length > 500)
            return BadRequest(new { error = "دلیل اصلاح یا ابطال سند را وارد کنید." });
        if (AggregateConcurrency.Parse(version, out var expected) is { } invalid) return invalid;
        const decimal limit = 1_000_000_000_000_000_000m;
        Dictionary<Guid, decimal>? amounts = null;
        if (correction is not null)
        {
            if (correction.DocumentDate == default || correction.DocumentDate > DateOnly.FromDateTime(DateTime.Today) ||
                correction.Lines is not { Count: > 0 and <= 2000 } ||
                correction.Lines.Any(line => line is null || line.AmountIRR <= 0 || line.AmountIRR >= limit ||
                    decimal.Truncate(line.AmountIRR) != line.AmountIRR) ||
                correction.Lines.Select(line => line.Id).Distinct().Count() != correction.Lines.Count ||
                correction.Lines.Sum(line => line.AmountIRR) >= limit)
                return BadRequest(new { error = "تاریخ، مبلغ و ردیف‌های سند را بررسی کنید." });
            amounts = correction.Lines.ToDictionary(line => line.Id, line => line.AmountIRR);
        }
        var canEditChecks = (await permissions.GetEffectiveAsync(User, ct)).Contains("checks.edit");
        return await db.Database.CreateExecutionStrategy().ExecuteAsync<IActionResult>(async () =>
        {
            db.ChangeTracker.Clear();
            await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
            var doc = await db.MoneyDocuments.Include(item => item.Lines).SingleOrDefaultAsync(item =>
                item.Id == id && item.ReceiptRequestId != null && item.DocumentType == MoneyDocumentType.Receipt, ct);
            if (doc is null) return NotFound();
            if (!await AuthorizedReceipt(doc.SalesCenterId, ct, "finance.edit", "finance.post", "finance.view")) return Forbid();
            if (doc.SalesCenterId.HasValue && (doc.CreatedBy != actor ||
                !await db.Set<SalesCenterCustomer>().AnyAsync(link => link.CenterId == doc.SalesCenterId &&
                    link.CustomerId == doc.PersonId && link.ShowIdentity, ct))) return Forbid();
            if (!doc.RowVersion.AsSpan().SequenceEqual(expected)) return AggregateConcurrency.Conflict(doc.RowVersion);
            if (doc.Status != DocumentStatus.Posted) return Conflict(new { error = "این سند در وضعیت ثبت قطعی نیست." });
            if (amounts is not null && (doc.Lines.Count != amounts.Count || doc.Lines.Any(line => !amounts.ContainsKey(line.Id))))
                return BadRequest(new { error = "ردیف‌های سند تغییر کرده‌اند. سند را دوباره باز کنید." });

            await new PersonAccountService(db).LockAccountAsync(doc.PersonId, ct);
            var checkIds = doc.Lines.Where(line => line.CheckId.HasValue).Select(line => line.CheckId!.Value).ToArray();
            var checks = checkIds.Length == 0 ? [] : await db.Checks.Where(check => checkIds.Contains(check.Id)).ToListAsync(ct);
            if (doc.SalesCenterId.HasValue && await db.CheckOperations.AnyAsync(o => checkIds.Contains(o.CheckId) &&
                o.OperationType == "CenterHandover", ct)) return Conflict();
            var changedCheckIds = doc.Lines.Where(line => line.CheckId.HasValue &&
                    (correction is null || doc.DocumentDate != correction.DocumentDate || line.AmountIRR != amounts![line.Id]))
                .Select(line => line.CheckId!.Value).ToHashSet();
            if (changedCheckIds.Count != 0)
            {
                if (!canEditChecks) return Forbid();
                if (checks.Count != checkIds.Length || checks.Any(check => changedCheckIds.Contains(check.Id) &&
                    check.CurrentStatus != CheckStatus.Received))
                    return Conflict(new { code = "RECEIPT_CHECK_ALREADY_PROCESSED", error = "چک مرتبط از مرحلهٔ دریافت عبور کرده است. ابتدا گردش چک را بررسی کنید." });
            }

            if(!await TreasuryAccountsController.CanDebit(db,doc.Lines,ct,amounts))
                return Conflict(TreasuryAccountsController.Insufficient);
            var before = Snapshot(doc, checks);
            if (correction is null) doc.Status = DocumentStatus.Reversed;
            else
            {
                var contract = await new BusinessContractService(db).FindForDateAsync(correction.DocumentDate, ct);
                if (contract is null) return Conflict(new { error = "برای تاریخ دریافت قرارداد کسب‌وکار تعریف نشده است." });
                doc.DocumentDate = correction.DocumentDate;
                if (doc.ReceiptSaleId is null) doc.ReceiptBaseDate = correction.DocumentDate;
                doc.BusinessContractVersionId = contract.Id;
                foreach (var line in doc.Lines) line.AmountIRR = amounts![line.Id];
                doc.TotalIRR = doc.Lines.Sum(line => line.AmountIRR);
            }

            var linesByCheck = doc.Lines.Where(line => line.CheckId.HasValue).ToDictionary(line => line.CheckId!.Value);
            foreach (var check in checks.Where(check => changedCheckIds.Contains(check.Id)))
            {
                var from = check.CurrentStatus;
                if (correction is null) check.CurrentStatus = CheckStatus.Cancelled;
                else
                {
                    check.ReceivedDate = doc.DocumentDate;
                    check.AmountIRR = linesByCheck[check.Id].AmountIRR;
                }
                db.CheckOperations.Add(new CheckOperation { CheckId = check.Id, CreatedBy = actor,
                    OperationType = correction is null ? "ReceiptReversed" : "ReceiptCorrected",
                    OperationDateUtc = DateTime.UtcNow, FromStatus = from, ToStatus = check.CurrentStatus,
                    RelatedPersonId = doc.PersonId, RelatedMoneyDocumentId = doc.Id, Description = reason.Trim() });
            }
            if (!await AuthorizedReceipt(doc.SalesCenterId, ct, changedCheckIds.Any()
                ? ["finance.view", "finance.edit", "finance.post", "checks.edit"]
                : ["finance.view", "finance.edit", "finance.post"])) return Forbid();
            AggregateConcurrency.Expect(db, doc, expected);
            db.AuditLogs.Add(new AuditLog { Action = correction is null ? "Reverse" : "Correct",
                EntityName = nameof(MoneyDocument), EntityId = id.ToString(), UserId = actor,
                PreviousValueJson = JsonSerializer.Serialize(before),
                NewValueJson = JsonSerializer.Serialize(new { Reason = reason.Trim(), Receipt = Snapshot(doc, checks) }) });
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
            return await Get(id, ct);
        });
    }

    private static object Snapshot(MoneyDocument doc, IEnumerable<Check> checks) => new
    {
        doc.DocumentNumber, doc.DocumentDate, doc.ReceiptBaseDate, doc.TotalIRR, Status = doc.Status.ToString(),
        Lines = doc.Lines.OrderBy(line => line.LineNumber).Select(line => new { line.Id, line.AmountIRR, line.CheckId }).ToArray(),
        Checks = checks.Select(check => new { check.Id, check.ReceivedDate, check.AmountIRR, Status = check.CurrentStatus.ToString() }).ToArray()
    };
}
