using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

public sealed partial class ReportsController
{
    public sealed class PartnerCommitmentRow
    {
        public Guid Id { get; set; }
        public string Number { get; set; } = "";
        public string? Payer { get; set; }
        public string? Terms { get; set; }
        public DateOnly InvoiceDate { get; set; }
        public DateOnly? Due { get; set; }
        public DateOnly? LastSettlement { get; set; }
        public decimal Credit { get; set; }
        public decimal Settled { get; set; }
        public decimal Remaining { get; set; }
        public decimal? DaysDifference { get; set; }
        public string DueStatus { get; set; } = "";
    }

    [HttpPost("partner-balances/{partnerId:guid}/commitments/query"), RequirePermission("partners.view")]
    public async Task<IActionResult> PartnerCommitments(Guid partnerId, WarehouseGridRequest request, CancellationToken ct)
    {
        if (yarnPurchase?.Restored != true) return NotFound();
        var today = DateOnly.FromDateTime(DateTime.Today);
        var visible = VisiblePartnerLedger().Where(entry => entry.PartnerId == partnerId &&
            entry.SourceDocumentType == nameof(PurchaseInvoice)).Select(entry => entry.Id);
        var summary = db.Database.SqlQuery<PartnerCommitmentRow>($"""
            SELECT l.Id, i.InternalNumber Number, h.Payer, i.PaymentTerms Terms, i.InvoiceDate, due.Due,
                payments.LastSettlement, l.CreditUSD Credit,
                COALESCE(payments.Settled, 0) Settled, l.CreditUSD - COALESCE(payments.Settled, 0) Remaining,
                CONVERT(decimal(10,0),DATEDIFF(day,due.Due,payments.LastSettlement)) DaysDifference,
                CASE WHEN due.Due IS NULL THEN N'سررسید نامشخص'
                     WHEN due.Due < {today} THEN N'سررسید گذشته'
                     WHEN DATEDIFF(day,{today},due.Due) <= 7 THEN N'نزدیک سررسید'
                     ELSE N'در مهلت' END DueStatus
            FROM dbo.PartnerLedgerEntries l
            JOIN dbo.PurchaseInvoices i ON i.Id=l.SourceDocumentId
            LEFT JOIN dbo.YarnPurchaseInvoiceHeaders h ON h.PurchaseInvoiceId=i.Id
            CROSS APPLY (SELECT TRY_CONVERT(int,NULLIF(TRIM(i.PaymentTerms),'')) Days) terms
            CROSS APPLY (SELECT DATEADD(day, CASE WHEN terms.Days BETWEEN 0 AND 3650
                        AND terms.Days <= DATEDIFF(day,i.InvoiceDate,CONVERT(date,'99991231',112)) THEN terms.Days END,
                        i.InvoiceDate) Due) due
            OUTER APPLY (
                SELECT MAX(s.SettlementDate) LastSettlement, SUM(a.ConvertedUSD) Settled
                FROM dbo.PartnerSettlementAllocations a
                JOIN dbo.PartnerSettlements s ON s.Id=a.PartnerSettlementId
                WHERE a.PartnerLedgerEntryId=l.Id AND s.PartnerId=l.PartnerId AND s.Status={(int)DocumentStatus.Posted}
            ) payments
            WHERE l.PartnerId={partnerId} AND l.SourceDocumentType=N'PurchaseInvoice' AND l.CreditUSD>0
            """).Where(row => visible.Contains(row.Id));
        var result = await ServerReportQuery.Run(summary, request, ct,
            ["Number", "Payer", "Terms", "InvoiceDate", "Due", "LastSettlement", "Credit", "Settled", "Remaining", "DaysDifference", "DueStatus"],
            defaultSortColumn: "Due");
        return result.Result ?? Ok(result.Value);
    }
}
