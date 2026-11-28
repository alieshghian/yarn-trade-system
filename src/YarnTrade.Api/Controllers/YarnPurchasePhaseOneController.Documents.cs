using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

public sealed partial class YarnPurchasePhaseOneController
{
    [HttpPost("invoices/{invoiceId:guid}/shipment-documents"), RequirePermission("commerce.upload"), RequirePermission("purchases.edit")]
    public async Task<IActionResult> LinkShipmentDocument(Guid invoiceId, ShipmentDocumentRequest input, CancellationToken ct)
    {
        if (!Enabled) return NotFound();
        if (ActorId is not Guid actor) return Unauthorized();
        if (input.Category is not ("PackingList" or "CommercialInvoice" or "ContainerPhoto") || input.ContainerId == Guid.Empty)
            return BadRequest();
        return await InTransaction(async () =>
        {
            if (!await db.Attachments.AnyAsync(x => x.Id == input.AttachmentId
                && x.EntityType == nameof(PurchaseInvoice) && x.EntityId == invoiceId, ct)) return NotFound();
            if (!await db.Database.SqlQuery<Guid>($"""
                SELECT a.Id AS Value FROM dbo.YarnPurchaseCargoAllocations a
                JOIN dbo.PurchaseInvoiceItems i ON i.Id = a.PurchaseInvoiceItemId
                WHERE a.ShipmentContainerId = {input.ContainerId} AND i.PurchaseInvoiceId = {invoiceId} AND a.Status = 'Allocated'
                """).AnyAsync(ct)) return NotFound();
            var linked = await db.Database.SqlQuery<Guid>($"""
                SELECT Id AS Value FROM dbo.YarnPurchaseShipmentDocuments WITH (UPDLOCK, HOLDLOCK)
                WHERE ShipmentContainerId = {input.ContainerId} AND ContributingInvoiceId = {invoiceId}
                    AND AttachmentId = {input.AttachmentId} AND Category = {input.Category}
                """).SingleOrDefaultAsync(ct);
            if (linked != Guid.Empty) return Ok(new { id = linked });
            var id = Guid.NewGuid();
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT dbo.YarnPurchaseShipmentDocuments(Id, ShipmentContainerId, ContributingInvoiceId, AttachmentId, Category)
                VALUES ({id}, {input.ContainerId}, {invoiceId}, {input.AttachmentId}, {input.Category})
                """, ct);
            db.AuditLogs.Add(new AuditLog
            {
                UserId = actor, Action = "LinkShipmentDocument", EntityName = "YarnPurchaseShipmentDocument", EntityId = id.ToString()
            });
            try { await db.SaveChangesAsync(ct); }
            finally { db.ChangeTracker.Clear(); }
            return Ok(new { id });
        }, ct);
    }

    [HttpGet("invoices/{invoiceId:guid}/shipment-documents"), RequirePermission("commerce.view"), RequirePermission("purchases.view")]
    public async Task<IActionResult> ShipmentDocuments(Guid invoiceId, int page = 1, int pageSize = 25, CancellationToken ct = default)
    {
        if (!Enabled) return NotFound();
        var rows = db.Database.SqlQuery<ShipmentDocumentView>($"""
            SELECT d.Id, d.AttachmentId, d.ShipmentContainerId AS ContainerId, d.Category, a.OriginalFileName, a.UploadedAtUtc
            FROM dbo.YarnPurchaseShipmentDocuments d JOIN dbo.Attachments a ON a.Id = d.AttachmentId
            WHERE d.ContributingInvoiceId = {invoiceId}
            """);
        return Ok(await ListPage.ReadAsync(rows.OrderByDescending(x => x.UploadedAtUtc).ThenBy(x => x.Id), page, pageSize, ct));
    }

    public sealed record ShipmentDocumentRequest(Guid ContainerId, Guid AttachmentId, string Category);

    private sealed class ShipmentDocumentView
    {
        public Guid Id { get; set; }
        public Guid AttachmentId { get; set; }
        public Guid? ContainerId { get; set; }
        public string Category { get; set; } = "";
        public string OriginalFileName { get; set; } = "";
        public DateTime UploadedAtUtc { get; set; }
    }
}
