using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

public sealed partial class YarnPurchasePhaseOneController
{
    [HttpPut("invoices/{invoiceId:guid}/approved-form"), RequirePermission("commerce.edit"), RequirePermission("purchases.edit")]
    public async Task<IActionResult> SaveApprovedForm(Guid invoiceId, ApprovedPurchaseEdit input, CancellationToken ct)
    {
        if (!Enabled) return NotFound();
        if (input.RowVersion is not { Length: 8 } || input.InvoiceDate == default || input.InvoiceDate > DateOnly.FromDateTime(DateTime.Today)
            || input.ExternalInvoiceNumber?.Length > 120 || input.PaymentTerms?.Length > 250
            || !ValidHeader(input.SupplierDispatchReference, input.Payer) || input.Items is not { Count: > 0 and <= 200 }
            || input.Items.Any(line => line is null || line.YarnItemId == Guid.Empty || line.NetWeight <= 0 || line.GrossWeight <= line.NetWeight
                || line.PackageCount < 0 || !FitsPrecision(line.NetWeight) || !FitsPrecision(line.GrossWeight)
                || !ValidDraftPrice(line.UnitPriceCny, line.NetWeight)))
            return BadRequest(new { code = "INVALID_PURCHASE_DRAFT" });
        var submittedIds = input.Items.Where(line => line.Id.HasValue).Select(line => line.Id!.Value).ToArray();
        var totalNet = input.Items.Sum(line => line.NetWeight);
        var totalGross = input.Items.Sum(line => line.GrossWeight);
        var totalPackages = input.Items.Sum(line => (long)line.PackageCount);
        if (submittedIds.Distinct().Count() != submittedIds.Length || !FitsPrecision(totalNet)
            || !FitsPrecision(totalGross) || totalPackages > int.MaxValue) return BadRequest();

        return await InTransaction(async () =>
        {
            var invoice = await db.PurchaseInvoices.FromSqlInterpolated($"""
                SELECT * FROM dbo.PurchaseInvoices WITH (UPDLOCK,HOLDLOCK) WHERE Id = {invoiceId}
                """).SingleOrDefaultAsync(ct);
            if (invoice is null) return NotFound();
            if (!invoice.RowVersion.SequenceEqual(input.RowVersion)) return Conflict(new { code = "CONCURRENCY_CONFLICT" });
            if (invoice.Status != DocumentStatus.Draft || invoice.Currency != Currency.CNY || await ReadCurrencyAsync(invoiceId, ct) is not null
                || invoice.PurchaseOrderId is not Guid orderId || invoice.BusinessContractVersionId is not Guid contractId)
                return Conflict(new { code = "APPROVED_FORM_DRAFT_REQUIRED" });
            if (!await db.BusinessContractVersions.AnyAsync(x => x.Id == contractId && x.PartnerPersonId.HasValue && x.EffectiveFrom <= input.InvoiceDate, ct))
                return BadRequest(new { code = "PURCHASE_CONTRACT_NOT_EFFECTIVE" });
            var saved = await db.PurchaseInvoiceItems.Where(line => line.PurchaseInvoiceId == invoiceId).ToDictionaryAsync(line => line.Id, ct);
            if (saved.Count != submittedIds.Length || submittedIds.Any(id => !saved.ContainsKey(id)))
                return Conflict(new { code = "PURCHASE_LINES_CHANGED" });
            var linked = (await db.Database.SqlQuery<Guid>($"""
                SELECT a.PurchaseInvoiceItemId AS Value FROM dbo.YarnPurchaseCargoAllocations a
                JOIN dbo.PurchaseInvoiceItems i ON i.Id = a.PurchaseInvoiceItemId WHERE i.PurchaseInvoiceId = {invoiceId}
                UNION SELECT InventoryMovements.PurchaseInvoiceItemId AS Value FROM dbo.InventoryMovements
                JOIN dbo.PurchaseInvoiceItems i ON i.Id = InventoryMovements.PurchaseInvoiceItemId WHERE i.PurchaseInvoiceId = {invoiceId}
                """).ToListAsync(ct)).ToHashSet();
            var yarnIds = input.Items.Where(line => line.Id is not Guid id || saved[id].YarnItemId != line.YarnItemId)
                .Select(line => line.YarnItemId).Distinct().ToArray();
            var allowedYarns = await db.PurchaseOrderItems.Where(item => item.PurchaseOrderId == orderId && item.Unit == "KG")
                .Select(item => item.YarnItemId).Distinct().ToArrayAsync(ct);
            var yarns = await db.YarnItems.AsNoTracking().Where(item => item.IsActive && yarnIds.Contains(item.Id))
                .ToDictionaryAsync(item => item.Id, item => item.ComprehensiveName ?? item.NameFa ?? item.Code, ct);
            if (yarns.Count != yarnIds.Length || yarnIds.Except(allowedYarns).Any()) return BadRequest(new { code = "PURCHASE_YARN_NOT_IN_ORDER" });
            foreach (var line in input.Items)
            {
                if (line.Id is not Guid id) continue;
                var existing = saved[id];
                if ((linked.Contains(id) || existing.ContainerId.HasValue) && (existing.YarnItemId != line.YarnItemId
                    || existing.NetWeight != line.NetWeight || existing.GrossWeight != line.GrossWeight || existing.PackageCount != line.PackageCount))
                    return Conflict(new { code = "PURCHASE_LINE_ALREADY_ALLOCATED" });
            }

            // No entity has been changed yet. Rejecting a freight edit also rejects the invoice edit.
            var failure = await WriteFreightShares(invoiceId, input.Freight ?? [], ct);
            if (failure is not null) return failure;
            var lastLine = saved.Values.Select(line => line.LineNumber).DefaultIfEmpty().Max();
            var prices = new List<(PurchaseInvoiceItem Item, decimal? Price)>();
            foreach (var line in input.Items)
            {
                var item = line.Id is Guid id ? saved[id] : new PurchaseInvoiceItem
                {
                    PurchaseInvoiceId = invoiceId, LineNumber = ++lastLine, OriginalDescription = yarns[line.YarnItemId]
                };
                if (item.YarnItemId != line.YarnItemId) item.OriginalDescription = yarns[line.YarnItemId];
                item.YarnItemId = line.YarnItemId;
                item.NetWeight = line.NetWeight;
                item.GrossWeight = line.GrossWeight;
                item.PackageCount = line.PackageCount;
                if (!line.Id.HasValue) db.PurchaseInvoiceItems.Add(item);
                prices.Add((item, line.UnitPriceCny));
            }
            invoice.InvoiceDate = input.InvoiceDate;
            invoice.ExternalInvoiceNumber = input.ExternalInvoiceNumber?.Trim();
            invoice.PaymentTerms = input.PaymentTerms?.Trim();
            invoice.TotalNetWeight = totalNet;
            invoice.TotalGrossWeight = totalGross;
            invoice.TotalPackages = (int)totalPackages;
            invoice.UpdatedAtUtc = DateTime.UtcNow;
            await WriteHeader(invoiceId, input.SupplierDispatchReference, input.Payer, ct);
            await db.SaveChangesAsync(ct);
            foreach (var (item, price) in prices)
                if (price.HasValue) await WriteDraftPrice(item.Id, price.Value, ct);
            return Ok(new { invoice.Id, invoice.RowVersion });
        }, ct);
    }

    public sealed record ApprovedPurchaseEdit(byte[] RowVersion, DateOnly InvoiceDate, string? ExternalInvoiceNumber, string? PaymentTerms,
        string? SupplierDispatchReference, string? Payer, IReadOnlyList<ApprovedPurchaseLine> Items, IReadOnlyList<FreightSharesInput>? Freight);
    public sealed record ApprovedPurchaseLine(Guid? Id, Guid YarnItemId, decimal NetWeight, decimal GrossWeight, int PackageCount, decimal? UnitPriceCny = null);

    [HttpGet("invoices/{invoiceId:guid}/approved-lines"), RequirePermission("commerce.view"), RequirePermission("purchases.view")]
    public async Task<IActionResult> ReadApprovedLines(Guid invoiceId, CancellationToken ct)
    {
        if (!Enabled || !await db.PurchaseInvoices.AnyAsync(invoice => invoice.Id == invoiceId, ct)) return NotFound();
        var prices = await db.Database.SqlQuery<ApprovedLinePrice>($"""
            SELECT i.Id, p.UnitPriceCny FROM dbo.PurchaseInvoiceItems i
            JOIN dbo.YarnPurchaseDraftLinePrices p ON p.InvoiceLineId = i.Id WHERE i.PurchaseInvoiceId = {invoiceId}
            """).ToArrayAsync(ct);
        return Ok(prices.Select(price => new { price.Id, UnitPriceCny = Exact(price.UnitPriceCny) }));
    }

    private static bool ValidDraftPrice(decimal? price, decimal weight) => !price.HasValue ||
        price.Value >= 0 && FitsPrecision(price.Value) && decimal.Round(price.Value * weight, 6) < 100_000_000_000_000m;

    private Task WriteDraftPrice(Guid lineId, decimal price, CancellationToken ct) => db.Database.ExecuteSqlInterpolatedAsync($"""
        UPDATE dbo.YarnPurchaseDraftLinePrices SET UnitPriceCny = {Money("draftPrice", price)} WHERE InvoiceLineId = {lineId};
        IF @@ROWCOUNT = 0 INSERT dbo.YarnPurchaseDraftLinePrices(InvoiceLineId, UnitPriceCny) VALUES ({lineId}, {Money("insertPrice", price)});
        """, ct);

    private sealed record ApprovedLinePrice(Guid Id, decimal UnitPriceCny);
}
