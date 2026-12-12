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

[ApiController, Route("api/purchases"), Authorize]
public sealed class PurchasesController(AppDbContext db, PostingService posting, XlsxPurchaseImporter importer) : ControllerBase
{
    [RequirePermission("purchases.view")]
    [HttpGet]
    public async Task<object> Search([FromQuery] string? number, [FromQuery] DateOnly? from, [FromQuery] DateOnly? to, [FromQuery] Guid? supplierId, [FromQuery] Guid? purchaseOrderId,
        [FromQuery] DocumentStatus? status, [FromQuery] int page = 1, [FromQuery] int pageSize = 25, CancellationToken ct = default)
    {
        var q = db.PurchaseInvoices.AsNoTracking().AsQueryable();
        if (!string.IsNullOrWhiteSpace(number)) q = q.Where(x => x.InternalNumber.Contains(number) || (x.ExternalInvoiceNumber != null && x.ExternalInvoiceNumber.Contains(number)));
        if (from.HasValue) q = q.Where(x => x.InvoiceDate >= from);
        if (to.HasValue) q = q.Where(x => x.InvoiceDate <= to);
        if (supplierId.HasValue) q = q.Where(x => x.SupplierId == supplierId);
        if (purchaseOrderId.HasValue) q = q.Where(x => x.PurchaseOrderId == purchaseOrderId);
        if (status.HasValue) q = q.Where(x => x.Status == status);
        return await ListPage.ReadAsync(q.OrderByDescending(x => x.InvoiceDate).ThenBy(x => x.Id), page, pageSize, ct);
    }

    [RequirePermission("purchases.view")]
    [HttpGet("{id:guid}")]
    public async Task<ActionResult<PurchaseInvoice>> Get(Guid id, CancellationToken ct)
    {
        var item = await db.PurchaseInvoices.AsNoTracking().Include(x => x.Items).Include(x => x.Containers).Include(x => x.Costs).SingleOrDefaultAsync(x => x.Id == id, ct);
        return item is null ? NotFound() : Ok(item);
    }

    [RequirePermission("purchases.view")]
    [HttpPost("{id:guid}/items/query")]
    public async Task<ActionResult<ServerGridPage<PurchaseInvoiceGridRow>>> QueryItems(Guid id, WarehouseGridRequest request, CancellationToken ct)
    {
        if (!await db.PurchaseInvoices.AnyAsync(invoice => invoice.Id == id, ct)) return NotFound();

        var rows = from item in db.PurchaseInvoiceItems.AsNoTracking()
                   where item.PurchaseInvoiceId == id
                   join container in db.PurchaseContainers.AsNoTracking().Where(container => container.PurchaseInvoiceId == id)
                       on item.ContainerId equals (Guid?)container.Id into containers
                   from container in containers.DefaultIfEmpty()
                   select new PurchaseInvoiceGridRow
                   {
                       Id = item.Id,
                       LineNumber = item.LineNumber,
                       OriginalDescription = item.OriginalDescription,
                       PackageCount = item.PackageCount,
                       NetWeight = item.NetWeight,
                       GrossWeight = item.GrossWeight,
                       UnitPriceUSD = item.UnitPriceUSD,
                       GoodsAmountUSD = item.GoodsAmountUSD,
                       ContainerNumber = container == null ? null : container.ContainerNumber,
                       BillOfLading = container == null ? null : container.BillOfLadingNumber
                   };
        return await ServerReportQuery.Run(rows, request, ct, [
            nameof(PurchaseInvoiceGridRow.LineNumber), nameof(PurchaseInvoiceGridRow.OriginalDescription),
            nameof(PurchaseInvoiceGridRow.PackageCount), nameof(PurchaseInvoiceGridRow.NetWeight), nameof(PurchaseInvoiceGridRow.GrossWeight),
            nameof(PurchaseInvoiceGridRow.UnitPriceUSD), nameof(PurchaseInvoiceGridRow.GoodsAmountUSD),
            nameof(PurchaseInvoiceGridRow.ContainerNumber), nameof(PurchaseInvoiceGridRow.BillOfLading)
        ], defaultSortColumn: nameof(PurchaseInvoiceGridRow.LineNumber));
    }

    [RequirePermission("purchases.create")]
    [HttpPost]
    public async Task<ActionResult<PurchaseInvoice>> Create(PurchaseInvoice invoice, CancellationToken ct)
    {
        if (YarnPurchasePhaseOneController.IsIndependentEntryNumber(invoice.InternalNumber?.Trim()))
            return Conflict(new { code = "USE_APPROVED_PURCHASE_FORM" });
        if (invoice.BrandId is { } brandId && !await db.Brands.AnyAsync(x => x.Id == brandId, ct)) return BadRequest(new { error = "برند انتخاب‌شده معتبر نیست." });
        invoice.Id = Guid.NewGuid(); invoice.Status = DocumentStatus.Draft;
        foreach (var item in invoice.Items) { item.Id = Guid.NewGuid(); item.PurchaseInvoiceId = invoice.Id; }
        foreach (var container in invoice.Containers) { container.Id = Guid.NewGuid(); container.PurchaseInvoiceId = invoice.Id; }
        db.PurchaseInvoices.Add(invoice); await db.SaveChangesAsync(ct); return CreatedAtAction(nameof(Get), new { id = invoice.Id }, invoice);
    }

    [RequirePermission("purchases.create")]
    [HttpPost("import"), EnableRateLimiting(InternetSecurity.Uploads)]
    [RequestSizeLimit(AttachmentSecurityService.MaxFileBytes)]
    public async Task<ActionResult<ImportedPurchase>> Import(IFormFile file, [FromForm] Guid supplierId, CancellationToken ct)
    {
        if (!Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var uploadedBy) || uploadedBy == Guid.Empty) return Unauthorized();
        return Ok(await importer.ImportAsync(file, supplierId, uploadedBy, ct));
    }

    [RequirePermission("purchases.edit")]
    [HttpPut("{id:guid}")]
    public async Task<IActionResult> Update(Guid id, PurchaseInvoice input, [FromQuery] string? rowVersion, CancellationToken ct)
    {
        var invoice = await db.PurchaseInvoices.Include(x => x.Items).Include(x => x.Containers).Include(x => x.Costs).SingleOrDefaultAsync(x => x.Id == id, ct);
        if (invoice is null) return NotFound();
        if (AggregateConcurrency.Apply(db, invoice, rowVersion) is { } concurrencyError) return concurrencyError;
        if (invoice.Status != DocumentStatus.Draft) return Conflict(new { error = "Posted documents are immutable." });
        if (YarnPurchasePhaseOneController.IsIndependentEntryNumber(invoice.InternalNumber) ||
            YarnPurchasePhaseOneController.IsIndependentEntryNumber(input.InternalNumber?.Trim()))
            return Conflict(new { code = "USE_APPROVED_PURCHASE_FORM" });
        if (posting.YarnPurchaseEnabled)
        {
            if (invoice.Currency == Currency.CNY && invoice.PurchaseOrderId.HasValue && invoice.BusinessContractVersionId.HasValue)
                return Conflict(new { code = "USE_APPROVED_PURCHASE_FORM" });
            var locked = await db.Database.SqlQuery<Guid>($"""
                SELECT PurchaseInvoiceId AS Value FROM dbo.YarnPurchaseCurrencySnapshots WHERE PurchaseInvoiceId = {id}
                UNION
                SELECT a.Id AS Value FROM dbo.YarnPurchaseCargoAllocations a
                JOIN dbo.PurchaseInvoiceItems i ON i.Id = a.PurchaseInvoiceItemId
                JOIN dbo.YarnPurchaseContainerReceipts r ON r.ContainerId = a.ShipmentContainerId
                WHERE i.PurchaseInvoiceId = {id} AND a.Status = 'Allocated'
                """).AnyAsync(ct);
            if (locked) return Conflict(new { code = "RECEIVED_OR_FINALIZED_INVOICE" });
            var allocations = await db.Database.SqlQuery<AllocatedLineTotals>($"""
                SELECT a.PurchaseInvoiceItemId, SUM(a.AllocatedQuantityKg) AS QuantityKg, SUM(a.NetWeightKg) AS NetWeightKg,
                    SUM(a.GrossWeightKg) AS GrossWeightKg, SUM(CAST(a.PackageCount AS bigint)) AS Packages
                FROM dbo.YarnPurchaseCargoAllocations a JOIN dbo.PurchaseInvoiceItems i ON i.Id = a.PurchaseInvoiceItemId
                WHERE i.PurchaseInvoiceId = {id} AND a.Status = 'Allocated'
                GROUP BY a.PurchaseInvoiceItemId
                """).ToDictionaryAsync(x => x.PurchaseInvoiceItemId, ct);
            if (allocations.Count > 0) return await UpdateAllocatedDraftAsync(invoice, input, allocations, ct);
        }
        if (input.BrandId is { } brandId && !await db.Brands.AnyAsync(x => x.Id == brandId, ct)) return BadRequest(new { error = "برند انتخاب‌شده معتبر نیست." });
        AggregateConcurrency.CopyEditableValues(db, invoice, input);
        invoice.Status = DocumentStatus.Draft;
        invoice.PostedAtUtc = null;
        db.PurchaseInvoiceItems.RemoveRange(invoice.Items);
        db.PurchaseContainers.RemoveRange(invoice.Containers);
        invoice.Items = input.Items.Select((x, index) => new PurchaseInvoiceItem
        {
            PurchaseInvoiceId = invoice.Id, LineNumber = index + 1, YarnItemId = x.YarnItemId,
            OriginalDescription = x.OriginalDescription.Trim(), OriginalSpecification = x.OriginalSpecification,
            Unit = string.IsNullOrWhiteSpace(x.Unit) ? "KG" : x.Unit.Trim(), NetWeight = x.NetWeight,
            GrossWeight = x.GrossWeight, PackageCount = x.PackageCount, UnitPriceUSD = x.UnitPriceUSD,
            GoodsAmountUSD = x.NetWeight * x.UnitPriceUSD, Notes = x.Notes
        }).ToList();
        invoice.Containers = input.Containers.Select(x => new PurchaseContainer
        {
            PurchaseInvoiceId = invoice.Id, ContainerNumber = x.ContainerNumber.Trim(), SealNumber = x.SealNumber,
            ContainerType = x.ContainerType, BillOfLadingNumber = x.BillOfLadingNumber, NetWeight = x.NetWeight,
            GrossWeight = x.GrossWeight, PackageCount = x.PackageCount, Notes = x.Notes
        }).ToList();
        db.PurchaseInvoiceItems.AddRange(invoice.Items);
        db.PurchaseContainers.AddRange(invoice.Containers);
        invoice.GoodsTotal = invoice.Items.Sum(x => x.GoodsAmountUSD);
        invoice.TotalNetWeight = invoice.Items.Sum(x => x.NetWeight);
        invoice.TotalGrossWeight = invoice.Items.Sum(x => x.GrossWeight);
        invoice.TotalPackages = invoice.Items.Sum(x => x.PackageCount);
        invoice.GrandTotal = invoice.GoodsTotal + invoice.InternationalFreight + invoice.OtherForeignCosts;
        var yarnIds = invoice.Items.Where(x => x.YarnItemId.HasValue).Select(x => x.YarnItemId!.Value).Distinct().ToArray();
        if (await db.YarnItems.CountAsync(x => yarnIds.Contains(x.Id) && x.IsActive, ct) != yarnIds.Length)
            return BadRequest(new { error = "یک یا چند نخ انتخاب‌شده معتبر یا فعال نیست." });
        await db.SaveChangesAsync(ct); return Ok(invoice);
    }

    private async Task<IActionResult> UpdateAllocatedDraftAsync(PurchaseInvoice invoice, PurchaseInvoice input,
        IReadOnlyDictionary<Guid, AllocatedLineTotals> allocations, CancellationToken ct)
    {
        if (input.SupplierId != invoice.SupplierId || input.PurchaseOrderId != invoice.PurchaseOrderId
            || input.BusinessContractVersionId != invoice.BusinessContractVersionId || input.Currency != invoice.Currency
            || invoice.Currency != Currency.USD || input.Items.Count != invoice.Items.Count
            || input.Items.Select(x => x.Id).Distinct().Count() != input.Items.Count)
            return Conflict(new { code = "ALLOCATED_INVOICE_IDENTITY_CHANGED" });
        var edits = input.Items.ToDictionary(x => x.Id);
        foreach (var item in invoice.Items)
        {
            if (!edits.TryGetValue(item.Id, out var edit) || edit.YarnItemId != item.YarnItemId
                || !string.Equals(edit.Unit, item.Unit, StringComparison.OrdinalIgnoreCase)
                || string.IsNullOrWhiteSpace(edit.OriginalDescription) || edit.NetWeight <= 0
                || edit.GrossWeight <= edit.NetWeight || edit.PackageCount < 0 || edit.UnitPriceUSD < 0
                || (allocations.TryGetValue(item.Id, out var used) && (edit.NetWeight < Math.Max(used.NetWeightKg, used.QuantityKg)
                    || edit.GrossWeight < used.GrossWeightKg || edit.PackageCount < used.Packages)))
                return Conflict(new { code = "LINE_BELOW_ALLOCATION_OR_IDENTITY_CHANGED" });
        }

        // Edit existing rows in place. The old replace-all path would break allocation references.
        invoice.ExternalInvoiceNumber = input.ExternalInvoiceNumber;
        invoice.Notes = input.Notes;
        foreach (var item in invoice.Items)
        {
            var edit = edits[item.Id];
            item.OriginalDescription = edit.OriginalDescription.Trim();
            item.OriginalSpecification = edit.OriginalSpecification;
            item.NetWeight = edit.NetWeight;
            item.GrossWeight = edit.GrossWeight;
            item.PackageCount = edit.PackageCount;
            item.UnitPriceUSD = edit.UnitPriceUSD;
            item.GoodsAmountUSD = edit.NetWeight * edit.UnitPriceUSD;
            item.Notes = edit.Notes;
        }
        invoice.TotalNetWeight = invoice.Items.Sum(x => x.NetWeight);
        invoice.TotalGrossWeight = invoice.Items.Sum(x => x.GrossWeight);
        invoice.TotalPackages = invoice.Items.Sum(x => x.PackageCount);
        invoice.GoodsTotal = invoice.Items.Sum(x => x.GoodsAmountUSD);
        invoice.GrandTotal = invoice.GoodsTotal + invoice.InternationalFreight + invoice.OtherForeignCosts;
        invoice.UpdatedAtUtc = DateTime.UtcNow;
        await db.SaveChangesAsync(ct);
        return Ok(invoice);
    }

    private sealed class AllocatedLineTotals
    {
        public Guid PurchaseInvoiceItemId { get; set; }
        public decimal QuantityKg { get; set; }
        public decimal NetWeightKg { get; set; }
        public decimal GrossWeightKg { get; set; }
        public long Packages { get; set; }
    }
    [RequirePermission("purchases.post")]
    [HttpPost("{id:guid}/post")]
    public async Task<IActionResult> Post(Guid id, [FromQuery] Guid warehouseId, [FromQuery] string? rowVersion, CancellationToken ct)
    {
        var invoice = await db.PurchaseInvoices.SingleOrDefaultAsync(x => x.Id == id, ct);
        if (invoice is null) return NotFound();
        if (AggregateConcurrency.Apply(db, invoice, rowVersion) is { } concurrencyError) return concurrencyError;
        if (await db.PurchaseInvoices.AnyAsync(x => x.Id == id && x.PurchaseOrderId != null, ct))
            return Conflict(new { error = "فاکتور مرتبط با سفارش خرید باید در فرم خرید نخ توسط کاربر بازرگانی تطبیق و تأیید شود." });
        var result = await posting.PostPurchaseAsync(id, warehouseId, ct);
        return Ok(new { id = result.InvoiceId, rowVersion = result.RowVersion });
    }
}

public sealed class PurchaseInvoiceGridRow
{
    public Guid Id { get; init; }
    public int LineNumber { get; init; }
    public string OriginalDescription { get; init; } = "";
    public decimal PackageCount { get; init; }
    public decimal NetWeight { get; init; }
    public decimal GrossWeight { get; init; }
    public decimal UnitPriceUSD { get; init; }
    public decimal GoodsAmountUSD { get; init; }
    public string? ContainerNumber { get; init; }
    public string? BillOfLading { get; init; }
}
