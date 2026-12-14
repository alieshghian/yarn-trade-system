using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;

namespace YarnTrade.Tests;

public sealed partial class SecurityBaselineTests
{
    [Fact]
    public async Task DB09_aggregate_rejects_previous_export_when_a_warehouse_is_revoked_without_changing_row_id()
    {
        await using var fixture = await A5Create(credit: false, schedules: false, role: "Seller");
        await using var db = fixture.Sql.Context();
        var actor = await db.Users.SingleAsync(u => u.Id == fixture.ActorId);
        actor.BusinessAccess = BusinessAccess.Centers;
        actor.PersonId = fixture.Sale.CustomerId;
        var center = new SalesCenter { Id = Guid.NewGuid(), Code = "AG", Name = "Aggregate" };
        var extra = new Warehouse { Code = "AG2", NameFa = "دوم", NameEn = "Second" };
        var link = new SalesCenterWarehouse { CenterId = center.Id, WarehouseId = extra.Id };
        db.AddRange(center, extra, link,
            new SalesCenterMember { CenterId = center.Id, UserId = actor.Id },
            new SalesCenterWarehouse { CenterId = center.Id, WarehouseId = fixture.Sale.WarehouseId },
            new InventoryLayer { Id = Guid.Parse("ffffffff-ffff-ffff-ffff-ffffffffffff"),
                WarehouseId = extra.Id, YarnItemId = fixture.Sale.Items[0].YarnItemId,
                PurchaseInvoiceItemId = Guid.NewGuid(), ReceivedAtUtc = DateTime.UtcNow,
                OriginalQuantity = 4, RemainingQuantity = 4 });
        await db.SaveChangesAsync();
        fixture.Host.App.Configuration["DB09:Enabled"] = "true";
        const string url = "/api/reports/stock/warehouse-user/query";
        async Task<JsonElement> Read()
        {
            using var response = await fixture.Host.Client.PostAsJsonAsync(url, new { page = 1, pageSize = 10 });
            response.EnsureSuccessStatusCode();
            return await response.Content.ReadFromJsonAsync<JsonElement>();
        }
        var before = await Read();
        var row = Assert.Single(before.GetProperty("items").EnumerateArray());
        Assert.Equal(10m, row.GetProperty("quantity").GetDecimal());
        var ids = new[] { row.GetProperty("id").GetGuid() };
        async Task<HttpStatusCode> Verify(JsonElement page)
        {
            using var response = await fixture.Host.Client.PostAsJsonAsync(url,
                new { outputIds = ids, outputPolicy = page.GetProperty("outputPolicy").GetString() });
            return response.StatusCode;
        }
        Assert.Equal(HttpStatusCode.NoContent, await Verify(before));
        db.Remove(link);
        await db.SaveChangesAsync();
        var after = await Read();
        var remaining = Assert.Single(after.GetProperty("items").EnumerateArray());
        Assert.Equal(ids[0], remaining.GetProperty("id").GetGuid());
        Assert.Equal(6m, remaining.GetProperty("quantity").GetDecimal());
        Assert.Equal(HttpStatusCode.Forbidden, await Verify(before));
        Assert.Equal(HttpStatusCode.NoContent, await Verify(after));
    }

    [Fact]
    public async Task DB09_filters_before_reporting_and_rechecks_a_revoked_scope_on_the_same_session()
    {
        await using var host = await CreateApp(new() { ["DB09:Enabled"] = "true" });
        const string sellerEmail = "scope-seller@example.test";
        const string administrator = "scope-admin@example.test";
        await CreateUser(host.App, sellerEmail, "Seller");
        await CreateUser(host.App, administrator, "Administrator");
        Guid seller, saleA, saleB, hiddenSale, centerA, centerB, warehouse, buyer, hidden;
        using (var services = host.App.Services.CreateScope())
        {
            var db = services.ServiceProvider.GetRequiredService<AppDbContext>();
            var users = await db.Users.ToArrayAsync();
            var actor = Assert.Single(users, x => x.Email == sellerEmail);
            seller = actor.Id;
            warehouse = Guid.NewGuid();
            buyer = Guid.NewGuid();
            hidden = Guid.NewGuid();
            centerA = Guid.NewGuid();
            centerB = Guid.NewGuid();
            saleA = Guid.NewGuid();
            saleB = Guid.NewGuid();
            hiddenSale = Guid.NewGuid();
            var actorPerson = new Person { Id = Guid.NewGuid(), PersonCode = "DB-ACTOR", DisplayName = "DB Actor" };
            var otherSeller = new Person { Id = Guid.NewGuid(), PersonCode = "DB-OTHER", DisplayName = "DB Other" };
            actor.PersonId = actorPerson.Id;
            db.AddRange(actorPerson, otherSeller,
                new Person { Id = buyer, PersonCode = "DB-BUYER", DisplayName = "Shared buyer", Roles = [new() { Role = "Customer", Code = "BUYER" }] },
                new Person { Id = hidden, PersonCode = "DB-HIDDEN", DisplayName = "Hidden identity", Roles = [new() { Role = "Customer", Code = "HIDDEN" }] },
                new Warehouse { Id = warehouse, Code = "DB-W", NameFa = "W", NameEn = "W" },
                new SalesCenter { Id = centerA, Code = "A", Name = "A" },
                new SalesCenter { Id = centerB, Code = "B", Name = "B" });
            foreach (var center in new[] { centerA, centerB })
            {
                db.Add(new SalesCenterWarehouse { CenterId = center, WarehouseId = warehouse, CanSell = true });
                db.Add(new SalesCenterCustomer { CenterId = center, CustomerId = buyer, ShowIdentity = true });
            }
            db.Add(new SalesCenterCustomer { CenterId = centerA, CustomerId = hidden, ShowIdentity = false });
            db.AddRange(
                new Sale { Id = saleA, SaleNumber = "DB-SALE-A", SalesCenterId = centerA, WarehouseId = warehouse, SellerId = actorPerson.Id, CustomerId = buyer },
                new Sale { Id = saleB, SaleNumber = "DB-SALE-B", SalesCenterId = centerB, WarehouseId = warehouse, SellerId = otherSeller.Id, CustomerId = buyer },
                new Sale { Id = hiddenSale, SaleNumber = "DB-HIDDEN-A", SalesCenterId = centerA, WarehouseId = warehouse, SellerId = actorPerson.Id, CustomerId = hidden },
                new Sale { Id = Guid.NewGuid(), SaleNumber = "DB-UNASSIGNED", WarehouseId = warehouse, SellerId = actorPerson.Id, CustomerId = buyer });
            await db.SaveChangesAsync();
        }

        await SignIn(host, sellerEmail);
        var sellerToken = host.Client.DefaultRequestHeaders.Authorization;
        Assert.Equal(HttpStatusCode.Forbidden, (await host.Client.GetAsync("/api/sales")).StatusCode);
        await SignIn(host, administrator);
        var adminToken = host.Client.DefaultRequestHeaders.Authorization;
        var currentAdmin = await host.Client.GetFromJsonAsync<JsonElement>("/api/user-access");
        Assert.Equal(HttpStatusCode.Forbidden, (await host.Client.PutAsJsonAsync("/api/users/business-scope/" + currentAdmin.GetProperty("id").GetGuid(),
            new { access = 2, memberships = Array.Empty<object>() })).StatusCode);
        var scopeUrl = $"/api/users/business-scope/{seller}";
        var assignment = new { access = 1, memberships = new[] { new { centerId = centerA, viewTeam = false } } };
        Assert.Equal(HttpStatusCode.NoContent, (await host.Client.PutAsJsonAsync(scopeUrl, assignment)).StatusCode);

        host.Client.DefaultRequestHeaders.Authorization = sellerToken;
        Assert.Equal(HttpStatusCode.OK, (await host.Client.GetAsync($"/api/sales/{saleA}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await host.Client.GetAsync($"/api/sales/{saleB}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await host.Client.GetAsync($"/api/sales/{hiddenSale}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await host.Client.GetAsync($"/api/system-lookups/buyers/{hidden}")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await host.Client.GetAsync("/api/master-data/persons")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await host.Client.PutAsJsonAsync(scopeUrl, new { access = 2, memberships = Array.Empty<object>() })).StatusCode);
        using var listing = await host.Client.PostAsJsonAsync("/api/sales/query", new { page = 1, pageSize = 1 });
        Assert.Equal(HttpStatusCode.OK, listing.StatusCode);
        var page = await listing.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(1, page.GetProperty("total").GetInt32());
        Assert.Equal(saleA, page.GetProperty("items")[0].GetProperty("id").GetGuid());
        var outputPolicy = page.GetProperty("outputPolicy").GetString();
        Assert.Equal(HttpStatusCode.NoContent, (await host.Client.PostAsJsonAsync("/api/sales/query",
            new { outputIds = new[] { saleA }, outputPolicy })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await host.Client.PostAsJsonAsync("/api/sales/query",
            new { outputIds = new[] { saleA, hiddenSale }, outputPolicy })).StatusCode);
        var bypass = await host.Client.PostAsJsonAsync("/api/sales", new { saleNumber = "CROSS", salesCenterId = centerB,
            customerId = buyer, warehouseId = warehouse, sellerId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.Forbidden, bypass.StatusCode);

        host.Client.DefaultRequestHeaders.Authorization = adminToken;
        Assert.Equal(HttpStatusCode.NoContent, (await host.Client.PutAsJsonAsync(scopeUrl, new
        {
            access = 1, memberships = new[] { new { centerId = centerA, viewTeam = false }, new { centerId = centerB, viewTeam = true } }
        })).StatusCode);
        host.Client.DefaultRequestHeaders.Authorization = sellerToken;
        Assert.Equal(HttpStatusCode.OK, (await host.Client.GetAsync($"/api/sales/{saleB}")).StatusCode);
        var bothCenters = new { outputIds = new[] { saleA, saleB }, outputPolicy };
        Assert.Equal(HttpStatusCode.NoContent, (await host.Client.PostAsJsonAsync("/api/sales/query", bothCenters)).StatusCode);
        host.Client.DefaultRequestHeaders.Authorization = adminToken;
        Assert.Equal(HttpStatusCode.NoContent, (await host.Client.PutAsJsonAsync(scopeUrl, assignment)).StatusCode);
        host.Client.DefaultRequestHeaders.Authorization = sellerToken;
        Assert.Equal(HttpStatusCode.Forbidden, (await host.Client.PostAsJsonAsync("/api/sales/query", bothCenters)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await host.Client.GetAsync($"/api/sales/{saleB}/signed-invoice")).StatusCode);

        host.Client.DefaultRequestHeaders.Authorization = adminToken;
        Assert.Equal(HttpStatusCode.NoContent, (await host.Client.PutAsJsonAsync(scopeUrl, new { access = 0, memberships = Array.Empty<object>() })).StatusCode);
        host.Client.DefaultRequestHeaders.Authorization = sellerToken;
        Assert.Equal(HttpStatusCode.Forbidden, (await host.Client.GetAsync($"/api/sales/{saleA}")).StatusCode);
    }

    [Fact]
    public async Task DB09_partner_ledger_limits_contract_and_omits_identity_and_document_fields()
    {
        await using var host = await CreateApp(new() { ["DB09:Enabled"] = "true" });
        const string email = "scope-partner@example.test";
        await CreateUser(host.App, email, "Partner");
        var partnerId = Guid.NewGuid();
        var otherId = Guid.NewGuid();
        using (var services = host.App.Services.CreateScope())
        {
            var db = services.ServiceProvider.GetRequiredService<AppDbContext>();
            var actor = await db.Users.SingleAsync(x => x.Email == email);
            actor.BusinessAccess = BusinessAccess.Partner;
            actor.PersonId = partnerId;
            var contract = Contract(partnerId, "DB09-Partner");
            var other = Contract(otherId, "DB09-Unrelated");
            var sale = new Sale { Id = Guid.NewGuid(), SaleNumber = "DB09-OWN", BusinessContractVersionId = contract.Id };
            var hidden = new Sale { Id = Guid.NewGuid(), SaleNumber = "DB09-HIDDEN", BusinessContractVersionId = other.Id };
            db.AddRange(new Person { Id = partnerId, PersonCode = "P-DB09", DisplayName = "Partner" },
                new Person { Id = otherId, PersonCode = "O-DB09", DisplayName = "Other" },
                contract, other, sale, hidden, Ledger(sale.Id, 15m), Ledger(hidden.Id, 99m));
            await db.SaveChangesAsync();
        }

        await SignIn(host, email);
        using var response = await host.Client.GetAsync($"/api/reports/partner-ledger/{partnerId}");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var ledger = await response.Content.ReadFromJsonAsync<JsonElement>();
        var entry = Assert.Single(ledger.GetProperty("rows").EnumerateArray());
        Assert.False(entry.TryGetProperty("descriptionFa", out _));
        Assert.False(entry.TryGetProperty("sourceDocumentId", out _));
        Assert.Equal(15m, ledger.GetProperty("totals").GetProperty("creditIRR").GetDecimal());
        Assert.Equal(HttpStatusCode.NotFound, (await host.Client.GetAsync($"/api/reports/partner-ledger/{otherId}")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await host.Client.GetAsync("/api/sales")).StatusCode);

        static BusinessContractVersion Contract(Guid person, string name) => new()
        {
            Id = Guid.NewGuid(), PartnerPersonId = person, ContractName = name, CostResponsibilitiesJson = "{}",
            PartnerEntitlementCreatedWhen = "Posting", CashSaleClaimPayableWhen = "Collection", CreditSaleClaimPayableWhen = "Collection"
        };
        PartnerLedgerEntry Ledger(Guid saleId, decimal credit) => new()
        {
            PartnerId = partnerId, IsPosted = true, EntryType = "Sale", SourceDocumentType = "Sale", SourceDocumentId = saleId,
            CreditIRR = credit, DescriptionFa = "customer identity", DescriptionEn = "customer identity"
        };
    }
}
