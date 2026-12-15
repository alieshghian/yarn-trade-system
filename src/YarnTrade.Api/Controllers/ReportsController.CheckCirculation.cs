using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Data;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

public sealed partial class ReportsController
{
    public sealed class CheckReportRow
    {
        public Guid Id { get; init; }
        public byte[] RowVersion {get;init;}=[];
        public string Custody {get;init;}="";
        public CheckStatus Status {get;init;}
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

    private async Task<IQueryable<Check>?> VisibleChecks(CancellationToken ct)
    {
        var access=await CurrentUserDataScope.Resolve(dataScope, User, ct);
        if(access.Access==BusinessAccess.AllCenters) return db.Checks.AsNoTracking();
        if(access.Access!=BusinessAccess.Centers) return null;
        var members=access.Memberships(db);
        if (!await members.AnyAsync(ct)) return null;
        return db.Checks.AsNoTracking().Where(c=>db.TreasuryAccounts.Any(a=>a.Id==c.TreasuryCashboxId &&
            members.Any(m=>m.CenterId==a.SalesCenterId && (m.ViewTeam ||
                db.CheckOperations.Any(o=>o.CheckId==c.Id && o.OperationType=="Received" && o.CreatedBy==access.UserId))) &&
            db.Set<SalesCenterCustomer>().Any(b=>b.CenterId==a.SalesCenterId && b.CustomerId==c.CustomerId && b.ShowIdentity)));
    }

    [CenterScoped, HttpPost("checks/circulation/query"), RequirePermission("checks.view")]
    public async Task<IActionResult> CheckCirculation(WarehouseGridRequest request, CancellationToken ct, [FromQuery] string? state)
    {
        if (IsScopedPartner) return Forbid();
        var source = await VisibleChecks(ct);
        if (source == null) return Forbid();
        var company=db.MaskIndependentCustomers;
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
            Id = check.Id, RowVersion=check.RowVersion, Status=check.CurrentStatus,
            Custody=!db.TreasuryAccounts.Any(a=>a.Id==check.TreasuryCashboxId && a.SalesCenterId!=null) ? ""
                : db.CheckOperations.Any(o=>o.CheckId==check.Id && o.OperationType=="CompanyAccepted") ? (company?"Company":"Locked")
                : db.CheckOperations.Any(o=>o.CheckId==check.Id && o.OperationType=="CenterHandover") ? (company?"Accept":"Locked")
                : company?"Locked":"Center",
            Number = company && !db.Persons.Any(p=>p.Id==check.CustomerId) ? check.Id.ToString() : check.CheckNumber,
            Sayad = company && !db.Persons.Any(p=>p.Id==check.CustomerId) ? null : check.SayadNumber,
            Owner = company && !db.Persons.Any(p=>p.Id==check.CustomerId) ?
                db.Set<SalesCenterCustomer>().Where(b=>b.CustomerId==check.CustomerId &&
                    db.TreasuryAccounts.Any(a=>a.Id==check.TreasuryCashboxId && a.SalesCenterId==b.CenterId))
                    .Select(b=>b.AnonymousCode.ToString()).FirstOrDefault()??"" : check.OwnerName, Bank = check.BankName, Amount = check.AmountIRR, Received = check.ReceivedDate,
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
            ["Number", "Sayad", "Owner", "Bank", "Amount", "Received", "Due", "State"], defaultSortColumn: "Due", financialPolicy: await db.OutputPrivacy("finance:rows",ct), financialRowId: row => row.Id,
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

    [CenterScoped, HttpPost("checks/{id:guid}/circulation/query"), RequirePermission("checks.view")]
    public async Task<IActionResult> CheckEvents(Guid id, WarehouseGridRequest request, CancellationToken ct)
    {
        if (IsScopedPartner) return Forbid();
        var source=await VisibleChecks(ct);
        if(source==null || !await source.AnyAsync(c=>c.Id==id,ct)) return Forbid();
        var hidden=db.MaskIndependentCustomers && !await source.AnyAsync(c=>c.Id==id && db.Persons.Any(p=>p.Id==c.CustomerId),ct);
        var rows = from operation in db.CheckOperations.AsNoTracking()
                   where operation.CheckId == id
                   join person in db.Persons on operation.RelatedPersonId equals (Guid?)person.Id into people
                   from person in people.DefaultIfEmpty()
                   join doc in db.MoneyDocuments on operation.RelatedMoneyDocumentId equals (Guid?)doc.Id into documents
                   from doc in documents.DefaultIfEmpty()
                   select new CheckEventRow
                   {
                       Id = operation.Id, Date = operation.OperationDateUtc, Operation = operation.OperationType,
                       Person = hidden || person == null ? "" : person.DisplayName, Document = doc == null ? "" : doc.DocumentNumber,
                       Note = hidden ? null : operation.Description
                   };
        var result = await ServerReportQuery.Run(rows, request, ct, ["Date", "Operation", "Person", "Document", "Note"], defaultSortColumn: "Date", financialPolicy: await db.OutputPrivacy("finance:rows",ct), financialRowId: row => row.Id);
        return result.Result ?? Ok(result.Value);
    }
}
