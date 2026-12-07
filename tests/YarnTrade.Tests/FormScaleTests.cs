using System.Diagnostics;
using System.Net;
using System.Net.Http.Json;
using System.Net.Http.Headers;
using System.Text.Json;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;

namespace YarnTrade.Tests;

public sealed partial class SecurityBaselineTests
{
    [VolumeFact]
    public async Task Operational_forms_on_scaled_catalog()
    {
        int size = Environment.GetEnvironmentVariable("YARN_FORM_SCALE") switch
        {
            "5000000" => 5_000_000,
            "500000" or null => 500_000,
            _ => throw new ArgumentException("Expected 500000 or 5000000 SKUs.")
        };
        await using var fixture = await A5Create(credit: false, schedules: false, role: "Administrator");
        await using var db = fixture.Sql.Context();
        Assert.Matches("^YarnTrade_A4_Test_[0-9a-f]{32}$", db.Database.GetDbConnection().Database);
        db.Database.SetCommandTimeout(300);
        // Commit bounded batches so the large fixture does not need a five-million-row transaction.
        // Copy the fixture's SKU to keep all required definition fields and foreign keys valid.
        for (int offset = 0; offset < size; offset += 50_000)
        {
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                DECLARE @columns nvarchar(max), @values nvarchar(max), @base int={offset};
                SELECT @columns=STRING_AGG(CAST(QUOTENAME(name) AS nvarchar(max)), ',') WITHIN GROUP (ORDER BY column_id),
                       @values=STRING_AGG(CAST(CASE name WHEN 'Id' THEN 'NEWID()' WHEN 'Code' THEN 'CONCAT(''SKU-'',@base+n.i)'
                           ELSE 's.'+QUOTENAME(name) END AS nvarchar(max)), ',') WITHIN GROUP (ORDER BY column_id)
                FROM sys.columns WHERE object_id=OBJECT_ID('dbo.YarnItems') AND system_type_id<>189 AND is_computed=0 AND is_identity=0;
                DECLARE @sql nvarchar(max)=N'WITH d(v) AS (SELECT v FROM (VALUES(0),(1),(2),(3),(4),(5),(6),(7),(8),(9)) d(v)),
                    n(i) AS (SELECT TOP(50000) ROW_NUMBER() OVER(ORDER BY (SELECT NULL)) FROM d a CROSS JOIN d b CROSS JOIN d c CROSS JOIN d e CROSS JOIN d f)
                    INSERT dbo.YarnItems ('+@columns+') SELECT '+@values+' FROM n CROSS JOIN (SELECT * FROM dbo.YarnItems WHERE Code=''A5-Y'') s';
                EXEC sp_executesql @sql,N'@base int',@base;
                """);
        }
        Assert.Equal(size, await db.YarnItems.CountAsync(y => y.Code.StartsWith("SKU-")));
        var client = fixture.Host.Client;
        var grid = new { page = 1, pageSize = 25 };
        var sku = "SKU-" + size;
        var persian = "SKU-" + string.Concat(size.ToString().Select(c => (char)('۰' + c - '0')));
        async Task<JsonElement> Probe(string route, object? body = null, HttpStatusCode expected = HttpStatusCode.OK)
        {
            var watch = Stopwatch.StartNew();
            using var response = body is null ? await client.GetAsync(route) : await client.PostAsJsonAsync(route, body);
            var bytes = await response.Content.ReadAsByteArrayAsync();
            Console.WriteLine($"skus={size} route={route} status={(int)response.StatusCode} ms={watch.Elapsed.TotalMilliseconds:F1} bytes={bytes.Length}");
            Assert.Equal(expected, response.StatusCode);
            using var json = JsonDocument.Parse(bytes.Length == 0 ? "null"u8.ToArray() : bytes);
            return json.RootElement.Clone();
        }
        foreach (var code in new[] { sku, persian, sku, persian, persian })
            Assert.Equal(sku, (await Probe("/api/system-lookups/yarns/by-code?code=" + Uri.EscapeDataString(code))).GetProperty("code").GetString());
        await Probe("/api/system-lookups/yarns/by-code?code=SKU-MISSING", expected: HttpStatusCode.NotFound);
        var catalog = await Probe("/api/system-lookups/yarns?page=1");
        Assert.Equal(40, catalog.GetProperty("items").GetArrayLength());
        var people = await Probe("/api/master-data/persons/grid", grid);
        Assert.True(people.GetProperty("total").GetInt32() > 0);
        foreach (var path in new[] { "/api/navigation", "/api/purchases", "/api/purchase-orders", "/api/reports/stock",
                    "/api/reports/yarn-transactions", "/api/system-lookups/warehouses", "/api/master-data/brands" })
            await Probe(path);
        var sales = await Probe("/api/sales/query", grid);
        Assert.True(sales.GetProperty("total").GetInt32() > 0);
        var catalogYarn = await db.YarnItems.Where(y => y.Code == sku).Select(y => y.Id).SingleAsync();
        var color = new YarnColor { YarnId = catalogYarn, Value = "1900", NormalizedValue = "1900" };
        var dispatchBuyer = new Person { PersonCode = "69999", DisplayName = "Dispatch benchmark customer",
            NationalCode = "0000000001", Roles = [new PersonRole { Role = "Customer" }] };
        db.Add(color);
        db.Add(dispatchBuyer);
        await db.SaveChangesAsync();
        var order = await Probe("/api/dispatch-orders", new { id=Guid.NewGuid(), customerId=dispatchBuyer.Id,
            date=fixture.Sale.SaleDate, allowImmediateIssue=false, items=new[] { new { yarnId=catalogYarn, colorId=color.Id, netKg=20m } } });
        var orderNumber = order.GetProperty("number").GetString();
        var orders = await Probe("/api/dispatch-orders/query", new { page=1, pageSize=25, search=orderNumber, searchMode="contains" });
        Assert.Equal(orderNumber, Assert.Single(orders.GetProperty("items").EnumerateArray()).GetProperty("number").GetString());
        var banks = await Probe("/api/finance/customer-receipts/cheque-banks?q=" + Uri.EscapeDataString("تجارت"));
        Assert.Contains(banks.EnumerateArray(), bank => bank.GetString() == "بانک تجارت");
        var draft = new Sale { SaleNumber = "SCALE-CHECK", SaleDate = fixture.Sale.SaleDate,
            CustomerId = fixture.Sale.CustomerId, SellerId = fixture.Sale.SellerId, WarehouseId = fixture.Sale.WarehouseId,
            Items = [new SaleItem { YarnItemId = fixture.Sale.Items[0].YarnItemId, Quantity = 3, CashUnitPriceSnapshotIRR = 100 }] };
        var savedSale = await Probe("/api/sales", draft, HttpStatusCode.Created);
        var saleId = savedSale.GetProperty("id").GetGuid();
        Assert.Equal(3, await db.SaleItems.Where(i => i.SaleId == saleId).SumAsync(i => i.Quantity));
        var yarns = await Probe("/api/yarns/definition-grid", grid);
        Assert.Equal(25, yarns.GetProperty("items").GetArrayLength());
        Assert.True(yarns.GetProperty("total").GetInt32() >= size);
        if (Environment.GetEnvironmentVariable("YARN_FORM_SEARCH_LOAD") == "1")
            await VerifyInteractiveSearchLoad(fixture, size);
        var browserScript = Environment.GetEnvironmentVariable("YARN_FORM_BROWSER_SCRIPT");
        if (!string.IsNullOrEmpty(browserScript))
        {
            var start = new ProcessStartInfo("pwsh") { UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardError = true };
            foreach (var arg in new[] { "-NoProfile", "-File", browserScript, "-Database", db.Database.GetDbConnection().Database })
                start.ArgumentList.Add(arg);
            using var process = Process.Start(start)!;
            var stdout = process.StandardOutput.ReadToEndAsync();
            var stderr = process.StandardError.ReadToEndAsync();
            using var timeout = new CancellationTokenSource(TimeSpan.FromMinutes(8));
            try { await process.WaitForExitAsync(timeout.Token); }
            catch (OperationCanceledException) when (timeout.IsCancellationRequested)
            {
                if (!process.HasExited) process.Kill(entireProcessTree: true);
                await process.WaitForExitAsync();
                Assert.Fail($"Scaled browser timed out. Evidence:\n{await stdout}\n{await stderr}");
            }
            var evidence = $"{await stdout}\n{await stderr}";
            Console.WriteLine(evidence);
            Assert.True(process.ExitCode == 0, $"Browser exit code {process.ExitCode}. Evidence:\n{evidence}");
        }
        var mixed = Environment.GetEnvironmentVariable("YARN_FORM_MIXED_LOAD") == "1";
        if (size == 5_000_000 || mixed)
        {
            await VerifyLogisticsAtVolume(fixture.Sql);
            if (mixed) await VerifyMixedPerformanceWorkload(fixture, size);
        }
        if (size == 5_000_000)
        {
            await VerifyConcurrentDocumentEntry(fixture);
        }
    }

    private static async Task VerifyInteractiveSearchLoad(A5Fixture fixture, int size)
    {
        await using var host = await CreateApp(new() { ["Security:Authentication:PermitLimit"]="100" },
            sqlConnection:fixture.Sql.Connection, sqlRetries:true);
        const int users = 20;
        var clients = new List<HttpClient>();
        try
        {
            for (var index = 0; index < users; index++)
            {
                var name = $"search-load-{index}@example.test";
                await CreateUser(host.App, name, "Administrator");
                var token = await Login(host, name);
                var client = host.App.GetTestClient();
                client.BaseAddress = host.Client.BaseAddress;
                client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token.AccessToken);
                clients.Add(client);
            }
            var requests = new[]
            {
                ("contains-one", "/api/system-lookups/yarns?fields=code&q=5"),
                ("contains-two", "/api/system-lookups/yarns?fields=code&q=50"),
                ("exact", $"/api/system-lookups/yarns/by-code?code=SKU-{size}")
            };
            foreach (var (test, path) in requests)
            {
                var results = await Task.WhenAll(clients.Select(async client =>
                {
                    var stopWatch = Stopwatch.StartNew();
                    using var response = await client.GetAsync(path);
                    var content = await response.Content.ReadAsByteArrayAsync();
                    Assert.True(response.IsSuccessStatusCode, $"{test}: {response.StatusCode} {System.Text.Encoding.UTF8.GetString(content)}");
                    using var document = JsonDocument.Parse(content);
                    var payload = document.RootElement;
                    if (test == "exact") Assert.Equal($"SKU-{size}", payload.GetProperty("code").GetString());
                    else Assert.InRange(payload.GetProperty("items").GetArrayLength(), 1, 40);
                    return stopWatch.Elapsed.TotalMilliseconds;
                }));
                Array.Sort(results);
                Console.WriteLine($"search={test} users={users} skus={size} p95_ms={results[18]:F2} max_ms={results[^1]:F2}");
            }
        }
        finally { foreach (var client in clients) client.Dispose(); }
    }
}
