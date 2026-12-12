using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

public sealed partial class YarnPurchasePhaseOneController
{
    public sealed record LoadingInvoiceResult(Guid Id, string InternalNumber, string Supplier, bool DirectPurchase);
    private sealed record SourceCargo(Guid Id, Guid SupplierId, Guid? ContractVersionId, string PurchaseKind,
        string Description, Guid? YarnItemId, Guid? YarnColorId, int Packages, decimal GrossKg, decimal NetKg, decimal Cbm,string Packaging,
        Guid? PurchaseOrderId, Guid ContainerId, string ContainerNumber, string ContainerType, string? Origin, string? Destination);

    [HttpPost("journeys/bills/{billId:guid}/invoice-drafts"), RequirePermission("commerce.edit"), RequirePermission("purchases.create")]
    public async Task<IActionResult> IssueLoadingInvoices(Guid billId, DateOnly date, CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        if (!ValidJourneyDate(date)) return BadRequest();
        return await InTransaction(async () =>
        {
            var bill = await LockedLoadingBill(billId, ct);
            if(bill==null)return NotFound();
            var existing = await db.Database.SqlQuery<LoadingInvoiceResult>($"""
                SELECT p.Id,p.InternalNumber,s.DisplayName Supplier,
                    CONVERT(bit,CASE WHEN p.BusinessContractVersionId IS NULL AND NOT EXISTS (
                        SELECT 1 FROM dbo.PurchaseInvoiceItems i
                        JOIN dbo.YarnLoadingContributions cargo ON i.Id=cargo.Id AND cargo.PurchaseKind='PARTNERSHIP'
                        WHERE i.PurchaseInvoiceId=p.Id
                    ) THEN 1 ELSE 0 END) AS DirectPurchase
                FROM dbo.YarnLoadingInvoices link
                JOIN dbo.PurchaseInvoices p ON p.Id=link.InvoiceId
                JOIN dbo.Persons s ON s.Id=p.SupplierId
                WHERE link.BillId={billId}
                """).OrderBy(row => row.InternalNumber).ToListAsync(ct);
            if ((await db.Database.SqlQuery<string>($"""
                SELECT DISTINCT TransportMode AS Value FROM dbo.YarnPurchaseShipmentContainers
                WHERE BillOfLadingId={billId} AND TransportMode IS NOT NULL
                """).Take(2).ToListAsync(ct)).Count > 1) return InvoiceTransportConflict();
            if (await db.Database.SqlQuery<int>($"""
                SELECT COUNT(*) AS Value FROM dbo.YarnPurchaseShipmentContainers
                WHERE BillOfLadingId={billId} AND ContainerType=N'TRUCK'
                """).SingleAsync(ct) > 1)
                return BadRequest(new { error = "برای هر تراک فاکتور جداگانه ثبت کنید." });
            var cargo=await db.Database.SqlQuery<SourceCargo>($"""
                SELECT l.Id,l.SupplierId,l.ContractVersionId,l.PurchaseKind,l.Description,l.YarnItemId,l.YarnColorId,
                    l.Packages,l.GrossKg,l.NetKg,l.Cbm,l.Packaging,oi.PurchaseOrderId,c.Id ContainerId,c.ContainerNumber,c.ContainerType,j.Origin,j.Destination
                FROM dbo.YarnPurchaseShipmentContainers c JOIN dbo.YarnShipmentJourney j ON j.ContainerId=c.Id
                JOIN dbo.YarnLoadingContributions l ON l.ContainerId=c.Id LEFT JOIN dbo.PurchaseOrderItems oi ON oi.Id=l.PurchaseOrderItemId
                WHERE c.BillOfLadingId={billId}
                    AND NOT EXISTS(SELECT 1 FROM dbo.YarnPurchaseCargoAllocations a WHERE a.Id=l.Id AND a.Status='Allocated')
                    AND NOT EXISTS(SELECT 1 FROM dbo.YarnPurchasePackingDetails detail WHERE detail.ContributionId=l.Id)
                """).OrderBy(x=>x.ContainerNumber).ThenBy(x=>x.Id).ToListAsync(ct);
            if (cargo.Count == 0)
                return existing.Count > 0 ? Ok(existing) : Conflict(new {error="بارگیری ثبت نشده است. فاکتور خرید موجود را از مسیر اتصال انتخاب کنید."});
            var issued = existing;
            var freightTargets = new Dictionary<Guid,Guid>();
            foreach(var group in cargo.GroupBy(x=>(x.SupplierId, x.PurchaseKind, Contract: x.PurchaseKind == "PARTNERSHIP" ? x.ContractVersionId : null)))
            {
                var (supplierId, purchaseKind, contract) = group.Key;
                var orderIds = group.Select(line => line.PurchaseOrderId).Distinct().ToArray();
                var direct = contract is null;
                var targetContainers = group.Select(x => x.ContainerId).Distinct().ToArray();
                var directCandidates = await db.Database.SqlQuery<LoadingInvoiceSummary>($"""
                    SELECT DISTINCT p.InternalNumber,p.BusinessContractVersionId
                    FROM dbo.YarnPurchaseCargoAllocations a
                    JOIN dbo.PurchaseInvoiceItems i ON i.Id=a.PurchaseInvoiceItemId
                    JOIN dbo.PurchaseInvoices p ON p.Id=i.PurchaseInvoiceId
                    WHERE a.Status='Allocated' AND a.ShipmentContainerId IN
                        (SELECT Id FROM dbo.YarnPurchaseShipmentContainers WHERE BillOfLadingId={billId})
                        AND p.SupplierId={supplierId} AND p.Status<>{(int)DocumentStatus.Reversed}
                        AND NOT EXISTS(SELECT 1 FROM dbo.YarnLoadingInvoices linked WHERE linked.InvoiceId=p.Id)
                    """).ToListAsync(ct);
                if (directCandidates.Any(candidate => candidate.BusinessContractVersionId == contract &&
                    LoadingPurchaseKind(candidate.InternalNumber, candidate.BusinessContractVersionId) == purchaseKind))
                    return Conflict(new { error = "برای این فروشنده در بارنامه فاکتور موجود است. ابتدا اتصال فاکتور را بررسی کنید." });
                if (contract.HasValue && !await db.BusinessContractVersions.AnyAsync(x => x.Id == contract &&
                    x.PartnerPersonId.HasValue && x.EffectiveFrom <= date, ct))
                    return Conflict(new { error = "قرارداد شراکت در تاریخ فاکتور معتبر نیست." });
                var account = purchaseKind == "PARTNER_SALE" ? await ReadPartnerPurchaseAccount(ct) : null;
                if (purchaseKind == "PARTNER_SALE" && (account is null || account.Value.Supplier.Id != supplierId))
                    return Conflict(new { error = "فروشندهٔ خرید از شریک باید حساب تعریف‌شدهٔ خرید از شریک باشد." });
                if (await FreightCosts().AnyAsync(cost => cost.BillId == billId && cost.IsLocked &&
                    (cost.ContainerId == null || targetContainers.Contains(cost.ContainerId.Value)), ct))
                    return Conflict(new { code = "FINAL_FREIGHT_COST_CARGO_LOCKED", error = "تسهیم هزینهٔ حمل قبلاً قطعی شده است." });
                var prefix = purchaseKind == "PARTNERSHIP" ? "K" : purchaseKind == "PARTNER_SALE" ? "KP" : "KF";
                var invoice=new PurchaseInvoice {InternalNumber=await NextPurchaseInvoiceNumber(ct,prefix),BillOfLadingNumber=bill,
                    SupplierId=supplierId,InvoiceDate=date,Currency=Currency.CNY,Status=DocumentStatus.Draft,
                    BusinessContractVersionId=contract,PurchaseOrderId=orderIds.Length == 1 ? orderIds[0] : null,
                    BrandId=account?.Brand.Id,
                    OriginPort=SharedValue(group.Select(line => line.Origin)),DestinationPort=SharedValue(group.Select(line => line.Destination)),
                    TotalGrossWeight=group.Sum(x=>x.GrossKg),TotalNetWeight=group.Sum(x=>x.NetKg),TotalPackages=group.Sum(x=>x.Packages)};
                db.PurchaseInvoices.Add(invoice);
                int lineNumber=0;
                var colors=await ReadInvoiceYarnColors(group.Where(x=>x.YarnItemId.HasValue).Select(x=>(x.YarnItemId!.Value,x.YarnColorId)),ct);
                if(colors==null)return Conflict(new {error="رنگ کالای بارگیری نیاز به بررسی دارد."});
                foreach(var vehicle in group.GroupBy(x=>x.ContainerId))
                {
                    var source=vehicle.First();
                    var local=new PurchaseContainer {PurchaseInvoiceId=invoice.Id,ContainerNumber=source.ContainerNumber,
                        ContainerType=source.ContainerType,BillOfLadingNumber=bill,NetWeight=vehicle.Sum(x=>x.NetKg),
                        GrossWeight=vehicle.Sum(x=>x.GrossKg),PackageCount=vehicle.Sum(x=>x.Packages)};
                    db.PurchaseContainers.Add(local);
                    foreach(var line in vehicle)
                    {
                        invoice.Items.Add(new PurchaseInvoiceItem {Id=line.Id,LineNumber=++lineNumber,ContainerId=local.Id,YarnItemId=line.YarnItemId,
                            OriginalDescription=line.Description,OriginalSpecification=line.YarnColorId is Guid color?colors[color].Value:null,
                            YarnColorId=line.YarnColorId,
                            NetWeight=line.NetKg,GrossWeight=line.GrossKg,PackageCount=line.Packages,Unit="KG"});
                    }
                }
                await db.SaveChangesAsync(ct);
                await db.Database.ExecuteSqlInterpolatedAsync($"""
                    INSERT dbo.YarnPurchaseCargoAllocations(Id,ShipmentContainerId,PurchaseInvoiceItemId,AllocatedQuantityKg,
                        PackageCount,NetWeightKg,GrossWeightKg,CommercialCbm,Status,Packaging)
                    SELECT l.Id,l.ContainerId,i.Id,l.NetKg,l.Packages,l.NetKg,l.GrossKg,l.Cbm,'Allocated',l.Packaging
                    FROM dbo.PurchaseInvoiceItems i JOIN dbo.YarnLoadingContributions l ON l.Id=i.Id WHERE i.PurchaseInvoiceId={invoice.Id}
                    """,ct);
                foreach (var containerId in targetContainers) freightTargets.TryAdd(containerId,invoice.Id);
                await db.Database.ExecuteSqlInterpolatedAsync($"""
                    INSERT dbo.YarnLoadingInvoices (BillId,SupplierId,InvoiceId) VALUES ({billId},{supplierId},{invoice.Id});
                    """,ct);
                issued.Add(new(invoice.Id,invoice.InternalNumber,await db.Persons.Where(x=>x.Id==supplierId).Select(x=>x.DisplayName).SingleAsync(ct),direct));
            }
            foreach (var target in freightTargets.GroupBy(pair => pair.Value))
            {
                var containerIds = target.Select(pair => pair.Key).ToArray();
                var freightRows = await FreightRows(target.Key).Where(row => containerIds.Contains(row.ContainerId)).ToListAsync(ct);
                var eligibleCargo = (await FreightCargoRows(target.Key).Where(row => containerIds.Contains(row.ContainerId)).ToListAsync(ct))
                    .ToLookup(row => row.ContainerId);
                var freight = new List<FreightSharesInput>();
                foreach (var row in freightRows)
                {
                    var rate = await ReadWaybillRate(billId,row.EquipmentType,ct);
                    if (rate is not null)
                        freight.Add(new(row.ContainerId,rate.BaseUsd + rate.ExtraUsd,Currency.USD,row.RowVersion,
                            eligibleCargo[row.ContainerId].Select(line => new FreightCargoShareInput(line.Id,line.RowVersion,null)).ToArray()));
                }
                if (await WriteFreightShares(target.Key,freight,ct) is { } error) return error;
            }
            return Ok(issued);
        },ct);
    }

    private sealed record LoadingInvoiceSummary(string InternalNumber, Guid? BusinessContractVersionId);

    private static string? SharedValue(IEnumerable<string?> values)
    {
        var unique = values.Distinct().Take(2).ToArray();
        return unique.Length == 1 ? unique[0] : null;
    }
}
