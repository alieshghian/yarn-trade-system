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
public sealed class SystemLookupsController(AppDbContext db) : ControllerBase
{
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

    [HttpGet("brands"), RequirePermission("brands.view")]
    public Task<object> Brands(string? q, string? fields, int page = 1, CancellationToken ct = default, Guid? ownerPersonId = null) =>
        Search(db.Brands.AsNoTracking().Where(x => ownerPersonId == null || !db.PersonBrands.Any(link => link.BrandId == x.Id && link.PersonId != ownerPersonId))
            .Select(x => new Item { Id = x.Id, Code = x.BrandCode, Name = x.BrandName }), q, fields, page, ct);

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
    private IQueryable<Item> WarehouseItems()=>db.Warehouses.AsNoTracking().Where(x=>x.IsActive).Select(x=>new Item{Id=x.Id,Code=x.Code,Name=x.NameFa});
    [HttpGet("warehouses"),RequirePermission("warehouses.view")]
    public Task<object> Warehouses(string? q,string? fields,int page=1,CancellationToken ct=default)=>Search(WarehouseItems(),q,fields,page,ct);
    [HttpGet("warehouses/{id:guid}"),RequirePermission("warehouses.view")]
    public async Task<IActionResult> Warehouse(Guid id,CancellationToken ct=default)=>await WarehouseItems().SingleOrDefaultAsync(x=>x.Id==id,ct) is {} item?Ok(item):NotFound();

    private IQueryable<Item> YarnItems(bool activeOnly) => db.YarnItems.AsNoTracking()
        .Where(x => !activeOnly || x.IsActive)
        .Select(x => new Item { Id = x.Id, Code = x.Code, Name = x.ComprehensiveName == "" ? x.NameFa : x.ComprehensiveName });

    [HttpGet("yarns"), RequirePermission("yarns.view")]
    public Task<object> Yarns(string? q, string? fields, int page = 1, CancellationToken ct = default) =>
        Search(YarnItems(activeOnly: true), q, fields, page, ct);

    [HttpGet("yarns/{id:guid}"), RequirePermission("yarns.view")]
    public async Task<IActionResult> Yarn(Guid id, CancellationToken ct = default) =>
        await YarnItems(activeOnly: false).SingleOrDefaultAsync(x => x.Id == id, ct) is { } item ? Ok(item) : NotFound();

    [HttpGet("yarns/by-code"), RequirePermission("yarns.view")]
    public async Task<IActionResult> YarnByCode(string code, CancellationToken ct)
    {
        var term = code.Trim();
        if (term.Length is 0 or > 120) return NotFound();
        var active = YarnItems(activeOnly: true);
        var matches = await active.Where(item => item.Code == term).Take(2).ToListAsync(ct);
        if (matches.Count == 0)
        {
            var normalized = NormalizeLookupCode(term);
            matches = await active.Where(item =>
                AppDbContext.TranslateLookupCharacters(item.Code.ToLower().Replace("\u200c", ""), LookupSourceCharacters, LookupTargetCharacters) == normalized)
                .Take(2).ToListAsync(ct);
        }
        return matches.Count == 1 ? Ok(matches[0]) : NotFound();
    }

    private IQueryable<Item> YarnVariants(bool activeOnly) =>
        from yarn in YarnItems(activeOnly)
        join option in db.Set<YarnColor>().AsNoTracking() on yarn.Id equals option.YarnId into colors
        from color in colors.DefaultIfEmpty()
        select new Item { Id = yarn.Id, Code = yarn.Code, Name = yarn.Name, ColorId = color == null ? null : color.Id, ColorCode = color == null ? null : color.Value };

    [HttpGet("yarnVariants"), RequirePermission("yarns.view")]
    public Task<object> SearchYarnVariants(string? q, int page = 1, Guid? yarnId = null, CancellationToken ct = default) =>
        Search(yarnId is null ? YarnVariants(activeOnly: true) : YarnVariants(activeOnly: true).Where(item => item.Id == yarnId && item.ColorId != null),
            q, "code,name,color", page, ct, variants: true);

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
