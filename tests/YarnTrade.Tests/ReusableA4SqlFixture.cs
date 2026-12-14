using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;

namespace YarnTrade.Tests;

internal sealed class ReusableA4SqlFixture : IAsyncDisposable
{
    private const string LockName = "YarnTrade:A4:reusable-fixture";
    private readonly SqlConnection lease;
    private readonly Guid databaseGuid;
    private bool? originalReadCommittedSnapshot;

    internal static bool HostedDisposable =>
        OperatingSystem.IsLinux() && Environment.GetEnvironmentVariable("GITHUB_ACTIONS") == "true";

    internal static (string Connection, Guid Guid) Configuration(string? catalog, string? identity)
    {
        if (catalog is null || !Regex.IsMatch(catalog, @"\AYarnTrade_A4_Test_[0-9a-f]{32}\z") ||
            !Guid.TryParseExact(identity, "D", out var guid) || guid == Guid.Empty)
            throw new InvalidOperationException("Set the approved existing local A4 test catalog and its database GUID.");

        var connection = new SqlConnectionStringBuilder
        {
            DataSource = ".",
            InitialCatalog = catalog,
            IntegratedSecurity = true,
            TrustServerCertificate = true,
            Pooling = false,
            ConnectRetryCount = 0
        };
        return (connection.ConnectionString, guid);
    }

    private ReusableA4SqlFixture(SqlConnection lease, Guid databaseGuid)
    {
        this.lease = lease;
        this.databaseGuid = databaseGuid;
    }

    internal string Connection => lease.ConnectionString;

    internal static async Task<ReusableA4SqlFixture> Acquire()
    {
        var (connection, guid) = Configuration(Environment.GetEnvironmentVariable("YARN_A4_LOCAL_CATALOG"),
            Environment.GetEnvironmentVariable("YARN_A4_LOCAL_DATABASE_GUID"));
        var lease = new SqlConnection(connection);
        try
        {
            await lease.OpenAsync();
            var fixture = new ReusableA4SqlFixture(lease, guid);
            await fixture.Execute("""
                DECLARE @result int;
                EXEC @result = sys.sp_getapplock @Resource=@resource, @LockMode='Exclusive',
                    @LockOwner='Session', @LockTimeout=0;
                IF @result < 0 THROW 51000, 'Local A4 fixture already leased.', 1;
                """ + VerifyTarget + VerifyEmpty);
            return fixture;
        }
        catch
        {
            await lease.DisposeAsync();
            throw;
        }
    }

    private const string VerifyTarget = """

        IF DB_NAME() COLLATE Latin1_General_100_BIN2 <> @catalog
            OR NOT EXISTS (SELECT 1 FROM sys.database_recovery_status
                WHERE database_id=DB_ID() AND database_guid=@identity)
            OR EXISTS (SELECT 1 FROM sys.databases WHERE database_id=DB_ID()
                AND (source_database_id IS NOT NULL OR is_published=1 OR is_subscribed=1
                     OR is_distributor=1 OR is_cdc_enabled=1 OR is_read_only=1))
            OR COALESCE(IS_SRVROLEMEMBER('sysadmin'),0) <> 1
            OR EXISTS (SELECT 1 FROM sys.dm_exec_sessions WHERE database_id=DB_ID()
                AND is_user_process=1 AND session_id<>@@SPID)
            THROW 51001, 'Local A4 fixture identity or exclusive access could not be verified.', 1;
        """;

    // With pooling disabled, SQL Server can still be closing a just-disposed client session.
    // Wait with the fixture lease held, then require zero other sessions before any DDL.
    private const string WaitForDisconnectedClients = """

        DECLARE @disconnectDeadline datetime2 = DATEADD(second, 3, SYSUTCDATETIME());
        WHILE SYSUTCDATETIME() < @disconnectDeadline AND EXISTS (
            SELECT 1 FROM sys.dm_exec_sessions WHERE database_id=DB_ID()
                AND is_user_process=1 AND session_id<>@@SPID)
            WAITFOR DELAY '00:00:00.050';
        """;

    private const string VerifyEmpty = """

        IF EXISTS (SELECT 1 FROM sys.objects WHERE is_ms_shipped=0)
            OR EXISTS (SELECT 1 FROM sys.types WHERE is_user_defined=1)
            OR EXISTS (SELECT 1 FROM sys.triggers WHERE parent_class=0 AND is_ms_shipped=0)
            OR EXISTS (SELECT 1 FROM sys.schemas WHERE schema_id BETWEEN 5 AND 16383)
            THROW 51002, 'Local A4 fixture is not empty. Refusing automatic cleanup of unverified objects.', 1;
        """;

    private async Task Execute(string sql)
    {
        await using var command = lease.CreateCommand();
        command.CommandText = sql;
        command.CommandTimeout = 60;
        command.Parameters.AddWithValue("@catalog", lease.Database);
        command.Parameters.AddWithValue("@identity", databaseGuid);
        command.Parameters.AddWithValue("@resource", LockName);
        await command.ExecuteNonQueryAsync();
    }

    internal async Task SetReadCommittedSnapshotAsync(bool enabled)
    {
        if (originalReadCommittedSnapshot is null)
        {
            await using var state = lease.CreateCommand();
            state.CommandText = "SELECT is_read_committed_snapshot_on FROM sys.databases WHERE database_id=DB_ID()";
            originalReadCommittedSnapshot = (bool)(await state.ExecuteScalarAsync())!;
        }
        await ApplyReadCommittedSnapshotAsync(enabled);
    }

    private Task ApplyReadCommittedSnapshotAsync(bool enabled)
    {
        var mode = enabled ? "ON" : "OFF";
        return Execute(WaitForDisconnectedClients + VerifyTarget + $"""
            DECLARE @changeIsolation nvarchar(max)=N'ALTER DATABASE '+QUOTENAME(@catalog)+N' SET READ_COMMITTED_SNAPSHOT {mode}';
            EXEC sys.sp_executesql @changeIsolation;
            """);
    }

    public async ValueTask DisposeAsync()
    {
        try
        {
            await Execute(WaitForDisconnectedClients + VerifyTarget + """

                SET XACT_ABORT ON;
                BEGIN TRANSACTION;
                DECLARE @ddl nvarchar(max);
                SELECT @ddl=STRING_AGG(CAST(N'ALTER TABLE '+QUOTENAME(OBJECT_SCHEMA_NAME(parent_object_id))
                    +N'.'+QUOTENAME(OBJECT_NAME(parent_object_id))+N' DROP CONSTRAINT '+QUOTENAME(name)+N';' AS nvarchar(max)),N'')
                    FROM sys.foreign_keys WHERE is_ms_shipped=0 AND schema_id=SCHEMA_ID(N'dbo');
                IF @ddl IS NOT NULL EXEC sys.sp_executesql @ddl;
                SELECT @ddl=STRING_AGG(CAST(N'DROP VIEW '+QUOTENAME(SCHEMA_NAME(schema_id))+N'.'+QUOTENAME(name)+N';' AS nvarchar(max)),N'')
                    FROM sys.views WHERE is_ms_shipped=0 AND schema_id=SCHEMA_ID(N'dbo');
                IF @ddl IS NOT NULL EXEC sys.sp_executesql @ddl;
                SELECT @ddl=STRING_AGG(CAST(N'DROP TABLE '+QUOTENAME(SCHEMA_NAME(schema_id))+N'.'+QUOTENAME(name)+N';' AS nvarchar(max)),N'')
                    FROM sys.tables WHERE is_ms_shipped=0 AND schema_id=SCHEMA_ID(N'dbo');
                IF @ddl IS NOT NULL EXEC sys.sp_executesql @ddl;
                SELECT @ddl=STRING_AGG(CAST(N'DROP SEQUENCE '+QUOTENAME(SCHEMA_NAME(schema_id))+N'.'+QUOTENAME(name)+N';' AS nvarchar(max)),N'')
                    FROM sys.sequences WHERE is_ms_shipped=0 AND schema_id=SCHEMA_ID(N'dbo');
                IF @ddl IS NOT NULL EXEC sys.sp_executesql @ddl;
                """ + VerifyEmpty + "\nCOMMIT TRANSACTION;");
        }
        finally
        {
            try
            {
                if (originalReadCommittedSnapshot is bool original)
                    await ApplyReadCommittedSnapshotAsync(original);
            }
            finally { await lease.DisposeAsync(); }
        }
    }
}
