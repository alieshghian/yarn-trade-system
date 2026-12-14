using System.Data.Common;
using System.Diagnostics;
using Microsoft.EntityFrameworkCore.Diagnostics;

namespace YarnTrade.Api.Services;

internal sealed class PerformanceRequestTiming(IHttpContextAccessor contexts) : DbCommandInterceptor
{
    private static readonly object Key = new();

    internal static async Task Measure(HttpContext context, Func<Task> next)
    {
        var clock = Stopwatch.StartNew();
        context.Items[Key] = new Counter();
        context.Response.OnStarting(() =>
        {
            var counter = (Counter)context.Items[Key]!;
            context.Response.Headers["Server-Timing"] = FormattableString.Invariant(
                $"api;dur={clock.Elapsed.TotalMilliseconds:F3}, sql;dur={Milliseconds(ref counter.SqlTicks):F3}, connect;dur={Milliseconds(ref counter.ConnectionTicks):F3}, commit;dur={Milliseconds(ref counter.CommitTicks):F3}, commands;dur={Interlocked.Read(ref counter.Commands)}, commits;dur={Interlocked.Read(ref counter.Commits)}");
            foreach (var phase in counter.Phases)
                context.Response.Headers.Append("Server-Timing", FormattableString.Invariant($"{phase.Key};dur={phase.Value:F3}"));
            return Task.CompletedTask;
        });
        await next();
    }

    private sealed class Counter
    {
        public Dictionary<string, double> Phases { get; } = new();
        public long AccessStarted;
        public long PolicyStarted;
        public TimeSpan AccessJitStarted;
        public long StockLockedAt;
        public long SqlTicks;
        public long ConnectionTicks;
        public long CommitTicks;
        public long Commands;
        public long Commits;
    }

    internal static IDisposable? Stage(HttpContext? context, string phase)
        => context?.Items[Key] is Counter counter ? new PhaseTimer(counter, phase) : null;

    internal static void StockLocked(HttpContext? context)
    {
        if (context?.Items[Key] is Counter counter) counter.StockLockedAt = Stopwatch.GetTimestamp();
    }

    internal static void BeginAccess(HttpContext context)
    {
        var counter = (Counter)context.Items[Key]!;
        counter.AccessStarted = Stopwatch.GetTimestamp();
        counter.AccessJitStarted = System.Runtime.JitInfo.GetCompilationTime();
    }

    internal static void MarkAuthenticated(HttpContext context)
    {
        var counter = (Counter)context.Items[Key]!;
        counter.Phases["authentication"] = Stopwatch.GetElapsedTime(counter.AccessStarted).TotalMilliseconds;
    }

    internal static void BeginPolicy(HttpContext context)
        => ((Counter)context.Items[Key]!).PolicyStarted = Stopwatch.GetTimestamp();

    internal static void EndAccess(HttpContext context)
    {
        var counter = (Counter)context.Items[Key]!;
        counter.Phases["policy"] = Stopwatch.GetElapsedTime(counter.PolicyStarted).TotalMilliseconds;
        counter.Phases["access"] = Stopwatch.GetElapsedTime(counter.AccessStarted).TotalMilliseconds;
        // JIT time is process-wide. Interpret attribution only during the single-request cold probe.
        counter.Phases["access-jit"] = (System.Runtime.JitInfo.GetCompilationTime() - counter.AccessJitStarted).TotalMilliseconds;
    }

    private sealed class PhaseTimer(Counter counter, string phase) : IDisposable
    {
        private long started = Stopwatch.GetTimestamp();

        public void Dispose()
        {
            var timestamp = Interlocked.Exchange(ref started, 0);
            if (timestamp != 0)
                counter.Phases[phase] = counter.Phases.GetValueOrDefault(phase) +
                    Stopwatch.GetElapsedTime(timestamp).TotalMilliseconds;
        }
    }

    private static double Milliseconds(ref long ticks) =>
        TimeSpan.FromTicks(Interlocked.Read(ref ticks)).TotalMilliseconds;

    internal sealed class Connections(IHttpContextAccessor accessor) : DbConnectionInterceptor
    {
        public override void ConnectionOpened(DbConnection connection, ConnectionEndEventData data)
        {
            if (accessor.HttpContext?.Items[Key] is Counter counter)
                Interlocked.Add(ref counter.ConnectionTicks, data.Duration.Ticks);
        }

        public override Task ConnectionOpenedAsync(DbConnection connection, ConnectionEndEventData data,
            CancellationToken cancellationToken = default)
        {
            ConnectionOpened(connection, data);
            return Task.CompletedTask;
        }
    }

    internal sealed class Transactions(IHttpContextAccessor accessor) : DbTransactionInterceptor
    {
        public override void TransactionCommitted(DbTransaction transaction, TransactionEndEventData data)
        {
            if (accessor.HttpContext?.Items[Key] is Counter counter)
            {
                Interlocked.Add(ref counter.CommitTicks, data.Duration.Ticks);
                Interlocked.Increment(ref counter.Commits);
                if (counter.StockLockedAt != 0)
                {
                    counter.Phases["stock-hold"] = Stopwatch.GetElapsedTime(counter.StockLockedAt).TotalMilliseconds;
                    counter.StockLockedAt = 0;
                }
            }
        }

        public override Task TransactionCommittedAsync(DbTransaction transaction, TransactionEndEventData data,
            CancellationToken cancellationToken = default)
        {
            TransactionCommitted(transaction, data);
            return Task.CompletedTask;
        }
    }

    private void Record(CommandExecutedEventData data)
    {
        if (contexts.HttpContext?.Items[Key] is Counter counter)
        {
            Interlocked.Add(ref counter.SqlTicks, data.Duration.Ticks);
            Interlocked.Increment(ref counter.Commands);
        }
    }

    public override DbDataReader ReaderExecuted(DbCommand command, CommandExecutedEventData data, DbDataReader result)
    {
        Record(data);
        return result;
    }
    public override ValueTask<DbDataReader> ReaderExecutedAsync(DbCommand command, CommandExecutedEventData data, DbDataReader result, CancellationToken cancellationToken = default)
        => ValueTask.FromResult(ReaderExecuted(command, data, result));

    public override object? ScalarExecuted(DbCommand command, CommandExecutedEventData data, object? result)
    {
        Record(data);
        return result;
    }
    public override ValueTask<object?> ScalarExecutedAsync(DbCommand command, CommandExecutedEventData data, object? result, CancellationToken cancellationToken = default)
        => ValueTask.FromResult(ScalarExecuted(command, data, result));

    public override int NonQueryExecuted(DbCommand command, CommandExecutedEventData data, int result)
    {
        Record(data);
        return result;
    }
    public override ValueTask<int> NonQueryExecutedAsync(DbCommand command, CommandExecutedEventData data, int result, CancellationToken cancellationToken = default)
        => ValueTask.FromResult(NonQueryExecuted(command, data, result));
}
