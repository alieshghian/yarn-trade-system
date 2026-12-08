using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

public sealed partial class YarnPurchasePhaseOneController
{
    public sealed record FreightPreviewInput(Guid Id, string BillNumber, string Number, string Type, Guid SupplierId = default);
    public sealed record WaybillRate(decimal BaseUsd, decimal ExtraUsd);
    private sealed record FreightPreviewRow(Guid Id, decimal? BaseUsd, decimal? ExtraUsd, decimal? ExistingAmount,
        Guid? AllocationId, string? InvoiceNumber, string? Goods, decimal? Cbm, decimal? Weight, decimal? Gross,
        Guid? BillId, Guid? ContainerId, Guid SupplierId, int? CargoStatus, int? FreightCurrency, bool LoadingClosed);

    [HttpPost("shipment-freight-preview"), RequirePermission("commerce.view"), RequirePermission("purchases.view")]
    public async Task<IActionResult> ShipmentFreightPreview(IReadOnlyList<FreightPreviewInput> inputs, CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        if (inputs.Count is 0 or > 200 || inputs.Any(x => x is null || x.Id == Guid.Empty ||
            Normalize(x.Number).Length is 0 or > 40 || Normalize(x.BillNumber).Length is 0 or > 120))
            return BadRequest();
        var json = JsonSerializer.Serialize(inputs);
        var rows = await db.Database.SqlQuery<FreightPreviewRow>($"""
            SELECT q.Id, r.BaseUsd, r.ExtraUsd, f.Amount AS ExistingAmount, a.Id AS AllocationId,
                b.Id AS BillId, c.Id AS ContainerId, COALESCE(q.SupplierId,'00000000-0000-0000-0000-000000000000') AS SupplierId,
                p.Status AS CargoStatus, f.Currency AS FreightCurrency, CAST(CASE WHEN closed.ContainerId IS NULL THEN 0 ELSE 1 END AS bit) AS LoadingClosed,
                p.InternalNumber AS InvoiceNumber, i.OriginalDescription AS Goods, a.CommercialCbm AS Cbm, a.NetWeightKg AS Weight, a.GrossWeightKg AS Gross
            FROM OPENJSON({json}) WITH (Id uniqueidentifier, BillNumber nvarchar(120), Number nvarchar(40), Type nvarchar(24), SupplierId uniqueidentifier) q
            LEFT JOIN dbo.YarnPurchaseBillsOfLading b ON b.BillNumber = q.BillNumber
            LEFT JOIN dbo.YarnPurchaseWaybillRates r ON r.BillId = b.Id AND r.EquipmentType = q.Type
            LEFT JOIN dbo.YarnPurchaseShipmentContainers c ON c.BillOfLadingId = b.Id AND c.ContainerNumber = q.Number
            LEFT JOIN dbo.YarnPurchaseContainerLoadingClosures closed ON closed.ContainerId = c.Id
            LEFT JOIN dbo.YarnPurchaseContainerFreight f ON f.ContainerId = c.Id
            LEFT JOIN dbo.YarnPurchaseCargoAllocations a ON a.ShipmentContainerId = c.Id AND a.Status = 'Allocated'
            LEFT JOIN dbo.PurchaseInvoiceItems i ON i.Id = a.PurchaseInvoiceItemId
            LEFT JOIN dbo.PurchaseInvoices p ON p.Id = i.PurchaseInvoiceId
            """).ToListAsync(ct);
        var billIds = rows.Where(x => x.BillId.HasValue).Select(x => x.BillId!.Value).Distinct().ToArray();
        var costs = billIds.Length == 0 ? [] : await FreightCosts().Where(x => billIds.Contains(x.BillId)).ToArrayAsync(ct);
        return Ok(rows.GroupBy(x => x.Id).Select(g => new {
            id = g.Key, baseUsd = Exact(g.First().BaseUsd), extraUsd = Exact(g.First().ExtraUsd),
            loadingClosed = g.First().LoadingClosed,
            currency = (YarnTrade.Api.Domain.Currency?)g.First().FreightCurrency,
            frozen = g.Any(x => x.CargoStatus.HasValue && x.CargoStatus != (int)YarnTrade.Api.Domain.DocumentStatus.Draft),
            costs = FreightCostOptions(costs, g.First().BillId, g.First().ContainerId, g.First().SupplierId),
            existingAmount = Exact(g.First().ExistingAmount), cargo = g.Where(x => x.AllocationId.HasValue)
                .Select(x => new { id = x.AllocationId, x.InvoiceNumber, x.Goods, cbm = Exact(x.Cbm), weight = Exact(x.Weight), gross = Exact(x.Gross) })
        }));
    }

    private Task<WaybillRate?> ReadWaybillRate(Guid billId, string type, CancellationToken ct) =>
        db.Database.SqlQuery<WaybillRate>($"""
            SELECT BaseUsd, ExtraUsd FROM dbo.YarnPurchaseWaybillRates WHERE BillId = {billId} AND EquipmentType = {type}
            """).SingleOrDefaultAsync(ct);

    private async Task EnsureWaybillRate(Guid billId, string type, WaybillRate rate, string caption, CancellationToken ct)
    {
        if (rate.BaseUsd <= 0 || rate.ExtraUsd < 0 || !FitsPrecision(rate.BaseUsd) || !FitsPrecision(rate.ExtraUsd)
            || !FitsPrecision(rate.BaseUsd + rate.ExtraUsd))
            throw new ShipmentDraftFailure(caption, "مبلغ کرایه و هزینهٔ اضافی معتبر نیست.");
        var existing = await db.Database.SqlQuery<WaybillRate>($"""
            SELECT BaseUsd, ExtraUsd FROM dbo.YarnPurchaseWaybillRates WITH (UPDLOCK, HOLDLOCK)
            WHERE BillId = {billId} AND EquipmentType = {type}
            """).SingleOrDefaultAsync(ct);
        if (existing == rate) return;
        if (existing is not null)
            throw new ShipmentDraftFailure(caption, "کرایهٔ این نوع وسیله قبلاً در بارنامه ثبت شده است. اطلاعات را بازخوانی کنید.");
        var total = rate.BaseUsd + rate.ExtraUsd;
        if (await db.Database.SqlQuery<int>($"""
            SELECT 1 AS Value FROM dbo.YarnPurchaseShipmentContainers c JOIN dbo.YarnPurchaseContainerFreight f ON f.ContainerId = c.Id
            WHERE c.BillOfLadingId = {billId} AND (CASE WHEN c.ContainerType = '40HC' THEN '40HQ' ELSE c.ContainerType END) = {type}
                AND (f.Amount <> {total} OR f.Currency <> {(int)YarnTrade.Api.Domain.Currency.USD})
            """).AnyAsync(ct))
            throw new ShipmentDraftFailure(caption, "مبلغ یا ارز کرایه با کرایهٔ قبلی همین نوع کانتینر در بارنامه متفاوت است.");
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT dbo.YarnPurchaseWaybillRates (BillId, EquipmentType, BaseUsd, ExtraUsd)
            VALUES ({billId}, {type}, {Money("baseUsd", rate.BaseUsd)}, {Money("extraUsd", rate.ExtraUsd)})
            """, ct);
    }
}
