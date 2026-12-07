using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;

namespace YarnTrade.Tests;

public sealed partial class SecurityBaselineTests
{
    [Fact]
    public async Task Dispatch_order_is_independent_and_preparation_checks_each_line_and_restarts_the_release_year()
    {
        await using var fixture = await A5Create(credit:false, schedules:false, role:"Administrator");
        var client = fixture.Host.Client;
        var customer = fixture.Sale.CustomerId;
        var yarn = fixture.Sale.Items[0].YarnItemId;
        var color = new YarnColor { YarnId = yarn, Value = "1400", NormalizedValue = "1400" };
        await using var db = fixture.Sql.Context();
        db.Add(new PersonRole { PersonId=customer, Role="Customer" });
        db.Add(color);
        await db.SaveChangesAsync();
        using var tolerance = await client.PutAsJsonAsync("/api/dispatch-orders/tolerance", new { percent=5m });
        tolerance.EnsureSuccessStatusCode();

        async Task<JsonElement> Create(Guid id, DateOnly date, bool allowImmediateIssue)
        {
            var input = new { id, customerId=customer,date,allowImmediateIssue,
                items=new[] { new { yarnId=yarn,colorId=color.Id,netKg=20m } } };
            using var response = await client.PostAsJsonAsync("/api/dispatch-orders",input);
            Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
            return await response.Content.ReadFromJsonAsync<JsonElement>();
        }
        async Task<HttpResponseMessage> Prepare(Guid id, DateOnly date, decimal weight)
        {
            var record=await client.GetFromJsonAsync<JsonElement>("/api/dispatch-orders/"+id);
            return await client.PostAsJsonAsync($"/api/dispatch-orders/{id}/prepare",new {
                date,rowVersion=record.GetProperty("header").GetProperty("rowVersion").GetString(),
                items=new[] { new {orderLineNumber=1,warehouseId=fixture.Sale.WarehouseId,packages=1,netKg=weight} }
            });
        }

        var calendar=new System.Globalization.PersianCalendar();
        var firstDate=DateOnly.FromDateTime(calendar.ToDateTime(1403,1,1,0,0,0,0));
        var secondDate=DateOnly.FromDateTime(calendar.ToDateTime(1404,1,1,0,0,0,0));
        var firstId=Guid.NewGuid();
        var first=await Create(firstId,firstDate,false);
        var retried=await Create(firstId,firstDate,false);
        Assert.Equal(first.GetProperty("number").GetString(),retried.GetProperty("number").GetString());
        using var search = await client.PostAsJsonAsync("/api/dispatch-orders/query", new {
            search=first.GetProperty("number").GetString(), searchMode="contains", page=1, pageSize=25
        });
        Assert.True(search.IsSuccessStatusCode, await search.Content.ReadAsStringAsync());
        var matches=await search.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(firstId,Assert.Single(matches.GetProperty("items").EnumerateArray()).GetProperty("id").GetGuid());
        var inbox=await client.GetFromJsonAsync<JsonElement>("/api/work-items");
        Assert.Contains(inbox.EnumerateArray(),t=>t.GetProperty("entityId").GetGuid()==firstId);
        const string warehouseUser="dispatch-warehouse@example.test";
        await CreateUser(fixture.Host.App,warehouseUser,"WarehouseOperator");
        await SignIn(fixture.Host,warehouseUser);
        using(var tooHeavy=await Prepare(firstId,firstDate,21.000001m))Assert.Equal(HttpStatusCode.BadRequest,tooHeavy.StatusCode);
        using var prepared=await Prepare(firstId,firstDate,21m);
        Assert.True(prepared.IsSuccessStatusCode,await prepared.Content.ReadAsStringAsync());
        var firstRelease=await prepared.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("10001H03",firstRelease.GetProperty("releaseNumber").GetString());
        Assert.Equal("SalesApproval",firstRelease.GetProperty("stage").GetString());
        using var prepRetry = await Prepare(firstId,firstDate,21m);
        prepRetry.EnsureSuccessStatusCode();
        Assert.Equal("10001H03",(await prepRetry.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("releaseNumber").GetString());
        using var divergentRetry = await Prepare(firstId,firstDate,20m);
        Assert.Equal(HttpStatusCode.Conflict,divergentRetry.StatusCode);
        var read=await client.GetFromJsonAsync<JsonElement>("/api/dispatch-orders/"+firstId);
        Assert.Equal(firstDate,read.GetProperty("header").GetProperty("releaseDate").Deserialize<DateOnly>());
        var picked=Assert.Single(read.GetProperty("picked").EnumerateArray());
        Assert.Equal(21m,picked.GetProperty("netKg").GetDecimal());
        Assert.Equal(fixture.Sale.WarehouseId,picked.GetProperty("warehouseId").GetGuid());
        var source = read.GetProperty("invoiceSource");
        Assert.Equal("10001S03", source.GetProperty("invoiceNumber").GetString());
        Assert.Equal("10001H03", source.GetProperty("releaseNumber").GetString());
        Assert.Equal(first.GetProperty("number").GetString(), source.GetProperty("orderNumber").GetString());
        Assert.Equal(customer, source.GetProperty("customerId").GetGuid());
        Assert.Equal(21m, Assert.Single(source.GetProperty("lines").EnumerateArray()).GetProperty("netKg").GetDecimal());
        await SignIn(fixture.Host,A5Email);
        using var approval=await client.PostAsJsonAsync($"/api/dispatch-orders/{firstId}/approve",new {
            rowVersion=read.GetProperty("header").GetProperty("rowVersion").GetString()
        });
        approval.EnsureSuccessStatusCode();

        var secondId=Guid.NewGuid();
        await Create(secondId,secondDate,true);
        using var nextYear=await Prepare(secondId,secondDate,19m);
        Assert.True(nextYear.IsSuccessStatusCode,await nextYear.Content.ReadAsStringAsync());
        var release=await nextYear.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("10001H04",release.GetProperty("releaseNumber").GetString());
        Assert.Equal("ReadyToIssue",release.GetProperty("stage").GetString());

        var otherWarehouse = new Warehouse { Code = "DISPATCH-SECOND", NameFa = "انبار دوم", NameEn = "Second warehouse" };
        var otherColor = new YarnColor { YarnId = yarn, Value = "1900", NormalizedValue = "1900" };
        db.AddRange(otherWarehouse, otherColor);
        await db.SaveChangesAsync();
        var groupedId = Guid.NewGuid();
        var groupedRoute = "/api/dispatch-orders/" + groupedId;
        using var created = await client.PostAsJsonAsync("/api/dispatch-orders", new
        {
            id = groupedId, customerId = customer, date = secondDate, allowImmediateIssue = true,
            items = new[] { new { yarnId = yarn, colorId = color.Id, netKg = 20m },
                new { yarnId = yarn, colorId = color.Id, netKg = 6m }, new { yarnId = yarn, colorId = otherColor.Id, netKg = 4m } }
        });
        Assert.True(created.IsSuccessStatusCode, await created.Content.ReadAsStringAsync());
        var groupedOrder = await client.GetFromJsonAsync<JsonElement>(groupedRoute);
        Assert.Equal(JsonValueKind.Null, groupedOrder.GetProperty("invoiceSource").ValueKind);
        using var groupedPrep = await client.PostAsJsonAsync(groupedRoute + "/prepare", new
        {
            date = secondDate, rowVersion = groupedOrder.GetProperty("header").GetProperty("rowVersion").GetString(),
            items = new[] { new { orderLineNumber=1, warehouseId=fixture.Sale.WarehouseId, packages=2, netKg=9m },
                new { orderLineNumber=1, warehouseId=otherWarehouse.Id, packages=3, netKg=11m },
                new { orderLineNumber=2, warehouseId=otherWarehouse.Id, packages=1, netKg=6m },
                new { orderLineNumber=3, warehouseId=fixture.Sale.WarehouseId, packages=1, netKg=4m } }
        });
        Assert.True(groupedPrep.IsSuccessStatusCode, await groupedPrep.Content.ReadAsStringAsync());
        var groupedDetail = await client.GetFromJsonAsync<JsonElement>(groupedRoute);
        var groupedSource = groupedDetail.GetProperty("invoiceSource");
        Assert.Equal("10002S04", groupedSource.GetProperty("invoiceNumber").GetString());
        var lines = groupedSource.GetProperty("lines").EnumerateArray().ToArray();
        Assert.Equal(2, lines.Length);
        Assert.Equal(color.Id, lines[0].GetProperty("colorId").GetGuid());
        Assert.Equal(26m, lines[0].GetProperty("netKg").GetDecimal());
        Assert.Equal(6, lines[0].GetProperty("packages").GetInt64());
        var sources = lines[0].GetProperty("picks").EnumerateArray().Select(pick => pick.GetProperty("warehouseId").GetGuid()).Distinct();
        Assert.Equal(new[] { fixture.Sale.WarehouseId, otherWarehouse.Id }, sources);
        Assert.Equal(otherColor.Id, lines[1].GetProperty("colorId").GetGuid());
        Assert.Equal(4m, lines[1].GetProperty("netKg").GetDecimal());
        const string unrelatedSeller = "dispatch-unrelated-sales@example.test";
        await CreateUser(fixture.Host.App, unrelatedSeller, "SalesOperator");
        await SignIn(fixture.Host, unrelatedSeller);
        using var hidden = await client.GetAsync(groupedRoute);
        Assert.Equal(HttpStatusCode.NotFound, hidden.StatusCode);
        Assert.Equal(1,await db.Sales.CountAsync());
        Assert.False(await db.InventoryMovements.AnyAsync());
    }
}
