using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

public sealed partial class ReportsController
{
    public sealed class StockBalanceRow
    {
        public Guid Id { get; init; }
        public required string Code { get; init; }
        public required string Yarn { get; init; }
        public required string Color { get; init; }
        public required string Warehouse { get; init; }
        public Guid? WarehouseId { get; init; }
        public decimal Quantity { get; init; }
        public decimal? GoodsUSD { get; init; }
        public decimal? FreightUSD { get; init; }
        public decimal? ImportUSD { get; init; }
        public decimal? ValueUSD { get; init; }
    }

    public sealed class PartnerBalanceRow
    {
        public Guid Id { get; init; }
        public required string Code { get; init; }
        public required string Partner { get; init; }
        public decimal DebitIRR { get; init; }
        public decimal CreditIRR { get; init; }
        public decimal BalanceIRR { get; init; }
        public decimal DebitUSD { get; init; }
        public decimal CreditUSD { get; init; }
        public decimal BalanceUSD { get; init; }
        public decimal PurchaseContributionUSD { get; init; }
        public decimal ImportContributionUSD { get; init; }
        public decimal SettlementUSD { get; init; }
    }

    public sealed class PartnerEntryRow
    {
        public Guid Id { get; init; }
        public DateOnly Date { get; init; }
        public required string Kind { get; init; }
        public required string Description { get; init; }
        public decimal DebitIRR { get; init; }
        public decimal CreditIRR { get; init; }
        public decimal DebitUSD { get; init; }
        public decimal CreditUSD { get; init; }
        public decimal? UnconvertedIRR { get; init; }
    }

    private static readonly string[] StockColumns =
        ["Code", "Yarn", "Color", "Warehouse", "Quantity", "GoodsUSD", "FreightUSD", "ImportUSD", "ValueUSD"];
    private static readonly string[] PartnerColumns =
        ["Code", "Partner", "DebitIRR", "CreditIRR", "BalanceIRR", "DebitUSD", "CreditUSD", "BalanceUSD",
         "PurchaseContributionUSD", "ImportContributionUSD", "SettlementUSD"];

    [HttpPost("stock/query"), RequirePermission("reports.view")]
    public Task<ActionResult<ServerGridPage<StockBalanceRow>>> StockByGoods(WarehouseGridRequest request, CancellationToken ct) =>
        StockBalances(request, byWarehouse: false, includeValues: CanSeeInventoryValues, ct);

    [CenterScoped, HttpPost("stock/warehouse-user/query"), RequirePermission("inventory.view")]
    public Task<ActionResult<ServerGridPage<StockBalanceRow>>> StockQuantities(WarehouseGridRequest request, CancellationToken ct) =>
        StockBalances(request, byWarehouse: false, includeValues: false, ct);

    [CenterScoped, HttpPost("warehouse-stock/query"), RequirePermission("inventory.view")]
    public async Task<ActionResult<ServerGridPage<StockBalanceRow>>> StockByWarehouse(
        WarehouseGridRequest request, [FromServices] IAuthorizationService authorization, CancellationToken ct,
        [FromQuery] Guid[]? warehouses = null, [FromQuery] string? code = null)
    {
        if (warehouses is { Length: > 100 }) return BadRequest();
        var includeValues = CanSeeInventoryValues && (await authorization.AuthorizeAsync(User, null, new PermissionRequirement("reports.view"))).Succeeded;
        return await StockBalances(request, byWarehouse: true, includeValues, ct, warehouses, code);
    }

    private bool CanSeeInventoryValues => User.IsInRole("Administrator") || User.IsInRole("Manager");

    private async Task<ActionResult<ServerGridPage<StockBalanceRow>>> StockBalances(
        WarehouseGridRequest request, bool byWarehouse, bool includeValues, CancellationToken ct, Guid[]? warehouses = null, string? code = null)
    {
        var layers = db.InventoryLayers.AsNoTracking().Where(layer => layer.RemainingQuantity > 0);
        var scope = await CurrentUserDataScope.Resolve(dataScope, User, ct);
        string? warehouseStamp = null;
        if (scope.Access != BusinessAccess.AllCenters)
        {
            var visible = scope.WarehouseIds(db);
            if (byWarehouse)
                layers = layers.Where(layer => visible.Contains(layer.WarehouseId));
            else
            {
                // MIN(layer.Id) can survive revocation. Bind the aggregate and export to the same set.
                var allowed = await visible.Distinct().OrderBy(id => id).ToArrayAsync(ct);
                layers = layers.Where(layer => allowed.Contains(layer.WarehouseId));
                warehouseStamp = ":" + Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(
                    System.Runtime.InteropServices.MemoryMarshal.AsBytes(allowed.AsSpan())));
            }
            includeValues = false;
        }
        if (warehouses is { Length: > 0 }) layers = layers.Where(layer => warehouses.Contains(layer.WarehouseId));
        if (IsScopedPartner)
        {
            var contracts = VisibleContracts();
            var visibleItems = from item in db.PurchaseInvoiceItems
                               join purchase in db.PurchaseInvoices on item.PurchaseInvoiceId equals purchase.Id
                               where contracts.Contains(purchase.BusinessContractVersionId)
                               select item.Id;
            layers = layers.Where(layer => visibleItems.Contains(layer.PurchaseInvoiceItemId));
        }

        var totals = from layer in layers
                     group layer by new { layer.YarnItemId, layer.YarnColorId, WarehouseId = byWarehouse ? (Guid?)layer.WarehouseId : null }
                     into stock
                     select new
                     {
                         Id = stock.Min(layer => layer.Id),
                         stock.Key.YarnItemId,
                         stock.Key.YarnColorId,
                         stock.Key.WarehouseId,
                         Quantity = stock.Sum(layer => layer.RemainingQuantity),
                         Goods = stock.Sum(layer => layer.RemainingQuantity * layer.UnitPurchaseUSD),
                         Freight = stock.Sum(layer => layer.RemainingQuantity * layer.UnitInternationalFreightUSD),
                         Import = stock.Sum(layer => layer.RemainingQuantity * layer.UnitIranianImportCostUSD),
                         Value = stock.Sum(layer => layer.RemainingQuantity *
                             (layer.UnitPurchaseUSD + layer.UnitInternationalFreightUSD + layer.UnitIranianImportCostUSD))
                     };

        var products = db.YarnItems.AsNoTracking();
        if (!string.IsNullOrWhiteSpace(code)) products = products.Where(yarn => yarn.Code == code);
        var rows = from stock in totals
                   join yarn in products on stock.YarnItemId equals yarn.Id
                   join color in db.Set<YarnColor>().AsNoTracking() on stock.YarnColorId equals (Guid?)color.Id into colors
                   from color in colors.DefaultIfEmpty()
                   join warehouse in db.Warehouses.AsNoTracking() on stock.WarehouseId equals (Guid?)warehouse.Id into matchingWarehouses
                   from warehouse in matchingWarehouses.DefaultIfEmpty()
                   select new StockBalanceRow
                   {
                       Id = stock.Id,
                       Code = yarn.Code,
                       Yarn = yarn.ComprehensiveName == "" ? yarn.NameFa : yarn.ComprehensiveName,
                       Color = color == null ? "" : color.Value,
                       Warehouse = warehouse == null ? "" : warehouse.Code,
                       WarehouseId = stock.WarehouseId,
                       Quantity = stock.Quantity,
                       GoodsUSD = includeValues ? stock.Goods : null,
                       FreightUSD = includeValues ? stock.Freight : null,
                       ImportUSD = includeValues ? stock.Import : null,
                       ValueUSD = includeValues ? stock.Value : null
                   };

        var outputPolicy = dataScope?.BusinessEnabled == true ? scope.Access + (includeValues ? ":cost" : ":quantity") + warehouseStamp : null;
        if (request.OutputIds is { } ids)
        {
            if (outputPolicy is null || request.OutputPolicy != outputPolicy ||
                await rows.CountAsync(row => ids.Contains(row.Id), ct) != ids.Length) return Forbid();
            return NoContent();
        }
        var columns = includeValues ? StockColumns : StockColumns[..5];
        var result = await ServerReportQuery.Run(rows, request, ct, columns, defaultSortColumn: byWarehouse ? "Warehouse" : "Code",
            summarize: async (filtered, token) => new Dictionary<string, decimal>
            {
                ["quantity"] = await filtered.SumAsync(row => row.Quantity, token)
            });
        return ServerReportQuery.WithOutputPolicy(result, outputPolicy);
    }

    [HttpPost("partner-balances/query"), RequirePermission("partners.view")]
    public Task<ActionResult<ServerGridPage<PartnerBalanceRow>>> PartnerBalances(WarehouseGridRequest request, CancellationToken ct)
    {
        var balances = from entry in VisiblePartnerLedger()
                       group entry by entry.PartnerId into ledger
                       select new
                       {
                           Id = ledger.Key,
                           DebitIRR = ledger.Sum(entry => entry.DebitIRR),
                           CreditIRR = ledger.Sum(entry => entry.CreditIRR),
                           BalanceIRR = ledger.Sum(entry => entry.CreditIRR - entry.DebitIRR),
                           DebitUSD = ledger.Sum(entry => entry.DebitUSD),
                           CreditUSD = ledger.Sum(entry => entry.CreditUSD),
                           BalanceUSD = ledger.Sum(entry => entry.CreditUSD - entry.DebitUSD),
                           PurchaseContributionUSD = ledger.Where(entry =>
                               entry.EntryType == "PurchaseAndFreightContribution" || entry.EntryType == "YarnPurchaseContribution")
                               .Sum(entry => entry.CreditUSD - entry.DebitUSD),
                           ImportContributionUSD = ledger.Where(entry => entry.EntryType == "IranianImportCostContribution")
                               .Sum(entry => entry.CreditUSD - entry.DebitUSD),
                           SettlementUSD = ledger.Where(entry => entry.EntryType == "Settlement")
                               .Sum(entry => entry.DebitUSD - entry.CreditUSD)
                       };
        var rows = from balance in balances
                   join person in db.Persons.AsNoTracking() on balance.Id equals person.Id into people
                   from person in people.DefaultIfEmpty()
                   join investor in db.Investors.AsNoTracking() on balance.Id equals investor.Id into investors
                   from investor in investors.DefaultIfEmpty()
                   select new PartnerBalanceRow
                   {
                       Id = balance.Id,
                       Code = person != null ? person.PersonCode : investor != null ? investor.InvestorCode : balance.Id.ToString(),
                       Partner = person != null ? person.DisplayName : investor != null ? investor.LegalName : "",
                       DebitIRR = balance.DebitIRR,
                       CreditIRR = balance.CreditIRR,
                       BalanceIRR = balance.BalanceIRR,
                       DebitUSD = balance.DebitUSD,
                       CreditUSD = balance.CreditUSD,
                       BalanceUSD = balance.BalanceUSD,
                       PurchaseContributionUSD = balance.PurchaseContributionUSD,
                       ImportContributionUSD = balance.ImportContributionUSD,
                       SettlementUSD = balance.SettlementUSD
                   };
        return ServerReportQuery.Run(rows, request, ct, PartnerColumns);
    }

    [HttpPost("partner-balances/{partnerId:guid}/entries/query"), RequirePermission("partners.view")]
    public Task<ActionResult<ServerGridPage<PartnerEntryRow>>> PartnerBalanceEntries(Guid partnerId, WarehouseGridRequest request,
        CancellationToken ct, [FromQuery] string? language, [FromQuery] bool profitOnly = false)
    {
        var visible = VisiblePartnerLedger();
        var entries = visible.Where(entry => entry.PartnerId == partnerId);
        if (profitOnly)
            entries = entries.Where(entry => entry.EntryType == "CashProfit" || entry.EntryType == "CashLoss"
                || entry.EntryType == "CreditIncrease" || entry.EntryType == "Reversal" && visible.Any(source =>
                    source.Id == entry.ReversalOfEntryId &&
                    (source.EntryType == "CashProfit" || source.EntryType == "CashLoss" || source.EntryType == "CreditIncrease")));
        var rows = entries.Select(entry => new PartnerEntryRow
        {
            Id = entry.Id,
            Date = entry.EntryDate,
            Kind = entry.EntryType,
            Description = language == "en" ? entry.DescriptionEn : entry.DescriptionFa,
            DebitIRR = entry.DebitIRR,
            CreditIRR = entry.CreditIRR,
            DebitUSD = entry.DebitUSD,
            CreditUSD = entry.CreditUSD,
            UnconvertedIRR = profitOnly && (entry.EntryType == "CashProfit" || entry.EntryType == "CreditIncrease")
                && !visible.Any(reversal => reversal.ReversalOfEntryId == entry.Id)
                ? entry.CreditIRR - (from allocation in db.PartnerSettlementAllocations
                    join settlement in db.PartnerSettlements on allocation.PartnerSettlementId equals settlement.Id
                    where allocation.PartnerLedgerEntryId == entry.Id && settlement.PartnerId == entry.PartnerId
                        && settlement.Status == DocumentStatus.Posted
                    select (decimal?)allocation.AllocatedIRR).Sum()
                : null
        });
        return ServerReportQuery.Run(rows, request, ct,
            ["Date", "Kind", "Description", "DebitIRR", "CreditIRR", "DebitUSD", "CreditUSD", "UnconvertedIRR"], recencyColumn: "Date");
    }
}
