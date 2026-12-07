using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

public sealed partial class ReportsController
{
    public sealed class StockPipelineRow
    {
        public Guid Id { get; set; }
        public string Reference { get; set; } = "";
        public string Container { get; set; } = "";
        public string Code { get; set; } = "";
        public string Stage { get; set; } = "";
        public DateOnly? Date { get; set; }
        public decimal Quantity { get; set; }
        public string Unit { get; set; } = "";
        public Guid YarnItemId { get; set; }
        public Guid? ColorId { get; set; }
        public string StageKey { get; set; } = "";
    }

    [HttpPost("stock/pipeline/query"), RequirePermission("inventory.view")]
    public async Task<IActionResult> StockPipeline(WarehouseGridRequest request, CancellationToken ct,
        [FromQuery] string? code, [FromQuery] DateOnly? from, [FromQuery] DateOnly? to)
    {
        if (yarnPurchase?.Restored != true) return NotFound();
        if (IsScopedPartner) return Forbid();
        if (code?.Length > 120 || from > to) return BadRequest();
        var source = StockPipelineSource();
        if (!string.IsNullOrWhiteSpace(code)) source = source.Where(row => row.Code == code);
        if (from.HasValue) source = source.Where(row => row.Date >= from);
        if (to.HasValue) source = source.Where(row => row.Date <= to);
        var result = await ServerReportQuery.Run(source, request, ct,
            ["Reference", "Container", "Code", "Stage", "Date", "Quantity", "Unit"], recencyColumn: "Date");
        return result.Result ?? Ok(result.Value);
    }

    private IQueryable<StockPipelineRow> StockPipelineSource() =>
        db.Database.SqlQuery<StockPipelineRow>($"""
            SELECT l.Id,o.OrderNumber Reference,N'' Container,l.Code,N'ماندهٔ سفارش باز' Stage,o.OrderDate [Date],
                l.Quantity - COALESCE(loaded.Quantity,0) Quantity,l.Unit,l.YarnItemId,
                CAST(NULL AS uniqueidentifier) ColorId,N'ordered' StageKey
            FROM (
                SELECT MIN(item.Id) Id,item.PurchaseOrderId,item.YarnItemId,item.Unit,y.Code,SUM(item.Quantity) Quantity
                FROM dbo.PurchaseOrderItems item JOIN dbo.YarnItems y ON y.Id=item.YarnItemId
                GROUP BY item.PurchaseOrderId,item.YarnItemId,item.Unit,y.Code
            ) l JOIN dbo.PurchaseOrders o ON o.Id=l.PurchaseOrderId
            LEFT JOIN (
                SELECT f.PurchaseOrderId,i.YarnItemId,SUM(a.NetWeightKg) Quantity FROM dbo.PurchaseInvoices f
                JOIN dbo.PurchaseInvoiceItems i ON i.PurchaseInvoiceId=f.Id
                JOIN dbo.YarnPurchaseCargoAllocations a ON a.PurchaseInvoiceItemId=i.Id AND a.Status='Allocated'
                WHERE f.PurchaseOrderId IS NOT NULL AND f.Status<>{(int)DocumentStatus.Reversed}
                GROUP BY f.PurchaseOrderId,i.YarnItemId
            ) loaded ON loaded.PurchaseOrderId=o.Id AND loaded.YarnItemId=l.YarnItemId AND l.Unit='KG'
            WHERE o.Status IN ({(int)PurchaseOrderStatus.SubmittedToCommerce},{(int)PurchaseOrderStatus.InCommerce})
              AND l.Quantity > COALESCE(loaded.Quantity,0)
            UNION ALL
            SELECT l.Id,bill.BillNumber,container.ContainerNumber,y.Code,
                CASE stage.Code WHEN 'loaded' THEN N'آماده یا ثبت‌شده برای حمل'
                    WHEN 'shipped' THEN N'در راه' ELSE N'رسیده، در انتظار رسید انبار' END,
                COALESCE(journey.ClearedOn,journey.ArrivedOn,journey.ShippedOn,journey.LoadedOn),l.NetKg,N'KG',y.Id,l.YarnColorId,stage.Code
            FROM dbo.YarnLoadingContributions l
            JOIN dbo.YarnItems y ON y.Id=l.YarnItemId
            JOIN dbo.YarnPurchaseShipmentContainers container ON container.Id=l.ContainerId
            JOIN dbo.YarnPurchaseBillsOfLading bill ON bill.Id=container.BillOfLadingId
            LEFT JOIN dbo.YarnShipmentJourney journey ON journey.ContainerId=container.Id
            CROSS APPLY (SELECT CASE WHEN journey.ClearedOn IS NOT NULL THEN 'cleared'
                WHEN journey.ArrivedOn IS NOT NULL THEN 'arrived'
                WHEN journey.ShippedOn IS NOT NULL THEN 'shipped' ELSE 'loaded' END Code) stage
            WHERE NOT EXISTS (SELECT 1 FROM dbo.YarnPurchaseCargoAllocations a WHERE a.Id=l.Id AND a.Status='Allocated')
             AND NOT EXISTS (SELECT 1 FROM dbo.YarnPurchaseContainerReceipts r WHERE r.ContainerId=container.Id)
            UNION ALL
            SELECT a.Id,bill.BillNumber,container.ContainerNumber,y.Code,
                CASE stage.Code WHEN 'loaded' THEN N'آماده یا ثبت‌شده برای حمل'
                    WHEN 'shipped' THEN N'در راه' ELSE N'رسیده، در انتظار رسید انبار' END,
                COALESCE(journey.ClearedOn,journey.ArrivedOn,journey.ShippedOn,journey.LoadedOn),a.NetWeightKg,N'KG',y.Id,i.YarnColorId,stage.Code
            FROM dbo.YarnPurchaseCargoAllocations a
            JOIN dbo.PurchaseInvoiceItems i ON i.Id=a.PurchaseInvoiceItemId
            JOIN dbo.PurchaseInvoices f ON f.Id=i.PurchaseInvoiceId
            JOIN dbo.YarnItems y ON y.Id=i.YarnItemId
            JOIN dbo.YarnPurchaseShipmentContainers container ON container.Id=a.ShipmentContainerId
            JOIN dbo.YarnPurchaseBillsOfLading bill ON bill.Id=container.BillOfLadingId
            LEFT JOIN dbo.YarnShipmentJourney journey ON journey.ContainerId=container.Id
            CROSS APPLY (SELECT CASE WHEN journey.ClearedOn IS NOT NULL THEN 'cleared'
                WHEN journey.ArrivedOn IS NOT NULL THEN 'arrived'
                WHEN journey.ShippedOn IS NOT NULL THEN 'shipped' ELSE 'loaded' END Code) stage
            WHERE a.Status='Allocated' AND f.Status<>{(int)DocumentStatus.Reversed}
             AND NOT EXISTS (SELECT 1 FROM dbo.YarnPurchaseContainerReceipts r WHERE r.ContainerId=container.Id)
            """);
}
