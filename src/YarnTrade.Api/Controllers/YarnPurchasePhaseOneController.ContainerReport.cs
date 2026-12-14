using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

public sealed partial class YarnPurchasePhaseOneController
{
    public sealed record ContainerReportRow(Guid Id,Guid BillId,string Supplier,string ContainerNumber,string BillNumber,
        string PurchaseKind,DateOnly? LoadedOn,DateOnly? ShippedOn,DateOnly? ArrivedOn,DateOnly? ClearedOn,
        DateOnly? DomesticSentOn,DateOnly? ReceivedOn,decimal NetKg,decimal DispatchedKg,decimal ReceivedKg,
        decimal ResolvedKg,decimal RemainingKg,string Status);

    private IQueryable<ContainerReportRow> ContainerReportRows(string language) =>
        db.Database.SqlQuery<ContainerReportRow>($"""
            SELECT j.Id,j.BillId,COALESCE(labels.Suppliers,'') Supplier,j.ContainerNumber,j.BillNumber,
                COALESCE(labels.Kinds,'') PurchaseKind,j.LoadedOn,j.ShippedOn,j.ArrivedOn,j.ClearedOn,
                domestic.SentOn DomesticSentOn,COALESCE(domestic.ReceivedOn,CONVERT(date,legacy.ReceivedAtUtc)) ReceivedOn,
                j.NetKg,COALESCE(domestic.DispatchedKg,0) DispatchedKg,
                COALESCE(delivered.ReceivedKg,0)+COALESCE(historical.ReceivedKg,0) ReceivedKg,
                COALESCE(delivered.ResolvedKg,0) ResolvedKg,
                j.NetKg-COALESCE(delivered.ReceivedKg,0)-COALESCE(delivered.ResolvedKg,0)-COALESCE(historical.ReceivedKg,0) RemainingKg,
                CASE WHEN (COALESCE(delivered.ReceiptLines,0)>0 OR legacy.ContainerId IS NOT NULL)
                          AND j.NetKg<=COALESCE(delivered.ReceivedKg,0)+COALESCE(delivered.ResolvedKg,0)+COALESCE(historical.ReceivedKg,0)
                          AND COALESCE(delivered.UnresolvedLines,0)=0 AND COALESCE(historical.UnresolvedLines,0)=0 THEN 'received'
                    WHEN COALESCE(delivered.ReceiptLines,0)>0 OR legacy.ContainerId IS NOT NULL THEN 'partial'
                    WHEN domestic.SentOn IS NOT NULL THEN 'dispatched' ELSE j.Stage END Status
            FROM dbo.YarnShipmentJourneyReport j
            LEFT JOIN dbo.YarnPurchaseContainerReceipts legacy ON legacy.ContainerId=j.Id
            LEFT JOIN (
             SELECT d.ContainerId,
                 STRING_AGG(CASE WHEN d.Category=0 THEN CONVERT(nvarchar(max),d.DisplayValue) END,N' · ') WITHIN GROUP (ORDER BY d.SortValue) Suppliers,
                 STRING_AGG(CASE WHEN d.Category=1 THEN CONVERT(nvarchar(max),d.DisplayValue) END,N' · ') WITHIN GROUP (ORDER BY d.SortValue) Kinds
             FROM (
               SELECT DISTINCT src.ContainerId, dim.Category,dim.SupplierId,dim.DisplayValue,dim.SortValue
               FROM (
                 SELECT l.ContainerId,l.SupplierId,l.PurchaseKind Kind FROM dbo.YarnLoadingContributions l
                 UNION ALL
                 SELECT a.ShipmentContainerId,p.SupplierId,
                    CASE WHEN p.BusinessContractVersionId IS NOT NULL THEN 'PARTNERSHIP'
                         WHEN p.InternalNumber LIKE 'KP%' THEN 'PARTNER_SALE' ELSE 'DIRECT' END
                 FROM dbo.YarnPurchaseCargoAllocations a
                 JOIN dbo.PurchaseInvoiceItems i ON i.Id=a.PurchaseInvoiceItemId
                 JOIN dbo.PurchaseInvoices p ON p.Id=i.PurchaseInvoiceId
                 WHERE a.Status='Allocated' AND p.Status<>{(int)DocumentStatus.Reversed}
               ) src
               LEFT JOIN dbo.Persons names ON names.Id=src.SupplierId
               CROSS APPLY (VALUES
                 (0,src.SupplierId,names.DisplayName,names.DisplayName),
                 (1,NULL,CASE src.Kind
                    WHEN 'PARTNERSHIP' THEN CASE {language} WHEN 'en' THEN N'Partnership purchase' WHEN 'zh' THEN N'合伙采购' ELSE N'خرید شراکتی' END
                    WHEN 'PARTNER_SALE' THEN CASE {language} WHEN 'en' THEN N'Purchase from partner' WHEN 'zh' THEN N'向合作伙伴采购' ELSE N'خرید از شریک' END
                    ELSE CASE {language} WHEN 'en' THEN N'Independent purchase' WHEN 'zh' THEN N'自主采购' ELSE N'خرید آزاد' END END,src.Kind)
               ) dim(Category,SupplierId,DisplayValue,SortValue)
             ) d
             GROUP BY d.ContainerId
            ) labels ON labels.ContainerId=j.Id
            OUTER APPLY(
                SELECT MAX(w.SentOn) SentOn,MAX(r.ReceiptDate) ReceivedOn,SUM(l.NetKg) DispatchedKg
                FROM dbo.YarnDomesticWaybills w JOIN dbo.YarnDomesticWaybillLines l ON l.WaybillId=w.Id
                OUTER APPLY (SELECT MAX(d.ReceivedOn) ReceiptDate FROM dbo.YarnDomesticReceipts d WHERE d.WaybillId=w.Id
                    AND NOT EXISTS(SELECT 1 FROM dbo.YarnDomesticReceiptChanges history WHERE history.ReceiptId=d.Id)) r
                WHERE w.ContainerId=j.Id
            ) domestic
            OUTER APPLY(
                SELECT SUM(perLine.NetKg) ReceivedKg,SUM(perLine.ShortKg) ResolvedKg,SUM(perLine.ReceiptCount) ReceiptLines,
                    SUM(CASE WHEN d.Packages>COALESCE(perLine.Packages,0) OR d.GrossKg>COALESCE(perLine.GrossKg,0) THEN 1 ELSE 0 END) UnresolvedLines
                FROM dbo.YarnDomesticWaybillLines d JOIN dbo.YarnDomesticWaybills w ON w.Id=d.WaybillId
                OUTER APPLY (SELECT SUM(l.NetKg) NetKg,SUM(l.ShortNetKg) ShortKg,SUM(l.Packages+l.ShortPackages) Packages,
                    SUM(l.GrossKg+l.ShortGrossKg) GrossKg,COUNT(*) ReceiptCount
                    FROM dbo.YarnActiveDomesticReceiptLines l WHERE l.WaybillLineId=d.Id) perLine
                WHERE w.ContainerId=j.Id
            ) delivered
            OUTER APPLY(
                SELECT SUM(CASE WHEN d.CorrectedAtUtc IS NULL THEN COALESCE(d.ActualNetKg,a.NetWeightKg) ELSE a.NetWeightKg END) ReceivedKg,
                    SUM(CASE WHEN d.AllocationId IS NOT NULL AND d.CorrectedAtUtc IS NULL THEN 1 ELSE 0 END) UnresolvedLines
                FROM dbo.YarnPurchaseCargoAllocations a LEFT JOIN dbo.YarnPurchaseReceiptDiscrepancies d ON d.AllocationId=a.Id
                WHERE legacy.ContainerId IS NOT NULL AND a.ShipmentContainerId=j.Id AND a.Status='Allocated'
            ) historical
            """);

    [HttpPost("container-report/query"), RequirePermission("commerce.view"), RequirePermission("purchases.view")]
    public async Task<IActionResult> ContainerReport(WarehouseGridRequest input,CancellationToken ct,[FromQuery] string? language=null,[FromQuery] bool completed=false)
    {
        if (!Enabled||!runtime.Restored)return NotFound();
        language=language is "en" or "zh" ? language : "fa";
        var rows = ContainerReportRows(language);
        rows = completed ? rows.Where(row => row.Status == "received") : rows.Where(row => row.Status != "received");
        if (string.IsNullOrWhiteSpace(input.Search) && input.OptionsColumn is null &&
            input.Filters is not { Count: > 0 } && input.Sort is not { Count: > 0 })
        {
            // Keep the receipt status predicate in SQL for the count, page keys, and details.
            var keys = rows.Select(row => new { row.Id, row.BillNumber });
            var page = Math.Clamp(input.Page, 1, 1000000);
            var size = Math.Clamp(input.PageSize, 1, 500);
            var total = await keys.CountAsync(ct);
            if (total <= (page - 1) * size)
                return Ok(new ServerGridPage<ContainerReportRow>([], total, page, size));
            var selected = await keys.OrderBy(x => x.BillNumber).ThenBy(x => x.Id)
                .Skip((page - 1) * size).Take(size).Select(x => x.Id).ToArrayAsync(ct);
            var details = await rows.Where(x => selected.Contains(x.Id)).ToDictionaryAsync(x => x.Id, ct);
            if (details.Count == selected.Length)
                return Ok(new ServerGridPage<ContainerReportRow>(selected.Select(id => details[id]).ToArray(), total, page, size));
            // A shipment may change between the key and detail reads. Retain the normal report in that case.
        }
        var result=await ServerReportQuery.Run(rows,input,ct,
            ["Supplier","ContainerNumber","BillNumber","PurchaseKind","LoadedOn","ShippedOn","ArrivedOn","ClearedOn",
                "DomesticSentOn","ReceivedOn","NetKg","DispatchedKg","ReceivedKg","ResolvedKg","RemainingKg","Status"],
            defaultSortColumn:"BillNumber",sqlServerIdentifiers:true,skipUnneededSqlNormalization:true,exactSearchByKey:true);
        return result.Result??Ok(result.Value);
    }

    private sealed record ContainerInvoice(Guid Id,string Number,string Supplier,string PurchaseKind,bool Linked);
    private sealed record FreightDocument(Guid Id,string Name,string Category);

    [HttpGet("container-report/{containerId:guid}/documents"), RequirePermission("commerce.view"), RequirePermission("purchases.view")]
    public async Task<IActionResult> ContainerReportDocuments(Guid containerId,CancellationToken ct)
    {
        if (!Enabled||!runtime.Restored)return NotFound();
        if (!await Journeys().AnyAsync(x=>x.Id==containerId,ct))return NotFound();
        var invoices=await db.Database.SqlQuery<ContainerInvoice>($"""
            SELECT DISTINCT p.Id,p.InternalNumber Number,s.DisplayName Supplier,
                CASE WHEN p.BusinessContractVersionId IS NOT NULL THEN 'PARTNERSHIP'
                    WHEN p.InternalNumber LIKE 'KP%' THEN 'PARTNER_SALE' ELSE 'DIRECT' END PurchaseKind,
                CAST(CASE WHEN link.InvoiceId IS NULL THEN 0 ELSE 1 END AS bit) Linked
            FROM dbo.YarnPurchaseCargoAllocations a JOIN dbo.PurchaseInvoiceItems i ON i.Id=a.PurchaseInvoiceItemId
            JOIN dbo.PurchaseInvoices p ON p.Id=i.PurchaseInvoiceId JOIN dbo.Persons s ON s.Id=p.SupplierId
            LEFT JOIN dbo.YarnLoadingInvoices link ON link.InvoiceId=p.Id
            WHERE a.ShipmentContainerId={containerId} AND a.Status='Allocated' AND p.Status<>{(int)DocumentStatus.Reversed}
            """).OrderBy(x=>x.Number).ToListAsync(ct);
        var attachments=await db.Database.SqlQuery<FreightDocument>($"""
            SELECT a.Id,a.OriginalFileName Name,d.Category
            FROM dbo.YarnPurchaseShipmentDocuments d JOIN dbo.Attachments a ON a.Id=d.AttachmentId
            WHERE d.ShipmentContainerId={containerId}
            """).ToListAsync(ct);
        return Ok(new {invoices,attachments});
    }

    private sealed record ContainerTransitionResult(Guid Id,string ContainerNumber,string Status);

    [HttpPost("container-report/{stage}/confirm"), RequirePermission("commerce.edit"), RequirePermission("purchases.edit")]
    public async Task<IActionResult> ConfirmContainerReportSelection(string stage,JourneyTransition input,CancellationToken ct)
    {
        if (!Enabled||!runtime.Restored)return NotFound();
        if (stage is not ("arrived" or "cleared") || !ValidJourneyDate(input.Date) ||
            input.ContainerIds is not {Length:>0 and <=1000})return BadRequest();
        var ids=input.ContainerIds.Distinct().Order().ToArray();
        return await InTransaction(async ()=>{
            var results=new List<ContainerTransitionResult>(ids.Length);
            var eligible=new List<Guid>();
            foreach(var id in ids)
            {
                var container=await LockContainer(id,ct);
                var row=container is null?null:await Journeys().SingleOrDefaultAsync(x=>x.Id==id,ct);
                if (row is null){results.Add(new(id,container?.ContainerNumber??"","missing"));continue;}
                var previous=stage=="arrived"?row.ShippedOn:row.ArrivedOn;
                var current=stage=="arrived"?row.ArrivedOn:row.ClearedOn;
                if(current==input.Date){results.Add(new(id,row.ContainerNumber,"unchanged"));continue;}
                if (row.Stage!=PreviousStage(stage)||previous is null){results.Add(new(id,row.ContainerNumber,"notEligible"));continue;}
                if (input.Date<previous){results.Add(new(id,row.ContainerNumber,"invalidDate"));continue;}
                eligible.Add(id);
                results.Add(new(id,row.ContainerNumber,"registered"));
            }
            if(eligible.Count>0 && await ConfirmJourney(stage,new(eligible.ToArray(),input.Date),ct) is not OkObjectResult)
                return Conflict(new {error="وضعیت بار تغییر کرده است. گزارش را بازخوانی کنید."});
            return Ok(results);
        },ct);
    }
}
