using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;
using YarnTrade.Api.Services;

namespace YarnTrade.Api.Controllers;

[ApiController, Authorize, Route("api/finance/center-deposits")]
public sealed class CenterDepositsController(AppDbContext db, IDataScope scope) : ControllerBase
{
    public sealed record Review(Guid AttachmentId, string Reference, Guid? NextManager, bool Close,
        bool SignedAndObligationsCleared, string? Digest);
    internal sealed record Clearance(Review Review,string FileHash);

    [HttpPost("{id:guid}/reconcile"), RequirePermission("center.approve"), RequirePermission("finance.post"), RequirePermission("finance.view")]
    public async Task<IActionResult> Reconcile(Guid id,Review input,CancellationToken ct)
    {
        if(!scope.BusinessEnabled) return Forbid();
        var actor=await scope.BusinessAsync(User,ct,true);
        if(actor.Access!=BusinessAccess.AllCenters) return Forbid();
        var center=await db.Set<SalesCenter>().SingleOrDefaultAsync(c=>c.Id==id && c.IsActive,ct);
        if(center==null) return NotFound();
        if(input.Close!=(center.Kind=="Independent") || input.Close==input.NextManager.HasValue ||
            string.IsNullOrWhiteSpace(input.Reference) || input.Reference.Length>200) return BadRequest();
        var file=await Evidence(db,id,input.AttachmentId,ct);
        if(file==null) return Conflict();
        if(actor.UserId==file.UploadedBy || actor.PersonId.HasValue &&
            (actor.PersonId==center.ManagerPersonId || actor.PersonId==input.NextManager || actor.PersonId==center.SettlementPersonId ||
                await db.Users.AnyAsync(u=>u.Id==file.UploadedBy && u.PersonId==actor.PersonId,ct))) return Forbid();
        await using var stream=await HttpContext.RequestServices.GetRequiredService<AttachmentSecurityService>().OpenVerifiedAsync(file,ct);
        var state=await Reconciliation(center,ct);
        if(state==null) return Conflict();
        if(input.Digest==null) return Ok(new {state,digest=Digest(state)});
        if(!input.SignedAndObligationsCleared || input.Digest!=Digest(state)) return Conflict();
        db.AuditLogs.Add(new AuditLog { Action="CenterReconciled", EntityName=nameof(SalesCenter), EntityId=id.ToString(),
            UserId=actor.UserId,NewValueJson=JsonSerializer.Serialize(new Clearance(input,file.FileHash)) });
        await db.SaveChangesAsync(ct);
        return NoContent();
    }

    internal static Task<Attachment?> Evidence(AppDbContext db,Guid center,Guid file,CancellationToken ct) =>
        db.Attachments.SingleOrDefaultAsync(a=>a.Id==file && a.EntityId==center && a.EntityType=="CenterHandover" &&
            !a.IsMissingPhysicalDocument && a.FileSize>0 &&
            (a.ContentType=="image/png" || a.ContentType=="image/jpeg" || a.ContentType=="application/pdf"),ct);

    internal static string Digest(object state) => Convert.ToHexString(
        System.Security.Cryptography.SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(state)));

    internal async Task<object?> Reconciliation(SalesCenter center,CancellationToken ct)
    {
        var id=center.Id;
        var close=center.Kind=="Independent";
        var ledger=new PersonAccountService(db);
        if(!close && center.ManagerPersonId is Guid manager && await ledger.GetBalanceAsync(manager,ct:ct)!=0) return null;
        var positions=await BalanceRows(BusinessScope.Unrestricted,id,null).ToArrayAsync(ct);
        var orders=Orders(BusinessScope.Unrestricted).Where(o=>o.CenterId==id);
        var pending=await Lines.Where(l=>orders.Any(o=>o.Id==l.OrderId) && l.ReversedAt==null &&
            (l.ConfirmedAt==null || l.ReversalRequestedBy!=null)).OrderBy(l=>l.Id).Select(l=>new{l.Id,l.PaidOn,l.Amount}).ToArrayAsync(ct);
        var docs=db.MoneyDocuments.Where(d=>d.SalesCenterId==id);
        var sales=db.Sales.Where(s=>s.SalesCenterId==id);
        var checks=await (from d in docs from l in d.Lines join ch in db.Checks on l.CheckId equals ch.Id
            where d.Status==DocumentStatus.Posted orderby ch.Id select new{ch.Id,ch.AmountIRR,ch.CurrentStatus,ch.TreasuryCashboxId}).ToArrayAsync(ct);
        if(close && (positions.Any(p=>p.DueIRR!=0) || pending.Length!=0 ||
            checks.Any(c=>c.CurrentStatus is not (CheckStatus.Collected or CheckStatus.Returned or CheckStatus.Cancelled)) ||
            await docs.AnyAsync(d=>d.Status==DocumentStatus.Draft,ct) || await sales.AnyAsync(s=>s.Status==DocumentStatus.Draft,ct))) return null;
        var accounts=await db.TreasuryAccounts.Where(a=>a.SalesCenterId==id).OrderBy(a=>a.Id).Select(a=>a.Id).ToArrayAsync(ct);
        var funds=new List<object>();
        foreach(var account in accounts)
        {
            var amounts=await TreasuryAccountsController.Ledger(db,account,true)
                .GroupBy(m=>m.CurrencyCode).Select(g=>new{Currency=g.Key,Amount=g.Sum(m=>m.Amount),Count=g.Count()})
                .OrderBy(x=>x.Currency).ToArrayAsync(ct);
            if(close && amounts.Any(x=>x.Amount!=0)) return null;
            funds.Add(new{account,amounts});
        }
        var warehouses=await db.Set<SalesCenterWarehouse>().Where(w=>w.CenterId==id).OrderBy(w=>w.WarehouseId).Select(w=>w.WarehouseId).ToArrayAsync(ct);
        var stock=await db.InventoryLayers.Where(l=>warehouses.Contains(l.WarehouseId) && l.RemainingQuantity!=0)
            .OrderBy(l=>l.Id).Select(l=>new{l.Id,l.WarehouseId,l.YarnItemId,l.YarnColorId,l.RemainingQuantity}).ToArrayAsync(ct);
        if(close && stock.Length>0) return null;
        var physical=await ReportsController.InventoryFacts(db,db.InventoryMovements.Where(m=>warehouses.Contains(m.WarehouseId)))
            .GroupBy(f=>new{f.Movement.WarehouseId,f.Movement.YarnItemId,f.ColorId})
            .Select(g=>new{g.Key.WarehouseId,g.Key.YarnItemId,g.Key.ColorId,Quantity=g.Sum(f=>f.Movement.Quantity),Count=g.Count()})
            .OrderBy(x=>x.WarehouseId).ThenBy(x=>x.YarnItemId).ThenBy(x=>x.ColorId).ToArrayAsync(ct);
        var remaining=stock.GroupBy(l=>(l.WarehouseId,l.YarnItemId,l.YarnColorId)).ToDictionary(g=>g.Key,g=>g.Sum(l=>l.RemainingQuantity));
        foreach(var item in physical)
        {
            remaining.Remove((item.WarehouseId,item.YarnItemId,item.ColorId),out var quantity);
            if(quantity!=item.Quantity) return null;
        }
        if(remaining.Count!=0) return null;
        var parties=await docs.Select(d=>d.PersonId).Union(sales.Select(s=>s.CustomerId)).OrderBy(x=>x).ToArrayAsync(ct);
        var balances=new List<decimal>();
        foreach(var party in parties)
        {
            var net=await ledger.GetBalanceAsync(party,ct:ct,centerId:id);
            if(close && net!=0) return null;
            balances.Add(net);
        }
        return new{center.Id,center.ManagerPersonId,center.SettlementPersonId,positions,pending,checks,funds,warehouses,stock,physical,
            customerBalances=Digest(new{parties,balances}),documents=await docs.CountAsync(ct),sales=await sales.CountAsync(ct)};
    }

    public sealed record Consent(bool Share, string Reference);

    [CenterScoped, HttpPut("{centerId:guid}/privacy"), RequirePermission("finance.view")]
    public async Task<IActionResult> Privacy(Guid centerId, Consent input, CancellationToken ct)
    {
        if (!scope.BusinessEnabled) return Forbid();
        if (string.IsNullOrWhiteSpace(input.Reference) || input.Reference.Length>200) return BadRequest();
        var actor=await scope.BusinessAsync(User,ct,true);
        if(actor.Access!=BusinessAccess.Centers || actor.PersonId==null) return Forbid();
        return await db.Database.CreateExecutionStrategy().ExecuteAsync<IActionResult>(async () =>
        {
            await using var tx=await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.Serializable,ct);
            var center=await db.Set<SalesCenter>().SingleOrDefaultAsync(c=>c.Id==centerId && c.Kind=="Independent" && c.IsActive &&
                c.ManagerPersonId==actor.PersonId && db.Users.Any(u=>u.Id==actor.UserId && u.PersonId==c.ManagerPersonId && u.IsActive &&
                    u.BusinessAccess==BusinessAccess.Centers) && db.Set<SalesCenterMember>().Any(m=>m.UserId==actor.UserId && m.CenterId==c.Id),ct);
            if(center==null) return Forbid();
            if(center.ShareCustomerIdentity==input.Share) return Conflict();
            db.AuditLogs.Add(new AuditLog { Action="CustomerIdentityConsent", EntityName=nameof(SalesCenter), EntityId=centerId.ToString(),
                UserId=actor.UserId, PreviousValueJson=JsonSerializer.Serialize(center.ShareCustomerIdentity),
                NewValueJson=JsonSerializer.Serialize(new{input.Share,input.Reference,actor.PersonId}) });
            center.ShareCustomerIdentity=input.Share;
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
            return NoContent();
        });
    }

    public sealed record Transfer(Guid CenterId, Guid Source, Guid Destination, decimal Amount, DateOnly PaidOn, string Tracking);

    [CenterScoped, HttpPost("transfer/{id:guid}"), RequirePermission("center.transfer"), RequirePermission("center.withdraw"),
        RequirePermission("finance.create"), RequirePermission("finance.view")]
    public async Task<IActionResult> TransferFunds(Guid id,Transfer input,CancellationToken ct)
    {
        if(!scope.BusinessEnabled) return Forbid();
        var actor=await scope.BusinessAsync(User,ct,true);
        var company=actor.Access==BusinessAccess.AllCenters;
        if(!company && actor.Access!=BusinessAccess.Centers) return Forbid();
        if(id==Guid.Empty || input.Amount<=0 || input.Amount>999999999999999m || decimal.Truncate(input.Amount)!=input.Amount ||
            input.PaidOn==default || input.PaidOn>DateOnly.FromDateTime(DateTime.Today) ||
            string.IsNullOrWhiteSpace(input.Tracking) || input.Tracking.Length>120) return BadRequest();
        try
        {
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                SET XACT_ABORT ON;
                BEGIN TRANSACTION;
                INSERT dbo.CenterDepositOrders(Id,CenterId,OrderedBy,SettlementPersonId)
                SELECT {id},c.Id,{actor.UserId},c.SettlementPersonId FROM dbo.SalesCenters c WITH(HOLDLOCK)
                WHERE c.Id={input.CenterId} AND c.IsActive=1 AND ({company}=1 OR EXISTS(
                    SELECT 1 FROM dbo.SalesCenterMembers WITH(HOLDLOCK) WHERE CenterId=c.Id AND UserId={actor.UserId}));
                IF @@ROWCOUNT<>1 THROW 51001,'Unavailable center',1;
                INSERT dbo.CenterDeposits(Id,OrderId,LineNumber,Recipient,NationalCode,Bank,Account,Amount,PaidOn,Tracking,ReportedBy,
                    SourceAccountId,DestinationAccountId,ToCenter)
                SELECT {id},{id},1,d.Name,'',COALESCE(d.BankName,d.Kind),d.Code,{input.Amount},{input.PaidOn},{input.Tracking.Trim()},
                    {actor.UserId},s.Id,d.Id,{company}
                FROM dbo.TreasuryAccounts s WITH(HOLDLOCK) CROSS JOIN dbo.TreasuryAccounts d WITH(HOLDLOCK)
                WHERE s.Id={input.Source} AND d.Id={input.Destination} AND s.CurrencyCode='IRR' AND d.CurrencyCode='IRR'
                AND (s.Kind<>'Cashbox' OR s.CashboxCurrencies IS NULL OR s.CashboxCurrencies='*' OR ','+s.CashboxCurrencies+',' LIKE '%,IRR,%')
                AND (d.Kind<>'Cashbox' OR d.CashboxCurrencies IS NULL OR d.CashboxCurrencies='*' OR ','+d.CashboxCurrencies+',' LIKE '%,IRR,%')
                AND (({company}=1 AND s.SalesCenterId IS NULL AND d.SalesCenterId={input.CenterId})
                  OR ({company}=0 AND s.SalesCenterId={input.CenterId} AND d.SalesCenterId IS NULL));
                IF @@ROWCOUNT<>1 THROW 51001,'Invalid account scope',1;
                COMMIT;
                """,ct);
            return Ok(new{id});
        }
        catch(Microsoft.Data.SqlClient.SqlException e) when(e.Number is 2627 or 2601 or 51001) { return Conflict(); }
    }

    private async Task<IActionResult> ApplySettlement(Guid id,bool reverse,BusinessScope actor,FormattableString command,CancellationToken ct)
    {
        return await db.Database.CreateExecutionStrategy().ExecuteAsync<IActionResult>(async () =>
        {
            await using var tx=await db.Database.BeginTransactionAsync(ct);
            var orderIds=Orders(actor).Select(o=>o.Id);
            var company=actor.Access==BusinessAccess.AllCenters;
            var line=await db.Database.SqlQuery<SettlementDebit>($"""
                SELECT OrderId,Amount,CASE WHEN {reverse}=0 THEN SourceAccountId
                    WHEN ConfirmedAt IS NOT NULL AND ReversalRequestedBy IS NOT NULL THEN DestinationAccountId END AS AccountId
                FROM dbo.CenterDeposits WITH(UPDLOCK,HOLDLOCK) WHERE Id={id} AND ReversedAt IS NULL
                    AND ((ReversalRequestedBy IS NULL AND ToCenter<>{company} AND
                        ({reverse}=1 OR (ConfirmedAt IS NULL AND PaidOn IS NOT NULL AND ReportedBy<>{actor.UserId})))
                      OR ({reverse}=1 AND ReversalRequestedBy<>{actor.UserId} AND ToCenter={company}))
                """).Where(l=>orderIds.Contains(l.OrderId)).SingleOrDefaultAsync(ct);
            if(line==null) return Conflict();
            if(line.AccountId.HasValue && !await TreasuryAccountsController.CanDebit(db,
                [new MoneyDocumentLine{TreasuryAccountId=line.AccountId,AmountIRR=line.Amount}],ct))
                return Conflict(TreasuryAccountsController.Insufficient);
            if(await db.Database.ExecuteSqlInterpolatedAsync(command,ct)!=1) return Conflict();
            await tx.CommitAsync(ct);
            return NoContent();
        });
    }

    private sealed record SettlementDebit(Guid OrderId,decimal Amount,Guid? AccountId);

    public sealed record Reversal(string Reason);

    [CenterScoped, HttpPost("{id:guid}/reverse"), RequirePermission("finance.view"), RequirePermission("finance.post"),
        RequirePermission("center.approve"), RequirePermission("center.transfer")]
    public async Task<IActionResult> Reverse(Guid id, Reversal input, CancellationToken ct)
    {
        if(!scope.BusinessEnabled) return Forbid();
        if(string.IsNullOrWhiteSpace(input.Reason) || input.Reason.Length>300) return BadRequest();
        var actor=await scope.BusinessAsync(User,ct,true);
        var company=actor.Access==BusinessAccess.AllCenters;
        if(!company && actor.Access!=BusinessAccess.Centers) return Forbid();
        // Receiver requests the reversal. The original paying side must independently accept it.
        return await ApplySettlement(id,true,actor,$"""
            UPDATE l SET ReversalRequestedBy=COALESCE(l.ReversalRequestedBy,{actor.UserId}),
                ReversalReason=COALESCE(l.ReversalReason,{input.Reason.Trim()}),
                ReversedAt=CASE WHEN l.ReversalRequestedBy IS NOT NULL OR l.PaidOn IS NULL THEN SYSUTCDATETIME() END,
                ReversedBy=CASE WHEN l.ReversalRequestedBy IS NOT NULL OR l.PaidOn IS NULL THEN {actor.UserId} END
            FROM dbo.CenterDeposits l JOIN dbo.CenterDepositOrders o ON o.Id=l.OrderId
            JOIN dbo.SalesCenters c ON c.Id=o.CenterId AND c.IsActive=1
            WHERE l.Id={id} AND l.ReversedAt IS NULL AND
                ((l.ReversalRequestedBy IS NULL AND l.ToCenter<>{company}) OR
                 (l.ReversalRequestedBy IS NOT NULL AND l.ReversalRequestedBy<>{actor.UserId} AND l.ToCenter={company}))
                AND ({company}=1 OR EXISTS(SELECT 1 FROM dbo.SalesCenterMembers WHERE CenterId=c.Id AND UserId={actor.UserId}))
            """,ct);
    }

    public sealed record Destination(string Recipient, string NationalCode, string Bank, string Account, decimal Amount);
    public sealed record Instruction(Guid Id, Guid CenterId, Destination[] Lines);
    public sealed record ReportPayment(DateOnly PaidOn, string Tracking, Guid? SourceAccountId=null);
    private sealed record Order(Guid Id, Guid CenterId, Guid? SettlementPersonId, DateTime OrderedAt);
    private sealed record Deposit(Guid Id, Guid OrderId, int LineNumber, string Recipient, string NationalCode,
        string Bank, string Account, decimal Amount, DateOnly? PaidOn, string? Tracking, DateTime? ConfirmedAt, bool ToCenter, Guid? ReversalRequestedBy, DateTime? ReversedAt);

    private IQueryable<Order> Orders(BusinessScope access)
    {
        var orders = db.Database.SqlQueryRaw<Order>("SELECT Id,CenterId,SettlementPersonId,OrderedAt FROM dbo.CenterDepositOrders");
        if (access.Access == BusinessAccess.AllCenters) return orders;
        var memberships = access.Memberships(db);
        return orders.Where(o => memberships.Any(m => m.CenterId == o.CenterId));
    }

    private IQueryable<Deposit> Lines => db.Database.SqlQueryRaw<Deposit>("""
        SELECT Id,OrderId,LineNumber,Recipient,NationalCode,Bank,Account,Amount,PaidOn,Tracking,ConfirmedAt,ToCenter,ReversalRequestedBy,ReversedAt
        FROM dbo.CenterDeposits
        """);

    [CenterScoped, HttpGet("centers"), RequirePermission("finance.view")]
    public async Task<IActionResult> Centers(CancellationToken ct,Guid? centerId=null)
    {
        if (!scope.BusinessEnabled) return Forbid();
        var access = await scope.BusinessAsync(User, ct);
        var memberships = access.Memberships(db);
        var centers = await db.Set<SalesCenter>().Where(c => c.IsActive &&
            (access.Access == BusinessAccess.AllCenters || memberships.Any(m => m.CenterId == c.Id)))
            .Select(c => new { c.Id, c.Name, c.Code,c.Kind,c.ShareCustomerIdentity,
                manager=c.Kind=="Independent" && access.Access==BusinessAccess.Centers && access.PersonId!=null && c.ManagerPersonId==access.PersonId }).ToArrayAsync(ct);
        Response.Headers.CacheControl="private, no-store";
        if(centerId.HasValue)
        {
            if(!centers.Any(c=>c.Id==centerId) || !(await HttpContext.RequestServices.GetRequiredService<PermissionService>()
                .GetEffectiveAsync(User,ct,true)).IsSupersetOf(["center.withdraw","center.transfer"])) return Forbid();
            return Ok(await db.TreasuryAccounts.Where(a=>(a.SalesCenterId==centerId || a.SalesCenterId==null) && a.CurrencyCode=="IRR" &&
                (a.Kind!="Cashbox" || a.CashboxCurrencies==null || a.CashboxCurrencies=="*" || (","+a.CashboxCurrencies+",").Contains(",IRR,")))
                .OrderBy(a=>a.Code).Select(a=>new{a.Id,a.Code,a.Name,company=a.SalesCenterId==null}).ToArrayAsync(ct));
        }
        return Ok(new { company = access.Access == BusinessAccess.AllCenters, centers });
    }

    [HttpPost, RequirePermission("finance.view"), RequirePermission("finance.create")]
    public async Task<IActionResult> Issue(Instruction order, CancellationToken ct)
    {
        if (!scope.BusinessEnabled) return Forbid();
        var actor = await scope.BusinessAsync(User, ct, fresh: true);
        if (actor.Access != BusinessAccess.AllCenters) return Forbid();
        if (order.Id == Guid.Empty || order.Lines is not { Length: > 0 and <= 2000 } ||
            order.Lines.Any(l => l == null || new[] { l.Recipient,l.Bank,l.Account }.Any(v => string.IsNullOrWhiteSpace(v) || v.Length > 250) ||
                !l.Bank.Any(char.IsLetter) || AppDbContext.CheckKey(l.NationalCode) is not { Length: 10 } key ||
                !key.All(char.IsAsciiDigit) || l.Amount <= 0 || decimal.Truncate(l.Amount) != l.Amount || l.Amount > 999999999999999m))
            return BadRequest();
        var data = JsonSerializer.Serialize(order.Lines.Select(l => l with { NationalCode = AppDbContext.CheckKey(l.NationalCode)! }));
        try
        {
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                SET XACT_ABORT ON;
                BEGIN TRANSACTION;
                INSERT dbo.CenterDepositOrders(Id,CenterId,OrderedBy,SettlementPersonId)
                SELECT {order.Id},c.Id,{actor.UserId},p.Id FROM dbo.SalesCenters c WITH (HOLDLOCK)
                LEFT JOIN dbo.Persons p WITH (HOLDLOCK) ON p.Id=c.SettlementPersonId AND p.IsActive=1
                WHERE c.Id={order.CenterId} AND c.IsActive=1 AND (c.Kind='Internal' OR p.Id IS NOT NULL);
                IF @@ROWCOUNT<>1 THROW 51001,'Unavailable center',1;
                INSERT dbo.CenterDeposits(OrderId,LineNumber,Recipient,NationalCode,Bank,Account,Amount)
                SELECT {order.Id},CONVERT(int,j.[key])+1,l.Recipient,l.NationalCode,l.Bank,l.Account,l.Amount
                FROM OPENJSON({data}) j CROSS APPLY OPENJSON(j.value) WITH
                    (Recipient nvarchar(250),NationalCode char(10),Bank nvarchar(250),Account nvarchar(250),Amount decimal(18,0)) l;
                COMMIT;
                """, ct);
            return Ok(new { order.Id });
        }
        catch (Microsoft.Data.SqlClient.SqlException e) when (e.Number is 2627 or 2601 or 51001) { return Conflict(); }
    }

    [CenterScoped, HttpPost("{id:guid}/report"), RequirePermission("finance.view"), RequirePermission("finance.create")]
    public async Task<IActionResult> Report(Guid id, ReportPayment input, CancellationToken ct)
    {
        if (!scope.BusinessEnabled) return Forbid();
        var actor = await scope.BusinessAsync(User, ct, fresh: true);
        if (actor.Access != BusinessAccess.Centers ||
            !(await HttpContext.RequestServices.GetRequiredService<PermissionService>().GetEffectiveAsync(User,ct,fresh:true))
                .IsSupersetOf(["center.transfer","center.withdraw"])) return Forbid();
        if (input.PaidOn == default || input.PaidOn > DateOnly.FromDateTime(DateTime.Today) ||
            string.IsNullOrWhiteSpace(input.Tracking) || input.Tracking.Length > 120) return BadRequest();
        var changed = await db.Database.ExecuteSqlInterpolatedAsync($"""
            UPDATE l SET SourceAccountId={input.SourceAccountId},PaidOn={input.PaidOn},Tracking={input.Tracking.Trim()},ReportedBy={actor.UserId}
            FROM dbo.CenterDeposits l JOIN dbo.CenterDepositOrders o ON o.Id=l.OrderId
            JOIN dbo.SalesCenters c ON c.Id=o.CenterId AND c.IsActive=1
            JOIN dbo.SalesCenterMembers m ON m.CenterId=c.Id AND m.UserId={actor.UserId}
            WHERE l.Id={id} AND l.PaidOn IS NULL AND l.ReversalRequestedBy IS NULL
              AND ({input.SourceAccountId} IS NULL OR EXISTS(SELECT 1 FROM dbo.TreasuryAccounts a
                   WHERE a.Id={input.SourceAccountId} AND a.SalesCenterId=c.Id AND a.CurrencyCode='IRR'))
            """, ct);
        return changed == 1 ? NoContent() : NotFound();
    }

    [CenterScoped, HttpPost("{id:guid}/confirm"), RequirePermission("center.approve"), RequirePermission("finance.view"), RequirePermission("finance.post")]
    public async Task<IActionResult> Confirm(Guid id, CancellationToken ct)
    {
        if (!scope.BusinessEnabled) return Forbid();
        var actor = await scope.BusinessAsync(User, ct, fresh: true);
        var company=actor.Access==BusinessAccess.AllCenters;
        if(!company && actor.Access!=BusinessAccess.Centers) return Forbid();
        return await ApplySettlement(id,false,actor,$"""
            UPDATE l SET ConfirmedAt=SYSUTCDATETIME(),ConfirmedBy={actor.UserId}
            FROM dbo.CenterDeposits l JOIN dbo.CenterDepositOrders o ON o.Id=l.OrderId
            JOIN dbo.SalesCenters c ON c.Id=o.CenterId AND c.IsActive=1
            WHERE l.Id={id} AND l.PaidOn IS NOT NULL AND l.ConfirmedAt IS NULL AND l.ReversalRequestedBy IS NULL
              AND l.ReportedBy<>{actor.UserId} AND l.ToCenter<>{company}
              AND ({company}=1 OR EXISTS(SELECT 1 FROM dbo.SalesCenterMembers WHERE CenterId=c.Id AND UserId={actor.UserId}))
            """, ct);
    }

    [HttpGet("customers/{centerId:guid}/{code:guid}"), RequirePermission("finance.view"), RequirePermission("sales.view")]
    public async Task<IActionResult> Customer(Guid centerId, Guid code, CancellationToken ct)
    {
        if (!scope.BusinessEnabled || (await scope.BusinessAsync(User,ct,true)).Access!=BusinessAccess.AllCenters) return Forbid();
        var link=await db.Set<SalesCenterCustomer>().SingleOrDefaultAsync(l=>l.CenterId==centerId && l.AnonymousCode==code,ct);
        if(link==null) return NotFound();
        Response.Headers.CacheControl="private, no-store";
        var ledger=new PersonAccountService(db);
        var sales=db.Sales.Where(s=>s.SalesCenterId==centerId && s.CustomerId==link.CustomerId && s.Status==DocumentStatus.Posted);
        var receipts=db.MoneyDocuments.Where(d=>d.SalesCenterId==centerId && d.PersonId==link.CustomerId &&
            d.DocumentType==MoneyDocumentType.Receipt && d.Status==DocumentStatus.Posted);
        var checks=from d in receipts from l in d.Lines join ch in db.Checks on l.CheckId equals ch.Id select ch;
        var unpaid=ledger.UnpaidChecks();
        return Ok(new { code, balanceIRR=await ledger.GetBalanceAsync(link.CustomerId,ct:ct,centerId:centerId),
            salesIRR=await sales.SumAsync(s=>s.SaleMode==SaleMode.Credit?s.TotalCreditSaleIRR:s.TotalCashEquivalentIRR,ct),
            receivedIRR=await receipts.SumAsync(d=>d.TotalIRR,ct),
            bouncedIRR=await checks.Where(ch=>unpaid.Contains(ch.Id)).SumAsync(ch=>ch.AmountIRR,ct),
            nextChequeDue=await checks.Where(c=>c.CurrentStatus==CheckStatus.Received || c.CurrentStatus==CheckStatus.InCashbox ||
                c.CurrentStatus==CheckStatus.Deposited).MinAsync(c=>(DateOnly?)c.DueDate,ct),
            firstContractDue=await sales.MinAsync(s=>s.ContractDueDate,ct) });
    }

    [CenterScoped, HttpGet("balances/{centerId:guid}"), HttpGet("party/{partyId:guid}"), RequirePermission("finance.view")]
    public async Task<IActionResult> Balances(Guid? centerId, Guid? partyId, CancellationToken ct)
    {
        if (!scope.BusinessEnabled) return Forbid();
        var access = await scope.BusinessAsync(User, ct, fresh:true);
        if (centerId.HasValue == partyId.HasValue || access.Access != BusinessAccess.AllCenters && (partyId.HasValue || access.Access != BusinessAccess.Centers ||
            !await access.Memberships(db).AnyAsync(m => m.CenterId == centerId, ct))) return Forbid();
        Response.Headers.CacheControl = "private, no-store";
        return Ok(await BalanceRows(access,centerId,partyId).ToListAsync(ct));
    }

    internal sealed record Position(Guid? SettlementPersonId,decimal Received,decimal Paid,decimal DueIRR);
    internal IQueryable<Position> BalanceRows(BusinessScope access,Guid? centerId,Guid? partyId)
    {
        var unpaid = new PersonAccountService(db).UnpaidChecks();
        var handed = db.CheckOperations.Where(x=>x.OperationType=="CompanyAccepted").Select(x=>x.CheckId);
        var receipts = from d in db.MoneyDocuments
            from l in d.Lines
            where d.SalesCenterId != null && (centerId.HasValue ? d.SalesCenterId == centerId : d.SettlementPersonId==partyId)
                && d.Status == DocumentStatus.Posted && d.DocumentType == MoneyDocumentType.Receipt
            let bounced = l.CheckId.HasValue && unpaid.Contains(l.CheckId.Value)
            select new { Party=d.SettlementPersonId, Received=bounced && d.SettlementPersonId==null ? 0m : l.AmountIRR,
                Paid=l.CheckId.HasValue && handed.Contains(l.CheckId.Value) && !bounced ? l.AmountIRR : 0m };
        var payments = from o in Orders(access) join l in Lines on o.Id equals l.OrderId
            where (centerId.HasValue ? o.CenterId == centerId : o.SettlementPersonId==partyId) && l.ConfirmedAt != null && l.ReversedAt==null
            select new { Party=o.SettlementPersonId, Received=l.ToCenter ? l.Amount : 0m, Paid=l.ToCenter ? 0m : l.Amount };
        return receipts.Concat(payments).GroupBy(x=>x.Party)
            .Select(g=>new Position(g.Key,g.Sum(x=>x.Received),g.Sum(x=>x.Paid),g.Sum(x=>x.Received)-g.Sum(x=>x.Paid)));
    }

    [CenterScoped, HttpPost("query"), RequirePermission("finance.view")]
    public async Task<IActionResult> Query(WarehouseGridRequest request, [FromQuery] Guid? orderId, CancellationToken ct)
    {
        if (!scope.BusinessEnabled) return Forbid();
        var access = await scope.BusinessAsync(User, ct);
        var orders = Orders(access);
        if (orderId.HasValue)
        {
            var details = Lines.Where(l => l.OrderId == orderId && orders.Any(o => o.Id == l.OrderId));
            var page = await ServerReportQuery.Run(details, request, ct,
                ["Recipient","NationalCode","Bank","Account","Amount","PaidOn","Tracking","ConfirmedAt","LineNumber"],
                defaultSortColumn:"LineNumber", financialRowId:l=>l.Id);
            return page.Result ?? Ok(page.Value);
        }
        if (!string.IsNullOrWhiteSpace(request.Search))
        {
            var term = request.Search.Trim();
            var digits = AppDbContext.CheckKey(term);
            DateOnly? day = DateOnly.TryParseExact(digits, "yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.None, out var date) ? date : null;
            var matches = Lines.Where(l => day.HasValue && (l.PaidOn == day ||
                l.ConfirmedAt.HasValue && DateOnly.FromDateTime(l.ConfirmedAt.Value) == day) || l.Recipient.Contains(term) || l.NationalCode.Contains(digits!) ||
                l.Tracking != null && l.Tracking.Contains(term) || l.Amount.ToString() == digits ||
                l.Account.Contains(term) || l.Bank.Contains(term) || l.OrderId.ToString() == term);
            orders = orders.Where(o => (day.HasValue && DateOnly.FromDateTime(o.OrderedAt) == day || matches.Any(l => l.OrderId == o.Id) ||
                db.Set<SalesCenter>().Any(c => c.Id == o.CenterId && c.Name.Contains(term))) != request.ReverseSearch);
        }
        // One confirmed line is the center payment and the company receipt. No duplicate customer posting.
        var totals = from l in Lines where orders.Any(o => o.Id == l.OrderId) group l by l.OrderId into g
            select new { Id=g.Key, Count=g.Count(), Total=g.Sum(l=>l.ReversedAt==null ? l.Amount : 0m),
                Paid=g.Sum(l=>l.ReversedAt==null && l.PaidOn.HasValue ? l.Amount : 0m), Confirmed=g.Sum(l=>l.ReversedAt==null && l.ConfirmedAt.HasValue ? l.Amount : 0m) };
        var rows = from o in orders join c in db.Set<SalesCenter>() on o.CenterId equals c.Id
            join t in totals on o.Id equals t.Id
            select new { o.Id, o.CenterId, Center=c.Name, o.OrderedAt, t.Count,t.Total,t.Paid,t.Confirmed,Remaining=t.Total-t.Confirmed };
        var result = await ServerReportQuery.Run(rows, request with { Search="" }, ct,
            ["Center","OrderedAt","Count","Total","Paid","Confirmed","Remaining"], recencyColumn:"OrderedAt", financialRowId:o=>o.Id);
        return result.Result ?? Ok(result.Value);
    }
}
