using System.Data;
using System.Diagnostics;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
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
    private sealed record Scan(Guid Key, string Barcode, int Target, int Expected);

    private static async Task Barcode(SqlConnection db, TextWriter output, int rows, int users, int samples, int rounds, string directory)
    {
        await Execute(db, """
            CREATE TABLE dbo.Warehouse(Id int NOT NULL PRIMARY KEY);
            INSERT dbo.Warehouse VALUES(1),(2),(3),(4),(5),(6),(7),(8),(9),(10);
            CREATE TABLE dbo.Package(Id int NOT NULL PRIMARY KEY, Barcode varchar(16) NOT NULL,
                WarehouseId int NOT NULL REFERENCES dbo.Warehouse(Id), Version int NOT NULL);
            CREATE TABLE dbo.Movement(Id bigint IDENTITY NOT NULL PRIMARY KEY,
                PackageId int NOT NULL REFERENCES dbo.Package(Id),
                Destination int NOT NULL REFERENCES dbo.Warehouse(Id));
            CREATE TABLE dbo.Operation(ScanKey uniqueidentifier PRIMARY KEY, Barcode varchar(16) NOT NULL,
                Target int NOT NULL, ExpectedVersion int NOT NULL, Outcome int NOT NULL);
            """);
        await Seed(db, rows, """
            INSERT dbo.Package(Id,Barcode,WarehouseId,Version)
            SELECT s.Id,CONCAT('PK-',RIGHT(CONCAT('00000000',s.Id),8)),
                CASE WHEN s.Id%10<7 THEN 1 ELSE 2+s.Id%9 END,0
            FROM numbers CROSS APPLY(SELECT CONVERT(int,@offset+n)) s(Id);
            """);
        await Execute(db, "CREATE UNIQUE INDEX IX_Package_Barcode ON dbo.Package(Barcode) INCLUDE(Id,WarehouseId,Version);", 900);
        await Seed(db, rows, """
            INSERT dbo.Movement(PackageId,Destination)
            SELECT p.Id, warehouse.Id
            FROM numbers JOIN dbo.Package p ON p.Id=@offset+n CROSS APPLY
                (SELECT p.WarehouseId AS Id UNION ALL SELECT 1 UNION ALL SELECT 2) warehouse;
            """, multiplier: 3);
        await Execute(db, """
            CREATE PROCEDURE dbo.TransferPackage
                @key uniqueidentifier, @barcode varchar(16), @target int, @expected int, @rollback bit
            AS
            BEGIN
                SET NOCOUNT ON;
                SET XACT_ABORT ON;
                BEGIN TRANSACTION;
                DECLARE @lock int,@outcome int,@recordedCode varchar(16),@recordedTarget int,@recordedVersion int;
                DECLARE @resource nvarchar(36)=CONVERT(nvarchar(36),@key);
                EXEC @lock=sys.sp_getapplock @Resource=@resource,@LockMode='Exclusive',@LockOwner='Transaction',@LockTimeout=10000;
                IF @lock<0 THROW 51000,'Operation key unavailable',1;
                SELECT @outcome=Outcome,@recordedCode=Barcode,@recordedTarget=Target,@recordedVersion=ExpectedVersion
                  FROM dbo.[Operation] WHERE ScanKey=@key;
                IF @outcome IS NOT NULL
                BEGIN
                    IF @recordedCode<>@barcode OR @recordedTarget<>@target OR @recordedVersion<>@expected SET @outcome=3;
                    COMMIT;
                    SELECT @outcome;
                    RETURN;
                END;
                DECLARE @changed TABLE(Id int PRIMARY KEY);
                UPDATE dbo.Package SET WarehouseId=@target,Version=Version+1
                    OUTPUT inserted.Id INTO @changed
                    WHERE Barcode=@barcode AND Version=@expected AND @target BETWEEN 1 AND 10;
                SET @outcome=CASE WHEN @@ROWCOUNT=1 THEN 1 ELSE 2 END;
                INSERT dbo.Movement(PackageId,Destination) SELECT Id,@target FROM @changed;
                INSERT dbo.[Operation] VALUES(@key,@barcode,@target,@expected,@outcome);
                IF @rollback=1
                BEGIN
                    ROLLBACK;
                    SELECT 4;
                    RETURN;
                END;
                COMMIT;
                SELECT @outcome;
            END;
            """);
        var next = 7;
        var ackLost = new Scan(Guid.NewGuid(), PackageBarcode(1), 2, 0);
        var queueFile = Path.Combine(directory, "pending-" + Guid.NewGuid().ToString("N") + ".json");
        await using (var queue = new FileStream(queueFile, FileMode.CreateNew, FileAccess.Write, FileShare.None))
        {
            await JsonSerializer.SerializeAsync(queue, ackLost);
            queue.Flush(flushToDisk: true);
        }
        Check(await Transfer(db, ackLost, rollback: true), 4, "before commit rollback");
        var restored = JsonSerializer.Deserialize<Scan>(await File.ReadAllTextAsync(queueFile))!;
        await using (var interrupted = new SqlConnection(db.ConnectionString))
        {
            await interrupted.OpenAsync();
            Check(await Transfer(interrupted, restored), 1, "server commit before discarded acknowledgement");
        }
        Check(await Transfer(db, restored), 1, "replay after losing acknowledgement");
        Check(await Transfer(db, restored with { Target = 3 }), 3, "idempotency payload mismatch");
        Check(await Transfer(db, new Scan(Guid.NewGuid(), "UNKNOWN", 3, 0)), 2, "invalid barcode");
        var contested = Enumerable.Range(0, 2).Select(_ => new Scan(Guid.NewGuid(), PackageBarcode(2), 3, 0)).ToArray();
        var contestedResults = await Task.WhenAll(contested.Select(async scan =>
        {
            await using var worker = new SqlConnection(db.ConnectionString);
            await worker.OpenAsync();
            return await Transfer(worker, scan);
        }));
        Check(contestedResults.Count(result => result == 1), 1, "concurrent winner");
        Check(contestedResults.Count(result => result == 2), 1, "concurrent loser");
        await Write(output, new { id = "BC-integrity", rows, warehouses = 10, historicalMovements = 3L * rows, status = "PASS",
            scenarios = new[] { "explicit rollback", "discarded receipt after commit", "pending file restored", "different payload", "invalid barcode", "concurrent version conflict" } });

        var overHttp = Environment.GetEnvironmentVariable("PERF_PHASE2_API") == "1";
        await using var barcodeApi = overHttp ? await StartBarcodeApi(db.ConnectionString) : null;
        using var http = barcodeApi is null ? null : new HttpClient(new SocketsHttpHandler { UseProxy = false })
        { BaseAddress = new Uri(barcodeApi.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single()) };
        var supportedRates = new[] { 10, 20, 50, 100 };
        var configuredRates = Environment.GetEnvironmentVariable("PERF_PHASE2_BARCODE_RATES");
        var rates = string.IsNullOrWhiteSpace(configuredRates) ? supportedRates :
            configuredRates.Split(',', StringSplitOptions.TrimEntries).Select(int.Parse).Distinct().ToArray();
        if (rates.Any(rate => !supportedRates.Contains(rate)) || (long)rates.Length * samples * rounds + next > rows)
            throw new ArgumentException("Choose supported barcode rates and a dataset that can supply every scan.");
        foreach (var rate in rates)
        {
            for (var round = 1; round <= rounds; round++)
            {
                var elapsed = new double[samples];
                var lookup = new double[samples];
                var started = Stopwatch.StartNew();
                var first = next;
                next += samples;
                if (next > rows) throw new InvalidOperationException("Dataset too small for selected barcode workload.");
                await Parallel.ForEachAsync(Enumerable.Range(0, samples), new ParallelOptions { MaxDegreeOfParallelism = users },
                    async (index, ct) =>
                    {
                        var wait = TimeSpan.FromSeconds((double)index / rate) - started.Elapsed;
                        if (wait > TimeSpan.Zero) await Task.Delay(wait, ct);
                        var clock = Stopwatch.StartNew();
                        var barcode = PackageBarcode(first + index);
                        var scan = new Scan(Guid.NewGuid(), barcode, 10, 0);
                        if (http is not null)
                        {
                            using var response = await http.PostAsJsonAsync("/scan", scan, ct);
                            response.EnsureSuccessStatusCode();
                            Check(await response.Content.ReadFromJsonAsync<int>(cancellationToken: ct), 1, "paced API transfer");
                            elapsed[index] = clock.Elapsed.TotalMilliseconds;
                            clock.Restart();
                            Check(await http.GetFromJsonAsync<int>("/scan/" + barcode, ct), first + index, "concurrent API lookup");
                            lookup[index] = clock.Elapsed.TotalMilliseconds;
                            if (index % 10 == 0) using (var report = await http.GetAsync("/audit", ct)) report.EnsureSuccessStatusCode();
                            return;
                        }
                        await using var worker = new SqlConnection(db.ConnectionString);
                        await worker.OpenAsync(ct);
                        Check(await Transfer(worker, scan), 1, "paced transfer");
                        elapsed[index] = clock.Elapsed.TotalMilliseconds;
                        clock.Restart();
                        await using var command = new SqlCommand("SELECT Id FROM dbo.Package WHERE Barcode=@barcode;", worker);
                        command.Parameters.Add("@barcode", SqlDbType.VarChar, 16).Value = barcode;
                        Check((int)(await command.ExecuteScalarAsync(ct))!, first + index, "indexed concurrent lookup");
                        lookup[index] = clock.Elapsed.TotalMilliseconds;
                        if (index % 10 == 0)
                        {
                            await using var report = new SqlCommand("SELECT TOP (25) Destination FROM dbo.Movement ORDER BY Id DESC;", worker);
                            if (await report.ExecuteScalarAsync(ct) is null)
                                throw new InvalidOperationException("Concurrent audit report returned no rows.");
                        }
                    });
                await Write(output, new { id = overHttp ? "BC-HTTP" : "BC-SQL", rows, rate, round, samples, users,
                    elapsedSeconds = started.Elapsed.TotalSeconds,
                    transfer = Percentiles(elapsed), lookupResponse = Percentiles(lookup),
                    throughput = samples / started.Elapsed.TotalSeconds, status = "MEASURED" });
            }
        }
        await using var audit = new SqlCommand("""
            SELECT
                (SELECT COUNT(*) FROM dbo.Package WHERE Version=1),
                (SELECT COUNT(*) FROM dbo.Operation WHERE Outcome=1),
                (SELECT COUNT_BIG(*) FROM dbo.Movement)-@history,
                (SELECT COUNT(*) FROM dbo.Operation o JOIN dbo.Package p ON p.Barcode=o.Barcode
                    WHERE o.Outcome=1 AND p.WarehouseId<>o.Target)
            """, db) { CommandTimeout = 180 };
        audit.Parameters.Add("@history", SqlDbType.BigInt).Value = 3L * rows;
        await using var reader = await audit.ExecuteReaderAsync();
        if (!await reader.ReadAsync()) throw new InvalidOperationException("Audit missing.");
        var expected = rates.Length * samples * rounds + 2;
        Check(reader.GetInt32(0), expected, "package version count");
        Check(reader.GetInt32(1), expected, "successful operation count");
        Check(checked((int)reader.GetInt64(2)), expected, "movement reconciliation");
        Check(reader.GetInt32(3), 0, "inventory discrepancy");
        await Write(output, new { id = "BC-reconciled", expected, duplicates = 0, missing = 0, discrepancies = 0, status = "PASS" });
    }

    private static string PackageBarcode(int id) => $"PK-{id:D8}";

    private static async Task<WebApplication> StartBarcodeApi(string connectionString)
    {
        var builder = WebApplication.CreateSlimBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(server => server.Listen(IPAddress.Loopback, 0));
        var app = builder.Build();
        app.MapPost("/scan", async (Scan scan, CancellationToken ct) =>
        {
            if (scan.Key == Guid.Empty || scan.Barcode is not { Length: > 0 and <= 16 } ||
                scan.Target is < 1 or > 10 || scan.Expected < 0)
                return Results.BadRequest();
            await using var connection = new SqlConnection(connectionString);
            await connection.OpenAsync(ct);
            var result = await Transfer(connection, scan);
            return result == 1 ? Results.Ok(result) : Results.Conflict(result);
        });
        app.MapGet("/scan/{code}", async (string code, CancellationToken ct) =>
        {
            if (code.Length > 16) return Results.BadRequest();
            await using var connection = new SqlConnection(connectionString);
            await connection.OpenAsync(ct);
            await using var command = new SqlCommand("SELECT Id FROM dbo.Package WHERE Barcode=@barcode;", connection);
            command.Parameters.Add("@barcode", SqlDbType.VarChar, 16).Value = code;
            return await command.ExecuteScalarAsync(ct) is int id ? Results.Ok(id) : Results.NotFound();
        });
        app.MapGet("/audit", async (CancellationToken ct) =>
        {
            await using var connection = new SqlConnection(connectionString);
            await connection.OpenAsync(ct);
            await using var command = new SqlCommand("SELECT TOP (25) Destination FROM dbo.Movement ORDER BY Id DESC;", connection);
            await using var reader = await command.ExecuteReaderAsync(ct);
            var rows = new List<int>(25);
            while (await reader.ReadAsync(ct)) rows.Add(reader.GetInt32(0));
            return Results.Ok(rows);
        });
        await app.StartAsync();
        return app;
    }

    private static void Check(int obtained, int expected, string scenario)
    {
        if (obtained != expected) throw new InvalidOperationException($"{scenario}: expected {expected}, got {obtained}.");
    }

    private static async Task<int> Transfer(SqlConnection db, Scan scan, bool rollback = false)
    {
        await using var command = new SqlCommand("dbo.TransferPackage", db) { CommandType = CommandType.StoredProcedure };
        command.Parameters.Add("@key", SqlDbType.UniqueIdentifier).Value = scan.Key;
        command.Parameters.Add("@barcode", SqlDbType.VarChar, 16).Value = scan.Barcode;
        command.Parameters.Add("@target", SqlDbType.Int).Value = scan.Target;
        command.Parameters.Add("@expected", SqlDbType.Int).Value = scan.Expected;
        command.Parameters.Add("@rollback", SqlDbType.Bit).Value = rollback;
        return (int)(await command.ExecuteScalarAsync())!;
    }
}
