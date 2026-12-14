using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using YarnTrade.Api.Controllers;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;
using YarnTrade.Api.Services;
using static YarnTrade.Api.Controllers.YarnPurchasePhaseOneController;

namespace YarnTrade.Tests;

public sealed partial class SecurityBaselineTests
{
    [VolumeFact]
    public async Task Order_loading_and_domestic_receipts_on_isolated_sql()
    {
        await using var sql=await A4SqlDatabase.CreateLatest();
        await using var db=sql.Context();
        await LoadLogisticsSchema(db);
        await VerifyOrderLoading(sql);
    }

    private static async Task VerifyOrderLoading(A4SqlDatabase sql)
    {
        await using var db = sql.Context();
        var runtime = new YarnPurchaseRuntime(true, true);
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddScoped(_ => db);
        services.AddIdentityCore<AppUser>().AddRoles<IdentityRole<Guid>>().AddEntityFrameworkStores<AppDbContext>();
        services.AddScoped<PermissionService>();
        await using var provider = services.BuildServiceProvider();
        await using var scope = provider.CreateAsyncScope();
        var actor = new AppUser { Id = Guid.NewGuid(), UserName = "journey-fixture", IsActive = true };
        var supplier = new Person { PersonCode = "LOAD-SUP", DisplayName = "Fixture supplier" };
        var partner = new Person { PersonCode = "LOAD-PRT", DisplayName = "Fixture partner" };
        var brand = new Brand { BrandCode = "888", BrandName = "Fixture partner brand" };
        var partnerAccount = new Person { PersonCode = "888", DisplayName = "Fixture purchase from partner", DefaultBrandId = brand.Id };
        var yarn = new YarnItem { Code = "LOAD-SKU", NameFa = "نخ آزمون", NameEn = "Fixture yarn",
            YarnType = new YarnType { Code = "LOAD", NameFa = "نخ", NameEn = "Yarn" } };
        var packaging = new YarnDefinitionReference { FieldId = "packaging", Name = "کارتن", NormalizedName = "کارتن" };
        var today = DateOnly.FromDateTime(DateTime.Today);
        var order = new PurchaseOrder { OrderNumber = "LOAD-ORDER", RequestedByUserId = actor.Id, OrderDate = today,
            Status = PurchaseOrderStatus.InCommerce, Kind = PurchaseOrderKind.Free, PreferredSupplierId = supplier.Id };
        var item = new PurchaseOrderItem { PurchaseOrderId = order.Id, YarnItemId = yarn.Id, LineNumber = 1,
            DescriptionSnapshot = "Fixture yarn", Quantity = 60 };
        BusinessContractVersion Contract(int version) => new()
        {
            VersionNumber = version, ContractName = "Fixture loading contract " + version, EffectiveFrom = today.AddDays(-version),
            PartnerPersonId = partner.Id, BusinessStructure = BusinessStructure.Partnership, CostResponsibilitiesJson = "[]",
            PartnerEntitlementCreatedWhen = "OnTransactionPosting", CashSaleClaimPayableWhen = "OnCashCollection",
            CreditSaleClaimPayableWhen = "OnCollection"
        };
        var firstContract = Contract(2);
        var secondContract = Contract(3);
        db.AddRange(actor, supplier, partner, brand, partnerAccount, yarn, packaging, order, item, firstContract, secondContract);
        db.Add(new UserPermission { UserId = actor.Id, PermissionKey = "purchaseOrders.view", IsGranted = true });
        db.Add(new YarnPackagingCoefficient { YarnId = yarn.Id, PackagingId = packaging.Id, CbmPerTon = 2 });
        db.SystemSettings.Add(new SystemSetting { Key = "YarnPurchase.PartnerSupplierAccount", ValidFrom = new(2000, 1, 1), Value = $"{partner.Id:D}/{partnerAccount.Id:D}" });
        await db.SaveChangesAsync();

        YarnPurchasePhaseOneController Api(AppDbContext context) => new(context,new PostingService(context,null!,null!,runtime),runtime)
        {
            ControllerContext = new()
            {
                HttpContext = new DefaultHttpContext
                {
                    RequestServices = scope.ServiceProvider,
                    User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier,actor.Id.ToString())],"Fixture"))
                }
            }
        };
        var api = Api(db);
        LoadingCargo FromOrder(decimal kg) => new(Guid.NewGuid(),supplier.Id,"DIRECT",null,"Fixture yarn","CARTON",
            1,kg,kg+1,kg/500,yarn.Id,null,packaging.Id,item.Id);
        LoadingCargo Manual(Guid party, string kind, Guid? contract = null, decimal cbm = 2) =>
            new(Guid.NewGuid(),party,kind,contract,"Fixture yarn","CARTON",1,30,31,cbm);
        LoadEquipment Load(params LoadingCargo[] rows) => new(today,"CN","IR","LOAD-MIXED","LOAD-BOX","40HC","SEA",
            rows,false,new WaybillRate(100,0));
        async Task<decimal?> Remaining()
        {
            var result = Assert.IsType<OkObjectResult>(await api.LoadingOrders(new(Search:order.OrderNumber,SearchMode:"exact"),default));
            var rows = JsonSerializer.SerializeToElement(result.Value).GetProperty("Items");
            return rows.GetArrayLength() == 0 ? null : rows[0].GetProperty("RemainingKg").GetDecimal();
        }
        Assert.Equal(60m,await Remaining());
        Assert.IsType<ConflictObjectResult>(await api.LoadJourney(Load(Manual(supplier.Id,"DIRECT",cbm:69)),default));
        var partial = FromOrder(35);
        var loaded = Assert.IsType<OkObjectResult>(await api.LoadJourney(Load(partial,
            Manual(supplier.Id,"PARTNERSHIP",firstContract.Id),Manual(supplier.Id,"PARTNERSHIP",secondContract.Id),
            Manual(partnerAccount.Id,"PARTNER_SALE")),default));
        Assert.Equal(25m,await Remaining());
        Assert.IsType<ConflictObjectResult>(await api.LoadJourney(Load(FromOrder(30)),default));
        Assert.IsType<ConflictObjectResult>(await api.LoadJourney(Load(partial),default));
        Assert.Equal(25m,await Remaining());
        Assert.IsType<OkObjectResult>(await api.LoadJourney(Load(FromOrder(25)) with { LoadingDecision = "close" },default));
        Assert.Null(await Remaining());
        Assert.IsType<ConflictObjectResult>(await api.LoadJourney(Load(Manual(supplier.Id,"DIRECT")),default));
        var id = JsonSerializer.SerializeToElement(loaded.Value).GetProperty("Id").GetGuid();
        var bill = await db.Database.SqlQuery<Guid>($"SELECT BillOfLadingId AS Value FROM dbo.YarnPurchaseShipmentContainers WHERE Id={id}").SingleAsync();
        async Task<List<LoadingInvoiceResult>> Issue()
        {
            await using var context = sql.Context();
            var reply = Assert.IsType<OkObjectResult>(await Api(context).IssueLoadingInvoices(bill,today,default));
            return Assert.IsType<List<LoadingInvoiceResult>>(reply.Value);
        }
        var issues = await Task.WhenAll(Issue(),Issue());
        Assert.Equal(4,issues[0].Count);
        Assert.Equal(issues[0].Select(row => row.Id).Order(),issues[1].Select(row => row.Id).Order());
        Assert.Contains(issues[0],row => row.InternalNumber.StartsWith("KP",StringComparison.Ordinal));
        Assert.Contains(issues[0],row => row.InternalNumber.StartsWith("KF",StringComparison.Ordinal));
        Assert.Equal(100m,await db.Database.SqlQuery<decimal>($"""
            SELECT SUM(OriginalAmount) AS Value FROM dbo.YarnPurchaseContainerFreightShares WHERE ContainerId={id}
            """).SingleAsync());
        Assert.Null(await db.Database.SqlQuery<DateOnly?>($"SELECT ShippedOn AS Value FROM dbo.YarnShipmentJourney WHERE ContainerId={id}").SingleAsync());

        var oldBill = Guid.NewGuid();
        var oldContainer = Guid.NewGuid();
        var old = new PurchaseInvoice { InternalNumber = "FIXTURE-DIRECT", SupplierId = supplier.Id,
            InvoiceDate = today, Status = DocumentStatus.Posted, Items = [
                new PurchaseInvoiceItem { YarnItemId = yarn.Id, OriginalDescription = "Fixture yarn", LineNumber = 1,
                    NetWeight = 30, GrossWeight = 31, PackageCount = 1 }
            ] };
        db.PurchaseInvoices.Add(old);
        await db.SaveChangesAsync();
        var allocation = Guid.NewGuid();
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT dbo.YarnPurchaseBillsOfLading(Id,BillNumber) VALUES ({oldBill},'LOAD-DIRECT');
            INSERT dbo.YarnPurchaseShipmentContainers(Id,BillOfLadingId,ContainerNumber,ContainerType,VerifiedPayloadKg,TransportMode)
                VALUES ({oldContainer},{oldBill},'LOAD-EXISTING','40HC',27000,'SEA');
            INSERT dbo.YarnPurchaseCargoAllocations(Id,ShipmentContainerId,PurchaseInvoiceItemId,AllocatedQuantityKg,PackageCount,
                NetWeightKg,GrossWeightKg,CommercialCbm,Status,Packaging)
                VALUES ({allocation},{oldContainer},{old.Items[0].Id},30,1,30,31,1,'Allocated','CARTON');
            """);
        var link = new LinkLoadingInvoice(old.Id,today,"CN","IR");
        Assert.IsType<OkResult>(await api.LinkExistingLoadingInvoice(oldBill,link,default));
        Assert.IsType<OkResult>(await api.LinkExistingLoadingInvoice(oldBill,link,default));
        var attached = Assert.IsType<OkObjectResult>(await api.IssueLoadingInvoices(oldBill,today,default));
        Assert.Equal(old.Id,Assert.Single(Assert.IsType<List<LoadingInvoiceResult>>(attached.Value)).Id);
        Assert.Equal(30m,await db.Database.SqlQuery<decimal>($"SELECT NetKg AS Value FROM dbo.YarnShipmentJourneyReport WHERE Id={oldContainer}").SingleAsync());

        Assert.IsType<OkObjectResult>(await api.ConfirmJourney("shipped",new([id],today),default));
        Assert.IsType<OkObjectResult>(await api.ConfirmJourney("arrived",new([id],today),default));
        Assert.IsType<OkObjectResult>(await api.ConfirmJourney("cleared",new([id],today),default));
        var warehouseOne=new Warehouse { Code="LOAD-W1", NameFa="انبار اول", NameEn="Warehouse one" };
        var warehouseTwo=new Warehouse { Code="LOAD-W2", NameFa="انبار دوم", NameEn="Warehouse two" };
        db.AddRange(warehouseOne,warehouseTwo);
        var freeInvoiceId=issues[0].Single(x=>x.InternalNumber.StartsWith("KF",StringComparison.Ordinal)).Id;
        var freeInvoice = await db.PurchaseInvoices.SingleAsync(p=>p.Id==freeInvoiceId);
        freeInvoice.Currency=Currency.USD;
        await db.SaveChangesAsync();
        var firstDispatch = new DomesticWaybillInput(Guid.NewGuid(),warehouseOne.Id,"LOCAL-1",today,[new(partial.Id,20,21,1)]);
        var nextDispatch = new DomesticWaybillInput(Guid.NewGuid(),warehouseTwo.Id,"LOCAL-2",today,[new(partial.Id,15,15,0)]);
        Assert.IsType<OkObjectResult>(await api.SaveDomesticWaybill(id,firstDispatch,default));
        Assert.IsType<OkObjectResult>(await api.SaveDomesticWaybill(id,nextDispatch,default));
        Assert.IsType<ConflictObjectResult>(await api.SaveDomesticWaybill(id,nextDispatch with { Id=Guid.NewGuid(),Number="LOCAL-3" },default));
        async Task<Guid> WaybillLine(Guid waybill) => await db.Database.SqlQuery<Guid>($"""
            SELECT Id AS Value FROM dbo.YarnDomesticWaybillLines WHERE WaybillId={waybill}
            """).SingleAsync();
        var lineOne=await WaybillLine(firstDispatch.Id);
        var firstReceipt=new DomesticReceiptInput(Guid.NewGuid(),today,[new(lineOne,12,13,0,0,0,0,null)]);
        async Task<IActionResult> ReceiveSame()
        {
            await using var context=sql.Context();
            return await Api(context).SaveDomesticReceipt(firstDispatch.Id,firstReceipt,default);
        }
        Assert.All(await Task.WhenAll(ReceiveSame(),ReceiveSame()),response=>Assert.IsType<OkObjectResult>(response));
        var intermediate=JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(await api.DomesticWaybills(id,default)).Value);
        Assert.Equal(8m,intermediate[0].GetProperty("RemainingKg").GetDecimal());
        Assert.IsType<OkObjectResult>(await api.SaveDomesticReceipt(firstDispatch.Id,
            new(Guid.NewGuid(),today,[new(lineOne,7,7,1,1,1,0,"Fixture shortage")]),default));
        Assert.IsType<OkObjectResult>(await api.SaveDomesticReceipt(nextDispatch.Id,
            new(Guid.NewGuid(),today,[new(await WaybillLine(nextDispatch.Id),15,15,0,0,0,0,null)]),default));
        var inventory=await db.InventoryMovements.Where(m=>m.PurchaseInvoiceItemId==partial.Id)
            .GroupBy(m=>m.WarehouseId).Select(g=>new { Warehouse=g.Key, Net=g.Sum(m=>m.Quantity), Count=g.Count() }).ToListAsync();
        Assert.Equal(19m,inventory.Single(x=>x.Warehouse==warehouseOne.Id).Net);
        Assert.Equal(2,inventory.Single(x=>x.Warehouse==warehouseOne.Id).Count);
        Assert.Equal(15m,inventory.Single(x=>x.Warehouse==warehouseTwo.Id).Net);
        var version=await db.Database.SqlQuery<byte[]>($"SELECT RowVersion AS Value FROM dbo.YarnPurchaseShipmentContainers WHERE Id={id}").SingleAsync();
        Assert.Equal("RECEIVE_DOMESTIC_WAYBILL",await new PostingService(db,null!,null!,runtime)
            .ReceiveYarnContainerAsync(id,warehouseOne.Id,actor.Id,version,[],default,today));
        var report=Assert.IsType<OkObjectResult>(await api.ContainerReport(new(Search:"LOAD-BOX",SearchMode:"exact"),default));
        var reportRow=Assert.Single(JsonSerializer.SerializeToElement(report.Value).GetProperty("Items").EnumerateArray());
        Assert.Contains("Fixture supplier",reportRow.GetProperty("Supplier").GetString());
        Assert.Contains("Fixture purchase from partner",reportRow.GetProperty("Supplier").GetString());
        Assert.Equal(34m,reportRow.GetProperty("ReceivedKg").GetDecimal());
        Assert.Equal(1m,reportRow.GetProperty("ResolvedKg").GetDecimal());
        Assert.Equal(115m,reportRow.GetProperty("RemainingKg").GetDecimal());
        var documents=Assert.IsType<OkObjectResult>(await api.ContainerReportDocuments(id,default));
        Assert.Equal(4,JsonSerializer.SerializeToElement(documents.Value).GetProperty("invoices").GetArrayLength());
        var ready=Assert.IsType<OkObjectResult>(await api.LoadJourney(Load(Manual(supplier.Id,"DIRECT")) with
            {BillNumber="LOAD-READY",ContainerNumber="LOAD-SHIPPED"},default));
        var readyId=JsonSerializer.SerializeToElement(ready.Value).GetProperty("Id").GetGuid();
        Assert.IsType<OkObjectResult>(await api.ConfirmJourney("shipped",new([readyId],today),default));
        var reducedSelection=new JourneyTransition([oldContainer,readyId],today);
        async Task<JsonElement> Batch() => JsonSerializer.SerializeToElement(
            Assert.IsType<OkObjectResult>(await api.ConfirmContainerReportSelection("arrived",reducedSelection,default)).Value);
        var results=await Batch();
        Assert.Contains(results.EnumerateArray(),row=>row.GetProperty("Id").GetGuid()==readyId&&row.GetProperty("Status").GetString()=="registered");
        Assert.Contains(results.EnumerateArray(),row=>row.GetProperty("Id").GetGuid()==oldContainer&&row.GetProperty("Status").GetString()=="notEligible");

        // A completed container shares a bill with the partial one. Only the partial
        // container keeps the bill in the current report.
        Assert.IsType<OkObjectResult>(await api.ConfirmJourney("shipped",new([oldContainer],today),default));
        Assert.IsType<OkObjectResult>(await api.ConfirmJourney("arrived",new([oldContainer],today),default));
        Assert.IsType<OkObjectResult>(await api.ConfirmJourney("cleared",new([oldContainer],today),default));
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            UPDATE dbo.YarnPurchaseShipmentContainers SET BillOfLadingId={bill} WHERE Id={oldContainer};
            INSERT dbo.YarnPurchaseContainerReceipts(ContainerId,WarehouseId,ReceivedBy,ReceivedAtUtc)
                VALUES ({oldContainer},{warehouseOne.Id},{actor.Id},SYSUTCDATETIME());
            INSERT dbo.YarnPurchaseReceiptDiscrepancies(AllocationId,ActualNetKg,ActualGrossKg,ActualPackages,Reason)
                VALUES ({allocation},30,30,0,N'Open gross-weight and package discrepancy');
            """);
        async Task<ServerGridPage<ContainerReportRow>> Report(WarehouseGridRequest input, bool completed)
            => Assert.IsType<ServerGridPage<ContainerReportRow>>(Assert.IsType<OkObjectResult>(
                await api.ContainerReport(input, default, completed: completed)).Value);
        var discrepancyOpen = await Report(new(Search: "LOAD-EXISTING", SearchMode: "exact"), false);
        var openRow = Assert.Single(discrepancyOpen.Items);
        Assert.Equal(0m, openRow.RemainingKg);
        Assert.Equal("partial", openRow.Status);
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            UPDATE dbo.YarnPurchaseReceiptDiscrepancies
            SET CorrectionId=NEWID(), CorrectedBy={actor.Id}, CorrectedAtUtc=SYSUTCDATETIME(), CorrectionReason=N'Fixture resolved'
            WHERE AllocationId={allocation};
            """);
        var current = await Report(new(), false);
        var archive = await Report(new(), true);
        Assert.Contains(current.Items, row => row.Id == id && row.BillId == bill && row.RemainingKg > 0);
        Assert.DoesNotContain(current.Items, row => row.Id == oldContainer);
        Assert.Equal(0m, Assert.Single(archive.Items, row => row.Id == oldContainer && row.BillId == bill).RemainingKg);
        Assert.DoesNotContain(archive.Items, row => row.Id == id);
        var cleared = Assert.IsType<ServerGridPage<JourneyRow>>(Assert.IsType<OkObjectResult>(
            await api.WarehousingJourneys(new(), default)).Value);
        Assert.Contains(cleared.Items, row => row.Id == id);
        Assert.DoesNotContain(cleared.Items, row => row.Id == oldContainer);
        var search = new WarehouseGridRequest(Search: "LOAD-EXISTING", SearchMode: "exact");
        Assert.Empty((await Report(search, false)).Items);
        Assert.Equal(oldContainer, Assert.Single((await Report(search, true)).Items).Id);
        Assert.Contains((await Batch()).EnumerateArray(),row=>row.GetProperty("Id").GetGuid()==readyId&&row.GetProperty("Status").GetString()=="unchanged");
    }
}
