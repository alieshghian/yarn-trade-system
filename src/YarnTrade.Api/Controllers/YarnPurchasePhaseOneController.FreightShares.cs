using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;
using YarnTrade.Api.Services;

namespace YarnTrade.Api.Controllers;

public sealed partial class YarnPurchasePhaseOneController
{
    private IQueryable<FreightCargo> FreightCargoRows(Guid invoiceId) => db.Database.SqlQuery<FreightCargo>($"""
        SELECT a.Id, a.RowVersion, a.ShipmentContainerId AS ContainerId, i.PurchaseInvoiceId AS InvoiceId,
            p.InternalNumber AS InvoiceNumber, p.Status AS InvoiceStatus, i.OriginalDescription AS Goods, supplier.DisplayName AS Supplier,
            a.CommercialCbm AS Cbm, a.NetWeightKg,
            s.PercentOfFreight, s.OriginalAmount, s.BookedUsd, s.Cbm AS PreviousCbm, s.NetWeightKg AS PreviousNetWeight
        FROM dbo.YarnPurchaseCargoAllocations a
        JOIN dbo.PurchaseInvoiceItems i ON i.Id = a.PurchaseInvoiceItemId
        JOIN dbo.PurchaseInvoices p ON p.Id = i.PurchaseInvoiceId
        JOIN dbo.Persons supplier ON supplier.Id=p.SupplierId
        LEFT JOIN dbo.YarnPurchaseContainerFreightShares s ON s.AllocationId = a.Id
        WHERE a.Status = 'Allocated' AND EXISTS (
            SELECT 1 FROM dbo.YarnPurchaseCargoAllocations candidate
            JOIN dbo.PurchaseInvoiceItems line ON line.Id = candidate.PurchaseInvoiceItemId
            WHERE candidate.Status = 'Allocated' AND candidate.ShipmentContainerId = a.ShipmentContainerId
                AND line.PurchaseInvoiceId = {invoiceId})
        """);

    [HttpGet("invoices/{invoiceId:guid}/freight-shares"), RequirePermission("commerce.view"), RequirePermission("purchases.view")]
    public async Task<IActionResult> FreightShares(Guid invoiceId, CancellationToken ct)
    {
        if (!Enabled) return NotFound();
        var invoice = await db.PurchaseInvoices.AsNoTracking().Where(x => x.Id == invoiceId).Select(x => new { x.SupplierId }).SingleOrDefaultAsync(ct);
        if (invoice is null) return NotFound();
        var containers = await FreightRows(invoiceId).OrderBy(row => row.ContainerNumber).ThenBy(row => row.ContainerId).ToListAsync(ct);
        var rows = (await FreightCargoRows(invoiceId).OrderBy(row => row.Id).ToListAsync(ct)).ToLookup(row => row.ContainerId);
        var rates = new Dictionary<(Guid, string), WaybillRate?>();
        if (runtime.Restored)
            foreach (var key in containers.Select(c => (c.BillId, c.EquipmentType)).Distinct())
                rates[key] = await ReadWaybillRate(key.BillId, key.EquipmentType, ct);
        var billIds = containers.Select(x => x.BillId).Distinct().ToArray();
        var costs = runtime.Restored && billIds.Length > 0
            ? await FreightCosts().Where(x => billIds.Contains(x.BillId)).ToArrayAsync(ct) : [];
        return Ok(containers.Select(container =>
        {
            var cargo = rows[container.ContainerId].ToArray();
            var suggested = YarnContainerFreightAllocation.Calculate(container.Amount ?? 0,
                cargo.Select(row => new YarnContainerFreightAllocation.Cargo(row.Id, row.Cbm)).ToArray())?.ToDictionary(share => share.Id);
            return new
            {
                container.ContainerId, container.ContainerNumber, container.RowVersion,
                Bill = runtime.Restored ? container.BillNumber : null,
                Costs = FreightCostOptions(costs, container.BillId, container.ContainerId, invoice.SupplierId),
                EquipmentType = container.EquipmentType,
                Tariff = runtime.Restored && container.Currency is null or Currency.USD or Currency.CNY ? new {
                    Bill = container.BillNumber, Type = container.EquipmentType,
                    Base = Exact(rates[(container.BillId, container.EquipmentType)]?.BaseUsd),
                    Extra = Exact(rates[(container.BillId, container.EquipmentType)]?.ExtraUsd),
                    Partial = false
                } : null,
                Amount = Exact(container.Amount), container.Currency, TotalCbm = Exact(cargo.Sum(row => row.Cbm)),
                TotalWeight = Exact(cargo.Sum(row => row.NetWeightKg)),
                Shared = cargo.Any(row => row.InvoiceId != invoiceId),
                Frozen = container.BookedUsd.HasValue || cargo.Any(row => row.InvoiceStatus != (int)DocumentStatus.Draft),
                ReconfirmationRequired = container.Amount.HasValue && cargo.Any(row => row.PreviousCbm != row.Cbm || row.PreviousNetWeight != row.NetWeightKg),
                Items = cargo.Select(row => new
                {
                    row.Id, row.RowVersion, row.Goods, row.InvoiceNumber, row.Supplier, Cbm = Exact(row.Cbm), Weight = Exact(row.NetWeightKg),
                    Percent = Exact(row.PercentOfFreight), Amount = Exact(row.OriginalAmount), Usd = Exact(row.BookedUsd),
                    UsdPerKg = row.BookedUsd.HasValue ? Exact(row.BookedUsd / row.NetWeightKg) : null,
                    SuggestedPercent = suggested is null ? null : Exact(suggested[row.Id].Percent)
                })
            };
        }));
    }

    [HttpPut("invoices/{invoiceId:guid}/freight-shares"), RequirePermission("commerce.edit"), RequirePermission("purchases.edit")]
    public async Task<IActionResult> SaveFreightShares(Guid invoiceId, IReadOnlyList<FreightSharesInput> inputs, CancellationToken ct)
    {
        if (!Enabled) return NotFound();
        return await InTransaction(async () =>
        {
            var invoice = await db.PurchaseInvoices.FromSqlInterpolated($"""
                SELECT * FROM dbo.PurchaseInvoices WITH (UPDLOCK, HOLDLOCK) WHERE Id = {invoiceId}
                """).SingleOrDefaultAsync(ct);
            if (invoice is null) return NotFound();
            if (invoice.Status != DocumentStatus.Draft || await ReadCurrencyAsync(invoiceId, ct) is not null)
                return Conflict(new { code = "PARTNER_INVOICE_FINALIZED" });
            var failure = await WriteFreightShares(invoiceId, inputs, ct);
            if (failure is not null) return failure;
            if (inputs.Count > 0)
            {
                invoice.UpdatedAtUtc = DateTime.UtcNow;
                await db.SaveChangesAsync(ct);
            }
            return NoContent();
        }, ct);
    }

    // The caller holds the invoice lock in a serializable transaction. Validate every container before writing any of them.
    private async Task<IActionResult?> WriteFreightShares(Guid invoiceId, IReadOnlyList<FreightSharesInput> inputs, CancellationToken ct)
    {
        if (inputs.Count == 0) return null;
        if (inputs.Any(input => input is null || input.Rows is null || input.Amount is null)
            || inputs.Select(input => input.ContainerId).Distinct().Count() != inputs.Count)
            return BadRequest(new { code = "INVALID_FREIGHT_SHARES" });
        if (inputs.Any(input => input.Currency != Currency.USD && (input.Currency != Currency.CNY || !input.Individual)
            || input.Individual && (input.Rate is not null || input.Rows.Any(row => row?.Percent.HasValue == true))))
            return BadRequest(new { code = "INVALID_FREIGHT_CURRENCY_OR_RATE" });
        var containers = await FreightRows(invoiceId).ToDictionaryAsync(row => row.ContainerId, ct);
        if (inputs.Any(input=>!containers.ContainsKey(input.ContainerId))) return NotFound();
        var totals = inputs.GroupBy(input => (containers[input.ContainerId].BillId, containers[input.ContainerId].EquipmentType));
        if (totals.Any(group => group.Any(line => line.GroupTotal.HasValue) && !ValidFreightGroupTotal(
            group.Select(line => (line.Individual, line.GroupTotal, line.Amount, line.Currency!.Value)))))
            return InvalidFreightTotal();
        var rows = (await FreightCargoRows(invoiceId).ToListAsync(ct)).ToLookup(row => row.ContainerId);
        var accepted = new List<(FreightSharesInput Input, FreightCargo[] Cargo, IReadOnlyList<YarnContainerFreightAllocation.Share> Shares)>();
        foreach (var input in inputs)
        {
            if (!containers.TryGetValue(input.ContainerId, out var container)) return NotFound();
            if (container.Currency is not (null or Currency.USD or Currency.CNY))
                return Conflict(new { code = "HISTORICAL_FREIGHT_CURRENCY_LOCKED" });
            var cargo = rows[input.ContainerId].ToArray();
            if (container.BookedUsd.HasValue || cargo.Any(row => row.InvoiceStatus != (int)DocumentStatus.Draft))
                return Conflict(new { code = "CONTAINER_FREIGHT_FINALIZED" });
            if (!(container.RowVersion ?? []).SequenceEqual(input.RowVersion ?? []))
                return Conflict(new { code = "CONCURRENCY_CONFLICT" });
            if (input.Rows.Any(row => row is null || row.RowVersion is not { Length: 8 })
                || input.Rows.Select(row => row.Id).Distinct().Count() != input.Rows.Count)
                return BadRequest(new { code = "INVALID_FREIGHT_SHARES" });
            var submitted = input.Rows.ToDictionary(row => row.Id);
            if (cargo.Length != submitted.Count || cargo.Any(row => !submitted.TryGetValue(row.Id, out var edit)
                    || !row.RowVersion.SequenceEqual(edit.RowVersion)))
                return Conflict(new { code = "FREIGHT_CARGO_CHANGED" });
            if (runtime.Restored && !input.Individual)
            {
                if (input.Rate is {} rate)
                {
                    try { await EnsureWaybillRate(container.BillId, container.EquipmentType, rate, container.BillNumber, ct); }
                    catch (ShipmentDraftFailure error) { return Conflict(new { error = error.Message }); }
                }
                var agreed = input.Rate ?? await ReadWaybillRate(container.BillId, container.EquipmentType, ct);
                if (agreed is not null && (agreed.BaseUsd + agreed.ExtraUsd != input.Amount || input.Rows.Any(row => row.Percent.HasValue)))
                    return Conflict(new { error = "سهم کرایه باید بر اساس نرخ بارنامه و حجم هر ردیف محاسبه شود." });
            }
            var shares = YarnContainerFreightAllocation.Calculate(input.Amount!.Value,
                cargo.Select(row => new YarnContainerFreightAllocation.Cargo(row.Id, row.Cbm)).ToArray(),
                submitted.Values.All(row => row.Percent.HasValue) ? submitted.ToDictionary(row => row.Key, row => row.Value.Percent!.Value) : null);
            if (shares is null || submitted.Values.Any(row => row.Percent.HasValue) && submitted.Values.Any(row => !row.Percent.HasValue))
                return BadRequest(new { code = "INVALID_FREIGHT_SHARES", error = "حجم کالاها و جمع سهم‌های کرایه را بررسی کنید." });
            accepted.Add((input, cargo, shares));
        }

        foreach (var (input, cargo, shares) in accepted)
        {
            var json = System.Text.Json.JsonSerializer.Serialize(shares.Select((share, index) => new
            {
                AllocationId = share.Id, cargo[index].Cbm, cargo[index].NetWeightKg, share.Percent, share.Amount
            }));
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                UPDATE dbo.YarnPurchaseContainerFreight SET Amount = {Money("newAmount", input.Amount!.Value)}, Currency = {(int)input.Currency!.Value}
                WHERE ContainerId = {input.ContainerId};
                IF @@ROWCOUNT = 0
                    INSERT dbo.YarnPurchaseContainerFreight(ContainerId, InvoiceId, Amount, Currency)
                    VALUES ({input.ContainerId}, {invoiceId}, {Money("insertAmount", input.Amount!.Value)}, {(int)input.Currency!.Value});
                DELETE dbo.YarnPurchaseContainerFreightShares WHERE ContainerId = {input.ContainerId};
                INSERT dbo.YarnPurchaseContainerFreightShares(ContainerId, AllocationId, Cbm, NetWeightKg, PercentOfFreight, OriginalAmount)
                SELECT {input.ContainerId}, AllocationId, Cbm, NetWeightKg, [Percent], Amount FROM OPENJSON({json})
                WITH (AllocationId uniqueidentifier, Cbm decimal(20,6), NetWeightKg decimal(20,6), [Percent] decimal(9,6), Amount decimal(20,6));
                """, ct);
        }
        return null;
    }

    private IActionResult InvalidFreightTotal() =>
        BadRequest(new { code = "FREIGHT_TOTAL_MISMATCH", error = "جمع کرایهٔ وسیله‌ها باید با مبلغ کل و ارز انتخاب‌شده یکسان باشد." });

    private static bool ValidFreightGroupTotal(IEnumerable<(bool Individual, decimal? GroupTotal, decimal? Amount, Currency Currency)> group)
    {
        var entries = group.ToArray();
        var first = entries[0];
        return first.GroupTotal is > 0 && FitsPrecision(first.GroupTotal.Value)
            && entries.All(line => line.Individual && line.GroupTotal == first.GroupTotal && line.Currency == first.Currency
                && line.Amount is > 0 && FitsPrecision(line.Amount.Value))
            && entries.Sum(line => line.Amount) == first.GroupTotal;
    }

    public sealed record FreightSharesInput(Guid ContainerId, decimal? Amount, Currency? Currency, byte[]? RowVersion, IReadOnlyList<FreightCargoShareInput> Rows, WaybillRate? Rate = null, bool Individual = false, decimal? GroupTotal = null);
    public sealed record FreightCargoShareInput(Guid Id, byte[] RowVersion, decimal? Percent);

    private IQueryable<StoredFreightShare> StoredFreightShares(Guid invoiceId) => db.Database.SqlQuery<StoredFreightShare>($"""
        SELECT s.ContainerId, s.AllocationId, i.PurchaseInvoiceId AS InvoiceId, s.Cbm, s.NetWeightKg, s.OriginalAmount, s.PercentOfFreight
        FROM dbo.YarnPurchaseContainerFreightShares s
        JOIN dbo.YarnPurchaseCargoAllocations a ON a.Id = s.AllocationId
        JOIN dbo.PurchaseInvoiceItems i ON i.Id = a.PurchaseInvoiceItemId
        WHERE EXISTS (SELECT 1 FROM dbo.YarnPurchaseCargoAllocations adjacent
            JOIN dbo.PurchaseInvoiceItems line ON line.Id = adjacent.PurchaseInvoiceItemId
            WHERE adjacent.ShipmentContainerId = s.ContainerId AND line.PurchaseInvoiceId = {invoiceId})
        """);

    private sealed class StoredFreightShare
    {
        public Guid ContainerId { get; set; }
        public Guid AllocationId { get; set; }
        public Guid InvoiceId { get; set; }
        public decimal Cbm { get; set; }
        public decimal NetWeightKg { get; set; }
        public decimal OriginalAmount { get; set; }
        public decimal PercentOfFreight { get; set; }
    }

    private sealed class FreightCargo
    {
        public Guid Id { get; set; }
        public Guid ContainerId { get; set; }
        public Guid InvoiceId { get; set; }
        public string InvoiceNumber { get; set; } = "";
        public int InvoiceStatus { get; set; }
        public byte[] RowVersion { get; set; } = [];
        public string Goods { get; set; } = "";
        public string Supplier { get; set; } = "";
        public decimal Cbm { get; set; }
        public decimal NetWeightKg { get; set; }
        public decimal? PercentOfFreight { get; set; }
        public decimal? OriginalAmount { get; set; }
        public decimal? BookedUsd { get; set; }
        public decimal? PreviousCbm { get; set; }
        public decimal? PreviousNetWeight { get; set; }
    }
}
