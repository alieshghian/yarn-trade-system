using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;

namespace YarnTrade.Api.Controllers;

internal static class InvoiceNavigation
{
    internal static async Task<Guid?> Seek<T>(IQueryable<T> documents, Guid? anchor, string direction, CancellationToken ct) where T : AuditedEntity
    {
        if (direction is not ("first" or "last" or "previous" or "next")) return null;
        if (anchor.HasValue && direction is ("previous" or "next"))
        {
            var current = await documents.Where(x => x.Id == anchor).Select(x => new { x.CreatedAtUtc, x.Id }).SingleOrDefaultAsync(ct);
            if (current is null) return null;
            documents = direction == "previous"
                ? documents.Where(x => x.CreatedAtUtc < current.CreatedAtUtc || x.CreatedAtUtc == current.CreatedAtUtc && x.Id.CompareTo(current.Id) < 0)
                : documents.Where(x => x.CreatedAtUtc > current.CreatedAtUtc || x.CreatedAtUtc == current.CreatedAtUtc && x.Id.CompareTo(current.Id) > 0);
        }
        var ordered = direction is "previous" or "last"
            ? documents.OrderByDescending(x => x.CreatedAtUtc).ThenByDescending(x => x.Id)
            : documents.OrderBy(x => x.CreatedAtUtc).ThenBy(x => x.Id);
        return await ordered.Select(x => (Guid?)x.Id).FirstOrDefaultAsync(ct);
    }
}
