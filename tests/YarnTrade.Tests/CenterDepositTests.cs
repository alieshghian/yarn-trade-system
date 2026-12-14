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
    public async Task CenterDeposits_post_once_after_company_confirmation_and_do_not_cross_centers()
    {
        await using var f = await A5Create(credit:false,schedules:false,role:"Administrator");
        await using var db = f.Sql.Context();
        var client = f.Host.Client;
        const string api = "/api/finance/center-deposits";
        var company = await db.Users.SingleAsync(u=>u.Id==f.ActorId);
        company.BusinessAccess = BusinessAccess.AllCenters;
        var center = new SalesCenter { SettlementPersonId=f.Sale.CustomerId, Id=Guid.NewGuid(), Code="01", Name="First" };
        var other = new SalesCenter { SettlementPersonId=f.Sale.CustomerId, Id=Guid.NewGuid(), Code="02", Name="Other" };
        const string email = "center@example.test";
        await CreateUser(f.Host.App,email,"FinanceOperator");
        var clerk = await db.Users.SingleAsync(u=>u.Email==email);
        clerk.BusinessAccess=BusinessAccess.Centers;
        clerk.PersonId=f.Sale.CustomerId;
        var membership = new SalesCenterMember { UserId=clerk.Id, CenterId=center.Id };
        var cash = new TreasuryAccount { Code="CENTER1", Name="Center", Kind="Cashbox", CurrencyCode="IRR" };
        db.AddRange(center,other,membership,cash, new PersonRole { PersonId=f.Sale.CustomerId, Role="Customer" },
            new SalesCenterCustomer { CenterId=center.Id, CustomerId=f.Sale.CustomerId, ShowIdentity=true });
        db.Entry(cash).Property(x=>x.SalesCenterId).CurrentValue=center.Id;
        await db.SaveChangesAsync();
        f.Host.App.Configuration["DB09:Enabled"]="true";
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
        center.SettlementPersonId=null;
        await db.SaveChangesAsync();
        Assert.Equal(500m,await Due());
        var cashDoc=await responseCash.Content.ReadFromJsonAsync<JsonElement>();
        var reverse=ReceiptApi+"/"+cashDoc.GetProperty("id").GetGuid()+"/reversal";
        var input=new {rowVersion=cashDoc.GetProperty("rowVersion").GetString(), reason="center test"};
        client.DefaultRequestHeaders.Authorization=adminToken;
        Assert.Equal(HttpStatusCode.Forbidden,(await client.PostAsJsonAsync(reverse,input)).StatusCode);
        client.DefaultRequestHeaders.Authorization=clerkToken;
        (await client.PostAsJsonAsync(reverse,input)).EnsureSuccessStatusCode();
        Assert.Equal(-5500m,await Due());
        db.Remove(membership);
        await db.SaveChangesAsync();
        Assert.Equal(HttpStatusCode.Forbidden,(await client.GetAsync(balance)).StatusCode);
        using var export=await client.PostAsJsonAsync(api+"/query?orderId="+id,new { outputIds=ids,outputPolicy=details.GetProperty("outputPolicy").GetString() });
        Assert.Equal(HttpStatusCode.Forbidden,export.StatusCode);
        Assert.Equal(0,(await Query()).GetProperty("total").GetInt32());
    }
}
