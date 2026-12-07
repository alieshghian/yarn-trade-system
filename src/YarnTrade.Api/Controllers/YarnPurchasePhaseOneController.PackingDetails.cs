using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

public sealed partial class YarnPurchasePhaseOneController
{
    public sealed record PackingDetailLine(Guid YarnId, Guid? ColorId, int Packages, decimal NetKg, decimal GrossKg, decimal? Cbm = null);
    public sealed record PackingDetailInput(byte[] RowVersion, IReadOnlyList<PackingDetailLine> Lines);
    private sealed record PackingFreightShare(decimal PercentOfFreight, decimal OriginalAmount);

    [HttpPost("invoices/{invoiceId:guid}/direct-purchase/lines/{lineId:guid}/packing-details"),
        RequirePermission("commerce.edit"), RequirePermission("purchases.edit")]
    public async Task<IActionResult> SplitPackingDetail(Guid invoiceId, Guid lineId, PackingDetailInput input, CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        if (ActorId is not Guid actor) return Unauthorized();
        if (input.RowVersion is not { Length: 8 } || input.Lines is not { Count: >= 1 and <= 100 }
            || input.Lines.Any(line => line is null || line.YarnId == Guid.Empty || line.Packages <= 0 ||
                line.NetKg <= 0 || line.GrossKg <= line.NetKg || !FitsPrecision(line.NetKg) || !FitsPrecision(line.GrossKg) ||
                line.Cbm.HasValue && (line.Cbm.Value < 0 || !FitsPrecision(line.Cbm.Value))))
            return BadRequest(new { error = "برای هر قلم پکینگ‌لیست، کالا، تعداد بسته و وزن خالص و ناخالص معتبر وارد کنید." });
        var target = await DirectPurchaseSources(invoiceId).SingleOrDefaultAsync(line => line.Id == lineId, ct);
        if (target is null) return NotFound();

        return await InTransaction(async () =>
        {
            if (await LockContainer(target.ShipmentContainerId, ct) is null) return NotFound();
            var invoice = await db.PurchaseInvoices.FromSqlInterpolated($"""
                SELECT * FROM dbo.PurchaseInvoices WITH (UPDLOCK,HOLDLOCK) WHERE Id={invoiceId}
                """).SingleOrDefaultAsync(ct);
            if (invoice is null) return NotFound();
            if (!invoice.RowVersion.SequenceEqual(input.RowVersion))
                return Conflict(new { code = "CONCURRENCY_CONFLICT" });
            if (invoice.Status != DocumentStatus.Draft) return Conflict(new { code = "DIRECT_PURCHASE_DRAFT_REQUIRED" });
            var sources = await DirectPurchaseSources(invoiceId).ToListAsync(ct);
            var items = await db.PurchaseInvoiceItems.Where(item => item.PurchaseInvoiceId == invoiceId).OrderBy(item => item.LineNumber)
                .ThenBy(item => item.Id).ToListAsync(ct);
            var source = sources.SingleOrDefault(line => line.Id == lineId);
            if (source is null || !ValidLoadingSources(sources, items.Count) || source.YarnId.HasValue || source.ColorId.HasValue
                || source.ShipmentContainerId != target.ShipmentContainerId)
                return Conflict(new { error = "تفکیک فقط برای ردیف‌های تجمیعیِ بارگیری امکان‌پذیر است." });
            var manualVolumes = input.Lines.Any(line => line.Cbm.HasValue);
            if (items.Count + input.Lines.Count - 1 > 2000 ||
                input.Lines.Sum(line => (long)line.Packages) != source.Packages ||
                input.Lines.Sum(line => line.NetKg) != source.NetKg || input.Lines.Sum(line => line.GrossKg) != source.GrossKg ||
                manualVolumes && (input.Lines.Any(line => !line.Cbm.HasValue) || input.Lines.Sum(line => line.Cbm) != source.Cbm))
                return BadRequest(new { error = "جمع تعداد بسته، وزن خالص، وزن ناخالص و حجم دستی باید با بارگیری اولیه برابر باشد." });
            if (await db.Database.SqlQuery<Guid>($"""
                SELECT AllocationId AS Value FROM dbo.YarnPurchaseReceiptDiscrepancies WHERE AllocationId={source.AllocationId}
                UNION ALL
                SELECT ContainerId AS Value FROM dbo.YarnPurchaseContainerFreight
                WHERE ContainerId={source.ShipmentContainerId} AND BookedUsd IS NOT NULL
                """).AnyAsync(ct))
                return Conflict(new { error = "برای این ردیف مغایرت رسید یا کرایهٔ قطعی ثبت شده است. جزئیات باید پیش از تثبیت این مقادیر مشخص شوند." });
            var freight = await db.Database.SqlQuery<PackingFreightShare>($"""
                SELECT PercentOfFreight,OriginalAmount FROM dbo.YarnPurchaseContainerFreightShares
                WHERE AllocationId={source.AllocationId}
                """).SingleOrDefaultAsync(ct);
            var yarnIds = input.Lines.Select(line => line.YarnId).Distinct().ToArray();
            var yarns = await db.YarnItems.AsNoTracking().Where(yarn => yarn.IsActive && yarnIds.Contains(yarn.Id))
                .ToDictionaryAsync(yarn => yarn.Id, ct);
            var colors = await ReadInvoiceYarnColors(input.Lines.Select(line => (line.YarnId, line.ColorId)), ct);
            if (colors is null || yarnIds.Length != yarns.Count)
                return BadRequest(new { error = "کد کالا یا رنگ انتخابی معتبر نیست." });

            var original = items.Single(item => item.Id == lineId);
            var details = new List<(PurchaseInvoiceItem Item, decimal Cbm)>(input.Lines.Count);
            decimal gross = 0, priorCbm = 0;
            for (var index = 0; index < input.Lines.Count; index++)
            {
                var line = input.Lines[index];
                var yarn = yarns[line.YarnId];
                var description = string.IsNullOrWhiteSpace(yarn.ComprehensiveName) ? yarn.NameFa : yarn.ComprehensiveName;
                var item = index == 0 ? original : new PurchaseInvoiceItem
                {
                    PurchaseInvoiceId = invoiceId,
                    ContainerId = original.ContainerId,
                    OriginalDescription = description,
                    Unit = original.Unit
                };
                item.YarnItemId = line.YarnId;
                item.YarnColorId = line.ColorId;
                item.OriginalDescription = description;
                item.OriginalSpecification = line.ColorId.HasValue ? colors[line.ColorId.Value].Value : null;
                item.PackageCount = line.Packages;
                item.NetWeight = line.NetKg;
                item.GrossWeight = line.GrossKg;
                gross += line.GrossKg;
                // The cumulative difference preserves the measured container CBM at SQL scale.
                var cbm = decimal.Round(source.Cbm * (gross / source.GrossKg), 6, MidpointRounding.AwayFromZero);
                details.Add((item, line.Cbm ?? cbm - priorCbm));
                priorCbm = cbm;
                if (index > 0) db.PurchaseInvoiceItems.Add(item);
            }
            items.InsertRange(items.IndexOf(original) + 1, details.Skip(1).Select(part => part.Item));
            for (var index = 0; index < items.Count; index++) items[index].LineNumber = index + 1;
            invoice.UpdatedAtUtc = DateTime.UtcNow;
            db.AuditLogs.Add(new AuditLog { Action = "SplitPurchasePackingDetail", EntityName = nameof(PurchaseInvoice),
                EntityId = invoiceId.ToString(), UserId = actor });
            await db.SaveChangesAsync(ct);

            var first = details[0];
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                UPDATE dbo.YarnPurchaseCargoAllocations SET AllocatedQuantityKg={Money("firstNet", first.Item.NetWeight)},
                    NetWeightKg={Money("firstWeight", first.Item.NetWeight)},GrossWeightKg={Money("firstGross", first.Item.GrossWeight)},
                    PackageCount={first.Item.PackageCount},CommercialCbm={Money("firstCbm", first.Cbm)}
                WHERE Id={source.AllocationId};
                """, ct);
            var children = JsonSerializer.Serialize(details.Skip(1).Select(part => new
            {
                part.Item.Id, part.Item.NetWeight, part.Item.GrossWeight, part.Item.PackageCount, part.Cbm
            }));
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT dbo.YarnPurchaseCargoAllocations
                    (Id,ShipmentContainerId,PurchaseInvoiceItemId,AllocatedQuantityKg,PackageCount,NetWeightKg,GrossWeightKg,CommercialCbm,Status,Packaging)
                SELECT child.Id,source.ShipmentContainerId,child.Id,child.Net,child.Packages,child.Net,child.Gross,child.Cbm,'Allocated',source.Packaging
                FROM dbo.YarnPurchaseCargoAllocations source
                CROSS APPLY OPENJSON({children}) WITH (Id uniqueidentifier '$.Id', Net decimal(20,6) '$.NetWeight',
                    Gross decimal(20,6) '$.GrossWeight', Packages int '$.PackageCount', Cbm decimal(20,6) '$.Cbm') child
                WHERE source.Id={source.AllocationId};
                INSERT dbo.YarnPurchasePackingDetails (AllocationId,ContributionId)
                SELECT CONVERT(uniqueidentifier,child.Id),{source.ContributionId}
                FROM OPENJSON({children}) WITH (Id uniqueidentifier '$.Id') child;
                """, ct);
            if (freight is not null)
            {
                decimal usedWeight = 0, priorPercent = 0, priorAmount = 0;
                var shares = JsonSerializer.Serialize(details.Select((part, index) =>
                {
                    usedWeight += source.Cbm > 0 ? part.Cbm : part.Item.GrossWeight;
                    var fraction = usedWeight / (source.Cbm > 0 ? source.Cbm : source.GrossKg);
                    var percent = decimal.Round(freight.PercentOfFreight * fraction, 6, MidpointRounding.AwayFromZero);
                    var amount = decimal.Round(freight.OriginalAmount * fraction, 6, MidpointRounding.AwayFromZero);
                    var share = new { Id = index == 0 ? source.AllocationId : part.Item.Id, part.Cbm, part.Item.NetWeight,
                        Percent = percent - priorPercent, Amount = amount - priorAmount };
                    priorPercent = percent;
                    priorAmount = amount;
                    return share;
                }));
                await db.Database.ExecuteSqlInterpolatedAsync($"""
                    DELETE dbo.YarnPurchaseContainerFreightShares WHERE AllocationId={source.AllocationId};
                    INSERT dbo.YarnPurchaseContainerFreightShares (ContainerId,AllocationId,Cbm,NetWeightKg,PercentOfFreight,OriginalAmount)
                    SELECT {source.ShipmentContainerId},Id,Cbm,NetWeight,PercentValue,Amount
                    FROM OPENJSON({shares}) WITH (Id uniqueidentifier '$.Id', Cbm decimal(20,6) '$.Cbm',
                        NetWeight decimal(20,6) '$.NetWeight', PercentValue decimal(9,6) '$.Percent', Amount decimal(20,6) '$.Amount');
                    """, ct);
            }
            return Ok(new { invoice.RowVersion, count = details.Count });
        }, ct);
    }
}
