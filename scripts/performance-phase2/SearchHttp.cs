using System.Diagnostics;
using System.Data;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Data.SqlClient;

internal static partial class Lab
{
    private sealed record CatalogRow(int Id, string Code, string Name);
    private sealed record SearchPage(CatalogRow[] Items, bool HasMore, int? Total);

    private static async Task SearchHttp(SqlConnection db, TextWriter output, SearchCase[] cases, int rows, int users, int samples, int rounds)
    {
        var credentials = Enumerable.Range(0, users + 1).Select(_ => Convert.ToHexString(RandomNumberGenerator.GetBytes(32))).ToArray();
        var identities = credentials.Select((key, index) => (key, tenant: index == users ? 2 : 1))
            .ToDictionary(identity => identity.key, identity => identity.tenant, StringComparer.Ordinal);
        var queries = cases.ToDictionary(test => test.Id, StringComparer.Ordinal);
        var builder = WebApplication.CreateSlimBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(server => server.Listen(IPAddress.Loopback, 0));
        await using var application = builder.Build();
        application.MapGet("/lookup/{variant}", async (string variant, string q, HttpContext request, CancellationToken ct) =>
        {
            if (!AuthenticationHeaderValue.TryParse(request.Request.Headers.Authorization, out var authorization)
                || !string.Equals(authorization.Scheme, "Bearer", StringComparison.OrdinalIgnoreCase)
                || authorization.Parameter is null || !identities.TryGetValue(authorization.Parameter, out var tenant))
                return Results.Unauthorized();
            if (!queries.TryGetValue(variant, out var query) || q.Length is 0 or > 24)
                return Results.BadRequest();

            var clock = Stopwatch.StartNew();
            await using var connection = new SqlConnection(db.ConnectionString);
            await connection.OpenAsync(ct);
            var acquisitionMs = clock.Elapsed.TotalMilliseconds;
            await Execute(connection, string.Join("\n", SearchSessionOptions));
            clock.Restart();
            await using var command = SearchCommand(connection, query with { Input = q }, tenant);
            await using var reader = await command.ExecuteReaderAsync(ct);
            int? total = null;
            if (variant == "contains-count")
            {
                if (!await reader.ReadAsync(ct)) throw new InvalidOperationException("COUNT returned no row.");
                total = reader.GetInt32(0);
                await reader.NextResultAsync(ct);
            }
            var items = new List<CatalogRow>(41);
            while (await reader.ReadAsync(ct))
                items.Add(new CatalogRow(reader.GetInt32(0), reader.GetString(1), reader.GetString(2)));
            request.Response.Headers["Server-Timing"] = FormattableString.Invariant(
                $"pool;dur={acquisitionMs:F3}, sql;dur={clock.Elapsed.TotalMilliseconds:F3}");
            return Results.Ok(new SearchPage(items.Take(40).ToArray(), items.Count > 40, total));
        });
        await application.StartAsync();
        var address = application.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single();
        using var client = new HttpClient(new SocketsHttpHandler { UseProxy = false }) { BaseAddress = new Uri(address) };
        using var anonymous = await client.GetAsync("/lookup/exact-normalized?q=SKU-00000001");
        Check((int)anonymous.StatusCode, 401, "anonymous catalog access");
        var privateCode = "SKU-00000011";
        var privateQuery = queries["exact-normalized"] with { Input = privateCode };
        var (wrongTenant, _) = await LookupRequest(client, credentials[0], privateQuery);
        var (rightTenant, _) = await LookupRequest(client, credentials[^1], privateQuery);
        Check(wrongTenant.Items.Length, 0, "private row invisible to other tenant");
        Check(rightTenant.Items.Single().Id, 11, "private row visible to own tenant");
        var exactQuery = queries["exact-normalized"];
        var existingCode = exactQuery with { Input = "SKU-00000001" };
        var replacement = exactQuery with { Input = "SKU-NEW00001" };
        var firstOld = await LookupRequest(client, credentials[0], existingCode);
        var firstMissing = await LookupRequest(client, credentials[0], replacement);
        Check(firstOld.Page.Items.Single().Id, 1, "initial exact code");
        Check(firstMissing.Page.Items.Length, 0, "initial negative lookup");
        await SetFreshSearchCode(db, replacement.Input);
        try
        {
            var after = await Task.WhenAll(LookupRequest(client, credentials[0], existingCode),
                LookupRequest(client, credentials[0], replacement));
            Check(after[0].Page.Items.Length, 0, "previous code removed immediately");
            Check(after[1].Page.Items.Single().Id, 1, "committed code available immediately");
            var translated = await LookupRequest(client, credentials[0], replacement with { Input = PersianDigits(replacement.Input) });
            Check(translated.Page.Items.Single().Id, 1, "Persian digits match committed Latin code");
            await Write(output, new { id = "LS-HTTP-INTEGRITY", rows, users,
                scenarios = new[] { "owner", "cross-tenant", "unauthenticated", "missing", "fresh update", "Persian digits" },
                failures = 0, status = "PASS" });
        }
        finally { await SetFreshSearchCode(db, existingCode.Input); }

        foreach (var test in RequestedCases(cases))
        {
            var first = await LookupRequest(client, credentials[0], test);
            await Write(output, new { id = "LS-HTTP-" + test.Id, sample = "first-for-query", milliseconds = first.Milliseconds });
            for (var index = 0; index < 10; index++) await LookupRequest(client, credentials[index % users], test);
            for (var round = 1; round <= rounds; round++)
            {
                var elapsed = new double[samples];
                var started = Stopwatch.StartNew();
                await Parallel.ForEachAsync(Enumerable.Range(0, users), new ParallelOptions { MaxDegreeOfParallelism = users },
                    async (worker, _) =>
                    {
                        for (var index = worker; index < samples; index += users)
                        {
                            var (page, ms) = await LookupRequest(client, credentials[worker], test);
                            var exact = test.Id == "exact-normalized";
                            Check(page.Items.Length, exact ? 1 : 40, "HTTP result count");
                            var expected = AsciiDigits(test.Input);
                            bool IsMatch(CatalogRow row) => test.ExpectedStyle switch
                            {
                                "contains" => AsciiDigits(row.Code).Contains(expected, StringComparison.Ordinal),
                                "prefix" => row.Code.StartsWith(expected, StringComparison.Ordinal),
                                "prefix-normalized" => AsciiDigits(row.Code).StartsWith(expected, StringComparison.Ordinal),
                                _ => AsciiDigits(row.Code) == expected
                            };
                            if (page.HasMore == exact || page.Items.Any(item => item.Id % 11 == 0 || !IsMatch(item) || string.IsNullOrEmpty(item.Name)) ||
                                page.Items.Select(item => item.Id).Distinct().Count() != page.Items.Length ||
                                page.Total != test.ExpectedCount)
                                throw new InvalidOperationException("Incorrect HTTP result or tenant exposure.");
                            elapsed[index] = ms;
                        }
                    });
                var api = Percentiles(elapsed);
                var p95 = elapsed[(int)Math.Ceiling(.95 * samples) - 1];
                var p99 = elapsed[(int)Math.Ceiling(.99 * samples) - 1];
                var passes = test.Id == "exact-normalized" ? p95 <= 100 : p95 <= 200 && p99 <= 400;
                await Write(output, new { id = "LS-HTTP-" + test.Id, round, rows, users, samples, api,
                    throughput = samples / started.Elapsed.TotalSeconds, correct = samples, tenantExposure = 0,
                    status = passes ? "PASS" : "FAIL" });
            }
        }
    }

    private static async Task SetFreshSearchCode(SqlConnection db, string code)
    {
        await using var command = new SqlCommand("UPDATE dbo.Catalog SET Code=@code WHERE Id=1 AND TenantId=1;", db);
        command.Parameters.Add("@code", SqlDbType.NVarChar, 24).Value = code;
        Check(await command.ExecuteNonQueryAsync(), 1, "update committed catalog row");
    }

    private static async Task<(SearchPage Page, double Milliseconds)> LookupRequest(HttpClient client, string credential, SearchCase test)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, $"/lookup/{test.Id}?q={Uri.EscapeDataString(test.Input)}");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", credential);
        var clock = Stopwatch.StartNew();
        using var response = await client.SendAsync(request);
        response.EnsureSuccessStatusCode();
        var result = await response.Content.ReadFromJsonAsync<SearchPage>();
        return (result ?? throw new InvalidOperationException("Invalid search JSON."), clock.Elapsed.TotalMilliseconds);
    }
}
