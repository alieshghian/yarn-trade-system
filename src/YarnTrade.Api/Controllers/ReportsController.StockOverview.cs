using System.Linq.Expressions;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

public sealed partial class ReportsController
{
    public sealed class StockOverviewRow
    {
        public Guid Id { get; init; }
        public Guid ProductId { get; init; }
        public Guid? ColorId { get; init; }
        public Guid? WarehouseId { get; init; }
        public string Code { get; init; } = "";
        public string Yarn { get; init; } = "";
        public string Color { get; init; } = "";
        public string Warehouse { get; init; } = "";
        public string WarehouseName { get; init; } = "";
        public decimal Incoming { get; init; }
        public decimal Outgoing { get; init; }
        public decimal Quantity { get; init; }
        public decimal Ordered { get; init; }
        public decimal InTransit { get; init; }
        public decimal Customs { get; init; }
        public decimal Expected { get; init; }
    }

    private sealed class StockWeight
    {
        public Guid Id { get; init; }
        public Guid YarnItemId { get; init; }
        public Guid? ColorId { get; init; }
        public Guid? WarehouseId { get; init; }
        public decimal Incoming { get; init; }
        public decimal Outgoing { get; init; }
        public decimal Quantity { get; init; }
        public decimal Ordered { get; init; }
        public decimal InTransit { get; init; }
        public decimal Customs { get; init; }
    }

    [HttpPost("stock/overview/query"), RequirePermission("inventory.view")]
    public Task<IActionResult> StockOverview(WarehouseGridRequest request, CancellationToken ct,
        [FromQuery] DateOnly? from, [FromQuery] DateOnly? to) =>
        StockOverviewPage(request, ct, from, to, null, null);

    [HttpPost("stock/by-item-warehouses/query"), RequirePermission("inventory.view")]
    public Task<IActionResult> StockByItemWarehouses(WarehouseGridRequest request, CancellationToken ct,
        [FromQuery] Guid productId, [FromQuery] Guid? colorId, [FromQuery] DateOnly? from, [FromQuery] DateOnly? to) =>
        productId == Guid.Empty ? Task.FromResult<IActionResult>(BadRequest()) :
            StockOverviewPage(request, ct, from, to, productId, colorId);

    private async Task<IActionResult> StockOverviewPage(WarehouseGridRequest request, CancellationToken ct,
        DateOnly? from, DateOnly? to, Guid? productId, Guid? colorId)
    {
        if (from > to) return BadRequest(new { error = "بازهٔ تاریخ معتبر نیست." });
        var byWarehouse = productId.HasValue;
        if (!byWarehouse && yarnPurchase?.Restored != true) return NotFound();
        if (!byWarehouse && IsScopedPartner) return Forbid();

        var beginning = (from ?? DateOnly.MinValue).ToDateTime(TimeOnly.MinValue);
        var facts = InventoryFacts(Through(VisibleMovements(), to));
        if (byWarehouse) facts = facts.Where(x => x.Movement.YarnItemId == productId && x.ColorId == colorId);
        var weights = facts.Select(x => new StockWeight
        {
            Id = x.Movement.Id, YarnItemId = x.Movement.YarnItemId, ColorId = x.ColorId,
            WarehouseId = byWarehouse ? x.Movement.WarehouseId : null,
            Incoming = x.Movement.MovementDateUtc >= beginning && x.Movement.Quantity > 0 ? x.Movement.Quantity : 0,
            Outgoing = x.Movement.MovementDateUtc >= beginning && x.Movement.Quantity < 0 ? -x.Movement.Quantity : 0,
            Quantity = x.Movement.Quantity, Ordered = 0, InTransit = 0, Customs = 0
        });
        if (!byWarehouse)
        {
            // Outstanding quantities reflect the recorded current stage, even when the movement period is historical.
            weights = weights.Concat(StockPipelineSource().Where(x => x.Unit == "KG").Select(x => new StockWeight
            {
                Id = x.Id, YarnItemId = x.YarnItemId, ColorId = x.ColorId, WarehouseId = null,
                Incoming = 0, Outgoing = 0, Quantity = 0,
                Ordered = x.StageKey == "ordered" ? x.Quantity : 0,
                InTransit = x.StageKey == "loaded" || x.StageKey == "shipped" ? x.Quantity : 0,
                Customs = x.StageKey == "arrived" || x.StageKey == "cleared" ? x.Quantity : 0
            }));
        }

        var rows = StockOverviewRows(weights);
        // The unsearched page is cheaper as a single ordered read than as a key scan plus hydration.
        var canReadNarrowPage = !byWarehouse && db.Database.IsSqlServer() &&
            !string.IsNullOrWhiteSpace(request.Search) &&
            request.Sort is not { Count: > 0 } && request.Filters is not { Count: > 0 };
        var result = await ServerReportQuery.Run(rows, request, ct,
            byWarehouse ? ["Warehouse", "WarehouseName", "Incoming", "Outgoing", "Quantity"] :
                ["Code", "Yarn", "Color", "Incoming", "Outgoing", "Quantity", "Ordered", "InTransit", "Customs", "Expected"],
            defaultSortColumn: byWarehouse ? "Warehouse" : "Code",
            summarizeAndCount: (scope, matches, token) => SummarizeStockOverview(scope, matches, byWarehouse, token),
            omitDecimalCellsForExactIdentifiers: db.Database.IsSqlServer(),
            skipUnneededSqlNormalization: db.Database.IsSqlServer(),
            readPage: canReadNarrowPage ? (page, token) => ReadStockOverviewPage(page, weights, token) : null);
        return result.Result ?? Ok(result.Value);
    }

    private async Task<StockOverviewRow[]> ReadStockOverviewPage(
        IQueryable<StockOverviewRow> page, IQueryable<StockWeight> weights, CancellationToken ct)
    {
        // Keep the text and all weight sums out of the sorted page projection. SQL can
        // discard sums there unless the approved search explicitly needs them.
        var keys = await page.Select(row => new { row.Id, row.ProductId, row.ColorId }).ToArrayAsync(ct);
        if (keys.Length == 0) return [];

        var products = keys.Select(key => key.ProductId).Distinct().ToArray();
        var ids = keys.Select(key => key.Id).Distinct().ToArray();
        var details = await StockOverviewRows(weights.Where(weight => products.Contains(weight.YarnItemId)))
            .Where(row => ids.Contains(row.Id)).ToArrayAsync(ct);
        var byKey = details.ToDictionary(row => (row.Id, row.ProductId, row.ColorId));
        var result = new StockOverviewRow[keys.Length];
        for (var index = 0; index < keys.Length; index++)
        {
            var key = keys[index];
            if (!byKey.TryGetValue((key.Id, key.ProductId, key.ColorId), out var row))
                return await page.ToArrayAsync(ct);
            result[index] = row;
        }
        return result;
    }

    private IQueryable<StockOverviewRow> StockOverviewRows(IQueryable<StockWeight> weights)
    {
        var totals = from weight in weights
                     group weight by new { weight.YarnItemId, weight.ColorId, weight.WarehouseId } into bucket
                     select new
                     {
                         Id = bucket.Min(x => x.Id),
                         bucket.Key.YarnItemId, bucket.Key.ColorId, bucket.Key.WarehouseId,
                         Incoming = bucket.Sum(x => x.Incoming), Outgoing = bucket.Sum(x => x.Outgoing),
                         Quantity = bucket.Sum(x => x.Quantity), Ordered = bucket.Sum(x => x.Ordered),
                         InTransit = bucket.Sum(x => x.InTransit), Customs = bucket.Sum(x => x.Customs)
                     };
        return from total in totals
                   join yarn in db.YarnItems on total.YarnItemId equals yarn.Id
                   join color in db.Set<YarnTrade.Api.Domain.YarnColor>() on total.ColorId equals (Guid?)color.Id into colors
                   from color in colors.DefaultIfEmpty()
                   join warehouse in db.Warehouses on total.WarehouseId equals (Guid?)warehouse.Id into warehouses
                   from warehouse in warehouses.DefaultIfEmpty()
                   select new StockOverviewRow
                   {
                       Id = total.Id, ProductId = total.YarnItemId, ColorId = total.ColorId, WarehouseId = total.WarehouseId,
                       Code = yarn.Code, Yarn = yarn.ComprehensiveName == "" ? yarn.NameFa : yarn.ComprehensiveName,
                       Color = color == null ? "" : color.Value, Warehouse = warehouse == null ? "" : warehouse.Code,
                       WarehouseName = warehouse == null ? "" : warehouse.NameFa,
                       Incoming = total.Incoming, Outgoing = total.Outgoing, Quantity = total.Quantity,
                       Ordered = total.Ordered, InTransit = total.InTransit, Customs = total.Customs,
                       Expected = total.Ordered + total.InTransit + total.Customs
                   };
    }

    private static async Task<(IReadOnlyDictionary<string, decimal> Totals,
        IReadOnlyDictionary<string, decimal> Filtered, int Count)> SummarizeStockOverview(
        IQueryable<StockOverviewRow> rows, Expression<Func<StockOverviewRow, bool>> matches,
        bool byWarehouse, CancellationToken ct)
    {
        // At most two groups are returned. Both totals share the same inventory and pipeline scan.
        var groups = await rows.GroupBy(matches).Select(g => new
        {
            Matches = g.Key, Count = g.Count(), Incoming = g.Sum(x => x.Incoming),
            Outgoing = g.Sum(x => x.Outgoing), Quantity = g.Sum(x => x.Quantity),
            Ordered = g.Sum(x => x.Ordered), InTransit = g.Sum(x => x.InTransit), Customs = g.Sum(x => x.Customs)
        }).ToArrayAsync(ct);

        IReadOnlyDictionary<string, decimal> ToTotals(bool filtered)
        {
            var scope = filtered ? groups.Where(group => group.Matches) : groups;
            var result = new Dictionary<string, decimal>
            {
                ["incoming"] = scope.Sum(g => g.Incoming), ["outgoing"] = scope.Sum(g => g.Outgoing),
                ["quantity"] = scope.Sum(g => g.Quantity)
            };
            if (!byWarehouse)
            {
                result["ordered"] = scope.Sum(g => g.Ordered);
                result["inTransit"] = scope.Sum(g => g.InTransit);
                result["customs"] = scope.Sum(g => g.Customs);
                result["expected"] = result["ordered"] + result["inTransit"] + result["customs"];
            }
            return result;
        }

        return (ToTotals(false), ToTotals(true), groups.Where(group => group.Matches).Sum(group => group.Count));
    }
}
