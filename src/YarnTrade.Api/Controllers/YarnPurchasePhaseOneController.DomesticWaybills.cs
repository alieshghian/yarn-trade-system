using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;
using YarnTrade.Api.Services;

namespace YarnTrade.Api.Controllers;

public sealed partial class YarnPurchasePhaseOneController
{
    public sealed record DomesticCargo(Guid AllocationId, decimal NetKg, decimal GrossKg, int Packages);
    public sealed record DomesticWaybillInput(Guid Id, Guid WarehouseId, string Number, DateOnly Date, DomesticCargo[] Lines);
    public sealed record DomesticReceiptInput(Guid Id, DateOnly Date, DomesticReceiptCargo[] Lines);
    public sealed record DomesticReceiptCargo(Guid WaybillLineId, decimal NetKg, decimal GrossKg, int Packages,
        decimal ShortNetKg, decimal ShortGrossKg, int ShortPackages, string? Reason);
    private sealed record DomesticWaybill(Guid Id, Guid ContainerId, Guid WarehouseId, string Number, DateOnly SentOn, string RequestHash);
    private sealed record DomesticBalance(Guid Id, string Product, decimal NetKg, decimal GrossKg, int Packages,
        decimal AccountedNetKg, decimal AccountedGrossKg, int AccountedPackages);

    [HttpPost("journeys/warehousing/query"), RequirePermission("inventory.view")]
    public Task<IActionResult> WarehousingJourneys(WarehouseGridRequest request,CancellationToken ct) =>
        JourneyReport("cleared",request,ct);

    [HttpGet("containers/{containerId:guid}/domestic-waybills"), RequirePermission("inventory.view")]
    public async Task<IActionResult> DomesticWaybills(Guid containerId, CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        var waybills = await db.Database.SqlQuery<DomesticWaybillRow>($"""
            SELECT w.Id,w.Number,w.SentOn,w.WarehouseId,warehouse.NameFa Warehouse,
                COALESCE(SUM(l.NetKg),0) SentKg,
                COALESCE(SUM(progress.ReceivedKg),0) ReceivedKg,COALESCE(SUM(progress.ShortKg),0) ShortKg,
                COALESCE(SUM(l.NetKg-COALESCE(progress.ReceivedKg,0)-COALESCE(progress.ShortKg,0)),0) RemainingKg
            FROM dbo.YarnDomesticWaybills w JOIN dbo.Warehouses warehouse ON warehouse.Id=w.WarehouseId
            LEFT JOIN dbo.YarnDomesticWaybillLines l ON l.WaybillId=w.Id
            OUTER APPLY (SELECT SUM(r.NetKg) ReceivedKg,SUM(r.ShortNetKg) ShortKg FROM dbo.YarnActiveDomesticReceiptLines r WHERE r.WaybillLineId=l.Id) progress
            WHERE w.ContainerId={containerId}
            GROUP BY w.Id,w.Number,w.SentOn,w.WarehouseId,warehouse.NameFa
            """).OrderBy(row => row.SentOn).ThenBy(row => row.Number).ToListAsync(ct);
        return Ok(waybills);
    }

    private sealed record DomesticWaybillRow(Guid Id,string Number,DateOnly SentOn,Guid WarehouseId,string Warehouse,
        decimal SentKg,decimal ReceivedKg,decimal ShortKg,decimal RemainingKg);

    [HttpGet("containers/{containerId:guid}/domestic-cargo"), RequirePermission("inventory.view")]
    public async Task<IActionResult> DomesticCargoAvailable(Guid containerId, CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        return Ok(await DomesticDispatchBalances(containerId).OrderBy(x => x.Product).ThenBy(x => x.Id).ToListAsync(ct));
    }

    private IQueryable<DomesticBalance> DomesticDispatchBalances(Guid containerId) => db.Database.SqlQuery<DomesticBalance>($"""
        SELECT a.Id,i.OriginalDescription Product,a.NetWeightKg NetKg,a.GrossWeightKg GrossKg,a.PackageCount Packages,
            COALESCE(u.NetKg,0) AccountedNetKg,COALESCE(u.GrossKg,0) AccountedGrossKg,COALESCE(u.Packages,0) AccountedPackages
        FROM dbo.YarnPurchaseCargoAllocations a JOIN dbo.PurchaseInvoiceItems i ON i.Id=a.PurchaseInvoiceItemId
        JOIN dbo.PurchaseInvoices p ON p.Id=i.PurchaseInvoiceId
        OUTER APPLY (SELECT SUM(d.NetKg) NetKg,SUM(d.GrossKg) GrossKg,SUM(d.Packages) Packages
            FROM dbo.YarnDomesticWaybillLines d WHERE d.AllocationId=a.Id) u
        WHERE a.ShipmentContainerId={containerId} AND a.Status='Allocated' AND p.Status<>{(int)DocumentStatus.Reversed}
        """);

    [HttpPost("containers/{containerId:guid}/domestic-waybills"), RequirePermission("commerce.sendToWarehouse")]
    public async Task<IActionResult> SaveDomesticWaybill(Guid containerId, DomesticWaybillInput input, CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        if (ActorId is not Guid actor) return Unauthorized();
        var number = Normalize(input.Number);
        if (input.Id == Guid.Empty || input.WarehouseId == Guid.Empty || number.Length is 0 or > 120 || !ValidJourneyDate(input.Date)
            || input.Lines is not { Length: > 0 and <= 1000 }
            || input.Lines.Any(row => row is null || row.AllocationId == Guid.Empty || row.NetKg <= 0 ||
                !ValidDomesticQuantity(row.NetKg,row.GrossKg,row.Packages))
            || input.Lines.Select(x => x.AllocationId).Distinct().Count() != input.Lines.Length) return BadRequest();
        var hash = DomesticRequestHash(new {containerId,input.WarehouseId,number,input.Date,Lines=input.Lines.OrderBy(x=>x.AllocationId)});
        return await InTransaction(async () =>
        {
            if (await LockContainer(containerId,ct) is null) return NotFound();
            var replay = await db.Database.SqlQuery<string>($"SELECT RequestHash AS Value FROM dbo.YarnDomesticWaybills WHERE Id={input.Id}")
                .SingleOrDefaultAsync(ct);
            if (replay is not null) return DomesticReplay(replay,hash,input.Id);
            var status = await Journeys().SingleOrDefaultAsync(x=>x.Id==containerId,ct);
            if (status?.ClearedOn == null || input.Date < status.ClearedOn)
                return Conflict(new {error="تاریخ بارنامهٔ داخلی باید پس از ترخیص باشد."});
            if (await db.Database.SqlQuery<int>($"SELECT 1 AS Value FROM dbo.YarnPurchaseContainerReceipts WHERE ContainerId={containerId}").AnyAsync(ct))
                return Conflict(new {error="برای این کانتینر قبلاً رسید کامل ثبت شده است."});
            if (!await db.Warehouses.AnyAsync(x=>x.Id==input.WarehouseId&&x.IsActive,ct)) return BadRequest();
            if (await db.Database.SqlQuery<int>($"""
                SELECT 1 AS Value FROM dbo.YarnDomesticWaybills WHERE ContainerId={containerId} AND Number={number}
                """).AnyAsync(ct)) return Conflict(new {error="این شمارهٔ بارنامه برای کانتینر ثبت شده است."});
            var balances = await DomesticDispatchBalances(containerId).ToDictionaryAsync(x=>x.Id,ct);
            if (input.Lines.Any(x => !balances.TryGetValue(x.AllocationId,out var balance) ||
                x.NetKg > balance.NetKg-balance.AccountedNetKg || x.GrossKg > balance.GrossKg-balance.AccountedGrossKg ||
                x.Packages > balance.Packages-balance.AccountedPackages))
                return Conflict(new {error="وزن یا تعداد بسته‌ها از ماندهٔ قابل ارسال بیشتر است."});
            var json = JsonSerializer.Serialize(input.Lines.Select(x=>new {Id=Guid.NewGuid(),x.AllocationId,x.NetKg,x.GrossKg,x.Packages}));
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT dbo.YarnDomesticWaybills(Id,ContainerId,WarehouseId,Number,SentOn,RecordedBy,RequestHash)
                VALUES ({input.Id},{containerId},{input.WarehouseId},{number},{input.Date},{actor},{hash});
                INSERT dbo.YarnDomesticWaybillLines(Id,WaybillId,AllocationId,NetKg,GrossKg,Packages)
                SELECT Id,{input.Id},AllocationId,NetKg,GrossKg,Packages FROM OPENJSON({json})
                WITH(Id uniqueidentifier,AllocationId uniqueidentifier,NetKg decimal(20,6),GrossKg decimal(20,6),Packages int);
                """,ct);
            await RecordDomesticAudit(actor,"RegisterDomesticWaybill",input.Id,ct);
            return Ok(new {input.Id});
        },ct);
    }

    [HttpGet("domestic-waybills/{waybillId:guid}/lines"), RequirePermission("inventory.view")]
    public async Task<IActionResult> DomesticReceiptLines(Guid waybillId, CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        return Ok(await DomesticReceiptBalances(waybillId).OrderBy(x=>x.Product).ThenBy(x=>x.Id).ToListAsync(ct));
    }

    private IQueryable<DomesticBalance> DomesticReceiptBalances(Guid waybillId) => db.Database.SqlQuery<DomesticBalance>($"""
        SELECT l.Id,i.OriginalDescription Product,l.NetKg,l.GrossKg,l.Packages,
            COALESCE(u.NetKg,0) AccountedNetKg,COALESCE(u.GrossKg,0) AccountedGrossKg,COALESCE(u.Packages,0) AccountedPackages
        FROM dbo.YarnDomesticWaybillLines l JOIN dbo.YarnPurchaseCargoAllocations a ON a.Id=l.AllocationId
        JOIN dbo.PurchaseInvoiceItems i ON i.Id=a.PurchaseInvoiceItemId
        OUTER APPLY (SELECT SUM(r.NetKg+r.ShortNetKg) NetKg,SUM(r.GrossKg+r.ShortGrossKg) GrossKg,SUM(r.Packages+r.ShortPackages) Packages
            FROM dbo.YarnActiveDomesticReceiptLines r WHERE r.WaybillLineId=l.Id) u
        WHERE l.WaybillId={waybillId}
        """);

    [HttpPost("domestic-waybills/{waybillId:guid}/receipts"), RequirePermission("inventory.edit")]
    public async Task<IActionResult> SaveDomesticReceipt(Guid waybillId, DomesticReceiptInput input, CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        if (ActorId is not Guid actor) return Unauthorized();
        if (input.Id == Guid.Empty || !ValidJourneyDate(input.Date) || input.Lines is not { Length: > 0 and <= 1000 } ||
            input.Lines.Any(row=>row is null || row.WaybillLineId==Guid.Empty || !ValidDomesticQuantity(row.NetKg,row.GrossKg,row.Packages)
                || !ValidDomesticQuantity(row.ShortNetKg,row.ShortGrossKg,row.ShortPackages) ||
                row.NetKg==0&&row.ShortNetKg==0&&row.Packages==0&&row.ShortPackages==0 ||
                row.Reason?.Length>500 ||
                (row.ShortNetKg>0||row.ShortGrossKg>0||row.ShortPackages>0)&&string.IsNullOrWhiteSpace(row.Reason)) ||
            input.Lines.Select(x=>x.WaybillLineId).Distinct().Count()!=input.Lines.Length) return BadRequest();
        var changes = input.Lines.Select(x=>x with { Reason=x.Reason?.Trim() }).OrderBy(x=>x.WaybillLineId).ToArray();
        var hash = DomesticRequestHash(new {waybillId,input.Date,Lines=changes});
        return await InTransaction(async () =>
        {
            var waybill = await db.Database.SqlQuery<DomesticWaybill>($"""
                SELECT Id,ContainerId,WarehouseId,Number,SentOn,RequestHash FROM dbo.YarnDomesticWaybills WHERE Id={waybillId}
                """).SingleOrDefaultAsync(ct);
            if (waybill is null || await LockContainer(waybill.ContainerId,ct) is null) return NotFound();
            var replay = await db.Database.SqlQuery<string>($"SELECT RequestHash AS Value FROM dbo.YarnDomesticReceipts WHERE Id={input.Id}")
                .SingleOrDefaultAsync(ct);
            if (replay is not null) return DomesticReplay(replay,hash,input.Id);
            if (input.Date < waybill.SentOn) return Conflict(new {error="تاریخ رسید از تاریخ ارسال داخلی قدیمی‌تر است."});
            if (!await db.Warehouses.AnyAsync(x=>x.Id==waybill.WarehouseId&&x.IsActive,ct)) return Conflict(new {code="WAREHOUSE_UNAVAILABLE"});
            var balances = await DomesticReceiptBalances(waybillId).ToDictionaryAsync(x=>x.Id,ct);
            if (changes.Any(x=>!balances.TryGetValue(x.WaybillLineId,out var balance) ||
                x.NetKg+x.ShortNetKg > balance.NetKg-balance.AccountedNetKg ||
                x.GrossKg+x.ShortGrossKg > balance.GrossKg-balance.AccountedGrossKg ||
                (long)x.Packages+x.ShortPackages > balance.Packages-balance.AccountedPackages))
                return Conflict(new {error="وزن یا تعداد بسته‌های رسید از ماندهٔ بارنامه بیشتر است."});
            var json = JsonSerializer.Serialize(changes.Select(x=>new {Id=Guid.NewGuid(),x.WaybillLineId,x.NetKg,x.GrossKg,x.Packages,
                x.ShortNetKg,x.ShortGrossKg,x.ShortPackages,x.Reason}));
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT dbo.YarnDomesticReceipts(Id,WaybillId,ReceivedOn,RecordedBy,RequestHash)
                VALUES ({input.Id},{waybillId},{input.Date},{actor},{hash});
                INSERT dbo.YarnDomesticReceiptLines(Id,ReceiptId,WaybillLineId,NetKg,GrossKg,Packages,ShortNetKg,ShortGrossKg,ShortPackages,Reason)
                SELECT Id,{input.Id},WaybillLineId,NetKg,GrossKg,Packages,ShortNetKg,ShortGrossKg,ShortPackages,Reason FROM OPENJSON({json})
                WITH(Id uniqueidentifier,WaybillLineId uniqueidentifier,NetKg decimal(20,6),GrossKg decimal(20,6),Packages int,
                    ShortNetKg decimal(20,6),ShortGrossKg decimal(20,6),ShortPackages int,Reason nvarchar(500));
                """,ct);
            var failure = await posting.StockDomesticReceiptAsync(input.Id, ct);
            if (failure is not null) return Conflict(new {code=failure});
            await RecordDomesticAudit(actor,"ReceiveDomesticWaybill",input.Id,ct);
            return Ok(new {input.Id});
        },ct);
    }

    private static bool ValidDomesticQuantity(decimal net,decimal gross,int packages) =>
        net>=0&&gross>=net&&packages>=0&&FitsPrecision(net)&&FitsPrecision(gross);

    private static string DomesticRequestHash<T>(T value) => Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(value)));

    private IActionResult DomesticReplay(string recorded,string requested,Guid id) => recorded==requested ?
        Ok(new {id}) : Conflict(new {error="این درخواست قبلاً با مقادیر دیگری ثبت شده است."});

    private async Task RecordDomesticAudit(Guid actor,string action,Guid id,CancellationToken ct)
    {
        db.AuditLogs.Add(new AuditLog {UserId=actor,Action=action,EntityName="YarnDomesticWaybill",EntityId=id.ToString()});
        await db.SaveChangesAsync(ct);
    }
}
