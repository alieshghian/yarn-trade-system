using YarnTrade.Api.Security;
using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;

namespace YarnTrade.Api.Controllers;

[ApiController, Route("api/purchase-orders"), Authorize]
public sealed class PurchaseOrdersController(AppDbContext db) : ControllerBase
{
    [RequirePermission("purchaseOrders.view")]
    [HttpGet]
    public async Task<object> List([FromQuery] PurchaseOrderStatus? status, [FromQuery] bool commerceCartable = false,
        [FromQuery] PurchaseOrderKind? kind = null, [FromQuery] string? search = null,
        [FromQuery] DateOnly? from = null, [FromQuery] DateOnly? to = null,
        [FromQuery] int page = 1, [FromQuery] int pageSize = 200, CancellationToken ct = default)
    {
        var query = db.PurchaseOrders.AsNoTracking();
        if (commerceCartable)
            query = query.Where(x => x.Status == PurchaseOrderStatus.SubmittedToCommerce || x.Status == PurchaseOrderStatus.InCommerce || x.Status == PurchaseOrderStatus.Completed);
        else if (status.HasValue) query = query.Where(x => x.Status == status);

        if (kind.HasValue) query = query.Where(x => x.Kind == kind);
        if (from.HasValue) query = query.Where(x => x.OrderDate >= from);
        if (to.HasValue) query = query.Where(x => x.OrderDate <= to);
        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim();
            query = query.Where(x => x.OrderNumber.Contains(term) ||
                db.Persons.Any(person => person.Id == x.PreferredSupplierId && person.DisplayName.Contains(term)));
        }
        var total = await query.CountAsync(ct);
        var take = Math.Clamp(pageSize, 1, 500);
        var rows = await query.OrderByDescending(x => x.OrderDate).ThenByDescending(x => x.CreatedAtUtc).ThenBy(x => x.Id)
            .Skip((Math.Max(page, 1) - 1) * take).Take(take)
            .Select(x => new PurchaseOrderListView(
                x.Id, x.OrderNumber, x.OrderDate, x.RequiredByDate, x.Priority, x.Currency, x.PreferredSupplierId,
                x.Status, x.Items.Count, x.Items.Sum(i => i.Quantity),
                x.Items.Sum(i => i.EstimatedAmount ?? 0), x.CreatedAtUtc, x.RowVersion,
                x.Kind, x.PromisedDeliveryDate, x.ProformaNumber, x.ProformaDate,
                db.Persons.Where(person => person.Id == x.PreferredSupplierId).Select(person => person.DisplayName).FirstOrDefault()))
            .ToListAsync(ct);
        return new { items = rows, total, page = Math.Max(page, 1), pageSize = take };
    }

    [RequirePermission("purchaseOrders.view")]
    [HttpGet("{id:guid}")]
    public async Task<ActionResult<PurchaseOrderView>> Get(Guid id, CancellationToken ct)
    {
        var order = await db.PurchaseOrders.AsNoTracking().SingleOrDefaultAsync(x => x.Id == id, ct);
        if (order is null) return NotFound();
        var items = await (from item in db.PurchaseOrderItems.AsNoTracking()
                           join yarn in db.YarnItems.AsNoTracking() on item.YarnItemId equals yarn.Id
                           where item.PurchaseOrderId == id
                           orderby item.LineNumber
                           select new PurchaseOrderItemView(item.Id, item.LineNumber, item.YarnItemId,
                               yarn.Code, item.DescriptionSnapshot, item.Quantity, item.Unit, item.EstimatedUnitPrice,
                               item.EstimatedAmount, item.RequiredSpecifications, item.Notes)).ToListAsync(ct);
        return Ok(PurchaseOrderView.From(order, items));
    }

    [RequirePermission("purchaseOrders.create")]
    [HttpPost]
    public async Task<ActionResult<PurchaseOrderView>> Create(PurchaseOrderInput input, CancellationToken ct)
    {
        if (input.Kind.HasValue)
            input.OrderNumber = "POR-" + input.OrderDate.Year + "-" + Guid.NewGuid().ToString("N")[..16].ToUpperInvariant();
        var validation = await Validate(input, null, ct);
        if (validation is not null) return BadRequest(new { error = validation });
        var userId = CurrentUserId();
        if (userId is null) return Unauthorized();
        var order = new PurchaseOrder
        {
            OrderNumber = input.OrderNumber.Trim(),
            Kind = input.Kind,
            OrderDate = input.OrderDate,
            RequiredByDate = input.RequiredByDate,
            Priority = input.Priority,
            Currency = input.Currency,
            PreferredSupplierId = input.PreferredSupplierId,
            RequestedByUserId = userId.Value,
            Status = PurchaseOrderStatus.Draft,
            Notes = Clean(input.Notes)
        };
        ApplyItems(order, input.Items);
        db.PurchaseOrders.Add(order);
        await db.SaveChangesAsync(ct);
        return CreatedAtAction(nameof(Get), new { id = order.Id }, await BuildView(order, ct));
    }

    [RequirePermission("purchaseOrders.edit")]
    [HttpPut("{id:guid}")]
    public async Task<ActionResult<PurchaseOrderView>> Update(Guid id, PurchaseOrderInput input, [FromQuery] string? rowVersion, CancellationToken ct)
    {
        var order = await db.PurchaseOrders.Include(x => x.Items).SingleOrDefaultAsync(x => x.Id == id, ct);
        if (order is null) return NotFound();
        var concurrency = AggregateConcurrency.Apply(db, order, rowVersion);
        if (concurrency is not null) return concurrency;
        if (order.Status != PurchaseOrderStatus.Draft)
            return Conflict(new { error = "فقط سفارش پیش‌نویس قابل ویرایش است.", code = "ORDER_NOT_EDITABLE" });
        input.Kind = order.Kind;
        if (order.Kind.HasValue) input.OrderNumber = order.OrderNumber;
        var validation = await Validate(input, id, ct);
        if (validation is not null) return BadRequest(new { error = validation });
        order.OrderDate = input.OrderDate;
        order.OrderNumber = input.OrderNumber.Trim();
        order.RequiredByDate = input.RequiredByDate;
        order.Priority = input.Priority;
        order.Currency = input.Currency;
        order.PreferredSupplierId = input.PreferredSupplierId;
        order.Notes = Clean(input.Notes);
        db.PurchaseOrderItems.RemoveRange(order.Items);
        order.Items.Clear();
        ApplyItems(order, input.Items);
        db.PurchaseOrderItems.AddRange(order.Items);
        await db.SaveChangesAsync(ct);
        return Ok(await BuildView(order, ct));
    }

    [RequirePermission("purchaseOrders.delete")]
    [HttpDelete("{id:guid}")]
    public async Task<IActionResult> Delete(Guid id, [FromQuery] string? rowVersion, CancellationToken ct)
    {
        var order = await db.PurchaseOrders.SingleOrDefaultAsync(x => x.Id == id, ct);
        if (order is null) return NotFound();
        var concurrency = AggregateConcurrency.Apply(db, order, rowVersion, touch: false);
        if (concurrency is not null) return concurrency;
        if (order.Status != PurchaseOrderStatus.Draft)
            return Conflict(new { error = "سفارش ارسال‌شده یا در حال پیگیری قابل حذف نیست.", code = "ORDER_NOT_DELETABLE" });
        if (await db.PurchaseInvoices.AnyAsync(x => x.PurchaseOrderId == id, ct))
            return Conflict(new { error = "برای این سفارش خرید ثبت شده و حذف آن ممکن نیست.", code = "ORDER_HAS_PURCHASE" });
        db.PurchaseOrders.Remove(order);
        await db.SaveChangesAsync(ct);
        return NoContent();
    }

    [RequirePermission("purchaseOrders.submit")]
    [HttpPost("{id:guid}/submit")]
    public async Task<ActionResult<PurchaseOrderView>> Submit(Guid id, [FromQuery] string? rowVersion, CancellationToken ct)
    {
        var order = await db.PurchaseOrders.Include(x => x.Items).SingleOrDefaultAsync(x => x.Id == id, ct);
        if (order is null) return NotFound();
        var concurrency = AggregateConcurrency.Apply(db, order, rowVersion);
        if (concurrency is not null) return concurrency;
        if (order.Status != PurchaseOrderStatus.Draft)
            return Conflict(new { error = "این سفارش قبلاً از حالت پیش‌نویس خارج شده است." });
        if (order.Items.Count == 0) return BadRequest(new { error = "سفارش بدون ردیف کالا قابل ارسال نیست." });
        order.Status = PurchaseOrderStatus.SubmittedToCommerce;
        order.SubmittedAtUtc = DateTime.UtcNow;
        await db.SaveChangesAsync(ct);
        return Ok(await BuildView(order, ct));
    }

    [RequirePermission("commerce.accept")]
    [HttpPost("{id:guid}/accept")]
    public async Task<ActionResult<PurchaseOrderView>> Accept(Guid id, [FromQuery] string? rowVersion, CancellationToken ct)
    {
        var order = await db.PurchaseOrders.SingleOrDefaultAsync(x => x.Id == id, ct);
        if (order is null) return NotFound();
        var concurrency = AggregateConcurrency.Apply(db, order, rowVersion);
        if (concurrency is not null) return concurrency;
        if (order.Status != PurchaseOrderStatus.SubmittedToCommerce)
            return Conflict(new { error = "فقط سفارش ارسال‌شده به بازرگانی قابل پذیرش است." });
        order.Status = PurchaseOrderStatus.InCommerce;
        order.CommerceStartedAtUtc = DateTime.UtcNow;
        await db.SaveChangesAsync(ct);
        return Ok(await BuildView(order, ct));
    }

    [RequirePermission("purchaseOrders.view")]
    [HttpGet("partner-supplier")]
    public async Task<IActionResult> PartnerSupplier(CancellationToken ct)
    {
        var supplier = await ReadPartnerSupplier(ct);
        if (supplier is null) return NotFound(new { error = "حساب تأمین‌کنندهٔ شریک هنوز تعریف نشده است." });
        return Ok(new { supplier.Id, supplier.DisplayName });
    }

    private async Task<Person?> ReadPartnerSupplier(CancellationToken ct)
    {
        var link = await db.SystemSettings.AsNoTracking()
            .Where(x => x.Key == "YarnPurchase.PartnerSupplierAccount" && x.ValidFrom == new DateOnly(2000, 1, 1))
            .Select(x => x.Value).SingleOrDefaultAsync(ct);
        var ids = link?.Split('/');
        if (ids is not { Length: 2 } || !Guid.TryParse(ids[0], out var parentId) || !Guid.TryParse(ids[1], out var supplierId) ||
            !await db.BusinessContractVersions.AnyAsync(x => x.PartnerPersonId == parentId, ct)) return null;
        return await db.Persons.AsNoTracking().SingleOrDefaultAsync(x => x.Id == supplierId && x.IsActive &&
            db.Brands.Any(brand => brand.Id == x.DefaultBrandId && brand.BrandCode == "888"), ct);
    }

    [RequirePermission("purchaseOrders.edit")]
    [HttpPost("{id:guid}/follow-up")]
    public async Task<ActionResult<PurchaseOrderView>> FollowUp(Guid id, PurchaseOrderFollowUpInput input, [FromQuery] string? rowVersion, CancellationToken ct)
    {
        var order = await db.PurchaseOrders.Include(x => x.Items).SingleOrDefaultAsync(x => x.Id == id, ct);
        if (order is null) return NotFound();
        var concurrency = AggregateConcurrency.Apply(db, order, rowVersion);
        if (concurrency is not null) return concurrency;
        if (order.Status is PurchaseOrderStatus.Completed or PurchaseOrderStatus.Cancelled ||
            await db.PurchaseInvoices.AnyAsync(x => x.PurchaseOrderId == id && x.Status != DocumentStatus.Draft, ct))
            return Conflict(new { error = "سفارش تکمیل‌شده، لغوشده یا دارای خرید قطعی قابل تغییر نیست." });
        if (input.Kind is { } kind && kind != order.Kind)
        {
            if (!Enum.IsDefined(kind)) return BadRequest(new { error = "نوع سفارش معتبر نیست." });
            var before = new { order.Kind, order.PreferredSupplierId };
            if (kind == PurchaseOrderKind.Partner)
            {
                var supplier = await ReadPartnerSupplier(ct);
                if (supplier is null || (order.PreferredSupplierId != supplier.Id && !input.ConfirmPartnerSupplier))
                    return BadRequest(new { error = "برای تبدیل، تأمین‌کنندهٔ شریک را تأیید کنید." });
                order.PreferredSupplierId = supplier.Id;
            }
            order.Kind = kind;
            db.AuditLogs.Add(new AuditLog
            {
                UserId = CurrentUserId(), EntityName = nameof(PurchaseOrder), EntityId = id.ToString(), Action = "PurchaseOrderKindChanged",
                PreviousValueJson = System.Text.Json.JsonSerializer.Serialize(before),
                NewValueJson = System.Text.Json.JsonSerializer.Serialize(new { order.Kind, order.PreferredSupplierId })
            });
        }
        if (input.UpdateTerms)
        {
            if (input.PromisedDeliveryDate < order.OrderDate || input.ProformaDate < order.OrderDate || input.ProformaNumber?.Length > 80)
                return BadRequest(new { error = "تاریخ یا شمارهٔ پروفرما/تحویل معتبر نیست." });
            var prices = input.Prices ?? [];
            if (prices.Any(x => x.Value < 0 || !order.Items.Any(item => item.Id == x.Key)))
                return BadRequest(new { error = "قیمت یا ردیف سفارش معتبر نیست." });
            order.PromisedDeliveryDate = input.PromisedDeliveryDate;
            order.ProformaNumber = Clean(input.ProformaNumber);
            order.ProformaDate = input.ProformaDate;
            foreach (var item in order.Items.Where(item => prices.ContainsKey(item.Id)))
            {
                item.EstimatedUnitPrice = prices[item.Id];
                item.EstimatedAmount = item.EstimatedUnitPrice * item.Quantity;
            }
        }
        await db.SaveChangesAsync(ct);
        return Ok(await BuildView(order, ct));
    }

    private async Task<string?> Validate(PurchaseOrderInput input, Guid? currentId, CancellationToken ct)
    {
        if (input.Kind is { } kind)
        {
            if (!Enum.IsDefined(kind)) return "نوع سفارش معتبر نیست.";
            if (!input.PreferredSupplierId.HasValue) return "انتخاب تأمین‌کننده الزامی است.";
            if (kind == PurchaseOrderKind.Partner && (await ReadPartnerSupplier(ct))?.Id != input.PreferredSupplierId)
                return "در سفارش به شریک، فقط تأمین‌کنندهٔ شریک مجاز است.";
        }
        input.OrderNumber = input.OrderNumber.Trim();
        if (input.OrderNumber.Length is 0 or > 30) return "شماره سفارش الزامی و حداکثر ۳۰ کاراکتر است.";
        if (await db.PurchaseOrders.AnyAsync(x => x.OrderNumber == input.OrderNumber && x.Id != currentId, ct)) return "شماره سفارش تکراری است.";
        if (input.OrderDate == default) return "تاریخ سفارش الزامی است.";
        if (input.RequiredByDate.HasValue && input.RequiredByDate < input.OrderDate) return "تاریخ نیاز نمی‌تواند قبل از تاریخ سفارش باشد.";
        if (input.Items.Count == 0) return "حداقل یک ردیف نخ باید ثبت شود.";
        if (input.Items.Count > 200) return "حداکثر ۲۰۰ ردیف در هر سفارش مجاز است.";
        if (input.Items.Any(x => x.YarnItemId == Guid.Empty || x.Quantity <= 0)) return "نخ و مقدار مثبت در تمام ردیف‌ها الزامی است.";
        if (input.Items.Any(x => x.EstimatedUnitPrice < 0)) return "قیمت احتمالی نمی‌تواند منفی باشد.";
        var ids = input.Items.Select(x => x.YarnItemId).Distinct().ToArray();
        if (await db.YarnItems.CountAsync(x => ids.Contains(x.Id) && x.IsActive, ct) != ids.Length) return "یک یا چند نخ انتخاب‌شده معتبر یا فعال نیست.";
        if (input.PreferredSupplierId.HasValue && !await db.Persons.AnyAsync(x => x.Id == input.PreferredSupplierId && x.IsActive, ct))
            return "تأمین‌کننده انتخاب‌شده معتبر نیست.";
        return null;
    }

    private static void ApplyItems(PurchaseOrder order, IReadOnlyList<PurchaseOrderItemInput> inputs)
    {
        for (var index = 0; index < inputs.Count; index++)
        {
            var input = inputs[index];
            order.Items.Add(new PurchaseOrderItem
            {
                PurchaseOrderId = order.Id,
                LineNumber = index + 1,
                YarnItemId = input.YarnItemId,
                DescriptionSnapshot = input.DescriptionSnapshot.Trim(),
                Quantity = input.Quantity,
                Unit = string.IsNullOrWhiteSpace(input.Unit) ? "KG" : input.Unit.Trim(),
                EstimatedUnitPrice = input.EstimatedUnitPrice,
                EstimatedAmount = input.EstimatedUnitPrice.HasValue ? input.Quantity * input.EstimatedUnitPrice.Value : null,
                RequiredSpecifications = Clean(input.RequiredSpecifications),
                Notes = Clean(input.Notes)
            });
        }
    }

    private async Task<PurchaseOrderView> BuildView(PurchaseOrder order, CancellationToken ct)
    {
        var items = await (from item in db.PurchaseOrderItems.AsNoTracking()
                           join yarn in db.YarnItems.AsNoTracking() on item.YarnItemId equals yarn.Id
                           where item.PurchaseOrderId == order.Id
                           orderby item.LineNumber
                           select new PurchaseOrderItemView(item.Id, item.LineNumber, item.YarnItemId,
                               yarn.Code, item.DescriptionSnapshot, item.Quantity, item.Unit, item.EstimatedUnitPrice,
                               item.EstimatedAmount, item.RequiredSpecifications, item.Notes)).ToListAsync(ct);
        return PurchaseOrderView.From(order, items);
    }

    private Guid? CurrentUserId() => Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var id) ? id : null;
    private static string? Clean(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}

public sealed class PurchaseOrderInput
{
    public string OrderNumber { get; set; } = string.Empty;
    public PurchaseOrderKind? Kind { get; set; }
    public DateOnly OrderDate { get; set; }
    public DateOnly? RequiredByDate { get; set; }
    public PurchaseOrderPriority Priority { get; set; }
    public Currency Currency { get; set; } = Currency.USD;
    public Guid? PreferredSupplierId { get; set; }
    public string? Notes { get; set; }
    public List<PurchaseOrderItemInput> Items { get; set; } = [];
}

public sealed record PurchaseOrderFollowUpInput(PurchaseOrderKind? Kind, bool ConfirmPartnerSupplier, bool UpdateTerms,
    DateOnly? PromisedDeliveryDate, string? ProformaNumber, DateOnly? ProformaDate, Dictionary<Guid, decimal?>? Prices);

public sealed class PurchaseOrderItemInput
{
    public Guid YarnItemId { get; set; }
    public string DescriptionSnapshot { get; set; } = string.Empty;
    public decimal Quantity { get; set; }
    public string Unit { get; set; } = "KG";
    public decimal? EstimatedUnitPrice { get; set; }
    public string? RequiredSpecifications { get; set; }
    public string? Notes { get; set; }
}

public sealed record PurchaseOrderListView(Guid Id, string OrderNumber, DateOnly OrderDate, DateOnly? RequiredByDate,
    PurchaseOrderPriority Priority, Currency Currency, Guid? PreferredSupplierId, PurchaseOrderStatus Status,
    int ItemCount, decimal TotalQuantity, decimal EstimatedTotal, DateTime CreatedAtUtc, byte[] RowVersion,
    PurchaseOrderKind? Kind, DateOnly? PromisedDeliveryDate, string? ProformaNumber, DateOnly? ProformaDate, string? SupplierName);

public sealed record PurchaseOrderItemView(Guid Id, int LineNumber, Guid YarnItemId, string YarnCode,
    string DescriptionSnapshot, decimal Quantity, string Unit, decimal? EstimatedUnitPrice,
    decimal? EstimatedAmount, string? RequiredSpecifications, string? Notes);

public sealed record PurchaseOrderView(Guid Id, string OrderNumber, DateOnly OrderDate, DateOnly? RequiredByDate,
    PurchaseOrderPriority Priority, Currency Currency, Guid? PreferredSupplierId, Guid RequestedByUserId,
    PurchaseOrderStatus Status, string? Notes, DateTime? SubmittedAtUtc, DateTime? CommerceStartedAtUtc,
    DateTime? CompletedAtUtc, IReadOnlyList<PurchaseOrderItemView> Items, DateTime CreatedAtUtc, byte[] RowVersion,
    PurchaseOrderKind? Kind, DateOnly? PromisedDeliveryDate, string? ProformaNumber, DateOnly? ProformaDate)
{
    public static PurchaseOrderView From(PurchaseOrder x, IReadOnlyList<PurchaseOrderItemView> items) =>
        new(x.Id, x.OrderNumber, x.OrderDate, x.RequiredByDate, x.Priority, x.Currency, x.PreferredSupplierId,
            x.RequestedByUserId, x.Status, x.Notes, x.SubmittedAtUtc, x.CommerceStartedAtUtc, x.CompletedAtUtc, items, x.CreatedAtUtc, x.RowVersion,
            x.Kind, x.PromisedDeliveryDate, x.ProformaNumber, x.ProformaDate);
}
