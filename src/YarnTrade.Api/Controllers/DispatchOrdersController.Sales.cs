using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

public sealed partial class DispatchOrdersController
{
    public sealed record CreateSaleFromDispatch(byte[] RowVersion, Guid? SellerId);

    [HttpPost("{id:guid}/sale"), RequirePermission("sales.create"), RequirePermission("sales.view")]
    public async Task<IActionResult> CreateSale(Guid id, CreateSaleFromDispatch input, CancellationToken ct)
    {
        if (input.RowVersion is not { Length: 8 }) return BadRequest(new { error = "حواله را دوباره باز کنید." });
        var visible = await VisibleOrders(ct);
        if (visible is null || Actor == Guid.Empty) return Forbid();
        if (!await visible.AnyAsync(order => order.Id == id, ct)) return NotFound();
        var actor = Actor;

        try
        {
            return await db.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
            {
                db.ChangeTracker.Clear();
                await using var tx = await db.Database.BeginTransactionAsync(ct);
                var lockName = "DispatchOrder/" + id.ToString("D");
                await db.Database.ExecuteSqlInterpolatedAsync($"""
                    DECLARE @result int;
                    EXEC @result=sys.sp_getapplock @Resource={lockName}, @LockMode='Exclusive', @LockOwner='Transaction', @LockTimeout=10000;
                    IF @result < 0 THROW 51000, 'Dispatch order is busy.', 1;
                    """, ct);
                var previous = await LinkedSaleId(id, ct);
                if (previous is Guid existing)
                {
                    var number = await db.Sales.Where(sale => sale.Id == existing).Select(sale => sale.SaleNumber).SingleAsync(ct);
                    await tx.CommitAsync(ct);
                    return (IActionResult)Ok(new { id = existing, number });
                }
                var header = await Orders(db).SingleAsync(order => order.Id == id, ct);
                if (header.Stage != "ReadyToIssue" || !header.RowVersion.SequenceEqual(input.RowVersion)
                    || header.ReleaseNumber is not string releaseNumber || header.ReleaseDate is not DateOnly date)
                    return Conflict(new { error = "حواله باید آمادهٔ خروج باشد. سند را بازخوانی کنید." });
                var assigned = await db.Users.Where(user => user.Id == actor).Select(user => user.PersonId).SingleOrDefaultAsync(ct);
                var seller = await db.Persons.Where(person => (person.Id == assigned || person.Id == input.SellerId)
                    && person.IsActive && (person.Job!.Code == "SELLER" || person.Roles.Any(role => role.Role == "Seller")))
                    .OrderByDescending(person => person.Id == assigned).Select(person => (Guid?)person.Id).FirstOrDefaultAsync(ct);
                if (seller is not Guid sellerId)
                    return BadRequest(new { error = "مسئول فروش فعال را انتخاب کنید." });
                var (items, picks) = await ReadLines(id, ct);
                var source = BuildInvoiceSource(header, releaseNumber, items, picks);
                if (source.Lines.Count == 0 || source.Lines.Any(line => line.Packages > int.MaxValue))
                    return Conflict(new { error = "ریز واقعی بسته‌ها و وزن حواله معتبر نیست." });
                var sale = new Sale
                {
                    SaleNumber = source.InvoiceNumber, SaleDate = date, CustomerId = header.CustomerId, SellerId = sellerId,
                    WarehouseId = picks[0].WarehouseId, SaleMode = SaleMode.Cash, Status = DocumentStatus.Draft
                };
                var linkedPicks = new List<object>(picks.Count);
                foreach (var line in source.Lines)
                {
                    var item = new SaleItem
                    {
                        YarnItemId = line.YarnId, YarnColorId = line.ColorId, Quantity = line.NetKg,
                        PackageCount = (int)line.Packages, PriceProvisional = true, LineNumber = sale.Items.Count + 1
                    };
                    sale.Items.Add(item);
                    linkedPicks.AddRange(line.Picks.Select(pick => new { SaleItemId = item.Id, PickLineNumber = pick.LineNumber }));
                }
                db.Sales.Add(sale);
                db.SaleWarehouseReleases.Add(new SaleWarehouseRelease { SaleId = sale.Id, Stage = "Approved" });
                await db.SaveChangesAsync(ct);
                var json = JsonSerializer.Serialize(linkedPicks);
                await db.Database.ExecuteSqlInterpolatedAsync($"""
                    INSERT dbo.DispatchSales(OrderId, SaleId) VALUES ({id}, {sale.Id});
                    INSERT dbo.DispatchSalePicks(SaleItemId, OrderId, PickLineNumber)
                    SELECT SaleItemId, {id}, PickLineNumber FROM OPENJSON({json})
                    WITH (SaleItemId uniqueidentifier, PickLineNumber int);
                    """, ct);
                await tx.CommitAsync(ct);
                return Ok(new { id = sale.Id, number = sale.SaleNumber });
            });
        }
        catch (DbUpdateException error) when (error.InnerException is SqlException { Number: 2601 or 2627 })
        {
            return Conflict(new { error = "شمارهٔ متناظر حواله پیش‌تر برای فروش دیگری ثبت شده است." });
        }
    }

    private Task<Guid?> LinkedSaleId(Guid orderId, CancellationToken ct) =>
        db.Database.SqlQuery<Guid?>($"SELECT SaleId AS Value FROM dbo.DispatchSales WHERE OrderId={orderId}").SingleOrDefaultAsync(ct);
}
