using System.Data;
using System.Diagnostics;
using Dapper;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;

internal static partial class Lab
{
    private sealed class CatalogDb(DbContextOptions<CatalogDb> options) : DbContext(options)
    {
        internal DbSet<CatalogItem> Catalog => Set<CatalogItem>();
        protected override void OnModelCreating(ModelBuilder builder)
        {
            var item = builder.Entity<CatalogItem>();
            item.ToTable("Catalog", "dbo");
            item.Property(x => x.Code).HasMaxLength(24);
            item.Property(x => x.NormalizedCode).HasMaxLength(24);
        }
    }

    private sealed class CatalogItem
    {
        public int Id { get; set; }
        public int TenantId { get; set; }
        public string Code { get; set; } = "";
        public string Name { get; set; } = "";
        public string NormalizedCode { get; set; } = "";
    }

    private static readonly Func<CatalogDb, int, string, IAsyncEnumerable<CatalogRow>> CompiledPrefix =
        EF.CompileAsyncQuery((CatalogDb db, int tenant, string pattern) => db.Catalog.AsNoTracking()
            .Where(item => item.TenantId == tenant && EF.Functions.Like(item.NormalizedCode, pattern))
            .OrderBy(item => item.NormalizedCode).Take(41)
            .Select(item => new CatalogRow(item.Id, item.Code, item.Name)));

    private static async Task CompareSearchDrivers(SqlConnection db, TextWriter output, SearchCase test, int rows, int users, int samples, int rounds)
    {
        await Execute(db, """
            CREATE PROCEDURE dbo.CatalogPrefixPage @tenant int,@q nvarchar(24)
            AS
            SELECT TOP(41) Id,Code,Name FROM dbo.Catalog WHERE TenantId=@tenant AND NormalizedCode LIKE @q+N'%' ORDER BY NormalizedCode;
            """);
        var q = AsciiDigits(test.Input);
        var pattern = q + "%";
        var configuration = new DbContextOptionsBuilder<CatalogDb>().UseSqlServer(db.ConnectionString).Options;

        async Task<CatalogRow[]> Read(string method)
        {
            if (method.StartsWith("EF", StringComparison.Ordinal))
            {
                await using var entity = new CatalogDb(configuration);
                await entity.Database.OpenConnectionAsync();
                await Execute((SqlConnection)entity.Database.GetDbConnection(), string.Join("\n", SearchSessionOptions));
                if (method == "EF-compiled-projection")
                {
                    var records = new List<CatalogRow>(41);
                    await foreach (var record in CompiledPrefix(entity, 1, pattern)) records.Add(record);
                    return records.ToArray();
                }
                var existing = await entity.Catalog.Where(item => item.TenantId == 1 && EF.Functions.Like(item.NormalizedCode, pattern))
                    .OrderBy(item => item.NormalizedCode).Take(41).ToListAsync();
                return existing.Select(item => new CatalogRow(item.Id, item.Code, item.Name)).ToArray();
            }

            await using var connection = new SqlConnection(db.ConnectionString);
            await connection.OpenAsync();
            await Execute(connection, string.Join("\n", SearchSessionOptions));
            if (method == "Dapper")
            {
                var parameters = new DynamicParameters();
                parameters.Add("tenant", 1, DbType.Int32);
                parameters.Add("q", q, DbType.String, size: 24);
                var records = await connection.QueryAsync<CatalogRow>(test.Sql, parameters);
                return records.ToArray();
            }
            await using var command = SearchCommand(connection, test);
            if (method == "StoredProcedure")
            {
                command.CommandType = CommandType.StoredProcedure;
                command.CommandText = "dbo.CatalogPrefixPage";
            }
            await using var reader = await command.ExecuteReaderAsync();
            var result = new List<CatalogRow>(41);
            while (await reader.ReadAsync()) result.Add(new(reader.GetInt32(0), reader.GetString(1), reader.GetString(2)));
            return result.ToArray();
        }

        var methods = new[] { "EF-tracked", "EF-compiled-projection", "Dapper", "SqlClient-batch", "StoredProcedure" };
        var expected = await Read("SqlClient-batch");
        Check(expected.Length, 41, "driver comparison page size");
        for (var round = 1; round <= rounds; round++)
        {
            // Rotate the method order to reduce the effect of running one method first.
            foreach (var method in methods.Skip(round - 1).Concat(methods.Take(round - 1)))
            {
                for (var index = 0; index < 10; index++) await Read(method);
                var timings = new double[samples];
                var load = Stopwatch.StartNew();
                await Parallel.ForEachAsync(Enumerable.Range(0, samples), new ParallelOptions { MaxDegreeOfParallelism = users },
                    async (index, _) =>
                    {
                        var clock = Stopwatch.StartNew();
                        var result = await Read(method);
                        timings[index] = clock.Elapsed.TotalMilliseconds;
                        if (!result.SequenceEqual(expected))
                            throw new InvalidOperationException($"Page content changed under method {method}.");
                    });
                await Write(output, new { id = "LS-DRIVER-" + method, round, rows, users, samples,
                    elapsed = Percentiles(timings), throughput = samples / load.Elapsed.TotalSeconds, correct = samples, status = "MEASURED" });
            }
        }
    }
}
