using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

public sealed record YarnDefinitionRow {
    public Guid Id {get;init;}
    public Guid YarnId {get;init;}
    public DateTime LastChangedAtUtc {get;init;}
    public byte[] RowVersion {get;init;}=[];
    public Guid? ColorId {get;init;}
    public string Code {get;init;}="";
    public string ComprehensiveName {get;init;}="";
    public string Color {get;init;}="";
    public string Material {get;init;}="";
    public string Luster {get;init;}="";
    public decimal? CountValue {get;init;}
    public string CountType {get;init;}="";
    public string Status {get;init;}="";
    public string YarnGroup {get;init;}="";
    public decimal? FilamentNumber {get;init;}
    public string ContinuityType {get;init;}="";
}
public sealed partial class YarnsController
{
    private sealed record RecentKey(Guid YarnId,Guid Id);
    private async Task<ActionResult<ServerGridPage<YarnDefinitionRow>>> ReadRecentPage(
        IQueryable<YarnDefinitionRow> source,WarehouseGridRequest input,CancellationToken ct)
    {
        var take=input.Page*input.PageSize;
        var skip=take-input.PageSize;
        // Limit narrow keys in each branch before retrieving the wide display rows.
        var keys=await db.Database.SqlQuery<RecentKey>($"""
            SELECT ranked.YarnId,ranked.Id FROM (
              SELECT * FROM (SELECT TOP({take}) y.Id YarnId,y.Id,COALESCE(y.UpdatedAtUtc,y.CreatedAtUtc) Changed
                FROM dbo.YarnItems y WHERE NOT EXISTS (SELECT 1 FROM dbo.YarnColors c WHERE c.YarnId=y.Id)
                ORDER BY COALESCE(y.UpdatedAtUtc,y.CreatedAtUtc) DESC,y.Id) plain
              UNION ALL
              SELECT * FROM (SELECT TOP({take}) c.YarnId,c.Id,COALESCE(y.UpdatedAtUtc,y.CreatedAtUtc) Changed
                FROM dbo.YarnColors c JOIN dbo.YarnItems y ON y.Id=c.YarnId
                ORDER BY COALESCE(y.UpdatedAtUtc,y.CreatedAtUtc) DESC,c.Id) colored
            ) ranked ORDER BY Changed DESC,Id OFFSET {skip} ROWS FETCH NEXT {input.PageSize} ROWS ONLY
            """).ToListAsync(ct);
        var ids=keys.Select(x=>x.YarnId).Distinct().ToArray();
        var keysForColors=keys.Select(x=>x.Id).ToArray();
        var rows=await source.Where(row=>ids.Contains(row.YarnId) &&
            (row.ColorId==null || keysForColors.Contains(row.Id))).ToListAsync(ct);
        var indexed=rows.ToDictionary(x=>(x.YarnId,x.Id));
        var total=await db.Database.SqlQuery<int>($"""
            SELECT (SELECT COUNT(*) FROM dbo.YarnItems) + (SELECT COUNT(*)-COUNT(DISTINCT YarnId) FROM dbo.YarnColors) AS Value
            """).SingleAsync(ct);
        return new ServerGridPage<YarnDefinitionRow>(keys.Where(k=>indexed.ContainsKey((k.YarnId,k.Id)))
            .Select(k=>indexed[(k.YarnId,k.Id)]).ToList(),total,input.Page,input.PageSize);
    }

    // One real row per persisted color; legacy masters without colors remain visible.
    [HttpPost("definition-grid"),RequirePermission("yarns.view")]
    public Task<ActionResult<ServerGridPage<YarnDefinitionRow>>> DefinitionGrid(WarehouseGridRequest input,CancellationToken ct) {
        var query=from y in db.YarnItems.AsNoTracking()
            join color in db.Set<YarnColor>() on y.Id equals color.YarnId into colors
            from c in colors.DefaultIfEmpty()
            join grp in db.ProductGroups on y.ProductGroupId equals (Guid?)grp.Id into groups
            from g in groups.DefaultIfEmpty()
            select new YarnDefinitionRow{Id=c==null?y.Id:c.Id,YarnId=y.Id,LastChangedAtUtc=y.UpdatedAtUtc??y.CreatedAtUtc,RowVersion=y.RowVersion,ColorId=c==null?null:c.Id,
                Code=y.Code,ComprehensiveName=y.ComprehensiveName,Color=c==null?"":c.Value,
                Material=y.Material??"",Luster=y.Luster??"",CountValue=y.CountValue,
                CountType=y.CountType??"",Status=y.IsActive?"فعال":"غیرفعال",YarnGroup=g==null?"":g.Name,
                FilamentNumber=y.FilamentNumber,ContinuityType=y.ContinuityType??""};
        string[] columns=["Code","ComprehensiveName","Color","Material","Luster","CountValue","CountType","Status","YarnGroup","FilamentNumber","ContinuityType"];
        var sources=new Dictionary<string,string>{["code"]="Code",["comprehensiveName"]="ComprehensiveName",["material"]="Material",["luster"]="Luster",["countValue"]="CountValue",["countType"]="CountType",["isActive"]="Status",["yarnGroup"]="YarnGroup",["filamentNumber"]="FilamentNumber",["continuityType"]="ContinuityType",["field.74b142df-2a91-4036-afa8-8a52a8a6e4f4"]="Color"};
        var aliases=ApprovedDefinition.RootElement.GetProperty("schema").GetProperty("tables")[0].GetProperty("columns").EnumerateArray().ToDictionary(c=>c.GetProperty("id").GetString()!,c=>sources.GetValueOrDefault(c.GetProperty("sourceFieldIds")[0].GetString()!)??"ComprehensiveName");
        string Resolve(string id)=>aliases.GetValueOrDefault(id)??id;
        var request=input with {Filters=input.Filters?.ToDictionary(k=>Resolve(k.Key),v=>v.Value),Sort=input.Sort?.Select(s=>s with {Id=Resolve(s.Id)}).ToList(),OptionsColumn=input.OptionsColumn is null?null:Resolve(input.OptionsColumn)};
        if (db.Database.IsSqlServer() && input.Page is >=1 and <=10 && input.PageSize is >=1 and <=200 &&
            string.IsNullOrWhiteSpace(input.Search) && !input.ReverseSearch && input.OptionsColumn is null &&
            !(input.Sort?.Any()??false) && !(input.Filters?.Any()??false))
            return ReadRecentPage(query,input,ct);
        return ServerReportQuery.Run(query,request,ct,columns,nameof(YarnDefinitionRow.LastChangedAtUtc));
    }
}
