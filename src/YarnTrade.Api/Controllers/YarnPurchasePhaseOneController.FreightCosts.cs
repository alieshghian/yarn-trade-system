using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Services;

namespace YarnTrade.Api.Controllers;

public sealed partial class YarnPurchasePhaseOneController
{
    public sealed record FreightCostEdit(string Scope, decimal Amount, Currency Currency, bool WithTax,
        string? Payer, byte[]? RowVersion);

    private sealed record FreightCostRow(Guid Id, Guid BillId, Guid? ContainerId, Guid? SupplierId,
        decimal Amount, Currency Currency, bool WithTax, decimal AmountUsd, string Payer, bool IsLocked,
        byte[] RowVersion, DateOnly CostDate, DateOnly? RateDate, string? RateSource, decimal? VatPercent,
        decimal? BaseCnyPerUsd, decimal? EffectiveCnyPerUsd);

    private sealed record FreightCostCargo(Guid AllocationId, Guid InvoiceId, Guid ContainerId, Guid BillId,
        Guid SupplierId, decimal Cbm, int Status);

    private const string FreightTaxSettingKey = "YarnPurchase.FobWithTax";
    private const string PartnerFreightPayer = "شریک چینی";
    private const string BuyerFreightPayer = "خریدار";

    private IQueryable<FreightCostRow> FreightCosts() => db.Database.SqlQuery<FreightCostRow>($"""
        SELECT Id, BillId, ContainerId, SupplierId, Amount, Currency, WithTax, AmountUsd, Payer, IsLocked,
               RowVersion, CostDate, RateDate, RateSource, VatPercent, BaseCnyPerUsd, EffectiveCnyPerUsd
        FROM dbo.YarnPurchaseFreightCosts
        """);

    private IQueryable<FreightCostCargo> FreightCostsCargo() => db.Database.SqlQuery<FreightCostCargo>($"""
        SELECT a.Id AS AllocationId, p.Id AS InvoiceId, c.Id AS ContainerId, c.BillOfLadingId AS BillId,
               p.SupplierId, a.CommercialCbm AS Cbm, p.Status
        FROM dbo.YarnPurchaseCargoAllocations a
        JOIN dbo.YarnPurchaseShipmentContainers c ON c.Id = a.ShipmentContainerId
        JOIN dbo.PurchaseInvoiceItems i ON i.Id = a.PurchaseInvoiceItemId
        JOIN dbo.PurchaseInvoices p ON p.Id = i.PurchaseInvoiceId
        WHERE a.Status = 'Allocated'
        """);

    private static object[] FreightCostOptions(IEnumerable<FreightCostRow> rows, Guid? billId, Guid? containerId, Guid supplier) =>
        rows.Where(x => x.BillId == billId && (x.ContainerId == null ||
            x.ContainerId == containerId && (x.SupplierId == null || x.SupplierId == supplier)))
            .Select(x => (object)new
            {
                scope = x.ContainerId == null ? "bill" : x.SupplierId == null ? "container" : "supplier",
                amount = Exact(x.Amount), x.Currency, x.WithTax, x.Payer, x.IsLocked, x.RowVersion,
                x.CostDate, x.RateDate, x.RateSource, referenceRate = Exact(x.BaseCnyPerUsd), effectiveRate = Exact(x.EffectiveCnyPerUsd),
                amountUsd = Exact(x.AmountUsd)
            }).ToArray();

    private async Task WriteFreightCosts(Guid bill, Guid container, Guid supplier, DateOnly date, string? parentPayer,
        IReadOnlyList<FreightCostEdit>? edits, CancellationToken ct)
    {
        if (edits is not { Count: > 0 }) return;
        if (!runtime.Restored || edits.Count > 3 || edits.Any(x => x is null || x.Scope is not ("bill" or "container" or "supplier"))
            || edits.Select(x => x.Scope).Distinct().Count() != edits.Count)
            throw new ShipmentDraftFailure("کرایه", "محدودهٔ هزینه معتبر نیست.");

        foreach (var edit in edits)
        {
            Guid? containerId = edit.Scope == "bill" ? null : container;
            Guid? supplierId = edit.Scope == "supplier" ? supplier : null;
            var payer = string.IsNullOrWhiteSpace(edit.Payer) ? parentPayer : edit.Payer;
            if (payer is not (PartnerFreightPayer or BuyerFreightPayer)
                || edit.Amount < 0 || !FitsPrecision(edit.Amount) || edit.Currency is not (Currency.USD or Currency.CNY)
                || (edit.WithTax && edit.Currency == Currency.USD))
                throw new ShipmentDraftFailure("کرایه", "مبلغ، ارز یا متعهد پرداخت هزینه معتبر نیست.");

            var existing = await FreightCosts().SingleOrDefaultAsync(x => x.BillId == bill &&
                x.ContainerId == containerId && x.SupplierId == supplierId, ct);
            if (!(existing?.RowVersion ?? []).SequenceEqual(edit.RowVersion ?? []))
                throw new ShipmentDraftFailure("کرایه", "هزینه تغییر کرده است. فاکتور را بازخوانی کنید.");
            var scope = FreightCostsCargo().Where(x => x.BillId == bill &&
                (containerId == null || x.ContainerId == containerId) && (supplierId == null || x.SupplierId == supplierId));
            if (existing?.IsLocked == true || await scope.AnyAsync(x => x.Status != (int)DocumentStatus.Draft, ct))
                throw new ShipmentDraftFailure("کرایه", "هزینه برای بار قطعی‌شده قابل تغییر نیست.");
            if (!await scope.AnyAsync(ct))
                throw new ShipmentDraftFailure("کرایه", "برای این هزینه باری تخصیص نیافته است.");

            var usd = edit.Amount;
            decimal? baseRate = null, effectiveRate = null, vat = null;
            var costDate = existing is { Currency: Currency.CNY, BaseCnyPerUsd: not null } ? existing.CostDate : date;
            DateOnly? rateDate = null;
            string? source = null;
            if (edit.Amount > 0 && edit.Currency == Currency.CNY)
            {
                if (existing is { Currency: Currency.CNY, BaseCnyPerUsd: not null })
                {
                    baseRate = existing.BaseCnyPerUsd;
                    rateDate = existing.RateDate;
                    source = existing.RateSource;
                }
                else
                {
                    var rate = await db.ExchangeRates.AsNoTracking().Where(x => x.RateDate == date
                        && x.FromCurrency == Currency.USD && x.ToCurrency == Currency.CNY && x.IsFinal && x.Rate > 0)
                        .SingleOrDefaultAsync(ct);
                    if (rate is not null)
                    {
                        baseRate = rate.Rate;
                        rateDate = rate.RateDate;
                        source = string.IsNullOrWhiteSpace(rate.Source) ? "ExchangeRates" : rate.Source;
                        if (source.Length > 256) source = source[..256];
                    }
                    else
                    {
                        var services = ControllerContext.HttpContext?.RequestServices;
                        var reference = services is null ? null : await ReadFrankfurterRate(date,
                            services.GetRequiredService<IHttpClientFactory>(), services.GetRequiredService<IMemoryCache>(), ct);
                        if (reference is null) throw new ShipmentDraftFailure("کرایه", "نرخ تاریخی یوان به دلار برای تاریخ فاکتور در دسترس نیست.");
                        baseRate = reference.Rates["CNY"];
                        rateDate = reference.Date;
                        source = "Frankfurter";
                    }
                }
                if (edit.WithTax)
                {
                    if (existing is { WithTax: true } && existing.RateDate == rateDate) vat = existing.VatPercent;
                    vat ??= await db.Database.SqlQuery<TaxTerms>($"""
                        SELECT EffectiveFrom, VatPercent FROM dbo.YarnPurchaseTaxTerms WHERE EffectiveFrom <= {costDate}
                        """).OrderByDescending(x => x.EffectiveFrom).Select(x => (decimal?)x.VatPercent).FirstOrDefaultAsync(ct);
                    if (vat is null) throw new ShipmentDraftFailure("کرایه", "نرخ مالیات برای تاریخ هزینهٔ یوانی ثبت نشده است.");
                }
                if (baseRate is not > 0 || !FitsPrecision(baseRate.Value) || edit.WithTax && baseRate < 0.01m)
                    throw new ShipmentDraftFailure("کرایه", "نرخ محاسباتی یوان معتبر نیست.");
                effectiveRate = edit.WithTax ? YarnPurchaseCurrency.Calculate(baseRate!.Value, 0, vat!.Value).EffectiveRate : baseRate;
                usd = decimal.Round(edit.Amount / effectiveRate!.Value, 6, MidpointRounding.AwayFromZero);
                if (!FitsPrecision(usd)) throw new ShipmentDraftFailure("کرایه", "معادل دلاری هزینه خارج از محدوده است.");
            }

            var id = existing?.Id ?? Guid.NewGuid();
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                UPDATE dbo.YarnPurchaseFreightCosts
                SET Amount={Money("amount", edit.Amount)}, Currency={(int)edit.Currency}, WithTax={edit.WithTax},
                    VatPercent={vat}, CostDate={costDate}, RateDate={rateDate}, RateSource={source}, BaseCnyPerUsd={baseRate},
                    EffectiveCnyPerUsd={effectiveRate}, AmountUsd={Money("usd", usd)}, Payer={payer}
                WHERE Id={id};
                IF @@ROWCOUNT = 0
                    INSERT dbo.YarnPurchaseFreightCosts
                        (Id, BillId, ContainerId, SupplierId, Amount, Currency, WithTax, VatPercent, CostDate,
                         RateDate, RateSource, BaseCnyPerUsd, EffectiveCnyPerUsd, AmountUsd, Payer)
                    VALUES ({id}, {bill}, {containerId}, {supplierId}, {Money("insertAmount", edit.Amount)}, {(int)edit.Currency},
                         {edit.WithTax}, {vat}, {costDate}, {rateDate}, {source}, {baseRate}, {effectiveRate}, {Money("insertUsd", usd)}, {payer});
                """, ct);
        }
    }

    private sealed record FreightCostBooking(Guid[] CostIds, Dictionary<Guid, decimal> Amounts, decimal BuyerUsd);

    private async Task<FreightCostBooking?> BookableFreightCosts(Guid invoiceId, CancellationToken ct)
    {
        var empty = new FreightCostBooking([], [], 0);
        if (!runtime.Restored) return empty;
        var invoiceCargo = await FreightCostsCargo().Where(x => x.InvoiceId == invoiceId).ToArrayAsync(ct);
        if (invoiceCargo.Length == 0) return empty;
        var billIds = invoiceCargo.Select(x => x.BillId).Distinct().ToArray();
        var costs = (await FreightCosts().Where(x => billIds.Contains(x.BillId) && x.Amount > 0).ToArrayAsync(ct))
            .Where(cost => invoiceCargo.Any(row => InFreightCostScope(cost, row))).ToArray();
        if (costs.Length == 0) return empty;
        var waybillCosts = costs.Where(x => x.ContainerId == null).Select(x => x.BillId).Distinct().ToArray();
        var containerCosts = costs.Where(x => x.ContainerId != null).Select(x => x.ContainerId!.Value).Distinct().ToArray();
        var allCargo = await FreightCostsCargo().Where(row => waybillCosts.Contains(row.BillId) ||
            containerCosts.Contains(row.ContainerId)).ToArrayAsync(ct);
        var amounts = new Dictionary<Guid, decimal>();
        decimal buyerUsd = 0;
        foreach (var cost in costs)
        {
            var scope = allCargo.Where(row => InFreightCostScope(cost, row)).ToDictionary(row => row.AllocationId);
            var shares = YarnContainerFreightAllocation.Calculate(cost.AmountUsd,
                scope.Values.Select(row => new YarnContainerFreightAllocation.Cargo(row.AllocationId, row.Cbm)).ToArray());
            if (shares is null) return null;
            foreach (var share in shares.Where(share => scope[share.Id].InvoiceId == invoiceId))
            {
                amounts[share.Id] = amounts.GetValueOrDefault(share.Id) + share.Amount;
                if (cost.Payer == BuyerFreightPayer) buyerUsd += share.Amount;
            }
        }
        return new(costs.Select(cost => cost.Id).ToArray(), amounts, buyerUsd);
    }

    private static bool InFreightCostScope(FreightCostRow cost, FreightCostCargo row) =>
        cost.BillId == row.BillId && (cost.ContainerId == null || cost.ContainerId == row.ContainerId)
        && (cost.SupplierId == null || cost.SupplierId == row.SupplierId);
}
