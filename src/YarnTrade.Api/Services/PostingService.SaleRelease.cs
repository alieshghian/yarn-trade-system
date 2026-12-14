using System.Security.Claims;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;

namespace YarnTrade.Api.Services;

public sealed partial class PostingService
{
    public async Task<SalePostingResult> CancelDispatchSale(Guid saleId, byte[] version, Guid actor, bool supervisor, CancellationToken ct)
    {
        return await db.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            db.ChangeTracker.Clear();
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var linked = await db.Database.SqlQuery<bool>($"""
                SELECT CAST(CASE WHEN EXISTS (
                    SELECT 1 FROM dbo.DispatchSales s JOIN dbo.DispatchOrders o ON s.OrderId=o.Id
                    WHERE s.SaleId={saleId} AND ({supervisor}=1 OR o.CreatedBy={actor})
                ) THEN 1 ELSE 0 END AS bit) AS Value
                """).SingleAsync(ct);
            if (!linked) throw new SalePostingRejectedException(404, new { error = "فروش مرتبط با حواله پیدا نشد." });
            var sale = await db.Sales.Include(row => row.Items).SingleAsync(row => row.Id == saleId, ct);
            await RequireSaleScope(sale, requestContext?.HttpContext?.User ?? new ClaimsPrincipal(), ct);
            if (!sale.RowVersion.SequenceEqual(version)) throw new DbUpdateConcurrencyException();
            var release = await db.SaleWarehouseReleases.SingleAsync(row => row.SaleId == saleId, ct);
            if (sale.Status != DocumentStatus.Draft || release.Stage is not ("Approved" or "Issued"))
                throw new SalePostingRejectedException(409, new { error = "مرحلهٔ فعلی برای ابطال پیش‌نویس معتبر نیست." });
            AggregateConcurrency.Expect(db, sale, version);
            if (release.Stage == "Issued")
            {
                await ReverseSaleCoreAsync(sale, ct, issuedDraft: true);
            }
            else
            {
                var changed = await db.Database.ExecuteSqlInterpolatedAsync($"""
                    UPDATE o SET Stage=N'Cancelled'
                    FROM dbo.DispatchOrders o JOIN dbo.DispatchSales d ON d.OrderId=o.Id
                    WHERE d.SaleId={saleId} AND o.Stage=N'ReadyToIssue';
                    """, ct);
                if (changed != 1) throw MissingInventoryLineage();
                sale.Status = DocumentStatus.Reversed;
            }
            db.AuditLogs.Add(new AuditLog { Action = "CancelDispatchSale", EntityName = nameof(Sale),
                EntityId = sale.Id.ToString(), UserId = actor });
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
            return new SalePostingResult(saleId, sale.RowVersion);
        });
    }

    private async Task ValueReleasedInventory(Sale sale,decimal rate,CancellationToken ct)
    {
        var ids=sale.Items.Select(i=>i.Id).ToArray();
        var allocations=(await db.SaleCostAllocations.Where(a=>ids.Contains(a.SaleItemId)).OrderBy(a=>a.Id).ToListAsync(ct))
            .ToLookup(a=>a.SaleItemId);
        foreach(var item in sale.Items)
        {
            var parts=allocations[item.Id].ToArray();
            if(parts.Length==0 || parts.Sum(a=>a.Quantity)!=item.Quantity)
                throw new SalePostingRejectedException(409,new {error="مقادیر حواله با ردیف فروش تطابق ندارد."});
            item.ExchangeRateSnapshot=rate;
            item.CostIRR=decimal.Round(item.CostUSD*rate,2,MidpointRounding.AwayFromZero);
            decimal allocated=0;
            foreach(var part in parts)
            {
                part.ExchangeRateAtSale=rate;
                part.UnitTotalCostIRR=part.UnitTotalCostUSD*rate;
                part.TotalCostIRR=part==parts[^1]?item.CostIRR-allocated:decimal.Round(part.TotalCostUSD*rate,2,MidpointRounding.AwayFromZero);
                allocated+=part.TotalCostIRR;
            }
        }
    }

    public async Task<SalePostingResult> AdvanceRelease(Guid saleId,byte[] version,string action,DateOnly date,
        ClaimsPrincipal actor,bool priceConfirmed,CancellationToken ct)
    {
        var rights=await permissions.GetEffectiveAsync(actor,ct);
        if(!Guid.TryParse(actor.FindFirstValue(ClaimTypes.NameIdentifier),out var userId) ||
            !rights.Contains("inventory.edit") || action=="approve" && !actor.IsInRole("Manager") && !actor.IsInRole("Administrator") ||
            action=="issue-and-post" && (!rights.Contains("sales.post") || !priceConfirmed))
            throw new SalePostingRejectedException(403,new {error="مجوز یا تأیید لازم برای این عملیات وجود ندارد."});
        var next=action switch { "prepare"=>("Requested","Prepared"),"approve"=>("Prepared","Approved"),
            "issue" or "issue-and-post"=>("Approved","Issued"),_=>throw new ArgumentOutOfRangeException(nameof(action)) };
        return await db.Database.CreateExecutionStrategy().ExecuteAsync(async ()=>
        {
            db.ChangeTracker.Clear();
            await using var tx=await db.Database.BeginTransactionAsync(ct);
            var sale=await db.Sales.Include(x=>x.Items).Include(x=>x.PaymentSchedules).SingleAsync(x=>x.Id==saleId,ct);
            var currentRights = await RequireSaleScope(sale, actor, ct, "inventory.edit",
                alsoPost: action == "issue-and-post", approving: action == "approve") ?? rights;
            if(!sale.RowVersion.SequenceEqual(version))throw new DbUpdateConcurrencyException();
            var release=await db.SaleWarehouseReleases.SingleOrDefaultAsync(x=>x.SaleId==saleId,ct);
            if(sale.Status!=DocumentStatus.Draft || release?.Stage!=next.Item1)
                throw new SalePostingRejectedException(409,new {error="مرحلهٔ حواله تغییر کرده است. سند را بازخوانی کنید."});
            AggregateConcurrency.Expect(db,sale,version);
            release.Stage=next.Item2;
            if(action=="prepare")release.PreparedBy=userId;
            else if(action=="approve")release.ApprovedBy=userId;
            else
            {
                if(date==default || date>DateOnly.FromDateTime(DateTime.Today) || sale.Items.Count==0 || sale.Items.Any(i=>i.Quantity<=0))
                    throw new SalePostingRejectedException(400,new {error="تاریخ خروج و وزن خالص هر ردیف الزامی است."});
                var authority=await SalePostingAuthority.ResolveAsync(db,date,ct);
                await IssueSaleInventory(sale,authority.CostingMethod,authority.UsdRate,date,ct);
                if (sale.Items.Any(item => item.YarnColorId.HasValue))
                {
                    var changed = await db.Database.ExecuteSqlInterpolatedAsync($"""
                        UPDATE o SET Stage=N'Issued'
                        FROM dbo.DispatchOrders o JOIN dbo.DispatchSales d ON d.OrderId=o.Id
                        WHERE d.SaleId={saleId} AND o.Stage=N'ReadyToIssue' AND o.ReleaseDate<={date};
                        """, ct);
                    if (changed != 1) throw MissingInventoryLineage();
                }
                release.IssuedBy=userId;release.PhysicalDate=date;
            }
            db.AuditLogs.Add(new AuditLog {Action="WarehouseRelease."+action,EntityName=nameof(SaleWarehouseRelease),EntityId=sale.Id.ToString(),UserId=userId});
            await db.SaveChangesAsync(ct);
            if(action=="issue-and-post")
            {
                sale.SaleDate=date;
                await PostSaleCoreAsync(sale,userId,false,currentRights.Contains("sales.creditOverride"),ct);
            }
            await tx.CommitAsync(ct);
            return new SalePostingResult(saleId,sale.RowVersion);
        });
    }
}
