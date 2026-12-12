using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

public sealed partial class YarnPurchasePhaseOneController
{
    private IQueryable<ContainerFreight> FreightRows(Guid invoiceId) => db.Database.SqlQuery<ContainerFreight>($"""
        SELECT c.Id AS ContainerId, c.ContainerNumber, c.BillOfLadingId AS BillId, b.BillNumber,
            CASE WHEN c.ContainerType = '40HC' THEN '40HQ' ELSE c.ContainerType END AS EquipmentType,
            f.InvoiceId, f.Amount, f.Currency, f.BookedUsd, f.RowVersion
        FROM dbo.YarnPurchaseShipmentContainers c
        JOIN dbo.YarnPurchaseBillsOfLading b ON b.Id = c.BillOfLadingId
        LEFT JOIN dbo.YarnPurchaseContainerFreight f ON f.ContainerId = c.Id
        WHERE EXISTS (
            SELECT 1 FROM dbo.YarnPurchaseCargoAllocations a JOIN dbo.PurchaseInvoiceItems i ON i.Id = a.PurchaseInvoiceItemId
            WHERE a.ShipmentContainerId = c.Id AND a.Status = 'Allocated' AND i.PurchaseInvoiceId = {invoiceId}
        )
        """);

    [HttpGet("invoices/{invoiceId:guid}/freight"), RequirePermission("commerce.view"), RequirePermission("purchases.view")]
    public async Task<IActionResult> GetFreight(Guid invoiceId, int page = 1, CancellationToken ct = default)
    {
        if (!Enabled) return NotFound();
        var info = await db.PurchaseInvoices.Where(x => x.Id == invoiceId)
            .Select(x => new { x.Status, x.GoodsTotal, x.InternationalFreight }).SingleOrDefaultAsync(ct);
        if (info is null) return NotFound();
        const int pageSize = 50;
        page = Math.Clamp(page, 1, int.MaxValue / pageSize);
        var source = FreightRows(invoiceId);
        var total = await source.CountAsync(ct);
        var items = await source.OrderBy(x => x.ContainerNumber).ThenBy(x => x.ContainerId)
            .Skip((page - 1) * pageSize).Take(pageSize).ToArrayAsync(ct);
        var totals = await source.Where(x => x.InvoiceId == invoiceId).GroupBy(x => x.Currency)
            .Select(group => new { Currency = group.Key, Amount = group.Sum(x => x.Amount), BookedUsd = group.Sum(x => x.BookedUsd) })
            .ToListAsync(ct);
        var frozen = info.Status != DocumentStatus.Draft || await ReadCurrencyAsync(invoiceId, ct) is not null;
        return Ok(new
        {
            rows = new { items = items.Select(x => new { x.ContainerId, x.ContainerNumber, x.InvoiceId, Amount = Exact(x.Amount), x.Currency, x.RowVersion }), total, page, pageSize },
            totals = totals.Select(x => new { x.Currency, Amount = Exact(x.Amount), BookedUsd = Exact(x.BookedUsd) }),
            frozen, goodsUsd = Exact(info.GoodsTotal), freightUsd = Exact(info.InternationalFreight)
        });
    }

    [HttpPut("invoices/{invoiceId:guid}/freight/{containerId:guid}"),
     RequirePermission("commerce.edit"), RequirePermission("purchases.edit")]
    public async Task<IActionResult> SaveFreight(Guid invoiceId, Guid containerId, FreightEdit input, CancellationToken ct)
    {
        if (!Enabled) return NotFound();
        if (input.Amount < 0 || !FitsPrecision(input.Amount)) return BadRequest();
        if (input.Currency != Currency.USD) return BadRequest(new { code = "FREIGHT_CURRENCY_USD_REQUIRED" });
        return await InTransaction(async () =>
        {
            var invoice = await db.PurchaseInvoices.FromSqlInterpolated($"""
                SELECT * FROM dbo.PurchaseInvoices WITH (UPDLOCK, HOLDLOCK) WHERE Id = {invoiceId}
                """).AsNoTracking().SingleOrDefaultAsync(ct);
            if (invoice is null) return NotFound();
            if (invoice.Status != DocumentStatus.Draft || await ReadCurrencyAsync(invoiceId, ct) is not null)
                return Conflict(new { code = "PARTNER_INVOICE_FINALIZED" });
            var row = await FreightRows(invoiceId).SingleOrDefaultAsync(x => x.ContainerId == containerId, ct);
            if (row is null) return NotFound();
            if (runtime.Restored && await ReadWaybillRate(row.BillId, row.EquipmentType, ct) is not null)
                return Conflict(new { error = "کرایهٔ این کانتینر از نرخ مشترک بارنامه تعیین می‌شود." });
            if (await FreightCargoRows(invoiceId).AnyAsync(cargo => cargo.ContainerId == containerId && cargo.InvoiceId != invoiceId, ct))
                return Conflict(new { code = "USE_CONTAINER_FREIGHT_SHARES" });
            if (row.Currency is not null and not Currency.USD)
                return Conflict(new { code = "HISTORICAL_FREIGHT_CURRENCY_LOCKED" });
            if (row.InvoiceId is Guid owner && owner != invoiceId)
                return Conflict(new { error = "کرایهٔ این کانتینر در فاکتور دیگری ثبت شده است." });
            if (!(row.RowVersion ?? []).SequenceEqual(input.RowVersion ?? []))
                return Conflict(new { code = "CONCURRENCY_CONFLICT" });
            if (await db.Database.SqlQuery<int>($"""
                SELECT 1 AS Value FROM dbo.YarnPurchaseContainerFreightShares WHERE ContainerId = {containerId}
                """).AnyAsync(ct)) return Conflict(new { code = "FREIGHT_SHARES_REQUIRE_CONFIRMATION" });
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                UPDATE dbo.YarnPurchaseContainerFreight SET Amount = {Money("freight", input.Amount)}, Currency = {(int)input.Currency}
                WHERE ContainerId = {containerId};
                IF @@ROWCOUNT = 0
                    INSERT dbo.YarnPurchaseContainerFreight(ContainerId, InvoiceId, Amount, Currency)
                    VALUES ({containerId}, {invoiceId}, {Money("newFreight", input.Amount)}, {(int)input.Currency});
                UPDATE dbo.PurchaseInvoices SET UpdatedAtUtc = SYSUTCDATETIME() WHERE Id = {invoiceId};
                """, ct);
            return NoContent();
        }, ct);
    }

    public sealed record FreightEdit(decimal Amount, Currency Currency, byte[]? RowVersion);

    private async Task<List<FreightValuation>?> ValueFreight(Guid invoiceId, DateOnly date, Guid[] sharedIds, CancellationToken ct)
    {
        var entries = await FreightRows(invoiceId)
            .Where(row => row.Amount.HasValue && (row.InvoiceId == invoiceId || sharedIds.Contains(row.ContainerId))).ToListAsync(ct);
        var currencies = entries.Where(row => !row.BookedUsd.HasValue && row.Amount > 0 && row.Currency != Currency.USD)
            .Select(row => row.Currency!.Value).Distinct().ToArray();
        var rates = await db.ExchangeRates.AsNoTracking().Where(x => x.RateDate == date && x.IsFinal && x.Rate > 0
            && x.FromCurrency == Currency.USD && currencies.Contains(x.ToCurrency)).ToListAsync(ct);
        if (currencies.Any(currency => rates.Count(rate => rate.ToCurrency == currency) != 1)) return null;
        return entries.Select(entry =>
        {
            var rate = rates.SingleOrDefault(item => item.ToCurrency == entry.Currency);
            var usd = entry.BookedUsd ?? decimal.Round(entry.Amount!.Value / (rate?.Rate ?? 1), 6, MidpointRounding.AwayFromZero);
            return new FreightValuation(entry.ContainerId, entry.InvoiceId, usd, rate);
        }).ToList();
    }

    private Task AddPurchaseContribution(Guid investorId, Guid invoiceId, DateOnly date, string number, decimal amount, CancellationToken ct) =>
        db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT dbo.PartnerLedgerEntries (Id, PartnerId, EntryDate, EntryType, DescriptionFa, DescriptionEn, DebitIRR,
                CreditIRR, DebitUSD, CreditUSD, SourceDocumentType, SourceDocumentId, IsPosted, CreatedAtUtc)
            VALUES ({Guid.NewGuid()}, {investorId}, {date}, N'YarnPurchaseContribution',
                { "خرید و کرایهٔ بین‌المللی " + number }, { "Yarn purchase and international freight " + number },
                0, 0, 0, {Money("contribution", amount)}, N'PurchaseInvoice', {invoiceId}, 1, SYSUTCDATETIME());
            """, ct);

    private sealed record FreightValuation(Guid ContainerId, Guid? InvoiceId, decimal Usd, ExchangeRate? Rate);
    private sealed class ContainerFreight
    {
        public Guid ContainerId { get; set; }
        public string ContainerNumber { get; set; } = "";
        public Guid BillId { get; set; }
        public string BillNumber { get; set; } = "";
        public string EquipmentType { get; set; } = "";
        public Guid? InvoiceId { get; set; }
        public decimal? Amount { get; set; }
        public Currency? Currency { get; set; }
        public decimal? BookedUsd { get; set; }
        public byte[]? RowVersion { get; set; }
    }
}
