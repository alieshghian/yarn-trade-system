using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

public sealed partial class YarnPurchasePhaseOneController
{
    [HttpGet("invoices/{id:guid}/header"), RequirePermission("commerce.view"), RequirePermission("purchases.view")]
    public async Task<IActionResult> ReadHeader(Guid id, CancellationToken ct)
    {
        if (!Enabled) return NotFound();
        var header = await db.Database.SqlQuery<InvoiceHeader>($"""
            SELECT p.Id, p.RowVersion, p.SupplierId, p.InternalNumber, p.ExternalInvoiceNumber,
                p.InvoiceDate, p.PaymentTerms, p.OrderNumber, h.SupplierDispatchReference, h.Payer,
                CONVERT(bit, CASE WHEN p.Status = 0 AND NOT EXISTS (
                    SELECT 1 FROM dbo.YarnPurchaseCurrencySnapshots s WHERE s.PurchaseInvoiceId = p.Id
                ) THEN 1 ELSE 0 END) AS CanEdit,
                CONVERT(bit, CASE WHEN p.Status = 0 AND h.PurchaseInvoiceId IS NOT NULL AND NOT EXISTS (
                    SELECT 1 FROM dbo.YarnPurchaseCurrencySnapshots s WHERE s.PurchaseInvoiceId = p.Id
                    UNION ALL SELECT 1 FROM dbo.YarnPurchaseCargoAllocations a
                    JOIN dbo.PurchaseInvoiceItems i ON a.PurchaseInvoiceItemId = i.Id WHERE i.PurchaseInvoiceId = p.Id
                    UNION ALL SELECT 1 FROM dbo.Attachments WHERE EntityType = N'PurchaseInvoice' AND EntityId = p.Id
                    UNION ALL SELECT 1 FROM dbo.PurchaseContainers WHERE PurchaseInvoiceId = p.Id
                ) THEN 1 ELSE 0 END) AS CanDelete
            FROM dbo.PurchaseInvoices p LEFT JOIN dbo.YarnPurchaseInvoiceHeaders h ON h.PurchaseInvoiceId = p.Id
            WHERE p.Id = {id}
            """).SingleOrDefaultAsync(ct);
        return header is null ? NotFound() : Ok(header);
    }

    [HttpPut("invoices/{id:guid}/header"), RequirePermission("commerce.edit"), RequirePermission("purchases.edit")]
    public async Task<IActionResult> UpdateHeader(Guid id, HeaderEdit request, CancellationToken ct)
    {
        if (!Enabled) return NotFound();
        if (!ValidHeader(request.SupplierDispatchReference, request.Payer) || request.RowVersion is not { Length: 8 }) return BadRequest();
        return await InTransaction(async () =>
        {
            var invoice = await db.PurchaseInvoices.FromSqlInterpolated($"""
                SELECT * FROM dbo.PurchaseInvoices WITH (UPDLOCK, HOLDLOCK) WHERE Id = {id}
                """).SingleOrDefaultAsync(ct);
            if (invoice is null) return NotFound();
            if (invoice.Status != DocumentStatus.Draft || !invoice.RowVersion.SequenceEqual(request.RowVersion)
                || await db.Database.SqlQuery<Guid>($"""
                    SELECT PurchaseInvoiceId AS Value FROM dbo.YarnPurchaseCurrencySnapshots WHERE PurchaseInvoiceId = {id}
                    """).AnyAsync(ct))
                return Conflict(new { error = "فاکتور تغییر کرده یا قطعی شده است." });
            await WriteHeader(id, request.SupplierDispatchReference, request.Payer, ct);
            invoice.UpdatedAtUtc = DateTime.UtcNow;
            await db.SaveChangesAsync(ct);
            return NoContent();
        }, ct);
    }

    [HttpDelete("drafts/{id:guid}"), RequirePermission("commerce.edit"), RequirePermission("purchases.edit")]
    public async Task<IActionResult> DeleteDraft(Guid id, [FromQuery] string? rowVersion, CancellationToken ct)
    {
        if (!Enabled) return NotFound();
        return await InTransaction(async () =>
        {
            var invoice = await db.PurchaseInvoices.FromSqlInterpolated($"""
                SELECT * FROM dbo.PurchaseInvoices WITH (UPDLOCK, HOLDLOCK) WHERE Id = {id}
                """).SingleOrDefaultAsync(ct);
            if (invoice is null) return NotFound();
            if (!string.Equals(Convert.ToBase64String(invoice.RowVersion), rowVersion, StringComparison.Ordinal))
                return Conflict(new { code = "CONCURRENCY_CONFLICT" });
            if (invoice.Status != DocumentStatus.Draft || !await db.Database.SqlQuery<Guid>($"""
                SELECT PurchaseInvoiceId AS Value FROM dbo.YarnPurchaseInvoiceHeaders WHERE PurchaseInvoiceId = {id}
                """).AnyAsync(ct) || await db.Database.SqlQuery<Guid>($"""
                SELECT PurchaseInvoiceId AS Value FROM dbo.YarnPurchaseCurrencySnapshots WHERE PurchaseInvoiceId = {id}
                UNION ALL SELECT a.Id AS Value FROM dbo.YarnPurchaseCargoAllocations a
                JOIN dbo.PurchaseInvoiceItems i ON a.PurchaseInvoiceItemId = i.Id WHERE i.PurchaseInvoiceId = {id}
                UNION ALL SELECT Id AS Value FROM dbo.Attachments WHERE EntityType = N'PurchaseInvoice' AND EntityId = {id}
                UNION ALL SELECT Id AS Value FROM dbo.PurchaseContainers WHERE PurchaseInvoiceId = {id}
                """).AnyAsync(ct))
                return Conflict(new { error = "فقط پیش‌نویس بدون مدرک، تخصیص یا ثبت مالی قابل حذف است." });
            db.PurchaseInvoices.Remove(invoice);
            await db.SaveChangesAsync(ct);
            return NoContent();
        }, ct);
    }

    private static bool ValidHeader(string? dispatch, string? payer) => dispatch?.Length is not > 120 && payer?.Length is not > 120;

    private Task WriteHeader(Guid id, string? dispatch, string? payer, CancellationToken ct)
        => db.Database.ExecuteSqlInterpolatedAsync($"""
            UPDATE dbo.YarnPurchaseInvoiceHeaders SET SupplierDispatchReference = NULLIF({dispatch?.Trim()}, N''), Payer = NULLIF({payer?.Trim()}, N'')
            WHERE PurchaseInvoiceId = {id};
            IF @@ROWCOUNT = 0
                INSERT dbo.YarnPurchaseInvoiceHeaders(PurchaseInvoiceId, SupplierDispatchReference, Payer)
                VALUES ({id}, NULLIF({dispatch?.Trim()}, N''), NULLIF({payer?.Trim()}, N''));
            """, ct);

    public sealed record HeaderEdit(string? SupplierDispatchReference, string? Payer, byte[]? RowVersion);

    public sealed class InvoiceHeader
    {
        public Guid Id { get; set; }
        public byte[] RowVersion { get; set; } = [];
        public Guid SupplierId { get; set; }
        public string InternalNumber { get; set; } = "";
        public string? ExternalInvoiceNumber { get; set; }
        public DateOnly InvoiceDate { get; set; }
        public string? PaymentTerms { get; set; }
        public string? OrderNumber { get; set; }
        public string? SupplierDispatchReference { get; set; }
        public string? Payer { get; set; }
        public bool CanEdit { get; set; }
        public bool CanDelete { get; set; }
    }
}
