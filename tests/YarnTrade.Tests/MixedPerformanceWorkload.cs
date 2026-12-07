using System.Collections.Concurrent;
using System.Diagnostics;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;

namespace YarnTrade.Tests;

public sealed partial class SecurityBaselineTests
{
    private static async Task VerifyMixedPerformanceWorkload(A5Fixture fixture, int goods)
    {
        int Setting(string name, int fallback) =>
            int.TryParse(Environment.GetEnvironmentVariable(name), out var value) ? value : fallback;
        var users = Setting("YARN_FORM_MIXED_USERS", 24);
        var requests = Setting("YARN_FORM_MIXED_REQUESTS", 400);
        var target = Setting("YARN_FORM_MIXED_RATE", 10);
        var exactOnly = Environment.GetEnvironmentVariable("YARN_FORM_MIXED_SEARCH_MODE") == "exact";
        Assert.Contains(users, new[] { 24, 50, 100, 200 });
        Assert.Contains(target, new[] { 10, 20, 50, 100 });
        Assert.True(requests >= 20 && requests % 20 == 0 && requests <= 100_000);
        var failures = new VolumeSqlFailures();
        await using var host = await CreateApp(new() { ["Security:Authentication:PermitLimit"] = "1000" },
            sqlConnection: fixture.Sql.Connection, sqlInterceptor: failures, sqlRetries: true);
        var sale = fixture.Sale;
        var yarn = sale.Items[0].YarnItemId;
        var representative = new Person { PersonCode = "PH2-SELLER", DisplayName = "Synthetic seller",
            Roles = [new PersonRole { Role = "Seller" }] };
        var buyer = new Person { PersonCode = "PH2-BUYER", DisplayName = "Synthetic buyer", NationalCode = "0000000001",
            Roles = [new PersonRole { Role = "Customer" }] };
        var color = new YarnColor { YarnId = yarn, Value = "9875", NormalizedValue = "9875" };
        await using var setup = fixture.Sql.Context();
        setup.AddRange(representative, buyer, color);
        await setup.SaveChangesAsync();
        var clients = new HttpClient[users];
        var pendingErrors = new ConcurrentQueue<string>();
        try
        {
            for (var index = 0; index < users; index++)
            {
                var name = $"phase2-mixed-{index}@example.test";
                await CreateUser(host.App, name, "Administrator");
                var token = await Login(host, name);
                var client = host.App.GetTestClient();
                client.BaseAddress = host.Client.BaseAddress;
                client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token.AccessToken);
                clients[index] = client;
            }
            PurchaseInvoice Purchase(string number, string description) => new()
            {
                InternalNumber = number, InvoiceDate = sale.SaleDate, SupplierId = sale.CustomerId,
                Items = [new PurchaseInvoiceItem { LineNumber = 1, OriginalDescription = description, YarnItemId = yarn,
                    PackageCount = 2, NetWeight = 3, GrossWeight = 4, UnitPriceUSD = 2, GoodsAmountUSD = 6 }]
            };
            // Separate drafts prevent the benchmark itself from inventing concurrent edits on one user's row.
            var editDocuments = new (Guid Id, string Version)[requests / 10];
            for (var index = 0; index < editDocuments.Length; index++)
            {
                using var result = await clients[index % users].PostAsJsonAsync("/api/purchases", Purchase($"PH2-E-{index:D6}", "before"));
                result.EnsureSuccessStatusCode();
                var document = await result.Content.ReadFromJsonAsync<JsonElement>();
                editDocuments[index] = (document.GetProperty("id").GetGuid(), document.GetProperty("rowVersion").GetString()!);
            }

            var schedule = new[] { "search", "write", "report", "search", "edit", "search", "write", "dispatch", "search", "report",
                "write", "search", "dispatch", "write", "search", "edit", "search", "report", "write", "search" };
            var results = new (string Operation, double ServiceMs, double ScheduledMs, bool Valid)[requests];
            var clock = Stopwatch.StartNew();
            await Parallel.ForEachAsync(Enumerable.Range(0, requests), new ParallelOptions { MaxDegreeOfParallelism = users },
                async (index, ct) =>
                {
                    var scheduled = TimeSpan.FromSeconds((double)index / target);
                    var delay = scheduled - clock.Elapsed;
                    if (delay > TimeSpan.Zero) await Task.Delay(delay, ct);
                    var operation = schedule[index % schedule.Length];
                    var client = clients[index % users];
                    var number = $"PH2-M-{index:D6}";
                    var timer = Stopwatch.StartNew();
                    using var response = operation switch
                    {
                        "search" => await client.GetAsync(!exactOnly && index % 3 == 0 ? "/api/system-lookups/yarns?fields=code&q=5"
                            : $"/api/system-lookups/yarns/by-code?code=SKU-{goods}", ct),
                        "write" when index % 20 is 1 or 10 or 18 => await client.PostAsJsonAsync("/api/sales/entry",
                            new { id = Guid.NewGuid(), number, date = sale.SaleDate, buyerId = buyer.Id, sellerId = representative.Id,
                                warehouseId = sale.WarehouseId, items = new[] { new { yarnItemId = yarn, netKg = 3, packages = 2, unitPriceIRR = 7500 } } }, ct),
                        "write" => await client.PostAsJsonAsync("/api/purchases", Purchase(number, number), ct),
                        "report" => await client.GetAsync("/api/reports/yarn-transactions", ct),
                        "edit" => await Edit(index, client, ct),
                        _ => await client.PostAsJsonAsync("/api/dispatch-orders", new { id = Guid.NewGuid(), customerId = buyer.Id,
                            date = sale.SaleDate, allowImmediateIssue = false,
                            items = new[] { new { yarnId = yarn, colorId = color.Id, netKg = 20m } } }, ct)
                    };
                    await response.Content.ReadAsByteArrayAsync(ct);
                    if (!response.IsSuccessStatusCode)
                        pendingErrors.Enqueue($"{operation} {index} HTTP {(int)response.StatusCode}");
                    results[index] = (operation, timer.Elapsed.TotalMilliseconds,
                        (clock.Elapsed - scheduled).TotalMilliseconds, response.IsSuccessStatusCode);
                });
            var wall = clock.Elapsed.TotalSeconds;
            async Task<HttpResponseMessage> Edit(int index, HttpClient client, CancellationToken ct)
            {
                var editIndex = index / 20 * 2 + (index % 20 == 4 ? 0 : 1);
                var (id, version) = editDocuments[editIndex];
                return await client.PutAsJsonAsync($"/api/purchases/{id}?rowVersion={Uri.EscapeDataString(version)}",
                    Purchase($"PH2-E-{editIndex:D6}", "after"), ct);
            }
            static double Percentile(IEnumerable<double> values, double percentile)
            {
                var ordered = values.Order().ToArray();
                return ordered[(int)Math.Ceiling(ordered.Length * percentile) - 1];
            }
            foreach (var group in results.GroupBy(sample => sample.Operation))
            {
                var service = group.Select(r => r.ServiceMs).ToArray();
                var half = service.Length / 2;
                var first = Percentile(service.Take(half), .95);
                var second = Percentile(service.Skip(half), .95);
                Console.WriteLine(JsonSerializer.Serialize(new { id = "MX-" + group.Key, goods, users, target, totalRequests = requests,
                    searchMode = exactOnly ? "exact-control" : "mixed-legacy",
                    requests = service.Length, p50Ms = Percentile(service, .5), p95Ms = Percentile(service, .95), p99Ms = Percentile(service, .99),
                    scheduledP95Ms = Percentile(group.Select(r => r.ScheduledMs), .95), firstP95 = first, secondP95 = second,
                    failed = group.Count(r => !r.Valid), achievedTotalRps = requests / wall, growthPercent = 100 * (second - first) / first }));
            }
            Console.WriteLine(string.Join(Environment.NewLine, pendingErrors.Distinct().Take(30)));
            foreach (var error in failures.Errors.GroupBy(error => error).OrderByDescending(group => group.Count()).Take(20))
                Console.WriteLine($"MX-SQL-FAIL count={error.Count()} {error.Key}");
            Assert.Equal(3 * requests / 20, await setup.Sales.CountAsync(record => record.SaleNumber.StartsWith("PH2-M-")));
            Assert.Equal(2 * requests / 20, await setup.PurchaseInvoices.CountAsync(record => record.InternalNumber.StartsWith("PH2-M-")));
            Assert.Equal(requests / 10, await setup.PurchaseInvoiceItems.CountAsync(row => row.OriginalDescription == "after" &&
                setup.PurchaseInvoices.Any(invoice => invoice.Id == row.PurchaseInvoiceId && invoice.InternalNumber.StartsWith("PH2-E-"))));
            Assert.DoesNotContain(failures.Errors, failure => failure.StartsWith("1205:", StringComparison.Ordinal));
            Assert.Empty(pendingErrors);
        }
        finally
        {
            foreach (var client in clients) client?.Dispose();
        }
    }
}
