using YarnTrade.Api.Security;
using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;

namespace YarnTrade.Api.Controllers;

[ApiController, Route("api/work-items"), Authorize]
public sealed class WorkItemsController(AppDbContext db, IDataScope dataScope, PermissionService permissions, IAuthorizationService authorization) : ControllerBase
{
    private const string DispatchPricingPrefix = "dispatch-price:";
    private const string DispatchIssuePrefix = "dispatch-warehouse-issue:";
    private const string DispatchDraftPrefix = "dispatch-sales-draft:";
    private const string DispatchEvidencePrefix = "dispatch-sales-evidence:";

    [RequirePermission("dashboard.view")]
    [HttpGet]
    public async Task<ActionResult<IReadOnlyList<WorkItemView>>> List(CancellationToken ct, bool dispatchPricing = false, bool dispatchIssue = false)
    {
        var userId = CurrentUserId();
        if (userId is null) return Unauthorized();
        var candidates = await BuildCandidates(ct, dispatchPricing, dispatchIssue);
        var keys = candidates.Select(x => x.Id).ToArray();
        var states = await db.UserTaskStates.AsNoTracking()
            .Where(x => x.UserId == userId && keys.Contains(x.WorkItemKey))
            .ToDictionaryAsync(x => x.WorkItemKey, ct);
        var roleNames = User.FindAll(ClaimTypes.Role).Select(x => x.Value).ToArray();
        var settings = await db.RoleTaskSettings.AsNoTracking()
            .Where(x => roleNames.Contains(x.RoleName))
            .ToListAsync(ct);

        var result = candidates.Select(item =>
        {
            states.TryGetValue(item.Id, out var state);
            var roleSla = settings.Where(x => roleNames.Contains(x.RoleName) && x.TaskCategory == item.Category).Select(x => (int?)x.SlaHours).Min();
            return item with { ViewedAtUtc = state?.ViewedAtUtc, ActionStartedAtUtc = state?.ActionStartedAtUtc, SlaHours = roleSla ?? 24 };
        }).OrderBy(x => x.ActionStartedAtUtc.HasValue).ThenBy(x => x.ViewedAtUtc.HasValue)
          .ThenByDescending(x => x.Severity == "Urgent").ThenBy(x => x.AssignedAtUtc).ToList();
        return Ok(result);
    }

    [RequirePermission("dashboard.view")]
    [HttpPost("{id}/view")]
    public async Task<IActionResult> MarkViewed(string id, CancellationToken ct)
    {
        var userId = CurrentUserId();
        if (userId is null) return Unauthorized();
        if (!await CanAccessWorkItem(id, startAction: false)) return Forbid();
        if (!await IsAvailable(id, ct)) return NotFound();
        var state = await GetOrCreateState(userId.Value, id, ct);
        state.ViewedAtUtc ??= DateTime.UtcNow;
        await db.SaveChangesAsync(ct);
        return Ok(new { state.ViewedAtUtc, state.ActionStartedAtUtc });
    }

    [RequirePermission("dashboard.view")]
    [HttpPost("{id}/action")]
    public async Task<IActionResult> StartAction(string id, [FromQuery] string? rowVersion, CancellationToken ct)
    {
        var userId = CurrentUserId();
        if (userId is null) return Unauthorized();
        if (!await CanAccessWorkItem(id, startAction: true)) return Forbid();
        if (!await IsAvailable(id, ct)) return NotFound();
        PurchaseOrder? order = null;
        if (id.StartsWith("commerce-order:", StringComparison.OrdinalIgnoreCase) && Guid.TryParse(id[15..], out var orderId))
        {
            order = await db.PurchaseOrders.SingleAsync(x => x.Id == orderId, ct);
            if (AggregateConcurrency.Apply(db, order, rowVersion) is { } concurrencyError) return concurrencyError;
        }
        var state = await GetOrCreateState(userId.Value, id, ct);
        var now = DateTime.UtcNow;
        state.ViewedAtUtc ??= now;
        state.ActionStartedAtUtc ??= now;
        if (order is not null)
        {
            if (order.Status == PurchaseOrderStatus.SubmittedToCommerce)
            {
                order.Status = PurchaseOrderStatus.InCommerce;
                order.CommerceStartedAtUtc = now;
            }
        }
        await db.SaveChangesAsync(ct);
        return Ok(new { state.ViewedAtUtc, state.ActionStartedAtUtc, rowVersion = order?.RowVersion });
    }

    private async Task<List<WorkItemView>> BuildCandidates(CancellationToken ct, bool dispatchPricing, bool dispatchIssue)
    {
        var items = new List<WorkItemView>();
        var effective = await permissions.GetEffectiveAsync(User, ct);
        // دسترسی مدیریتی به فرم‌ها به معنی عضویت در کارتابل عملیاتی نیست.
        // تسک خرید فقط به کاربری تحویل می‌شود که صراحتاً نقش بازرگانی دارد.
        if (CanReceive("CommerceOrder") && effective.Contains("commerce.view"))
        {
            var orders = await db.PurchaseOrders.AsNoTracking()
                .Where(x => x.Status == PurchaseOrderStatus.SubmittedToCommerce || x.Status == PurchaseOrderStatus.InCommerce)
                .OrderByDescending(x => x.Priority).ThenBy(x => x.SubmittedAtUtc).Take(100)
                .Select(x => new { x.Id, x.OrderNumber, x.Status, x.Priority, x.SubmittedAtUtc, x.CreatedAtUtc, x.RowVersion, ItemCount = x.Items.Count })
                .ToListAsync(ct);
            items.AddRange(orders.Select(x => new WorkItemView(
                $"commerce-order:{x.Id}", "CommerceOrder", "پیگیری خرید",
                x.Status == PurchaseOrderStatus.SubmittedToCommerce ? "سفارش خرید جدید" : "سفارش در حال پیگیری",
                $"سفارش {x.OrderNumber} با {x.ItemCount} ردیف نخ برای بررسی واحد بازرگانی ارجاع شده است.",
                x.Priority == PurchaseOrderPriority.Urgent ? "Urgent" : x.Status == PurchaseOrderStatus.SubmittedToCommerce ? "Warning" : "Info",
                "commerce", x.Id, x.SubmittedAtUtc ?? x.CreatedAtUtc, null, null, 24, x.RowVersion)));
        }

        if (CanReceive("WarehouseReceipt") && effective.Contains("inventory.view"))
        {
            var receipts = await db.PurchaseInvoices.AsNoTracking()
                .Where(x => x.Status == DocumentStatus.Posted && x.PostedAtUtc != null)
                .OrderByDescending(x => x.PostedAtUtc).Take(20)
                .Select(x => new { x.Id, x.InternalNumber, x.PostedAtUtc, x.TotalPackages, x.TotalNetWeight })
                .ToListAsync(ct);
            items.AddRange(receipts.Select(x => new WorkItemView(
                $"warehouse-receipt:{x.Id}", "WarehouseReceipt", "تحویل کالا", "ورود خرید",
                $"فاکتور {x.InternalNumber} شامل {x.TotalPackages} بسته و {x.TotalNetWeight:N2} کیلوگرم برای اقدام انبار ارسال شده است.",
                "Info", "inventory", x.Id, x.PostedAtUtc!.Value, null, null, 24)));
        }
        var warehouseManager = IsDispatchWarehouseManager && effective.Contains("inventory.view");
        var sales = effective.Contains("sales.view");
        if ((warehouseManager || sales) && await HasDispatchOrders(ct))
        {
            var actor = CurrentUserId();
            var orders = await DispatchOrdersController.Orders(db)
                .Where(x => (warehouseManager && x.Stage == "WarehouseQueue") ||
                    (sales && x.CreatedBy == actor && x.Stage == "SalesApproval"))
                .OrderBy(x => x.CreatedAtUtc).ThenBy(x => x.Id).Take(100).ToListAsync(ct);
            items.AddRange(orders.Select(order => new WorkItemView(DispatchTaskKey(order),
                "DispatchOrder", order.Number, order.Stage == "WarehouseQueue" ? "آماده‌سازی حواله" : "تأیید خروج",
                order.Customer, "Info", "dispatchOrders", order.Id, order.PreparedAtUtc ?? order.CreatedAtUtc, null, null, 24, order.RowVersion)));
        }
        var showIssues = dispatchIssue && warehouseManager && effective.Contains("inventory.edit");
        var owner = dispatchPricing && sales ? CurrentUserId() : null;
        var evidenceOwner = dispatchIssue && sales ? CurrentUserId() : null;
        var hasLinkedDispatches = (showIssues || owner.HasValue || evidenceOwner.HasValue) && await HasDispatchSales(ct);
        if (evidenceOwner is Guid recipient && hasLinkedDispatches)
        {
            var evidence = await DispatchEvidence(recipient)
                .OrderByDescending(row => row.UploadedAtUtc).ThenBy(row => row.Id).Take(100).ToListAsync(ct);
            items.AddRange(evidence.Select(row => new WorkItemView(DispatchEvidencePrefix + row.Id,
                "DispatchEvidence", row.Number, "مدرک خروج انبار", row.FileName, "Info", "dispatchOrders",
                row.OrderId, row.UploadedAtUtc, null, null, 24)));
        }
        if (showIssues && hasLinkedDispatches)
        {
            var ready = await DispatchOrdersController.ReadyIssues(db)
                .OrderBy(x => x.AssignedAtUtc).ThenBy(x => x.Id).Take(100).ToListAsync(ct);
            items.AddRange(ready.Select(row => new WorkItemView(DispatchIssuePrefix + row.Id,
                "DispatchOrder", row.ReleaseNumber ?? row.Number, "ثبت خروج انبار", row.Customer,
                "Info", "dispatchOrders", row.Id, row.AssignedAtUtc, null, null, 24, row.OrderVersion)));
        }
        if (owner is Guid pricingOwner && hasLinkedDispatches)
        {
            if (effective.Contains("sales.create"))
            {
                var readyForInvoice = await DispatchOrdersController.ReadyForInvoice(db, pricingOwner)
                    .OrderBy(x => x.CreatedAtUtc).ThenBy(x => x.Id).Take(100).ToListAsync(ct);
                items.AddRange(readyForInvoice.Select(row => new WorkItemView(DispatchDraftPrefix + row.Id,
                    "DispatchOrder", row.ReleaseNumber ?? row.Number, "ایجاد فاکتور از حواله", row.Customer,
                    "Info", "dispatchOrders", row.Id, row.PreparedAtUtc ?? row.CreatedAtUtc, null, null, 24, row.RowVersion)));
            }
            var pending = await PendingDispatchInvoices(pricingOwner)
                .OrderBy(x => x.CreatedAtUtc).ThenBy(x => x.Id).Take(100).ToListAsync(ct);
            items.AddRange(pending.Select(row => new WorkItemView(DispatchPricingPrefix + row.Id,
                "DispatchPricing", row.SaleNumber, row.PriceProvisional ? "در انتظار قیمت قطعی" : "در انتظار ثبت قطعی فاکتور",
                row.ReleaseNumber, "Warning", "sales", row.Id, row.CreatedAtUtc, null, null, 24)));
        }
        return items;
    }

    private async Task<bool> IsAvailable(string id, CancellationToken ct)
    {
        if (id.StartsWith(DispatchEvidencePrefix, StringComparison.Ordinal))
            return CurrentUserId() is Guid recipient && Guid.TryParse(id[DispatchEvidencePrefix.Length..], out var attachmentId)
                && await HasDispatchSales(ct) && await DispatchEvidence(recipient).AnyAsync(row => row.Id == attachmentId, ct);
        if (id.StartsWith(DispatchDraftPrefix, StringComparison.Ordinal))
            return CurrentUserId() is Guid creator && Guid.TryParse(id[DispatchDraftPrefix.Length..], out var draftId)
                && await HasDispatchSales(ct) && await DispatchOrdersController.ReadyForInvoice(db, creator).AnyAsync(row => row.Id == draftId, ct);
        if (id.StartsWith(DispatchIssuePrefix, StringComparison.Ordinal))
            return Guid.TryParse(id[DispatchIssuePrefix.Length..], out var issueId)
                && await HasDispatchSales(ct) && await DispatchOrdersController.ReadyIssues(db).AnyAsync(row => row.Id == issueId, ct);
        if (id.StartsWith(DispatchPricingPrefix, StringComparison.Ordinal))
            return CurrentUserId() is Guid owner && Guid.TryParse(id[DispatchPricingPrefix.Length..], out var saleId)
                && await HasDispatchSales(ct) && await PendingDispatchInvoices(owner).AnyAsync(row => row.Id == saleId, ct);
        if (id.StartsWith("dispatch-", StringComparison.OrdinalIgnoreCase))
        {
            var expected = id.StartsWith("dispatch-warehouse:", StringComparison.Ordinal) ? "WarehouseQueue" :
                id.StartsWith("dispatch-sales:", StringComparison.Ordinal) ? "SalesApproval" : null;
            if (expected is null || !Guid.TryParse(id[(id.IndexOf(':') + 1)..], out var dispatchId) || !await HasDispatchOrders(ct)) return false;
            var actor = CurrentUserId();
            return await DispatchOrdersController.Orders(db).AnyAsync(x => x.Id == dispatchId && x.Stage == expected &&
                ((expected == "WarehouseQueue" && IsDispatchWarehouseManager) || (expected == "SalesApproval" && x.CreatedBy == actor)), ct);
        }
        if (id.StartsWith("commerce-order:", StringComparison.OrdinalIgnoreCase) && CanReceive("CommerceOrder") && Guid.TryParse(id[15..], out var orderId))
            return await db.PurchaseOrders.AnyAsync(x => x.Id == orderId && (x.Status == PurchaseOrderStatus.SubmittedToCommerce || x.Status == PurchaseOrderStatus.InCommerce), ct);
        if (id.StartsWith("warehouse-receipt:", StringComparison.OrdinalIgnoreCase) && CanReceive("WarehouseReceipt") && Guid.TryParse(id[18..], out var invoiceId))
            return await db.PurchaseInvoices.AnyAsync(x => x.Id == invoiceId && x.Status == DocumentStatus.Posted, ct);
        return false;
    }

    private async Task<UserTaskState> GetOrCreateState(Guid userId, string key, CancellationToken ct)
    {
        var state = await db.UserTaskStates.SingleOrDefaultAsync(x => x.UserId == userId && x.WorkItemKey == key, ct);
        if (state is not null) return state;
        state = new UserTaskState { UserId = userId, WorkItemKey = key };
        db.UserTaskStates.Add(state);
        return state;
    }

    private async Task<bool> CanAccessWorkItem(string id, bool startAction)
    {
        if (id.StartsWith(DispatchEvidencePrefix, StringComparison.Ordinal))
            return (await authorization.AuthorizeAsync(User, null, new PermissionRequirement("sales.view"))).Succeeded;
        if (id.StartsWith(DispatchDraftPrefix, StringComparison.Ordinal))
            return (await authorization.AuthorizeAsync(User, null, new PermissionRequirement("sales.view"))).Succeeded
                && (await authorization.AuthorizeAsync(User, null, new PermissionRequirement("sales.create"))).Succeeded;
        if (id.StartsWith(DispatchIssuePrefix, StringComparison.Ordinal))
            return IsDispatchWarehouseManager
                && (await authorization.AuthorizeAsync(User, null, new PermissionRequirement("inventory.view"))).Succeeded
                && (await authorization.AuthorizeAsync(User, null, new PermissionRequirement("inventory.edit"))).Succeeded;
        if (id.StartsWith(DispatchPricingPrefix, StringComparison.Ordinal))
            return (await authorization.AuthorizeAsync(User, null, new PermissionRequirement("sales.view"))).Succeeded;
        if (id.StartsWith("dispatch-warehouse:", StringComparison.Ordinal))
            return IsDispatchWarehouseManager && (await authorization.AuthorizeAsync(User, null,
                new PermissionRequirement(startAction ? "inventory.edit" : "inventory.view"))).Succeeded;
        if (id.StartsWith("dispatch-sales:", StringComparison.Ordinal))
            return (await authorization.AuthorizeAsync(User, null,
                new PermissionRequirement(startAction ? "sales.edit" : "sales.view"))).Succeeded;
        // These are known work-item categories, not URL-derived permissions.
        if (id.StartsWith("commerce-order:", StringComparison.OrdinalIgnoreCase))
        {
            if (!(await authorization.AuthorizeAsync(User, null, new PermissionRequirement("commerce.view"))).Succeeded) return false;
            if (startAction && !(await authorization.AuthorizeAsync(User, null, new PermissionRequirement("commerce.accept"))).Succeeded) return false;
        }
        if (id.StartsWith("warehouse-receipt:", StringComparison.OrdinalIgnoreCase) &&
            !(await authorization.AuthorizeAsync(User, null, new PermissionRequirement("inventory.view"))).Succeeded) return false;
        return true;
    }
    private Guid? CurrentUserId() => dataScope.GetUserId(User);
    private bool IsDispatchWarehouseManager => DispatchOrdersController.IsWarehouseOperator(User);
    private async Task<bool> HasDispatchOrders(CancellationToken ct) => db.Database.IsSqlServer() &&
        await db.Database.SqlQueryRaw<int>("SELECT CASE WHEN OBJECT_ID(N'dbo.DispatchOrders',N'U') IS NULL THEN 0 ELSE 1 END AS Value").SingleAsync(ct) == 1;
    private async Task<bool> HasDispatchSales(CancellationToken ct) => db.Database.IsSqlServer() &&
        await db.Database.SqlQueryRaw<int>("SELECT CASE WHEN OBJECT_ID(N'dbo.DispatchSales',N'U') IS NULL THEN 0 ELSE 1 END AS Value").SingleAsync(ct) == 1;

    private sealed record DispatchInvoiceLink(Guid SaleId, string ReleaseNumber);
    private sealed class DispatchEvidenceTask
    {
        public Guid Id { get; init; }
        public Guid OrderId { get; init; }
        public required string Number { get; init; }
        public required string FileName { get; init; }
        public DateTime UploadedAtUtc { get; init; }
    }
    private IQueryable<DispatchEvidenceTask> DispatchEvidence(Guid owner) =>
        from order in DispatchOrdersController.Orders(db)
        join file in db.Attachments.AsNoTracking() on order.Id equals file.EntityId
        where order.CreatedBy == owner && order.Stage == "Issued" && file.EntityType == AttachmentsController.DispatchIssueParent
        select new DispatchEvidenceTask
        {
            Id = file.Id, OrderId = order.Id, Number = order.ReleaseNumber ?? order.Number,
            FileName = file.OriginalFileName, UploadedAtUtc = file.UploadedAtUtc
        };
    private sealed class DispatchInvoiceTask
    {
        public Guid Id { get; init; }
        public required string SaleNumber { get; init; }
        public required string ReleaseNumber { get; init; }
        public DateTime CreatedAtUtc { get; init; }
        public bool PriceProvisional { get; init; }
    }

    private IQueryable<DispatchInvoiceTask> PendingDispatchInvoices(Guid owner)
    {
        var issued = db.Database.SqlQuery<DispatchInvoiceLink>($"""
            SELECT d.SaleId,o.ReleaseNumber FROM dbo.DispatchSales d JOIN dbo.DispatchOrders o ON o.Id=d.OrderId
            WHERE o.CreatedBy={owner} AND o.Stage=N'Issued' AND o.ReleaseNumber IS NOT NULL
            """);
        return from link in issued
               join sale in db.Sales.AsNoTracking() on link.SaleId equals sale.Id
               where sale.Status == DocumentStatus.Draft
               select new DispatchInvoiceTask
               {
                   Id = sale.Id, SaleNumber = sale.SaleNumber, ReleaseNumber = link.ReleaseNumber,
                   CreatedAtUtc = sale.CreatedAtUtc, PriceProvisional = sale.Items.Any(line => line.PriceProvisional)
               };
    }
    private static string DispatchTaskKey(DispatchOrdersController.Header row) =>
        (row.Stage == "WarehouseQueue" ? "dispatch-warehouse:" : "dispatch-sales:") + row.Id;
    private bool CanReceive(string category) => WorkItemRouting.CanReceive(User.FindAll(ClaimTypes.Role).Select(x => x.Value), category);
}

public static class WorkItemRouting
{
    private static readonly IReadOnlyDictionary<string, string> TargetRoles = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
    {
        ["CommerceOrder"] = "Commerce",
        ["WarehouseReceipt"] = "WarehouseOperator"
    };

    public static bool CanReceive(IEnumerable<string> userRoles, string category)
        => TargetRoles.TryGetValue(category, out var targetRole)
           && userRoles.Contains(targetRole, StringComparer.OrdinalIgnoreCase);
}

public sealed record WorkItemView(string Id, string Category, string Summary, string Title, string Description,
    string Severity, string Target, Guid EntityId, DateTime AssignedAtUtc, DateTime? ViewedAtUtc,
    DateTime? ActionStartedAtUtc, int SlaHours, byte[]? RowVersion = null);
