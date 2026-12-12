using System.Data;
using System.Diagnostics;
using System.Text.Json;
using Microsoft.Data.SqlClient;

internal static partial class Lab
{
    private static async Task Main(string[] args)
    {
        if (args is ["barcode-short", var shortReportDirectory])
        {
            await BarcodeShort(Path.GetFullPath(shortReportDirectory));
            return;
        }
        if (args.Length != 6 || args[0] is not ("search" or "barcode" or "rcsi" or "write-drivers"))
            throw new ArgumentException("Expected search|barcode|rcsi|write-drivers rows users samples rounds output-directory.");

        var (experiment, rows, users, samples, rounds) =
            (args[0], int.Parse(args[1]), int.Parse(args[2]), int.Parse(args[3]), int.Parse(args[4]));
        if (rows is < 1000 or > 10_000_000 || users is < 1 or > 100 || samples < users || rounds < 1)
            throw new ArgumentOutOfRangeException(nameof(args));

        if (Environment.GetEnvironmentVariable("PERF_PHASE2_ALLOW_DISPOSABLE_DATABASE") != "1")
            throw new InvalidOperationException(
                "This experiment creates and drops a disposable database. Use an existing compatible fixture for screening. " +
                "Set PERF_PHASE2_ALLOW_DISPOSABLE_DATABASE=1 only for an explicitly authorized legacy experiment.");

        var directory = Path.GetFullPath(args[5]);
        Directory.CreateDirectory(directory);
        var database = $"GlobalTradePerfPhase2_{Guid.NewGuid():N}";
        var builder = new SqlConnectionStringBuilder
        {
            DataSource = ".",
            InitialCatalog = "master",
            IntegratedSecurity = true,
            TrustServerCertificate = true,
            ApplicationName = database,
            MaxPoolSize = users + 5
        };
        await using var master = new SqlConnection(builder.ConnectionString);
        await master.OpenAsync();
        await Execute(master, $"CREATE DATABASE [{database}];");
        builder.InitialCatalog = database;
        try
        {
            if (experiment == "rcsi")
            {
                var mode = Environment.GetEnvironmentVariable("PERF_PHASE2_RCSI") switch
                {
                    "ON" => "ON",
                    "OFF" => "OFF",
                    _ => throw new ArgumentException("Set PERF_PHASE2_RCSI to ON or OFF.")
                };
                await Execute(master, $"ALTER DATABASE [{database}] SET READ_COMMITTED_SNAPSHOT {mode};");
            }
            await using var connection = new SqlConnection(builder.ConnectionString);
            await connection.OpenAsync();
            await using var output = File.CreateText(Path.Combine(directory, $"{experiment}-{rows}-{users}-{database[^8..]}.jsonl"));
            await Write(output, new
            {
                experiment, rows, users, samples, rounds, database, utc = DateTimeOffset.UtcNow,
                sql = connection.ServerVersion, logicalProcessors = Environment.ProcessorCount,
                revision = Environment.GetEnvironmentVariable("PERF_PHASE2_REVISION"),
                sourceFingerprint = Environment.GetEnvironmentVariable("PERF_PHASE2_FINGERPRINT")
            });
            if (experiment == "search")
                await Search(connection, output, directory, rows, users, samples, rounds);
            else if (experiment == "barcode")
                await Barcode(connection, output, rows, users, samples, rounds, directory);
            else if (experiment == "write-drivers")
                await CompareDispatchApprovalDrivers(connection, output, users, samples, rounds);
            else
                await Isolation(connection, output, rows, users, samples, rounds);
        }
        finally
        {
            using var pool = new SqlConnection(builder.ConnectionString);
            SqlConnection.ClearPool(pool);
            await Execute(master, $"DROP DATABASE [{database}];");
        }
    }

    private static async Task Execute(SqlConnection connection, string sql, int timeoutSeconds = 300)
    {
        await using var command = new SqlCommand(sql, connection) { CommandTimeout = timeoutSeconds };
        await command.ExecuteNonQueryAsync();
    }

    private static async Task Write(TextWriter output, object result)
    {
        var line = JsonSerializer.Serialize(result);
        await output.WriteLineAsync(line);
        await output.FlushAsync();
        Console.WriteLine(line);
    }

    private static object Percentiles(double[] measurements)
    {
        Array.Sort(measurements);
        double Percentile(double p) => Math.Round(measurements[(int)Math.Ceiling(p * measurements.Length) - 1], 3);
        return new { p50 = Percentile(.5), p95 = Percentile(.95), p99 = Percentile(.99), max = measurements[^1] };
    }

    private const string Numbers = """
        WITH digit(n) AS (SELECT n FROM (VALUES(0),(1),(2),(3),(4),(5),(6),(7),(8),(9)) d(n)),
        numbers(n) AS (SELECT TOP (@take) ROW_NUMBER() OVER(ORDER BY (SELECT NULL))
            FROM digit a CROSS JOIN digit b CROSS JOIN digit c CROSS JOIN digit d CROSS JOIN digit e CROSS JOIN digit f)
        """;

    private static async Task Seed(SqlConnection db, int rows, string insert, int multiplier = 1)
    {
        for (var offset = 0; offset < rows; offset += 100_000)
        {
            await using var command = new SqlCommand(Numbers + "\n" + insert, db) { CommandTimeout = 300 };
            command.Parameters.Add("@take", SqlDbType.Int).Value = Math.Min(100_000, rows - offset);
            command.Parameters.Add("@offset", SqlDbType.Int).Value = offset;
            if (await command.ExecuteNonQueryAsync() != multiplier * Math.Min(100_000, rows - offset))
                throw new InvalidOperationException("Synthetic seed row count differs.");
        }
    }
}
