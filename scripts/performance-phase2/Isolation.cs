using System.Data;
using System.Diagnostics;
using Microsoft.Data.SqlClient;

internal static partial class Lab
{
    private static async Task Isolation(SqlConnection db, TextWriter output, int rows, int users, int samples, int rounds)
    {
        await Execute(db, "CREATE TABLE dbo.VersionProbe(Id int PRIMARY KEY, Quantity int NOT NULL);");
        await Seed(db, rows, """
            INSERT dbo.VersionProbe(Id,Quantity) SELECT CONVERT(int,@offset+n),10 FROM numbers;
            """);
        await using var options = new SqlCommand("SELECT is_read_committed_snapshot_on FROM sys.databases WHERE database_id=DB_ID();", db);
        var snapshot = (bool)(await options.ExecuteScalarAsync())!;
        if (Environment.GetEnvironmentVariable("PERF_PHASE3_RCSI_MIXED") == "1")
        {
            await MixedIsolation(db, output, rows, users, samples, rounds, snapshot);
            return;
        }
        await using var readerConnection = new SqlConnection(db.ConnectionString);
        await readerConnection.OpenAsync();
        await using var read = new SqlCommand("SELECT Quantity FROM dbo.VersionProbe WHERE Id=1;", readerConnection);
        Check((int)(await read.ExecuteScalarAsync())!, 10, "committed quantity");
        for (var round = 1; round <= rounds; round++)
        {
            var durations = new double[samples];
            var writer = new double[samples / users + (samples % users == 0 ? 0 : 1)];
            for (var offset = 0; offset < samples; offset += users)
            {
                var hold = await db.BeginTransactionAsync(IsolationLevel.ReadCommitted);
                await using var update = new SqlCommand("UPDATE dbo.VersionProbe SET Quantity=11 WHERE Id=1;", db, (SqlTransaction)hold);
                var writerTimer = Stopwatch.StartNew();
                await update.ExecuteNonQueryAsync();
                var tasks = Enumerable.Range(offset, Math.Min(users, samples - offset)).Select(async index =>
                {
                    await using var worker = new SqlConnection(db.ConnectionString);
                    await worker.OpenAsync();
                    await using var command = new SqlCommand("SELECT Quantity FROM dbo.VersionProbe WHERE Id=1;", worker);
                    var queryTimer = Stopwatch.StartNew();
                    Check((int)(await command.ExecuteScalarAsync())!, 10, "read under a pending write");
                    durations[index] = queryTimer.Elapsed.TotalMilliseconds;
                }).ToArray();
                await Task.Delay(150);
                await hold.RollbackAsync();
                await hold.DisposeAsync();
                writer[offset / users] = writerTimer.Elapsed.TotalMilliseconds;
                await Task.WhenAll(tasks);
            }
            await Write(output, new { id = "MX-RCSI-controlled", round, rows, users, samples, snapshot,
                readerSql = Percentiles(durations), writerTransactionWith150MsHold = Percentiles(writer), incorrect = 0, status = "MEASURED" });
        }
    }

    private static async Task MixedIsolation(SqlConnection db, TextWriter output, int rows, int users, int samples, int rounds, bool snapshot)
    {
        var maximumVersionStoreKb = 0L;
        for (var round = 1; round <= rounds; round++)
        {
            var writes = new double[(samples + 4) / 5];
            var reads = new double[samples - writes.Length];
            var size = await VersionStoreKb(db);
            var sampleClock = Stopwatch.StartNew();
            await Parallel.ForEachAsync(Enumerable.Range(0, samples), new ParallelOptions { MaxDegreeOfParallelism = users },
                async (index, ct) =>
                {
                    await using var connection = new SqlConnection(db.ConnectionString);
                    await connection.OpenAsync(ct);
                    var clock = Stopwatch.StartNew();
                    var key = index / 5 % 10 + 1;
                    if (index % 5 == 0)
                    {
                        await using var tx = (SqlTransaction)await connection.BeginTransactionAsync(ct);
                        await using var update = new SqlCommand("UPDATE dbo.VersionProbe SET Quantity=Quantity+1 WHERE Id=@id;", connection, tx);
                        update.Parameters.Add("@id", SqlDbType.Int).Value = key;
                        Check(await update.ExecuteNonQueryAsync(ct), 1, "mixed update");
                        await Task.Delay(10, ct);
                        await tx.CommitAsync(ct);
                        writes[index / 5] = clock.Elapsed.TotalMilliseconds;
                    }
                    else
                    {
                        await using var read = new SqlCommand("SELECT Quantity FROM dbo.VersionProbe WHERE Id=@id;", connection);
                        read.Parameters.Add("@id", SqlDbType.Int).Value = key;
                        var value = (int)(await read.ExecuteScalarAsync(ct))!;
                        if (value < 10 || value > 10 + round * writes.Length)
                            throw new InvalidOperationException("Read violated committed quantity range.");
                        reads[index - index / 5 - 1] = clock.Elapsed.TotalMilliseconds;
                    }
                    if (index % 100 == 0)
                    {
                        var current = await VersionStoreKb(connection);
                        lock (writes) size = Math.Max(size, current);
                    }
                });
            await using var audit = new SqlCommand("SELECT SUM(Quantity - 10) FROM dbo.VersionProbe WHERE Id <= 10;", db);
            Check((int)(await audit.ExecuteScalarAsync())!, writes.Length * round, "no lost updates");
            maximumVersionStoreKb = Math.Max(maximumVersionStoreKb, size);
            await Write(output, new { id = "MX-RCSI-MIXED", round, rows, users, snapshot,
                readCount = reads.Length, writeCount = writes.Length, read = Percentiles(reads), write = Percentiles(writes),
                totalRps = samples / sampleClock.Elapsed.TotalSeconds, peakObservedVersionStoreKb = maximumVersionStoreKb,
                lostUpdates = 0, status = "MEASURED" });
        }
    }

    private static async Task<long> VersionStoreKb(SqlConnection db)
    {
        await using var command = new SqlCommand("""
            SELECT COALESCE(SUM(reserved_space_kb),0) FROM sys.dm_tran_version_store_space_usage WHERE database_id=DB_ID();
            """, db);
        return (long)(await command.ExecuteScalarAsync())!;
    }
}
