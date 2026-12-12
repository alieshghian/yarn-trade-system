using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;

namespace YarnTrade.Api.Services;

public sealed partial class PostingService
{
    private const string DomesticReceiptSource = "YarnDomesticReceiptLine";
    private const string DomesticReversalSource = "YarnDomesticReceiptReversal";
    private sealed record DomesticStock(Guid Id,Guid AllocationId,Guid InvoiceId,Guid ItemId,Guid WarehouseId,
        DateOnly ReceivedOn,decimal NetKg,decimal InvoiceLineReceiptKg);

    internal async Task<string?> StockDomesticReceiptAsync(Guid receiptId,CancellationToken ct)
    {
        var pending = await PendingDomesticStock().Where(x=>x.ReceiptId==receiptId).Select(x=>
            new DomesticStock(x.Id,x.AllocationId,x.InvoiceId,x.ItemId,x.WarehouseId,x.ReceivedOn,x.NetKg,x.InvoiceLineReceiptKg)).ToListAsync(ct);
        return await PostDomesticStock(pending,ct);
    }

    private IQueryable<DomesticStockSource> PendingDomesticStock() => db.Database.SqlQuery<DomesticStockSource>($"""
        SELECT l.Id,a.Id AllocationId,i.PurchaseInvoiceId InvoiceId,i.Id ItemId,w.WarehouseId,r.ReceivedOn,l.NetKg,r.Id ReceiptId,
            COALESCE(actual.ReceivedKg,0) InvoiceLineReceiptKg
        FROM dbo.YarnActiveDomesticReceiptLines l
        JOIN dbo.YarnDomesticReceipts r ON r.Id=l.ReceiptId
        JOIN dbo.YarnDomesticWaybills w ON w.Id=r.WaybillId
        JOIN dbo.YarnDomesticWaybillLines d ON d.Id=l.WaybillLineId AND d.WaybillId=w.Id
        JOIN dbo.YarnPurchaseCargoAllocations a ON a.Id=d.AllocationId AND a.Status='Allocated'
        JOIN dbo.PurchaseInvoiceItems i ON i.Id=a.PurchaseInvoiceItemId
        OUTER APPLY(SELECT SUM(m.Quantity) ReceivedKg FROM dbo.InventoryMovements m
            WHERE m.PurchaseInvoiceItemId=i.Id AND (m.MovementType={(int)MovementType.PurchaseReceipt}
                OR m.SourceDocumentType={DomesticReversalSource})) actual
        WHERE NOT EXISTS(SELECT 1 FROM dbo.InventoryMovements m WHERE m.SourceDocumentType={DomesticReceiptSource} AND m.SourceDocumentId=l.Id)
        """);

    private sealed record DomesticStockSource(Guid Id,Guid AllocationId,Guid InvoiceId,Guid ItemId,Guid WarehouseId,
        DateOnly ReceivedOn,decimal NetKg,Guid ReceiptId,decimal InvoiceLineReceiptKg);

    private async Task<string?> PostDomesticStock(IReadOnlyList<DomesticStock> pending,CancellationToken ct)
    {
        if (pending.Count==0) return null;
        var ids=pending.Select(row=>row.InvoiceId).Distinct().ToArray();
        var invoices=await db.PurchaseInvoices.Where(x=>ids.Contains(x.Id)).Include(x=>x.Items).Include(x=>x.Costs)
            .AsSplitQuery().ToDictionaryAsync(x=>x.Id,ct);
        foreach(var group in pending.GroupBy(x=>x.InvoiceId))
        {
            var invoice=invoices[group.Key];
            if (!CanReceiveInvoice(invoice)) return "SOURCE_INVOICE_UNAVAILABLE";
            foreach(var lines in group.GroupBy(x=>x.ItemId))
            {
                var item=invoice.Items.Single(x=>x.Id==lines.Key);
                if (item.NetWeight<=0 || item.UnitPriceUSD<0 || !string.Equals(item.Unit,"KG",StringComparison.OrdinalIgnoreCase))
                    return "INVALID_SOURCE_LINE";
                if (lines.Sum(x=>x.NetKg)+lines.First().InvoiceLineReceiptKg>item.NetWeight) return "RECEIPT_EXCEEDS_INVOICE";
            }
        }
        foreach (var group in pending.Where(x=>x.NetKg>0).GroupBy(x=>x.InvoiceId))
        {
            var invoice=invoices[group.Key];
            if (!await HasVerifiedYarnStockCost(invoice,ct)) continue;
            var items=invoice.Items.ToDictionary(x=>x.Id);
            foreach (var row in group)
            {
                var item=items[row.ItemId];
                if (!item.YarnItemId.HasValue) return "INVALID_SOURCE_LINE";
                await AddPurchaseInventory(invoice,item,row.WarehouseId,row.NetKg,DomesticReceiptSource,row.Id,row.AllocationId,
                    row.ReceivedOn.ToDateTime(TimeOnly.MinValue,DateTimeKind.Utc),ct,row.Id);
            }
        }
        await db.SaveChangesAsync(ct);
        await CompleteReceivedOrdersAsync(invoices.Values,DateTime.UtcNow,ct);
        await db.SaveChangesAsync(ct);
        return null;
    }

    private Task<bool> DomesticReceiptSchema(CancellationToken ct) => db.Database.SqlQuery<int>($"""
        SELECT 1 AS Value WHERE OBJECT_ID(N'dbo.YarnActiveDomesticReceiptLines',N'V') IS NOT NULL
        """).AnyAsync(ct);

    internal async Task<string?> ReverseDomesticStockAsync(Guid receiptId, string reason, DateTime now, CancellationToken ct)
    {
        var ids = await db.Database.SqlQuery<Guid>($"""
            SELECT Id AS Value FROM dbo.YarnActiveDomesticReceiptLines WHERE ReceiptId={receiptId}
            """).ToArrayAsync(ct);
        var completedOrder = await db.Database.SqlQuery<int>($"""
            SELECT 1 AS Value FROM dbo.YarnActiveDomesticReceiptLines l
            JOIN dbo.YarnDomesticWaybillLines w ON w.Id=l.WaybillLineId
            JOIN dbo.YarnPurchaseCargoAllocations a ON a.Id=w.AllocationId
            JOIN dbo.PurchaseInvoiceItems i ON i.Id=a.PurchaseInvoiceItemId
            JOIN dbo.PurchaseInvoices p ON p.Id=i.PurchaseInvoiceId
            JOIN dbo.PurchaseOrders o ON o.Id=p.PurchaseOrderId
            WHERE l.ReceiptId={receiptId} AND o.Status={(int)PurchaseOrderStatus.Completed}
            """).AnyAsync(ct);
        if (completedOrder) return "RECEIPT_COMPLETED_ORDER_DEPENDENCY";
        var movements = await db.InventoryMovements.Where(row => row.SourceDocumentType == DomesticReceiptSource &&
            ids.Contains(row.SourceDocumentId)).ToListAsync(ct);
        if (movements.GroupBy(row => row.SourceDocumentId).Any(group => group.Count()!=1)) return "RECEIPT_STOCK_LINEAGE_MISSING";
        foreach (var warehouse in movements.GroupBy(row => row.WarehouseId).OrderBy(group => group.Key))
        {
            var layers = await LockInventoryLayersAsync(warehouse.Key, warehouse.Select(row => row.YarnItemId), ct);
            foreach (var movement in warehouse)
            {
                var layer = layers[movement.YarnItemId].SingleOrDefault(x => x.Id == movement.SourceDocumentId);
                if (layer is null || movement.Quantity<=0 || layer.PurchaseInvoiceItemId!=movement.PurchaseInvoiceItemId ||
                    layer.OriginalQuantity!=movement.Quantity || layer.ReceivedAtUtc!=movement.MovementDateUtc)
                    return "RECEIPT_STOCK_LINEAGE_MISSING";
                if (layer.RemainingQuantity!=layer.OriginalQuantity ||
                    await db.SaleCostAllocations.AnyAsync(row => row.InventoryLayerId==layer.Id,ct))
                    return "RECEIPT_STOCK_DEPENDENCY";
                layer.RemainingQuantity=0;
                db.InventoryMovements.Add(new InventoryMovement
                {
                    MovementType=MovementType.ReturnOut, MovementDateUtc=now, PostedAtUtc=now, WarehouseId=movement.WarehouseId,
                    YarnItemId=movement.YarnItemId, PurchaseInvoiceItemId=movement.PurchaseInvoiceItemId, Quantity=-movement.Quantity,
                    SourceDocumentType=DomesticReversalSource, SourceDocumentId=layer.Id, UnitCostUSD=movement.UnitCostUSD,
                    UnitCostIRR=movement.UnitCostIRR, Notes=reason
                });
            }
        }
        await db.SaveChangesAsync(ct);
        return null;
    }

    private async Task<bool> HasDomesticWaybill(Guid containerId,CancellationToken ct) =>
        await DomesticReceiptSchema(ct) && await db.Database.SqlQuery<int>($"""
            SELECT 1 AS Value FROM dbo.YarnDomesticWaybills WHERE ContainerId={containerId}
            """).AnyAsync(ct);
}
