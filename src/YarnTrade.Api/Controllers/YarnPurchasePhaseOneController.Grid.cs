using System.Globalization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

public sealed partial class YarnPurchasePhaseOneController
{
    [HttpPost("invoices/{id:guid}/items/query"), RequirePermission("commerce.view"), RequirePermission("purchases.view")]
    public async Task<IActionResult> QueryInvoiceItems(Guid id, WarehouseGridRequest request, CancellationToken ct)
    {
        if (!Enabled || !await db.PurchaseInvoices.AnyAsync(x => x.Id == id, ct)) return NotFound();
        if (request.Search?.Length > 256 || request.OptionsSearch?.Length > 256 || request.Filters?.Count > 20 || request.Sort?.Count > 20)
            return BadRequest();
        var rows = db.Database.SqlQuery<OperationalLine>($"""
            SELECT COALESCE(a.Id, i.Id) AS Id, i.Id AS InvoiceLineId, CAST(i.LineNumber AS decimal(20,6)) LineNumber,
                i.OriginalDescription AS Yarn,
                CASE a.Packaging WHEN 'SACK' THEN N'گونی' WHEN 'CARTON' THEN N'کارتن' WHEN 'PALLET' THEN N'پالت'
                    WHEN 'BALE' THEN N'عدل' WHEN 'OTHER' THEN N'سایر' END AS Packaging,
                CAST(COALESCE(a.PackageCount, i.PackageCount) AS decimal(20,6)) AS PackageCount,
                COALESCE(a.NetWeightKg, i.NetWeight) AS NetWeight, COALESCE(a.GrossWeightKg, i.GrossWeight) AS GrossWeight,
                CAST(f.AmountCny / NULLIF(i.NetWeight, 0) AS decimal(26,6)) AS UnitPriceCNY,
                CASE WHEN a.Id IS NULL OR a.Id = (
                    SELECT TOP (1) firstAllocation.Id FROM dbo.YarnPurchaseCargoAllocations firstAllocation
                    WHERE firstAllocation.PurchaseInvoiceItemId = i.Id AND firstAllocation.Status = 'Allocated'
                    ORDER BY firstAllocation.Id
                ) THEN f.AmountCny END AS LineAmount,
                p.OrderNumber AS OrderReference, a.CommercialCbm AS Cbm,
                CAST(a.CommercialCbm * 1000 / NULLIF(a.NetWeightKg, 0) AS decimal(26,6)) AS CbmPerTon,
                COALESCE(c.ContainerNumber, legacy.ContainerNumber) AS ContainerNumber,
                COALESCE(b.BillNumber, legacy.BillOfLadingNumber) AS BillOfLading
            FROM dbo.PurchaseInvoiceItems i
            JOIN dbo.PurchaseInvoices p ON p.Id = i.PurchaseInvoiceId
            LEFT JOIN dbo.PurchaseContainers legacy ON legacy.Id = i.ContainerId AND legacy.PurchaseInvoiceId = p.Id
            LEFT JOIN dbo.YarnPurchaseCargoAllocations a ON a.PurchaseInvoiceItemId = i.Id AND a.Status = 'Allocated'
            LEFT JOIN dbo.YarnPurchaseShipmentContainers c ON c.Id = a.ShipmentContainerId
            LEFT JOIN dbo.YarnPurchaseBillsOfLading b ON b.Id = c.BillOfLadingId
            LEFT JOIN dbo.YarnPurchaseCurrencySnapshots s ON s.PurchaseInvoiceId = p.Id
            OUTER APPLY (
                SELECT stored.AmountCny FROM OPENJSON(s.FinalizedLinesJson)
                WITH (InvoiceLineId uniqueidentifier, AmountCny decimal(20,6)) stored WHERE stored.InvoiceLineId = i.Id
            ) f
            WHERE i.PurchaseInvoiceId = {id}
            """);
        var page = await ServerReportQuery.Run(rows, request with { PageSize = Math.Clamp(request.PageSize, 1, 100) }, ct,
            [nameof(OperationalLine.LineNumber), nameof(OperationalLine.Yarn), nameof(OperationalLine.Packaging),
             nameof(OperationalLine.PackageCount), nameof(OperationalLine.NetWeight), nameof(OperationalLine.GrossWeight),
             nameof(OperationalLine.UnitPriceCNY), nameof(OperationalLine.LineAmount), nameof(OperationalLine.OrderReference),
             nameof(OperationalLine.Cbm), nameof(OperationalLine.CbmPerTon), nameof(OperationalLine.ContainerNumber), nameof(OperationalLine.BillOfLading)],
            defaultSortColumn: nameof(OperationalLine.LineNumber));
        if (page.Result is OkObjectResult { Value: ServerGridPage<OperationalLine> result })
            return Ok(new
            {
                items = result.Items.Select(x => new
                {
                    x.Id, x.InvoiceLineId, x.LineNumber, x.Yarn, x.Packaging, x.PackageCount, x.NetWeight, x.GrossWeight,
                    UnitPriceCNY = Exact(x.UnitPriceCNY), LineAmount = Exact(x.LineAmount),
                    x.OrderReference, x.Cbm, x.CbmPerTon, x.ContainerNumber, x.BillOfLading
                }),
                result.Total, result.Page, result.PageSize,
                filterValues = result.FilterValues?.Select(value => request.OptionsColumn is "unitPriceCNY" or "lineAmount" && value is decimal number
                    ? (object?)Exact(number) : value)
            });
        return page.Result ?? StatusCode(500);
    }

    private static string? Exact(decimal? value) => value?.ToString("0.######", CultureInfo.InvariantCulture);

    public sealed class OperationalLine
    {
        public Guid Id { get; set; }
        public Guid InvoiceLineId { get; set; }
        public decimal LineNumber { get; set; }
        public string? Yarn { get; set; }
        public string? Packaging { get; set; }
        public decimal PackageCount { get; set; }
        public decimal NetWeight { get; set; }
        public decimal GrossWeight { get; set; }
        public decimal? UnitPriceCNY { get; set; }
        public decimal? LineAmount { get; set; }
        public string? OrderReference { get; set; }
        public decimal? Cbm { get; set; }
        public decimal? CbmPerTon { get; set; }
        public string? ContainerNumber { get; set; }
        public string? BillOfLading { get; set; }
    }
}
