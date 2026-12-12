using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Services;

namespace YarnTrade.Api.Controllers;

public sealed partial class YarnPurchasePhaseOneController
{
    private sealed record FreightBooking(decimal TotalUsd, FreightValuation[] Legacy, FreightValuation[] SharedContainers,
        Dictionary<Guid, decimal> BookedShares, FreightCostBooking Extra);

    private async Task<IActionResult?> WriteInvoiceFreight(PurchaseInvoice invoice, DateOnly date, string? payer,
        IReadOnlyList<FreightSharesInput>? freight, IReadOnlyList<FreightCostTarget>? costs, CancellationToken ct)
    {
        var failure = await WriteFreightShares(invoice.Id, freight ?? [], ct);
        if (failure is not null || costs is not { Count: > 0 }) return failure;
        var targets = await FreightRows(invoice.Id).ToDictionaryAsync(x => x.ContainerId, ct);
        if (costs.Any(x => x is null || !targets.ContainsKey(x.ContainerId))
            || costs.Select(x => x.ContainerId).Distinct().Count() != costs.Count)
            return BadRequest(new { code = "INVALID_PURCHASE_FREIGHT_COSTS" });
        try
        {
            foreach (var target in costs.OrderBy(x => targets[x.ContainerId].BillId).ThenBy(x => x.ContainerId))
                await WriteFreightCosts(targets[target.ContainerId].BillId, target.ContainerId, invoice.SupplierId, date, payer, target.Costs, ct);
        }
        catch (ShipmentDraftFailure error)
        {
            return Conflict(new { error = error.Message });
        }
        return null;
    }

    private async Task<(FreightBooking? Booking, IActionResult? Error)> PrepareFreightBooking(
        Guid invoiceId, decimal recordedFreight, DateOnly date, CancellationToken ct)
    {
        var shares = (await StoredFreightShares(invoiceId).ToListAsync(ct)).ToLookup(row => row.ContainerId);
        var freight = await ValueFreight(invoiceId, date, shares.Select(group => group.Key).ToArray(), ct);
        if (freight is null) return (null, Conflict(new { code = "FINAL_FREIGHT_RATE_REQUIRED" }));
        var valued = freight.ToDictionary(entry => entry.ContainerId);
        var freightCargo = shares.Count == 0 ? null : (await FreightCargoRows(invoiceId).ToListAsync(ct)).ToLookup(row => row.ContainerId);
        var freightContainers = shares.Count == 0 ? null : await FreightRows(invoiceId).ToDictionaryAsync(row => row.ContainerId, ct);
        var bookedShares = new Dictionary<Guid, decimal>();
        foreach (var container in shares)
        {
            var saved = container.ToDictionary(row => row.AllocationId);
            var cargo = freightCargo![container.Key].ToArray();
            if (!freightContainers!.TryGetValue(container.Key, out var master) || master.Currency is not (Currency.USD or Currency.CNY)
                || master.Amount != saved.Values.Sum(row => row.OriginalAmount) || saved.Count != cargo.Length
                || cargo.Any(row => !saved.TryGetValue(row.Id, out var share) || share.Cbm != row.Cbm || share.NetWeightKg != row.NetWeightKg))
                return (null, Conflict(new { code = "FREIGHT_CARGO_CHANGED" }));
            if (master.Currency == Currency.USD)
            {
                foreach (var share in saved.Values.Where(row => row.InvoiceId == invoiceId))
                    bookedShares.Add(share.AllocationId, share.OriginalAmount);
            }
            else
            {
                var converted = YarnContainerFreightAllocation.Calculate(valued[container.Key].Usd,
                    cargo.Select(row => new YarnContainerFreightAllocation.Cargo(row.Id, row.Cbm)).ToArray(),
                    saved.ToDictionary(pair => pair.Key, pair => pair.Value.PercentOfFreight));
                if (converted is null) return (null, Conflict(new { code = "FREIGHT_CARGO_CHANGED" }));
                foreach (var share in converted.Where(row => saved[row.Id].InvoiceId == invoiceId))
                    bookedShares.Add(share.Id, share.Amount);
            }
        }
        var extraFreight = await BookableFreightCosts(invoiceId, ct);
        if (extraFreight is null || extraFreight.Amounts.Keys.Any(id => !bookedShares.ContainsKey(id)))
            return (null, Conflict(new { code = "FREIGHT_COST_CARGO_REQUIRED", error = "برای تسهیم هزینه، ابتدا سهم کرایهٔ بارهای مشمول را ثبت کنید." }));
        foreach (var (id, usd) in extraFreight.Amounts)
            bookedShares[id] += usd;
        var legacyFreight = freight.Where(entry => entry.InvoiceId == invoiceId && !shares.Contains(entry.ContainerId)).ToArray();
        var hasFreight = legacyFreight.Length > 0 || bookedShares.Count > 0;
        if (hasFreight && recordedFreight != 0)
            return (null, Conflict(new { code = "LEGACY_FREIGHT_ALREADY_RECORDED" }));
        var freightUsd = hasFreight ? legacyFreight.Sum(entry => entry.Usd) + bookedShares.Values.Sum() : recordedFreight;
        return (new(freightUsd, legacyFreight, shares.Select(x => valued[x.Key]).ToArray(), bookedShares, extraFreight), null);
    }

    private async Task PersistFreightBooking(Guid invoiceId, DateOnly date, FreightBooking booking, CancellationToken ct)
    {
        foreach (var entry in booking.Legacy)
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                UPDATE dbo.YarnPurchaseContainerFreight SET BookedUsd = {Money("bookedUsd", entry.Usd)},
                    RateDate = {date}, RateSourceId = {entry.Rate?.Id}, CurrencyPerUsd = {Money("freightRate", entry.Rate?.Rate ?? 1)},
                    RateSource = {(entry.Rate?.Source is { } name ? name[..Math.Min(name.Length, 256)] : null)}
                WHERE ContainerId = {entry.ContainerId} AND InvoiceId = {invoiceId};
                """, ct);
        foreach (var container in booking.SharedContainers)
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                UPDATE dbo.YarnPurchaseContainerFreight SET BookedUsd = {Money("sharedUsd", container.Usd)}, RateDate = {date},
                    RateSourceId = {container.Rate?.Id}, CurrencyPerUsd = {Money("sharedRate", container.Rate?.Rate ?? 1)},
                    RateSource = {(container.Rate?.Source is { } name ? name[..Math.Min(name.Length, 256)] : null)}
                WHERE ContainerId = {container.ContainerId} AND BookedUsd IS NULL;
                """, ct);
        foreach (var (allocationId, bookedUsd) in booking.BookedShares)
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                UPDATE dbo.YarnPurchaseContainerFreightShares SET BookedUsd = {Money("shareUsd", bookedUsd)}
                WHERE AllocationId = {allocationId};
                """, ct);
        if (booking.Extra.CostIds.Length > 0)
        {
            var idsJson = System.Text.Json.JsonSerializer.Serialize(booking.Extra.CostIds);
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                UPDATE dbo.YarnPurchaseFreightCosts SET IsLocked=1
                WHERE IsLocked=0 AND Id IN (SELECT TRY_CONVERT(uniqueidentifier,[value]) FROM OPENJSON({idsJson}));
                """, ct);
        }
    }
}
