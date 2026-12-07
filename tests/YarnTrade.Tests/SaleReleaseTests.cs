using System.Net;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;

namespace YarnTrade.Tests;

public sealed partial class SecurityBaselineTests
{
    [Fact]
    public async Task Sale_entry_view_returns_the_saved_lines_and_release_in_one_read()
    {
        await using var fixture = await A5Create(credit:false, schedules:false, role:"Administrator");
        await using var db = fixture.Sql.Context();
        db.SaleWarehouseReleases.Add(new SaleWarehouseRelease {SaleId=fixture.Sale.Id});
        await db.SaveChangesAsync();
        var client = fixture.Host.Client;
        var response = await client.GetFromJsonAsync<System.Text.Json.JsonElement>(
            "/api/sales/entry-view?direction=select&anchor=" + fixture.Sale.Id);
        var document = response.GetProperty("document");
        Assert.Equal(fixture.Sale.Id, document.GetProperty("id").GetGuid());
        Assert.Equal("Requested", document.GetProperty("release").GetProperty("stage").GetString());
        var line = Assert.Single(document.GetProperty("items").EnumerateArray());
        Assert.Equal(fixture.Sale.Items[0].Quantity, line.GetProperty("quantity").GetDecimal());
        Assert.Equal("A5-Y", line.GetProperty("code").GetString());
        var quantities = new decimal[] { 4, 1, 3 };
        var sale = new Sale
        {
            SaleNumber="LINE-ORDER", SaleDate=fixture.Sale.SaleDate, CustomerId=fixture.Sale.CustomerId,
            WarehouseId=fixture.Sale.WarehouseId, SellerId=fixture.Sale.SellerId,
            Items=quantities.Select(q => new SaleItem { YarnItemId=fixture.Sale.Items[0].YarnItemId, Quantity=q }).ToList()
        };
        using var created=await client.PostAsJsonAsync("/api/sales",sale);
        created.EnsureSuccessStatusCode();
        var ordered=await client.GetFromJsonAsync<System.Text.Json.JsonElement>("/api/sales/entry-view?direction=last");
        var latest=ordered.GetProperty("document");
        Assert.Equal("LINE-ORDER",latest.GetProperty("saleNumber").GetString());
        Assert.Equal(quantities,latest.GetProperty("items").EnumerateArray().Select(i=>i.GetProperty("quantity").GetDecimal()));
        var missing = await client.GetFromJsonAsync<System.Text.Json.JsonElement>(
            "/api/sales/entry-view?direction=select&anchor=" + Guid.NewGuid());
        Assert.Equal(System.Text.Json.JsonValueKind.Null, missing.GetProperty("document").ValueKind);
    }

    [Fact]
    public async Task Provisional_dispatch_is_valued_at_final_invoice_date_and_reverses_original_stock_cost()
    {
        await using var f=await A5Create(credit:false,schedules:false,role:"Administrator");
        var finalDate=A5Date.AddDays(1);
        await using(var db=f.Sql.Context())
        {
            db.SaleWarehouseReleases.Add(new SaleWarehouseRelease{SaleId=f.Sale.Id});
            db.ExchangeRates.Add(new ExchangeRate{RateDate=finalDate,FromCurrency=Currency.USD,ToCurrency=Currency.IRR,Rate=140,IsFinal=true});
            (await db.SaleItems.SingleAsync(i=>i.SaleId==f.Sale.Id)).PriceProvisional=true;
            await db.SaveChangesAsync();
        }
        var client=f.Host.Client;
        var path="/api/sales/"+f.Sale.Id;
        async Task<Sale> Read()=> (await client.GetFromJsonAsync<Sale>(path))!;
        async Task<HttpResponseMessage> Post(string action,DateOnly date)=>await client.PostAsJsonAsync(path+action,new{date,rowVersion=(await Read()).RowVersion});
        foreach(var step in new[]{"prepare","approve","issue"})
        {
            using var response=await Post("/release/"+step,A5Date);
            response.EnsureSuccessStatusCode();
        }
        using(var early=await Post("/invoice-from-release",finalDate))Assert.Equal(HttpStatusCode.Conflict,early.StatusCode);
        var pending=await Read();
        using(var price=await client.PutAsJsonAsync(path+"/price",new{lineId=pending.Items.Single().Id,unitPriceIRR=1200,rowVersion=pending.RowVersion}))price.EnsureSuccessStatusCode();
        using(var posted=await Post("/invoice-from-release",finalDate))posted.EnsureSuccessStatusCode();
        var invoice=await Read();
        Assert.Equal(finalDate,invoice.SaleDate);
        var item=Assert.Single(invoice.Items);
        Assert.Equal(140,item.ExchangeRateSnapshot);
        Assert.Equal(2400,item.CashTotalIRR);
        using(var reversal=await client.PostAsync(A4Version(path+"/reverse",invoice.RowVersion),null))reversal.EnsureSuccessStatusCode();
        await using var check=f.Sql.Context();
        var events=await check.InventoryMovements.Where(m=>m.SaleItemId==item.Id).ToListAsync();
        Assert.Equal(2,events.Count);
        Assert.Equal(0,events.Sum(m=>m.Quantity*m.UnitCostIRR));
        Assert.Equal(A5Date,(await check.SaleWarehouseReleases.SingleAsync()).PhysicalDate);
    }
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Outbound_and_invoice_issue_stock_exactly_once(bool together)
    {
        await using var f=await A5Create(credit:false,schedules:false,role:"Administrator");
        await using(var db=f.Sql.Context())
        {
            db.SaleWarehouseReleases.Add(new SaleWarehouseRelease{SaleId=f.Sale.Id});
            await db.SaveChangesAsync();
        }
        var client=f.Host.Client;
        var path="/api/sales/"+f.Sale.Id;
        async Task<Sale> Read()=> (await client.GetFromJsonAsync<Sale>(path))!;
        async Task<HttpResponseMessage> Advance(string stage,Sale current)=>await client.PostAsJsonAsync(path+"/release/"+stage,
            new {date=A5Date,rowVersion=Convert.ToBase64String(current.RowVersion),priceConfirmed=true});
        using(var early=await f.Post(new {})) Assert.Equal(HttpStatusCode.Conflict,early.StatusCode);
        foreach(var step in new[]{"prepare","approve"})
        {
            using var response=await Advance(step,await Read());
            response.EnsureSuccessStatusCode();
        }
        var approved=await Read();
        using(var dispatch=await Advance(together?"issue-and-post":"issue",approved))dispatch.EnsureSuccessStatusCode();
        using(var repeat=await Advance("issue",approved))Assert.Equal(HttpStatusCode.Conflict,repeat.StatusCode);
        if(!together)
        {
            var pending=await Read();Assert.Equal(DocumentStatus.Draft,pending.Status);
            using var posted=await client.PostAsJsonAsync(A4Version(path+"/post",pending.RowVersion),new {});
            posted.EnsureSuccessStatusCode();
        }
        await using var check=f.Sql.Context();
        Assert.Equal(DocumentStatus.Posted,(await Read()).Status);
        Assert.Equal(-2,await check.InventoryMovements.Where(m=>m.SourceDocumentId==f.Sale.Id).SumAsync(m=>m.Quantity));
        Assert.Equal(1,await check.InventoryMovements.CountAsync(m=>m.SourceDocumentId==f.Sale.Id));
        Assert.Equal(4,await check.InventoryLayers.SumAsync(l=>l.RemainingQuantity));
    }
}
