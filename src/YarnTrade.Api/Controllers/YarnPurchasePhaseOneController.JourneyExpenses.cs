using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

public sealed partial class YarnPurchasePhaseOneController
{
    public sealed record ExpenseInput(Guid Id, DateOnly Date, string Category, decimal Amount, string Currency,
        string? Notes, Dictionary<Guid,decimal>? Manual);
    public sealed class ShareCargo
    {
        public Guid Id { get; set; }
        public string Supplier { get; set; } = "";
        public string Description { get; set; } = "";
        public string PurchaseKind { get; set; } = "";
        public Guid? ContractId { get; set; }
        public decimal NetKg { get; set; }
        public decimal Cbm { get; set; }
    }

    private IQueryable<ShareCargo> ExpenseCargo(Guid containerId) => db.Database.SqlQuery<ShareCargo>($"""
        SELECT l.Id,p.DisplayName Supplier,l.Description,l.PurchaseKind,l.ContractVersionId ContractId,l.NetKg,l.Cbm
        FROM dbo.YarnLoadingContributions l JOIN dbo.Persons p ON p.Id=l.SupplierId WHERE l.ContainerId={containerId}
        UNION ALL
        SELECT a.Id,p.DisplayName Supplier,i.OriginalDescription Description,
            CASE WHEN f.BusinessContractVersionId IS NULL THEN 'UNKNOWN' ELSE 'PARTNERSHIP' END PurchaseKind,
            f.BusinessContractVersionId ContractId,a.NetWeightKg NetKg,a.CommercialCbm Cbm
        FROM dbo.YarnPurchaseCargoAllocations a JOIN dbo.PurchaseInvoiceItems i ON i.Id=a.PurchaseInvoiceItemId
        JOIN dbo.PurchaseInvoices f ON f.Id=i.PurchaseInvoiceId JOIN dbo.Persons p ON p.Id=f.SupplierId
        WHERE a.ShipmentContainerId={containerId} AND a.Status='Allocated'
        AND NOT EXISTS(SELECT 1 FROM dbo.YarnLoadingContributions l WHERE l.Id=a.Id)
        AND NOT EXISTS(SELECT 1 FROM dbo.YarnPurchasePackingDetails detail WHERE detail.AllocationId=a.Id)
        """);

    public sealed record ExpenseRow(Guid Id, DateOnly ExpenseDate, string Category, decimal Amount, string Currency, string? Notes, bool Manual, string SharesJson);

    [HttpPost("journeys/{id:guid}/expenses/query"),RequirePermission("commerce.view"),RequirePermission("purchases.view")]
    public async Task<IActionResult> ExpenseReport(Guid id,WarehouseGridRequest query,CancellationToken ct)
    {
        if(!Enabled || !runtime.Restored)return NotFound();
        var source=db.Database.SqlQuery<ExpenseRow>($"""
            SELECT Id,ExpenseDate,Category,Amount,Currency,Notes,Manual,SharesJson FROM dbo.YarnClearanceExpenses WHERE ContainerId={id}
            """);
        var result=await ServerReportQuery.Run(source,query,ct,["ExpenseDate","Category","Amount","Currency","Notes"],defaultSortColumn:"ExpenseDate");
        return result.Result??Ok(result.Value);
    }

    [HttpGet("journeys/{id:guid}/expenses"), RequirePermission("commerce.view"), RequirePermission("purchases.view")]
    public async Task<IActionResult> JourneyExpenses(Guid id, CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        if (!await Journeys().AnyAsync(x=>x.Id==id && x.ArrivedOn!=null,ct)) return NotFound();
        return Ok(new {cargo=await ExpenseCargo(id).OrderBy(x=>x.Id).ToListAsync(ct)});
    }

    [HttpPost("journeys/{id:guid}/expenses"), RequirePermission("commerce.edit"), RequirePermission("purchases.edit")]
    public async Task<IActionResult> AddJourneyExpense(Guid id, ExpenseInput input, CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        if (input.Id==Guid.Empty || !ValidJourneyDate(input.Date) || string.IsNullOrWhiteSpace(input.Category) || input.Category.Length>120 ||
            input.Notes?.Length>1000 || input.Currency is not ("IRR" or "USD" or "CNY") || input.Amount<=0 || !FitsPrecision(input.Amount)
            || decimal.Round(input.Amount,2)!=input.Amount) return BadRequest(new {error="مبلغ، تاریخ، ارز یا عنوان هزینه معتبر نیست."});
        return await InTransaction(async () =>
        {
            if(await LockContainer(id,ct)==null)return NotFound();
            var row=await Journeys().SingleOrDefaultAsync(x=>x.Id==id,ct);
            if(row?.ArrivedOn==null || input.Date<row.ArrivedOn)return Conflict(new {error="تاریخ هزینه پیش از اعلام ورود است."});
            if(await db.Database.SqlQuery<Guid>($"SELECT Id AS Value FROM dbo.YarnClearanceExpenses WHERE Id={input.Id}").AnyAsync(ct))
                return Conflict(new {error="این پرداخت قبلاً ثبت شده است."});
            var cargo=await ExpenseCargo(id).OrderBy(x=>x.Id).ToListAsync(ct);
            if(cargo.Count==0)return Conflict();
            var byWeight=cargo.All(c=>c.PurchaseKind=="PARTNERSHIP") && cargo.Select(c=>c.ContractId).Distinct().Count()==1;
            var basis=cargo.Select(c=>byWeight?c.NetKg:c.Cbm).ToArray();
            var total=basis.Sum();
            if(input.Manual==null && basis.Any(v=>v<=0))return BadRequest(new {error="مبنای سهم ناقص است؛ سهم واقعی را دستی تعیین کنید."});
            if(input.Manual is {} manual && (manual.Count!=cargo.Count || cargo.Any(c=>!manual.ContainsKey(c.Id))
                || manual.Values.Any(v=>v<0 || decimal.Round(v,2)!=v || v>input.Amount) || manual.Values.Sum()!=input.Amount))
                return BadRequest(new {error="جمع سهم‌های دستی باید دقیقاً با مبلغ هزینه برابر باشد."});
            decimal cumulative=0,previousAmount=0;
            var shares=cargo.Select((c,i)=>{
                cumulative+=basis[i];
                var through=input.Manual==null?decimal.Round(input.Amount*(cumulative/total),2,MidpointRounding.AwayFromZero):0;
                var amount=input.Manual==null?through-previousAmount:input.Manual[c.Id];
                previousAmount=through;
                return new {c.Id,c.Supplier,c.Description,c.PurchaseKind,c.ContractId,c.NetKg,c.Cbm,amount,perNetKg=amount/c.NetKg};
            }).ToArray();
            var json=JsonSerializer.Serialize(shares,new JsonSerializerOptions(JsonSerializerDefaults.Web));
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT dbo.YarnClearanceExpenses (Id,ContainerId,ExpenseDate,Category,Amount,Currency,Notes,Manual,SharesJson)
                VALUES ({input.Id},{id},{input.Date},{input.Category.Trim()},{Money("amount",input.Amount)},{input.Currency},{input.Notes},{input.Manual!=null},{json})
                """,ct);
            return Ok(new {input.Id,shares});
        },ct);
    }
}
