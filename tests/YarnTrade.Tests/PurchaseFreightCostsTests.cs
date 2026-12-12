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
public sealed class PurchaseFreightCostsTests
{
    private sealed class VerifiedPurchaseRestoreFactAttribute : FactAttribute
    {
        public VerifiedPurchaseRestoreFactAttribute()
        {
            if (!SecurityBaselineTests.IsolatedPurchaseTests && Environment.GetEnvironmentVariable("YARN_FREIGHT_SQL_TEST") != "1")
                Skip = "Requires the verified local purchase restore and freight cost schema.";
        }
    }

    [VerifiedPurchaseRestoreFact]
    public Task Costs_keep_their_scope_historical_rate_and_payer_through_booking() => BookFreightWithCosts(Currency.USD);

    [VerifiedPurchaseRestoreFact]
    public Task Cny_freight_shares_are_converted_at_the_final_booking_rate() => BookFreightWithCosts(Currency.CNY);

    private static async Task BookFreightWithCosts(Currency currency)
    {
        const string connection = "Server=.;Database=YarnTrade_LocalPurchaseRestore_ac221c709d;Trusted_Connection=True;TrustServerCertificate=True";
        await using var fixture = await SecurityBaselineTests.PurchaseFixtureAsync();
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseSqlServer(fixture?.Connection ?? connection).Options);
        Assert.Equal(fixture?.Id ?? Guid.Parse("477634b1-6254-44ce-9656-0a9ce6d36c86"), await db.Database.SqlQuery<Guid>(
            $"SELECT database_guid AS Value FROM sys.database_recovery_status WHERE database_id=DB_ID()").SingleAsync());
        await using var transaction = await db.Database.BeginTransactionAsync();
        var runtime = new YarnPurchaseRuntime(true, true);
        var actor = await db.Users.Select(x => x.Id).FirstAsync();
        var controller = new YarnPurchasePhaseOneController(db, new PostingService(db, null!, null!, runtime), runtime)
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, actor.ToString())]))
            } }
        };
        var date = new DateOnly(2024, 3, 20);
        var tag = "FOB-" + Guid.NewGuid().ToString("N")[..12];
        var suppliers = await db.Persons.Where(x => x.IsActive).Select(x => x.Id).Take(2).ToArrayAsync();
        var yarn = await db.YarnItems.Where(x => x.IsActive).Select(x => x.Id).FirstAsync();
        var buyer = Guid.NewGuid();
        var partner = Guid.NewGuid();
        db.Investors.AddRange(new Investor { Id = buyer, InvestorCode = tag + "-B", LegalName = "Test buyer" },
            new Investor { Id = partner, InvestorCode = tag + "-P", LegalName = "Test partner" });
        var contract = new BusinessContractVersion
        {
            ContractName = tag, VersionNumber = 1 + await db.BusinessContractVersions.MaxAsync(x => x.VersionNumber),
            EffectiveFrom = date, PrimaryInvestorId = buyer,
            PartnerInvestorId = partner, PartnerPersonId = suppliers[0],
            CostResponsibilitiesJson = JsonSerializer.Serialize(new CostResponsibilityInput[]
            {
                new("GoodsPurchase", 0, 100), new("InternationalFreight", 0, 100)
            }),
            PartnerEntitlementCreatedWhen = "OnTransactionPosting", CashSaleClaimPayableWhen = "OnCashCollection",
            CreditSaleClaimPayableWhen = "OnCollection"
        };
        db.BusinessContractVersions.Add(contract);
        var rate = await db.ExchangeRates.SingleOrDefaultAsync(x => x.RateDate == date &&
            x.FromCurrency == Currency.USD && x.ToCurrency == Currency.CNY);
        if (rate is null)
        {
            rate = new ExchangeRate { RateDate = date, FromCurrency = Currency.USD, ToCurrency = Currency.CNY };
            db.ExchangeRates.Add(rate);
        }
        rate.Rate = 7m;
        rate.IsFinal = true;
        var originalRate = rate.Rate;
        var invoices = suppliers.Select((supplier, index) => new PurchaseInvoice
        {
            InternalNumber = tag + index, InvoiceDate = date, SupplierId = supplier, Currency = Currency.CNY,
            BusinessContractVersionId = contract.Id, Status = DocumentStatus.Draft, TotalNetWeight = 10, TotalGrossWeight = 11,
            Items = [new PurchaseInvoiceItem { YarnItemId = yarn, LineNumber = 1, OriginalDescription = "Freight test",
                NetWeight = 10, GrossWeight = 11, Unit = "KG" }]
        }).ToArray();
        db.PurchaseInvoices.AddRange(invoices);
        await db.SaveChangesAsync();

        var bill = Guid.NewGuid();
        var container = Guid.NewGuid();
        Assert.IsType<OkObjectResult>(await controller.RegisterBill(new(bill, tag), default));
        var equipment = Json(Assert.IsType<OkObjectResult>(await controller.RegisterContainer(bill, new(container, tag, "40HC", 27000), default)));
        for (var index = 0; index < invoices.Length; index++)
        {
            var document = invoices[index];
            var allocated = Assert.IsType<OkObjectResult>(await controller.Allocate(container, new(Guid.NewGuid(), document.Items.Single().Id,
                document.RowVersion, equipment.GetProperty("RowVersion").GetBytesFromBase64(), 10, 0, 10, 11,
                index == 0 ? 30 : 20, null, null, null, "SACK"), default));
            equipment = Json(allocated).GetProperty("container");
        }

        var quote = Json(Assert.IsType<OkObjectResult>(await controller.FreightShares(invoices[0].Id, default)))[0];
        var shares = new FreightSharesInput(container, currency == Currency.CNY ? 8_000 : 1_000, currency, null,
            quote.GetProperty("Items").EnumerateArray().Select(x =>
                new FreightCargoShareInput(x.GetProperty("Id").GetGuid(), x.GetProperty("RowVersion").GetBytesFromBase64(), null)).ToArray(),
            currency == Currency.USD ? new(1_000, 0) : null, Individual: currency == Currency.CNY);
        var fobCny = decimal.Round(originalRate * 100, 6);
        var expenses = new FreightCostEdit[]
        {
            new("supplier", fobCny, Currency.CNY, false, null, null),
            new("container", 50, Currency.USD, false, "شریک چینی", null),
            new("bill", 250, Currency.USD, false, null, null)
        };
        var first = invoices[0];
        await db.Entry(first).ReloadAsync();
        var edit = new ApprovedPurchaseEdit(first.RowVersion, date, null, null, null, "خریدار",
            [new(first.Items.Single().Id, yarn, 10, 11, 0, 10)], [shares], [new(container, expenses)]);
        Assert.IsType<OkObjectResult>(await controller.SaveApprovedForm(first.Id, edit, default));
        rate.Rate = originalRate + 1m;
        await db.SaveChangesAsync();
        var persisted = Json(Assert.IsType<OkObjectResult>(await controller.FreightShares(first.Id, default)))[0];
        var supplierCost = persisted.GetProperty("Costs").EnumerateArray().Single(x => x.GetProperty("scope").GetString() == "supplier");
        Assert.Equal("100", supplierCost.GetProperty("amountUsd").GetString());
        Assert.Equal("خریدار", supplierCost.GetProperty("Payer").GetString());
        var secondQuote = Json(Assert.IsType<OkObjectResult>(await controller.FreightShares(invoices[1].Id, default)))[0];
        Assert.DoesNotContain(secondQuote.GetProperty("Costs").EnumerateArray(), x => x.GetProperty("scope").GetString() == "supplier");

        var editedFob = expenses[0] with { Amount = fobCny * 2, RowVersion = supplierCost.GetProperty("RowVersion").GetBytesFromBase64() };
        var changed = edit with { RowVersion = first.RowVersion, Freight = [], FreightCosts = [new(container, [editedFob])] };
        Assert.IsType<OkObjectResult>(await controller.SaveApprovedForm(first.Id, changed, default));
        Assert.IsType<ConflictObjectResult>(await controller.SaveApprovedForm(first.Id, changed with { RowVersion = first.RowVersion }, default));
        db.ChangeTracker.Clear();
        for (var index = 0; index < invoices.Length; index++)
        {
            var id = invoices[index].Id;
            var version = await db.PurchaseInvoices.Where(x => x.Id == id).Select(x => x.RowVersion).SingleAsync();
            var request = new PartnerInvoiceRequest(tag + "-PI" + index, date, 100, version,
                [new(invoices[index].Items.Single().Id, 100)]);
            var posted = await controller.FinalizePartnerInvoice(id, request, default);
            Assert.True(posted is OkObjectResult, JsonSerializer.Serialize((posted as ObjectResult)?.Value));
            Assert.IsType<OkObjectResult>(await controller.FinalizePartnerInvoice(id, request, default));
            var freight = await db.PurchaseInvoices.Where(x => x.Id == id).Select(x => x.InternationalFreight).SingleAsync();
            Assert.Equal(index == 0 ? 980 : 520, freight);
            var buyerPaid = await db.Database.SqlQuery<decimal>($"""
                SELECT COALESCE(SUM(CreditUSD), 0) AS Value FROM dbo.PartnerLedgerEntries
                WHERE SourceDocumentId={id} AND PartnerId={buyer}
                """).SingleAsync();
            Assert.Equal(index == 0 ? 350 : 100, buyerPaid);
        }
        var booked = await db.Database.SqlQuery<decimal>($"""
            SELECT SUM(BookedUsd) AS Value FROM dbo.YarnPurchaseContainerFreightShares WHERE ContainerId={container}
            """).SingleAsync();
        Assert.Equal(1500m, booked);
        if (currency == Currency.CNY)
        {
            var recordedRate = await db.Database.SqlQuery<decimal>($"""
                SELECT CurrencyPerUsd AS Value FROM dbo.YarnPurchaseContainerFreight WHERE ContainerId={container}
                """).SingleAsync();
            Assert.Equal(8m, recordedRate);
        }
        await transaction.RollbackAsync();
    }

    private static JsonElement Json(OkObjectResult result) => JsonSerializer.SerializeToElement(result.Value);
}
