using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;
using YarnTrade.Api.Services;

namespace YarnTrade.Api.Controllers;

[ApiController, Authorize(Roles = "Partner"), Route("api/yarn-purchase-phase1/partner")]
public sealed class YarnPurchasePartnerController(AppDbContext db, YarnPurchaseRuntime runtime, AttachmentSecurityService storage) : ControllerBase
{
    [HttpGet("readiness"), RequirePermission("partners.view")]
    public IActionResult Readiness() => Enabled && (runtime.Restored || runtime.Evidence.HasValue) ? Ok(new { enabled = true }) : NotFound();

    [HttpGet("containers"), RequirePermission("partners.view")]
    public async Task<IActionResult> Containers(int page = 1, int pageSize = 50, CancellationToken ct = default)
    {
        if (!Enabled) return NotFound();
        if (!Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var actor)) return Unauthorized();
        var rows = db.Database.SqlQuery<PartnerContainer>($"""
            SELECT c.Id, c.ContainerNumber, b.BillNumber
            FROM dbo.YarnPurchaseShipmentContainers c
            JOIN dbo.YarnPurchaseBillsOfLading b ON b.Id = c.BillOfLadingId
            WHERE EXISTS (
                SELECT 1 FROM dbo.YarnPurchaseCargoAllocations a
                JOIN dbo.PurchaseInvoiceItems i ON i.Id = a.PurchaseInvoiceItemId
                JOIN dbo.PurchaseInvoices p ON p.Id = i.PurchaseInvoiceId
                JOIN dbo.BusinessContractVersions v ON v.Id = p.BusinessContractVersionId
                JOIN dbo.AspNetUsers u ON u.PersonId = v.PartnerPersonId AND u.IsActive = 1
                WHERE a.ShipmentContainerId = c.Id AND a.Status = 'Allocated' AND u.Id = {actor}
            )
            """);
        return Ok(await ListPage.ReadAsync(rows.OrderBy(x => x.ContainerNumber).ThenBy(x => x.Id), page, pageSize, ct));
    }

    [HttpGet("containers/{containerId:guid}"), RequirePermission("partners.view")]
    public async Task<IActionResult> Container(Guid containerId, int page = 1, int pageSize = 25, CancellationToken ct = default)
    {
        if (!Enabled) return NotFound();
        if (!Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var userId)) return Unauthorized();
        var personId = await db.Users.AsNoTracking().Where(x => x.Id == userId && x.IsActive)
            .Select(x => x.PersonId).SingleOrDefaultAsync(ct);
        if (personId is null) return Forbid();

        // Scope before any count or sum. Warehouse and container metadata are shared logistics.
        var cargo = db.Database.SqlQuery<PartnerCargo>($"""
            SELECT a.Id, c.ContainerNumber, b.BillNumber, p.Id AS InvoiceId, p.InternalNumber AS InvoiceNumber,
                   p.InvoiceDate AS SupplierInvoiceDate, p.SupplierId, i.OriginalDescription, a.Packaging,
                   a.NetWeightKg, a.GrossWeightKg, a.PackageCount, a.CommercialCbm, i.UnitPriceUSD,
                   p.GoodsTotal, r.ReceivedAtUtc, f.OriginalCnyAmount, f.RecordedUsdAmount, f.AgreedCnyPerUsd
            FROM dbo.YarnPurchaseCargoAllocations a
            JOIN dbo.YarnPurchaseShipmentContainers c ON c.Id = a.ShipmentContainerId
            JOIN dbo.YarnPurchaseBillsOfLading b ON b.Id = c.BillOfLadingId
            JOIN dbo.PurchaseInvoiceItems i ON i.Id = a.PurchaseInvoiceItemId
            JOIN dbo.PurchaseInvoices p ON p.Id = i.PurchaseInvoiceId
            JOIN dbo.BusinessContractVersions v ON v.Id = p.BusinessContractVersionId
            LEFT JOIN dbo.YarnPurchaseContainerReceipts r ON r.ContainerId = c.Id
            LEFT JOIN dbo.YarnPurchaseCurrencySnapshots f ON f.PurchaseInvoiceId = p.Id
            WHERE c.Id = {containerId} AND v.PartnerPersonId = {personId.Value} AND a.Status = 'Allocated'
            """);
        if (!await cargo.AnyAsync(ct)) return NotFound();
        return Ok(await ListPage.ReadAsync(cargo.OrderBy(x => x.Id), page, pageSize, ct));
    }

    [HttpGet("containers/{containerId:guid}/documents"), RequirePermission("partners.view")]
    public async Task<IActionResult> Documents(Guid containerId, int page = 1, int pageSize = 25, CancellationToken ct = default)
    {
        if (!Enabled) return NotFound();
        if (!Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var actor)) return Unauthorized();
        var documents = VisibleDocuments(containerId, actor);
        return Ok(await ListPage.ReadAsync(documents
            .Select(x => new { x.Id, x.OriginalFileName, x.DocumentType, x.UploadedAtUtc })
            .OrderByDescending(x => x.UploadedAtUtc).ThenBy(x => x.Id), page, pageSize, ct));
    }

    [HttpGet("containers/{containerId:guid}/documents/{attachmentId:guid}"), RequirePermission("partners.view")]
    public async Task<IActionResult> Download(Guid containerId, Guid attachmentId, CancellationToken ct)
    {
        if (!Enabled) return NotFound();
        if (!Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var actor)) return Unauthorized();
        var attachment = await VisibleDocuments(containerId, actor).SingleOrDefaultAsync(x => x.Id == attachmentId, ct);
        if (attachment is null) return NotFound();
        var stream = await storage.OpenVerifiedAsync(attachment, ct);
        try
        {
            db.AuditLogs.Add(AttachmentSecurityService.Audit("AttachmentDownloaded", attachment, actor));
            await db.SaveChangesAsync(ct);
            Response.Headers.CacheControl = "private, no-store, max-age=0";
            Response.Headers["X-Content-Type-Options"] = "nosniff";
            var safeName = Path.GetFileNameWithoutExtension(AttachmentSecurityService.SafeOriginalName(attachment.OriginalFileName))
                + Path.GetExtension(attachment.StoredFileName);
            return File(stream, attachment.ContentType, safeName);
        }
        catch { await stream.DisposeAsync(); throw; }
    }

    private bool Enabled => runtime.Enabled;

    private IQueryable<Attachment> VisibleDocuments(Guid containerId, Guid actor) => db.Attachments.FromSqlInterpolated($"""
        SELECT a.* FROM dbo.Attachments a
        WHERE a.EntityType = N'PurchaseInvoice' AND EXISTS (
            SELECT 1 FROM dbo.YarnPurchaseShipmentDocuments d
            JOIN dbo.PurchaseInvoices p ON p.Id = d.ContributingInvoiceId AND p.Id = a.EntityId
            JOIN dbo.BusinessContractVersions v ON v.Id = p.BusinessContractVersionId
            JOIN dbo.AspNetUsers u ON u.PersonId = v.PartnerPersonId AND u.IsActive = 1
            WHERE d.AttachmentId = a.Id AND d.ShipmentContainerId = {containerId} AND u.Id = {actor}
                AND EXISTS (
                    SELECT 1 FROM dbo.YarnPurchaseCargoAllocations allocation
                    JOIN dbo.PurchaseInvoiceItems i ON i.Id = allocation.PurchaseInvoiceItemId
                    WHERE allocation.ShipmentContainerId = d.ShipmentContainerId
                        AND i.PurchaseInvoiceId = p.Id AND allocation.Status = 'Allocated'
                )
        )
        """).AsNoTracking();

    private sealed class PartnerContainer
    {
        public Guid Id { get; set; }
        public string ContainerNumber { get; set; } = "";
        public string BillNumber { get; set; } = "";
    }
    private sealed class PartnerCargo
    {
        public Guid Id { get; set; }
        public string ContainerNumber { get; set; } = "";
        public string BillNumber { get; set; } = "";
        public Guid InvoiceId { get; set; }
        public string InvoiceNumber { get; set; } = "";
        public DateOnly SupplierInvoiceDate { get; set; }
        public Guid SupplierId { get; set; }
        public string OriginalDescription { get; set; } = "";
        public string? Packaging { get; set; }
        public decimal NetWeightKg { get; set; }
        public decimal GrossWeightKg { get; set; }
        public int PackageCount { get; set; }
        public decimal CommercialCbm { get; set; }
        public decimal UnitPriceUSD { get; set; }
        public decimal GoodsTotal { get; set; }
        public DateTime? ReceivedAtUtc { get; set; }
        public decimal? OriginalCnyAmount { get; set; }
        public decimal? RecordedUsdAmount { get; set; }
        public decimal? AgreedCnyPerUsd { get; set; }
    }
}
