using System.Security.Claims;
using System.Runtime.CompilerServices;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

public sealed partial class ReportsController
{
    public sealed class WarehouseActivityRow
    {
        public Guid Id { get; init; }
        public string Warehouse { get; init; } = "";
        public string Name { get; init; } = "";
        public decimal Incoming { get; init; }
        public decimal Outgoing { get; init; }
        public decimal Balance { get; init; }
    }

    public sealed class StockActivityRow
    {
        public Guid Id { get; init; }
        public DateTime Date { get; init; }
        public string Warehouse { get; init; } = "";
        public string Code { get; init; } = "";
        public string Product { get; init; } = "";
        public string Color { get; init; } = "";
        public decimal? Incoming { get; init; }
        public decimal? Outgoing { get; init; }
        public string Reference { get; init; } = "";
        public DateOnly? DocumentDate { get; init; }
        public decimal Balance { get; init; }
    }

    [HttpPost("warehouse-activity/query"), RequirePermission("inventory.view")]
    public async Task<IActionResult> WarehouseActivity(WarehouseGridRequest request, CancellationToken ct,
        [FromQuery] DateOnly? from, [FromQuery] DateOnly? to)
    {
        if (from > to) return BadRequest(new { error = "بازهٔ تاریخ معتبر نیست." });
        var dateStart = (from ?? DateOnly.MinValue).ToDateTime(TimeOnly.MinValue);
        var moves = Through(VisibleMovements(), to);
        var totals = from movement in moves
                     group movement by movement.WarehouseId into warehouse
                     select new
                     {
                         Id = warehouse.Key,
                         Incoming = (decimal?)warehouse.Sum(m => m.Quantity > 0 && m.MovementDateUtc >= dateStart ? m.Quantity : 0),
                         Outgoing = (decimal?)warehouse.Sum(m => m.Quantity < 0 && m.MovementDateUtc >= dateStart ? -m.Quantity : 0),
                         Balance = (decimal?)warehouse.Sum(m => m.Quantity)
                     };
        var rows = from warehouse in db.Warehouses.AsNoTracking()
                   join total in totals on warehouse.Id equals total.Id into matches
                   from total in matches.DefaultIfEmpty()
                   select new WarehouseActivityRow
                   {
                       Id = warehouse.Id, Warehouse = warehouse.Code, Name = warehouse.NameFa,
                       Incoming = total.Incoming ?? 0,
                       Outgoing = total.Outgoing ?? 0, Balance = total.Balance ?? 0
                   };
        var result = await ServerReportQuery.Run(rows, request, ct, ["Warehouse", "Name", "Incoming", "Outgoing", "Balance"],
            summarize: async (filtered, token) =>
            {
                var totals = await filtered.GroupBy(_ => 1).Select(group => new
                {
                    Incoming = group.Sum(row => row.Incoming), Outgoing = group.Sum(row => row.Outgoing),
                    Balance = group.Sum(row => row.Balance)
                }).SingleOrDefaultAsync(token);
                return new Dictionary<string, decimal>
                {
                    ["incoming"] = totals?.Incoming ?? 0, ["outgoing"] = totals?.Outgoing ?? 0, ["balance"] = totals?.Balance ?? 0
                };
            });
        return result.Result ?? Ok(result.Value);
    }

    private static IQueryable<InventoryMovement> Through(IQueryable<InventoryMovement> query, DateOnly? to) =>
        to is { } date && date != DateOnly.MaxValue ? query.Where(move => move.MovementDateUtc < date.AddDays(1).ToDateTime(TimeOnly.MinValue)) : query;

    [HttpGet("stock/activity/first-date"), RequirePermission("inventory.view")]
    public async Task<IActionResult> StockActivityFirstDate(CancellationToken ct, [FromQuery] string? code,
        [FromQuery] Guid[]? warehouses, [FromQuery] Guid? productId, [FromQuery] Guid? colorId)
    {
        if (warehouses is { Length: > 100 } || code?.Length > 120) return BadRequest();
        var dates = StockActivityFacts(null, warehouses, productId, colorId);
        if (!string.IsNullOrWhiteSpace(code))
            dates = dates.Where(fact => db.YarnItems.Any(yarn => yarn.Id == fact.Movement.YarnItemId && yarn.Code == code));
        var first = await dates.MinAsync(fact => (DateTime?)fact.Movement.MovementDateUtc, ct);
        return Ok(new { firstDate = first is { } date ? DateOnly.FromDateTime(date) : (DateOnly?)null });
    }

    private IQueryable<InventoryFact> StockActivityFacts(DateOnly? to, Guid[]? warehouses, Guid? productId, Guid? colorId)
    {
        var facts = InventoryFacts(Through(VisibleMovements(), to).Where(movement => movement.Quantity != 0));
        if (warehouses is { Length: > 0 }) facts = facts.Where(fact => warehouses.Contains(fact.Movement.WarehouseId));
        if (productId.HasValue) facts = facts.Where(fact => fact.Movement.YarnItemId == productId && fact.ColorId == colorId);
        return facts;
    }

    [HttpPost("stock/activity/query"), RequirePermission("inventory.view")]
    public async Task<IActionResult> StockActivity(WarehouseGridRequest request, CancellationToken ct,
        [FromQuery] DateOnly? from, [FromQuery] DateOnly? to, [FromQuery] string? code, [FromQuery] Guid[]? warehouses,
        [FromQuery] Guid? productId, [FromQuery] Guid? colorId, [FromQuery(Name = "movement")] string? movementFilter)
    {
        if (from > to || warehouses is { Length: > 100 } || code?.Length > 120 ||
            movementFilter is not (null or "incoming" or "outgoing" or "none")) return BadRequest();
        // Apply the transaction scope before accumulating balances. The lower
        // display date is applied afterwards so the opening balance is included.
        var start = from?.ToDateTime(TimeOnly.MinValue);
        var end = to is { } last && last != DateOnly.MaxValue ? last.AddDays(1).ToDateTime(TimeOnly.MinValue) : (DateTime?)null;
        var warehouseScope = System.Text.Json.JsonSerializer.Serialize(warehouses ?? []);
        var yarnCode = string.IsNullOrWhiteSpace(code) ? null : code;
        var actorId = Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var userId) ? userId : (Guid?)null;
        var scopedPartner = IsScopedPartner;
        FormattableString ledgerQuery = $"""
            SELECT ledger.Id, ledger.[Date], ledger.Warehouse, ledger.Code, ledger.Product, ledger.Color,
                   ledger.Incoming, ledger.Outgoing, ledger.Reference, ledger.DocumentDate, ledger.Balance
            FROM (
                SELECT m.Id, m.MovementDateUtc AS [Date], w.Code AS Warehouse, y.Code,
                       CASE WHEN y.ComprehensiveName = N'' THEN y.NameFa ELSE y.ComprehensiveName END AS Product,
                       COALESCE(c.Value, N'') AS Color,
                       CASE WHEN m.Quantity > 0 THEN m.Quantity END AS Incoming,
                       CASE WHEN m.Quantity < 0 THEN -m.Quantity END AS Outgoing,
                       CASE WHEN sale.Id IS NOT NULL THEN sale.SaleNumber
                            WHEN invoice.Id IS NOT NULL THEN invoice.InternalNumber ELSE N'' END AS Reference,
                       CASE WHEN sale.Id IS NOT NULL THEN sale.SaleDate ELSE invoice.InvoiceDate END AS DocumentDate,
                       SUM(m.Quantity) OVER (
                           PARTITION BY m.YarnItemId, COALESCE(si.YarnColorId, pi.YarnColorId)
                           ORDER BY m.MovementDateUtc, m.Id ROWS UNBOUNDED PRECEDING
                       ) AS Balance
                FROM dbo.InventoryMovements AS m
                INNER JOIN dbo.Warehouses AS w ON w.Id = m.WarehouseId
                INNER JOIN dbo.YarnItems AS y ON y.Id = m.YarnItemId
                LEFT JOIN dbo.PurchaseInvoiceItems AS pi ON pi.Id = m.PurchaseInvoiceItemId
                LEFT JOIN dbo.SaleItems AS si ON si.Id = m.SaleItemId
                LEFT JOIN dbo.PurchaseInvoices AS invoice ON invoice.Id = COALESCE(pi.PurchaseInvoiceId, m.SourceDocumentId)
                LEFT JOIN dbo.Sales AS sale ON sale.Id = m.SourceDocumentId
                LEFT JOIN dbo.YarnColors AS c ON c.Id = COALESCE(si.YarnColorId, pi.YarnColorId)
                WHERE m.Quantity <> 0
                  /* movement-scope */
                  AND ({end} IS NULL OR m.MovementDateUtc < {end})
                  AND ({yarnCode} IS NULL OR y.Code = {yarnCode})
                  AND ({warehouseScope} = N'[]' OR m.WarehouseId IN (
                      SELECT selected.Id FROM OPENJSON({warehouseScope}) WITH (Id uniqueidentifier '$') AS selected
                  ))
                  AND ({productId} IS NULL OR (m.YarnItemId = {productId}
                      AND (COALESCE(si.YarnColorId, pi.YarnColorId) = {colorId} OR (COALESCE(si.YarnColorId, pi.YarnColorId) IS NULL AND {colorId} IS NULL))))
                  AND ({scopedPartner} = CAST(0 AS bit) OR EXISTS (
                      SELECT 1
                      FROM dbo.AspNetUsers AS actor
                      INNER JOIN dbo.BusinessContractVersions AS contract ON contract.PartnerPersonId = actor.PersonId
                      WHERE actor.Id = {actorId} AND actor.IsActive = CAST(1 AS bit)
                        AND (
                            (m.SaleItemId IS NOT NULL AND EXISTS (
                                SELECT 1 FROM dbo.Sales AS scopedSale
                                WHERE scopedSale.Id = si.SaleId AND scopedSale.BusinessContractVersionId = contract.Id
                            ))
                            OR (m.SaleItemId IS NULL AND pi.Id IS NOT NULL AND invoice.BusinessContractVersionId = contract.Id)
                        )
                  ))
            ) AS ledger
            WHERE {start} IS NULL OR ledger.[Date] >= {start}
            """;
        // Keep the scope inside the ledger window and expose equality predicates to the inventory index.
        // The extra predicates are equivalent to the supplied portions of the optional filters above.
        if (productId.HasValue || warehouses is { Length: 1 })
        {
            var parameters = ledgerQuery.GetArguments().ToList();
            var seek = "";
            if (warehouses is [var warehouse])
            {
                seek += $" AND m.WarehouseId = {{{parameters.Count}}}";
                parameters.Add(warehouse);
            }
            if (productId is Guid product)
            {
                seek += $" AND m.YarnItemId = {{{parameters.Count}}}";
                parameters.Add(product);
            }
            ledgerQuery = FormattableStringFactory.Create(
                ledgerQuery.Format.Replace("/* movement-scope */", seek, StringComparison.Ordinal), parameters.ToArray());
        }
        var rows = db.Database.SqlQuery<StockActivityRow>(ledgerQuery);
        var visibleRows = movementFilter switch
        {
            "incoming" => rows.Where(row => row.Incoming > 0),
            "outgoing" => rows.Where(row => row.Outgoing > 0),
            "none" => rows.Where(_ => false),
            _ => rows
        };
        var result = await ServerReportQuery.Run(visibleRows, request, ct,
            ["Date", "Warehouse", "Code", "Product", "Color", "Incoming", "Outgoing", "Reference", "DocumentDate", "Balance"], defaultSortColumn: "Date",
            summarize: async (filtered, token) =>
            {
                var totals = await filtered.GroupBy(_ => 1).Select(group => new
                {
                    Incoming = group.Sum(row => row.Incoming), Outgoing = group.Sum(row => row.Outgoing),
                    Balance = group.Sum(row => row.Balance)
                }).SingleOrDefaultAsync(token);
                return new Dictionary<string, decimal>
                {
                    ["incoming"] = totals?.Incoming ?? 0, ["outgoing"] = totals?.Outgoing ?? 0,
                    ["balance"] = totals?.Balance ?? 0
                };
            }, totalScope: movementFilter is null ? null : rows);
        return result.Result ?? Ok(result.Value);
    }

    internal sealed class InventoryFact
    {
        public required InventoryMovement Movement { get; init; }
        public Guid? ColorId { get; init; }
        public Guid? PurchaseId { get; init; }
    }

    private IQueryable<InventoryFact> InventoryFacts(IQueryable<InventoryMovement> movements) => InventoryFacts(db,movements);

    internal static IQueryable<InventoryFact> InventoryFacts(AppDbContext db,IQueryable<InventoryMovement> movements) =>
        from movement in movements
        join part in db.PurchaseInvoiceItems on movement.PurchaseInvoiceItemId equals (Guid?)part.Id into parts
        from part in parts.DefaultIfEmpty()
        join saleItem in db.SaleItems on movement.SaleItemId equals (Guid?)saleItem.Id into saleItems
        from saleItem in saleItems.DefaultIfEmpty()
        select new InventoryFact
        {
            Movement = movement, ColorId = saleItem.YarnColorId ?? part.YarnColorId, PurchaseId = part.PurchaseInvoiceId
        };
}
