using System.Diagnostics;
using System.Net.Http.Json;
using System.Net.Http.Headers;
using System.Data.Common;
using System.Collections.Concurrent;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;

namespace YarnTrade.Tests;

public sealed partial class SecurityBaselineTests
{
    private sealed class VolumeFactAttribute : FactAttribute
    {
        public VolumeFactAttribute()
        {
            if (Environment.GetEnvironmentVariable("YARN_VOLUME_TEST") != "1")
                Skip = "Explicit large-volume SQL integration run.";
        }
    }

    [VolumeFact]
    public async Task Twenty_four_users_save_purchase_and_sale_documents_concurrently()
    {
        await using var fixture = await A5Create(credit:false, schedules:false);
        await VerifyConcurrentDocumentEntry(fixture);
    }

    [VolumeFact]
    public async Task Twenty_four_users_save_and_prepare_dispatch_orders_concurrently()
    {
        await using var fixture = await A5Create(credit:false, schedules:false);
        await VerifyConcurrentDocumentEntry(fixture, dispatchOnly:true);
    }

    private static async Task VerifyConcurrentDocumentEntry(A5Fixture fixture, bool dispatchOnly = false)
    {
        var failures = new VolumeSqlFailures();
        await using var host = await CreateApp(new() { ["Security:Authentication:PermitLimit"]="100" },
            sqlConnection:fixture.Sql.Connection,sqlInterceptor:failures,sqlRetries:true);
        const int users = 24, rounds = 100;
        var clients = new List<HttpClient>();
        try
        {
            for (int user=0; user<users; user++)
            {
                string email = $"volume-{user}@example.test";
                await CreateUser(host.App,email,"Administrator");
                var token = await Login(host,email);
                var client = host.App.GetTestClient();
                client.BaseAddress=host.Client.BaseAddress;
                client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer",token.AccessToken);
                clients.Add(client);
            }
            var sale=fixture.Sale;
            if (!dispatchOnly)
            {
                var reservations=await Task.WhenAll(clients.Select(async c=>{
                    using var r=await c.PostAsync("/api/sales/reserve-number",null);
                    r.EnsureSuccessStatusCode();
                    return (await r.Content.ReadFromJsonAsync<System.Text.Json.JsonElement>()).GetProperty("number").GetString();
                }));
                Assert.Equal(users,reservations.Distinct().Count());
            }
            var seller=new Person{PersonCode="MIX-SELLER",DisplayName="Sales representative",Roles=[new PersonRole{Role="Seller"}]};
            await using(var setup=fixture.Sql.Context())
            {
                setup.Persons.Add(seller);
                setup.Add(new PersonRole{PersonId=sale.CustomerId,Role="Customer"});
                await setup.SaveChangesAsync();
            }
            var start=new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            async Task<double[]> Work(int user)
            {
                var samples=new double[rounds];
                await start.Task;
                for(int i=0;i<rounds;i++)
                {
                    var number=$"MIX-{user:D2}-{i:D3}";
                    var timer=Stopwatch.StartNew();
                    using var response=(i+user)%2==0
                        ? await clients[user].PostAsJsonAsync("/api/sales/entry",new {id=Guid.NewGuid(),number,date=sale.SaleDate,
                            buyerId=sale.CustomerId,sellerId=seller.Id,warehouseId=sale.WarehouseId,
                            items=new[]{new {yarnItemId=sale.Items[0].YarnItemId,netKg=3,packages=2,unitPriceIRR=7500}}})
                        : await clients[user].PostAsJsonAsync("/api/purchases",new PurchaseInvoice {InternalNumber=number,
                            InvoiceDate=sale.SaleDate,SupplierId=sale.CustomerId,
                            Items=[new PurchaseInvoiceItem {LineNumber=1,OriginalDescription=number,YarnItemId=sale.Items[0].YarnItemId,
                                PackageCount=2,NetWeight=3,GrossWeight=4,UnitPriceUSD=2,GoodsAmountUSD=6}]});
                    response.EnsureSuccessStatusCode();
                    samples[i]=timer.Elapsed.TotalMilliseconds;
                }
                return samples;
            }
            await using var db=fixture.Sql.Context();
            if (!dispatchOnly)
            {
                var workers=Enumerable.Range(0,users).Select(Work).ToArray();
                start.SetResult();
                var results=(await Task.WhenAll(workers)).SelectMany(x=>x).Order().ToArray();
                var purchases=db.PurchaseInvoices.Where(x=>x.InternalNumber.StartsWith("MIX-"));
                var sales=db.Sales.Where(x=>x.SaleNumber.StartsWith("MIX-"));
                Assert.Equal(1200,await purchases.CountAsync());
                Assert.Equal(1200,await sales.CountAsync());
                Assert.Equal(1200,await purchases.CountAsync(x=>x.Items.Count==1 && x.Items.Any(i=>i.OriginalDescription==x.InternalNumber && i.NetWeight==3 && i.PackageCount==2)));
                Assert.Equal(1200,await sales.CountAsync(x=>x.Items.Count==1 && x.Items.Any(i=>i.Quantity==3 && i.CashUnitPriceSnapshotIRR==7500)));
                Assert.Equal(1200,await db.SaleWarehouseReleases.CountAsync(x=>sales.Any(s=>s.Id==x.SaleId)&&x.Stage=="Requested"));
                Console.WriteLine($"identities={users} requests={results.Length} p50_ms={results[1199]:F2} p95_ms={results[2279]:F2} max_ms={results[^1]:F2}");
            }

            var color = new YarnColor { YarnId=sale.Items[0].YarnItemId, Value="1900", NormalizedValue="1900" };
            db.Add(color);
            await db.SaveChangesAsync();
            var dispatchResults = await Task.WhenAll(clients.Select(async dispatchClient =>
            {
                var elapsed = Stopwatch.StartNew();
                using var result = await dispatchClient.PostAsJsonAsync("/api/dispatch-orders", new
                {
                    id=Guid.NewGuid(), customerId=sale.CustomerId, date=sale.SaleDate, allowImmediateIssue=false,
                    items=new[] { new { yarnId=color.YarnId, colorId=color.Id, netKg=20m } }
                });
                if (!result.IsSuccessStatusCode)
                    Assert.Fail(await result.Content.ReadAsStringAsync() + "\n" + string.Join("\n", failures.Errors));
                var save = elapsed.Elapsed.TotalMilliseconds;
                var order = await result.Content.ReadFromJsonAsync<System.Text.Json.JsonElement>();
                var path = "/api/dispatch-orders/" + order.GetProperty("id").GetGuid();
                var savedOrder = await dispatchClient.GetFromJsonAsync<System.Text.Json.JsonElement>(path);
                Assert.Equal(20m, Assert.Single(savedOrder.GetProperty("items").EnumerateArray()).GetProperty("netKg").GetDecimal());
                var saveAndRead = elapsed.Elapsed.TotalMilliseconds;
                using var prepare = await dispatchClient.PostAsJsonAsync(path + "/prepare", new
                {
                    date=sale.SaleDate, rowVersion=savedOrder.GetProperty("header").GetProperty("rowVersion").GetString(),
                    items=new[] { new { orderLineNumber=1, warehouseId=sale.WarehouseId, packages=1, netKg=20m } }
                });
                if (!prepare.IsSuccessStatusCode)
                    Assert.Fail(await prepare.Content.ReadAsStringAsync() + "\n" + string.Join("\n", failures.Errors));
                var release = await prepare.Content.ReadFromJsonAsync<System.Text.Json.JsonElement>();
                return (Order:order.GetProperty("number").GetString(), Release:release.GetProperty("releaseNumber").GetString(),
                    Save:save, SaveAndRead:saveAndRead, EndToEnd:elapsed.Elapsed.TotalMilliseconds);
            }));
            Assert.Equal(users,dispatchResults.Select(order=>order.Order).Distinct().Count());
            Assert.Equal(users,dispatchResults.Select(order=>order.Release).Distinct().Count());
            Console.WriteLine($"dispatch_identities={users} dispatch_save_max_ms={dispatchResults.Max(order=>order.Save):F2} dispatch_save_and_read_max_ms={dispatchResults.Max(order=>order.SaveAndRead):F2} dispatch_to_prepared_max_ms={dispatchResults.Max(order=>order.EndToEnd):F2}");
            foreach (var error in failures.Errors.Distinct()) Console.WriteLine("SQL retry evidence: " + error);
            Assert.DoesNotContain(failures.Errors, error => error.StartsWith("1205:", StringComparison.Ordinal) && error.Contains("DispatchOrderItems", StringComparison.Ordinal));
        }
        finally { foreach(var client in clients) client.Dispose(); }
    }

    private sealed class VolumeSqlFailures : DbCommandInterceptor
    {
        public ConcurrentQueue<string> Errors { get; } = new();

        public override Task CommandFailedAsync(DbCommand command, CommandErrorEventData eventData, CancellationToken cancellationToken = default)
        {
            if (eventData.Exception is SqlException error)
                Errors.Enqueue($"{error.Number}: {error.Message} [{command.CommandText.Split('\n')[0]}]");
            return Task.CompletedTask;
        }
    }

    [VolumeFact]
    public async Task Sales_volume_half_million_goods_and_twenty_thousand_saved_documents()
    {
        var target = Environment.GetEnvironmentVariable("YARN_WRITE_DOCUMENTS") switch
        {
            null or "20000" => 20_000,
            "100000" => 100_000,
            "500000" => 500_000,
            _ => throw new ArgumentException("Expected 20000, 100000, or 500000 documents.")
        };
        var probe = Environment.GetEnvironmentVariable("YARN_WRITE_TIMING") == "1" ? new SalesWriteCommandTelemetry() : null;
        await using var fixture = await A5Create(credit:false, schedules:false, interceptor: probe);
        await using var db = fixture.Sql.Context();
        db.Database.SetCommandTimeout(300);
        if (probe is not null)
        {
            Assert.Matches("^YarnTrade_A4_Test_[0-9a-f]{32}$", db.Database.GetDbConnection().Database);
            await db.Database.ExecuteSqlRawAsync("ALTER DATABASE CURRENT SET QUERY_STORE = ON (OPERATION_MODE = READ_WRITE, QUERY_CAPTURE_MODE = AUTO)");
        }
        // Clone the fixture's real, fully populated SKU, preserving schema defaults and foreign keys.
        // The helper creates and cleans up a uniquely named disposable database.
        await db.Database.ExecuteSqlRawAsync("""
            DECLARE @columns nvarchar(max), @values nvarchar(max);
            SELECT @columns=STRING_AGG(CAST(QUOTENAME(name) AS nvarchar(max)), ',') WITHIN GROUP (ORDER BY column_id),
                   @values=STRING_AGG(CAST(CASE name WHEN 'Id' THEN 'NEWID()' WHEN 'Code' THEN 'CONCAT(''LOAD-'', n.i)'
                       ELSE 's.'+QUOTENAME(name) END AS nvarchar(max)), ',') WITHIN GROUP (ORDER BY column_id)
            FROM sys.columns WHERE object_id=OBJECT_ID('dbo.YarnItems') AND system_type_id<>189 AND is_computed=0 AND is_identity=0;
            DECLARE @sql nvarchar(max)=N'WITH d(v) AS (SELECT v FROM (VALUES(0),(1),(2),(3),(4),(5),(6),(7),(8),(9)) d(v)),
                n(i) AS (SELECT TOP(500000) ROW_NUMBER() OVER(ORDER BY (SELECT NULL)) FROM d a CROSS JOIN d b CROSS JOIN d c CROSS JOIN d e CROSS JOIN d f CROSS JOIN d g)
                INSERT dbo.YarnItems ('+@columns+') SELECT '+@values+' FROM n CROSS JOIN (SELECT * FROM dbo.YarnItems WHERE Code=''A5-Y'') s';
            EXEC sp_executesql @sql;
            """);
        Assert.Equal(500000, await db.YarnItems.CountAsync(x=>x.Code.StartsWith("LOAD-")));
        var client = fixture.Host.Client;
        var baseline = fixture.Sale;
        using var timings = new StringWriter();
        var samples = new List<double>(10000);
        using var process = Process.GetCurrentProcess();
        var processCpu = process.TotalProcessorTime;
        var allocated = GC.GetTotalAllocatedBytes();
        var gcCollections = Enumerable.Range(0, 3).Select(GC.CollectionCount).ToArray();
        var capacity = probe is null ? null : await ReadSalesWriteCapacity(db);
        for (var n = 1; n <= target; n++)
        {
            var draft = new Sale { SaleNumber = $"LOAD-{n:D6}", SaleDate=baseline.SaleDate,
                CustomerId=baseline.CustomerId, SellerId=baseline.SellerId, WarehouseId=baseline.WarehouseId,
                Items=[new SaleItem { YarnItemId=baseline.Items[0].YarnItemId, Quantity=2, CashUnitPriceSnapshotIRR=1000 }] };
            var timer=Stopwatch.StartNew();
            using var response=await client.PostAsJsonAsync("/api/sales",draft);
            response.EnsureSuccessStatusCode();
            var elapsed=timer.Elapsed.TotalMilliseconds;
            samples.Add(elapsed);
            if(n % 10000 != 0) continue;
            var saved=await response.Content.ReadFromJsonAsync<Sale>();
            timer.Restart();
            Assert.Equal(2, (await db.SaleItems.AsNoTracking().SingleAsync(i=>i.SaleId==saved!.Id)).Quantity);
            var readMs=timer.Elapsed.TotalMilliseconds;
            timer.Restart();
            Assert.NotNull(await db.YarnItems.Where(i=>i.Code=="LOAD-"+n).Select(i=>new {i.Id,i.Code}).SingleOrDefaultAsync());
            samples.Sort();
            var measurement = $"documents={n} save_sample_ms={elapsed:F2} save_p50_ms={samples[4999]:F2} save_p95_ms={samples[9499]:F2} save_p99_ms={samples[9899]:F2} verify_line_ms={readMs:F2} sku_lookup_ms={timer.Elapsed.TotalMilliseconds:F2}";
            timings.WriteLine(measurement);
            if (probe is not null)
            {
                var nextCapacity = await ReadSalesWriteCapacity(db);
                var nextCpu = process.TotalProcessorTime;
                var nextAllocated = GC.GetTotalAllocatedBytes();
                var nextGc = Enumerable.Range(0, 3).Select(GC.CollectionCount).ToArray();
                Console.WriteLine(measurement);
                Console.WriteLine(System.Text.Json.JsonSerializer.Serialize(new
                {
                    documents = n, apiAndTestCpuMs = (nextCpu - processCpu).TotalMilliseconds,
                    apiAndTestAllocatedBytes = nextAllocated - allocated,
                    collections = nextGc.Zip(gcCollections, (next, previous) => next - previous),
                    sqlDataReadStallMs = nextCapacity.DataStall - capacity!.DataStall,
                    sqlLogWriteStallMs = nextCapacity.LogStall - capacity.LogStall,
                    sqlLogWrites = nextCapacity.LogWrites - capacity.LogWrites,
                    sqlDataPages = nextCapacity.DataPages,
                    sqlLogPages = nextCapacity.LogPages,
                    sqlLogUsedBytes = nextCapacity.UsedLogBytes,
                    sqlIndexStats = await SalesWriteIndexStats(db),
                    sqlStoreWaits = await SalesWriteQueryStore(db),
                    sqlStorePlans = await SalesWriteQueryPlans(db),
                    commands = probe.TakeInterval()
                }));
                (processCpu, allocated, gcCollections, capacity) = (nextCpu, nextAllocated, nextGc, nextCapacity);
            }
            samples.Clear();
        }
        Assert.Equal(target, await db.Sales.CountAsync(s=>s.SaleNumber.StartsWith("LOAD-")));
        // Use the fixture's funded sale for the actual inventory issue.
        using var posted=await fixture.Post(new {});
        posted.EnsureSuccessStatusCode();
        Assert.Equal(DocumentStatus.Posted,(await db.Sales.AsNoTracking().SingleAsync(s=>s.Id==baseline.Id)).Status);
        Console.WriteLine(timings.ToString());
    }

    private sealed record WriteCapacity(long DataStall, long LogStall, long LogWrites, long DataPages, long LogPages, long UsedLogBytes);

    private static async Task<object[]> SalesWriteQueryStore(AppDbContext db)
    {
        await db.Database.ExecuteSqlRawAsync("EXEC sys.sp_query_store_flush_db");
        var connection = db.Database.GetDbConnection();
        await connection.OpenAsync();
        try
        {
            await using var command = connection.CreateCommand();
            command.CommandText = """
                SELECT TOP (12) w.wait_category_desc, SUM(w.total_query_wait_time_ms)
                FROM sys.query_store_wait_stats w JOIN sys.query_store_plan p ON p.plan_id=w.plan_id
                JOIN sys.query_store_query q ON q.query_id=p.query_id
                JOIN sys.query_store_query_text t ON t.query_text_id=q.query_text_id
                WHERE CHARINDEX(N'INSERT INTO [Sales]',t.query_sql_text)>0 OR CHARINDEX(N'INSERT INTO [SaleItems]',t.query_sql_text)>0
                GROUP BY w.wait_category_desc ORDER BY SUM(w.total_query_wait_time_ms) DESC;
                """;
            await using var reader = await command.ExecuteReaderAsync();
            var waits = new List<object>();
            while (await reader.ReadAsync())
                waits.Add(new { category = reader.GetString(0), cumulativeMs = reader.GetInt64(1) });
            return waits.ToArray();
        }
        finally { await connection.CloseAsync(); }
    }

    private static async Task<WriteCapacity> ReadSalesWriteCapacity(AppDbContext db)
    {
        var connection = db.Database.GetDbConnection();
        await connection.OpenAsync();
        try
        {
            await using var command = connection.CreateCommand();
            command.CommandText = """
                SELECT SUM(CASE WHEN f.type=0 THEN v.io_stall_read_ms ELSE 0 END),
                       SUM(CASE WHEN f.type=1 THEN v.io_stall_write_ms ELSE 0 END),
                       SUM(CASE WHEN f.type=1 THEN v.num_of_writes ELSE 0 END),
                       SUM(CASE WHEN f.type=0 THEN CONVERT(bigint,f.size) ELSE 0 END),
                       SUM(CASE WHEN f.type=1 THEN CONVERT(bigint,f.size) ELSE 0 END),
                       (SELECT used_log_space_in_bytes FROM sys.dm_db_log_space_usage)
                FROM sys.dm_io_virtual_file_stats(DB_ID(),NULL) v
                JOIN sys.database_files f ON f.file_id=v.file_id;
                """;
            await using var reader = await command.ExecuteReaderAsync();
            Assert.True(await reader.ReadAsync());
            return new(reader.GetInt64(0), reader.GetInt64(1), reader.GetInt64(2), reader.GetInt64(3), reader.GetInt64(4), reader.GetInt64(5));
        }
        finally { await connection.CloseAsync(); }
    }

    private static async Task<object[]> SalesWriteIndexStats(AppDbContext db)
    {
        var connection = db.Database.GetDbConnection();
        await connection.OpenAsync();
        try
        {
            await using var command = connection.CreateCommand();
            command.CommandText = """
                SELECT OBJECT_NAME(i.object_id), i.name, p.rows, p.last_updated, p.modification_counter
                FROM sys.indexes i
                OUTER APPLY sys.dm_db_stats_properties(i.object_id,i.index_id) p
                WHERE i.object_id IN (OBJECT_ID(N'dbo.Sales'),OBJECT_ID(N'dbo.SaleItems')) AND i.index_id>0
                ORDER BY i.object_id,i.index_id;
                """;
            await using var reader = await command.ExecuteReaderAsync();
            var indexes = new List<object>();
            while (await reader.ReadAsync())
                indexes.Add(new { table = reader.GetString(0), index = reader.GetString(1),
                    rowsAtUpdate = reader.IsDBNull(2) ? null : (long?)reader.GetInt64(2),
                    statisticsUpdated = reader.IsDBNull(3) ? null : (DateTime?)reader.GetDateTime(3),
                    changesSinceUpdate = reader.IsDBNull(4) ? null : (long?)reader.GetInt64(4) });
            return indexes.ToArray();
        }
        finally { await connection.CloseAsync(); }
    }

    private static async Task<object[]> SalesWriteQueryPlans(AppDbContext db)
    {
        var connection = db.Database.GetDbConnection();
        await connection.OpenAsync();
        try
        {
            await using var command = connection.CreateCommand();
            command.CommandText = """
                SELECT p.plan_id, SUM(r.count_executions),
                    SUM(r.avg_logical_io_reads*r.count_executions),
                    SUM(r.avg_cpu_time*r.count_executions)
                FROM sys.query_store_runtime_stats r JOIN sys.query_store_plan p ON p.plan_id=r.plan_id
                JOIN sys.query_store_query q ON q.query_id=p.query_id
                JOIN sys.query_store_query_text t ON t.query_text_id=q.query_text_id
                WHERE CHARINDEX(N'INSERT INTO [Sales]',t.query_sql_text)>0 OR CHARINDEX(N'INSERT INTO [SaleItems]',t.query_sql_text)>0
                GROUP BY p.plan_id ORDER BY p.plan_id;
                """;
            await using var reader = await command.ExecuteReaderAsync();
            var plans = new List<object>();
            while (await reader.ReadAsync())
                plans.Add(new { planId = reader.GetInt64(0), executions = reader.GetInt64(1),
                    logicalReads = reader.GetDouble(2), cpuMicroseconds = reader.GetDouble(3) });
            return plans.ToArray();
        }
        finally { await connection.CloseAsync(); }
    }

    private sealed class SalesWriteCommandTelemetry : DbCommandInterceptor
    {
        private readonly ConcurrentDictionary<string, ConcurrentQueue<double>> durations = new();

        private void Measure(DbCommand command, CommandExecutedEventData timing)
        {
            var firstSql = command.CommandText.Split('\n').Select(line => line.Trim())
                .FirstOrDefault(line => !string.IsNullOrEmpty(line) && !line.StartsWith("SET ", StringComparison.Ordinal)) ?? "";
            var key = firstSql[..Math.Min(firstSql.Length, 90)];
            durations.GetOrAdd(key, _ => new()).Enqueue(timing.Duration.TotalMilliseconds);
        }

        public override ValueTask<DbDataReader> ReaderExecutedAsync(DbCommand command, CommandExecutedEventData eventData, DbDataReader result,
            CancellationToken cancellationToken = default)
        {
            Measure(command, eventData);
            return new(result);
        }

        public override ValueTask<int> NonQueryExecutedAsync(DbCommand command, CommandExecutedEventData eventData, int result,
            CancellationToken cancellationToken = default)
        {
            Measure(command, eventData);
            return new(result);
        }

        public object[] TakeInterval()
        {
            var groups = durations.ToArray();
            durations.Clear();
            return groups.OrderByDescending(group => group.Value.Count).Take(12).Select(group =>
            {
                var values = group.Value.ToArray();
                Array.Sort(values);
                return (object)new { sqlShape = group.Key, count = values.Length,
                    p95Ms = values[(int)Math.Ceiling(values.Length * .95) - 1], totalMs = values.Sum() };
            }).ToArray();
        }
    }
}
