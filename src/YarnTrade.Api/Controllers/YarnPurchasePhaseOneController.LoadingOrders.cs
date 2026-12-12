using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

public sealed partial class YarnPurchasePhaseOneController
{
    public sealed class LoadingOrderRow
    {
        public Guid Id { get; init; }
        public Guid OrderId { get; init; }
        public required string OrderNumber { get; init; }
        public Guid SupplierId { get; init; }
        public required string Supplier { get; init; }
        public required string PurchaseKind { get; init; }
        public Guid YarnItemId { get; init; }
        public required string ProductCode { get; init; }
        public required string Description { get; init; }
        public decimal OrderedKg { get; init; }
        public decimal LoadedKg { get; init; }
        public decimal RemainingKg { get; init; }
    }

    private IQueryable<LoadingOrderRow> LoadingOrderRows() => db.Database.SqlQuery<LoadingOrderRow>($"""
        SELECT i.Id,o.Id OrderId,o.OrderNumber,s.Id SupplierId,s.DisplayName Supplier,
            CASE o.Kind WHEN {(int)PurchaseOrderKind.Partnership} THEN 'PARTNERSHIP' WHEN {(int)PurchaseOrderKind.Partner} THEN 'PARTNER_SALE' ELSE 'DIRECT' END PurchaseKind,
            i.YarnItemId,y.Code ProductCode,i.DescriptionSnapshot Description,i.Quantity OrderedKg,
            CAST(COALESCE(t.LoadedKg,0) AS decimal(18,6)) LoadedKg,
            CAST(i.Quantity-COALESCE(t.LoadedKg,0) AS decimal(18,6)) RemainingKg
        FROM dbo.PurchaseOrderItems i JOIN dbo.PurchaseOrders o ON o.Id=i.PurchaseOrderId
        JOIN dbo.Persons s ON s.Id=o.PreferredSupplierId JOIN dbo.YarnItems y ON y.Id=i.YarnItemId
        OUTER APPLY (SELECT SUM(l.NetKg) LoadedKg FROM dbo.YarnLoadingContributions l WHERE l.PurchaseOrderItemId=i.Id) t
        WHERE o.Status IN ({(int)PurchaseOrderStatus.SubmittedToCommerce},{(int)PurchaseOrderStatus.InCommerce}) AND o.Kind IN ({(int)PurchaseOrderKind.Partnership},{(int)PurchaseOrderKind.Partner},{(int)PurchaseOrderKind.Free}) AND i.Unit='KG'
        """);

    [HttpPost("journeys/order-lines/query"), RequirePermission("commerce.view"), RequirePermission("purchases.view"), RequirePermission("purchaseOrders.view")]
    public async Task<IActionResult> LoadingOrders(WarehouseGridRequest request, CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        var result = await ServerReportQuery.Run(LoadingOrderRows().Where(row => row.RemainingKg > 0), request, ct,
            ["OrderNumber", "Supplier", "PurchaseKind", "ProductCode", "Description", "RemainingKg"], defaultSortColumn: "OrderNumber");
        return result.Result ?? Ok(result.Value);
    }

    private async Task<IActionResult?> ValidateLoadingOrders(IEnumerable<LoadingCargo> cargo, CancellationToken ct)
    {
        var groups = cargo.Where(line => line.PurchaseOrderItemId.HasValue)
            .GroupBy(line => line.PurchaseOrderItemId!.Value).OrderBy(group => group.Key).ToArray();
        if (groups.Length == 0) return null;
        if (!(await HttpContext.RequestServices.GetRequiredService<PermissionService>().GetEffectiveAsync(User,ct)).Contains("purchaseOrders.view")) return Forbid();
        foreach (var group in groups)
        {
            var id = group.Key;
            // One allocation writer at a time per order line, including the first contribution.
            var locked = await db.Database.SqlQuery<Guid>($"""
                SELECT Id AS Value FROM dbo.PurchaseOrderItems WITH (UPDLOCK,HOLDLOCK) WHERE Id={id}
                """).SingleOrDefaultAsync(ct);
            if (locked == Guid.Empty) return Conflict(new {error="ردیف سفارش پیدا نشد."});
            var available = await LoadingOrderRows().SingleOrDefaultAsync(row => row.Id == id, ct);
            if (available == null || group.Any(line => line.SupplierId != available.SupplierId ||
                line.PurchaseKind != available.PurchaseKind || line.YarnItemId != available.YarnItemId))
                return Conflict(new {error="کالا، فروشنده یا نوع خرید با ردیف سفارش هم‌خوان نیست."});
            if (group.Sum(line => line.NetKg) > available.RemainingKg)
                return Conflict(new { code="ORDER_LOADING_EXCEEDS_BALANCE", available.RemainingKg,
                    error="وزن بارگیری از ماندهٔ سفارش بیشتر است." });
        }
        return null;
    }
}


