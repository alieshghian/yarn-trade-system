using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

public sealed partial class YarnPurchasePhaseOneController
{
    public sealed record DomesticReceiptChange(Guid Id,string Reason,DomesticReceiptInput? Replacement);
    public sealed record DomesticObservation(Guid Id,Guid WaybillLineId,string Kind,decimal NetKg,decimal GrossKg,int Packages,string Reason);
    private sealed record ReceiptHistoryRow(Guid Id,DateOnly Date,Guid WaybillId,DateTime RecordedAtUtc,
        Guid? ChangeId,Guid? ReplacementId,string? Reason,decimal NetKg,decimal ShortKg,Guid RecordedBy);
    private sealed record ObservationRow(Guid Id,Guid WaybillLineId,string Kind,decimal NetKg,decimal GrossKg,int Packages,
        string Reason,DateTime RecordedAtUtc,string Product,Guid RecordedBy);

    [HttpGet("domestic-waybills/{waybillId:guid}/receipts"),RequirePermission("inventory.view")]
    public async Task<IActionResult> DomesticReceiptHistory(Guid waybillId,CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        var rows = await db.Database.SqlQuery<ReceiptHistoryRow>($"""
            SELECT r.Id,r.ReceivedOn Date,r.WaybillId,r.RecordedAtUtc,r.RecordedBy,c.Id ChangeId,c.ReplacementId,c.Reason,
                COALESCE(SUM(l.NetKg),0) NetKg,COALESCE(SUM(l.ShortNetKg),0) ShortKg
            FROM dbo.YarnDomesticReceipts r JOIN dbo.YarnDomesticReceiptLines l ON l.ReceiptId=r.Id
            LEFT JOIN dbo.YarnDomesticReceiptChanges c ON c.ReceiptId=r.Id
            WHERE r.WaybillId={waybillId}
            GROUP BY r.Id,r.ReceivedOn,r.WaybillId,r.RecordedAtUtc,r.RecordedBy,c.Id,c.ReplacementId,c.Reason
            """).OrderByDescending(x=>x.RecordedAtUtc).ThenBy(x=>x.Id).ToListAsync(ct);
        return Ok(rows);
    }

    [HttpGet("domestic-receipts/{receiptId:guid}/lines"),RequirePermission("inventory.view")]
    public async Task<IActionResult> DomesticRecordedReceipt(Guid receiptId,CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        var rows=await db.Database.SqlQuery<DomesticReceiptCargo>($"""
            SELECT WaybillLineId,NetKg,GrossKg,Packages,ShortNetKg,ShortGrossKg,ShortPackages,Reason
            FROM dbo.YarnDomesticReceiptLines WHERE ReceiptId={receiptId}
            """).OrderBy(x=>x.WaybillLineId).ToListAsync(ct);
        return Ok(rows);
    }

    private sealed record ReceiptChangeSource(Guid WaybillId,Guid ContainerId,DateOnly ReceivedOn);

    [HttpPost("domestic-receipts/{receiptId:guid}/change"),RequirePermission("inventory.edit")]
    public async Task<IActionResult> ChangeDomesticReceipt(Guid receiptId,DomesticReceiptChange input,CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        if (ActorId is not Guid actor) return Unauthorized();
        var reason=input.Reason?.Trim();
        var replacement=input.Replacement;
        if (input.Id==Guid.Empty || string.IsNullOrEmpty(reason) || reason.Length>500 ||
            replacement is not null && (replacement.Id==Guid.Empty || replacement.Id==receiptId)) return BadRequest();
        var hash=DomesticRequestHash(new{receiptId,reason,replacement});
        return await InTransaction(async ()=>{
            var source=await db.Database.SqlQuery<ReceiptChangeSource>($"""
                SELECT w.Id WaybillId,w.ContainerId,r.ReceivedOn
                FROM dbo.YarnDomesticReceipts r JOIN dbo.YarnDomesticWaybills w ON w.Id=r.WaybillId
                WHERE r.Id={receiptId}
                """).SingleOrDefaultAsync(ct);
            if(source is null || await LockContainer(source.ContainerId,ct) is null) return NotFound();
            var replay=await db.Database.SqlQuery<string>($"""
                SELECT RequestHash AS Value FROM dbo.YarnDomesticReceiptChanges WHERE Id={input.Id}
                """).SingleOrDefaultAsync(ct);
            if(replay is not null) return DomesticReplay(replay,hash,input.Id);
            if(await db.Database.SqlQuery<int>($"""
                SELECT 1 AS Value FROM dbo.YarnDomesticReceiptChanges WHERE ReceiptId={receiptId}
                """).AnyAsync(ct)) return Conflict(new{error="این رسید قبلاً اصلاح یا برگشت شده است."});
            if(replacement is not null && (replacement.Date<source.ReceivedOn ||
                await db.Database.SqlQuery<int>($"SELECT 1 AS Value FROM dbo.YarnDomesticReceipts WHERE Id={replacement.Id}").AnyAsync(ct)))
                return Conflict(new{error="تاریخ رسید اصلاحی یا شناسهٔ سند جایگزین معتبر نیست."});
            var now=DateTime.UtcNow;
            if(await posting.ReverseDomesticStockAsync(receiptId,reason,now,ct) is { } failure)
                return Conflict(new{code=failure,error="این رسید به گردش موجودی، سفارش تکمیل‌شده یا سابقه‌ای وابسته است که نیاز به بررسی دارد."});
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT dbo.YarnDomesticReceiptChanges(Id,ReceiptId,RequestHash,Reason,RecordedBy,RecordedAtUtc)
                VALUES ({input.Id},{receiptId},{hash},{reason},{actor},{now})
                """,ct);
            if(replacement is not null)
            {
                var result=await SaveDomesticReceipt(source.WaybillId,replacement,ct);
                if(result is not OkObjectResult) return result;
                await db.Database.ExecuteSqlInterpolatedAsync($"""
                    UPDATE dbo.YarnDomesticReceiptChanges SET ReplacementId={replacement.Id} WHERE Id={input.Id}
                    """,ct);
            }
            db.AuditLogs.Add(new AuditLog{UserId=actor,Action=replacement is null?"Reverse":"Correct",
                EntityName="YarnDomesticReceipt",EntityId=receiptId.ToString(),
                PreviousValueJson=JsonSerializer.Serialize(new{receiptId,source.ReceivedOn}),
                NewValueJson=JsonSerializer.Serialize(new{operationId=input.Id,reason,replacementId=replacement?.Id})});
            await db.SaveChangesAsync(ct);
            return Ok(new{input.Id});
        },ct);
    }

    [HttpGet("domestic-waybills/{waybillId:guid}/observations"),RequirePermission("inventory.view")]
    public async Task<IActionResult> DomesticObservations(Guid waybillId,CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        return Ok(await db.Database.SqlQuery<ObservationRow>($"""
            SELECT n.Id,n.WaybillLineId,n.Kind,n.NetKg,n.GrossKg,n.Packages,n.Reason,n.RecordedAtUtc,n.RecordedBy,i.OriginalDescription Product
            FROM dbo.YarnDomesticReceiptObservations n JOIN dbo.YarnDomesticWaybillLines l ON l.Id=n.WaybillLineId
            JOIN dbo.YarnPurchaseCargoAllocations a ON a.Id=l.AllocationId JOIN dbo.PurchaseInvoiceItems i ON i.Id=a.PurchaseInvoiceItemId
            WHERE l.WaybillId={waybillId}
            """).OrderByDescending(x=>x.RecordedAtUtc).ThenBy(x=>x.Id).ToListAsync(ct));
    }

    [HttpPost("domestic-waybills/{waybillId:guid}/observations"),RequirePermission("inventory.edit")]
    public async Task<IActionResult> RecordDomesticObservation(Guid waybillId,DomesticObservation input,CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        if (ActorId is not Guid actor) return Unauthorized();
        var reason=input.Reason?.Trim();
        if(input.Id==Guid.Empty || input.Kind is not ("Surplus" or "Damage") || string.IsNullOrEmpty(reason) ||
            reason.Length>500 || !ValidDomesticQuantity(input.NetKg,input.GrossKg,input.Packages) ||
            input.GrossKg==0 && input.Packages==0) return BadRequest();
        return await InTransaction(async ()=>{
            var line=input.WaybillLineId;
            var container=await db.Database.SqlQuery<Guid?>($"""
                SELECT w.ContainerId AS Value FROM dbo.YarnDomesticWaybills w JOIN dbo.YarnDomesticWaybillLines l ON l.WaybillId=w.Id
                WHERE w.Id={waybillId} AND l.Id={line}
                """).SingleOrDefaultAsync(ct);
            if(container is null || await LockContainer(container.Value,ct) is null) return NotFound();
            if(await db.Database.SqlQuery<int>($"SELECT 1 AS Value FROM dbo.YarnDomesticReceiptObservations WHERE Id={input.Id}").AnyAsync(ct))
                return await db.Database.SqlQuery<int>($"""
                    SELECT 1 AS Value FROM dbo.YarnDomesticReceiptObservations WHERE Id={input.Id} AND WaybillLineId={line} AND Kind={input.Kind}
                        AND NetKg={input.NetKg} AND GrossKg={input.GrossKg} AND Packages={input.Packages} AND Reason={reason}
                    """).AnyAsync(ct) ? Ok(new{input.Id}) : Conflict();
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT dbo.YarnDomesticReceiptObservations(Id,WaybillLineId,Kind,NetKg,GrossKg,Packages,Reason,RecordedBy)
                VALUES ({input.Id},{line},{input.Kind},{input.NetKg},{input.GrossKg},{input.Packages},{reason},{actor})
                """,ct);
            return Ok(new{input.Id});
        },ct);
    }
}
