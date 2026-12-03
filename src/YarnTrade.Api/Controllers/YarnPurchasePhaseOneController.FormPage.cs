using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

public sealed partial class YarnPurchasePhaseOneController
{
    [HttpGet("form-page"), RequirePermission("commerce.view"), RequirePermission("purchases.view")]
    public async Task<IActionResult> PurchaseFormPage(Guid? selectedId, CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        var ids = await db.PurchaseInvoices.AsNoTracking().OrderByDescending(p => p.InvoiceDate).ThenBy(p => p.Id)
            .Select(p => p.Id).Take(25).ToListAsync(ct);
        if (selectedId.HasValue)
        {
            ids.Remove(selectedId.Value);
            ids.Insert(0, selectedId.Value);
        }
        if (ids.Count == 0) return Ok(Array.Empty<object>());
        var headers = await PageRows<FormPageHeader>(ids, keys => $"""
            SELECT p.Id, p.RowVersion, p.SupplierId, p.InternalNumber, p.ExternalInvoiceNumber, p.InvoiceDate, p.PaymentTerms,
                p.OrderNumber, h.SupplierDispatchReference, h.Payer,
                CAST(CASE WHEN cargo.PurchaseInvoiceId IS NULL THEN 0 ELSE 1 END AS bit) AS HasAllocations
            FROM dbo.PurchaseInvoices p
            LEFT JOIN dbo.YarnPurchaseInvoiceHeaders h ON h.PurchaseInvoiceId = p.Id
            LEFT JOIN (
                SELECT DISTINCT i.PurchaseInvoiceId FROM dbo.YarnPurchaseCargoAllocations a
                JOIN dbo.PurchaseInvoiceItems i ON i.Id = a.PurchaseInvoiceItemId
                WHERE a.Status = 'Allocated' AND i.PurchaseInvoiceId IN ({keys})
            ) cargo ON cargo.PurchaseInvoiceId = p.Id
            WHERE p.Id IN ({keys})
            """).ToDictionaryAsync(p => p.Id, ct);
        ids.RemoveAll(id => !headers.ContainsKey(id));
        if (ids.Count == 0) return Ok(Array.Empty<object>());
        var detailed = ids.Where(id => id == ids[0] || id == ids[^1] || headers[id].HasAllocations).ToHashSet();
        var items = await PageRows<FormPageItem>(detailed, keys => $"""
            SELECT i.Id, i.PurchaseInvoiceId, i.YarnItemId, i.OriginalDescription, i.OriginalSpecification,
                i.NetWeight, i.GrossWeight, i.PackageCount, price.UnitPriceCny
            FROM dbo.PurchaseInvoiceItems i
            LEFT JOIN dbo.YarnPurchaseDraftLinePrices price ON price.InvoiceLineId = i.Id
            WHERE i.PurchaseInvoiceId IN ({keys})
            ORDER BY i.PurchaseInvoiceId, i.LineNumber, i.Id
            """).ToListAsync(ct);
        var byInvoice = items.ToLookup(i => i.PurchaseInvoiceId);
        return Ok(ids.Where(headers.ContainsKey).Select(id => new { header = headers[id], deferred = !detailed.Contains(id),
            items = byInvoice[id].Select(i => new { i.Id, i.YarnItemId, i.OriginalDescription, i.OriginalSpecification,
                i.NetWeight, i.GrossWeight, i.PackageCount, unitPriceCny = Exact(i.UnitPriceCny) }) }));
    }

    // At most 26 typed parameters. SQL Server can seek the page's invoice IDs
    // directly even when a different invoice has many thousands of lines.
    private IQueryable<T> PageRows<T>(IReadOnlyCollection<Guid> ids, Func<string,string> query)
    {
        var placeholders = string.Join(",", Enumerable.Range(0, ids.Count).Select(i => "{" + i + "}"));
        return db.Database.SqlQueryRaw<T>(query(placeholders), ids.Cast<object>().ToArray());
    }

    private sealed record FormPageHeader(Guid Id, byte[] RowVersion, Guid SupplierId, string InternalNumber, string? ExternalInvoiceNumber,
        DateOnly InvoiceDate, string? PaymentTerms, string? OrderNumber, string? SupplierDispatchReference, string? Payer, bool HasAllocations);
    private sealed record FormPageItem(Guid Id, Guid PurchaseInvoiceId, Guid? YarnItemId, string OriginalDescription,
        string? OriginalSpecification, decimal NetWeight, decimal GrossWeight, int PackageCount, decimal? UnitPriceCny);
}
