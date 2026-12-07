using System.Data;
using System.Diagnostics;
using Microsoft.Data.SqlClient;

internal static partial class Lab
{
    private static async Task BarcodeShort(string directory)
    {
        var database = Environment.GetEnvironmentVariable("PERF_PHASE3_BARCODE_FIXTURE") ?? "";
        const string prefix = "GlobalTradePerfPhase2_";
        if (!database.StartsWith(prefix, StringComparison.Ordinal) ||
            !Guid.TryParseExact(database[prefix.Length..], "N", out _))
            throw new InvalidOperationException("An existing disposable barcode database must be specified.");
        Directory.CreateDirectory(directory);
        await using var output = File.CreateText(Path.Combine(directory, $"barcode-short-{DateTime.UtcNow:yyyyMMdd-HHmmss}.jsonl"));
        var config = new SqlConnectionStringBuilder
        {
            DataSource = ".", InitialCatalog = database, IntegratedSecurity = true, TrustServerCertificate = true,
            ApplicationName = "GlobalTradeBarcodeShort", MaxPoolSize = 25
        };
        await using var source = new SqlConnection(config.ConnectionString);
        await source.OpenAsync();
        await using var getDefinition = source.CreateCommand();
        getDefinition.CommandText = "SELECT OBJECT_DEFINITION(OBJECT_ID(N'dbo.TransferPackage'))";
        if (await getDefinition.ExecuteScalarAsync() is not string original ||
            !original.Contains("CREATE PROCEDURE dbo.TransferPackage", StringComparison.Ordinal))
            throw new InvalidOperationException("The selected database is missing the expected barcode fixture.");

        await Write(output, new { database, sql = source.ServerVersion, utc = DateTimeOffset.UtcNow, fixture = "atomic transfer", scansPerSize = 160 });
        await MeasureBarcodeSize(source, output, 10_000_000, clone: false);
        await Execute(source, """
            CREATE TABLE dbo.ShortPackage(Id int NOT NULL PRIMARY KEY, Barcode varchar(16) NOT NULL,
                WarehouseId int NOT NULL REFERENCES dbo.Warehouse(Id), Version int NOT NULL);
            CREATE UNIQUE INDEX IX_ShortPackage_Barcode ON dbo.ShortPackage(Barcode) INCLUDE(Id,WarehouseId,Version);
            CREATE TABLE dbo.ShortMovement(Id bigint IDENTITY NOT NULL PRIMARY KEY,
                PackageId int NOT NULL REFERENCES dbo.ShortPackage(Id),
                Destination int NOT NULL REFERENCES dbo.Warehouse(Id));
            CREATE TABLE dbo.ShortOperation(ScanKey uniqueidentifier PRIMARY KEY, Barcode varchar(16) NOT NULL,
                Target int NOT NULL, ExpectedVersion int NOT NULL, Outcome int NOT NULL);
            """);
        await Execute(source, original.Replace("dbo.TransferPackage", "dbo.ShortTransferPackage", StringComparison.Ordinal)
            .Replace("dbo.Package", "dbo.ShortPackage", StringComparison.Ordinal)
            .Replace("dbo.Movement", "dbo.ShortMovement", StringComparison.Ordinal)
            .Replace("dbo.[Operation]", "dbo.ShortOperation", StringComparison.Ordinal));
        var lastSize = 0;
        foreach (var rows in new[] { 500_000 }.Concat(Enumerable.Range(1, 9).Select(x => x * 1_000_000)))
        {
            await using var copy = source.CreateCommand();
            copy.CommandTimeout = 240;
            copy.CommandText = """
                INSERT dbo.ShortPackage(Id,Barcode,WarehouseId,Version)
                SELECT Id,Barcode,WarehouseId,0 FROM dbo.Package WHERE Id>@from AND Id<=@to;
                """;
            copy.Parameters.Add("@from", SqlDbType.Int).Value = lastSize;
            copy.Parameters.Add("@to", SqlDbType.Int).Value = rows;
            Check(await copy.ExecuteNonQueryAsync(), rows - lastSize, "physical catalog copy");
            lastSize = rows;
            await MeasureBarcodeSize(source, output, rows, clone: true);
        }
    }

    private static async Task MeasureBarcodeSize(SqlConnection db, TextWriter output, int rows, bool clone)
    {
        var pkg = clone ? "ShortPackage" : "Package";
        var move = clone ? "ShortMovement" : "Movement";
        var operation = clone ? "ShortOperation" : "[Operation]";
        await using var size = db.CreateCommand();
        size.CommandText = $"""
            SELECT SUM(CASE WHEN index_id=1 THEN row_count ELSE 0 END),
                   SUM(CASE WHEN index_id=1 THEN used_page_count ELSE 0 END)*8,
                   SUM(CASE WHEN index_id=2 THEN used_page_count ELSE 0 END)*8
            FROM sys.dm_db_partition_stats WHERE object_id=OBJECT_ID(N'dbo.{pkg}');
            """;
        await using (var record = await size.ExecuteReaderAsync())
        {
            await record.ReadAsync();
            Check((int)record.GetInt64(0), rows, "physical package table size");
            await Write(output, new { id = "BC-SIZE", rows, clone, packageKib = record.GetInt64(1), barcodeIndexKib = record.GetInt64(2) });
        }

        foreach (var users in new[] { 1, 20 })
        {
            const int count = 80;
            var first = rows - (users == 1 ? 300 : 500);
            var scans = Enumerable.Range(0, 76).Select(i =>
                new Scan(Guid.NewGuid(), PackageBarcode(first + i), 8, 0)).ToList();
            scans.Add(scans[0]); // Replay the original operation key without moving the package again.
            scans.Add(new Scan(Guid.NewGuid(), "UNKNOWN", 8, 0));
            scans.Add(new Scan(Guid.NewGuid(), PackageBarcode(first + 76), 11, 0));
            scans.Add(new Scan(Guid.NewGuid(), PackageBarcode(first + 77), 8, 1));
            var times = new double[count];
            var sql = new double[count];
            var outcomes = new int[count];
            await Parallel.ForEachAsync(Enumerable.Range(0, count), new ParallelOptions { MaxDegreeOfParallelism = users },
                async (i, ct) =>
                {
                    var start = Stopwatch.GetTimestamp();
                    await using var connection = new SqlConnection(db.ConnectionString);
                    await connection.OpenAsync(ct);
                    await using var command = connection.CreateCommand();
                    command.CommandType = CommandType.StoredProcedure;
                    command.CommandText = clone ? "dbo.ShortTransferPackage" : "dbo.TransferPackage";
                    command.Parameters.Add("@key", SqlDbType.UniqueIdentifier).Value = scans[i].Key;
                    command.Parameters.Add("@barcode", SqlDbType.VarChar, 16).Value = scans[i].Barcode;
                    command.Parameters.Add("@target", SqlDbType.Int).Value = scans[i].Target;
                    command.Parameters.Add("@expected", SqlDbType.Int).Value = scans[i].Expected;
                    command.Parameters.Add("@rollback", SqlDbType.Bit).Value = false;
                    var execute = Stopwatch.GetTimestamp();
                    outcomes[i] = (int)(await command.ExecuteScalarAsync(ct))!;
                    sql[i] = Stopwatch.GetElapsedTime(execute).TotalMilliseconds;
                    times[i] = Stopwatch.GetElapsedTime(start).TotalMilliseconds;
                });
            await using var verify = db.CreateCommand();
            verify.CommandText = $"""
                SELECT COUNT(*) FROM dbo.{pkg} WHERE Id BETWEEN @first AND @last AND WarehouseId=8 AND Version=1;
                SELECT COUNT(*) FROM dbo.{move} WHERE Id>@baseline AND PackageId BETWEEN @first AND @last AND Destination=8;
                SELECT COUNT(*) FROM dbo.{operation} WHERE ScanKey IN (SELECT CONVERT(uniqueidentifier,value) FROM STRING_SPLIT(@keys,','));
                """;
            verify.Parameters.Add("@first", SqlDbType.Int).Value = first;
            verify.Parameters.Add("@last", SqlDbType.Int).Value = first + 77;
            verify.Parameters.Add("@baseline", SqlDbType.BigInt).Value = clone ? 0 : 30_000_000;
            verify.Parameters.Add("@keys", SqlDbType.NVarChar, 4000).Value = string.Join(',', scans.Select(x => x.Key).Distinct());
            await using var result = await verify.ExecuteReaderAsync();
            await result.ReadAsync();
            var versions = result.GetInt32(0);
            await result.NextResultAsync();
            await result.ReadAsync();
            var movements = result.GetInt32(0);
            await result.NextResultAsync();
            await result.ReadAsync();
            var recorded = result.GetInt32(0);
            var correct = outcomes.Take(77).Count(x => x == 1) + outcomes.Skip(77).Count(x => x == 2);
            var pass = correct == count && versions == 76 && movements == 76 && recorded == 79;
            await Write(output, new { id = "BC-SHORT", rows, users, samples = count, correct, versions, movements, recorded,
                rejected = outcomes.Skip(77).Count(x => x == 2), latency = Percentiles(times),
                sqlWithCommitAndRoundTrip = Percentiles(sql), status = pass ? "PASS" : "FAIL" });
            Check(pass ? 1 : 0, 1, "barcode reconciliation");
        }
    }
}
