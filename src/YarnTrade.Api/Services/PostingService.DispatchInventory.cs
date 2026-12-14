using System.Data.SqlTypes;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;

namespace YarnTrade.Api.Services;

public sealed partial class PostingService
{
    private readonly record struct StockKey(Guid WarehouseId, Guid YarnItemId, Guid? YarnColorId);

    private sealed record SaleDemand(Guid SaleItemId, Guid WarehouseId, Guid YarnItemId, Guid? YarnColorId, decimal Quantity)
    {
        internal StockKey Key => new(WarehouseId, YarnItemId, YarnColorId);
    }

    private async Task<IReadOnlyList<SaleDemand>> InventoryDemand(Sale sale, CancellationToken ct)
    {
        if (sale.Items.All(item => !item.YarnColorId.HasValue))
            return sale.Items.Select(item => new SaleDemand(item.Id, sale.WarehouseId, item.YarnItemId, null, item.Quantity)).ToArray();

        var demand = await db.Database.SqlQuery<SaleDemand>($"""
            SELECT s.SaleItemId, p.WarehouseId, i.YarnId AS YarnItemId, i.ColorId AS YarnColorId,
                CAST(SUM(p.NetKg) AS decimal(20,6)) AS Quantity
            FROM dbo.DispatchSales d JOIN dbo.DispatchSalePicks s ON s.OrderId=d.OrderId
            JOIN dbo.DispatchReleaseItems p ON p.OrderId=s.OrderId AND p.LineNumber=s.PickLineNumber
            JOIN dbo.DispatchOrderItems i ON i.OrderId=p.OrderId AND i.LineNumber=p.OrderLineNumber
            WHERE d.SaleId={sale.Id}
            GROUP BY s.SaleItemId,p.WarehouseId,i.YarnId,i.ColorId
            """).ToListAsync(ct);
        var items = sale.Items.ToDictionary(item => item.Id);
        var totals = demand.ToLookup(part => part.SaleItemId);
        if (demand.Any(part => !items.TryGetValue(part.SaleItemId, out var item) || part.Quantity <= 0 ||
                item.YarnItemId != part.YarnItemId || item.YarnColorId != part.YarnColorId) ||
            sale.Items.Any(item => !item.YarnColorId.HasValue || totals[item.Id].Sum(part => part.Quantity) != item.Quantity))
            throw MissingInventoryLineage();
        if (dataScope?.BusinessEnabled == true && requestContext?.HttpContext is { } request &&
            (await dataScope.BusinessAsync(request.User, ct)).Access == BusinessAccess.Centers &&
            demand.Any(part => part.WarehouseId != sale.WarehouseId))
            throw new SalePostingRejectedException(403, new { code = "DISPATCH_WAREHOUSE_SCOPE_UNDEFINED" });
        return demand.OrderBy(part => new SqlGuid(part.WarehouseId)).ThenBy(part => new SqlGuid(part.YarnItemId)).ToArray();
    }

    private async Task<Dictionary<(Guid Warehouse, Guid Yarn), List<InventoryLayer>>> LockDemandLayers(
        IReadOnlyList<SaleDemand> demand, CancellationToken ct)
    {
        var result = new Dictionary<(Guid Warehouse, Guid Yarn), List<InventoryLayer>>();
        foreach (var group in demand.GroupBy(part => part.WarehouseId).OrderBy(group => new SqlGuid(group.Key)))
        {
            var layers = await LockInventoryLayersAsync(group.Key, group.Select(part => part.YarnItemId), ct);
            foreach (var (yarn, stock) in layers)
                result.Add((group.Key, yarn), stock);
        }
        EnsureNonNegativeStock(result.Values.SelectMany(layers => layers));
        return result;
    }

    private static List<InventoryLayer> EligibleLayers(Dictionary<(Guid Warehouse, Guid Yarn), List<InventoryLayer>> locked,
        StockKey key)
    {
        return locked[(key.WarehouseId, key.YarnItemId)]
            .Where(layer => layer.YarnColorId == key.YarnColorId).ToList();
    }

    private static SalePostingRejectedException MissingInventoryLineage() => new(409, new
    {
        code = "DISPATCH_INVENTORY_LINEAGE_MISSING",
        error = "ریز معتبر انبار و رنگ برای این حواله پیدا نشد. هیچ تغییری اعمال نشد."
    });
}
