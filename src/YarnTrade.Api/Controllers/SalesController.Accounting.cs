using System.Globalization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

public sealed partial class SalesController
{
    [HttpGet("{id:guid}/accounting"), RequirePermission("sales.view"), RequirePermission("finance.view")]
    public async Task<IActionResult> Accounting(Guid id, [FromServices] PermissionService permissions, CancellationToken ct)
    {
        var sale = await db.Sales.AsNoTracking().Where(s => s.Id == id).Select(s => new
        {
            s.Status, s.SaleDate, s.SaleMode, s.RowVersion, s.TotalCashEquivalentIRR, s.TotalCreditIncreaseIRR, s.TotalCreditSaleIRR,
            HasProvisionalLines = s.Items.Any(i => i.PriceProvisional),
            HasPostedCost = s.Items.Any(i => i.ExchangeRateSnapshot > 0),
            CostUSD = s.Items.Sum(i => i.CostUSD),
            CostIRR = s.Items.Sum(i => i.CostIRR),
            CashResultIRR = s.Items.Sum(i => i.CashProfitOrLossIRR),
            MinRate = s.Items.Where(i => i.ExchangeRateSnapshot > 0).Min(i => (decimal?)i.ExchangeRateSnapshot),
            MaxRate = s.Items.Where(i => i.ExchangeRateSnapshot > 0).Max(i => (decimal?)i.ExchangeRateSnapshot)
        }).SingleOrDefaultAsync(ct);
        if (sale is null) return NotFound();
        var received = await (from line in db.MoneyDocumentLines.AsNoTracking()
                              join receipt in db.MoneyDocuments on line.MoneyDocumentId equals receipt.Id
                              where receipt.Status == DocumentStatus.Posted && receipt.DocumentType == MoneyDocumentType.Receipt
                                    && (line.SaleId == id || line.SaleId == null && receipt.ReceiptSaleId == id)
                              select line.AmountIRR).SumAsync(ct);

        var canViewShares = (await permissions.GetEffectiveAsync(User, ct)).Contains("partners.view");
        var shares = canViewShares ? await (from entry in db.PartnerLedgerEntries.AsNoTracking()
                                           join person in db.Persons on entry.PartnerId equals person.Id
                                           where entry.SourceDocumentId == id && entry.IsPosted &&
                                                 (entry.SourceDocumentType == nameof(Sale) || entry.SourceDocumentType == "SaleReversal")
                                           group entry by new { entry.PartnerId, person.DisplayName, entry.EntryType } into groupEntry
                                           orderby groupEntry.Key.DisplayName, groupEntry.Key.EntryType
                                           select new PartnerAccountingRow(groupEntry.Key.PartnerId, groupEntry.Key.DisplayName,
                                               groupEntry.Key.EntryType, groupEntry.Sum(x => x.DebitIRR), groupEntry.Sum(x => x.CreditIRR)))
                                           .ToListAsync(ct) : [];

        var currentVersion = await db.Sales.AsNoTracking().Where(s => s.Id == id).Select(s => s.RowVersion).SingleOrDefaultAsync(ct);
        if (currentVersion is null || !currentVersion.SequenceEqual(sale.RowVersion))
            return Conflict(new { error = "فاکتور در حال تغییر است. اطلاعات مالی را دوباره بازخوانی کنید." });
        var posted = sale.Status == DocumentStatus.Posted;
        return Ok(new
        {
            sale.Status, sale.SaleDate, sale.SaleMode, sale.HasProvisionalLines,
            cashIRR = sale.Status == DocumentStatus.Draft ? null : AccountingAmount(sale.TotalCashEquivalentIRR),
            creditIncreaseIRR = sale.Status == DocumentStatus.Draft ? null : AccountingAmount(sale.TotalCreditIncreaseIRR),
            invoiceIRR = sale.Status == DocumentStatus.Draft ? null : AccountingAmount(sale.TotalCreditSaleIRR),
            costUSD = sale.HasPostedCost || sale.CostUSD != 0 ? AccountingAmount(sale.CostUSD) : null,
            costIRR = sale.HasPostedCost ? AccountingAmount(sale.CostIRR) : null,
            cashResultIRR = sale.HasPostedCost && sale.Status != DocumentStatus.Draft ? AccountingAmount(sale.CashResultIRR) : null,
            minRate = AccountingAmount(sale.MinRate), maxRate = AccountingAmount(sale.MaxRate),
            receivedIRR = AccountingAmount(received),
            remainingIRR = posted ? AccountingAmount(sale.TotalCreditSaleIRR - received) : null,
            canViewShares,
            shares = shares.Select(row => new { row.PartnerId, row.Name, row.EntryType,
                debitIRR = AccountingAmount(row.DebitIRR), creditIRR = AccountingAmount(row.CreditIRR) })
        });
    }

    private sealed record PartnerAccountingRow(Guid PartnerId, string Name, string EntryType, decimal DebitIRR, decimal CreditIRR);
    private static string? AccountingAmount(decimal? value) => value?.ToString("0.##################", CultureInfo.InvariantCulture);
}
