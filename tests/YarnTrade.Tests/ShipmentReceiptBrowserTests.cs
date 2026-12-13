using System.Diagnostics;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;

namespace YarnTrade.Tests;

public sealed partial class SecurityBaselineTests
{
    private sealed class ShipmentBrowserFactAttribute : FactAttribute
    {
        public ShipmentBrowserFactAttribute()
        {
            if (Environment.GetEnvironmentVariable("YARN_SHIPPING_BROWSER_TEST") != "1")
                Skip = "Requires the development browser and a disposable local SQL database.";
        }
    }

    [ShipmentBrowserFact]
    public async Task Shipment_receipt_browser_HTTP_and_SQL_roundtrip()
    {
        var frontend = Environment.GetEnvironmentVariable("YARN_LOGISTICS_FRONTEND")
            ?? throw new InvalidOperationException("Set YARN_LOGISTICS_FRONTEND to the canonical frontend directory.");
        var fixedPorts = !ReusableA4SqlFixture.HostedDisposable;
        var frontendPort = fixedPorts ? 5173 : 5175;
        if (fixedPorts)
        {
            var listeners = System.Net.NetworkInformation.IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners();
            Assert.DoesNotContain(listeners, endpoint => endpoint.Port is 5173 or 5224);
        }
        await using var sql=await A4SqlDatabase.CreateLatest();
        await using var db=sql.Context();
        await LoadLogisticsSchema(db);
        await using var host=await CreateApp(new()
        {
            ["AllowedHosts"]="127.0.0.1",["Cors:Origins:0"]=$"http://127.0.0.1:{frontendPort}",["Security:PublicAppOrigin"]=$"http://127.0.0.1:{frontendPort}",
            ["Security:DevelopmentAutoLogin:Enabled"]="true"
        },environment:"Development",sqlConnection:sql.Connection,sqlRetries:true,logisticsBrowser:true);
        await CreateUser(host.App,"admin@yarntrade.local","Administrator");
        var today=DateOnly.FromDateTime(DateTime.Today);
        var supplier=new Person{PersonCode="SHIP-TEST",DisplayName="تأمین‌کننده آزمایشی"};
        var warehouse=new Warehouse{Code="SHIP-TEST",NameFa="انبار آزمایش حمل",NameEn="Shipping fixture warehouse"};
        var yarn=new YarnItem{Code="SHIP-TEST",NameFa="نخ آزمون حمل",NameEn="Shipping fixture yarn",
            YarnType=new YarnType{Code="SHIP-TEST",NameFa="نخ",NameEn="Yarn"}};
        var invoice=new PurchaseInvoice{InternalNumber="KF9001",InvoiceDate=today,SupplierId=supplier.Id,
            Currency=Currency.USD,TotalNetWeight=30,TotalGrossWeight=31,TotalPackages=1,Items=[
                new PurchaseInvoiceItem{YarnItemId=yarn.Id,OriginalDescription=yarn.NameFa,LineNumber=1,NetWeight=30,GrossWeight=31,PackageCount=1,UnitPriceUSD=2}
            ]};
        db.AddRange(supplier,warehouse,yarn,invoice);
        await db.SaveChangesAsync();
        var bill=Guid.NewGuid();var container=Guid.NewGuid();var allocation=Guid.NewGuid();
        var item=invoice.Items.Single().Id;
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT dbo.YarnPurchaseBillsOfLading(Id,BillNumber) VALUES({bill},'SHIP-BILL-E2E');
            INSERT dbo.YarnPurchaseShipmentContainers(Id,BillOfLadingId,ContainerNumber,ContainerType,VerifiedPayloadKg,TransportMode)
                VALUES({container},{bill},'SHIP-BOX-E2E','40HC',27000,'SEA');
            INSERT dbo.YarnShipmentJourney(ContainerId,LoadedOn,Origin,Destination) VALUES({container},{today},'CN','IR');
            INSERT dbo.YarnLoadingDocuments(BillId,Number) VALUES({bill},9001);
            INSERT dbo.YarnPurchaseCargoAllocations(Id,ShipmentContainerId,PurchaseInvoiceItemId,AllocatedQuantityKg,PackageCount,
                NetWeightKg,GrossWeightKg,CommercialCbm,Status,Packaging)
                VALUES({allocation},{container},{item},30,1,30,31,1,'Allocated','CARTON');
            """);
        var identity=await db.Database.SqlQuery<Guid>($"SELECT database_guid AS Value FROM sys.database_recovery_status WHERE database_id=DB_ID()").SingleAsync();
        var start=new ProcessStartInfo("node")
        {
            WorkingDirectory=frontend,UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true
        };
        start.ArgumentList.Add("tests/shipment-real.browser.mjs");
        start.Environment["YARN_LOGISTICS_FIXED_PORTS"]=fixedPorts ? "1" : "0";
        start.Environment["YARN_LOGISTICS_API"]=host.Client.BaseAddress!.GetLeftPart(UriPartial.Authority);
        start.Environment["YARN_LOGISTICS_WAREHOUSE"]=warehouse.Id.ToString("D");
        start.Environment["YARN_LOGISTICS_CONTAINER"]=container.ToString("D");
        start.Environment["YARN_LOGISTICS_DB_PROOF"]=identity.ToString("D");
        using var browser=Process.Start(start)??throw new InvalidOperationException("Browser test did not start.");
        var output=browser.StandardOutput.ReadToEndAsync();
        var errors=browser.StandardError.ReadToEndAsync();
        using var timeout=new CancellationTokenSource(TimeSpan.FromMinutes(4));
        try{await browser.WaitForExitAsync(timeout.Token);}
        catch(OperationCanceledException){if(!browser.HasExited)browser.Kill(entireProcessTree:true);throw;}
        Assert.True(browser.ExitCode==0,await output+Environment.NewLine+await errors);
        Console.WriteLine(await output);
        db.ChangeTracker.Clear();
        Assert.Equal(today,await db.Database.SqlQuery<DateOnly?>($"""
            SELECT ClearedOn AS Value FROM dbo.YarnShipmentJourney WHERE ContainerId={container}
            """).SingleAsync());
        Assert.Equal(2,await db.Database.SqlQuery<int>($"SELECT COUNT(*) AS Value FROM dbo.YarnDomesticReceiptChanges").SingleAsync());
        Assert.Equal(2,await db.Database.SqlQuery<int>($"SELECT COUNT(*) AS Value FROM dbo.YarnDomesticReceiptObservations").SingleAsync());
        Assert.False(await db.Database.SqlQuery<int>($"SELECT 1 AS Value FROM dbo.YarnActiveDomesticReceiptLines").AnyAsync());
        var stock=await db.InventoryMovements.Where(x=>x.PurchaseInvoiceItemId==item).Select(x=>x.Quantity).OrderBy(q=>q).ToListAsync();
        Assert.Equal(new decimal[]{-28,-27,27,28},stock);
        Assert.Equal(0,await db.InventoryLayers.Where(x=>x.PurchaseInvoiceItemId==item).SumAsync(x=>x.RemainingQuantity));
        Assert.Equal(2,await db.AuditLogs.CountAsync(x=>x.EntityName=="YarnDomesticReceipt"&&x.PreviousValueJson!=null&&x.NewValueJson!=null));
        Console.WriteLine(JsonSerializer.Serialize(new{test="shipping-browser-http-sql",isolatedDatabase=identity,movements=stock.Count,net=stock.Sum()}));
    }
}
