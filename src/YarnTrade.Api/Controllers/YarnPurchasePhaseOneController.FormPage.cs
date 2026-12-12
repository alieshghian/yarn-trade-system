using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

public sealed partial class YarnPurchasePhaseOneController
{
    [HttpGet("navigate"), RequirePermission("commerce.view"), RequirePermission("purchases.view")]
    public async Task<IActionResult> NavigateInvoice(Guid? anchor,string direction,CancellationToken ct,string? kind = null)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        if (EntryNumberPrefix(kind) is null) return BadRequest();
        return Ok(new { id = await InvoiceNavigation.Seek(PurchaseEntryQuery(kind),anchor,direction,ct) });
    }

    public sealed record DirectoryRow(Guid Id,string Number,DateOnly Date,string Buyer,string Reference);

    [HttpPost("directory"), RequirePermission("commerce.view"), RequirePermission("purchases.view")]
    public async Task<IActionResult> PurchaseDirectory(WarehouseGridRequest request,CancellationToken ct,string? kind = null)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        if (EntryNumberPrefix(kind) is null) return BadRequest();
        var rows = db.Database.SqlQuery<DirectoryRow>($"""
            SELECT p.Id, p.InternalNumber Number, p.InvoiceDate Date, COALESCE(s.DisplayName,'') Buyer,
              COALESCE(bills.Numbers,p.BillOfLadingNumber,'') Reference
            FROM dbo.PurchaseInvoices p
            LEFT JOIN dbo.Persons s ON s.Id=p.SupplierId
            OUTER APPLY (SELECT STRING_AGG(CONVERT(nvarchar(max),vals.BillNumber),N'، ') Numbers FROM
              (SELECT DISTINCT b.BillNumber FROM dbo.PurchaseInvoiceItems i
               JOIN dbo.YarnPurchaseCargoAllocations a ON a.PurchaseInvoiceItemId=i.Id AND a.Status='Allocated'
               JOIN dbo.YarnPurchaseShipmentContainers c ON c.Id=a.ShipmentContainerId
               JOIN dbo.YarnPurchaseBillsOfLading b ON b.Id=c.BillOfLadingId WHERE i.PurchaseInvoiceId=p.Id) vals) bills
            """);
        if (kind is not null)
        {
            var ids = PurchaseEntryQuery(kind).Select(p => p.Id);
            rows = rows.Where(row => ids.Contains(row.Id));
        }
        var result=await ServerReportQuery.Run(rows,request,ct,["Number","Buyer","Date","Reference"],defaultSortColumn:"Number");
        return result.Result??Ok(result.Value);
    }

    [HttpGet("form-page"), RequirePermission("commerce.view"), RequirePermission("purchases.view")]
    public async Task<IActionResult> PurchaseFormPage(Guid? selectedId, CancellationToken ct,bool single=false,string? kind=null)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        if (EntryNumberPrefix(kind) is null) return BadRequest();
        var query = PurchaseEntryQuery(kind);
        if (kind is not null && selectedId.HasValue && !await query.AnyAsync(p => p.Id == selectedId.Value, ct)) return NotFound();
        var ids = single && selectedId.HasValue ? new List<Guid>() : await query.OrderByDescending(p => p.CreatedAtUtc).ThenByDescending(p => p.Id)
            .Select(p => p.Id).Take(single?1:25).ToListAsync(ct);
        if (selectedId.HasValue)
        {
            ids.Remove(selectedId.Value);
            ids.Insert(0, selectedId.Value);
        }
        if (ids.Count == 0) return Ok(Array.Empty<object>());
        var headers = await PageRows<FormPageHeader>(ids, keys => $"""
            SELECT p.Id, p.RowVersion, p.SupplierId, p.InternalNumber, p.ExternalInvoiceNumber, p.InvoiceDate, p.PaymentTerms,
                p.OrderNumber, CASE WHEN p.InternalNumber LIKE 'KP[0-9]%' THEN CONCAT(person.PersonCode, ' · ', brand.BrandName)
                    ELSE person.DisplayName END SupplierName, h.SupplierDispatchReference, h.Payer,
                CAST(CASE WHEN cargo.PurchaseInvoiceId IS NULL THEN 0 ELSE 1 END AS bit) AS HasAllocations
            FROM dbo.PurchaseInvoices p
            LEFT JOIN dbo.Persons person ON person.Id=p.SupplierId
            LEFT JOIN dbo.Brands brand ON brand.Id=p.BrandId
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
                i.NetWeight, i.GrossWeight, i.PackageCount, price.UnitPriceCny, y.Code YarnCode, COALESCE(NULLIF(y.ComprehensiveName,''),y.NameFa) YarnName
            FROM dbo.PurchaseInvoiceItems i
            LEFT JOIN dbo.YarnItems y ON y.Id=i.YarnItemId
            LEFT JOIN dbo.YarnPurchaseDraftLinePrices price ON price.InvoiceLineId = i.Id
            WHERE i.PurchaseInvoiceId IN ({keys})
            ORDER BY i.PurchaseInvoiceId, i.LineNumber, i.Id
            """).ToListAsync(ct);
        var byInvoice = items.ToLookup(i => i.PurchaseInvoiceId);
        return Ok(ids.Where(headers.ContainsKey).Select(id => new { header = headers[id], deferred = !detailed.Contains(id),
            items = byInvoice[id].Select(i => new { i.Id, i.YarnItemId, i.OriginalDescription, i.OriginalSpecification,
                i.YarnCode, i.YarnName, i.NetWeight, i.GrossWeight, i.PackageCount, unitPriceCny = Exact(i.UnitPriceCny) }) }));
    }

    private IQueryable<PurchaseInvoice> PurchaseEntryQuery(string? kind)
    {
        var query = db.PurchaseInvoices.AsNoTracking();
        return kind switch
        {
            "partnership" => query.Where(p => p.BusinessContractVersionId.HasValue),
            "partner" => query.Where(p => p.BusinessContractVersionId == null && EF.Functions.Like(p.InternalNumber, "KP[0-9]%")),
            "free" => query.Where(p => p.BusinessContractVersionId == null && EF.Functions.Like(p.InternalNumber, "KF[0-9]%")),
            _ => query
        };
    }

    // At most 26 typed parameters. SQL Server can seek the page's invoice IDs
    // directly even when a different invoice has many thousands of lines.
    private IQueryable<T> PageRows<T>(IReadOnlyCollection<Guid> ids, Func<string,string> query)
    {
        var placeholders = string.Join(",", Enumerable.Range(0, ids.Count).Select(i => "{" + i + "}"));
        return db.Database.SqlQueryRaw<T>(query(placeholders), ids.Cast<object>().ToArray());
    }

    private sealed record FormPageHeader(Guid Id, byte[] RowVersion, Guid SupplierId, string InternalNumber, string? ExternalInvoiceNumber,
        DateOnly InvoiceDate, string? PaymentTerms, string? OrderNumber, string? SupplierDispatchReference, string? SupplierName, string? Payer, bool HasAllocations);
    private sealed record FormPageItem(Guid Id, Guid PurchaseInvoiceId, Guid? YarnItemId, string OriginalDescription,
        string? OriginalSpecification, decimal NetWeight, decimal GrossWeight, int PackageCount, decimal? UnitPriceCny,string? YarnCode,string? YarnName);
}
