using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

public sealed partial class YarnPurchasePhaseOneController
{
    [HttpGet("contracts"), RequirePermission("commerce.view"), RequirePermission("purchases.view")]
    public async Task<IActionResult> DraftContracts(CancellationToken ct)
    {
        if (!Enabled) return NotFound();
        var rows = await db.BusinessContractVersions.AsNoTracking().Where(x => x.PartnerPersonId.HasValue)
            .OrderByDescending(x => x.EffectiveFrom).ThenByDescending(x => x.VersionNumber).Take(100)
            .Select(x => new { x.Id, x.ContractName, x.VersionNumber, x.EffectiveFrom }).ToListAsync(ct);
        return Ok(rows);
    }

    [HttpPost("drafts"), RequirePermission("commerce.edit"), RequirePermission("purchases.create")]
    public async Task<IActionResult> CreateDraft(PurchaseDraft request, CancellationToken ct)
    {
        if (!Enabled) return NotFound();
        var number = Normalize(request.InternalNumber);
        var prefix = EntryNumberPrefix(request.Kind);
        var independent = request.Kind is "partner" or "free";
        if (prefix is null || request.Kind is not null && (!runtime.Restored ||
            !number.StartsWith(prefix, StringComparison.Ordinal) || number.Length <= prefix.Length ||
            !number[prefix.Length..].All(char.IsAsciiDigit)) ||
            independent != IsIndependentEntryNumber(number) || independent && request.ContractId.HasValue)
            return BadRequest(new { error = "شماره و نوع فاکتور خرید با هم مطابقت ندارند." });
        if (number.Length is 0 or > 40 || request.ExternalInvoiceNumber?.Length > 120 || request.PaymentTerms?.Length > 250
            || !ValidHeader(request.SupplierDispatchReference, request.Payer) || request.InvoiceDate == default
            || request.InvoiceDate > DateOnly.FromDateTime(DateTime.Today) || request.Items is not { Count: > 0 and <= 200 }
            || request.Items.Any(x => x is null || x.YarnItemId == Guid.Empty || x.NetWeight <= 0
                || x.GrossWeight <= x.NetWeight || x.PackageCount < 0 || !FitsPrecision(x.NetWeight) || !FitsPrecision(x.GrossWeight)
                || !ValidDraftPrice(x.UnitPriceCny, x.NetWeight)))
            return BadRequest(new { error = "تاریخ، شماره، وزن خالص و ناخالص یا تعداد اقلام معتبر نیست." });
        var totalNet = request.Items.Sum(x => x.NetWeight);
        var totalGross = request.Items.Sum(x => x.GrossWeight);
        var totalPackages = request.Items.Sum(x => (long)x.PackageCount);
        if (!FitsPrecision(totalNet) || !FitsPrecision(totalGross) || totalPackages > int.MaxValue) return BadRequest();

        return await InTransaction(async () =>
        {
            var packageIssue = await ValidatePackageWeights(request.Items.Select(x => (x.Packaging, x.NetWeight, x.PackageCount)), ct);
            if (packageIssue is not null) return BadRequest(new { error = packageIssue });
            if (request.PurchaseOrderId is null && await IsPurchaseOrderRequired(ct))
                return BadRequest(new { error = "شمارهٔ سفارش خرید الزامی است." });
            PurchaseOrder? order = null;
            if (request.PurchaseOrderId is Guid orderId)
            {
                order = await db.PurchaseOrders.FromSqlInterpolated($"""
                    SELECT * FROM dbo.PurchaseOrders WITH (UPDLOCK,HOLDLOCK) WHERE Id = {orderId}
                    """).AsNoTracking().SingleOrDefaultAsync(ct);
                if (order is null || order.Status != PurchaseOrderStatus.InCommerce || request.SupplierId == Guid.Empty
                    || order.PreferredSupplierId != request.SupplierId)
                    return Conflict(new { error = "سفارش در عملیات خرید نیست یا تأمین‌کنندهٔ آن مطابقت ندارد." });
            }
            else if (!await db.Persons.AnyAsync(x => x.Id == request.SupplierId && x.IsActive, ct))
                return BadRequest(new { error = "تأمین‌کنندهٔ معتبر را انتخاب کنید." });
            if (await db.PurchaseInvoices.AnyAsync(x => x.InternalNumber == number
                || (request.PurchaseOrderId != null && x.PurchaseOrderId == request.PurchaseOrderId), ct))
                return Conflict(new { error = "سفارش یا شمارهٔ فاکتور قبلاً ثبت شده است." });
            if (!independent && !await db.BusinessContractVersions.AnyAsync(x => x.Id == request.ContractId && x.PartnerPersonId.HasValue
                && x.EffectiveFrom <= request.InvoiceDate, ct))
                return BadRequest(new { error = "نسخهٔ قرارداد برای تاریخ فاکتور معتبر نیست." });
            var account = request.Kind is not null ? await ReadPartnerPurchaseAccount(ct) : null;
            if (request.Kind == "partner" && (account is null || account.Value.Supplier.Id != request.SupplierId))
                return BadRequest(new { error = "فروشندهٔ این نوع خرید باید حساب تعریف‌شدهٔ خرید از شریک باشد." });
            if (request.Kind is "partnership" or "free" &&
                ((account is { } purchaseAccount && purchaseAccount.Supplier.Id == request.SupplierId) ||
                 await db.BusinessContractVersions.AnyAsync(x => x.PartnerPersonId == request.SupplierId, ct)))
                return BadRequest(new { error = "برای خرید از شریک، مسیر ثبت خرید از شریک را انتخاب کنید." });
            var requestedYarns = request.Items.Select(x => x.YarnItemId).Distinct().ToArray();
            var yarns = await db.YarnItems.AsNoTracking().Where(x => x.IsActive && requestedYarns.Contains(x.Id))
                .ToDictionaryAsync(x => x.Id, x => x.ComprehensiveName ?? x.NameFa ?? x.Code, ct);
            if (yarns.Count != requestedYarns.Length)
                return BadRequest(new { error = "اقلام فاکتور باید از نخ‌های فعال باشند." });
            if (order is not null)
            {
                var orderedYarns = await db.PurchaseOrderItems.AsNoTracking().Where(x => x.PurchaseOrderId == order.Id && x.Unit == "KG")
                    .Select(x => x.YarnItemId).Distinct().ToListAsync(ct);
                if (requestedYarns.Except(orderedYarns).Any())
                    return BadRequest(new { error = "اقلام فاکتور باید از نخ‌های فعال سفارش باشند." });
            }
            var colors = await ReadInvoiceYarnColors(request.Items.Select(x => (x.YarnItemId, x.YarnColorId)), ct);
            if (colors is null) return BadRequest(new { code = "PURCHASE_YARN_COLOR_MISMATCH" });

            var invoice = new PurchaseInvoice
            {
                InternalNumber = number, InvoiceDate = request.InvoiceDate, SupplierId = request.SupplierId,
                ExternalInvoiceNumber = request.ExternalInvoiceNumber?.Trim(), PaymentTerms = request.PaymentTerms?.Trim(),
                Currency = Currency.CNY, Status = DocumentStatus.Draft, BusinessContractVersionId = request.ContractId,
                BrandId = request.Kind == "partner" ? account?.Brand.Id : null,
                PurchaseOrderId = order?.Id, OrderNumber = order?.OrderNumber, TotalNetWeight = totalNet,
                TotalGrossWeight = totalGross, TotalPackages = (int)totalPackages,
                Items = request.Items.Select((x, index) => new PurchaseInvoiceItem
                {
                    LineNumber = index + 1, YarnItemId = x.YarnItemId, OriginalDescription = yarns[x.YarnItemId],
                    Unit = "KG", NetWeight = x.NetWeight, GrossWeight = x.GrossWeight, PackageCount = x.PackageCount,
                    OriginalSpecification = x.YarnColorId is Guid color ? colors[color].Value : null,
                    YarnColorId = x.YarnColorId
                }).ToList()
            };
            db.PurchaseInvoices.Add(invoice);
            await db.SaveChangesAsync(ct);
            foreach (var item in invoice.Items.OrderBy(item => item.LineNumber))
                if (request.Items[item.LineNumber - 1].UnitPriceCny is decimal price) await WriteDraftPrice(item.Id, price, ct);
            await WriteHeader(invoice.Id, request.SupplierDispatchReference, independent ? BuyerFreightPayer : request.Payer, ct);
            return Ok(new CreatedDraft(invoice.Id));
        }, ct);
    }

    public sealed record PurchaseDraft(string InternalNumber, string? ExternalInvoiceNumber, string? PaymentTerms, DateOnly InvoiceDate, Guid SupplierId,
        Guid? PurchaseOrderId, Guid? ContractId, IReadOnlyList<DraftPurchaseLine> Items, string? SupplierDispatchReference, string? Payer,
        string? Kind = null);
    public sealed record DraftPurchaseLine(Guid YarnItemId, decimal NetWeight, decimal GrossWeight, int PackageCount, decimal? UnitPriceCny = null, Guid? YarnColorId = null, string? Packaging = null);
    private sealed record CreatedDraft(Guid Id);
}
