using System.Data;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;

namespace YarnTrade.Api.Services;

public sealed record YarnReceiptActual(Guid AllocationId, decimal NetKg, decimal GrossKg, int Packages, string Reason);

public sealed partial class PostingService
{
    internal bool YarnPurchaseEnabled => db.Database.IsSqlServer() && yarnPurchase?.Enabled == true;
    private const string CargoSource = "YarnPurchaseCargoAllocation";
    private const string CargoCorrectionSource = "YarnPurchaseReceiptCorrection";

    public async Task<string> ReceiveYarnContainerAsync(Guid containerId, Guid warehouseId, Guid actorId,
        byte[] expectedVersion, IReadOnlyList<YarnReceiptActual>? changes, CancellationToken ct,DateOnly? receiptDate=null)
    {
        if (!YarnPurchaseEnabled)
            throw new InvalidOperationException("The receipt route requires the isolated database.");
        var retry = false;
        return await db.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            if (retry) db.ChangeTracker.Clear();
            retry = true;
            await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.Serializable, ct);
            var container = await db.Database.SqlQuery<ReceiptContainer>($"""
                SELECT RowVersion FROM dbo.YarnPurchaseShipmentContainers WITH (UPDLOCK, HOLDLOCK)
                WHERE Id = {containerId}
                """).SingleOrDefaultAsync(ct);
            if (container is null) return "CONTAINER_NOT_FOUND";
            if (await HasDomesticWaybill(containerId,ct)) return "RECEIVE_DOMESTIC_WAYBILL";
            var prior = await db.Database.SqlQuery<Guid>($"""
                SELECT WarehouseId AS Value FROM dbo.YarnPurchaseContainerReceipts WHERE ContainerId = {containerId}
                """).SingleOrDefaultAsync(ct);
            if (prior != Guid.Empty)
            {
                if (prior != warehouseId) return "DIFFERENT_WAREHOUSE";
                if(receiptDate is {} requestedDate)
                {
                    var recordedDate=await db.Database.SqlQuery<DateOnly>($"SELECT CONVERT(date,ReceivedAtUtc) AS Value FROM dbo.YarnPurchaseContainerReceipts WHERE ContainerId={containerId}").SingleAsync(ct);
                    if(requestedDate!=recordedDate)return "RECEIPT_ALREADY_DIFFERS";
                }
                var recorded = await db.Database.SqlQuery<YarnReceiptActual>($"""
                    SELECT d.AllocationId, d.ActualNetKg AS NetKg, d.ActualGrossKg AS GrossKg, d.ActualPackages AS Packages, d.Reason
                    FROM dbo.YarnPurchaseReceiptDiscrepancies d JOIN dbo.YarnPurchaseCargoAllocations a ON a.Id = d.AllocationId
                    WHERE a.ShipmentContainerId = {containerId}
                    """).ToListAsync(ct);
                var replay = (changes ?? []).Select(x => x with { Reason = x.Reason?.Trim() ?? "" }).OrderBy(x => x.AllocationId);
                return recorded.OrderBy(x => x.AllocationId).SequenceEqual(replay) ? "ALREADY_RECEIVED" : "RECEIPT_ALREADY_DIFFERS";
            }
            if (!container.RowVersion.SequenceEqual(expectedVersion)) return "CONCURRENCY_CONFLICT";
            if (!await db.Warehouses.AnyAsync(x => x.Id == warehouseId && x.IsActive, ct)) return "WAREHOUSE_UNAVAILABLE";

            var lines = await db.Database.SqlQuery<ReceiptAllocation>($"""
                SELECT a.Id, a.PurchaseInvoiceItemId, a.NetWeightKg, a.GrossWeightKg, a.PackageCount, i.PurchaseInvoiceId
                FROM dbo.YarnPurchaseCargoAllocations a WITH (HOLDLOCK)
                JOIN dbo.PurchaseInvoiceItems i WITH (HOLDLOCK) ON i.Id = a.PurchaseInvoiceItemId
                WHERE a.ShipmentContainerId = {containerId} AND a.Status = 'Allocated'
                """).ToListAsync(ct);
            if (lines.Count == 0) return "EMPTY_CONTAINER";
            var differences = new Dictionary<Guid, YarnReceiptActual>();
            var byId = lines.ToDictionary(x => x.Id);
            foreach (var actual in changes ?? [])
            {
                if (!byId.TryGetValue(actual.AllocationId, out var expected) || !ValidReceiptActual(actual, expected)
                    || !differences.TryAdd(actual.AllocationId, actual)) return "INVALID_RECEIPT_ACTUAL";
            }
            var invoiceIds = lines.Select(x => x.PurchaseInvoiceId).Distinct().ToArray();
            var invoices = await db.PurchaseInvoices.Where(x => invoiceIds.Contains(x.Id))
                .Include(x => x.Items).Include(x => x.Costs).AsSplitQuery().ToDictionaryAsync(x => x.Id, ct);
            var sourceItems = invoices.Values.SelectMany(x => x.Items).ToDictionary(x => x.Id);
            var stockable = new HashSet<Guid>();
            foreach (var invoice in invoices.Values)
            {
                if (!CanReceiveInvoice(invoice)) return "SOURCE_INVOICE_UNAVAILABLE";
                if (await HasVerifiedYarnStockCost(invoice, ct)) stockable.Add(invoice.Id);
            }
            // Loading summaries can be physically received before the supplier sends packing details.
            // They cannot produce available stock until a verified invoice resolves their catalog identities and cost.
            var unresolved = yarnPurchase?.Restored == true && sourceItems.Values.Any(item => item.YarnItemId is null);
            var pendingLoading = unresolved ? (await db.Database.SqlQuery<Guid>($"""
                SELECT InvoiceId AS Value FROM dbo.YarnLoadingInvoices
                WHERE BillId=(SELECT BillOfLadingId FROM dbo.YarnPurchaseShipmentContainers WHERE Id={containerId})
                """).ToListAsync(ct)).ToHashSet() : [];
            var itemIds = lines.Select(line => line.PurchaseInvoiceItemId).Distinct().ToArray();
            var previousReceipts = await db.InventoryMovements
                .Where(m => m.PurchaseInvoiceItemId.HasValue && itemIds.Contains(m.PurchaseInvoiceItemId.Value)
                    && (m.MovementType == MovementType.PurchaseReceipt || m.SourceDocumentType == DomesticReversalSource))
                .GroupBy(m => m.PurchaseInvoiceItemId!.Value)
                .Select(group => new { ItemId = group.Key, Quantity = group.Sum(m => m.Quantity) })
                .ToDictionaryAsync(row => row.ItemId, row => row.Quantity, ct);
            foreach (var group in lines.GroupBy(x => x.PurchaseInvoiceItemId))
            {
                var item = sourceItems[group.Key];
                if (item.YarnItemId is null && (stockable.Contains(item.PurchaseInvoiceId) || !pendingLoading.Contains(item.PurchaseInvoiceId))
                    || item.NetWeight <= 0 || item.UnitPriceUSD < 0
                    || !string.Equals(item.Unit, "KG", StringComparison.OrdinalIgnoreCase)) return "INVALID_SOURCE_LINE";
                var priorKg = previousReceipts.GetValueOrDefault(item.Id);
                if (group.Sum(x => differences.GetValueOrDefault(x.Id)?.NetKg ?? x.NetWeightKg) + priorKg > item.NetWeight)
                    return "RECEIPT_EXCEEDS_INVOICE";
            }

            var now = DateTime.UtcNow;
            var receivedAt=now;
            if(receiptDate is {} date)
            {
                var cleared=await db.Database.SqlQuery<DateOnly?>($"SELECT ClearedOn AS Value FROM dbo.YarnShipmentJourney WHERE ContainerId={containerId}").SingleOrDefaultAsync(ct);
                if(cleared==null || date<cleared.Value || date>DateOnly.FromDateTime(DateTime.Today))return "INVALID_RECEIPT_DATE";
                receivedAt=date.ToDateTime(TimeOnly.MinValue,DateTimeKind.Utc);
            }
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT dbo.YarnPurchaseContainerReceipts(ContainerId, WarehouseId, ReceivedBy, ReceivedAtUtc)
                VALUES ({containerId}, {warehouseId}, {actorId}, {receivedAt});
                UPDATE dbo.YarnPurchaseShipmentContainers SET VerifiedPayloadKg = VerifiedPayloadKg WHERE Id = {containerId};
                """, ct);
            foreach (var line in lines)
            {
                var actual = differences.GetValueOrDefault(line.Id);
                if (actual is not null)
                {
                    await db.Database.ExecuteSqlInterpolatedAsync($"""
                        INSERT dbo.YarnPurchaseReceiptDiscrepancies(AllocationId, ActualNetKg, ActualGrossKg, ActualPackages, Reason)
                        VALUES ({line.Id}, {ReceiptDecimal("net", actual.NetKg)}, {ReceiptDecimal("gross", actual.GrossKg)},
                                {actual.Packages}, {actual.Reason.Trim()})
                        """, ct);
                }
                var receivedKg = actual?.NetKg ?? line.NetWeightKg;
                if (receivedKg > 0 && stockable.Contains(line.PurchaseInvoiceId))
                    await AddPurchaseInventory(invoices[line.PurchaseInvoiceId], sourceItems[line.PurchaseInvoiceItemId],
                        warehouseId, receivedKg, CargoSource, line.Id, line.Id, receivedAt, ct);
            }
            foreach (var invoice in invoices.Values) invoice.UpdatedAtUtc = now;
            db.AuditLogs.Add(new AuditLog
            {
                UserId = actorId, Action = "ReceiveContainer", EntityName = "YarnPurchaseShipmentContainer",
                EntityId = containerId.ToString()
            });
            await db.SaveChangesAsync(ct);
            await CompleteReceivedOrdersAsync(invoices.Values, now, ct);
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
            return "RECEIVED";
        });
    }

    public async Task<string> ReconcileYarnReceiptAsync(Guid containerId, Guid allocationId, Guid actorId,
        byte[] expectedVersion, string reason, CancellationToken ct)
    {
        if (!YarnPurchaseEnabled)
            throw new InvalidOperationException("The receipt route requires the isolated database.");
        var retry = false;
        return await db.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            if (retry) db.ChangeTracker.Clear();
            retry = true;
            await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.Serializable, ct);
            var container = await db.Database.SqlQuery<ReceiptContainer>($"""
                SELECT RowVersion FROM dbo.YarnPurchaseShipmentContainers WITH (UPDLOCK,HOLDLOCK) WHERE Id = {containerId}
                """).SingleOrDefaultAsync(ct);
            if (container is null) return "CONTAINER_NOT_FOUND";
            var details = await db.Database.SqlQuery<ReceiptCorrection>($"""
                SELECT i.PurchaseInvoiceId, i.Id AS ItemId, r.WarehouseId,
                    a.NetWeightKg - d.ActualNetKg AS RemainingNetKg, d.CorrectionId
                FROM dbo.YarnPurchaseReceiptDiscrepancies d WITH (UPDLOCK,HOLDLOCK)
                JOIN dbo.YarnPurchaseCargoAllocations a ON a.Id = d.AllocationId AND a.Status = 'Allocated'
                JOIN dbo.PurchaseInvoiceItems i ON i.Id = a.PurchaseInvoiceItemId
                JOIN dbo.YarnPurchaseContainerReceipts r ON r.ContainerId = a.ShipmentContainerId
                WHERE a.ShipmentContainerId = {containerId} AND a.Id = {allocationId}
                """).SingleOrDefaultAsync(ct);
            if (details is null) return "DISCREPANCY_NOT_FOUND";
            if (details.CorrectionId.HasValue) return "ALREADY_RECONCILED";
            if (!container.RowVersion.SequenceEqual(expectedVersion)) return "CONCURRENCY_CONFLICT";
            if (!await db.Warehouses.AnyAsync(x => x.Id == details.WarehouseId && x.IsActive, ct)) return "WAREHOUSE_UNAVAILABLE";
            var invoice = await db.PurchaseInvoices.Include(x => x.Items).Include(x => x.Costs).AsSplitQuery()
                .SingleAsync(x => x.Id == details.PurchaseInvoiceId, ct);
            if (!CanReceiveInvoice(invoice)) return "SOURCE_INVOICE_UNAVAILABLE";
            if (!await HasVerifiedYarnStockCost(invoice, ct)) return "SOURCE_USD_UNVERIFIED";
            var item = invoice.Items.Single(x => x.Id == details.ItemId);
            if (item.YarnItemId is null || item.NetWeight <= 0 || item.UnitPriceUSD < 0) return "INVALID_SOURCE_LINE";
            var alreadyReceived = await db.InventoryMovements.Where(x => x.PurchaseInvoiceItemId == item.Id
                && (x.MovementType == MovementType.PurchaseReceipt || x.SourceDocumentType == DomesticReversalSource)).SumAsync(x => x.Quantity, ct);
            if (details.RemainingNetKg + alreadyReceived > item.NetWeight) return "RECEIPT_EXCEEDS_INVOICE";

            var id = Guid.NewGuid();
            var now = DateTime.UtcNow;
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                UPDATE dbo.YarnPurchaseReceiptDiscrepancies SET CorrectionId = {id}, CorrectedBy = {actorId},
                    CorrectedAtUtc = {now}, CorrectionReason = {reason} WHERE AllocationId = {allocationId};
                UPDATE dbo.YarnPurchaseShipmentContainers SET VerifiedPayloadKg = VerifiedPayloadKg WHERE Id = {containerId};
                """, ct);
            if (details.RemainingNetKg > 0)
                await AddPurchaseInventory(invoice, item, details.WarehouseId, details.RemainingNetKg, CargoCorrectionSource, id, allocationId, now, ct);
            invoice.UpdatedAtUtc = now;
            db.AuditLogs.Add(new AuditLog { UserId = actorId, Action = "ReconcileContainerReceipt",
                EntityName = "YarnPurchaseCargoAllocation", EntityId = allocationId.ToString() });
            await db.SaveChangesAsync(ct);
            await CompleteReceivedOrdersAsync([invoice], now, ct);
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
            return "RECONCILED";
        });
    }

    private static bool CanReceiveInvoice(PurchaseInvoice invoice) =>
        invoice.Status != DocumentStatus.Reversed && invoice.TotalNetWeight > 0
        && Math.Abs(invoice.TotalNetWeight - invoice.Items.Sum(x => x.NetWeight)) <= 0.01m;

    private async Task<bool> HasVerifiedYarnStockCost(PurchaseInvoice invoice, CancellationToken ct) =>
        invoice.Currency == Currency.USD && invoice.Status == DocumentStatus.Draft ||
        await db.Database.SqlQuery<Guid>($"""
            SELECT PurchaseInvoiceId AS Value FROM dbo.YarnPurchaseCurrencySnapshots
            WHERE PurchaseInvoiceId = {invoice.Id} AND FinalizedAtUtc IS NOT NULL
                AND RecordedUsdAmount = {ReceiptDecimal("goods", invoice.GoodsTotal)}
            """).AnyAsync(ct) || invoice.Status == DocumentStatus.Posted && yarnPurchase?.Restored == true &&
        await db.Database.SqlQuery<int>($"""
            IF OBJECT_ID(N'dbo.YarnDirectPurchaseSnapshots',N'U') IS NULL
                SELECT 0 AS Value;
            ELSE
                SELECT CASE WHEN EXISTS (SELECT 1 FROM dbo.YarnDirectPurchaseSnapshots
                    WHERE PurchaseInvoiceId={invoice.Id} AND GoodsUsd={ReceiptDecimal("directGoods", invoice.GoodsTotal)})
                    THEN 1 ELSE 0 END AS Value;
            """).ToListAsync(ct) is [1];

    internal async Task StockPreviouslyReceivedYarnAsync(Guid invoiceId, CancellationToken ct)
    {
        var invoice = await db.PurchaseInvoices.AsNoTracking().Include(x => x.Items).Include(x => x.Costs)
            .AsSplitQuery().SingleAsync(x => x.Id == invoiceId, ct);
        var pending = await db.Database.SqlQuery<PendingYarnStock>($"""
            SELECT a.Id, a.PurchaseInvoiceItemId, r.WarehouseId, r.ReceivedAtUtc,
                COALESCE(d.ActualNetKg, a.NetWeightKg) AS Quantity
            FROM dbo.YarnPurchaseCargoAllocations a
            JOIN dbo.PurchaseInvoiceItems i ON i.Id = a.PurchaseInvoiceItemId
            JOIN dbo.YarnPurchaseContainerReceipts r ON r.ContainerId = a.ShipmentContainerId
            LEFT JOIN dbo.YarnPurchaseReceiptDiscrepancies d ON d.AllocationId = a.Id
            WHERE i.PurchaseInvoiceId = {invoiceId} AND a.Status = 'Allocated'
              AND NOT EXISTS (SELECT 1 FROM dbo.InventoryMovements m WHERE m.SourceDocumentType = {CargoSource}
                              AND m.SourceDocumentId = a.Id)
            """).ToListAsync(ct);
        var items = invoice.Items.ToDictionary(item => item.Id);
        foreach (var row in pending.Where(row => row.Quantity > 0))
            await AddPurchaseInventory(invoice, items[row.PurchaseInvoiceItemId], row.WarehouseId, row.Quantity, CargoSource, row.Id, row.Id, row.ReceivedAtUtc, ct);
        if (await DomesticReceiptSchema(ct))
        {
            var domestic = await PendingDomesticStock().Where(x=>x.InvoiceId==invoiceId).Select(x=>
                new DomesticStock(x.Id,x.AllocationId,x.InvoiceId,x.ItemId,x.WarehouseId,x.ReceivedOn,x.NetKg,x.InvoiceLineReceiptKg)).ToListAsync(ct);
            if (await PostDomesticStock(domestic,ct) is { } failure)
                throw new InvalidOperationException("Domestic receipt cannot post: " + failure);
        }
        if (pending.Count == 0) return;
        await db.SaveChangesAsync(ct);
        await CompleteReceivedOrdersAsync([invoice], DateTime.UtcNow, ct);
        await db.SaveChangesAsync(ct);
    }

    private sealed class PendingYarnStock
    {
        public Guid Id { get; set; }
        public Guid PurchaseInvoiceItemId { get; set; }
        public Guid WarehouseId { get; set; }
        public DateTime ReceivedAtUtc { get; set; }
        public decimal Quantity { get; set; }
    }

    private static bool ValidReceiptActual(YarnReceiptActual value, ReceiptAllocation expected) =>
        value.NetKg >= 0 && value.NetKg <= expected.NetWeightKg
        && value.GrossKg >= value.NetKg && value.GrossKg <= expected.GrossWeightKg
        && value.Packages >= 0 && value.Packages <= expected.PackageCount
        && (value.NetKg > 0 || (value.GrossKg == 0 && value.Packages == 0))
        && decimal.Round(value.NetKg, 6) == value.NetKg && decimal.Round(value.GrossKg, 6) == value.GrossKg
        && (value.NetKg != expected.NetWeightKg || value.GrossKg != expected.GrossWeightKg || value.Packages != expected.PackageCount)
        && !string.IsNullOrWhiteSpace(value.Reason) && value.Reason.Trim().Length <= 500;

    private static SqlParameter ReceiptDecimal(string name, decimal value) =>
        new(name, SqlDbType.Decimal) { Precision = 20, Scale = 6, Value = value };

    private async Task CompleteReceivedOrdersAsync(IEnumerable<PurchaseInvoice> invoices, DateTime now, CancellationToken ct)
    {
        var orderIds = invoices.Where(x => x.PurchaseOrderId.HasValue).Select(x => x.PurchaseOrderId!.Value).Distinct().ToArray();
        var orders = await db.PurchaseOrders.Include(x => x.Items)
            .Where(x => orderIds.Contains(x.Id) && x.Status == PurchaseOrderStatus.InCommerce && x.PreferredSupplierId.HasValue)
            .ToListAsync(ct);
        foreach (var order in orders)
        {
            if (order.Items.Count == 0 || order.Items.Any(x => x.Quantity <= 0 || x.Unit.ToUpperInvariant() != "KG")) continue;
            var received = await (
                from movement in db.InventoryMovements
                join item in db.PurchaseInvoiceItems on movement.PurchaseInvoiceItemId equals item.Id
                join invoice in db.PurchaseInvoices on item.PurchaseInvoiceId equals invoice.Id
                where invoice.PurchaseOrderId == order.Id && invoice.SupplierId == order.PreferredSupplierId
                    && invoice.Status != DocumentStatus.Reversed && (movement.MovementType == MovementType.PurchaseReceipt
                        || movement.SourceDocumentType == DomesticReversalSource)
                group movement by movement.YarnItemId into product
                select new { Product = product.Key, Quantity = product.Sum(x => x.Quantity) }
            ).ToDictionaryAsync(x => x.Product, x => x.Quantity, ct);
            if (!order.Items.GroupBy(x => x.YarnItemId)
                    .All(x => received.GetValueOrDefault(x.Key) >= x.Sum(i => i.Quantity))) continue;
            order.Status = PurchaseOrderStatus.Completed;
            order.CompletedAtUtc = now;
        }
    }

    private async Task AddPurchaseInventory(PurchaseInvoice invoice, PurchaseInvoiceItem item, Guid warehouseId,
        decimal quantity, string sourceType, Guid sourceId, Guid allocationId, DateTime receivedAt, CancellationToken ct, Guid? layerId = null)
    {
        var freight = await db.Database.SqlQuery<ReceiptFreight>($"""
            SELECT COALESCE(SUM(s.BookedUsd), 0) AS DistributedUsd,
                COALESCE(MAX(CASE WHEN s.AllocationId = {allocationId} THEN s.BookedUsd END), 0) AS LineUsd,
                COALESCE(MAX(CASE WHEN s.AllocationId = {allocationId} AND s.BookedUsd IS NOT NULL THEN s.NetWeightKg END), 1) AS LineWeight
            FROM dbo.YarnPurchaseContainerFreightShares s
            JOIN dbo.YarnPurchaseCargoAllocations a ON a.Id = s.AllocationId
            JOIN dbo.PurchaseInvoiceItems line ON line.Id = a.PurchaseInvoiceItemId
            WHERE line.PurchaseInvoiceId = {invoice.Id}
            """).SingleAsync(ct);
        var freightPerKg = (invoice.InternationalFreight - freight.DistributedUsd) / invoice.TotalNetWeight
            + freight.LineUsd / freight.LineWeight;
        AddPurchaseInventory(invoice, item, warehouseId, quantity, sourceType, sourceId, receivedAt, freightPerKg, layerId);
    }

    private void AddPurchaseInventory(PurchaseInvoice invoice, PurchaseInvoiceItem item, Guid warehouseId,
        decimal quantity, string sourceType, Guid sourceId, DateTime receivedAt, decimal? allocatedFreightPerKg = null, Guid? layerId = null)
    {
        var freightPerKg = allocatedFreightPerKg ?? invoice.InternationalFreight / invoice.TotalNetWeight;
        var iranianCostUsd = invoice.Costs.Where(x => x.IsReasonableImportCost && x.ResponsiblePartner == PartnerKind.Iranian
            && (x.PurchaseInvoiceItemId == null || x.PurchaseInvoiceItemId == item.Id)).Sum(x =>
                x.PurchaseInvoiceItemId == item.Id ? x.AmountUSD : x.AmountUSD * item.NetWeight / invoice.TotalNetWeight);
        var unitIranianCost = iranianCostUsd / item.NetWeight;
        db.InventoryLayers.Add(new InventoryLayer
        {
            Id = layerId ?? Guid.NewGuid(),
            WarehouseId = warehouseId, YarnItemId = item.YarnItemId!.Value, PurchaseInvoiceItemId = item.Id,
            YarnColorId = item.YarnColorId,
            ReceivedAtUtc = receivedAt, OriginalQuantity = quantity, RemainingQuantity = quantity,
            UnitPurchaseUSD = item.UnitPriceUSD, UnitInternationalFreightUSD = freightPerKg, UnitIranianImportCostUSD = unitIranianCost
        });
        db.InventoryMovements.Add(new InventoryMovement
        {
            MovementDateUtc = receivedAt, MovementType = MovementType.PurchaseReceipt, WarehouseId = warehouseId,
            YarnItemId = item.YarnItemId.Value, Quantity = quantity, SourceDocumentType = sourceType,
            SourceDocumentId = sourceId, PurchaseInvoiceItemId = item.Id,
            UnitCostUSD = item.UnitPriceUSD + freightPerKg + unitIranianCost, PostedAtUtc = receivedAt
        });
    }

    private sealed class ReceiptFreight
    {
        public decimal DistributedUsd { get; set; }
        public decimal LineUsd { get; set; }
        public decimal LineWeight { get; set; }
    }

    private sealed class ReceiptContainer
    {
        public byte[] RowVersion { get; set; } = [];
    }

    private sealed class ReceiptAllocation
    {
        public Guid Id { get; set; }
        public Guid PurchaseInvoiceItemId { get; set; }
        public Guid PurchaseInvoiceId { get; set; }
        public decimal NetWeightKg { get; set; }
        public decimal GrossWeightKg { get; set; }
        public int PackageCount { get; set; }
    }

    private sealed class ReceiptCorrection
    {
        public Guid PurchaseInvoiceId { get; set; }
        public Guid ItemId { get; set; }
        public Guid WarehouseId { get; set; }
        public decimal RemainingNetKg { get; set; }
        public Guid? CorrectionId { get; set; }
    }
}
