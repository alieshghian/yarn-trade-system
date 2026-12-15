using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;

namespace YarnTrade.Tests;

public sealed partial class SecurityBaselineTests
{
    [Fact]
    public async Task Internal_center_handover_keeps_balance_off_the_managers_personal_account()
    {
        await using var f=await A5Create(role:"Administrator");
        await using var db=f.Sql.Context();
        var user=await db.Users.SingleAsync(u=>u.Id==f.ActorId);
        user.BusinessAccess=BusinessAccess.AllCenters;
        var first=new Person{PersonCode="M1",DisplayName="First manager"};
        var second=new Person{PersonCode="M2",DisplayName="Second manager"};
        var center=new SalesCenter{Id=Guid.NewGuid(),Code="INT",Name="Internal",ManagerPersonId=first.Id};
        db.AddRange(first,second,center);
        await db.SaveChangesAsync();
        var document=new MoneyDocument{DocumentNumber="INTERNAL-TEST",DocumentType=MoneyDocumentType.Receipt,
            DocumentDate=f.Sale.SaleDate,PersonId=f.Sale.CustomerId,CreatedBy=user.Id,Status=DocumentStatus.Posted,
            TotalIRR=90,Lines=[new MoneyDocumentLine{AmountIRR=90,PaymentMethod=PaymentMethod.Cash}]};
        db.Add(document);
        db.Entry(document).Property(d=>d.SalesCenterId).CurrentValue=center.Id;
        await db.SaveChangesAsync();
        f.Host.App.Configuration["DB09:Enabled"]="true";
        var client=f.Host.Client;
        object[] linked=[];
        Task<HttpResponseMessage> Change(string? reference)=>client.PutAsJsonAsync("/api/users/business-scope/center",
            new {center.Id,center.Code,center.Name,center.IsActive,kind="Internal",managerPersonId=second.Id,
                warehouses=linked,customers=Array.Empty<object>(),handoverReference=reference});
        Assert.Equal(HttpStatusCode.Conflict,(await Change(null)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict,(await Change("HANDOVER-INT-1")).StatusCode);
        using var form=new MultipartFormDataContent();
        form.Add(new ByteArrayContent(A7Png()),"file","minutes.png");
        form.Add(new StringContent("CenterHandover"),"entityType");
        form.Add(new StringContent(center.Id.ToString()),"entityId");
        form.Add(new StringContent("Signed"),"documentType");
        var upload=await client.PostAsync("/api/attachments",form);
        Assert.True(upload.IsSuccessStatusCode,await upload.Content.ReadAsStringAsync());
        var attachmentId=(await upload.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        var admin=client.DefaultRequestHeaders.Authorization;
        Task<HttpResponseMessage> Review(string? digest)=>client.PostAsJsonAsync($"/api/finance/center-deposits/{center.Id}/reconcile",
            new{attachmentId,reference="HANDOVER-INT-1",nextManager=second.Id,close=false,signedAndObligationsCleared=true,digest});
        Assert.Equal(HttpStatusCode.Forbidden,(await Review(null)).StatusCode);
        const string reviewer="audit@example.test";
        await CreateUser(f.Host.App,reviewer,"FinanceOperator");
        var finance=await db.Users.SingleAsync(u=>u.Email==reviewer);
        finance.BusinessAccess=BusinessAccess.AllCenters;
        db.Add(new UserPermission{UserId=finance.Id,PermissionKey="center.approve",IsGranted=true});
        await db.SaveChangesAsync();
        await SignIn(f.Host,reviewer);
        linked=[new{warehouseId=f.Sale.WarehouseId,canSell=false}];
        var yarn=f.Sale.Items[0].YarnItemId;
        var red=new YarnColor{YarnId=yarn,Value="1400",NormalizedValue="1400"};
        db.AddRange(red,new SalesCenterWarehouse{CenterId=center.Id,WarehouseId=f.Sale.WarehouseId},
            new InventoryMovement{WarehouseId=f.Sale.WarehouseId,YarnItemId=yarn,Quantity=6,SaleItemId=f.Sale.Items[0].Id,
                MovementType=MovementType.ReturnIn,SourceDocumentType="Test",SourceDocumentId=f.Sale.Id});
        await db.SaveChangesAsync();
        await db.InventoryLayers.Where(l=>l.Id==f.FirstLayerId).ExecuteUpdateAsync(x=>x.SetProperty(l=>l.YarnColorId,red.Id));
        Assert.Equal(HttpStatusCode.Conflict,(await Review(null)).StatusCode);
        await db.InventoryLayers.Where(l=>l.Id==f.FirstLayerId).ExecuteUpdateAsync(x=>x.SetProperty(l=>l.YarnColorId,(Guid?)null));
        var preview=await Review(null);
        Assert.True(preview.IsSuccessStatusCode,await preview.Content.ReadAsStringAsync());
        var digest=(await preview.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("digest").GetString();
        Assert.Equal(HttpStatusCode.Conflict,(await Review("stale")).StatusCode);
        (await Review(digest)).EnsureSuccessStatusCode();
        client.DefaultRequestHeaders.Authorization=admin;
        var box=new TreasuryAccount{Code="AUDIT",Name="Cashbox",Kind="Cashbox",CurrencyCode="IRR"};
        db.Add(box);
        db.Entry(box).Property(a=>a.SalesCenterId).CurrentValue=center.Id;
        await db.SaveChangesAsync();
        Assert.Equal(HttpStatusCode.Conflict,(await Change("HANDOVER-INT-1")).StatusCode);
        await SignIn(f.Host,reviewer);
        var updated=await Review(null);
        Assert.True(updated.IsSuccessStatusCode,await updated.Content.ReadAsStringAsync());
        (await Review((await updated.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("digest").GetString())).EnsureSuccessStatusCode();
        client.DefaultRequestHeaders.Authorization=admin;
        var changed=await Change("HANDOVER-INT-1");
        Assert.True(changed.IsSuccessStatusCode,await changed.Content.ReadAsStringAsync());
        await db.Entry(center).ReloadAsync();
        Assert.Equal(second.Id,center.ManagerPersonId);
        Assert.Null(center.SettlementPersonId);
        var amounts=await client.GetFromJsonAsync<JsonElement[]>("/api/finance/center-deposits/balances/"+center.Id);
        Assert.Equal(90m,Assert.Single(amounts!).GetProperty("dueIRR").GetDecimal());
        var accounts=new YarnTrade.Api.Services.PersonAccountService(db);
        Assert.Equal(0m,await accounts.GetBalanceAsync(first.Id));
        Assert.Equal(0m,await accounts.GetBalanceAsync(second.Id));
        var listing=await client.GetStringAsync("/api/system-lookups/persons?q=A5");
        Assert.Contains("A5 Customer",listing);
        var agent=new SalesCenter{Id=Guid.NewGuid(),Kind="Independent",SettlementPersonId=second.Id,Code="AG",Name="Agent"};
        db.Add(agent);
        await db.SaveChangesAsync();
        Task<HttpResponseMessage> Close()=>client.PutAsJsonAsync("/api/users/business-scope/center",
            new{agent.Id,agent.Code,agent.Name,agent.Kind,agent.SettlementPersonId,isActive=false,
                warehouses=Array.Empty<object>(),customers=Array.Empty<object>(),handoverReference="CLOSE-1"});
        Assert.Equal(HttpStatusCode.Conflict,(await Close()).StatusCode);
        using var minutes=new MultipartFormDataContent();
        minutes.Add(new ByteArrayContent(A7Jpeg()),"file","minutes.jpg");
        minutes.Add(new StringContent("CenterHandover"),"entityType");
        minutes.Add(new StringContent(agent.Id.ToString()),"entityId");
        minutes.Add(new StringContent("Signed"),"documentType");
        var proof=await client.PostAsync("/api/attachments",minutes);
        proof.EnsureSuccessStatusCode();
        var proofId=(await proof.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        await SignIn(f.Host,reviewer);
        Task<HttpResponseMessage> Terminate(string? hash)=>client.PostAsJsonAsync($"/api/finance/center-deposits/{agent.Id}/reconcile",
            new{attachmentId=proofId,reference="CLOSE-1",close=true,signedAndObligationsCleared=true,digest=hash});
        var statement=await Terminate(null);
        statement.EnsureSuccessStatusCode();
        (await Terminate((await statement.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("digest").GetString())).EnsureSuccessStatusCode();
        client.DefaultRequestHeaders.Authorization=admin;
        (await Close()).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.Conflict,(await Close()).StatusCode);
    }

    [Fact]
    public async Task CenterDeposits_post_once_after_company_confirmation_and_do_not_cross_centers()
    {
        await using var f = await A5Create(credit:false,schedules:false,role:"Administrator");
        await using var db = f.Sql.Context();
        var client = f.Host.Client;
        const string api = "/api/finance/center-deposits";
        var company = await db.Users.SingleAsync(u=>u.Id==f.ActorId);
        company.BusinessAccess = BusinessAccess.AllCenters;
        var contractor=new Person {PersonCode="CONTRACTOR",DisplayName="Agent"};
        db.Add(contractor);
        var center = new SalesCenter { Kind="Independent", SettlementPersonId=contractor.Id, Id=Guid.NewGuid(), Code="01", Name="First" };
        var other = new SalesCenter { Kind="Independent", SettlementPersonId=contractor.Id, Id=Guid.NewGuid(), Code="02", Name="Other" };
        const string email = "center@example.test";
        await CreateUser(f.Host.App,email,"FinanceOperator");
        var clerk = await db.Users.SingleAsync(u=>u.Email==email);
        clerk.BusinessAccess=BusinessAccess.Centers;
        foreach(var right in new[]{"center.transfer","center.withdraw"})
            db.Add(new UserPermission{UserId=clerk.Id,PermissionKey=right,IsGranted=true});
        clerk.PersonId=f.Sale.CustomerId;
        var membership = new SalesCenterMember { UserId=clerk.Id, CenterId=center.Id };
        var cash = new TreasuryAccount { Code="CENTER1", Name="Center", Kind="Cashbox", CurrencyCode="IRR" };
        var customerLink=new SalesCenterCustomer { CenterId=center.Id, CustomerId=f.Sale.CustomerId, ShowIdentity=true };
        db.AddRange(center,other,membership,cash, new PersonRole { PersonId=f.Sale.CustomerId, Role="Customer" },customerLink);
        db.Entry(cash).Property(x=>x.SalesCenterId).CurrentValue=center.Id;
        await db.SaveChangesAsync();
        await db.Sales.Where(s=>s.Id==f.Sale.Id).ExecuteUpdateAsync(s=>s.SetProperty(x=>x.SalesCenterId,center.Id));
        f.Host.App.Configuration["DB09:Enabled"]="true";
        Assert.Equal(HttpStatusCode.NotFound,(await client.GetAsync("/api/system-lookups/buyers/"+f.Sale.CustomerId)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound,(await client.GetAsync("/api/sales/"+f.Sale.Id)).StatusCode);
        var settings=await client.GetStringAsync("/api/users/business-scope/center/"+center.Id);
        Assert.DoesNotContain(f.Sale.CustomerId.ToString(),settings);
        Assert.Contains(customerLink.AnonymousCode.ToString(),settings);
        using var roundTrip=await client.PutAsJsonAsync("/api/users/business-scope/center",JsonDocument.Parse(settings).RootElement);
        Assert.True(roundTrip.IsSuccessStatusCode,await roundTrip.Content.ReadAsStringAsync());
        Assert.Equal(f.Sale.CustomerId,(await db.Set<SalesCenterCustomer>().AsNoTracking().SingleAsync(s=>s.CenterId==center.Id)).CustomerId);
        using var sales=await client.PostAsJsonAsync("/api/sales/query",new{page=1,pageSize=20});
        var saleReport=await sales.Content.ReadAsStringAsync();
        Assert.True(sales.IsSuccessStatusCode,saleReport);
        Assert.DoesNotContain("A5 Customer",saleReport);
        Assert.DoesNotContain(f.Sale.CustomerId.ToString(),saleReport);
        Assert.Contains(customerLink.AnonymousCode.ToString(),saleReport,StringComparison.OrdinalIgnoreCase);
        using var byName=await client.PostAsJsonAsync("/api/sales/query",new{page=1,pageSize=20,search="A5 Customer"});
        Assert.Equal(0,(await byName.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("total").GetInt32());
        var adminToken = client.DefaultRequestHeaders.Authorization;
        var id=Guid.NewGuid();
        var hidden=Guid.NewGuid();
        async Task Issue(Guid order, Guid owner) {
            var response=await client.PostAsJsonAsync(api,new { id=order, centerId=owner,
                lines=Enumerable.Range(1,10).Select(i=>new {recipient="گیرنده آزمون "+i,nationalCode="1234567890",bank="بانک",account="123"+i,amount=100*i}) });
            Assert.True(response.IsSuccessStatusCode,await response.Content.ReadAsStringAsync());
        }
        await Issue(id,center.Id);
        await Issue(hidden,other.Id);
        async Task<JsonElement> Query(Guid? order=null,string search="") {
            using var response=await client.PostAsJsonAsync(api+"/query"+(order.HasValue?"?orderId="+order:""),new {page=1,pageSize=20,search});
            Assert.True(response.IsSuccessStatusCode,await response.Content.ReadAsStringAsync());
            return await response.Content.ReadFromJsonAsync<JsonElement>();
        }
        Assert.Equal(2,(await Query(search:"آزمون")).GetProperty("total").GetInt32());
        var hiddenId=(await Query(hidden)).GetProperty("items")[0].GetProperty("id").GetGuid();
        await SignIn(f.Host,email);
        var clerkToken=client.DefaultRequestHeaders.Authorization;
        var requestId=Guid.NewGuid();
        Task<HttpResponseMessage> Collect(Guid owner, Guid box) => client.PostAsJsonAsync(ReceiptApi,new {
            requestId, customerId=f.Sale.CustomerId, documentDate=f.Sale.SaleDate, salesCenterId=owner,
            lines=new[]{new {method="Cash",amountIRR=6000,treasuryAccountId=box}} });
        Assert.Equal(HttpStatusCode.Forbidden,(await Collect(other.Id,cash.Id)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest,(await Collect(center.Id,TreasuryAccount.DefaultCashboxId)).StatusCode);
        var responseCash=await Collect(center.Id,cash.Id);
        Assert.True(responseCash.IsSuccessStatusCode,await responseCash.Content.ReadAsStringAsync());
        (await Collect(center.Id,cash.Id)).EnsureSuccessStatusCode();
        var balance=api+"/balances/"+center.Id;
        async Task<decimal> Due() => Assert.Single(await client.GetFromJsonAsync<JsonElement[]>(balance) ?? [])
            .GetProperty("dueIRR").GetDecimal();
        Assert.Equal(6000m,await Due());
        var position=ReceiptApi+"/customer-position?customerId="+f.Sale.CustomerId+"&documentDate="+f.Sale.SaleDate.ToString("yyyy-MM-dd",System.Globalization.CultureInfo.InvariantCulture)+"&centerId=";
        Assert.Equal(HttpStatusCode.Forbidden,(await client.GetAsync(position+other.Id)).StatusCode);
        Assert.Equal("-6000",(await client.GetFromJsonAsync<JsonElement>(position+center.Id)).GetProperty("balanceIRR").GetString());
        var lookup="/api/finance/treasury/lookup?kind=Cashbox&currency=IRR&centerId=";
        Assert.Equal(HttpStatusCode.Forbidden,(await client.GetAsync(lookup+other.Id)).StatusCode);
        Assert.Equal(1,(await client.GetFromJsonAsync<JsonElement>(lookup+center.Id)).GetProperty("total").GetInt32());
        Assert.Equal(HttpStatusCode.Forbidden,(await client.GetAsync(api+"/balances/"+other.Id)).StatusCode);
        Assert.Equal(0,(await Query(hidden)).GetProperty("total").GetInt32());
        Assert.Equal(1,(await Query(search:"1234567890")).GetProperty("total").GetInt32());
        Assert.Equal(1,(await Query(search:"500")).GetProperty("total").GetInt32());
        var details=await Query(id);
        var ids=details.GetProperty("items").EnumerateArray().Select(l=>l.GetProperty("id").GetGuid()).ToArray();
        Assert.Equal(10,ids.Length);
        Task<HttpResponseMessage> Report(Guid line) => client.PostAsJsonAsync($"{api}/{line}/report",new {paidOn=A5Date,tracking=line.ToString()});
        Assert.Equal(HttpStatusCode.NotFound,(await Report(hiddenId)).StatusCode);
        foreach(var line in ids) (await Report(line)).EnsureSuccessStatusCode();
        var exact = await client.PostAsJsonAsync(api+"/query?orderId="+id, new { searchMode="exact", search="گیرنده آزمون 1" });
        var one = await exact.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(1,one.GetProperty("total").GetInt32());
        Assert.Equal(details.GetProperty("outputPolicy").GetString(),one.GetProperty("outputPolicy").GetString());
        var header=Assert.Single((await Query()).GetProperty("items").EnumerateArray());
        Assert.Equal(5500m,header.GetProperty("paid").GetDecimal());
        Assert.Equal(0m,header.GetProperty("confirmed").GetDecimal());
        Task<HttpResponseMessage> Confirm(Guid line) => client.PostAsync($"{api}/{line}/confirm",null);
        Assert.Equal(HttpStatusCode.Forbidden,(await Confirm(ids[0])).StatusCode);
        client.DefaultRequestHeaders.Authorization=adminToken;
        var confirmations=await Task.WhenAll(Confirm(ids[0]),Confirm(ids[0]));
        Assert.Single(confirmations,r=>r.StatusCode==HttpStatusCode.NoContent);
        Assert.Single(confirmations,r=>r.StatusCode==HttpStatusCode.Conflict);
        foreach(var line in ids.Skip(1)) (await Confirm(line)).EnsureSuccessStatusCode();
        client.DefaultRequestHeaders.Authorization=clerkToken;
        header=Assert.Single((await Query()).GetProperty("items").EnumerateArray());
        Assert.Equal(5500m,header.GetProperty("confirmed").GetDecimal());
        Assert.Equal(0m,header.GetProperty("remaining").GetDecimal());
        Assert.Equal(500m,await Due());
        var privacy=api+"/"+center.Id+"/privacy";
        Task<HttpResponseMessage> Share(bool share,string reference)=>client.PutAsJsonAsync(privacy,new{share,reference});
        Assert.Equal(HttpStatusCode.Forbidden,(await Share(true,"contract")).StatusCode);
        center.ManagerPersonId=clerk.PersonId;
        db.Add(new UserPermission{UserId=clerk.Id,PermissionKey="center.approve",IsGranted=true});
        await db.SaveChangesAsync();
        Assert.Equal(HttpStatusCode.BadRequest,(await Share(true," ")).StatusCode);
        (await Share(true,"contract-1")).EnsureSuccessStatusCode();
        client.DefaultRequestHeaders.Authorization=adminToken;
        Assert.Contains("A5 Customer",await client.GetStringAsync("/api/system-lookups/persons?q=A5"));
        Assert.Equal(HttpStatusCode.Forbidden,(await Share(true,"contract")).StatusCode);
        var shared=await client.PostAsJsonAsync("/api/sales/query",new{page=1,pageSize=20});
        var sharedPolicy=(await shared.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("outputPolicy").GetString();
        client.DefaultRequestHeaders.Authorization=clerkToken;
        (await Share(false,"revoked")).EnsureSuccessStatusCode();
        client.DefaultRequestHeaders.Authorization=adminToken;
        Assert.Equal(HttpStatusCode.Forbidden,(await client.PostAsJsonAsync("/api/sales/query",
            new{outputIds=new[]{f.Sale.Id},outputPolicy=sharedPolicy})).StatusCode);
        client.DefaultRequestHeaders.Authorization=clerkToken;
        Assert.Equal(2,await db.AuditLogs.CountAsync(a=>a.Action=="CustomerIdentityConsent"));
        var transfer=Guid.NewGuid();
        var main=TreasuryAccount.DefaultCashboxId;
        Task<HttpResponseMessage> MoveFunds(Guid key,Guid from,Guid to)=>client.PostAsJsonAsync(api+"/transfer/"+key,
            new{centerId=center.Id,source=from,destination=to,amount=100,paidOn=A5Date,tracking=key.ToString()});
        (await MoveFunds(transfer,cash.Id,main)).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.Conflict,(await MoveFunds(transfer,cash.Id,main)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict,(await Confirm(transfer)).StatusCode);
        client.DefaultRequestHeaders.Authorization=adminToken;
        Assert.DoesNotContain("A5 Customer",await client.GetStringAsync("/api/system-lookups/persons?q=A5"));
        (await Confirm(transfer)).EnsureSuccessStatusCode();
        Assert.Equal(400m,await Due());
        async Task<decimal> Fund(Guid account) {
            var r=await client.PostAsJsonAsync("/api/finance/treasury/accounts/"+account+"/movements",new{page=1,pageSize=20});
            Assert.True(r.IsSuccessStatusCode,await r.Content.ReadAsStringAsync());
            return (await r.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray().Sum(x=>x.GetProperty("amount").GetDecimal());
        }
        Assert.Equal(5900m,await Fund(cash.Id));
        Assert.Equal(100m,await Fund(main));
        var back=Guid.NewGuid();
        var competing=Guid.NewGuid();
        (await MoveFunds(competing,main,cash.Id)).EnsureSuccessStatusCode();
        (await MoveFunds(back,main,cash.Id)).EnsureSuccessStatusCode();
        client.DefaultRequestHeaders.Authorization=clerkToken;
        var competingResults=await Task.WhenAll(Confirm(back),Confirm(competing));
        Assert.Single(competingResults,r=>r.IsSuccessStatusCode);
        var insufficient=Assert.Single(competingResults,r=>r.StatusCode==HttpStatusCode.Conflict);
        Assert.Contains("INSUFFICIENT_CASH",await insufficient.Content.ReadAsStringAsync());
        if(!competingResults[0].IsSuccessStatusCode) (back,competing)=(competing,back);
        Assert.Equal(500m,await Due());
        Task<HttpResponseMessage> Undo(Guid key)=>client.PostAsJsonAsync(api+"/"+key+"/reverse",new{reason="refund"});
        client.DefaultRequestHeaders.Authorization=adminToken;
        (await Undo(transfer)).EnsureSuccessStatusCode();
        client.DefaultRequestHeaders.Authorization=clerkToken;
        var spent=await Undo(transfer);
        Assert.Equal(HttpStatusCode.Conflict,spent.StatusCode);
        Assert.Contains("INSUFFICIENT_CASH",await spent.Content.ReadAsStringAsync());
        Assert.Equal(500m,await Due());
        (await Undo(competing)).EnsureSuccessStatusCode();
        (await Undo(back)).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.Conflict,(await Undo(back)).StatusCode);
        client.DefaultRequestHeaders.Authorization=adminToken;
        (await Undo(back)).EnsureSuccessStatusCode();
        Assert.Equal(400m,await Due());
        (await Undo(competing)).EnsureSuccessStatusCode();
        Assert.Equal(100m,await Fund(main));
        client.DefaultRequestHeaders.Authorization=clerkToken;
        (await Undo(transfer)).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.Conflict,(await Undo(transfer)).StatusCode);
        Assert.Equal(500m,await Due());
        db.Remove(await db.Set<UserPermission>().SingleAsync(p=>p.UserId==clerk.Id && p.PermissionKey=="center.approve"));
        var person = new Person {PersonCode="NEW-PARTY",DisplayName="New party"};
        db.Add(person);
        await db.SaveChangesAsync();
        center.SettlementPersonId=person.Id;
        var blocked=await Assert.ThrowsAsync<DbUpdateException>(()=>db.SaveChangesAsync());
        Assert.Contains("Settlement party", blocked.InnerException!.Message);
        await db.Entry(center).ReloadAsync();
        Assert.Equal(500m,await Due());
        var cashDoc=await responseCash.Content.ReadFromJsonAsync<JsonElement>();
        client.DefaultRequestHeaders.Authorization=adminToken;
        Assert.Equal(HttpStatusCode.NotFound,(await client.GetAsync(ReceiptApi+"/"+cashDoc.GetProperty("id").GetGuid())).StatusCode);
        Assert.False((await client.GetAsync("/api/sales/"+f.Sale.Id+"/signed-invoice")).IsSuccessStatusCode);
        client.DefaultRequestHeaders.Authorization=clerkToken;
        var reverse=ReceiptApi+"/"+cashDoc.GetProperty("id").GetGuid()+"/reversal";
        var input=new {rowVersion=cashDoc.GetProperty("rowVersion").GetString(), reason="center test"};
        client.DefaultRequestHeaders.Authorization=adminToken;
        Assert.Equal(HttpStatusCode.Forbidden,(await client.PostAsJsonAsync(reverse,input)).StatusCode);
        client.DefaultRequestHeaders.Authorization=clerkToken;
        (await client.PostAsJsonAsync(reverse,input)).EnsureSuccessStatusCode();
        Assert.Equal(-5500m,await Due());
        var original=await new YarnTrade.Api.Services.PersonAccountService(db).GetBalanceAsync(f.Sale.CustomerId);
        var cheque=await client.PostAsJsonAsync(ReceiptApi,new { requestId=Guid.NewGuid(),customerId=f.Sale.CustomerId,
            salesCenterId=center.Id,documentDate=f.Sale.SaleDate,lines=new[]{new {method="Check",amountIRR=800,
            treasuryAccountId=cash.Id,checkNumber="CENT-800",bankName="Test Bank",dueDate=f.Sale.SaleDate.AddDays(10)}} });
        Assert.True(cheque.IsSuccessStatusCode,await cheque.Content.ReadAsStringAsync());
        var checkId=(await cheque.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("lines")[0].GetProperty("checkId").GetGuid();
        async Task<HttpResponseMessage> Move(CheckStatus? state=null) {
            var token=await db.Checks.Where(x=>x.Id==checkId).Select(x=>x.RowVersion).SingleAsync();
            return await client.PostAsJsonAsync(A4Version($"/api/finance/checks/{checkId}/"+(state==null?"handover":"transition"),token),new {toStatus=state});
        }
        (await Move(CheckStatus.InCashbox)).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.Forbidden,(await Move(CheckStatus.TransferredToThirdParty)).StatusCode);
        (await Move()).EnsureSuccessStatusCode();
        Assert.Equal(-4700m,await Due());
        client.DefaultRequestHeaders.Authorization=adminToken;
        (await Move()).EnsureSuccessStatusCode();
        using var reportChecks=await client.PostAsJsonAsync("/api/reports/checks/circulation/query",new{page=1,pageSize=20});
        var json=await reportChecks.Content.ReadAsStringAsync();
        Assert.True(reportChecks.IsSuccessStatusCode,json);
        Assert.Contains(customerLink.AnonymousCode.ToString(),json,StringComparison.OrdinalIgnoreCase);
        var dueChecks=await client.GetStringAsync("/api/reports/checks-due?through=2027-01-01");
        Assert.Contains(customerLink.AnonymousCode.ToString(),dueChecks,StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("CENT-800",dueChecks);
        Assert.DoesNotContain(f.Sale.CustomerId.ToString(),dueChecks);
        Assert.DoesNotContain("A5 Customer",dueChecks);
        Assert.DoesNotContain("CENT-800",json);
        Assert.DoesNotContain("A5 Customer",json);
        Assert.Contains("Company",json);
        Assert.Equal(HttpStatusCode.Conflict,(await Move()).StatusCode);
        Assert.Equal(-5500m,await Due());
        (await Move(CheckStatus.Deposited)).EnsureSuccessStatusCode();
        (await Move(CheckStatus.Bounced)).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.Conflict,(await Move(CheckStatus.Bounced)).StatusCode);
        Assert.Equal(original,await new YarnTrade.Api.Services.PersonAccountService(db).GetBalanceAsync(f.Sale.CustomerId));
        Assert.Equal(-4700m,await Due());
        var risk=await client.GetStringAsync(api+"/customers/"+center.Id+"/"+customerLink.AnonymousCode);
        Assert.DoesNotContain("A5 Customer",risk);
        Assert.DoesNotContain(f.Sale.CustomerId.ToString(),risk);
        Assert.Equal(800m,JsonDocument.Parse(risk).RootElement.GetProperty("bouncedIRR").GetDecimal());
        var party=await client.GetFromJsonAsync<JsonElement[]>(api+"/party/"+center.SettlementPersonId);
        Assert.Equal(-4700m,Assert.Single(party!).GetProperty("dueIRR").GetDecimal());
        client.DefaultRequestHeaders.Authorization=clerkToken;
        const string pay="/api/finance/payments";
        var documentId=Guid.NewGuid();
        var approval=new {documentId,centerId=center.Id,recipientId=person.Id,amountIRR=125};
        Task<HttpResponseMessage> Spend(Guid recipient,int amount) => client.PostAsJsonAsync(pay,new {
            requestId=documentId,personId=recipient,date=f.Sale.SaleDate,salesCenterId=center.Id,
            lines=new[]{new {method="Cash",amountIRR=amount,treasuryAccountId=cash.Id}} });
        Assert.Equal(HttpStatusCode.Forbidden,(await Spend(person.Id,125)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden,(await client.PostAsJsonAsync(pay+"/center-approval",approval)).StatusCode);
        client.DefaultRequestHeaders.Authorization=adminToken;
        (await client.PostAsJsonAsync(pay+"/center-approval",approval)).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.Forbidden,(await Spend(person.Id,125)).StatusCode);
        client.DefaultRequestHeaders.Authorization=clerkToken;
        Assert.Equal(HttpStatusCode.Forbidden,(await Spend(contractor.Id,125)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden,(await Spend(person.Id,126)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict,(await Spend(person.Id,125)).StatusCode);
        requestId=Guid.NewGuid();
        (await Collect(center.Id,cash.Id)).EnsureSuccessStatusCode();
        var executions=await Task.WhenAll(Spend(person.Id,125),Spend(person.Id,125));
        foreach(var r in executions) Assert.True(r.IsSuccessStatusCode,await r.Content.ReadAsStringAsync());
        Assert.Equal(1,await db.MoneyDocumentLines.CountAsync(l=>l.MoneyDocumentId==documentId));
        client.DefaultRequestHeaders.Authorization=adminToken;
        await db.Sales.Where(s=>s.Id==f.Sale.Id).ExecuteUpdateAsync(set=>set.SetProperty(s=>s.Status,DocumentStatus.Posted));
        db.InventoryMovements.Add(new InventoryMovement{WarehouseId=f.Sale.WarehouseId,YarnItemId=f.Sale.Items[0].YarnItemId,
            Quantity=-1,MovementType=MovementType.SaleIssue,SourceDocumentType=nameof(Sale),SourceDocumentId=f.Sale.Id,
            SaleItemId=f.Sale.Items[0].Id,Notes="A5 Customer"});
        await db.SaveChangesAsync();
        foreach(var route in new[]{"yarn-transactions","partnership"})
        {
            var report=await client.GetStringAsync("/api/reports/"+route);
            Assert.Contains(customerLink.AnonymousCode.ToString(),report,StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain(f.Sale.CustomerId.ToString(),report);
            Assert.DoesNotContain("A5 Customer",report);
        }
        Assert.Equal(HttpStatusCode.NotFound,(await client.GetAsync("/api/reports/yarn-transactions?personId="+f.Sale.CustomerId)).StatusCode);
        client.DefaultRequestHeaders.Authorization=clerkToken;
        db.Remove(membership);
        await db.SaveChangesAsync();
        Assert.Equal(HttpStatusCode.Forbidden,(await client.GetAsync(balance)).StatusCode);
        using var export=await client.PostAsJsonAsync(api+"/query?orderId="+id,new { outputIds=ids,outputPolicy=details.GetProperty("outputPolicy").GetString() });
        Assert.Equal(HttpStatusCode.Forbidden,export.StatusCode);
        Assert.Equal(0,(await Query()).GetProperty("total").GetInt32());
    }
}
