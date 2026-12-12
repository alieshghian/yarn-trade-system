using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

public sealed partial class YarnPurchasePhaseOneController
{
    public sealed record LinkLoadingInvoice(Guid InvoiceId, DateOnly Date, string Origin, string Destination);
    private sealed record ExistingLoadLine(Guid AllocationId, Guid ContainerId, Guid? YarnItemId, Guid? YarnColorId,
        string Description, string? Packaging, int Packages, decimal NetKg, decimal GrossKg, decimal Cbm);

    [HttpGet("journeys/bills/{billId:guid}/existing-invoices"), RequirePermission("commerce.view"), RequirePermission("purchases.view")]
    public async Task<IActionResult> ExistingLoadingInvoices(Guid billId, CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        var invoices = await db.Database.SqlQuery<LoadingInvoiceResult>($"""
            SELECT DISTINCT p.Id,p.InternalNumber,s.DisplayName Supplier,
                CONVERT(bit,CASE WHEN p.BusinessContractVersionId IS NULL THEN 1 ELSE 0 END) DirectPurchase
            FROM dbo.YarnPurchaseShipmentContainers c
            JOIN dbo.YarnPurchaseCargoAllocations a ON a.ShipmentContainerId=c.Id AND a.Status='Allocated'
            JOIN dbo.PurchaseInvoiceItems i ON i.Id=a.PurchaseInvoiceItemId
            JOIN dbo.PurchaseInvoices p ON p.Id=i.PurchaseInvoiceId
            JOIN dbo.Persons s ON s.Id=p.SupplierId
            WHERE c.BillOfLadingId={billId} AND p.Status={(int)DocumentStatus.Posted}
                AND NOT EXISTS(SELECT 1 FROM dbo.YarnLoadingInvoices links WHERE links.InvoiceId=p.Id)
            """).OrderBy(row => row.InternalNumber).ToListAsync(ct);
        return Ok(invoices);
    }

    [HttpPost("journeys/bills/{billId:guid}/link-existing-invoice"), RequirePermission("commerce.edit"), RequirePermission("purchases.edit")]
    public async Task<IActionResult> LinkExistingLoadingInvoice(Guid billId, LinkLoadingInvoice input, CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        var origin = input.Origin?.Trim();
        var destination = input.Destination?.Trim();
        if (input.InvoiceId == Guid.Empty || !ValidJourneyDate(input.Date) || origin is null or { Length: 0 or > 160 }
            || destination is null or { Length: 0 or > 160 }) return BadRequest();
        return await InTransaction(async () =>
        {
            var bill = await LockedLoadingBill(billId, ct);
            if (bill is null) return NotFound();
            var existing = await db.Database.SqlQuery<Guid?>($"""
                SELECT BillId AS Value FROM dbo.YarnLoadingInvoices WHERE InvoiceId={input.InvoiceId}
                """).SingleOrDefaultAsync(ct);
            if (existing.HasValue)
                return existing == billId ? Ok() : Conflict(new { error = "این فاکتور به بارنامهٔ دیگری متصل است." });

            var invoice = await db.PurchaseInvoices.AsNoTracking().SingleOrDefaultAsync(p => p.Id == input.InvoiceId, ct);
            if (invoice is null) return NotFound();
            if (invoice.Status != DocumentStatus.Posted)
                return Conflict(new { error = "برای اتصال، فاکتور ثبت‌قطعی را انتخاب کنید." });
            var allocations = await db.Database.SqlQuery<ExistingLoadLine>($"""
                SELECT a.Id AllocationId,a.ShipmentContainerId ContainerId,i.YarnItemId,i.YarnColorId,
                    CONVERT(nvarchar(240),LEFT(i.OriginalDescription,240)) Description,a.Packaging,a.PackageCount Packages,
                    a.NetWeightKg NetKg,a.GrossWeightKg GrossKg,a.CommercialCbm Cbm
                FROM dbo.YarnPurchaseCargoAllocations a
                JOIN dbo.PurchaseInvoiceItems i ON i.Id=a.PurchaseInvoiceItemId
                JOIN dbo.YarnPurchaseShipmentContainers c ON c.Id=a.ShipmentContainerId
                WHERE i.PurchaseInvoiceId={invoice.Id} AND c.BillOfLadingId={billId} AND a.Status='Allocated'
                """).ToListAsync(ct);
            var allocationCount = await db.Database.SqlQuery<int>($"""
                SELECT COUNT(*) AS Value FROM dbo.YarnPurchaseCargoAllocations a
                JOIN dbo.PurchaseInvoiceItems i ON i.Id=a.PurchaseInvoiceItemId
                WHERE i.PurchaseInvoiceId={invoice.Id} AND a.Status='Allocated'
                """).SingleAsync(ct);
            if (allocations.Count == 0 || allocations.Count != allocationCount ||
                allocations.Any(a => a.Cbm <= 0 || a.NetKg <= 0 || a.GrossKg <= a.NetKg || a.Packages <= 0 ||
                    a.Packaging is not ("SACK" or "CARTON" or "PALLET")))
                return Conflict(new { error = "همهٔ تخصیص‌های معتبر فاکتور باید به همین بارنامه تعلق داشته باشند." });

            var kind = LoadingPurchaseKind(invoice.InternalNumber, invoice.BusinessContractVersionId);
            foreach (var group in allocations.GroupBy(a => a.ContainerId).OrderBy(g => g.Key))
            {
                if (await LockContainer(group.Key, ct) is null) return NotFound();
                var state = await Journeys().SingleAsync(row => row.Id == group.Key, ct);
                if (state.LoadedOn.HasValue && (state.LoadedOn != input.Date || state.Origin != origin || state.Destination != destination)
                    || input.Date > (state.ShippedOn ?? state.ArrivedOn))
                    return Conflict(new { error = "تاریخ یا مسیر با پروندهٔ موجود حمل هم‌خوان نیست." });
                var previous = await db.Database.SqlQuery<SourceCargo>($"""
                    SELECT l.Id,l.SupplierId,l.ContractVersionId,l.PurchaseKind,l.Description,l.YarnItemId,l.YarnColorId,
                        l.Packages,l.GrossKg,l.NetKg,l.Cbm,l.Packaging, j.PurchaseOrderId,c.Id ContainerId,c.ContainerNumber,c.ContainerType,
                        state.Origin,state.Destination
                    FROM dbo.YarnLoadingContributions l JOIN dbo.YarnPurchaseShipmentContainers c ON c.Id=l.ContainerId
                    JOIN dbo.YarnShipmentJourney state ON state.ContainerId=l.ContainerId
                    LEFT JOIN dbo.PurchaseOrderItems j ON j.Id=l.PurchaseOrderItemId
                    WHERE l.ContainerId={group.Key} AND l.SupplierId={invoice.SupplierId} AND l.PurchaseKind={kind}
                        AND (l.ContractVersionId={invoice.BusinessContractVersionId} OR l.ContractVersionId IS NULL AND {invoice.BusinessContractVersionId} IS NULL)
                        AND NOT EXISTS(SELECT 1 FROM dbo.YarnPurchaseCargoAllocations x WHERE x.Id=l.Id AND x.Status='Allocated')
                        AND NOT EXISTS(SELECT 1 FROM dbo.YarnPurchasePackingDetails x WHERE x.ContributionId=l.Id)
                    """).ToListAsync(ct);
                // The existing allocation remains the inventory, freight and invoice source.
                if (previous.Count > 0)
                {
                    var matches = group.ToDictionary(a => a.AllocationId, a => previous.Where(l =>
                        a.YarnItemId.HasValue && l.YarnItemId == a.YarnItemId && l.YarnColorId == a.YarnColorId &&
                        l.NetKg == a.NetKg && l.GrossKg == a.GrossKg && l.Packages == a.Packages && l.Packaging == a.Packaging && l.Cbm == a.Cbm).ToArray());
                    if (matches.Count != previous.Count || matches.Values.Any(l => l.Length != 1)
                        || matches.Values.Select(l => l[0].Id).Distinct().Count() != matches.Count)
                        return Conflict(new { error = "تطبیق یکتای ردیف‌های فاکتور با بارگیری ممکن نیست." });
                    foreach (var match in matches)
                        await db.Database.ExecuteSqlInterpolatedAsync($"""
                            INSERT dbo.YarnPurchasePackingDetails(AllocationId,ContributionId) VALUES ({match.Key},{match.Value[0].Id})
                            """, ct);
                }
                else
                {
                    await db.Database.ExecuteSqlInterpolatedAsync($"""
                        IF NOT EXISTS (SELECT 1 FROM dbo.YarnShipmentJourney WHERE ContainerId={group.Key})
                            INSERT dbo.YarnShipmentJourney(ContainerId) VALUES ({group.Key});
                        UPDATE dbo.YarnShipmentJourney SET LoadedOn={input.Date},Origin={origin},Destination={destination}
                        WHERE ContainerId={group.Key} AND LoadedOn IS NULL;
                        INSERT dbo.YarnLoadingContributions(Id,ContainerId,SupplierId,PurchaseKind,ContractVersionId,
                            Description,Packaging,Packages,NetKg,GrossKg,Cbm,YarnItemId,YarnColorId)
                        SELECT a.Id,a.ShipmentContainerId,{invoice.SupplierId},{kind},{invoice.BusinessContractVersionId},
                            LEFT(i.OriginalDescription,240),a.Packaging,a.PackageCount,a.NetWeightKg,a.GrossWeightKg,a.CommercialCbm,
                            i.YarnItemId,i.YarnColorId
                        FROM dbo.YarnPurchaseCargoAllocations a JOIN dbo.PurchaseInvoiceItems i ON i.Id=a.PurchaseInvoiceItemId
                        WHERE i.PurchaseInvoiceId={invoice.Id} AND a.ShipmentContainerId={group.Key} AND a.Status='Allocated'
                        """, ct);
                }
            }
            await EnsureLoadingNumber(billId, ct);
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT dbo.YarnLoadingInvoices(BillId,SupplierId,InvoiceId) VALUES ({billId},{invoice.SupplierId},{invoice.Id})
                """, ct);
            return Ok();
        }, ct);
    }

    private Task<string?> LockedLoadingBill(Guid id, CancellationToken ct) => db.Database.SqlQuery<string>($"""
        SELECT BillNumber AS Value FROM dbo.YarnPurchaseBillsOfLading WITH (UPDLOCK,HOLDLOCK) WHERE Id={id}
        """).SingleOrDefaultAsync(ct);

    private static string LoadingPurchaseKind(string number, Guid? contract) =>
        contract.HasValue ? "PARTNERSHIP" : number.StartsWith("KP", StringComparison.OrdinalIgnoreCase) ? "PARTNER_SALE" : "DIRECT";
}
