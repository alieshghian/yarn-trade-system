
using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Controllers;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;

namespace YarnTrade.Tests;

public sealed class PurchaseOrderWorkflowTests
{
    [Fact]
    public async Task TypedOrdersLockPartnerGenerateNumbersAndPreserveIdentityDuringFollowUp()
    {
        var options = new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
        await using var db = new AppDbContext(options);
        var date = new DateOnly(2026, 12, 11);
        var yarn = new YarnItem { Code = "1010", NameFa = "نخ", NameEn = "Yarn", IsActive = true };
        var partner = new Person { PersonCode = "888", DisplayName = "Partner", IsActive = true };
        var seller = new Person { PersonCode = "101", DisplayName = "Independent supplier", IsActive = true };
        var partnerBrand = new Brand { BrandCode = "888", BrandName = "Partner" };
        partner.DefaultBrandId = partnerBrand.Id;
        db.AddRange(yarn, partner, seller, partnerBrand,
            new BusinessContractVersion { PartnerPersonId = partner.Id, ContractName = "Partnership", EffectiveFrom = date, CostResponsibilitiesJson = "{}", PartnerEntitlementCreatedWhen = "Posting", CashSaleClaimPayableWhen = "Collection", CreditSaleClaimPayableWhen = "Collection" },
            new SystemSetting { Key = "YarnPurchase.PartnerSupplierAccount", ValidFrom = new DateOnly(2000, 1, 1), Value = $"{partner.Id}/{partner.Id}" });
        await db.SaveChangesAsync();
        var actor = Guid.NewGuid();
        var controller = new PurchaseOrdersController(db)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, actor.ToString())], "test"))
                }
            }
        };

        PurchaseOrderInput Input(PurchaseOrderKind kind, Guid supplier) => new()
        {
            Kind = kind, OrderNumber = "CLIENT-NUMBER", OrderDate = date, PreferredSupplierId = supplier,
            Items = [new() { YarnItemId = yarn.Id, Quantity = 500 }]
        };

        Assert.IsType<BadRequestObjectResult>((await controller.Create(Input(PurchaseOrderKind.Partner, seller.Id), default)).Result);
        foreach (var kind in Enum.GetValues<PurchaseOrderKind>())
        {
            var supplier = kind == PurchaseOrderKind.Partner ? partner.Id : seller.Id;
            var result = Assert.IsType<CreatedAtActionResult>((await controller.Create(Input(kind, supplier), default)).Result);
            var order = Assert.IsType<PurchaseOrderView>(result.Value);
            Assert.Equal(kind, order.Kind);
            Assert.Equal(supplier, order.PreferredSupplierId);
            Assert.Matches("^POR-2026-[A-F0-9]{16}$", order.OrderNumber);
        }

        var entity = await db.PurchaseOrders.Include(x => x.Items).SingleAsync(x => x.Kind == PurchaseOrderKind.Free);
        var itemId = entity.Items.Single().Id;
        var orderNumber = entity.OrderNumber;
        entity.RowVersion = [1, 2, 3, 4, 5, 6, 7, 8];
        await db.SaveChangesAsync();
        var version = Convert.ToBase64String(entity.RowVersion);
        var convert = new PurchaseOrderFollowUpInput(PurchaseOrderKind.Partner, false, true, date.AddDays(10), "PRO-42", date.AddDays(1),
            new() { [itemId] = 2.5m });
        Assert.IsType<BadRequestObjectResult>((await controller.FollowUp(entity.Id, convert, version, default)).Result);
        var update = Assert.IsType<OkObjectResult>((await controller.FollowUp(entity.Id, convert with { ConfirmPartnerSupplier = true }, version, default)).Result);
        var saved = Assert.IsType<PurchaseOrderView>(update.Value);
        Assert.Equal(orderNumber, saved.OrderNumber);
        Assert.Equal(entity.Id, saved.Id);
        Assert.Equal(itemId, saved.Items.Single().Id);
        Assert.Equal(partner.Id, saved.PreferredSupplierId);
        Assert.Equal(date.AddDays(10), saved.PromisedDeliveryDate);
        Assert.Equal("PRO-42", saved.ProformaNumber);
        Assert.Equal(1250m, saved.Items.Single().EstimatedAmount);
        Assert.Single(await db.AuditLogs.Where(x => x.Action == "PurchaseOrderKindChanged" && x.EntityId == entity.Id.ToString()).ToListAsync());

        var filtered = await controller.List(null, kind: PurchaseOrderKind.Partner, from: date, to: date);
        var rows = System.Text.Json.JsonSerializer.SerializeToElement(filtered, new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web));
        Assert.Equal(2, rows.GetProperty("total").GetInt32());
        entity.Status = PurchaseOrderStatus.Completed;
        await db.SaveChangesAsync();
        Assert.IsType<ConflictObjectResult>((await controller.FollowUp(entity.Id, convert with { Kind = PurchaseOrderKind.Free }, version, default)).Result);
    }
}

