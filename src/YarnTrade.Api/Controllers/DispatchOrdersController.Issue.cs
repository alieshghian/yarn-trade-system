using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;
using YarnTrade.Api.Services;

namespace YarnTrade.Api.Controllers;

public sealed partial class DispatchOrdersController
{
    private sealed record DispatchSaleLink(Guid OrderId, Guid SaleId);
    internal static IQueryable<Header> ReadyForInvoice(AppDbContext db, Guid owner)
    {
        var links = db.Database.SqlQueryRaw<DispatchSaleLink>("SELECT OrderId,SaleId FROM dbo.DispatchSales");
        return Orders(db).Where(order => order.CreatedBy == owner && order.Stage == "ReadyToIssue"
            && !links.Any(link => link.OrderId == order.Id));
    }

    internal sealed class ReadyDispatchIssue
    {
        public Guid Id { get; init; }
        public Guid SaleId { get; init; }
        public required string Number { get; init; }
        public required string Customer { get; init; }
        public string? ReleaseNumber { get; init; }
        public DateTime AssignedAtUtc { get; init; }
        public required byte[] OrderVersion { get; init; }
        public required byte[] SaleVersion { get; init; }
    }

    internal static IQueryable<ReadyDispatchIssue> ReadyIssues(AppDbContext db) =>
        from order in Orders(db)
        join link in db.Database.SqlQueryRaw<DispatchSaleLink>("SELECT OrderId,SaleId FROM dbo.DispatchSales")
            on order.Id equals link.OrderId
        join sale in db.Sales.AsNoTracking() on link.SaleId equals sale.Id
        join release in db.SaleWarehouseReleases.AsNoTracking() on sale.Id equals release.SaleId
        where order.Stage == "ReadyToIssue" && sale.Status == DocumentStatus.Draft && release.Stage == "Approved"
        select new ReadyDispatchIssue
        {
            Id = order.Id, SaleId = sale.Id, Number = order.Number, Customer = order.Customer,
            ReleaseNumber = order.ReleaseNumber, AssignedAtUtc = order.PreparedAtUtc ?? order.CreatedAtUtc,
            OrderVersion = order.RowVersion, SaleVersion = sale.RowVersion
        };

    public sealed record IssueDispatch(DateOnly Date, byte[] RowVersion);

    [HttpPost("{id:guid}/issue"), RequirePermission("inventory.edit"), RequirePermission("inventory.view")]
    public async Task<IActionResult> Issue(Guid id, IssueDispatch input, [FromServices] PostingService posting, CancellationToken ct)
    {
        if (!IsWarehouseOperator(User) || Actor == Guid.Empty) return Forbid();
        if (input.RowVersion is not { Length: 8 } || input.Date == default || input.Date > DateOnly.FromDateTime(DateTime.Today))
            return BadRequest(new { error = "تاریخ خروج را بررسی و حواله را دوباره باز کنید." });
        var ready = await ReadyIssues(db).SingleOrDefaultAsync(row => row.Id == id, ct);
        if (ready is null || !ready.OrderVersion.SequenceEqual(input.RowVersion))
            return Conflict(new { error = "حواله آمادهٔ خروج نیست یا نسخهٔ آن تغییر کرده است. حواله را بازخوانی کنید." });
        try
        {
            await posting.AdvanceRelease(ready.SaleId, ready.SaleVersion, "issue", input.Date, User, false, ct);
            return Ok(new { id });
        }
        catch (SalePostingRejectedException error) { return StatusCode(error.StatusCode, error.Response); }
        catch (DbUpdateConcurrencyException) { return Conflict(new { error = "حواله تغییر کرده است. آن را بازخوانی کنید." }); }
    }
}
