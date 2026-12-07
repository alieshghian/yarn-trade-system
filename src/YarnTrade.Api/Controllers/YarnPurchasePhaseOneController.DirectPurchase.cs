using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;
using YarnTrade.Api.Services;

namespace YarnTrade.Api.Controllers;

public sealed partial class YarnPurchasePhaseOneController
{
    public sealed record DirectPurchaseLine(Guid Id, Guid YarnId, Guid? ColorId, decimal Amount);
    public sealed record DirectPurchaseInput(string SupplierInvoiceNumber, DateOnly SupplierInvoiceDate, string Currency,
        byte[] RowVersion, IReadOnlyList<DirectPurchaseLine> Lines);
    public sealed record DirectPurchaseFreightInput(byte[] RowVersion, DateOnly Date, IReadOnlyList<FreightSharesInput>? Freight,
        IReadOnlyList<FreightCostTarget>? Costs);
    private sealed record DirectPurchaseSource(Guid Id, Guid? YarnId, Guid? ColorId, string? ColorCode, string Description,
        decimal NetKg, decimal GrossKg, int Packages, string CargoKind, string ContainerNumber, decimal Cbm,
        Guid AllocationId, Guid ContributionId, Guid ShipmentContainerId);
    private sealed record DirectPurchaseSnapshot(string SupplierInvoiceNumber, DateOnly SupplierInvoiceDate,
        string CurrencyCode, decimal OriginalAmount, decimal CurrencyPerUsd, decimal GoodsUsd, string RequestHash, string FinalizedLinesJson);

    private IQueryable<DirectPurchaseSource> DirectPurchaseSources(Guid id) => db.Database.SqlQuery<DirectPurchaseSource>($"""
        SELECT i.Id,i.YarnItemId AS YarnId,i.YarnColorId AS ColorId,i.OriginalSpecification AS ColorCode,i.OriginalDescription AS Description,
               a.NetWeightKg AS NetKg,a.GrossWeightKg AS GrossKg,a.PackageCount AS Packages,
               l.PurchaseKind AS CargoKind,c.ContainerNumber,a.CommercialCbm AS Cbm,
               a.Id AS AllocationId,l.Id AS ContributionId,a.ShipmentContainerId
        FROM dbo.YarnLoadingInvoices link
        JOIN dbo.PurchaseInvoices p ON p.Id=link.InvoiceId AND p.SupplierId=link.SupplierId
        JOIN dbo.PurchaseInvoiceItems i ON i.PurchaseInvoiceId=p.Id
        JOIN dbo.YarnPurchaseCargoAllocations a ON a.PurchaseInvoiceItemId=i.Id AND a.Status=N'Allocated'
        LEFT JOIN dbo.YarnPurchasePackingDetails detail ON detail.AllocationId=a.Id
        JOIN dbo.YarnLoadingContributions l ON l.Id=COALESCE(detail.ContributionId,a.Id)
            AND l.ContainerId=a.ShipmentContainerId AND l.SupplierId=p.SupplierId
        JOIN dbo.YarnPurchaseShipmentContainers c ON c.Id=a.ShipmentContainerId AND c.BillOfLadingId=link.BillId
        WHERE p.Id={id}
        """);

    private Task<DirectPurchaseSnapshot?> ReadDirectPurchase(Guid id, CancellationToken ct) =>
        db.Database.SqlQuery<DirectPurchaseSnapshot>($"""
            SELECT SupplierInvoiceNumber,SupplierInvoiceDate,CurrencyCode,OriginalAmount,CurrencyPerUsd,GoodsUsd,RequestHash,FinalizedLinesJson
            FROM dbo.YarnDirectPurchaseSnapshots WHERE PurchaseInvoiceId={id}
            """).SingleOrDefaultAsync(ct);

    [HttpGet("invoices/{id:guid}/direct-purchase"), RequirePermission("commerce.view"), RequirePermission("purchases.view")]
    public Task<IActionResult> DirectPurchase(Guid id, CancellationToken ct) => ReadLoadingPurchase(id, true, ct);

    [HttpGet("invoices/{id:guid}/partnership-loading"), RequirePermission("commerce.view"), RequirePermission("purchases.view")]
    public Task<IActionResult> PartnershipLoading(Guid id, CancellationToken ct) => ReadLoadingPurchase(id, false, ct);

    private async Task<IActionResult> ReadLoadingPurchase(Guid id, bool direct, CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        var header = await db.PurchaseInvoices.AsNoTracking().Where(p => p.Id == id).Select(p => new
        {
            p.InternalNumber, p.BillOfLadingNumber, p.InvoiceDate, p.RowVersion, p.Status,
            Supplier = db.Persons.Where(person => person.Id == p.SupplierId).Select(person => person.DisplayName).FirstOrDefault(),
            Count = p.Items.Count
        }).SingleOrDefaultAsync(ct);
        if (header is null) return NotFound();
        var lines = await DirectPurchaseSources(id).OrderBy(row => row.ContainerNumber).ThenBy(row => row.Id).ToListAsync(ct);
        if (!ValidLoadingSources(lines, header.Count) || (direct
            ? !lines.All(line => line.CargoKind is "DIRECT" or "PARTNER_SALE")
            : !lines.All(line => line.CargoKind == "PARTNERSHIP"))) return NotFound();
        if (direct) return Ok(new { header, lines, recorded = await ReadDirectPurchase(id, ct) });
        var partnership = await ReadCurrencyAsync(id, ct);
        return Ok(new { header, lines, recorded = partnership?.PartnerInvoiceDate is null ? null : new
        {
            SupplierInvoiceNumber = partnership.PartnerInvoiceNumber, SupplierInvoiceDate = partnership.PartnerInvoiceDate,
            CurrencyCode = "CNY", GoodsUsd = partnership.RecordedUsdAmount,
            FinalizedLinesJson = JsonSerializer.Serialize(partnership.Lines.Select(line => new { Id = line.InvoiceLineId, Amount = line.AmountCny }))
        } });
    }

    [HttpPut("invoices/{id:guid}/direct-purchase/freight"), RequirePermission("commerce.edit"), RequirePermission("purchases.edit")]
    public async Task<IActionResult> SaveDirectPurchaseFreight(Guid id, DirectPurchaseFreightInput input, CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        if (input.RowVersion is not { Length: 8 } || !ValidJourneyDate(input.Date)
            || input.Freight is { Count: > 2000 } || input.Costs is { Count: > 2000 })
            return BadRequest(new { code = "INVALID_PURCHASE_FREIGHT_COSTS" });
        return await InTransaction(async () =>
        {
            var invoice = await db.PurchaseInvoices.FromSqlInterpolated($"""
                SELECT * FROM dbo.PurchaseInvoices WITH (UPDLOCK,HOLDLOCK) WHERE Id={id}
                """).SingleOrDefaultAsync(ct);
            if (invoice is null) return NotFound();
            if (!invoice.RowVersion.SequenceEqual(input.RowVersion)) return Conflict(new { code = "CONCURRENCY_CONFLICT" });
            if (invoice.Status != DocumentStatus.Draft) return Conflict(new { code = "DIRECT_PURCHASE_DRAFT_REQUIRED" });
            var count = await db.PurchaseInvoiceItems.CountAsync(item => item.PurchaseInvoiceId == id, ct);
            var sources = await DirectPurchaseSources(id).ToListAsync(ct);
            if (!ValidLoadingSources(sources, count)) return Conflict(new { code = "PURCHASE_LOADING_SOURCE_REQUIRED" });
            var payer = invoice.BusinessContractVersionId.HasValue ? PartnerFreightPayer : BuyerFreightPayer;
            var error = await WriteInvoiceFreight(invoice, input.Date, payer, input.Freight, input.Costs, ct);
            if (error is not null) return error;
            invoice.UpdatedAtUtc = DateTime.UtcNow;
            await db.SaveChangesAsync(ct);
            return Ok(new { invoice.RowVersion });
        }, ct);
    }

    [HttpPost("invoices/{id:guid}/direct-purchase"), RequirePermission("commerce.edit"), RequirePermission("purchases.edit"), RequirePermission("purchases.post")]
    public async Task<IActionResult> FinalizeDirectPurchase(Guid id, DirectPurchaseInput input, CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        if (ActorId is not Guid actor) return Unauthorized();
        var number = Normalize(input.SupplierInvoiceNumber);
        if (number.Length is 0 or > 120 || !ValidJourneyDate(input.SupplierInvoiceDate) || input.RowVersion is not { Length: 8 }
            || input.Currency is not ("USD" or "CNY") || input.Lines is not { Count: > 0 and <= 2000 }
            || input.Lines.Any(line => line is null || line.Id == Guid.Empty || line.YarnId == Guid.Empty || line.Amount < 0
                || !FitsPrecision(line.Amount) || input.Currency == "USD" && decimal.Round(line.Amount, 2) != line.Amount)
            || input.Lines.Select(line => line.Id).Distinct().Count() != input.Lines.Count)
            return BadRequest(new { error = "شماره و تاریخ سند فروشنده، ارز و اقلام فاکتور را بررسی کنید." });
        var requested = input.Lines.ToDictionary(line => line.Id);
        var amount = input.Lines.Sum(line => line.Amount);
        if (!FitsPrecision(amount)) return BadRequest(new { code = "CURRENCY_AMOUNT_OUT_OF_RANGE" });
        var hash = Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(
            new { number, input.SupplierInvoiceDate, input.Currency, Lines = input.Lines.OrderBy(line => line.Id) })));
        return await InTransaction(async () =>
        {
            var invoice = await db.PurchaseInvoices.FromSqlInterpolated($"""
                SELECT * FROM dbo.PurchaseInvoices WITH (UPDLOCK,HOLDLOCK) WHERE Id={id}
                """).SingleOrDefaultAsync(ct);
            if (invoice is null) return NotFound();
            var previous = await ReadDirectPurchase(id, ct);
            if (previous is not null) return previous.RequestHash == hash ? Ok(previous) : Conflict(new { code = "DIRECT_PURCHASE_FINALIZED" });
            if (!invoice.RowVersion.SequenceEqual(input.RowVersion)) return Conflict(new { code = "CONCURRENCY_CONFLICT" });
            if (invoice.Status != DocumentStatus.Draft || await ReadCurrencyAsync(id, ct) is not null)
                return Conflict(new { code = "DIRECT_PURCHASE_DRAFT_REQUIRED" });
            var items = await db.PurchaseInvoiceItems.Where(item => item.PurchaseInvoiceId == id)
                .OrderBy(item => item.LineNumber).ThenBy(item => item.Id).ToArrayAsync(ct);
            var sources = await DirectPurchaseSources(id).ToListAsync(ct);
            if (!ValidDirectSources(sources, items.Length))
                return Conflict(new { code = "DIRECT_PURCHASE_SOURCE_REQUIRED", error = "اقلام این سند باید از بارگیری غیرشراکتی آمده باشند." });
            if (items.Length != requested.Count || items.Any(item => item.NetWeight <= 0 || !requested.ContainsKey(item.Id)))
                return BadRequest(new { code = "DIRECT_PURCHASE_LINES_CHANGED" });
            if (items.Any(item => item.YarnItemId is Guid yarn && yarn != requested[item.Id].YarnId ||
                item.YarnColorId is Guid color && color != requested[item.Id].ColorId))
                return BadRequest(new { error = "کالا یا رنگی که در بارگیری مشخص شده است باید حفظ شود." });
            var selected = input.Lines.Select(line => line.YarnId).Distinct().ToArray();
            var colors = await ReadInvoiceYarnColors(input.Lines.Select(line => (line.YarnId, line.ColorId)), ct);
            if (colors is null || await db.YarnItems.CountAsync(yarn => yarn.IsActive && selected.Contains(yarn.Id), ct) != selected.Length)
                return BadRequest(new { error = "کالا یا رنگ انتخابی معتبر نیست." });

            if (await db.Database.SqlQuery<Guid>($"""
                SELECT PurchaseInvoiceId AS Value FROM dbo.YarnDirectPurchaseSnapshots WITH (UPDLOCK,HOLDLOCK)
                WHERE SupplierId={invoice.SupplierId} AND SupplierInvoiceNumber={number}
                """).AnyAsync(ct)) return Conflict(new { code = "SUPPLIER_INVOICE_NUMBER_USED" });

            var date = input.SupplierInvoiceDate;
            ExchangeRate? rate = null;
            if (input.Currency == "CNY")
            {
                var rates = await db.ExchangeRates.AsNoTracking().Where(x => x.RateDate == date && x.FromCurrency == Currency.USD &&
                    x.ToCurrency == Currency.CNY && x.IsFinal && x.Rate > 0).Take(2).ToListAsync(ct);
                if (rates.Count != 1) return Conflict(new { code = "FINAL_USD_CNY_RATE_REQUIRED", error = "برای تاریخ سند، یک نرخ قطعی دلار به یوان لازم است." });
                rate = rates[0];
            }
            var currencyPerUsd = rate?.Rate ?? 1;
            var goodsUsd = decimal.Round(amount / currencyPerUsd, 2, MidpointRounding.AwayFromZero);
            var (freight, freightError) = await PrepareFreightBooking(id, invoice.InternationalFreight, date, ct);
            if (freightError is not null) return freightError;
            var total = goodsUsd + freight!.TotalUsd + invoice.OtherForeignCosts;
            if (!FitsPrecision(currencyPerUsd) || !FitsPrecision(goodsUsd) || !FitsPrecision(total)
                || freight.Legacy.Any(entry => !FitsPrecision(entry.Usd)))
                return BadRequest(new { code = "CURRENCY_AMOUNT_OUT_OF_RANGE" });
            var amounts = YarnPurchaseCurrency.AllocateLines(items.Select(item => new YarnPurchaseCurrency.LineCny(item.Id, requested[item.Id].Amount)).ToArray(),
                new(0, currencyPerUsd, goodsUsd));
            for (var index = 0; index < items.Length; index++)
            {
                var item = items[index];
                var row = requested[item.Id];
                item.YarnItemId = row.YarnId;
                item.YarnColorId = row.ColorId;
                if (row.ColorId is Guid color) item.OriginalSpecification = colors[color].Value;
                item.GoodsAmountUSD = amounts[index].AmountUsd;
                item.UnitPriceUSD = decimal.Round(amounts[index].AmountUsd / item.NetWeight, 6, MidpointRounding.AwayFromZero);
                if (!FitsPrecision(item.UnitPriceUSD)) return BadRequest(new { code = "CURRENCY_AMOUNT_OUT_OF_RANGE" });
            }
            var linesJson = JsonSerializer.Serialize(items.Select((item, index) => new
                { item.Id, item.YarnItemId, item.YarnColorId, Amount = requested[item.Id].Amount, amounts[index].AmountUsd }));
            await PersistFreightBooking(id, date, freight, ct);
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT dbo.YarnDirectPurchaseSnapshots (PurchaseInvoiceId,SupplierId,SupplierInvoiceNumber,SupplierInvoiceDate,CurrencyCode,
                    OriginalAmount,CurrencyPerUsd,GoodsUsd,RateId,RequestHash,FinalizedLinesJson,FinalizedBy,FinalizedAtUtc)
                VALUES ({id},{invoice.SupplierId},{number},{date},{input.Currency},{Money("amount",amount)},{Money("rate",currencyPerUsd)},
                    {Money("goods",goodsUsd)},{rate?.Id},{hash},{linesJson},{actor},SYSUTCDATETIME());
                """, ct);
            invoice.ExternalInvoiceNumber = number;
            invoice.Currency = input.Currency == "USD" ? Currency.USD : Currency.CNY;
            invoice.GoodsTotal = goodsUsd;
            invoice.InternationalFreight = freight.TotalUsd;
            invoice.GrandTotal = total;
            invoice.Status = DocumentStatus.Posted;
            invoice.PostedAtUtc = DateTime.UtcNow;
            invoice.UpdatedAtUtc = invoice.PostedAtUtc;
            db.AuditLogs.Add(new AuditLog { Action = "FinalizeDirectPurchase", EntityName = nameof(PurchaseInvoice), EntityId = id.ToString(), UserId = actor });
            await db.SaveChangesAsync(ct);
            await posting.StockPreviouslyReceivedYarnAsync(id, ct);
            return Ok(await ReadDirectPurchase(id, ct));
        }, ct);
    }

    private static bool ValidDirectSources(IReadOnlyCollection<DirectPurchaseSource> lines, int count) =>
        ValidLoadingSources(lines, count) &&
        lines.All(line => line.CargoKind is "DIRECT" or "PARTNER_SALE");

    private static bool ValidLoadingSources(IReadOnlyCollection<DirectPurchaseSource> lines, int count) =>
        count > 0 && lines.Count == count && lines.Select(line => line.Id).Distinct().Count() == count;
}
