using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;

namespace YarnTrade.Tests;

public sealed partial class SecurityBaselineTests
{
    [Fact]
    public async Task CustomerReceiptWorkflow_treasury_reuses_company_identity_and_routes_receipts()
    {
        await using var fixture = await A5Create(role: "Administrator");
        await using var db = fixture.Sql.Context();
        var customerId = fixture.Sale.CustomerId;
        db.Add(new PersonRole { PersonId = customerId, Role = "Customer" });
        await db.SaveChangesAsync();
        var client = fixture.Host.Client;
        const string treasury = "/api/finance/treasury";
        var first = new { code = "101", name = "عملیاتی", kind = "Bank", currencyCode = "IRR",
            bankName = "بانک سپه", branchName = "مرکزی", accountNumber = "12345",
            bankAccountType = "Current", ownerType = "Company", ownerName = "شرکت آزمایشی", ownerIdentifier = "۱۲۳۴۵۶۷۸۹۰۱۲" };
        async Task<JsonElement> Create<T>(T account)
        {
            using var response = await client.PostAsJsonAsync(treasury + "/accounts", account);
            Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
            return await response.Content.ReadFromJsonAsync<JsonElement>();
        }
        var bank = await Create(first);
        var bankId = bank.GetProperty("id").GetGuid();
        var second = await Create(first with { code = "102", accountNumber = "67890", ownerName = "", ownerIdentifier = "" });
        Assert.Equal("123456789012", second.GetProperty("ownerIdentifier").GetString());
        Assert.Equal(first.ownerName, second.GetProperty("ownerName").GetString());
        using var changed = await client.PostAsJsonAsync(treasury + "/accounts",
            first with { code = "103", accountNumber = "98765", ownerIdentifier = "66666666666" });
        Assert.Equal(HttpStatusCode.Conflict, changed.StatusCode);
        var company = await client.GetFromJsonAsync<JsonElement>(treasury + "/company");
        Assert.Equal("123456789012", company.GetProperty("identifier").GetString());
        var cashbox = await Create(new { code = "104", name = "صندوق دوم", kind = "Cashbox", currencyCode = "IRR" });
        var cashboxId = cashbox.GetProperty("id").GetGuid();
        var multi = await Create(new { code = "105", name = "صندوق ریال و دلار", kind = "Cashbox", currencyCode = "IRR", cashboxCurrencies = "IRR,USD" });
        var every = await Create(new { code = "106", name = "صندوق همه ارزها", kind = "Cashbox", currencyCode = "IRR", cashboxCurrencies = "*" });
        using var none = await client.PostAsJsonAsync(treasury + "/accounts",
            new { code = "107", name = "صندوق خالی", kind = "Cashbox", currencyCode = "IRR", cashboxCurrencies = "" });
        Assert.Equal(HttpStatusCode.BadRequest, none.StatusCode);
        var usd = await client.GetFromJsonAsync<JsonElement>(treasury + "/lookup?kind=Cashbox&currency=USD");
        Assert.Equal(new[] { multi.GetProperty("id").GetGuid(), every.GetProperty("id").GetGuid() },
            usd.GetProperty("items").EnumerateArray().Select(x => x.GetProperty("id").GetGuid()));
        var bankDetails = await Create(first with { code = "108", accountNumber = "848434" });
        using var branch = await client.PutAsJsonAsync(treasury + "/accounts/" + bankDetails.GetProperty("id").GetGuid(),
            new { first.name, first.kind, first.currencyCode, first.bankName, first.branchName, first.bankAccountType,
                  first.ownerType, code = "108", accountNumber = "848434", branchCode = "۳۱۰", branchAddress = "خیابان آزادی",
                  rowVersion = bankDetails.GetProperty("rowVersion").GetString() });
        Assert.True(branch.IsSuccessStatusCode, await branch.Content.ReadAsStringAsync());
        var savedBranch = await branch.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("310", savedBranch.GetProperty("branchCode").GetString());
        Assert.Equal("خیابان آزادی", savedBranch.GetProperty("branchAddress").GetString());
        var defaults = await client.GetFromJsonAsync<JsonElement>(treasury + "/defaults/IRR");
        Assert.Equal(TreasuryAccount.DefaultCashboxId, defaults.GetProperty("cash").GetGuid());
        Assert.Equal(TreasuryAccount.DefaultCashboxId, defaults.GetProperty("cheque").GetGuid());
        using var update = await client.PutAsJsonAsync(treasury + "/defaults/IRR",
            new { cash = TreasuryAccount.DefaultCashboxId, cheque = cashboxId, bank = bankId });
        Assert.True(update.IsSuccessStatusCode, await update.Content.ReadAsStringAsync());
        using var receipt = await client.PostAsJsonAsync(ReceiptApi, new
        {
            customerId, requestId = Guid.NewGuid(), documentDate = fixture.Sale.SaleDate,
            lines = new object[] {
                new { method = "Cash", amountIRR = 2000 },
                new { method = "BankTransfer", amountIRR = 3000, trackingNumber = "TR-10" },
                new { method = "Check", amountIRR = 4000, checkNumber = "T7924", bankName = "بانک سپه", dueDate = fixture.Sale.SaleDate.AddDays(3) },
                new { method = "ThirdPartyBankTransfer", amountIRR = 5000, cashOrBankAccount = "45671", trackingNumber = "TR-11",
                    bankName = "بانک سپه", externalDepositRecipientName = "دریافت‌کنندهٔ مستقل", externalDepositRecipientNationalCode = "1234567890" }
            },
        });
        Assert.True(receipt.IsSuccessStatusCode, await receipt.Content.ReadAsStringAsync());
        var rows = await db.MoneyDocumentLines.AsNoTracking().OrderBy(row => row.LineNumber).ToArrayAsync();
        Assert.Equal(TreasuryAccount.DefaultCashboxId, rows[0].TreasuryAccountId);
        Assert.Equal(bankId, rows[1].TreasuryAccountId);
        Assert.Equal("12345", rows[1].CashOrBankAccount);
        Assert.Equal(first.branchName, rows[1].ReceiptBankBranch);
        Assert.Equal(cashboxId, rows[2].TreasuryAccountId);
        Assert.Equal(cashboxId, (await db.Checks.AsNoTracking().SingleAsync()).TreasuryCashboxId);
        Assert.Null(rows[3].TreasuryAccountId);
        Assert.Equal("1234567890", rows[3].ExternalDepositRecipientNationalCode);
        using var movement = await client.PostAsJsonAsync(treasury + $"/accounts/{bankId}/movements", new { page=1, pageSize=10 });
        Assert.True(movement.IsSuccessStatusCode, await movement.Content.ReadAsStringAsync());
        var report = await movement.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(3000, Assert.Single(report.GetProperty("items").EnumerateArray()).GetProperty("amount").GetDecimal());
        var actor = await db.Users.SingleAsync(u => u.Id == fixture.ActorId);
        actor.BusinessAccess = BusinessAccess.AllCenters;
        await db.SaveChangesAsync();
        fixture.Host.App.Configuration["DB09:Enabled"] = "true";
        var verify = new { outputIds = new[] { rows[1].Id }, outputPolicy = report.GetProperty("outputPolicy").GetString() };
        var url = treasury + $"/accounts/{bankId}/movements";
        Assert.Equal(HttpStatusCode.NoContent, (await client.PostAsJsonAsync(url, verify)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await client.PostAsJsonAsync(url,
            new { outputIds = new[] { rows[0].Id }, verify.outputPolicy })).StatusCode);
        actor.BusinessAccess = BusinessAccess.Centers;
        actor.PersonId = customerId;
        await db.SaveChangesAsync();
        Assert.Equal(HttpStatusCode.Forbidden, (await client.PostAsJsonAsync(url, verify)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync(ReceiptApi + "/" + rows[0].MoneyDocumentId)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await client.PostAsJsonAsync("/api/finance/payments/query", new { page = 1 })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await client.PostAsJsonAsync("/api/reports/checks/circulation/query", new { page = 1 })).StatusCode);
    }
}

