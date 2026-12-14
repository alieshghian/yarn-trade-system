using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using System.Text.Json.Serialization;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

// Sources are explicit permission-checked endpoints, never arbitrary URLs supplied by a document.
[ApiController, Route("api/system-lookups"), Authorize]
public sealed class SystemLookupsController(AppDbContext db, IDataScope? dataScope = null) : ControllerBase
{
    private Task<BusinessScope> Scope(CancellationToken ct) => CurrentUserDataScope.Resolve(dataScope, User, ct);

    private const string LookupSourceCharacters = AppDbContext.LookupSourceCharacters;
    private const string LookupTargetCharacters = AppDbContext.LookupTargetCharacters;

    private static string NormalizeLookupCode(string code)
    {
        var result = code.Normalize(System.Text.NormalizationForm.FormKC).ToLowerInvariant().Replace("\u200c", "").Trim();
        for (var index = 0; index < LookupSourceCharacters.Length; index++)
            result = result.Replace(LookupSourceCharacters[index], LookupTargetCharacters[index]);
        return result;
    }

    public sealed record Item
    {
        public Guid Id { get; init; }
        public string Code { get; init; } = "";
        public string Name { get; init; } = "";
        [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public Guid? ColorId { get; init; }
        [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public string? ColorCode { get; init; }
    }

    [HttpGet("persons"), RequirePermission("persons.view")]
    public Task<object> Persons(string? q, string? fields, int page = 1, CancellationToken ct = default) =>
        Search(db.Persons.AsNoTracking().Where(x => x.IsActive).Select(x => new Item { Id = x.Id, Code = x.PersonCode, Name = x.DisplayName }), q, fields, page, ct);

    [CenterScoped, HttpGet("buyers"), RequirePermission("persons.view")]
    public async Task<object> Buyers(string? q, string? fields, int page = 1, CancellationToken ct = default) =>
        await Search(BuyerItems((await Scope(ct)).Buyers(db)), q, fields, page, ct);

    private IQueryable<Item> BuyerItems(IQueryable<Person>? source = null) => (source ?? db.Persons).AsNoTracking()
        .Where(x => x.IsActive && (x.Job!.Code == "CUSTOMER" || x.Roles.Any(role => role.Role == "Customer")))
        .Select(x => new Item { Id = x.Id, Code = x.Roles.Where(role => role.Role == "Customer").Select(role => role.Code).FirstOrDefault() ?? x.PersonCode, Name = x.DisplayName });

    [CenterScoped, HttpGet("buyers/{id:guid}"), RequirePermission("persons.view")]
    public async Task<IActionResult> Buyer(Guid id, CancellationToken ct) =>
        await BuyerItems((await Scope(ct)).Buyers(db)).SingleOrDefaultAsync(x => x.Id == id, ct) is { } item ? Ok(item) : NotFound();

    private IQueryable<Item> SupplierItems() => db.Persons.AsNoTracking()
        .Where(x => x.IsActive && (x.Job!.Code == "SUPPLIER" || x.Job.Code == "PARTNER" || x.PartnerKind != PartnerKind.None
            || x.Roles.Any(role => role.Role == "Supplier" || role.Role == "ForeignSupplier" || role.Role == "Partner")))
        .Select(x => new Item { Id = x.Id, Code = x.Roles.Where(role => role.Role == "Supplier").Select(role => role.Code).FirstOrDefault() ?? x.PersonCode, Name = x.DisplayName });

    [HttpGet("purchase-suppliers"), RequirePermission("persons.view")]
    public Task<object> PurchaseSuppliers(string? q, string? fields, int page = 1, CancellationToken ct = default) =>
        Search(SupplierItems(), q, fields, page, ct);

    [HttpGet("purchase-suppliers/{id:guid}"), RequirePermission("persons.view")]
    public async Task<IActionResult> PurchaseSupplier(Guid id, CancellationToken ct) =>
        await SupplierItems().SingleOrDefaultAsync(x => x.Id == id, ct) is { } item ? Ok(item) : NotFound();

    [CenterScoped, HttpGet("receipt-buyers"), RequirePermission("finance.view")]
    public async Task<object> ReceiptBuyers(string? q, string? fields, int page = 1, CancellationToken ct = default) =>
        await Search(BuyerItems((await Scope(ct)).Buyers(db)), q, fields, page, ct);

    [CenterScoped, HttpGet("receipt-buyers/by-code"), RequirePermission("finance.view")]
    public async Task<IActionResult> ReceiptBuyerByCode(string code, CancellationToken ct) => await MatchCode(BuyerItems((await Scope(ct)).Buyers(db)), code, ct);

    [CenterScoped, HttpGet("receipt-buyers/{id:guid}"), RequirePermission("finance.view")]
    public async Task<IActionResult> ReceiptBuyer(Guid id, CancellationToken ct) =>
        await BuyerItems((await Scope(ct)).Buyers(db)).SingleOrDefaultAsync(x => x.Id == id, ct) is { } item ? Ok(item) : NotFound();

    [HttpGet("brands"), RequirePermission("brands.view")]
    public Task<object> Brands(string? q, string? fields, int page = 1, CancellationToken ct = default, Guid? ownerPersonId = null) =>
        Search(db.Brands.AsNoTracking().Where(x => ownerPersonId == null || !db.PersonBrands.Any(link => link.BrandId == x.Id && link.PersonId != ownerPersonId))
            .Select(x => new Item { Id = x.Id, Code = x.BrandCode, Name = x.BrandName }), q, fields, page, ct);

    [HttpGet("sellers"),RequirePermission("persons.view")]
    public Task<object> Sellers(string? q,string? fields,int page=1,CancellationToken ct=default)=>
        Search(SellerItems(),q,fields,page,ct);

    private IQueryable<Item> SellerItems() => db.Persons.AsNoTracking()
        .Where(x => x.IsActive && (x.Job!.Code == "SELLER" || x.Roles.Any(role => role.Role == "Seller" || role.Role == "InternalSeller")))
        .Select(x => new Item { Id = x.Id, Code = x.Roles.Where(role => role.Role == "Seller").Select(role => role.Code).FirstOrDefault() ?? x.PersonCode, Name = x.DisplayName });

    [HttpGet("sellers/{id:guid}"), RequirePermission("persons.view")]
    public async Task<IActionResult> Seller(Guid id, CancellationToken ct) =>
        await SellerItems().SingleOrDefaultAsync(x => x.Id == id, ct) is { } item ? Ok(item) : NotFound();

    // This source exposes all saved nodes. Assignment restrictions belong to the consuming operational write.
    private IQueryable<Item> ProductGroupItems() {
        var active=db.ProductGroups.AsNoTracking().Where(x=>!x.IsDeleted);
        return active
          .Select(n=>new Item{Id=n.Id,Code=n.RootCode,Name=n.Depth==0?n.Name:n.Depth==1?n.Parent!.Name+" / "+n.Name:n.Depth==2?n.Parent!.Parent!.Name+" / "+n.Parent.Name+" / "+n.Name:n.Depth==3?n.Parent!.Parent!.Parent!.Name+" / "+n.Parent.Parent.Name+" / "+n.Parent.Name+" / "+n.Name:n.Parent!.Parent!.Parent!.Parent!.Name+" / "+n.Parent.Parent.Parent.Name+" / "+n.Parent.Parent.Name+" / "+n.Parent.Name+" / "+n.Name});
    }
    [HttpGet("productGroups"),RequirePermission("productGroups.view")]
    public Task<object> ProductGroups(string? q,string? fields,int page=1,CancellationToken ct=default)=>Search(ProductGroupItems(),q,fields,page,ct);
    [HttpGet("productGroups/{id:guid}"),RequirePermission("productGroups.view")]
    public async Task<IActionResult> ProductGroup(Guid id,CancellationToken ct=default)=>await ProductGroupItems().SingleOrDefaultAsync(x=>x.Id==id,ct) is {} item?Ok(item):NotFound();
    private IQueryable<Item> WarehouseItems(IQueryable<Guid> visible)=>db.Warehouses.AsNoTracking().Where(x=>x.IsActive && visible.Contains(x.Id)).Select(x=>new Item{Id=x.Id,Code=x.Code,Name=x.NameFa});
    [CenterScoped, HttpGet("warehouses"),RequirePermission("warehouses.view")]
    public async Task<object> Warehouses(string? q,string? fields,int page=1,CancellationToken ct=default)=>await Search(WarehouseItems((await Scope(ct)).WarehouseIds(db)),q,fields,page,ct);
    [CenterScoped, HttpGet("warehouses/{id:guid}"),RequirePermission("warehouses.view")]
    public async Task<IActionResult> Warehouse(Guid id,CancellationToken ct=default)=>await WarehouseItems((await Scope(ct)).WarehouseIds(db)).SingleOrDefaultAsync(x=>x.Id==id,ct) is {} item?Ok(item):NotFound();

    private IQueryable<Item> YarnItems(bool activeOnly) => db.YarnItems.AsNoTracking()
        .Where(x => !activeOnly || x.IsActive)
        .Select(x => new Item { Id = x.Id, Code = x.Code, Name = x.ComprehensiveName == "" ? x.NameFa : x.ComprehensiveName });

    private IQueryable<Item> AvailableGoods(Guid warehouseId, IQueryable<Guid> visible) => YarnItems(true).Where(item => visible.Contains(warehouseId) &&
        db.InventoryLayers.Any(layer => layer.WarehouseId == warehouseId && layer.YarnItemId == item.Id && layer.RemainingQuantity > 0));

    [CenterScoped, HttpGet("sale-stock"), RequirePermission("sales.create"), RequirePermission("yarns.view")]
    public async Task<object> SaleStock(Guid warehouseId,string? q,string? fields,int page=1,CancellationToken ct=default) =>
        await Search(AvailableGoods(warehouseId,(await Scope(ct)).WarehouseIds(db, sell: true)),q,fields,page,ct);

    [CenterScoped, HttpGet("sale-stock/by-code"), RequirePermission("sales.create"), RequirePermission("yarns.view")]
    public async Task<IActionResult> StockByCode(Guid warehouseId,string code,CancellationToken ct) =>
        await MatchCode(AvailableGoods(warehouseId,(await Scope(ct)).WarehouseIds(db, sell: true)),code,ct);

    [CenterScoped, HttpGet("yarns"), RequirePermission("yarns.view")]
    public Task<object> Yarns(string? q, string? fields, int page = 1, CancellationToken ct = default) =>
        Search(YarnItems(activeOnly: true), q, fields, page, ct);

    [CenterScoped, HttpGet("yarns/{id:guid}"), RequirePermission("yarns.view")]
    public async Task<IActionResult> Yarn(Guid id, CancellationToken ct = default) =>
        await YarnItems(activeOnly: false).SingleOrDefaultAsync(x => x.Id == id, ct) is { } item ? Ok(item) : NotFound();

    [CenterScoped, HttpGet("yarns/by-code"), RequirePermission("yarns.view")]
    public Task<IActionResult> YarnByCode(string code, CancellationToken ct) => MatchCode(YarnItems(true),code,ct);

    private async Task<IActionResult> MatchCode(IQueryable<Item> active,string code,CancellationToken ct)
    {
        var term = code.Trim();
        if (term.Length is 0 or > 120) return NotFound();
        var normalized = NormalizeLookupCode(term);
        var literal = active.Where(item => item.Code == term);
        var changedScript = !term.Equals(normalized, StringComparison.OrdinalIgnoreCase);
        var sqlServer = db.Database.IsSqlServer();
        var matches = sqlServer && changedScript ? await MatchNormalizedSql(literal, active, normalized, ct) : await literal.Take(2).ToListAsync(ct);
        if (matches.Count == 0)
        {
            if (sqlServer && !changedScript)
            {
                matches = await MatchNormalizedSql(null, active, normalized, ct);
            }
            else if (!sqlServer)
                matches = await active.Where(item =>
                    AppDbContext.TranslateLookupCharacters(item.Code.ToLower().Replace("\u200c", ""), LookupSourceCharacters, LookupTargetCharacters) == normalized)
                    .Take(2).ToListAsync(ct);
        }
        return matches.Count == 1 ? Ok(matches[0]) : NotFound();
    }

    private Task<List<Item>> MatchNormalizedSql(IQueryable<Item>? literal, IQueryable<Item> active, string normalized, CancellationToken ct)
        => db.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            await db.Database.OpenConnectionAsync(ct);
            try
            {
                // SQL Server ignores indexes on computed columns unless the session options match.
                await db.Database.ExecuteSqlRawAsync("""
                    SET ANSI_NULLS ON;
                    SET ANSI_PADDING ON;
                    SET ANSI_WARNINGS ON;
                    SET ARITHABORT ON;
                    SET CONCAT_NULL_YIELDS_NULL ON;
                    SET QUOTED_IDENTIFIER ON;
                    SET NUMERIC_ROUNDABORT OFF;
                    """, ct);
                // Match the index expression and remain compatible with databases awaiting that index migration.
                var ids = db.Database.SqlQuery<Guid>($"""
                    SELECT Id AS Value FROM dbo.YarnItems
                    WHERE TRANSLATE(REPLACE(LOWER(Code), N'‌', N''), N'يىك۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩', N'ییک01234567890123456789') = {normalized}
                    """);
                var variants = active.Where(item => ids.Contains(item.Id));
                var candidates = literal is null ? variants.Take(2) : literal.Take(2).Concat(variants.Where(_ => !literal.Any()).Take(2));
                return await candidates.ToListAsync(ct);
            }
            finally { await db.Database.CloseConnectionAsync(); }
        });

    private IQueryable<Item> YarnVariants(bool activeOnly) =>
        from yarn in YarnItems(activeOnly)
        join option in db.Set<YarnColor>().AsNoTracking() on yarn.Id equals option.YarnId into colors
        from color in colors.DefaultIfEmpty()
        select new Item { Id = yarn.Id, Code = yarn.Code, Name = yarn.Name, ColorId = color == null ? null : color.Id, ColorCode = color == null ? null : color.Value };

    [HttpGet("yarnVariants"), RequirePermission("yarns.view")]
    public Task<object> SearchYarnVariants(string? q, int page = 1, Guid? yarnId = null, CancellationToken ct = default) =>
        Search(yarnId is null ? YarnVariants(activeOnly: true) : YarnVariants(activeOnly: true).Where(item => item.Id == yarnId && item.ColorId != null),
            q, "code,name,color", page, ct, variants: true);

    [HttpGet("yarnVariants/{id:guid}/colors"), RequirePermission("yarns.view")]
    public async Task<object> SearchYarnColors(Guid id, string? q, int page = 1, CancellationToken ct = default)
    {
        const int pageSize = 40;
        page = Math.Clamp(page, 1, 100000);
        var term = ProductGroupsController.NormalizeName(q ?? "");
        var colors = from color in db.Set<YarnColor>().AsNoTracking()
                     where color.YarnId == id
                     join yarn in db.YarnItems.AsNoTracking().Where(yarn => yarn.IsActive) on color.YarnId equals yarn.Id
                     select color;
        if (term.Length > 0) colors = colors.Where(color => color.NormalizedValue.Contains(term));
        var total = await colors.CountAsync(ct);
        var items = await colors.OrderBy(color => color.NormalizedValue).ThenBy(color => color.Id)
            .Skip((page - 1) * pageSize).Take(pageSize)
            .Select(color => new Item { Id = color.YarnId, ColorId = color.Id, ColorCode = color.Value })
            .ToListAsync(ct);
        return new { items, total, page, pageSize };
    }

    [HttpGet("yarnVariants/{id:guid}"), RequirePermission("yarns.view")]
    public async Task<IActionResult> YarnVariant(Guid id, string? color, CancellationToken ct = default)
    {
        var item = color is null
            ? await YarnItems(activeOnly: false).SingleOrDefaultAsync(x => x.Id == id, ct)
            : await YarnVariants(activeOnly: false).FirstOrDefaultAsync(x => x.Id == id && x.ColorCode == color, ct);
        return item is null ? NotFound() : Ok(item);
    }

    [HttpGet("yarnVariants/{id:guid}/by-color"), RequirePermission("yarns.view")]
    public async Task<IActionResult> YarnVariantByColor(Guid id, string color, CancellationToken ct)
    {
        var key = ProductGroupsController.NormalizeName(color);
        if (key.Length is 0 or > 120) return NotFound();
        // This is the same normalized key used by the unique (YarnId, NormalizedValue) index.
        var item = await (from option in db.Set<YarnColor>().AsNoTracking()
                          where option.YarnId == id && option.NormalizedValue == key
                          join yarn in YarnItems(activeOnly: true) on option.YarnId equals yarn.Id
                          select new Item { Id = yarn.Id, Code = yarn.Code, Name = yarn.Name,
                              ColorId = option.Id, ColorCode = option.Value }).FirstOrDefaultAsync(ct);
        return item is null ? NotFound() : Ok(item);
    }

    private static async Task<object> Search(IQueryable<Item> query, string? text, string? fields, int page, CancellationToken ct, bool variants = false)
    {
        var columns = (fields ?? "code,name").Split(',', StringSplitOptions.RemoveEmptyEntries).ToHashSet(StringComparer.Ordinal);
        if (!columns.Overlaps(["code", "name"])) columns.UnionWith(["code", "name"]);
        var code = columns.Contains("code"); var name = columns.Contains("name");
        var normalized = (text ?? "").Normalize(System.Text.NormalizationForm.FormKC).Replace('ي', 'ی').Replace('ى', 'ی').Replace('ك', 'ک').Replace("\u200c", "").ToLowerInvariant();
        for (var i = 0; i < 10; i++) normalized = normalized.Replace((char)('۰' + i), (char)('0' + i)).Replace((char)('٠' + i), (char)('0' + i));
        foreach (var term in normalized.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries).Take(12))
        {
            // Keep normalization inside SQL, so only a bounded page crosses the network.
            const string from = "يىك۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", to = "ییک01234567890123456789";
            query = variants ? query.Where(x =>
                AppDbContext.TranslateLookupCharacters(x.Code.ToLower().Replace("\u200c", ""), from, to).Contains(term) ||
                AppDbContext.TranslateLookupCharacters(x.Name.ToLower().Replace("\u200c", ""), from, to).Contains(term) ||
                x.ColorCode != null && AppDbContext.TranslateLookupCharacters(x.ColorCode.ToLower().Replace("\u200c", ""), from, to).Contains(term)) : query.Where(x =>
                code && AppDbContext.TranslateLookupCharacters(x.Code.ToLower().Replace("\u200c", ""), from, to).Contains(term) ||
                name && AppDbContext.TranslateLookupCharacters(x.Name.ToLower().Replace("\u200c", ""), from, to).Contains(term));
        }
        page = Math.Clamp(page, 1, 100000);
        var total = await query.CountAsync(ct);
        var ordered = query.OrderBy(x => x.Code).ThenBy(x => x.Id);
        if (variants) ordered = ordered.ThenBy(x => x.ColorCode).ThenBy(x => x.ColorId);
        var items = await ordered.Skip((page - 1) * 40).Take(40).ToListAsync(ct);
        return new { items, total, page, pageSize = 40 };
    }
}
