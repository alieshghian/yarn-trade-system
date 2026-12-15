using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using YarnTrade.Api.Security;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Services;

namespace YarnTrade.Api.Controllers;

[ApiController, Route("api/attachments"), Authorize]
public sealed class AttachmentsController(AppDbContext db, AttachmentSecurityService storage, YarnPurchaseRuntime? yarnPurchase = null, PermissionService? permissions = null, IDataScope? dataScope = null) : ControllerBase
{
    private const string BillParent = "YarnPurchaseBillOfLading";
    private const string ClearanceExpenseParent = "YarnClearanceExpense";
    private const string ReceiptCheckFiles = "~/api/finance/customer-receipts/checks/{checkId:guid}/attachments";
    private const string ReceiptBankParent = "CustomerReceiptBankLine";
    private const string ReceiptBankFiles = "~/api/finance/customer-receipts/bank-lines/{lineId:guid}/attachments";
    internal const string DispatchIssueParent = "DispatchIssueEvidence";
    private const string DispatchIssueFiles = "~/api/dispatch-orders/{orderId:guid}/evidence";
    private const string SignedSaleParent = "SignedSaleInvoice";
    private const string SignedSaleFiles = "~/api/sales/{saleId:guid}/signed-invoice";

    [CenterScoped, HttpPost(SignedSaleFiles), RequirePermission("sales.view"), RequirePermission("sales.edit")]
    [EnableRateLimiting(InternetSecurity.Uploads), RequestSizeLimit(AttachmentSecurityService.MaxFileBytes)]
    public Task<ActionResult<AttachmentMetadata>> UploadSignedSale(Guid saleId, IFormFile file, CancellationToken ct) =>
        Upload(file, SignedSaleParent, saleId, SignedSaleParent, null, ct);

    [CenterScoped, HttpGet(SignedSaleFiles), RequirePermission("sales.view")]
    public Task<ActionResult<List<AttachmentMetadata>>> SignedSaleFilesList(Guid saleId, CancellationToken ct) =>
        List(SignedSaleParent, saleId, ct);

    [CenterScoped, HttpGet(SignedSaleFiles + "/{id:guid}"), RequirePermission("sales.view")]
    public async Task<IActionResult> DownloadSignedSale(Guid saleId, Guid id, CancellationToken ct)
    {
        if (!await db.Attachments.AnyAsync(item => item.Id == id && item.EntityType == SignedSaleParent && item.EntityId == saleId, ct))
            return NotFound();
        return await Download(id, ct);
    }

    [HttpPost(DispatchIssueFiles), RequirePermission("inventory.edit"), RequirePermission("inventory.view")]
    [EnableRateLimiting(InternetSecurity.Uploads), RequestSizeLimit(AttachmentSecurityService.MaxFileBytes)]
    public Task<ActionResult<AttachmentMetadata>> UploadDispatchEvidence(Guid orderId, IFormFile file, CancellationToken ct) =>
        Upload(file, DispatchIssueParent, orderId, "WarehouseIssue", null, ct);

    [HttpGet(DispatchIssueFiles), AuthenticatedOnly("Issued dispatch evidence is scoped to the dispatch owner or authorized warehouse staff.")]
    public Task<ActionResult<List<AttachmentMetadata>>> DispatchEvidence(Guid orderId, CancellationToken ct) =>
        List(DispatchIssueParent, orderId, ct);

    [HttpGet(DispatchIssueFiles + "/{id:guid}"), AuthenticatedOnly("Dispatch evidence must belong to the requested order and pass its ownership check.")]
    public async Task<IActionResult> DownloadDispatchEvidence(Guid orderId, Guid id, CancellationToken ct)
    {
        if (!await db.Attachments.AnyAsync(item => item.Id == id && item.EntityType == DispatchIssueParent && item.EntityId == orderId, ct))
            return NotFound();
        return await Download(id, ct);
    }

    [HttpPost(ReceiptCheckFiles), RequirePermission("finance.create"), RequirePermission("checks.create")]
    [EnableRateLimiting(InternetSecurity.Uploads), RequestSizeLimit(AttachmentSecurityService.MaxFileBytes)]
    public Task<ActionResult<AttachmentMetadata>> UploadCheck(Guid checkId, IFormFile file, [FromForm] string documentType,
        [FromForm] string? description, CancellationToken ct) =>
        Upload(file, nameof(Check), checkId, documentType, description, ct);

    [HttpGet(ReceiptCheckFiles), RequirePermission("finance.view")]
    public Task<ActionResult<List<AttachmentMetadata>>> CheckFiles(Guid checkId, CancellationToken ct) =>
        List(nameof(Check), checkId, ct);

    [HttpGet(ReceiptCheckFiles + "/{id:guid}"), RequirePermission("finance.view")]
    public async Task<IActionResult> DownloadCheck(Guid checkId, Guid id, CancellationToken ct)
    {
        if (!await db.Attachments.AnyAsync(x => x.Id == id && x.EntityType == nameof(Check) && x.EntityId == checkId, ct))
            return NotFound();
        return await Download(id, ct);
    }

    [HttpPost(ReceiptBankFiles), RequirePermission("finance.create"), RequirePermission("finance.post")]
    [EnableRateLimiting(InternetSecurity.Uploads), RequestSizeLimit(AttachmentSecurityService.MaxFileBytes)]
    public Task<ActionResult<AttachmentMetadata>> UploadBankReceipt(Guid lineId, IFormFile file,
        [FromForm] string? description, CancellationToken ct) =>
        Upload(file, ReceiptBankParent, lineId, "BankReceiptPhoto", description, ct);

    [HttpGet(ReceiptBankFiles), RequirePermission("finance.view")]
    public Task<ActionResult<List<AttachmentMetadata>>> BankReceiptFiles(Guid lineId, CancellationToken ct) =>
        List(ReceiptBankParent, lineId, ct);

    [HttpGet(ReceiptBankFiles + "/{id:guid}"), RequirePermission("finance.view")]
    public async Task<IActionResult> DownloadBankReceipt(Guid lineId, Guid id, CancellationToken ct)
    {
        if (!await db.Attachments.AnyAsync(x => x.Id == id && x.EntityType == ReceiptBankParent && x.EntityId == lineId, ct))
            return NotFound();
        return await Download(id, ct);
    }

    [RequirePermission("commerce.upload")]
    [HttpPost]
    [EnableRateLimiting(InternetSecurity.Uploads)]
    [RequestSizeLimit(AttachmentSecurityService.MaxFileBytes)]
    public async Task<ActionResult<AttachmentMetadata>> Upload(IFormFile file, [FromForm] string entityType, [FromForm] Guid entityId,
        [FromForm] string documentType, [FromForm] string? description, CancellationToken ct)
    {
        if (Actor() is not { } uploadedBy) return Unauthorized();
        await ValidateParent(entityType, entityId, ct, write: true);
        using var validated = await storage.StageAsync(file, ct);
        var item = validated.CreateMetadata(entityType, entityId, entityType == SignedSaleParent ? SignedSaleParent : documentType, uploadedBy, description);
        if (entityType == SignedSaleParent && item.ContentType is not ("application/pdf" or "image/png" or "image/jpeg"))
            return BadRequest(new { error = "نسخهٔ امضاشدهٔ فاکتور را به‌صورت PDF، PNG یا JPEG بارگذاری کنید." });
        validated.Promote();
        db.Attachments.Add(item); db.AuditLogs.Add(validated.UploadAudit(item, uploadedBy));
        await db.SaveChangesAsync(ct); validated.Complete(); return Ok(AttachmentMetadata.From(item));
    }

    [RequirePermission("commerce.view")]
    [HttpGet]
    public async Task<ActionResult<List<AttachmentMetadata>>> List([FromQuery] string entityType, [FromQuery] Guid entityId, CancellationToken ct)
    {
        await ValidateParent(entityType, entityId, ct);
        var items = await db.Attachments.AsNoTracking().Where(x => x.EntityType == entityType && x.EntityId == entityId)
            .OrderByDescending(x => x.UploadedAtUtc).ToListAsync(ct);
        return Ok(items.Select(AttachmentMetadata.From));
    }

    [RequirePermission("commerce.view")]
    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Download(Guid id, CancellationToken ct)
    {
        var item = await db.Attachments.AsNoTracking().SingleOrDefaultAsync(x => x.Id == id, ct);
        if (item is null) return NotFound();
        if (Actor() is not { } actor) return Unauthorized();
        await ValidateParent(item.EntityType, item.EntityId, ct);
        var stream = await storage.OpenVerifiedAsync(item, ct);
        try
        {
            db.AuditLogs.Add(AttachmentSecurityService.Audit("AttachmentDownloaded", item, actor));
            await db.SaveChangesAsync(ct);
            Response.Headers.CacheControl = "private, no-store, max-age=0";
            Response.Headers.Pragma = "no-cache";
            Response.Headers["X-Content-Type-Options"] = "nosniff";
            var downloadName = Path.GetFileNameWithoutExtension(AttachmentSecurityService.SafeOriginalName(item.OriginalFileName))
                + Path.GetExtension(item.StoredFileName);
            return File(stream, item.ContentType, downloadName);
        }
        catch { await stream.DisposeAsync(); throw; }
    }

    [RequirePermission("commerce.upload")]
    [HttpDelete("{id:guid}")]
    public async Task<IActionResult> Delete(Guid id, CancellationToken ct)
    {
        var item = await db.Attachments.SingleOrDefaultAsync(x => x.Id == id, ct);
        if (item is null) return NotFound();
        if (Actor() is not { } actor) return Unauthorized();
        await ValidateParent(item.EntityType, item.EntityId, ct, write: true);
        if (item.EntityType == "CenterHandover") return Conflict();
        if (item.EntityType == nameof(Check)) return Conflict(new { code = "POSTED_RECEIPT_EVIDENCE" });
        if (item.EntityType == DispatchIssueParent) return Conflict(new { code = "POSTED_DISPATCH_EVIDENCE" });
        if (item.EntityType == SignedSaleParent) return Conflict(new { code = "SIGNED_SALE_EVIDENCE" });
        // Validate before any filesystem access, including corrupt legacy database values.
        storage.FinalPath(item.StoredFileName);
        if (item.EntityType.Equals(nameof(PurchaseInvoice), StringComparison.OrdinalIgnoreCase))
        {
            var editable = await db.PurchaseInvoices.AnyAsync(x => x.Id == item.EntityId && x.Status == DocumentStatus.Draft, ct);
            if (!editable) return Conflict(new { error = "مدرک سند قطعی‌شده قابل حذف نیست." });
        }
        if (item.EntityType.Equals(nameof(PurchaseOrder), StringComparison.OrdinalIgnoreCase))
        {
            var editable = await db.PurchaseOrders.AnyAsync(x => x.Id == item.EntityId &&
                (x.Status == PurchaseOrderStatus.SubmittedToCommerce || x.Status == PurchaseOrderStatus.InCommerce), ct);
            if (!editable) return Conflict(new { error = "مدرک سفارش تکمیل‌شده قابل حذف نیست." });
        }
        if (yarnPurchase?.Enabled == true
            && await db.Database.SqlQuery<Guid>($"""
                SELECT Id AS Value FROM dbo.YarnPurchaseShipmentDocuments WHERE AttachmentId = {id}
                """).AnyAsync(ct))
            return Conflict(new { code = "ATTACHMENT_REFERENCED_BY_SHIPMENT" });
        db.Attachments.Remove(item);
        db.AuditLogs.Add(AttachmentSecurityService.Audit("AttachmentDeleted", item, actor));
        await db.SaveChangesAsync(ct);
        storage.DeleteFinal(item.StoredFileName);
        return NoContent();
    }

    private Guid? Actor() => Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var id) && id != Guid.Empty ? id : null;

    internal static IQueryable<Sale> SignedSaleScope(AppDbContext context, Guid actor, bool administrator) =>
        context.Sales.Where(sale => administrator || context.Users.Any(user => user.Id == actor && user.PersonId == sale.SellerId));

    // Both current commerce parents share the explicit action permissions above. No guessed row ownership.
    private async Task ValidateParent(string type, Guid id, CancellationToken ct, bool write = false)
    {
        if (type == "CenterHandover")
        {
            if (dataScope?.BusinessEnabled != true || permissions == null ||
                (await dataScope.BusinessAsync(User,ct,true)).Access != BusinessAccess.AllCenters ||
                !(await permissions.GetEffectiveAsync(User,ct,fresh:true)).Contains("finance.view") ||
                !await db.Set<SalesCenter>().AnyAsync(c=>c.Id==id,ct))
                throw new AttachmentSecurityException("ATTACHMENT_FORBIDDEN",403);
            return;
        }
        if (type == SignedSaleParent)
        {
            var rights = permissions is null ? null : await permissions.GetEffectiveAsync(User, ct);
            if (Actor() is not Guid actor || rights is null || !rights.Contains("sales.view") || write && !rights.Contains("sales.edit"))
                throw new AttachmentSecurityException("ATTACHMENT_FORBIDDEN", 403);
            var access = await CurrentUserDataScope.Resolve(dataScope, User, ct);
            var permitted = access.Sales(db);
            var existing = await SignedSaleScope(db, actor, User.IsInRole("Administrator")).AnyAsync(sale => sale.Id == id &&
                permitted.Any(row => row.Id == sale.Id) &&
                (!write || sale.Status != DocumentStatus.Reversed), ct);
            if (!existing) throw new AttachmentSecurityException("ATTACHMENT_ENTITY_NOT_FOUND", 404);
            return;
        }
        if (type == DispatchIssueParent)
        {
            var rights = permissions is null ? null : await permissions.GetEffectiveAsync(User, ct);
            var actor = Actor();
            if (!db.Database.IsSqlServer() || rights is null || actor is null)
                throw new AttachmentSecurityException("ATTACHMENT_ENTITY_NOT_FOUND", 404);
            var warehouse = DispatchOrdersController.IsWarehouseOperator(User) && rights.Contains("inventory.view");
            if (write ? !warehouse || !rights.Contains("inventory.edit") : !warehouse && !rights.Contains("sales.view"))
                throw new AttachmentSecurityException("ATTACHMENT_FORBIDDEN", 403);
            var allowed = await DispatchOrdersController.Orders(db).AnyAsync(order => order.Id == id
                && (order.Stage == "Issued" || !write && order.Stage == "Reversed")
                && (warehouse || order.CreatedBy == actor), ct);
            if (!allowed) throw new AttachmentSecurityException("ATTACHMENT_ENTITY_NOT_FOUND", 404);
            return;
        }
        if (db.MaskIndependentCustomers && (type == ReceiptBankParent || type == nameof(Check)) &&
            !await db.MoneyDocumentLines.AnyAsync(l => (type == ReceiptBankParent ? l.Id==id : l.CheckId==id)
                && db.MoneyDocuments.Any(d=>d.Id==l.MoneyDocumentId && d.DocumentType==MoneyDocumentType.Receipt &&
                    db.Persons.Any(p=>p.Id==d.PersonId)),ct))
            throw new AttachmentSecurityException("ATTACHMENT_ENTITY_NOT_FOUND",404);
        if (type == ReceiptBankParent)
        {
            var rights = permissions is null ? null : await permissions.GetEffectiveAsync(User, ct);
            if (rights is null || !rights.Contains("finance.view") ||
                write && (!rights.Contains("finance.create") || !rights.Contains("finance.post")))
                throw new AttachmentSecurityException("ATTACHMENT_FORBIDDEN", 403);
        }
        if (type == nameof(Check))
        {
            var rights = permissions is null ? null : await permissions.GetEffectiveAsync(User, ct);
            if (rights is null || (write ? !rights.Contains("finance.create") || !rights.Contains("checks.create") : !rights.Contains("finance.view")))
                throw new AttachmentSecurityException("ATTACHMENT_FORBIDDEN", 403);
        }
        if (type == ClearanceExpenseParent && (yarnPurchase?.Restored != true || !User.IsInRole("Administrator") ||
            permissions is null || !(await permissions.GetEffectiveAsync(User, ct)).Contains(write ? "purchases.edit" : "purchases.view")))
            throw new AttachmentSecurityException("ATTACHMENT_ENTITY_NOT_FOUND", 404);
        if (type == BillParent)
        {
            if (yarnPurchase?.Enabled != true || !User.IsInRole("Administrator") || permissions is null ||
                !(await permissions.GetEffectiveAsync(User, ct)).Contains(write ? "purchases.edit" : "purchases.view"))
                throw new AttachmentSecurityException("ATTACHMENT_ENTITY_NOT_FOUND", 404);
            if (write && await db.Database.SqlQuery<Guid>($"""
                SELECT p.Id AS Value FROM dbo.YarnPurchaseShipmentContainers c
                JOIN dbo.YarnPurchaseCargoAllocations a ON a.ShipmentContainerId = c.Id AND a.Status = 'Allocated'
                JOIN dbo.PurchaseInvoiceItems i ON i.Id = a.PurchaseInvoiceItemId
                JOIN dbo.PurchaseInvoices p ON p.Id = i.PurchaseInvoiceId
                WHERE c.BillOfLadingId = {id} AND p.Status <> {(int)DocumentStatus.Draft}
                """).AnyAsync(ct))
                throw new AttachmentSecurityException("ATTACHMENT_BILL_FINALIZED", 409);
        }
        var exists = type switch
        {
            ReceiptBankParent => await (from line in db.MoneyDocumentLines
                join doc in db.MoneyDocuments on line.MoneyDocumentId equals doc.Id
                where line.Id == id && line.PaymentMethod == PaymentMethod.BankTransfer &&
                    doc.ReceiptRequestId != null && (doc.Status == DocumentStatus.Posted || !write && doc.Status == DocumentStatus.Reversed)
                select line.Id).AnyAsync(ct),
            nameof(Check) => await (from line in db.MoneyDocumentLines
                join doc in db.MoneyDocuments on line.MoneyDocumentId equals doc.Id
                where line.CheckId == id && doc.ReceiptRequestId != null && (doc.Status == DocumentStatus.Posted || !write && doc.Status == DocumentStatus.Reversed)
                select line.Id).AnyAsync(ct),
            nameof(PurchaseOrder) => await db.PurchaseOrders.AnyAsync(x => x.Id == id, ct),
            nameof(PurchaseInvoice) => await db.PurchaseInvoices.AnyAsync(x => x.Id == id, ct),
            ClearanceExpenseParent => await db.Database.SqlQuery<Guid>($"SELECT Id AS Value FROM dbo.YarnClearanceExpenses WHERE Id={id}").AnyAsync(ct),
            BillParent => await db.Database.SqlQuery<Guid>($"""
                SELECT Id AS Value FROM dbo.YarnPurchaseBillsOfLading WHERE Id = {id}
                """).AnyAsync(ct),
            _ => throw new AttachmentSecurityException("ATTACHMENT_ENTITY_NOT_SUPPORTED", 400)
        };
        if (!exists) throw new AttachmentSecurityException("ATTACHMENT_ENTITY_NOT_FOUND", 404);
    }
}
