using System.Data;
using System.Diagnostics;
using Microsoft.Data.SqlClient;

internal static partial class Lab
{
    private const string NormalizeSql = "TRANSLATE(Code,N'۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩',N'01234567890123456789')";
    private static readonly string[] SearchSessionOptions =
    [
        "SET ANSI_NULLS ON; SET ANSI_PADDING ON; SET ANSI_WARNINGS ON; SET ARITHABORT ON; SET CONCAT_NULL_YIELDS_NULL ON; SET QUOTED_IDENTIFIER ON;",
        "SET NUMERIC_ROUNDABORT OFF;"
    ];

    private sealed record SearchCase(string Id, string Sql, string Input, string ExpectedStyle, int? ExpectedCount = null);

    private static async Task Search(SqlConnection db, TextWriter output, string directory, int rows, int users, int samples, int rounds)
    {
        await Execute(db, string.Join("\n", SearchSessionOptions));
        await Execute(db, $"""
            CREATE TABLE dbo.Catalog(
                Id int NOT NULL PRIMARY KEY, TenantId int NOT NULL,
                Code nvarchar(24) COLLATE Latin1_General_100_BIN2 NOT NULL,
                Name nvarchar(60) NOT NULL,
                NormalizedCode AS ({NormalizeSql}) PERSISTED
            );
            """);
        await Seed(db, rows, """
            INSERT dbo.Catalog(Id,TenantId,Code,Name)
            SELECT s.Id,CASE WHEN s.Id%11=0 THEN 2 ELSE 1 END,
                CASE WHEN s.Id%9=0 THEN TRANSLATE(x.Code,N'0123456789',N'۰۱۲۳۴۵۶۷۸۹') ELSE x.Code END,
                CASE WHEN s.Id%13=0 THEN N'North polyester' ELSE N'نخ پلی‌استر' END
            FROM numbers CROSS APPLY(SELECT CONVERT(int,@offset+n)) s(Id)
            CROSS APPLY(SELECT CONCAT(N'SKU-',RIGHT(CONCAT(N'00000000',s.Id),8))) x(Code);
            """);
        var caseSelection = Environment.GetEnvironmentVariable("PERF_PHASE2_CASES");
        if (Environment.GetEnvironmentVariable("PERF_PHASE2_DRIVERS") != "1" &&
            (string.IsNullOrWhiteSpace(caseSelection) || caseSelection.Split(',').Contains("prefix", StringComparer.Ordinal)))
            await Execute(db, "CREATE UNIQUE INDEX IX_Catalog_TenantCode ON dbo.Catalog(TenantId,Code) INCLUDE(Name);", 900);
        await Execute(db, "CREATE UNIQUE INDEX IX_Catalog_TenantNormalized ON dbo.Catalog(TenantId,NormalizedCode) INCLUDE(Code,Name);", 900);
        var exactId = rows - (rows % 99) + 9;
        if (exactId > rows) exactId -= 99;
        var exactCode = $"SKU-{exactId:D8}";
        var cases = new[]
        {
            new SearchCase("contains-count", $"""
                SELECT COUNT(*) FROM dbo.Catalog WHERE TenantId=@tenant AND CHARINDEX(@q,{NormalizeSql})>0;
                SELECT TOP(41) Id,Code,Name FROM dbo.Catalog WHERE TenantId=@tenant AND CHARINDEX(@q,{NormalizeSql})>0 ORDER BY NormalizedCode;
                """, "5", "contains", Enumerable.Range(1, rows).Count(id => id % 11 != 0 && HasDigitFive(id))),
            new SearchCase("contains-no-count", $"""
                SELECT TOP(41) Id,Code,Name FROM dbo.Catalog WHERE TenantId=@tenant AND CHARINDEX(@q,{NormalizeSql})>0 ORDER BY NormalizedCode;
                """, "5", "contains"),
            new SearchCase("prefix", """
                SELECT TOP(41) Id,Code,Name FROM dbo.Catalog WHERE TenantId=@tenant AND Code LIKE @q+N'%' ORDER BY Code;
                """, "SKU-000005", "prefix"),
            new SearchCase("normalized-prefix", """
                SELECT TOP(41) Id,Code,Name FROM dbo.Catalog WHERE TenantId=@tenant AND NormalizedCode LIKE @q+N'%' ORDER BY NormalizedCode;
                """, "SKU-۰۰۰۰۰۵", "prefix-normalized"),
            new SearchCase("exact-normalized", """
                SELECT Id,Code,Name FROM dbo.Catalog WHERE TenantId=@tenant AND NormalizedCode=@q;
                """, PersianDigits(exactCode), "exact-normalized")
        };
        if (Environment.GetEnvironmentVariable("PERF_PHASE2_DRIVERS") == "1")
        {
            await CompareSearchDrivers(db, output, cases.Single(item => item.Id == "normalized-prefix"), rows, users, samples, rounds);
            return;
        }
        if (Environment.GetEnvironmentVariable("PERF_PHASE2_API") == "1")
        {
            await SearchHttp(db, output, cases, rows, users, samples, rounds);
            return;
        }
        foreach (var test in RequestedCases(cases))
        {
            var first = Stopwatch.StartNew();
            await SearchOnce(db, test);
            await Write(output, new { id = "LS-SQL-" + test.Id, sample = "first-on-open-session", milliseconds = first.Elapsed.TotalMilliseconds });
            for (var i = 0; i < 10; i++) await SearchOnce(db, test);
            for (var round = 1; round <= rounds; round++)
            {
                var acquisition = new double[samples];
                var execution = new double[samples];
                var stop = Stopwatch.StartNew();
                await Parallel.ForEachAsync(Enumerable.Range(0, samples), new ParallelOptions { MaxDegreeOfParallelism = users },
                    async (index, _) =>
                    {
                        await using var worker = new SqlConnection(db.ConnectionString);
                        var clock = Stopwatch.StartNew();
                        await worker.OpenAsync();
                        acquisition[index] = clock.Elapsed.TotalMilliseconds;
                        await Execute(worker, string.Join("\n", SearchSessionOptions));
                        clock.Restart();
                        await SearchOnce(worker, test);
                        execution[index] = clock.Elapsed.TotalMilliseconds;
                    });
                await Write(output, new { id = "LS-SQL-" + test.Id, round, samples, users, rows,
                    acquisition = Percentiles(acquisition), sqlAndRead = Percentiles(execution), throughput = samples / stop.Elapsed.TotalSeconds,
                    returnedRowsValid = samples, status = test.Id != "exact-normalized" ? "MEASURED"
                        : execution[(int)Math.Ceiling(.95 * samples)-1] > 20 ? "FAIL" : "PASS" });
            }
            await CaptureSearchPlan(db, directory, rows, test);
        }
    }

    private static SearchCase[] RequestedCases(SearchCase[] cases)
    {
        var selection = Environment.GetEnvironmentVariable("PERF_PHASE2_CASES");
        if (string.IsNullOrWhiteSpace(selection)) return cases;
        var names = selection.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).ToHashSet();
        var selected = cases.Where(test => names.Contains(test.Id)).ToArray();
        if (selected.Length == 0 || selected.Length != names.Count)
            throw new ArgumentException("Unknown search case in PERF_PHASE2_CASES.");
        return selected;
    }

    private static string PersianDigits(string input) => string.Concat(input.Select(c => char.IsAsciiDigit(c) ? (char)('۰' + c - '0') : c));

    private static bool HasDigitFive(int value)
    {
        while (value > 0)
        {
            if (value % 10 == 5) return true;
            value /= 10;
        }
        return false;
    }

    private static string AsciiDigits(string input) => string.Concat(input.Select(c => c switch
    {
        >= '۰' and <= '۹' => (char)('0' + c - '۰'),
        >= '٠' and <= '٩' => (char)('0' + c - '٠'),
        _ => c
    }));

    private static SqlCommand SearchCommand(SqlConnection db, SearchCase test, int tenant = 1)
    {
        var command = new SqlCommand(test.Sql, db) { CommandTimeout = 180 };
        command.Parameters.Add("@tenant", SqlDbType.Int).Value = tenant;
        command.Parameters.Add("@q", SqlDbType.NVarChar, 24).Value = AsciiDigits(test.Input);
        return command;
    }

    private static async Task SearchOnce(SqlConnection db, SearchCase test)
    {
        await using var command = SearchCommand(db, test);
        await using var reader = await command.ExecuteReaderAsync();
        if (test.Id == "contains-count")
        {
            if (!await reader.ReadAsync() || reader.GetInt32(0) != test.ExpectedCount || !await reader.NextResultAsync())
                throw new InvalidOperationException("Search count mismatched.");
        }
        var count = 0;
        var seen = new HashSet<int>();
        var expected = AsciiDigits(test.Input);
        while (await reader.ReadAsync())
        {
            var row = reader.GetInt32(0);
            var code = reader.GetString(1);
            var normalized = AsciiDigits(code);
            var matches = test.ExpectedStyle switch
            {
                "contains" => normalized.Contains(expected, StringComparison.Ordinal),
                "prefix" => code.StartsWith(expected, StringComparison.Ordinal),
                "prefix-normalized" => normalized.StartsWith(expected, StringComparison.Ordinal),
                _ => normalized == expected
            };
            if (!matches || row % 11 == 0 || !seen.Add(row) || string.IsNullOrEmpty(reader.GetString(2)))
                throw new InvalidOperationException("Incorrect, duplicate or wrong-tenant row.");
            count++;
        }
        if (count != (test.ExpectedStyle == "exact-normalized" ? 1 : 41))
            throw new InvalidOperationException($"Unexpected row count {count} in {test.Id}.");
    }

    private static async Task CaptureSearchPlan(SqlConnection db, string directory, int rows, SearchCase test)
    {
        var messages = new List<string>();
        SqlInfoMessageEventHandler collect = (_, e) => messages.Add(e.Message);
        db.InfoMessage += collect;
        await Execute(db, "SET STATISTICS IO ON; SET STATISTICS TIME ON; SET STATISTICS XML ON;");
        try
        {
            await using var command = SearchCommand(db, test);
            await using var reader = await command.ExecuteReaderAsync();
            var plans = new List<string>();
            do
            {
                while (await reader.ReadAsync())
                    if (reader.FieldCount == 1 && reader.GetFieldType(0) == typeof(string))
                        plans.Add(reader.GetString(0));
            } while (await reader.NextResultAsync());
            for (var index = 0; index < plans.Count; index++)
                await File.WriteAllTextAsync(Path.Combine(directory, $"search-{rows}-{test.Id}-{db.Database[^8..]}-{index + 1}.sqlplan"), plans[index]);
        }
        finally
        {
            await Execute(db, "SET STATISTICS XML OFF; SET STATISTICS TIME OFF; SET STATISTICS IO OFF;");
            db.InfoMessage -= collect;
            await File.WriteAllLinesAsync(Path.Combine(directory, $"search-{rows}-{test.Id}-{db.Database[^8..]}.stats.txt"), messages);
        }
    }
}
