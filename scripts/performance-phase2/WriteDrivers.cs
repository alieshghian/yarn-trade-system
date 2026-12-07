using System.Data;
using System.Diagnostics;
using Dapper;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;

internal static partial class Lab
{
    private const string ApproveDispatchSql = """
        UPDATE dbo.DispatchOrders SET Stage=N'ReadyToIssue', ApprovedBy=@actor
        WHERE Id=@id AND CreatedBy=@actor AND RowVersion=@version AND Stage=N'SalesApproval'
        """;

    private sealed class DispatchApproval
    {
        public Guid Id { get; set; }
        public Guid CreatedBy { get; set; }
        public Guid? ApprovedBy { get; set; }
        public string Stage { get; set; } = "";
        public byte[] RowVersion { get; set; } = [];
    }

    private sealed class ApprovalDb(DbContextOptions<ApprovalDb> options) : DbContext(options)
    {
        public DbSet<DispatchApproval> Orders => Set<DispatchApproval>();

        protected override void OnModelCreating(ModelBuilder builder)
        {
            var order = builder.Entity<DispatchApproval>();
            order.ToTable("DispatchOrders", "dbo");
            order.Property(x => x.Stage).HasMaxLength(20);
            order.Property(x => x.RowVersion).IsRowVersion();
        }
    }

    private sealed record ApprovalInput(Guid Id, byte[] RowVersion);

    private static async Task CompareDispatchApprovalDrivers(SqlConnection db, TextWriter output, int users, int samples, int rounds)
    {
        // Model the database part of POST /api/dispatch-orders/{id}/approve.
        // HTTP permissions are outside the timed interval. Ownership, stage and version are enforced below.
        await Execute(db, """
            CREATE TABLE dbo.DispatchOrders (
                Id uniqueidentifier NOT NULL CONSTRAINT PK_DispatchOrders PRIMARY KEY,
                Number nvarchar(24) NOT NULL UNIQUE,
                CreatedBy uniqueidentifier NOT NULL,
                CreatedAtUtc datetime2 NOT NULL,
                Stage nvarchar(20) NOT NULL,
                ApprovedBy uniqueidentifier NULL,
                RowVersion rowversion NOT NULL
            );
            CREATE INDEX IX_DispatchOrders_Stage_CreatedAt ON dbo.DispatchOrders(Stage, CreatedAtUtc, Id);
            CREATE SEQUENCE dbo.ApprovalFixtureNumbers AS int START WITH 10001;
            """);
        await Execute(db, "CREATE PROCEDURE dbo.ApproveDispatch @id uniqueidentifier,@actor uniqueidentifier,@version binary(8) AS "
            + ApproveDispatchSql + ";");
        var actor = Guid.NewGuid();
        var options = new DbContextOptionsBuilder<ApprovalDb>().UseSqlServer(db.ConnectionString).Options;

        async Task<ApprovalInput[]> Seed(int count)
        {
            const string seed = """
                WITH d(n) AS (SELECT n FROM (VALUES(0),(1),(2),(3),(4),(5),(6),(7),(8),(9)) d(n))
                INSERT dbo.DispatchOrders (Id, Number, CreatedBy, CreatedAtUtc, Stage)
                OUTPUT inserted.Id, inserted.RowVersion
                SELECT NEWID(), CONCAT(N'D',NEXT VALUE FOR dbo.ApprovalFixtureNumbers),
                    @actor, SYSUTCDATETIME(), N'SalesApproval'
                FROM (SELECT ROW_NUMBER() OVER(ORDER BY (SELECT NULL)) AS n
                      FROM d a CROSS JOIN d b CROSS JOIN d c CROSS JOIN d e CROSS JOIN d f) source
                WHERE source.n <= @count;
                """;
            return (await db.QueryAsync<ApprovalInput>(seed, new { count, actor })).ToArray();
        }

        async Task<int> Approve(string method, ApprovalInput input, Guid caller, bool rollback = false)
        {
            if (caller == Guid.Empty || input.RowVersion.Length != 8) return 0;
            if (method is "EF-tracked" or "EF-set-update")
            {
                await using var entity = new ApprovalDb(options);
                await using var transaction = await entity.Database.BeginTransactionAsync();
                var match = entity.Orders.Where(x => x.Id == input.Id && x.CreatedBy == caller &&
                    x.RowVersion == input.RowVersion && x.Stage == "SalesApproval");
                int changed;
                if (method == "EF-set-update")
                {
                    changed = await match.ExecuteUpdateAsync(setters => setters
                        .SetProperty(x => x.Stage, "ReadyToIssue").SetProperty(x => x.ApprovedBy, (Guid?)caller));
                }
                else
                {
                    var order = await match.SingleOrDefaultAsync();
                    if (order is null) return 0;
                    order.Stage = "ReadyToIssue";
                    order.ApprovedBy = caller;
                    try { changed = await entity.SaveChangesAsync(); }
                    catch (DbUpdateConcurrencyException) { return 0; }
                }
                if (rollback) await transaction.RollbackAsync();
                else await transaction.CommitAsync();
                return changed;
            }

            await using var connection = new SqlConnection(db.ConnectionString);
            await connection.OpenAsync();
            await using var tx = (SqlTransaction)await connection.BeginTransactionAsync();
            var batch = method == "SQL-batch";
            var procedure = method == "StoredProcedure";
            int affected;
            if (method == "Dapper")
            {
                var parameters = new DynamicParameters(new { id = input.Id, actor = caller });
                parameters.Add("version", input.RowVersion, DbType.Binary, size: 8);
                affected = await connection.ExecuteAsync(ApproveDispatchSql, parameters, tx);
            }
            else
            {
                await using var command = connection.CreateCommand();
                command.Transaction = tx;
                command.CommandType = procedure ? CommandType.StoredProcedure : CommandType.Text;
                command.CommandText = procedure ? "dbo.ApproveDispatch" :
                    batch ? "SET NOCOUNT ON; " + ApproveDispatchSql + "; SELECT @@ROWCOUNT;" : ApproveDispatchSql;
                command.Parameters.Add("@id", SqlDbType.UniqueIdentifier).Value = input.Id;
                command.Parameters.Add("@actor", SqlDbType.UniqueIdentifier).Value = caller;
                command.Parameters.Add("@version", SqlDbType.Binary, 8).Value = input.RowVersion;
                affected = batch ? (int)(await command.ExecuteScalarAsync())! : await command.ExecuteNonQueryAsync();
            }
            if (rollback) await tx.RollbackAsync();
            else await tx.CommitAsync();
            return affected;
        }

        var methods = new[] { "EF-tracked", "EF-set-update", "Dapper", "SqlClient", "SQL-batch", "StoredProcedure" };
        foreach (var method in methods)
        {
            var inputs = await Seed(12);
            var input = inputs[0];
            Check(await Approve(method, input, Guid.NewGuid()), 0, "unauthorized actor");
            Check(await Approve(method, input with { RowVersion = new byte[8] }, actor), 0, "stale version");
            Check(await Approve(method, input, actor, rollback: true), 1, "rollback probe can update");
            var duplicate = await Task.WhenAll(Approve(method, input, actor), Approve(method, input, actor));
            Check(duplicate.Sum(), 1, "exactly one concurrent approval");
            Check(await Approve(method, input, actor), 0, "already approved");
            foreach (var warm in inputs.Skip(1))
                Check(await Approve(method, warm, actor), 1, "warmup update");
        }

        for (var round = 1; round <= rounds; round++)
        {
            var offset = (round - 1) % methods.Length;
            foreach (var method in methods.Skip(offset).Concat(methods.Take(offset)))
            {
                var inputs = await Seed(samples);
                Check(inputs.Length, samples, "seed count");
                var times = new double[samples];
                var clock = Stopwatch.StartNew();
                await Parallel.ForEachAsync(Enumerable.Range(0, samples), new ParallelOptions { MaxDegreeOfParallelism = users },
                    async (index, _) =>
                    {
                        var start = Stopwatch.GetTimestamp();
                        var changed = await Approve(method, inputs[index], actor);
                        times[index] = Stopwatch.GetElapsedTime(start).TotalMilliseconds;
                        Check(changed, 1, "approval update");
                    });
                clock.Stop();
                await Write(output, new { id = "DISPATCH-APPROVAL-" + method, round, users, samples,
                    elapsed = Percentiles(times), throughput = samples / clock.Elapsed.TotalSeconds, status = "PASS" });
            }
        }
        var stored = await db.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM dbo.DispatchOrders WHERE Stage=N'ReadyToIssue' AND ApprovedBy=@actor", new { actor });
        Check(stored, methods.Length * (12 + rounds * samples), "committed approvals");
        await Write(output, new { id = "DISPATCH-APPROVAL-integrity", stored, status = "PASS" });
    }
}
