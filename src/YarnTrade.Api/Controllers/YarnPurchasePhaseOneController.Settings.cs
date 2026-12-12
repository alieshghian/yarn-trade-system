using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;
using System.Text.Json;

namespace YarnTrade.Api.Controllers;

public sealed partial class YarnPurchasePhaseOneController
{
    private const string RequirePurchaseOrderKey = "YarnPurchase.RequireOrder";
    private const string PackageWeightsKey = "YarnPurchase.PackageWeights";
    private const string MixedTransportKey = "YarnPurchase.AllowMixedTransport";
    private static readonly DateOnly PurchaseSettingsDate = new(2000, 1, 1);

    [HttpGet("form-settings"), RequirePermission("commerce.view"), RequirePermission("purchases.view")]
    public async Task<IActionResult> ReadFormSettings(CancellationToken ct) =>
        !Enabled || !runtime.Restored ? NotFound() : Ok(new PurchaseFormSettings(await IsPurchaseOrderRequired(ct), await ReadPackageWeights(ct),
            await db.SystemSettings.AsNoTracking().AnyAsync(x => x.Key == FreightTaxSettingKey && x.ValidFrom == PurchaseSettingsDate && x.Value == "true", ct),
            await AllowMixedTransport(ct)));

    [HttpPut("form-settings"), RequirePermission("settings.edit")]
    public async Task<IActionResult> SaveFormSettings(PurchaseFormSettings input, CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        if (input.PackageWeights is { } limits && !new[] {limits.Sack, limits.Carton, limits.Pallet}
            .All(limit => limit is { Min: > 0 } && limit.Max >= limit.Min && limit.Max <= 100_000))
            return BadRequest("Invalid package weight range.");
        return await InTransaction(async () =>
        {
            var setting = await PurchaseOrderSetting().SingleOrDefaultAsync(ct);
            if (setting is null)
                db.SystemSettings.Add(new SystemSetting { Key = RequirePurchaseOrderKey, ValidFrom = PurchaseSettingsDate, Value = input.RequireOrder ? "true" : "false" });
            else setting.Value = input.RequireOrder ? "true" : "false";
            if (input.PackageWeights is { } weights)
            {
                var weightSetting = await db.SystemSettings.SingleOrDefaultAsync(x => x.Key == PackageWeightsKey && x.ValidFrom == PurchaseSettingsDate, ct);
                var serialized = JsonSerializer.Serialize(weights);
                if (weightSetting is null)
                    db.SystemSettings.Add(new SystemSetting { Key = PackageWeightsKey, ValidFrom = PurchaseSettingsDate, Value = serialized });
                else weightSetting.Value = serialized;
            }
            if (input.FobWithTax is bool withTax)
            {
                var taxSetting = await db.SystemSettings.SingleOrDefaultAsync(x => x.Key == FreightTaxSettingKey && x.ValidFrom == PurchaseSettingsDate, ct);
                var value = withTax ? "true" : "false";
                if (taxSetting is null)
                    db.SystemSettings.Add(new SystemSetting { Key = FreightTaxSettingKey, ValidFrom = PurchaseSettingsDate, Value = value });
                else taxSetting.Value = value;
            }
            if (input.AllowMixedTransport is bool allowMixed)
            {
                var transportSetting = await db.SystemSettings.SingleOrDefaultAsync(x => x.Key == MixedTransportKey && x.ValidFrom == PurchaseSettingsDate, ct);
                var value = allowMixed ? "true" : "false";
                if (transportSetting is null)
                    db.SystemSettings.Add(new SystemSetting { Key = MixedTransportKey, ValidFrom = PurchaseSettingsDate, Value = value });
                else transportSetting.Value = value;
            }
            await db.SaveChangesAsync(ct);
            return Ok(input);
        }, ct);
    }

    private IQueryable<SystemSetting> PurchaseOrderSetting() => db.SystemSettings.Where(x =>
        x.Key == RequirePurchaseOrderKey && x.ValidFrom == PurchaseSettingsDate);

    private async Task<bool> IsPurchaseOrderRequired(CancellationToken ct) =>
        !runtime.Restored || await PurchaseOrderSetting().Select(x => x.Value).SingleOrDefaultAsync(ct) != "false";

    private async Task<bool> AllowMixedTransport(CancellationToken ct) =>
        !runtime.Restored || await db.SystemSettings.AsNoTracking().AnyAsync(x =>
            x.Key == MixedTransportKey && x.ValidFrom == PurchaseSettingsDate && x.Value == "true", ct);

    private ConflictObjectResult MixedTransportConflict() => Conflict(new {
        code = "PURCHASE_MIXED_TRANSPORT", error = "برای حمل دریایی، زمینی و ریلی سند جدا ثبت کنید. ترکیب روش‌های حمل در تنظیمات خرید غیرفعال است."
    });

    private async Task<PackageWeights> ReadPackageWeights(CancellationToken ct)
    {
        var stored = await db.SystemSettings.AsNoTracking().Where(x => x.Key == PackageWeightsKey && x.ValidFrom == PurchaseSettingsDate)
            .Select(x => x.Value).SingleOrDefaultAsync(ct);
        return (stored == null ? null : JsonSerializer.Deserialize<PackageWeights>(stored)) ?? new(new(20, 40), new(20, 40), new(500, 1000));
    }

    public sealed record PackageWeight(decimal Min, decimal Max);
    public sealed record PackageWeights(PackageWeight Sack, PackageWeight Carton, PackageWeight Pallet);
    public sealed record PurchaseFormSettings([property: System.Text.Json.Serialization.JsonRequired] bool RequireOrder,
        PackageWeights? PackageWeights = null, bool? FobWithTax = null, bool? AllowMixedTransport = null);

    [HttpPost("reserve-invoice-number"), RequirePermission("commerce.edit"), RequirePermission("purchases.create")]
    public async Task<IActionResult> ReserveInvoiceNumber(CancellationToken ct, string? kind = null)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        var prefix = EntryNumberPrefix(kind);
        if (prefix is null) return BadRequest();
        return await InTransaction(async () =>
        {
            if (kind == "partner")
            {
                if (await ReadPartnerPurchaseAccount(ct) is not { } account)
                    return Conflict(new { error = "ابتدا حساب خرید از شریک و برند ۸۸۸ را تعریف کنید." });
                return Ok(new { number = await NextPurchaseInvoiceNumber(ct, prefix), supplierId = account.Supplier.Id,
                    supplierName = account.Brand.BrandName, supplierCode = account.Supplier.PersonCode });
            }
            return Ok(new {number = await NextPurchaseInvoiceNumber(ct, prefix)});
        }, ct);
    }

    private async Task<string> NextPurchaseInvoiceNumber(CancellationToken ct, string prefix = "K")
    {
            var counter = prefix == "K" ? "YarnPurchase.InvoiceNumber" : "YarnPurchase.InvoiceNumber." + prefix;
            await db.Database.ExecuteSqlRawAsync("""
                DECLARE @result int;
                EXEC @result = sys.sp_getapplock @Resource='YarnPurchase.InvoiceNumber', @LockMode='Exclusive', @LockOwner='Transaction', @LockTimeout=10000;
                IF @result < 0 THROW 51000, 'Could not reserve a purchase invoice number.', 1;
                """, ct);
            var setting = await db.SystemSettings.SingleOrDefaultAsync(x => x.Key == counter && x.ValidFrom == PurchaseSettingsDate, ct);
            var pattern = prefix + "[0-9]%";
            var saved = await db.Database.SqlQuery<long>($"""
                SELECT COALESCE(MAX(TRY_CONVERT(bigint, SUBSTRING(InternalNumber, {prefix.Length + 1}, 32))), 1000) AS Value
                FROM dbo.PurchaseInvoices WHERE InternalNumber LIKE {pattern}
                """).SingleAsync(ct);
            var last = setting is not null && long.TryParse(setting.Value, out var reserved) ? reserved : 1000;
            var next = checked(Math.Max(1000, Math.Max(saved, last)) + 1);
            if (setting is null)
                db.SystemSettings.Add(new SystemSetting { Key = counter, ValidFrom = PurchaseSettingsDate, Value = next.ToString(System.Globalization.CultureInfo.InvariantCulture) });
            else setting.Value = next.ToString(System.Globalization.CultureInfo.InvariantCulture);
            await db.SaveChangesAsync(ct);
            return FormattableString.Invariant($"{prefix}{next}");
    }

    [HttpGet("invoice-price-suggestion"), RequirePermission("commerce.view"), RequirePermission("purchases.view")]
    public async Task<IActionResult> InvoicePriceSuggestion(Guid yarnId, DateOnly invoiceDate, string? color, CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        if (yarnId == Guid.Empty || invoiceDate.Year < 2) return BadRequest();
        var term = color?.Trim() ?? "";
        var minimumDate = invoiceDate.AddMonths(-1);
        var candidates = await db.Database.SqlQuery<PriceSuggestion>($"""
            SELECT TOP (1) p.UnitPriceCny, CAST(CASE WHEN {term} <> '' AND i.OriginalSpecification = {term} THEN 1 ELSE 0 END AS bit) AS ExactColor
            FROM dbo.PurchaseInvoiceItems i
            JOIN dbo.PurchaseInvoices invoice ON i.PurchaseInvoiceId = invoice.Id
            JOIN dbo.YarnPurchaseDraftLinePrices p ON i.Id = p.InvoiceLineId
            WHERE i.YarnItemId = {yarnId} AND invoice.InvoiceDate BETWEEN {minimumDate} AND {invoiceDate} AND p.UnitPriceCny > 0
            ORDER BY ExactColor DESC, invoice.InvoiceDate DESC, invoice.CreatedAtUtc DESC, i.LineNumber DESC, i.Id
            """).ToListAsync(ct);
        var price = candidates.FirstOrDefault();
        return Ok(price is null ? null : new { price = Exact(price.UnitPriceCny), price.ExactColor });
    }

    private sealed record PriceSuggestion(decimal UnitPriceCny, bool ExactColor);

    private async Task<string?> ValidatePackageWeights(IEnumerable<(string? Packaging, decimal NetWeight, int PackageCount)> rows, CancellationToken ct)
    {
        var candidates = rows.Select((row, index) => (row.Packaging, row.NetWeight, row.PackageCount, Number: index + 1))
            .Where(row => row.Packaging is "SACK" or "CARTON" or "PALLET").ToArray();
        if (!runtime.Restored || candidates.Length == 0) return null;
        var weights = await ReadPackageWeights(ct);
        foreach (var row in candidates)
        {
            var range = row.Packaging == "SACK" ? weights.Sack : row.Packaging == "CARTON" ? weights.Carton : weights.Pallet;
            if (row.PackageCount <= 0 || row.NetWeight < range.Min * row.PackageCount || row.NetWeight > range.Max * row.PackageCount)
                return $"ردیف {row.Number}: وزن خالص هر بسته باید {range.Min:g} تا {range.Max:g} کیلوگرم باشد.";
        }
        return null;
    }

    [HttpGet("invoice-orders"), RequirePermission("commerce.view"), RequirePermission("purchaseOrders.view")]
    public async Task<IActionResult> InvoiceOrders(Guid yarnId, Guid supplierId, string? q, bool exact = false,
        int page = 1, CancellationToken ct = default)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        if (yarnId == Guid.Empty || supplierId == Guid.Empty) return BadRequest();
        var term = q?.Trim() ?? "";
        var orders = from order in db.PurchaseOrders.AsNoTracking()
                     where order.Status == PurchaseOrderStatus.InCommerce
                         && order.Items.Any(item => item.YarnItemId == yarnId && item.Unit == "KG")
                     join person in db.Persons.AsNoTracking() on order.PreferredSupplierId equals (Guid?)person.Id into suppliers
                     from supplier in suppliers.DefaultIfEmpty()
                     let name = supplier == null ? "" : supplier.DisplayName
                     where exact ? order.OrderNumber == term : term == "" || order.OrderNumber.Contains(term) || name.Contains(term)
                     select new
                     {
                         id = order.OrderNumber, code = order.OrderNumber, name, recordId = order.Id,
                         disabled = order.PreferredSupplierId != supplierId || db.PurchaseInvoices.Any(invoice => invoice.PurchaseOrderId == order.Id)
                     };
        page = Math.Clamp(page, 1, 100000);
        const int size = 40;
        var total = await orders.CountAsync(ct);
        var items = await orders.OrderBy(order => order.disabled).ThenBy(order => order.code).ThenBy(order => order.recordId)
            .Skip((page - 1) * size).Take(size).ToArrayAsync(ct);
        return Ok(new { items, total });
    }
}
