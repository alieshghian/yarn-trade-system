using System.Diagnostics;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Controllers;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Services;

namespace YarnTrade.Tests;

public sealed partial class SecurityBaselineTests
{
    // A CI runner has no access to the owner's restore. Run the same assertions on
    // a fresh catalog, pinned by independent name and GUID checks against master.
    internal static bool IsolatedPurchaseTests => Environment.GetEnvironmentVariable("YARN_ISOLATED_PURCHASE_TESTS") == "1";

    internal sealed record PurchaseFixture(IAsyncDisposable Owner, string Connection, Guid Id) : IAsyncDisposable
    {
        public ValueTask DisposeAsync() => Owner.DisposeAsync();
    }

    internal static async Task<PurchaseFixture?> PurchaseFixtureAsync()
    {
        if (!IsolatedPurchaseTests) return null;
        var sql = await A4SqlDatabase.CreateLatest();
        try
        {
            var builder = new Microsoft.Data.SqlClient.SqlConnectionStringBuilder(sql.Connection);
            var name = builder.InitialCatalog;
            Assert.Matches("^YarnTrade_A4_Test_[0-9a-f]{32}$",name);
            builder.InitialCatalog = "master";
            await using var master = new Microsoft.Data.SqlClient.SqlConnection(builder.ConnectionString);
            await master.OpenAsync();
            await using var lookup = master.CreateCommand();
            lookup.CommandText = "SELECT database_guid FROM sys.database_recovery_status WHERE database_id=DB_ID(@name)";
            lookup.Parameters.AddWithValue("@name", name);
            var id = Assert.IsType<Guid>(await lookup.ExecuteScalarAsync());
            Assert.NotEqual(Guid.Empty,id);
            await using var db = sql.Context();
            Assert.Equal(id,await db.Database.SqlQuery<Guid>($"SELECT database_guid AS Value FROM sys.database_recovery_status WHERE database_id=DB_ID()").SingleAsync());
            await LoadLogisticsSchema(db);
            var supplier = new Person { PersonCode="CI-SUP", DisplayName="CI supplier" };
            var partner = new Person { PersonCode="CI-PARTNER", DisplayName="CI partner" };
            var yarn = new YarnItem { Code="CI-YARN",NameFa="نخ",NameEn="CI yarn",
                YarnType = new YarnType { Code="CI",NameFa="نخ",NameEn="CI" } };
            var pack = new YarnDefinitionReference { FieldId="packaging", Name="گونی", NormalizedName="گونی" };
            var actor = new AppUser { Id=Guid.NewGuid(),UserName="CI-OP",IsActive=true };
            db.AddRange(actor,supplier,partner,yarn,pack,
                new SystemSetting { Key="YarnPurchase.RequireOrder", ValidFrom=new(2000,1,1), Value="false" },
                new YarnPackagingCoefficient { YarnId=yarn.Id, PackagingId=pack.Id, CbmPerTon=2 });
            var contract = await db.BusinessContractVersions.SingleAsync();
            contract.PartnerPersonId = partner.Id;
            contract.BusinessStructure = BusinessStructure.Partnership;
            await db.SaveChangesAsync();
            await db.Database.ExecuteSqlInterpolatedAsync($"INSERT dbo.YarnPurchaseTaxTerms(EffectiveFrom,VatPercent,RecordedBy) VALUES ('20000101',10,{actor.Id})");
            return new PurchaseFixture(sql,sql.Connection,id);
        }
        catch { await sql.DisposeAsync(); throw; }
    }

    [VolumeFact]
    public async Task Logistics_reports_and_persons_at_volume()
    {
        await using var sql=await A4SqlDatabase.CreateLatest();
        await VerifyLogisticsAtVolume(sql);

    }

    private static async Task LoadLogisticsSchema(YarnTrade.Api.Data.AppDbContext db)
    {
        var connection=db.Database.GetDbConnection();
        if(connection.State!=System.Data.ConnectionState.Open)await connection.OpenAsync();
        Assert.Matches("^YarnTrade_A4_Test_[0-9a-f]{32}$",connection.Database);
        var identity=await db.Database.SqlQuery<Guid>($"SELECT database_guid AS Value FROM sys.database_recovery_status WHERE database_id=DB_ID()").SingleAsync();
        var server=await db.Database.SqlQuery<string>($"SELECT CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')) AS Value").SingleAsync();
        var schema=Environment.GetEnvironmentVariable("YARN_LOGISTICS_TEST_SCRIPTS")??throw new InvalidOperationException("Set logistics schema directory");
        foreach(var file in Directory.GetFiles(schema,"*.up.sql").Order())
        {
            // Bind the original guard to this disposable database; never execute against the source restore.
            var ddl=(await File.ReadAllTextAsync(file)).Replace("YarnTrade_Phase1_20261127_173e8f",connection.Database)
                .Replace("YarnTrade_LocalPurchaseRestore_ac221c709d",connection.Database)
                .Replace("B0640345-DAFC-4A46-9D63-9B9A2E168285",identity.ToString())
                .Replace("477634B1-6254-44CE-9656-0A9CE6D36C86",identity.ToString())
                .Replace("DESKTOP-GPMG5JH",server.Replace("'","''"));
            await using var command=connection.CreateCommand();
            command.CommandText=ddl;await command.ExecuteNonQueryAsync();
        }
    }

    private static async Task VerifyLogisticsAtVolume(A4SqlDatabase sql)
    {
        await using var db=sql.Context();
        var connection=db.Database.GetDbConnection();
        await connection.OpenAsync();
        await LoadLogisticsSchema(db);
        // The bulk fixture can share this workstation with other tests. Keep service timings separate.
        await using var seed = connection.CreateCommand();
        seed.CommandTimeout = 180;
        seed.CommandText = """
            SET NOCOUNT ON;
            WITH d(i) AS (SELECT * FROM (VALUES(0),(1),(2),(3),(4),(5),(6),(7),(8),(9)) d(i))
            SELECT TOP(100000) CONVERT(int,ROW_NUMBER() OVER(ORDER BY (SELECT NULL))) i INTO #n FROM d a CROSS JOIN d b CROSS JOIN d c CROSS JOIN d e CROSS JOIN d f;
            INSERT dbo.Persons(Id,PersonCode,PersonType,DisplayName,PreferredLanguage,CreditLimitIRR,IsActive,PartnerKind,CreatedAtUtc)
            SELECT NEWID(),CONCAT('VOL-',i),0,CONCAT('Supplier ',i),'en',0,1,0,SYSUTCDATETIME() FROM #n;
            SELECT i,NEWID() bill,NEWID() container INTO #cargo FROM #n WHERE i<10000;
            INSERT dbo.YarnPurchaseBillsOfLading(Id,BillNumber) SELECT bill,CONCAT('B',i) FROM #cargo;
            INSERT dbo.YarnPurchaseShipmentContainers(Id,BillOfLadingId,ContainerNumber,ContainerType,VerifiedPayloadKg,TransportMode)
                SELECT container,bill,CONCAT('C',i),'40HC',27000,'SEA' FROM #cargo;
            INSERT dbo.YarnLoadingDocuments SELECT bill,1000+i FROM #cargo;
            UPDATE dbo.YarnJourneyNumbers SET LastNumber=10999 WHERE Prefix='L';
            INSERT dbo.YarnShipmentJourney(ContainerId,LoadedOn,Origin,Destination) SELECT container,'2025-01-01','CN','IR' FROM #cargo;
            INSERT dbo.YarnLoadingContributions(Id,ContainerId,SupplierId,PurchaseKind,Description,Packaging,Packages,NetKg,GrossKg,Cbm)
                SELECT NEWID(),c.container,p.Id,'DIRECT','sample','CARTON',1,30,31,1 FROM #cargo c JOIN Persons p ON p.PersonCode=CONCAT('VOL-',c.i);
            """;
        await seed.ExecuteNonQueryAsync();
        var runtime=new YarnPurchaseRuntime(true,true);
        var api=new YarnPurchasePhaseOneController(db,new PostingService(db,null!,null!,runtime),runtime);
        var party=await db.Persons.Where(p=>p.PersonCode=="VOL-100000").Select(p=>p.Id).SingleAsync();
        var today=DateOnly.FromDateTime(DateTime.Today);
        var timer=Stopwatch.StartNew();
        var load=Assert.IsType<OkObjectResult>(await api.LoadJourney(new(today,"CN","IR","B10000","C10000","40HC","SEA",
            [new(Guid.NewGuid(),party,"DIRECT",null,"sample","CARTON",1,30,31,1)],false),default));
        var saved=JsonSerializer.SerializeToElement(load.Value);
        Assert.Equal("L11000",saved.GetProperty("number").GetString());
        var id=saved.GetProperty("Id").GetGuid();Console.WriteLine($"load_10000_ms={timer.Elapsed.TotalMilliseconds:F2}");
        foreach(var stage in new[]{"loaded","shipped","arrived","cleared"})
        {
            if(stage!="loaded")
            {
                timer.Restart();
                Assert.IsType<OkObjectResult>(await api.ConfirmJourney(stage,new([id],today),default));
                Console.WriteLine($"{stage}_write_ms={timer.Elapsed.TotalMilliseconds:F2}");
            }
            timer.Restart();
            var page=Assert.IsType<OkObjectResult>(await api.JourneyReport(stage,new(PageSize:25,Search:"C10000",SearchMode:"exact"),default));
            Assert.Contains("C10000",JsonSerializer.Serialize(page.Value));
            Console.WriteLine($"{stage}_report_ms={timer.Elapsed.TotalMilliseconds:F2}");
        }
        timer.Restart();
        var people=await new PersonsGridController(db).Query(new(Page:1,PageSize:25,Search:"VOL-100000",SearchMode:"exact"),default);
        Assert.Contains("VOL-100000",JsonSerializer.Serialize((people.Result as OkObjectResult)?.Value??people.Value));
        Console.WriteLine($"person_search_100000_ms={timer.Elapsed.TotalMilliseconds:F2}");
        var translated=await new PersonsGridController(db).Query(new(PageSize:10,Search:"VOL-۱۰۰۰۰۰",SearchMode:"exact"),default);
        Assert.Contains("VOL-100000",JsonSerializer.Serialize((translated.Result as OkObjectResult)?.Value??translated.Value));
        var billId=await db.Database.SqlQuery<Guid>($"SELECT BillOfLadingId AS Value FROM dbo.YarnPurchaseShipmentContainers WHERE Id={id}").SingleAsync();
        var result=Assert.IsType<OkObjectResult>(await api.IssueLoadingInvoices(billId,today,default));
        var draft=Assert.Single(Assert.IsType<List<YarnPurchasePhaseOneController.LoadingInvoiceResult>>(result.Value));
        var invoice=await db.PurchaseInvoices.Include(p=>p.Items).SingleAsync(p=>p.Id==draft.Id);
        var line=Assert.Single(invoice.Items);
        var yarn=new YarnItem{Code="RECEIPT-1",NameFa="نخ رسید",NameEn="Receipt yarn",
            YarnType=new YarnType{Code="REC",NameFa="نخ",NameEn="Yarn"}};
        var warehouse=new Warehouse{Code="REC",NameFa="انبار",NameEn="Receiving warehouse"};
        var actor=new AppUser{Id=Guid.NewGuid(),UserName="receiver"};
        db.AddRange(yarn,warehouse,actor);
        line.YarnItemId=yarn.Id;line.UnitPriceUSD=1;invoice.Currency=Currency.USD;
        await db.SaveChangesAsync();
        var version=await db.Database.SqlQuery<byte[]>($"SELECT RowVersion AS Value FROM dbo.YarnPurchaseShipmentContainers WHERE Id={id}").SingleAsync();
        var posting=new PostingService(db,null!,null!,runtime);
        YarnReceiptActual[] actual=[new(line.Id,29,30,1,"short weight")];
        Assert.Equal("INVALID_RECEIPT_DATE",await posting.ReceiveYarnContainerAsync(id,warehouse.Id,actor.Id,version,actual,default,today.AddDays(-1)));
        timer.Restart();
        async Task<string> Receive()
        {
            await using var separate=sql.Context();
            return await new PostingService(separate,null!,null!,runtime).ReceiveYarnContainerAsync(id,warehouse.Id,actor.Id,version,actual,default,today);
        }
        var outcomes=await Task.WhenAll(Receive(),Receive());
        Assert.Equal(new[]{"ALREADY_RECEIVED","RECEIVED"},outcomes.Order().ToArray());
        Console.WriteLine($"warehouse_concurrent_receipt_ms={timer.Elapsed.TotalMilliseconds:F2}");
        Assert.Equal("ALREADY_RECEIVED",await posting.ReceiveYarnContainerAsync(id,warehouse.Id,actor.Id,version,actual,default,today));
        Assert.Equal("RECEIPT_ALREADY_DIFFERS",await posting.ReceiveYarnContainerAsync(id,warehouse.Id,actor.Id,version,actual,default,today.AddDays(-1)));
        Assert.Equal(29,await db.InventoryMovements.Where(m=>m.PurchaseInvoiceItemId==line.Id).SumAsync(m=>m.Quantity));
        Assert.Equal(1,await db.InventoryMovements.CountAsync(m=>m.PurchaseInvoiceItemId==line.Id));
        async Task<JsonElement> DeliveredLine()
        {
            var response = Assert.IsType<OkObjectResult>(await api.QueryReceipt(id, new(PageSize: 25), default));
            var page = JsonSerializer.SerializeToElement(response.Value);
            Assert.Equal(1, page.GetProperty("Total").GetInt32());
            return page.GetProperty("Items")[0];
        }
        var delivered = await DeliveredLine();
        Assert.Equal(29, delivered.GetProperty("ReceivedNetKg").GetDecimal());
        Assert.Equal(30, delivered.GetProperty("NetWeightKg").GetDecimal());
        Assert.Equal("short weight", delivered.GetProperty("Reason").GetString());
        var currentVersion = await db.Database.SqlQuery<byte[]>($"SELECT RowVersion AS Value FROM dbo.YarnPurchaseShipmentContainers WHERE Id={id}").SingleAsync();
        var allocation = delivered.GetProperty("Id").GetGuid();
        async Task<string> RecordBalance()
        {
            await using var requestDb = sql.Context();
            return await new PostingService(requestDb, null!, null!, runtime)
                .ReconcileYarnReceiptAsync(id, allocation, actor.Id, currentVersion, "balance delivered", default);
        }
        Assert.Equal("RECONCILED", await RecordBalance());
        Assert.Equal("ALREADY_RECONCILED", await RecordBalance());
        Assert.Equal(30, (await DeliveredLine()).GetProperty("ReceivedNetKg").GetDecimal());
        Assert.Equal(30, await db.InventoryMovements.Where(m => m.PurchaseInvoiceItemId == line.Id).SumAsync(m => m.Quantity));
    }
}

