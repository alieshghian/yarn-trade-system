using System.Text.Json;
using System.Security.Claims;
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
public sealed class ShipmentJourneyTests
{
    private sealed class LocalJourneyFactAttribute : FactAttribute
    {
        public LocalJourneyFactAttribute()
        {
            if (!SecurityBaselineTests.IsolatedPurchaseTests && Environment.GetEnvironmentVariable("YARN_JOURNEY_SQL_TEST") != "1")
                Skip = "Requires the isolated purchase restore and shipment schema.";
        }
    }

    [LocalJourneyFact]
    public async Task Two_waybills_ten_containers_one_arrival_and_individual_clearance()
    {
        const string connection = "Server=.;Database=YarnTrade_LocalPurchaseRestore_ac221c709d;Trusted_Connection=True;TrustServerCertificate=True";
        await using var fixture = await SecurityBaselineTests.PurchaseFixtureAsync();
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseSqlServer(fixture?.Connection ?? connection).Options);
        Assert.Equal(fixture?.Id ?? Guid.Parse("477634b1-6254-44ce-9656-0a9ce6d36c86"), await db.Database.SqlQuery<Guid>(
            $"SELECT database_guid AS Value FROM sys.database_recovery_status WHERE database_id=DB_ID()").SingleAsync());
        await using var rollback = await db.Database.BeginTransactionAsync();
        var runtime = new YarnPurchaseRuntime(true, true);
        var controller = new YarnPurchasePhaseOneController(db, new PostingService(db, null!, null!, runtime), runtime);
        var date = DateOnly.FromDateTime(DateTime.Today);
        var supplier = await db.Persons.Select(x => x.Id).FirstAsync();
        var prefix = Guid.NewGuid().ToString("N")[..12];
        var savedSettings = Assert.IsType<PurchaseFormSettings>(Assert.IsType<OkObjectResult>(await controller.ReadFormSettings(default)).Value);
        Assert.IsType<OkObjectResult>(await controller.SaveFormSettings(savedSettings with { AllowMixedTransport = false }, default));
        var transportBill = Assert.IsType<OkObjectResult>(await controller.RegisterBill(new(Guid.NewGuid(),prefix+"-MODE"),default));
        var transportBillId = JsonSerializer.SerializeToElement(transportBill.Value).GetProperty("Id").GetGuid();
        Assert.IsType<OkObjectResult>(await controller.RegisterContainer(transportBillId,new(Guid.NewGuid(),prefix+"-SEA","40HC",27000,"SEA"),default));
        var rail = new RegisterContainerRequest(Guid.NewGuid(),prefix+"-RAIL","40HC",27000,"RAIL");
        Assert.IsType<ConflictObjectResult>(await controller.RegisterContainer(transportBillId,rail,default));
        Assert.IsType<OkObjectResult>(await controller.SaveFormSettings(savedSettings with { AllowMixedTransport = true }, default));
        Assert.IsType<OkObjectResult>(await controller.RegisterContainer(transportBillId,rail,default));
        Assert.IsType<OkObjectResult>(await controller.SaveFormSettings(savedSettings with { AllowMixedTransport = false }, default));
        Assert.IsType<OkObjectResult>(await controller.RegisterContainer(transportBillId,rail,default));
        var directSupplier = new Person { PersonCode = prefix + "D", DisplayName = "Direct supplier " + prefix };
        // Partner sales require the account registered through the existing administrative setup.
        var setup = new YarnPurchasePhaseOneController(db, new PostingService(db, null!, null!, runtime), runtime)
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext {
                User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.Role,"Administrator")],"fixture"))
            } }
        };
        var registered = Assert.IsType<OkObjectResult>(await setup.DefinePartnerPurchaseAccount(new("888"), default));
        var accountId = JsonSerializer.SerializeToElement(registered.Value).GetProperty("Id").GetGuid();
        var partnerSupplier = await db.Persons.SingleAsync(x => x.Id == accountId && x.PersonCode == "888");
        var contract = await db.BusinessContractVersions.Select(version => version.Id).FirstAsync();
        db.Persons.Add(directSupplier);
        await db.SaveChangesAsync();
        var ids = new List<Guid>();
        var bills = new HashSet<Guid>();
        var loadingNumbers = new HashSet<string>();
        for (var i = 0; i < 10; i++)
        {
            LoadingCargo[] cargo = i == 0 ?
                [new(Guid.NewGuid(),supplier,"PARTNERSHIP",contract,"Partnership cargo","CARTON",1,30,31,1),
                 new(Guid.NewGuid(),partnerSupplier.Id,"PARTNER_SALE",null,"Partner sale cargo","CARTON",2,60,62,2),
                 new(Guid.NewGuid(),directSupplier.Id,"DIRECT",null,"Direct cargo","CARTON",3,90,93,3)] :
                [new(Guid.NewGuid(),supplier,i<5?"PARTNERSHIP":"DIRECT",i<5?contract:null,"test","CARTON",1,30,31,1)];
            var loaded = Assert.IsType<OkObjectResult>(await controller.LoadJourney(new(date, "CN", "IR", prefix + i / 5,
                prefix + "-" + i, "40HC", "SEA", cargo,false), default));
            var body = JsonSerializer.SerializeToElement(loaded.Value);
            ids.Add(body.GetProperty("Id").GetGuid());
            Assert.StartsWith("L",body.GetProperty("number").GetString());
            loadingNumbers.Add(body.GetProperty("number").GetString()!);
        }
        Assert.Equal(2,loadingNumbers.Count);
        var resources = Assert.IsType<OkObjectResult>(await controller.ResolveJourneySelection("arrived",new([..ids],[],"loaded"),default));
        foreach (var row in Assert.IsType<List<JourneyRow>>(resources.Value)) bills.Add(row.BillId);
        Assert.Equal(2,bills.Count);
        var invoicedContainer=Assert.Single(Assert.IsType<List<JourneyRow>>(resources.Value),row=>row.Id==ids[0]);
        var firstBill=invoicedContainer.BillId;
        var issued=Assert.IsType<OkObjectResult>(await controller.IssueLoadingInvoices(firstBill,date,default));
        var drafts=Assert.IsType<List<LoadingInvoiceResult>>(issued.Value);
        Assert.Equal(3,drafts.Count);
        var repeated=Assert.IsType<OkObjectResult>(await controller.IssueLoadingInvoices(firstBill,date,default));
        Assert.Equal(drafts.OrderBy(x=>x.Id),Assert.IsType<List<LoadingInvoiceResult>>(repeated.Value).OrderBy(x=>x.Id));
        var draftIds = drafts.Select(draft => draft.Id).ToArray();
        var bySupplier=await db.PurchaseInvoices.Where(invoice=>draftIds.Contains(invoice.Id)).ToDictionaryAsync(invoice=>invoice.SupplierId);
        Assert.Equal(150,bySupplier[supplier].TotalNetWeight);
        Assert.Equal(contract,bySupplier[supplier].BusinessContractVersionId);
        Assert.Equal(60,bySupplier[partnerSupplier.Id].TotalNetWeight);
        Assert.Equal(90,bySupplier[directSupplier.Id].TotalNetWeight);
        Assert.All(bySupplier.Values,invoice=>Assert.Equal(invoicedContainer.BillNumber,invoice.BillOfLadingNumber));
        var sharedContainer=await db.PurchaseContainers.Where(container=>draftIds.Contains(container.PurchaseInvoiceId) &&
            container.ContainerNumber==invoicedContainer.ContainerNumber).OrderBy(container=>container.NetWeight).Select(container=>container.NetWeight).ToListAsync();
        Assert.Equal(new decimal[]{30,60,90},sharedContainer);
        Assert.IsType<OkObjectResult>(await controller.ReviewReceipt(invoicedContainer.Id,default,true));
        var receiptRows=Assert.IsType<OkObjectResult>(await controller.QueryReceipt(invoicedContainer.Id,new(PageSize:10),default));
        var receiptJson=JsonSerializer.Serialize(receiptRows.Value);
        Assert.Contains(invoicedContainer.BillNumber,receiptJson);
        Assert.Contains("Partnership cargo",receiptJson);
        Assert.Contains("Partner sale cargo",receiptJson);
        Assert.Contains("Direct cargo",receiptJson);
        var both = Assert.IsType<OkObjectResult>(await controller.ResolveJourneySelection("arrived",new([ids[0]],[..bills],"loaded"),default));
        Assert.Equal(10, Assert.IsType<List<JourneyRow>>(both.Value).Count);
        var received = Assert.IsType<OkObjectResult>(await controller.ConfirmJourney("arrived",new([..ids],date),default));
        var file = JsonSerializer.SerializeToElement(received.Value).GetProperty("number").GetString();
        Assert.StartsWith("T",file);
        var cost=new ExpenseInput(Guid.NewGuid(),date,"storage",120,"USD",null,null);
        Assert.IsType<OkObjectResult>(await controller.AddJourneyExpense(ids[0],cost,default));
        Assert.IsType<ConflictObjectResult>(await controller.AddJourneyExpense(ids[0],cost,default));
        Assert.IsType<OkObjectResult>(await controller.JourneyExpenses(ids[0],default));
        var retry = Assert.IsType<OkObjectResult>(await controller.ConfirmJourney("arrived",new([..ids],date),default));
        Assert.Equal(file,JsonSerializer.SerializeToElement(retry.Value).GetProperty("number").GetString());
        Assert.IsType<OkObjectResult>(await controller.ConfirmJourney("cleared",new([ids[0]],date),default));
        var remaining = Assert.IsType<OkObjectResult>(await controller.ResolveJourneySelection("cleared",new([],[..bills],"arrived"),default));
        Assert.Equal(9, Assert.IsType<List<JourneyRow>>(remaining.Value).Count);
        Assert.IsType<ConflictObjectResult>(await controller.ConfirmJourney("cleared",new([ids[1]],date.AddDays(-1)),default));
        if (Environment.GetEnvironmentVariable("YARN_DIRECT_PURCHASE_SQL_TEST") == "1")
        {
            var actor = await db.Users.Select(user => user.Id).FirstAsync();
            controller.ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, actor.ToString())], "test"))
                }
            };
            Assert.False(drafts.Single(x => x.Id == bySupplier[supplier].Id).DirectPurchase);
            Assert.True(drafts.Single(x => x.Id == bySupplier[partnerSupplier.Id].Id).DirectPurchase);
            var invoice = bySupplier[directSupplier.Id];
            Assert.True(drafts.Single(x => x.Id == invoice.Id).DirectPurchase);
            Assert.IsType<NotFoundResult>(await controller.DirectPurchase(bySupplier[supplier].Id, default));
            Assert.IsType<OkObjectResult>(await controller.DirectPurchase(invoice.Id, default));
            var item = await db.PurchaseInvoiceItems.SingleAsync(x => x.PurchaseInvoiceId == invoice.Id);
            var color = await db.Set<YarnColor>().FirstAsync(x => db.YarnItems.Any(yarn => yarn.Id == x.YarnId && yarn.IsActive));
            var warehouse = await db.Warehouses.Select(x => x.Id).FirstAsync();
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT dbo.YarnPurchaseContainerReceipts (ContainerId, WarehouseId, ReceivedBy, ReceivedAtUtc)
                VALUES ({invoicedContainer.Id}, {warehouse}, {actor}, SYSUTCDATETIME())
                """);
            var partnerInvoice = bySupplier[partnerSupplier.Id];
            var partnerItem = await db.PurchaseInvoiceItems.SingleAsync(x => x.PurchaseInvoiceId == partnerInvoice.Id);
            var freightLines = await db.Database.SqlQuery<FreightCargoShareInput>($"""
                SELECT Id,RowVersion,CAST(NULL AS decimal(9,6)) AS [Percent]
                FROM dbo.YarnPurchaseCargoAllocations WHERE ShipmentContainerId={invoicedContainer.Id} AND Status='Allocated'
                """).ToListAsync();
            var freight = new DirectPurchaseFreightInput(partnerInvoice.RowVersion, date,
                [new(invoicedContainer.Id, 120m, Currency.USD, null, freightLines)],
                [new(invoicedContainer.Id, [new("supplier", 14m, Currency.USD, false, "خریدار", null)])]);
            Assert.IsType<OkObjectResult>(await controller.SaveDirectPurchaseFreight(partnerInvoice.Id, freight, default));
            Assert.IsType<ConflictObjectResult>(await controller.SaveDirectPurchaseFreight(partnerInvoice.Id, freight, default));
            var freightView = Assert.IsType<OkObjectResult>(await controller.FreightShares(partnerInvoice.Id, default));
            var freightJson = JsonSerializer.Serialize(freightView.Value);
            Assert.Contains(directSupplier.DisplayName, freightJson);
            Assert.Contains(partnerSupplier.DisplayName, freightJson);
            var split = new PackingDetailInput(partnerInvoice.RowVersion,
                [new(color.YarnId, color.Id, 1, 25m, 26m, .75m), new(color.YarnId, null, 1, 35m, 36m, 1.25m)]);
            var invalidSplit = split with { Lines = [split.Lines[0], split.Lines[1] with { GrossKg = 37m }] };
            Assert.IsType<BadRequestObjectResult>(await controller.SplitPackingDetail(partnerInvoice.Id, partnerItem.Id, invalidSplit, default));
            Assert.IsType<OkObjectResult>(await controller.SplitPackingDetail(partnerInvoice.Id, partnerItem.Id, split, default));
            Assert.IsType<ConflictObjectResult>(await controller.SplitPackingDetail(partnerInvoice.Id, partnerItem.Id, split, default));
            var clearedReport = Assert.IsType<OkObjectResult>(await controller.JourneyReport("cleared",
                new WarehouseGridRequest(Search: invoicedContainer.ContainerNumber, SearchMode: "exact"), default));
            var clearedRow = Assert.Single(Assert.IsType<ServerGridPage<JourneyRow>>(clearedReport.Value).Items);
            Assert.Equal(180m, clearedRow.NetKg);
            Assert.Equal(186m, clearedRow.GrossKg);
            Assert.Equal(6m, clearedRow.Cbm);
            var splitLines = await db.PurchaseInvoiceItems.Where(x => x.PurchaseInvoiceId == partnerInvoice.Id).OrderBy(x => x.LineNumber).ToArrayAsync();
            Assert.Equal(new[] { 25m, 35m }, splitLines.Select(x => x.NetWeight));
            Assert.Equal(2m, await db.Database.SqlQuery<decimal>($"""
                SELECT SUM(a.CommercialCbm) AS Value FROM dbo.YarnPurchaseCargoAllocations a
                JOIN dbo.PurchaseInvoiceItems i ON i.Id=a.PurchaseInvoiceItemId WHERE i.PurchaseInvoiceId={partnerInvoice.Id}
                """).SingleAsync());
            var expense = Assert.IsType<OkObjectResult>(await controller.AddJourneyExpense(invoicedContainer.Id,
                new(Guid.NewGuid(), date, "packing detail expense check", 120m, "USD", null, null), default));
            var expenseShares = JsonSerializer.SerializeToElement(expense.Value).GetProperty("shares").EnumerateArray().ToArray();
            Assert.Equal(3, expenseShares.Length);
            Assert.Equal(new[] { 20m, 40m, 60m }, expenseShares.Select(share => share.GetProperty("amount").GetDecimal()).OrderBy(amount => amount));
            db.PurchaseCosts.Add(new PurchaseCost
            {
                PurchaseInvoiceId = invoice.Id, PurchaseInvoiceItemId = item.Id, CostType = "Clearance",
                CostDate = date, OriginalCurrency = Currency.USD, OriginalAmount = 60m,
                ExchangeRate = 1m, AmountUSD = 60m, ResponsiblePartner = PartnerKind.Iranian,
                AllocationScope = "Line"
            });
            await db.SaveChangesAsync();
            Assert.IsType<OkObjectResult>(await controller.DirectPurchase(partnerInvoice.Id, default));
            var input = new DirectPurchaseInput(prefix, date, "USD", invoice.RowVersion, [new(item.Id, color.YarnId, color.Id, 180m)]);
            var posted = await controller.FinalizeDirectPurchase(invoice.Id, input, default);
            Assert.IsType<OkObjectResult>(posted);
            Assert.IsType<OkObjectResult>(await controller.FinalizeDirectPurchase(invoice.Id, input, default));
            Assert.IsType<ConflictObjectResult>(await controller.FinalizeDirectPurchase(invoice.Id, input with { SupplierInvoiceNumber = prefix + "-different" }, default));
            Assert.Equal(DocumentStatus.Posted, invoice.Status);
            Assert.Equal(180m, invoice.GoodsTotal);
            Assert.Equal(2m, item.UnitPriceUSD);
            var receipt = await db.InventoryMovements.SingleAsync(x => x.PurchaseInvoiceItemId == item.Id);
            Assert.Equal(90m, receipt.Quantity);
            Assert.Equal(warehouse, receipt.WarehouseId);
            Assert.Equal(color.YarnId, receipt.YarnItemId);
            var layer = await db.InventoryLayers.SingleAsync(x => x.PurchaseInvoiceItemId == item.Id);
            Assert.Equal(color.Id, layer.YarnColorId);
            Assert.Equal(2m, layer.UnitPurchaseUSD);
            Assert.Equal(60m, layer.UnitIranianImportCostUSD * layer.OriginalQuantity, 3);
            Assert.Equal(layer.UnitPurchaseUSD + layer.UnitInternationalFreightUSD + layer.UnitIranianImportCostUSD, receipt.UnitCostUSD, 5);
            var rateDate = date.AddDays(-40);
            while (await db.ExchangeRates.AnyAsync(x => x.RateDate == rateDate && x.FromCurrency == Currency.USD && x.ToCurrency == Currency.CNY))
                rateDate = rateDate.AddDays(-1);
            var partnerInput = new DirectPurchaseInput(prefix, rateDate, "CNY", partnerInvoice.RowVersion,
                [new(splitLines[0].Id, color.YarnId, color.Id, 175m), new(splitLines[1].Id, color.YarnId, null, 245m)]);
            Assert.IsType<ConflictObjectResult>(await controller.FinalizeDirectPurchase(partnerInvoice.Id, partnerInput, default));
            db.ExchangeRates.Add(new ExchangeRate { RateDate = rateDate, FromCurrency = Currency.USD, ToCurrency = Currency.CNY, Rate = 7, IsFinal = true });
            await db.SaveChangesAsync();
            Assert.IsType<OkObjectResult>(await controller.FinalizeDirectPurchase(partnerInvoice.Id, partnerInput, default));
            Assert.Equal(60m, partnerInvoice.GoodsTotal);
            Assert.Equal(54m, partnerInvoice.InternationalFreight);
            Assert.Equal(60m, invoice.InternationalFreight);
            Assert.Equal(1m, (await db.InventoryLayers.SingleAsync(x => x.PurchaseInvoiceItemId == partnerItem.Id)).UnitPurchaseUSD);
            var secondLayer = await db.InventoryLayers.SingleAsync(x => x.PurchaseInvoiceItemId == splitLines[1].Id);
            Assert.Equal(35m, secondLayer.OriginalQuantity);
            Assert.Null(secondLayer.YarnColorId);

            var buyer = new Investor { InvestorCode = prefix + "-B", LegalName = "Mixed cargo buyer" };
            var partner = new Investor { InvestorCode = prefix + "-P", LegalName = "Mixed cargo partner" };
            db.Investors.AddRange(buyer, partner);
            var mixedContract = new BusinessContractVersion
            {
                ContractName = prefix + "-MIX", VersionNumber = 1 + await db.BusinessContractVersions.MaxAsync(x => x.VersionNumber),
                EffectiveFrom = rateDate, PrimaryInvestorId = buyer.Id, PartnerInvestorId = partner.Id, PartnerPersonId = partnerSupplier.Id,
                CostResponsibilitiesJson = JsonSerializer.Serialize(new CostResponsibilityInput[]
                    { new("GoodsPurchase", 0, 100), new("InternationalFreight", 0, 100) }),
                PartnerEntitlementCreatedWhen = "OnTransactionPosting", CashSaleClaimPayableWhen = "OnCashCollection",
                CreditSaleClaimPayableWhen = "OnCollection"
            };
            db.BusinessContractVersions.Add(mixedContract);
            await db.SaveChangesAsync();
            var mixed = Assert.IsType<OkObjectResult>(await controller.LoadJourney(new(rateDate, "CN", "IR", prefix + "-MIX",
                prefix + "-M", "40HC", "SEA",
                [new(Guid.NewGuid(), partnerSupplier.Id, "PARTNERSHIP", mixedContract.Id, "Partnership cargo", "CARTON", 1, 30, 31, 1),
                 new(Guid.NewGuid(), partnerSupplier.Id, "PARTNER_SALE", null, "Separate sale", "CARTON", 1, 30, 31, 1)], false), default));
            var mixedContainer = JsonSerializer.SerializeToElement(mixed.Value).GetProperty("Id").GetGuid();
            var mixedBill = await db.Database.SqlQuery<Guid>($"""
                SELECT BillOfLadingId AS Value FROM dbo.YarnPurchaseShipmentContainers WHERE Id={mixedContainer}
                """).SingleAsync();
            var firstIssue = Assert.IsType<OkObjectResult>(await controller.IssueLoadingInvoices(mixedBill, rateDate, default));
            var mixedDrafts = Assert.IsType<List<LoadingInvoiceResult>>(firstIssue.Value);
            Assert.Equal(2, mixedDrafts.Count);
            var mixedRetry = Assert.IsType<OkObjectResult>(await controller.IssueLoadingInvoices(mixedBill, rateDate, default));
            Assert.Equal(mixedDrafts.OrderBy(x => x.Id), Assert.IsType<List<LoadingInvoiceResult>>(mixedRetry.Value).OrderBy(x => x.Id));
            var partnershipId = Assert.Single(mixedDrafts, x => !x.DirectPurchase).Id;
            var independentId = Assert.Single(mixedDrafts, x => x.DirectPurchase).Id;
            Assert.IsType<NotFoundResult>(await controller.DirectPurchase(partnershipId, default));
            Assert.IsType<OkObjectResult>(await controller.PartnershipLoading(partnershipId, default));
            Assert.IsType<NotFoundResult>(await controller.PartnershipLoading(independentId, default));
            var partnershipHeader = await db.PurchaseInvoices.SingleAsync(x => x.Id == partnershipId);
            var independentHeader = await db.PurchaseInvoices.SingleAsync(x => x.Id == independentId);
            Assert.Equal(partnershipHeader.SupplierId, independentHeader.SupplierId);
            Assert.Equal(partnershipHeader.BillOfLadingNumber, independentHeader.BillOfLadingNumber);
            var partnershipLine = await db.PurchaseInvoiceItems.SingleAsync(x => x.PurchaseInvoiceId == partnershipId);
            var independentLine = await db.PurchaseInvoiceItems.SingleAsync(x => x.PurchaseInvoiceId == independentId);
            Assert.IsType<OkObjectResult>(await controller.SplitPackingDetail(partnershipId, partnershipLine.Id,
                new(partnershipHeader.RowVersion, [new(color.YarnId, color.Id, 1, 30, 31)]), default));
            var partnershipPost = await controller.FinalizePartnerInvoice(partnershipId,
                new(prefix + "-PARTNER", rateDate, 210, partnershipHeader.RowVersion, [new(partnershipLine.Id, 210)]), default);
            Assert.True(partnershipPost is OkObjectResult, JsonSerializer.Serialize((partnershipPost as ObjectResult)?.Value));
            Assert.IsType<OkObjectResult>(await controller.FinalizeDirectPurchase(independentId,
                new(prefix + "-DIRECT", rateDate, "USD", independentHeader.RowVersion, [new(independentLine.Id, color.YarnId, color.Id, 30)]), default));
            Assert.IsType<OkObjectResult>(await controller.PartnershipLoading(partnershipId, default));
        }
        await rollback.RollbackAsync();
    }
}
