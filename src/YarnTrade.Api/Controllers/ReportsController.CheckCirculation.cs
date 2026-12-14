using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

public sealed partial class ReportsController
{
    public sealed class CheckReportRow
    {
        public Guid Id { get; init; }
        public string Number { get; init; } = "";
        public string? Sayad { get; init; }
        public string Owner { get; init; } = "";
        public string Bank { get; init; } = "";
        public decimal Amount { get; init; }
        public DateOnly Received { get; init; }
        public DateOnly Due { get; init; }
        public string State { get; init; } = "";
    }

    public sealed class CheckEventRow
    {
        public Guid Id { get; init; }
        public DateTime Date { get; init; }
        public string Operation { get; init; } = "";
        public string Person { get; init; } = "";
        public string Document { get; init; } = "";
        public string? Note { get; init; }
    }

    [HttpPost("checks/circulation/query"), RequirePermission("checks.view")]
    public async Task<IActionResult> CheckCirculation(WarehouseGridRequest request, CancellationToken ct, [FromQuery] string? state)
    {
        if (IsScopedPartner) return Forbid();
        var source = db.Checks.AsNoTracking().Where(c=>!db.MaskIndependentCustomers || db.Persons.Any(p=>p.Id==c.CustomerId));
        var status = state switch
        {
            "cashbox" => CheckStatus.InCashbox,
            "bank" => CheckStatus.Deposited,
            "collected" => CheckStatus.Collected,
            "spent" => CheckStatus.TransferredToThirdParty,
            null or "" => (CheckStatus?)null,
            _ => (CheckStatus?)(-1)
        };
        if (status == (CheckStatus)(-1)) return BadRequest();
        if (status.HasValue) source = source.Where(check => check.CurrentStatus == status.Value);
        var rows = source.Select(check => new CheckReportRow
        {
            Id = check.Id, Number = check.CheckNumber, Sayad = check.SayadNumber,
            Owner = check.OwnerName, Bank = check.BankName, Amount = check.AmountIRR, Received = check.ReceivedDate,
            Due = check.DueDate,
            State = check.CurrentStatus == CheckStatus.InCashbox ? "در صندوق"
                : check.CurrentStatus == CheckStatus.Deposited ? "نزد بانک"
                : check.CurrentStatus == CheckStatus.Collected ? "وصول‌شده"
                : check.CurrentStatus == CheckStatus.TransferredToThirdParty ? "خرج‌شده"
                : check.CurrentStatus == CheckStatus.Bounced ? "برگشتی"
                : check.CurrentStatus == CheckStatus.Returned ? "عودت‌شده"
                : check.CurrentStatus == CheckStatus.Cancelled ? "باطل"
                : check.CurrentStatus == CheckStatus.Replaced ? "جایگزین‌شده" : "دریافت‌شده"
        });
        var result = await ServerReportQuery.Run(rows, request, ct,
            ["Number", "Sayad", "Owner", "Bank", "Amount", "Received", "Due", "State"], defaultSortColumn: "Due", financialRowId: row => row.Id,
            summarize: async (filtered, token) =>
            {
                var totals = await filtered.GroupBy(_ => 1).Select(group => new
                {
                    Amount = group.Sum(row => row.Amount), Count = group.Count()
                }).SingleOrDefaultAsync(token);
                return new Dictionary<string, decimal> { ["amount"] = totals?.Amount ?? 0, ["count"] = totals?.Count ?? 0 };
            });
        return result.Result ?? Ok(result.Value);
    }

    [HttpPost("checks/{id:guid}/circulation/query"), RequirePermission("checks.view")]
    public async Task<IActionResult> CheckEvents(Guid id, WarehouseGridRequest request, CancellationToken ct)
    {
        if (IsScopedPartner) return Forbid();
        var rows = from operation in db.CheckOperations.AsNoTracking()
                   where operation.CheckId == id && (!db.MaskIndependentCustomers || db.Checks.Any(c=>c.Id==id && db.Persons.Any(p=>p.Id==c.CustomerId)))
                   join person in db.Persons on operation.RelatedPersonId equals (Guid?)person.Id into people
                   from person in people.DefaultIfEmpty()
                   join doc in db.MoneyDocuments on operation.RelatedMoneyDocumentId equals (Guid?)doc.Id into documents
                   from doc in documents.DefaultIfEmpty()
                   select new CheckEventRow
                   {
                       Id = operation.Id, Date = operation.OperationDateUtc, Operation = operation.OperationType,
                       Person = person == null ? "" : person.DisplayName, Document = doc == null ? "" : doc.DocumentNumber,
                       Note = operation.Description
                   };
        var result = await ServerReportQuery.Run(rows, request, ct, ["Date", "Operation", "Person", "Document", "Note"], defaultSortColumn: "Date", financialRowId: row => row.Id);
        return result.Result ?? Ok(result.Value);
    }
}
