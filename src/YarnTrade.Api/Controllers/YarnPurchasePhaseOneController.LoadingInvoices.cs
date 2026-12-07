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
        Guid ContainerId, string ContainerNumber, string ContainerType, string? Origin, string? Destination);

    [HttpPost("journeys/bills/{billId:guid}/invoice-drafts"), RequirePermission("commerce.edit"), RequirePermission("purchases.create")]
    public async Task<IActionResult> IssueLoadingInvoices(Guid billId, DateOnly date, CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        if (!ValidJourneyDate(date)) return BadRequest();
        return await InTransaction(async () =>
        {
            var bill = await db.Database.SqlQuery<string>($"SELECT BillNumber AS Value FROM dbo.YarnPurchaseBillsOfLading WITH (UPDLOCK,HOLDLOCK) WHERE Id={billId}").SingleOrDefaultAsync(ct);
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
            if (existing.Count > 0) return Ok(existing);
            if (!await AllowMixedTransport(ct) && (await db.Database.SqlQuery<string>($"""
                SELECT DISTINCT TransportMode AS Value FROM dbo.YarnPurchaseShipmentContainers
                WHERE BillOfLadingId={billId} AND TransportMode IS NOT NULL
                """).Take(2).ToListAsync(ct)).Count > 1) return MixedTransportConflict();
            var cargo=await db.Database.SqlQuery<SourceCargo>($"""
                SELECT l.Id,l.SupplierId,l.ContractVersionId,l.PurchaseKind,l.Description,l.YarnItemId,l.YarnColorId,
                    l.Packages,l.GrossKg,l.NetKg,l.Cbm,l.Packaging,c.Id ContainerId,c.ContainerNumber,c.ContainerType,j.Origin,j.Destination
                FROM dbo.YarnPurchaseShipmentContainers c JOIN dbo.YarnShipmentJourney j ON j.ContainerId=c.Id
                JOIN dbo.YarnLoadingContributions l ON l.ContainerId=c.Id WHERE c.BillOfLadingId={billId}
                """).OrderBy(x=>x.ContainerNumber).ThenBy(x=>x.Id).ToListAsync(ct);
            if(cargo.Count==0)return Conflict(new {error="این بارنامه از قبل در فاکتور خرید ثبت شده یا فاقد بار است."});
            var issued=new List<LoadingInvoiceResult>();
            foreach(var group in cargo.GroupBy(x=>(x.SupplierId, Contract: x.PurchaseKind == "PARTNERSHIP" ? x.ContractVersionId : null)))
            {
                var (supplierId, contract) = group.Key;
                var direct = contract is null;
                var targetContainers = group.Select(x => x.ContainerId).Distinct().ToArray();
                if (await FreightCosts().AnyAsync(cost => cost.BillId == billId && cost.IsLocked &&
                    (cost.ContainerId == null || targetContainers.Contains(cost.ContainerId.Value)), ct))
                    return Conflict(new { code = "FINAL_FREIGHT_COST_CARGO_LOCKED", error = "تسهیم هزینهٔ حمل قبلاً قطعی شده است." });
                var invoice=new PurchaseInvoice {InternalNumber=await NextPurchaseInvoiceNumber(ct),BillOfLadingNumber=bill,
                    SupplierId=supplierId,InvoiceDate=date,Currency=Currency.CNY,Status=DocumentStatus.Draft,
                    BusinessContractVersionId=contract,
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
                await db.Database.ExecuteSqlInterpolatedAsync($"""
                    INSERT dbo.YarnLoadingInvoices (BillId,SupplierId,InvoiceId) VALUES ({billId},{supplierId},{invoice.Id});
                    """,ct);
                issued.Add(new(invoice.Id,invoice.InternalNumber,await db.Persons.Where(x=>x.Id==supplierId).Select(x=>x.DisplayName).SingleAsync(ct),direct));
            }
            return Ok(issued);
        },ct);
    }
}
