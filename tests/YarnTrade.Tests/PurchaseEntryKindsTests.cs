using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Controllers;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Services;
using static YarnTrade.Api.Controllers.YarnPurchasePhaseOneController;

namespace YarnTrade.Tests;

[Collection("Restored purchase database")]
public sealed class PurchaseEntryKindsTests
{
    private sealed class VerifiedPurchaseDatabaseFactAttribute : FactAttribute
    {
        public VerifiedPurchaseDatabaseFactAttribute()
        {
            if (!SecurityBaselineTests.IsolatedPurchaseTests && Environment.GetEnvironmentVariable("YARN_ENTRY_DRAFT_SQL_TEST") != "1")
                Skip = "Requires the verified local purchase restore.";
        }
    }

    [VerifiedPurchaseDatabaseFact]
    public async Task Purchase_kind_controls_invoice_series_supplier_contract_and_brand()
    {
        const string connection = "Server=.;Database=YarnTrade_LocalPurchaseRestore_ac221c709d;Trusted_Connection=True;TrustServerCertificate=True";
        await using var fixture = await SecurityBaselineTests.PurchaseFixtureAsync();
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseSqlServer(fixture?.Connection ?? connection).Options);
        Assert.Equal(fixture?.Id ?? Guid.Parse("477634b1-6254-44ce-9656-0A9CE6D36C86"), await db.Database.SqlQuery<Guid>(
            $"SELECT database_guid AS Value FROM sys.database_recovery_status WHERE database_id=DB_ID()").SingleAsync());
        await using var rollback = await db.Database.BeginTransactionAsync();
        var runtime = new YarnPurchaseRuntime(true, true);
        var controller = new YarnPurchasePhaseOneController(db, new PostingService(db, null!, null!, runtime), runtime)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.Role, "Administrator")], "test"))
                }
            }
        };
        var wrongCode = await controller.DefinePartnerPurchaseAccount(new("889"), default);
        Assert.IsType<BadRequestResult>(wrongCode);
        var setup = Assert.IsType<OkObjectResult>(await controller.DefinePartnerPurchaseAccount(new("888"), default));
        var repeated = Assert.IsType<OkObjectResult>(await controller.DefinePartnerPurchaseAccount(new("888"), default));
        var supplier = JsonSerializer.SerializeToElement(setup.Value).GetProperty("Id").GetGuid();
        Assert.Equal(supplier, JsonSerializer.SerializeToElement(repeated.Value).GetProperty("Id").GetGuid());
        var account = await db.Persons.SingleAsync(p => p.Id == supplier);
        Assert.Equal("888", account.PersonCode);
        Assert.Equal("888", (await db.Brands.SingleAsync(b => b.Id == account.DefaultBrandId)).BrandCode);

        async Task<string> Reserve(string kind)
        {
            var response = Assert.IsType<OkObjectResult>(await controller.ReserveInvoiceNumber(default, kind));
            return JsonSerializer.SerializeToElement(response.Value).GetProperty("number").GetString()!;
        }

        var free = await Reserve("free");
        var partner = await Reserve("partner");
        Assert.Matches(@"^K\d+$", await Reserve("partnership"));
        Assert.Matches(@"^KF\d+$", free);
        Assert.Matches(@"^KP\d+$", partner);
        Assert.NotEqual(free, partner);
        var yarn = await db.YarnItems.Where(y => y.IsActive).Select(y => y.Id).FirstAsync();
        var line = new DraftPurchaseLine(yarn, 100, 110, 0, 20);
        var date = DateOnly.FromDateTime(DateTime.Today);
        Assert.IsType<BadRequestObjectResult>(await controller.CreateDraft(
            new(partner, null, "120", date, supplier, null, null, [line], null, null, "free"), default));
        Assert.IsType<BadRequestObjectResult>(await controller.CreateDraft(
            new(partner, null, "120", date, supplier, null, Guid.NewGuid(), [line], null, null, "partner"), default));
        var result = Assert.IsType<OkObjectResult>(await controller.CreateDraft(
            new(partner, null, "120", date, supplier, null, null, [line], null, null, "partner"), default));
        var invoiceId = JsonSerializer.SerializeToElement(result.Value).GetProperty("Id").GetGuid();
        var invoice = await db.PurchaseInvoices.SingleAsync(p => p.Id == invoiceId);
        Assert.Equal(account.DefaultBrandId, invoice.BrandId);
        Assert.Null(invoice.BusinessContractVersionId);
        Assert.IsType<NotFoundResult>(await controller.PurchaseFormPage(invoiceId, default, single: true, kind: "free"));
        Assert.IsType<OkObjectResult>(await controller.PurchaseFormPage(invoiceId, default, single: true, kind: "partner"));
        Assert.IsType<OkObjectResult>(await controller.PurchaseDirectory(new WarehouseGridRequest(), default, kind: "partner"));
        var legacy = new PurchasesController(db, new PostingService(db, null!, null!, runtime), null!);
        Assert.IsType<ConflictObjectResult>((await legacy.Create(new PurchaseInvoice { InternalNumber = partner }, default)).Result);
    }
}
