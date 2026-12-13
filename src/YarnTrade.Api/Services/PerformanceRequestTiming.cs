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
                $"api;dur={clock.Elapsed.TotalMilliseconds:F3}, sql;dur={TimeSpan.FromTicks(Interlocked.Read(ref counter.SqlTicks)).TotalMilliseconds:F3}");
            return Task.CompletedTask;
        });
        await next();
    }

    private sealed class Counter
    {
        public long SqlTicks;
    }

    private void Record(CommandExecutedEventData data)
    {
        if (contexts.HttpContext?.Items[Key] is Counter counter)
            Interlocked.Add(ref counter.SqlTicks, data.Duration.Ticks);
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
