using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;
using YarnTrade.Api.Services;

namespace YarnTrade.Api.Controllers;

[ApiController, Authorize, Route("api/finance/center-deposits")]
public sealed class CenterDepositsController(AppDbContext db, IDataScope scope) : ControllerBase
{
    public sealed record Destination(string Recipient, string NationalCode, string Bank, string Account, decimal Amount);
    public sealed record Instruction(Guid Id, Guid CenterId, Destination[] Lines);
    public sealed record ReportPayment(DateOnly PaidOn, string Tracking);
    private sealed record Order(Guid Id, Guid CenterId, Guid? SettlementPersonId, DateTime OrderedAt);
    private sealed record Deposit(Guid Id, Guid OrderId, int LineNumber, string Recipient, string NationalCode,
        string Bank, string Account, decimal Amount, DateOnly? PaidOn, string? Tracking, DateTime? ConfirmedAt);

    private IQueryable<Order> Orders(BusinessScope access)
    {
        var orders = db.Database.SqlQueryRaw<Order>("SELECT Id,CenterId,SettlementPersonId,OrderedAt FROM dbo.CenterDepositOrders");
        if (access.Access == BusinessAccess.AllCenters) return orders;
        var memberships = access.Memberships(db);
        return orders.Where(o => memberships.Any(m => m.CenterId == o.CenterId));
    }

    private IQueryable<Deposit> Lines => db.Database.SqlQueryRaw<Deposit>("""
        SELECT Id,OrderId,LineNumber,Recipient,NationalCode,Bank,Account,Amount,PaidOn,Tracking,ConfirmedAt
        FROM dbo.CenterDeposits
        """);

    [CenterScoped, HttpGet("centers"), RequirePermission("finance.view")]
    public async Task<IActionResult> Centers(CancellationToken ct)
    {
        if (!scope.BusinessEnabled) return Forbid();
        var access = await scope.BusinessAsync(User, ct);
        var memberships = access.Memberships(db);
        var centers = await db.Set<SalesCenter>().Where(c => c.IsActive &&
            (access.Access == BusinessAccess.AllCenters || memberships.Any(m => m.CenterId == c.Id)))
            .Select(c => new { c.Id, c.Name, c.Code }).ToArrayAsync(ct);
        return Ok(new { company = access.Access == BusinessAccess.AllCenters, centers });
    }

    [HttpPost, RequirePermission("finance.view"), RequirePermission("finance.create")]
    public async Task<IActionResult> Issue(Instruction order, CancellationToken ct)
    {
        if (!scope.BusinessEnabled) return Forbid();
        var actor = await scope.BusinessAsync(User, ct, fresh: true);
        if (actor.Access != BusinessAccess.AllCenters) return Forbid();
        if (order.Id == Guid.Empty || order.Lines is not { Length: > 0 and <= 2000 } ||
            order.Lines.Any(l => l == null || new[] { l.Recipient,l.Bank,l.Account }.Any(v => string.IsNullOrWhiteSpace(v) || v.Length > 250) ||
                !l.Bank.Any(char.IsLetter) || AppDbContext.CheckKey(l.NationalCode) is not { Length: 10 } key ||
                !key.All(char.IsAsciiDigit) || l.Amount <= 0 || decimal.Truncate(l.Amount) != l.Amount || l.Amount > 999999999999999m))
            return BadRequest();
        var data = JsonSerializer.Serialize(order.Lines.Select(l => l with { NationalCode = AppDbContext.CheckKey(l.NationalCode)! }));
        try
        {
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                SET XACT_ABORT ON;
                BEGIN TRANSACTION;
                INSERT dbo.CenterDepositOrders(Id,CenterId,OrderedBy,SettlementPersonId)
                SELECT {order.Id},c.Id,{actor.UserId},p.Id FROM dbo.SalesCenters c WITH (HOLDLOCK)
                LEFT JOIN dbo.Persons p WITH (HOLDLOCK) ON p.Id=c.SettlementPersonId AND p.IsActive=1
                WHERE c.Id={order.CenterId} AND c.IsActive=1 AND (c.Kind='Internal' OR p.Id IS NOT NULL);
                IF @@ROWCOUNT<>1 THROW 51001,'Unavailable center',1;
                INSERT dbo.CenterDeposits(OrderId,LineNumber,Recipient,NationalCode,Bank,Account,Amount)
                SELECT {order.Id},CONVERT(int,j.[key])+1,l.Recipient,l.NationalCode,l.Bank,l.Account,l.Amount
                FROM OPENJSON({data}) j CROSS APPLY OPENJSON(j.value) WITH
                    (Recipient nvarchar(250),NationalCode char(10),Bank nvarchar(250),Account nvarchar(250),Amount decimal(18,0)) l;
                COMMIT;
                """, ct);
            return Ok(new { order.Id });
        }
        catch (Microsoft.Data.SqlClient.SqlException e) when (e.Number is 2627 or 2601 or 51001) { return Conflict(); }
    }

    [CenterScoped, HttpPost("{id:guid}/report"), RequirePermission("finance.view"), RequirePermission("finance.create")]
    public async Task<IActionResult> Report(Guid id, ReportPayment input, CancellationToken ct)
    {
        if (!scope.BusinessEnabled) return Forbid();
        var actor = await scope.BusinessAsync(User, ct, fresh: true);
        if (actor.Access != BusinessAccess.Centers ||
            !(await HttpContext.RequestServices.GetRequiredService<PermissionService>().GetEffectiveAsync(User,ct,fresh:true))
                .IsSupersetOf(["center.transfer","center.withdraw"])) return Forbid();
        if (input.PaidOn == default || input.PaidOn > DateOnly.FromDateTime(DateTime.Today) ||
            string.IsNullOrWhiteSpace(input.Tracking) || input.Tracking.Length > 120) return BadRequest();
        var changed = await db.Database.ExecuteSqlInterpolatedAsync($"""
            UPDATE l SET PaidOn={input.PaidOn},Tracking={input.Tracking.Trim()},ReportedBy={actor.UserId}
            FROM dbo.CenterDeposits l JOIN dbo.CenterDepositOrders o ON o.Id=l.OrderId
            JOIN dbo.SalesCenters c ON c.Id=o.CenterId AND c.IsActive=1
            JOIN dbo.SalesCenterMembers m ON m.CenterId=c.Id AND m.UserId={actor.UserId}
            WHERE l.Id={id} AND l.PaidOn IS NULL
            """, ct);
        return changed == 1 ? NoContent() : NotFound();
    }

    [HttpPost("{id:guid}/confirm"), RequirePermission("center.approve"), RequirePermission("finance.view"), RequirePermission("finance.post")]
    public async Task<IActionResult> Confirm(Guid id, CancellationToken ct)
    {
        if (!scope.BusinessEnabled) return Forbid();
        var actor = await scope.BusinessAsync(User, ct, fresh: true);
        if (actor.Access != BusinessAccess.AllCenters) return Forbid();
        var changed = await db.Database.ExecuteSqlInterpolatedAsync($"""
            UPDATE dbo.CenterDeposits SET ConfirmedAt=SYSUTCDATETIME(),ConfirmedBy={actor.UserId}
            WHERE Id={id} AND PaidOn IS NOT NULL AND ConfirmedAt IS NULL
            """, ct);
        return changed == 1 ? NoContent() : Conflict();
    }

    [HttpGet("customers/{centerId:guid}/{code:guid}"), RequirePermission("finance.view"), RequirePermission("sales.view")]
    public async Task<IActionResult> Customer(Guid centerId, Guid code, CancellationToken ct)
    {
        if (!scope.BusinessEnabled || (await scope.BusinessAsync(User,ct,true)).Access!=BusinessAccess.AllCenters) return Forbid();
        var link=await db.Set<SalesCenterCustomer>().SingleOrDefaultAsync(l=>l.CenterId==centerId && l.AnonymousCode==code,ct);
        if(link==null) return NotFound();
        Response.Headers.CacheControl="private, no-store";
        var ledger=new PersonAccountService(db);
        var sales=db.Sales.Where(s=>s.SalesCenterId==centerId && s.CustomerId==link.CustomerId && s.Status==DocumentStatus.Posted);
        var receipts=db.MoneyDocuments.Where(d=>d.SalesCenterId==centerId && d.PersonId==link.CustomerId &&
            d.DocumentType==MoneyDocumentType.Receipt && d.Status==DocumentStatus.Posted);
        var checks=from d in receipts from l in d.Lines join ch in db.Checks on l.CheckId equals ch.Id select ch;
        var unpaid=ledger.UnpaidChecks();
        return Ok(new { code, balanceIRR=await ledger.GetBalanceAsync(link.CustomerId,ct:ct,centerId:centerId),
            salesIRR=await sales.SumAsync(s=>s.SaleMode==SaleMode.Credit?s.TotalCreditSaleIRR:s.TotalCashEquivalentIRR,ct),
            receivedIRR=await receipts.SumAsync(d=>d.TotalIRR,ct),
            bouncedIRR=await checks.Where(ch=>unpaid.Contains(ch.Id)).SumAsync(ch=>ch.AmountIRR,ct),
            nextChequeDue=await checks.Where(c=>c.CurrentStatus==CheckStatus.Received || c.CurrentStatus==CheckStatus.InCashbox ||
                c.CurrentStatus==CheckStatus.Deposited).MinAsync(c=>(DateOnly?)c.DueDate,ct),
            firstContractDue=await sales.MinAsync(s=>s.ContractDueDate,ct) });
    }

    [CenterScoped, HttpGet("balances/{centerId:guid}"), HttpGet("party/{partyId:guid}"), RequirePermission("finance.view")]
    public async Task<IActionResult> Balances(Guid? centerId, Guid? partyId, CancellationToken ct)
    {
        if (!scope.BusinessEnabled) return Forbid();
        var access = await scope.BusinessAsync(User, ct, fresh:true);
        if (centerId.HasValue == partyId.HasValue || access.Access != BusinessAccess.AllCenters && (partyId.HasValue || access.Access != BusinessAccess.Centers ||
            !await access.Memberships(db).AnyAsync(m => m.CenterId == centerId, ct))) return Forbid();
        Response.Headers.CacheControl = "private, no-store";
        var unpaid = new PersonAccountService(db).UnpaidChecks();
        var handed = db.CheckOperations.Where(x=>x.OperationType=="CompanyAccepted").Select(x=>x.CheckId);
        var receipts = from d in db.MoneyDocuments
            from l in d.Lines
            where d.SalesCenterId != null && (centerId.HasValue ? d.SalesCenterId == centerId : d.SettlementPersonId==partyId)
                && d.Status == DocumentStatus.Posted && d.DocumentType == MoneyDocumentType.Receipt
            let bounced = l.CheckId.HasValue && unpaid.Contains(l.CheckId.Value)
            select new { Party=d.SettlementPersonId, Received=bounced && d.SettlementPersonId==null ? 0m : l.AmountIRR,
                Paid=l.CheckId.HasValue && handed.Contains(l.CheckId.Value) && !bounced ? l.AmountIRR : 0m };
        var payments = from o in Orders(access) join l in Lines on o.Id equals l.OrderId
            where (centerId.HasValue ? o.CenterId == centerId : o.SettlementPersonId==partyId) && l.ConfirmedAt != null
            select new { Party=o.SettlementPersonId, Received=0m, Paid=l.Amount };
        var rows = await receipts.Concat(payments).GroupBy(x=>x.Party)
            .Select(g=>new { SettlementPersonId=g.Key, Received=g.Sum(x=>x.Received), Paid=g.Sum(x=>x.Paid),
                DueIRR=g.Sum(x=>x.Received)-g.Sum(x=>x.Paid) }).ToListAsync(ct);
        return Ok(rows);
    }

    [CenterScoped, HttpPost("query"), RequirePermission("finance.view")]
    public async Task<IActionResult> Query(WarehouseGridRequest request, [FromQuery] Guid? orderId, CancellationToken ct)
    {
        if (!scope.BusinessEnabled) return Forbid();
        var access = await scope.BusinessAsync(User, ct);
        var orders = Orders(access);
        if (orderId.HasValue)
        {
            var details = Lines.Where(l => l.OrderId == orderId && orders.Any(o => o.Id == l.OrderId));
            var page = await ServerReportQuery.Run(details, request, ct,
                ["Recipient","NationalCode","Bank","Account","Amount","PaidOn","Tracking","ConfirmedAt","LineNumber"],
                defaultSortColumn:"LineNumber", financialRowId:l=>l.Id);
            return page.Result ?? Ok(page.Value);
        }
        if (!string.IsNullOrWhiteSpace(request.Search))
        {
            var term = request.Search.Trim();
            var digits = AppDbContext.CheckKey(term);
            DateOnly? day = DateOnly.TryParseExact(digits, "yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.None, out var date) ? date : null;
            var matches = Lines.Where(l => day.HasValue && (l.PaidOn == day ||
                l.ConfirmedAt.HasValue && DateOnly.FromDateTime(l.ConfirmedAt.Value) == day) || l.Recipient.Contains(term) || l.NationalCode.Contains(digits!) ||
                l.Tracking != null && l.Tracking.Contains(term) || l.Amount.ToString() == digits ||
                l.Account.Contains(term) || l.Bank.Contains(term) || l.OrderId.ToString() == term);
            orders = orders.Where(o => (day.HasValue && DateOnly.FromDateTime(o.OrderedAt) == day || matches.Any(l => l.OrderId == o.Id) ||
                db.Set<SalesCenter>().Any(c => c.Id == o.CenterId && c.Name.Contains(term))) != request.ReverseSearch);
        }
        // One confirmed line is the center payment and the company receipt. No duplicate customer posting.
        var totals = from l in Lines where orders.Any(o => o.Id == l.OrderId) group l by l.OrderId into g
            select new { Id=g.Key, Count=g.Count(), Total=g.Sum(l=>l.Amount),
                Paid=g.Sum(l=>l.PaidOn.HasValue ? l.Amount : 0m), Confirmed=g.Sum(l=>l.ConfirmedAt.HasValue ? l.Amount : 0m) };
        var rows = from o in orders join c in db.Set<SalesCenter>() on o.CenterId equals c.Id
            join t in totals on o.Id equals t.Id
            select new { o.Id, Center=c.Name, o.OrderedAt, t.Count,t.Total,t.Paid,t.Confirmed,Remaining=t.Total-t.Confirmed };
        var result = await ServerReportQuery.Run(rows, request with { Search="" }, ct,
            ["Center","OrderedAt","Count","Total","Paid","Confirmed","Remaining"], recencyColumn:"OrderedAt", financialRowId:o=>o.Id);
        return result.Result ?? Ok(result.Value);
    }
}
