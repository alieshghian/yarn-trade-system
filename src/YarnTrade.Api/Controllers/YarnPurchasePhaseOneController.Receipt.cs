using System.Data;
using System.Security.Claims;
using Microsoft.Data.SqlClient;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;
using YarnTrade.Api.Services;

namespace YarnTrade.Api.Controllers;

public sealed partial class YarnPurchasePhaseOneController
{
    private Guid? ActorId => Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var id) ? id : null;

    [HttpGet("containers/{containerId:guid}/receipt"), RequirePermission("inventory.view")]
    public async Task<IActionResult> ReviewReceipt(Guid containerId, CancellationToken ct,bool summaryOnly=false)
    {
        if (!Enabled) return NotFound();
        var container = await db.Database.SqlQuery<Container>($"""
            SELECT Id, ContainerNumber, ContainerType, TransportMode, VerifiedPayloadKg, RowVersion
            FROM dbo.YarnPurchaseShipmentContainers WHERE Id = {containerId}
            """).SingleOrDefaultAsync(ct);
        if (container is null) return NotFound();
        var receipt = await db.Database.SqlQuery<ReceiptView>($"""
            SELECT WarehouseId, ReceivedAtUtc FROM dbo.YarnPurchaseContainerReceipts WHERE ContainerId = {containerId}
            """).SingleOrDefaultAsync(ct);
        var cargo = summaryOnly ? [] : await ReceiptRows(containerId).OrderBy(x => x.LineNumber).ThenBy(x => x.Id).ToListAsync(ct);
        var discrepancies = summaryOnly ? [] : await db.Database.SqlQuery<DiscrepancyView>($"""
            SELECT d.AllocationId, d.ActualNetKg, d.ActualGrossKg, d.ActualPackages, d.Reason, d.CorrectedAtUtc
            FROM dbo.YarnPurchaseReceiptDiscrepancies d JOIN dbo.YarnPurchaseCargoAllocations a ON a.Id = d.AllocationId
            WHERE a.ShipmentContainerId = {containerId}
            """).ToListAsync(ct);
        return Ok(new { container, receipt, cargo, discrepancies });
    }

    private IQueryable<AllocationLine> ReceiptRows(Guid containerId)=>db.Database.SqlQuery<AllocationLine>($"""
            SELECT a.Id, i.Id AS InvoiceLineId, i.OriginalDescription AS Product, i.LineNumber, a.PackageCount,
                   a.Packaging, a.NetWeightKg, a.GrossWeightKg, a.CommercialCbm, c.Id AS ContainerId, c.ContainerNumber, c.ContainerType, b.BillNumber,
                   c.TransportMode,CASE WHEN c.ContainerType='TRUCK' THEN c.ContainerNumber END TruckNumber,
                   c.VerifiedPayloadKg,b.EquipmentRosterJson BillRosterJson,a.CbmPerTonSnapshot CbmPerTon
            FROM dbo.YarnPurchaseCargoAllocations a
            JOIN dbo.PurchaseInvoiceItems i ON i.Id = a.PurchaseInvoiceItemId
            JOIN dbo.YarnPurchaseShipmentContainers c ON c.Id = a.ShipmentContainerId
            JOIN dbo.YarnPurchaseBillsOfLading b ON b.Id = c.BillOfLadingId
            WHERE a.ShipmentContainerId = {containerId} AND a.Status = 'Allocated'
            """);

    [HttpPost("containers/{containerId:guid}/receipt/query"),RequirePermission("inventory.view")]
    public async Task<IActionResult> QueryReceipt(Guid containerId,WarehouseGridRequest query,CancellationToken ct)
    {
        if(!Enabled)return NotFound();
        var lines=db.Database.SqlQuery<IntakeLine>($"""
            SELECT a.Id,i.LineNumber,i.OriginalDescription Product,b.BillNumber,a.NetWeightKg,a.GrossWeightKg,a.PackageCount,
                   CASE WHEN r.ContainerId IS NULL THEN NULL WHEN d.CorrectedAtUtc IS NULL THEN COALESCE(d.ActualNetKg,a.NetWeightKg) ELSE a.NetWeightKg END ReceivedNetKg,
                   CASE WHEN r.ContainerId IS NULL THEN NULL WHEN d.CorrectedAtUtc IS NULL THEN COALESCE(d.ActualGrossKg,a.GrossWeightKg) ELSE a.GrossWeightKg END ReceivedGrossKg,
                   CASE WHEN r.ContainerId IS NULL THEN NULL WHEN d.CorrectedAtUtc IS NULL THEN COALESCE(d.ActualPackages,a.PackageCount) ELSE a.PackageCount END ReceivedPackages,
                   d.Reason,d.CorrectedAtUtc
            FROM dbo.YarnPurchaseCargoAllocations a
            JOIN dbo.PurchaseInvoiceItems i ON i.Id=a.PurchaseInvoiceItemId
            JOIN dbo.YarnPurchaseShipmentContainers c ON c.Id=a.ShipmentContainerId
            JOIN dbo.YarnPurchaseBillsOfLading b ON b.Id=c.BillOfLadingId
            LEFT JOIN dbo.YarnPurchaseContainerReceipts r ON r.ContainerId=c.Id
            LEFT JOIN dbo.YarnPurchaseReceiptDiscrepancies d ON d.AllocationId=a.Id
            WHERE a.ShipmentContainerId={containerId} AND a.Status='Allocated'
            """);
        var result=await ServerReportQuery.Run(lines,query,ct,["LineNumber","Product","NetWeightKg","GrossWeightKg","PackageCount","BillNumber","ReceivedNetKg","ReceivedGrossKg","ReceivedPackages","Reason"],defaultSortColumn:"LineNumber");
        return result.Result??Ok(result.Value);
    }

    private sealed record IntakeLine(Guid Id,int LineNumber,string Product,string BillNumber,decimal NetWeightKg,decimal GrossWeightKg,
        int PackageCount,decimal? ReceivedNetKg,decimal? ReceivedGrossKg,int? ReceivedPackages,string? Reason,DateTime? CorrectedAtUtc);

    [HttpPost("containers/{containerId:guid}/receipt"), RequirePermission("inventory.edit")]
    public async Task<IActionResult> Receive(Guid containerId, ReceiveContainerRequest input, CancellationToken ct)
    {
        if (!Enabled) return NotFound();
        if (ActorId is not Guid actor) return Unauthorized();
        if (input.WarehouseId == Guid.Empty || input.RowVersion?.Length != 8) return BadRequest();
        var code = await posting.ReceiveYarnContainerAsync(containerId, input.WarehouseId, actor, input.RowVersion, input.Actual, ct,input.ReceiptDate);
        return code switch
        {
            "RECEIVED" or "ALREADY_RECEIVED" => Ok(new { code }),
            "CONTAINER_NOT_FOUND" => NotFound(new { code }),
            _ => Conflict(new { code })
        };
    }

    [HttpPost("containers/{containerId:guid}/receipt/reconcile"), RequirePermission("inventory.edit")]
    public async Task<IActionResult> Reconcile(Guid containerId, ReconcileReceiptRequest input, CancellationToken ct)
    {
        if (!Enabled) return NotFound();
        if (ActorId is not Guid actor) return Unauthorized();
        var reason = input.Reason?.Trim();
        if (input.AllocationId == Guid.Empty || input.RowVersion?.Length != 8 || string.IsNullOrEmpty(reason) || reason.Length > 500)
            return BadRequest();
        var code = await posting.ReconcileYarnReceiptAsync(containerId, input.AllocationId, actor, input.RowVersion, reason, ct);
        return code switch
        {
            "RECONCILED" or "ALREADY_RECONCILED" => Ok(new { code }),
            "CONTAINER_NOT_FOUND" or "DISCREPANCY_NOT_FOUND" => NotFound(new { code }),
            _ => Conflict(new { code })
        };
    }

    [HttpGet("invoices/{invoiceId:guid}/receipt-progress"), RequirePermission("inventory.view"), RequirePermission("purchases.view")]
    public async Task<IActionResult> ReceiptProgress(Guid invoiceId, CancellationToken ct)
    {
        if (!Enabled) return NotFound();
        if (!await db.PurchaseInvoices.AnyAsync(x => x.Id == invoiceId, ct)) return NotFound();
        var progress = await db.Database.SqlQuery<LineProgress>($"""
            SELECT COALESCE(SUM(lines.ExpectedKg), 0) ExpectedKg, COALESCE(SUM(lines.ReceivedKg), 0) ReceivedKg,
                CONVERT(bit, CASE WHEN MIN(CASE WHEN lines.ExpectedKg > 0 AND lines.ReceivedKg = lines.ExpectedKg
                    THEN 1 ELSE 0 END) = 1 THEN 1 ELSE 0 END) Complete
            FROM (
                SELECT i.NetWeight AS ExpectedKg, COALESCE(SUM(CASE WHEN r.ContainerId IS NULL THEN 0
                    WHEN d.CorrectedAtUtc IS NULL THEN COALESCE(d.ActualNetKg, a.NetWeightKg) ELSE a.NetWeightKg END), 0) AS ReceivedKg
                FROM dbo.PurchaseInvoiceItems i
                LEFT JOIN dbo.YarnPurchaseCargoAllocations a ON a.PurchaseInvoiceItemId = i.Id AND a.Status = 'Allocated'
                LEFT JOIN dbo.YarnPurchaseContainerReceipts r ON r.ContainerId = a.ShipmentContainerId
                LEFT JOIN dbo.YarnPurchaseReceiptDiscrepancies d ON d.AllocationId = a.Id
                WHERE i.PurchaseInvoiceId = {invoiceId}
                GROUP BY i.Id, i.NetWeight
            ) lines
            """).SingleAsync(ct);
        return Ok(progress);
    }

    [HttpPost("tax-terms"), RequirePermission("settings.edit")]
    public async Task<IActionResult> RegisterTaxTerms(TaxTermsRequest input, CancellationToken ct)
    {
        if (!Enabled) return NotFound();
        if (ActorId is not Guid actor) return Unauthorized();
        if (input.EffectiveFrom == default || input.VatPercent is < 0 or > 100 || !FitsPrecision(input.VatPercent)) return BadRequest();
        return await InTransaction(async () =>
        {
            var exists = await db.Database.SqlQuery<DateOnly>($"""
                SELECT EffectiveFrom AS Value FROM dbo.YarnPurchaseTaxTerms WITH (UPDLOCK, HOLDLOCK)
                WHERE EffectiveFrom = {input.EffectiveFrom}
                """).AnyAsync(ct);
            if (exists) return Conflict(new { code = "TAX_VERSION_EXISTS" });
            if (await db.Database.SqlQuery<Guid>($"""
                SELECT PurchaseInvoiceId AS Value FROM dbo.YarnPurchaseCurrencySnapshots
                WHERE PartnerInvoiceDate >= {input.EffectiveFrom} AND FinalizedAtUtc IS NOT NULL
                """).AnyAsync(ct)) return Conflict(new { code = "TAX_VERSION_REQUIRES_LATER_DATE" });
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT dbo.YarnPurchaseTaxTerms(EffectiveFrom, VatPercent, RecordedBy)
                VALUES ({input.EffectiveFrom}, {Money("vat", input.VatPercent, 9, 6)}, {actor})
                """, ct);
            return Ok();
        }, ct);
    }

    [HttpGet("invoices/{invoiceId:guid}/partner-invoice"), RequirePermission("commerce.view"), RequirePermission("purchases.view")]
    public async Task<IActionResult> GetPartnerInvoice(Guid invoiceId, CancellationToken ct)
    {
        if (!Enabled) return NotFound();
        return await ReadCurrencyAsync(invoiceId, ct) is { } snapshot ? Ok(snapshot) : NotFound();
    }

    [HttpPost("invoices/{invoiceId:guid}/partner-invoice"), RequirePermission("commerce.edit"), RequirePermission("purchases.post")]
    public async Task<IActionResult> FinalizePartnerInvoice(Guid invoiceId, PartnerInvoiceRequest input, CancellationToken ct)
    {
        if (!Enabled) return NotFound();
        if (ActorId is not Guid actor) return Unauthorized();
        var number = Normalize(input.PartnerInvoiceNumber);
        if (number.Length is 0 or > 120 || input.PartnerInvoiceDate == default || input.PartnerInvoiceDate > DateOnly.FromDateTime(DateTime.Today) || input.OriginalCny < 0
            || !FitsPrecision(input.OriginalCny) || input.RowVersion?.Length != 8) return BadRequest();
        var submittedLines = input.Lines ?? [];
        if (submittedLines.Any(line => line is null || line.InvoiceLineId == Guid.Empty
                || line.AmountCny < 0 || !FitsPrecision(line.AmountCny))
            || submittedLines.Select(line => line.InvoiceLineId).Distinct().Count() != submittedLines.Count)
            return BadRequest(new { code = "INVALID_PARTNER_INVOICE_LINES" });
        var cnyById = submittedLines.ToDictionary(line => line.InvoiceLineId, line => line.AmountCny);

        return await InTransaction(async () =>
        {
            var invoice = await db.PurchaseInvoices.FromSqlInterpolated($"""
                SELECT * FROM dbo.PurchaseInvoices WITH (UPDLOCK, HOLDLOCK) WHERE Id = {invoiceId}
                """).AsNoTracking().SingleOrDefaultAsync(ct);
            if (invoice is null) return NotFound();
            var snapshot = await ReadCurrencyAsync(invoiceId, ct);
            if (snapshot is not null) return snapshot.PartnerInvoiceNumber == number
                && snapshot.PartnerInvoiceDate == input.PartnerInvoiceDate && snapshot.OriginalCnyAmount == input.OriginalCny
                && (cnyById.Count == 0 || snapshot.Lines.Count == cnyById.Count
                    && snapshot.Lines.All(line => cnyById.TryGetValue(line.InvoiceLineId, out var cny) && cny == line.AmountCny))
                ? Ok(snapshot) : Conflict(new { code = "PARTNER_INVOICE_FINALIZED" });
            if (!invoice.RowVersion.SequenceEqual(input.RowVersion)) return Conflict(new { code = "CONCURRENCY_CONFLICT" });
            if (invoice.Status != DocumentStatus.Draft || invoice.Currency != Currency.CNY
                || invoice.BusinessContractVersionId is not Guid contractId
                || !await db.BusinessContractVersions.AnyAsync(x => x.Id == contractId && x.PartnerPersonId.HasValue, ct))
                return Conflict(new { code = "PARTNERSHIP_PURCHASE_REQUIRED" });
            var items = await db.PurchaseInvoiceItems.AsNoTracking().Where(x => x.PurchaseInvoiceId == invoiceId)
                .OrderBy(x => x.LineNumber).ThenBy(x => x.Id).ToListAsync(ct);
            if (items.Any(item => item.YarnItemId is null))
                return BadRequest(new { error = "پیش از قطعی‌کردن فاکتور، کد کالا را برای همهٔ اقلام بارگیری مشخص کنید." });
            if (items.Count == 0 || items.Count != cnyById.Count || items.Any(item => item.NetWeight <= 0 || !cnyById.ContainsKey(item.Id))
                || submittedLines.Sum(line => line.AmountCny) != input.OriginalCny)
                return BadRequest(new { code = "PARTNER_INVOICE_LINE_TOTAL_MISMATCH" });
            if (await db.Database.SqlQuery<Guid>($"""
                SELECT PurchaseInvoiceId AS Value FROM dbo.YarnPurchaseCurrencySnapshots WITH (UPDLOCK, HOLDLOCK)
                WHERE PartnerInvoiceNumber = {number}
                """).AnyAsync(ct)) return Conflict(new { code = "PARTNER_INVOICE_NUMBER_USED" });

            var date = input.PartnerInvoiceDate;
            var rate = await db.ExchangeRates.AsNoTracking().SingleOrDefaultAsync(x => x.RateDate == date
                && x.FromCurrency == Currency.USD && x.ToCurrency == Currency.CNY && x.IsFinal && x.Rate > 0, ct);
            if (rate is null) return Conflict(new { code = "FINAL_USD_CNY_RATE_REQUIRED" });
            var terms = await db.Database.SqlQuery<TaxTerms>($"""
                SELECT EffectiveFrom, VatPercent FROM dbo.YarnPurchaseTaxTerms WHERE EffectiveFrom <= {date}
                """).OrderByDescending(x => x.EffectiveFrom).FirstOrDefaultAsync(ct);
            if (terms is null) return Conflict(new { code = "TAX_TERMS_REQUIRED" });
            var contract = await db.BusinessContractVersions.AsNoTracking().SingleAsync(row => row.Id == contractId, ct);
            if (contract.PrimaryInvestorId is not Guid owner || contract.PartnerInvestorId is not Guid partner || owner == partner)
                return Conflict(new { code = "PURCHASE_PARTIES_REQUIRED" });
            var allocations = System.Text.Json.JsonSerializer.Deserialize<CostResponsibilityInput[]>(contract.CostResponsibilitiesJson) ?? [];
            var goodsShare = allocations.SingleOrDefault(x => x.CostType == "GoodsPurchase");
            var freightShare = allocations.SingleOrDefault(x => x.CostType == "InternationalFreight");
            if (goodsShare is null || freightShare is null
                || new[] { goodsShare, freightShare }.Any(x => x.Party1Percent < 0 || x.Party2Percent < 0 || x.Party1Percent + x.Party2Percent != 100))
                return Conflict(new { code = "PURCHASE_COST_SHARES_REQUIRED" });
            var (freight, freightError) = await PrepareFreightBooking(invoiceId, invoice.InternationalFreight, date, ct);
            if (freightError is not null) return freightError;
            var freightUsd = freight!.TotalUsd;
            var result = YarnPurchaseCurrency.Calculate(rate.Rate, input.OriginalCny, terms.VatPercent);
            var goodsAndFreight = result.InvoiceUsd + freightUsd;
            var grandTotal = goodsAndFreight + invoice.OtherForeignCosts;
            if (!FitsPrecision(result.EffectiveRate) || !FitsPrecision(result.InvoiceUsd) || !FitsPrecision(grandTotal)
                || freight.Legacy.Any(entry => !FitsPrecision(entry.Usd)))
                return BadRequest(new { code = "CURRENCY_AMOUNT_OUT_OF_RANGE" });
            var orderedLines = items.Select(item => new YarnPurchaseCurrency.LineCny(item.Id, cnyById[item.Id])).ToArray();
            var lines = YarnPurchaseCurrency.AllocateLines(orderedLines, result).Select((line, index) => line with
            {
                UnitPriceUsd = decimal.Round(line.AmountUsd / items[index].NetWeight, 6, MidpointRounding.AwayFromZero)
            }).ToArray();
            if (lines.Any(line => !FitsPrecision(line.UnitPriceUsd))) return BadRequest(new { code = "CURRENCY_AMOUNT_OUT_OF_RANGE" });
            var linesJson = System.Text.Json.JsonSerializer.Serialize(lines);
            var source = string.IsNullOrWhiteSpace(rate.Source) ? "ExchangeRates" : rate.Source;
            if (source.Length > 256) source = source[..256];
            await PersistFreightBooking(invoiceId, date, freight, ct);
            var extraFreight = freight.Extra;
            var baseFreightUsd = freightUsd - extraFreight.Amounts.Values.Sum();
            var partyOne = decimal.Round((result.InvoiceUsd * goodsShare.Party1Percent + baseFreightUsd * freightShare.Party1Percent) / 100, 6, MidpointRounding.AwayFromZero)
                + extraFreight.BuyerUsd;
            if (partyOne > 0) await AddPurchaseContribution(owner, invoiceId, date, number, partyOne, ct);
            if (goodsAndFreight > partyOne) await AddPurchaseContribution(partner, invoiceId, date, number, goodsAndFreight - partyOne, ct);
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT dbo.YarnPurchaseCurrencySnapshots(PurchaseInvoiceId, OriginalCnyAmount, AgreedCnyPerUsd, RecordedUsdAmount,
                    PartnerInvoiceNumber, PartnerInvoiceDate, SupplierInvoiceDate, RateSourceId, RateSource, BaseCnyPerUsd,
                    VatPercent, EffectivePercent, AgreedAdjustmentPercentagePoints, FinalizedBy, FinalizedAtUtc, FinalizedLinesJson)
                VALUES ({invoiceId}, {Money("cny", input.OriginalCny)}, {Money("effectiveRate", result.EffectiveRate)}, {Money("usd", result.InvoiceUsd)}, {number}, {date},
                    {invoice.InvoiceDate}, {rate.Id}, {source}, {Money("baseRate", rate.Rate)}, {Money("vat", terms.VatPercent, 9, 6)}, {Money("effectivePercent", result.EffectivePercent, 9, 6)},
                    {Money("adjustment", YarnPurchaseCurrency.AgreedAdjustmentPercentagePoints, 16, 14)}, {actor}, {DateTime.UtcNow}, {linesJson});
                UPDATE item SET GoodsAmountUSD = line.AmountUsd, UnitPriceUSD = line.UnitPriceUsd
                FROM dbo.PurchaseInvoiceItems item
                JOIN OPENJSON({linesJson}) WITH (InvoiceLineId uniqueidentifier '$.InvoiceLineId',
                    AmountUsd decimal(20,6) '$.AmountUsd', UnitPriceUsd decimal(20,6) '$.UnitPriceUsd') line
                    ON line.InvoiceLineId = item.Id
                WHERE item.PurchaseInvoiceId = {invoiceId};
                UPDATE dbo.PurchaseInvoices SET GoodsTotal = {Money("goodsTotal", result.InvoiceUsd)},
                    InternationalFreight = {Money("freightTotal", freightUsd)}, GrandTotal = {Money("grandTotal", grandTotal)},
                    Status = {(int)DocumentStatus.Posted}, PostedAtUtc = SYSUTCDATETIME(), UpdatedAtUtc = SYSUTCDATETIME() WHERE Id = {invoiceId};
                """, ct);
            await posting.StockPreviouslyReceivedYarnAsync(invoiceId, ct);
            return Ok(await ReadCurrencyAsync(invoiceId, ct));
        }, ct);
    }

    private static SqlParameter Money(string name, decimal value, byte precision = 20, byte scale = 6) =>
        new(name, SqlDbType.Decimal) { Precision = precision, Scale = scale, Value = value };

    private Task<CurrencyView?> ReadCurrencyAsync(Guid invoiceId, CancellationToken ct) => db.Database.SqlQuery<CurrencyView>($"""
        SELECT OriginalCnyAmount, AgreedCnyPerUsd, RecordedUsdAmount, PartnerInvoiceNumber, PartnerInvoiceDate,
            SupplierInvoiceDate, RateSourceId, RateSource, BaseCnyPerUsd, VatPercent, EffectivePercent, FinalizedLinesJson
        FROM dbo.YarnPurchaseCurrencySnapshots WHERE PurchaseInvoiceId = {invoiceId}
        """).SingleOrDefaultAsync(ct);

    public sealed record ReceiveContainerRequest(Guid WarehouseId, byte[]? RowVersion, IReadOnlyList<YarnReceiptActual>? Actual,DateOnly? ReceiptDate=null);
    public sealed record ReconcileReceiptRequest(Guid AllocationId, byte[]? RowVersion, string? Reason);
    public sealed record TaxTermsRequest(DateOnly EffectiveFrom, decimal VatPercent);
    public sealed record PartnerInvoiceRequest(string PartnerInvoiceNumber, DateOnly PartnerInvoiceDate, decimal OriginalCny,
        byte[]? RowVersion, IReadOnlyList<YarnPurchaseCurrency.LineCny>? Lines);

    private sealed class ReceiptView
    {
        public Guid WarehouseId { get; set; }
        public DateTime ReceivedAtUtc { get; set; }
    }

    private sealed class DiscrepancyView
    {
        public Guid AllocationId { get; set; }
        public decimal ActualNetKg { get; set; }
        public decimal ActualGrossKg { get; set; }
        public int ActualPackages { get; set; }
        public string Reason { get; set; } = "";
        public DateTime? CorrectedAtUtc { get; set; }
    }

    private sealed class LineProgress
    {
        public decimal ExpectedKg { get; set; }
        public decimal ReceivedKg { get; set; }
        public bool Complete { get; set; }
    }

    private sealed class TaxTerms
    {
        public DateOnly EffectiveFrom { get; set; }
        public decimal VatPercent { get; set; }
    }

    private sealed class CurrencyView
    {
        public decimal OriginalCnyAmount { get; set; }
        public decimal AgreedCnyPerUsd { get; set; }
        public decimal RecordedUsdAmount { get; set; }
        [System.ComponentModel.DataAnnotations.Schema.NotMapped]
        public string RecordedUsdText => RecordedUsdAmount.ToString("F2", System.Globalization.CultureInfo.InvariantCulture);
        public string? PartnerInvoiceNumber { get; set; }
        public DateOnly? PartnerInvoiceDate { get; set; }
        public DateOnly? SupplierInvoiceDate { get; set; }
        public Guid? RateSourceId { get; set; }
        public string? RateSource { get; set; }
        public decimal? BaseCnyPerUsd { get; set; }
        public decimal? VatPercent { get; set; }
        public decimal? EffectivePercent { get; set; }
        [System.Text.Json.Serialization.JsonIgnore]
        public string? FinalizedLinesJson { get; set; }
        [System.ComponentModel.DataAnnotations.Schema.NotMapped]
        public IReadOnlyList<YarnPurchaseCurrency.LineUsd> Lines => FinalizedLinesJson is null ? []
            : System.Text.Json.JsonSerializer.Deserialize<YarnPurchaseCurrency.LineUsd[]>(FinalizedLinesJson) ?? [];
    }
}
