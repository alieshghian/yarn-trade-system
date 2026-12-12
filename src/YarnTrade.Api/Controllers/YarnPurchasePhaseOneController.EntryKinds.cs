using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

public sealed partial class YarnPurchasePhaseOneController
{
    private const string PartnerPurchaseAccountKey = "YarnPurchase.PartnerSupplierAccount";
    private const string PartnerPurchaseBrandCode = "888";

    private static string? EntryNumberPrefix(string? kind) => kind switch
    {
        null or "partnership" => "K",
        "partner" => "KP",
        "free" => "KF",
        _ => null
    };

    internal static bool IsIndependentEntryNumber(string? number) =>
        number is { Length: > 2 } && (number.StartsWith("KP", StringComparison.OrdinalIgnoreCase) || number.StartsWith("KF", StringComparison.OrdinalIgnoreCase))
        && number[2..].All(char.IsAsciiDigit);

    private async Task<(Person Supplier, Guid ParentId, Brand Brand)?> ReadPartnerPurchaseAccount(CancellationToken ct)
    {
        var link = await db.SystemSettings.AsNoTracking().Where(x => x.Key == PartnerPurchaseAccountKey && x.ValidFrom == PurchaseSettingsDate)
            .Select(x => x.Value).SingleOrDefaultAsync(ct);
        var ids = link?.Split('/');
        if (ids is not { Length: 2 } || !Guid.TryParse(ids[0], out var parentId) || !Guid.TryParse(ids[1], out var supplierId))
            return null;
        var supplier = await db.Persons.AsNoTracking().SingleOrDefaultAsync(x => x.Id == supplierId && x.IsActive, ct);
        if (supplier?.DefaultBrandId is not Guid brandId ||
            !await db.BusinessContractVersions.AnyAsync(x => x.PartnerPersonId == parentId, ct))
            return null;
        var brand = await db.Brands.AsNoTracking().SingleOrDefaultAsync(x => x.Id == brandId && x.BrandCode == PartnerPurchaseBrandCode, ct);
        return brand is null ? null : (supplier, parentId, brand);
    }

    [HttpPost("partner-purchase-account"), RequirePermission("settings.edit")]
    public async Task<IActionResult> DefinePartnerPurchaseAccount([FromBody] PartnerPurchaseAccountInput input, CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        if (!User.IsInRole("Administrator")) return Forbid();
        var code = input.Code?.Trim();
        if (code != "888") return BadRequest();
        return await InTransaction(async () =>
        {
            if (await ReadPartnerPurchaseAccount(ct) is { } existing)
                return existing.Supplier.PersonCode == code ? Ok(new { existing.Supplier.Id, code })
                    : Conflict(new { error = "برای خرید از شریک قبلاً حسابی با کد دیگری تعریف شده است." });
            if (await db.SystemSettings.AnyAsync(x => x.Key == PartnerPurchaseAccountKey && x.ValidFrom == PurchaseSettingsDate, ct)
                || await db.Persons.AnyAsync(x => x.PersonCode == code || x.AccountingCode == code, ct))
                return Conflict(new { error = "کد حساب خرید یا ارتباط آن قبلاً ثبت شده و باید بررسی شود." });
            var parentIds = await db.BusinessContractVersions.Where(x => x.PartnerPersonId.HasValue)
                .Select(x => x.PartnerPersonId!.Value).Distinct().Take(2).ToListAsync(ct);
            if (parentIds.Count != 1 || !await db.Persons.AnyAsync(x => x.Id == parentIds[0] && x.IsActive, ct))
                return Conflict(new { error = "شریک اصلی در قراردادهای سیستم به‌صورت یکتا مشخص نیست." });
            var brand = await db.Brands.SingleOrDefaultAsync(x => x.BrandCode == PartnerPurchaseBrandCode, ct);
            if (brand is null)
            {
                brand = new Brand { Id = Guid.NewGuid(), BrandCode = PartnerPurchaseBrandCode, BrandName = PartnerPurchaseBrandCode };
                db.Brands.Add(brand);
            }
            var supplier = new Person
            {
                Id = Guid.NewGuid(), PersonCode = code, AccountingCode = code, DisplayName = code,
                PersonType = PersonType.Company, DefaultBrandId = brand.Id,
                BrandLinks = [new PersonBrand { BrandId = brand.Id }],
                Roles = [new PersonRole { Role = "ForeignSupplier" }]
            };
            db.Persons.Add(supplier);
            db.SystemSettings.Add(new SystemSetting { Key = PartnerPurchaseAccountKey, ValidFrom = PurchaseSettingsDate, Value = $"{parentIds[0]:D}/{supplier.Id:D}" });
            await db.SaveChangesAsync(ct);
            return Ok(new { supplier.Id, code });
        }, ct);
    }

    public sealed record PartnerPurchaseAccountInput(string? Code);
}
