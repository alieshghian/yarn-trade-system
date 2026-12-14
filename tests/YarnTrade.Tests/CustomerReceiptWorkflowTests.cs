using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Services;

namespace YarnTrade.Tests;

public sealed partial class SecurityBaselineTests
{
    [Fact]
    public async Task CustomerReceiptWorkflow_third_party_deposit_tracks_destination_without_changing_the_customer()
    {
        await using var f = await A5Create(role: "Administrator");
        await using var db = f.Sql.Context();
        var customer = f.Sale.CustomerId;
        var recipient = new Person { PersonCode = "TEST-DEPOSIT-1", DisplayName = "مقصد آزمایشی" };
        db.AddRange(recipient, new PersonRole { PersonId = customer, Role = "Customer" });
        await db.SaveChangesAsync();
        var banks = await f.Host.Client.GetFromJsonAsync<string[]>(ReceiptApi + "/banks?q=" + Uri.EscapeDataString("سپه"));
        Assert.Contains("بانک سپه", banks!);
        var transfer = new { method = "ThirdPartyBankTransfer", amountIRR = 1200,
            cashOrBankAccount = "  حساب ۱۲  ", depositRecipientId = recipient.Id, trackingNumber = "TRACE-901",
            bankName = "بانک آزمون", branchName = "شعبه نمونه" };
        var request = new { customerId = customer, documentDate = f.Sale.SaleDate, requestId = Guid.NewGuid(), lines = new[] { transfer } };
        foreach (var invalid in new[] { transfer with { depositRecipientId = customer }, transfer with { depositRecipientId = Guid.NewGuid() },
            transfer with { cashOrBankAccount = " " }, transfer with { method = "BankTransfer" }, transfer with { bankName = "۲۳۴۱۴۱" } })
        {
            using var rejected = await f.Host.Client.PostAsJsonAsync(ReceiptApi, request with { lines = [invalid] });
            Assert.Equal(HttpStatusCode.BadRequest, rejected.StatusCode);
        }
        async Task<JsonElement> Send()
        {
            using var response = await f.Host.Client.PostAsJsonAsync(ReceiptApi, request);
            Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
            return await response.Content.ReadFromJsonAsync<JsonElement>();
        }
        var balancePath = $"{ReceiptApi}/customer-position?customerId={customer}&documentDate={f.Sale.SaleDate.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture)}";
        var before = await f.Host.Client.GetFromJsonAsync<JsonElement>(balancePath);
        var nextNumber = await f.Host.Client.GetFromJsonAsync<JsonElement>(ReceiptApi + "/next-number");
        Assert.Equal("D1001", nextNumber.GetProperty("number").GetString());
        using (var noReceipt = await f.Host.Client.GetAsync(ReceiptApi + "/latest"))
            Assert.Equal(HttpStatusCode.NoContent, noReceipt.StatusCode);
        var posted = await Task.WhenAll(Send(), Send());
        var databaseDoc = await db.MoneyDocuments.AsNoTracking().SingleAsync();
        Assert.Equal(customer, databaseDoc.PersonId);
        Assert.Equal(DocumentStatus.Posted, databaseDoc.Status);
        Assert.Equal(f.Sale.SaleDate, databaseDoc.DocumentDate);
        Assert.Equal(1200, databaseDoc.TotalIRR);
        var balanceService = new PersonAccountService(db);
        Assert.Equal(-1200, await balanceService.GetBalanceAsync(customer));
        Assert.Equal(-1200, await balanceService.GetBalanceAsync(customer, f.Sale.SaleDate));
        var after = await f.Host.Client.GetFromJsonAsync<JsonElement>(balancePath);
        Assert.Equal(long.Parse(before.GetProperty("balanceIRR").GetString()!) - 1200, long.Parse(after.GetProperty("balanceIRR").GetString()!));
        Assert.Equal(posted[0].GetProperty("id").GetGuid(), posted[1].GetProperty("id").GetGuid());
        var result = posted[0];
        Assert.Equal(customer, result.GetProperty("customerId").GetGuid());
        Assert.Equal(1200, result.GetProperty("bankIRR").GetDecimal());
        Assert.Equal(1200, result.GetProperty("thirdPartyBankIRR").GetDecimal());
        Assert.Equal(0, result.GetProperty("checkCount").GetInt32());
        Assert.Equal(0, result.GetProperty("weightedDays").GetDecimal());
        var line = Assert.Single(result.GetProperty("lines").EnumerateArray());
        Assert.Equal("ThirdPartyBankTransfer", line.GetProperty("method").GetString());
        Assert.Equal(recipient.Id, line.GetProperty("depositRecipientId").GetGuid());
        Assert.Equal("حساب ۱۲", line.GetProperty("cashOrBankAccount").GetString());
        Assert.Equal(JsonValueKind.Null, line.GetProperty("voucherNumber").ValueKind);
        Assert.Equal("بانک آزمون", line.GetProperty("bankName").GetString());
        Assert.Equal("شعبه نمونه", line.GetProperty("branchName").GetString());
        Assert.Equal("TRACE-901", line.GetProperty("trackingNumber").GetString());
        Assert.Equal("D1001", result.GetProperty("documentNumber").GetString());
        nextNumber = await f.Host.Client.GetFromJsonAsync<JsonElement>(ReceiptApi + "/next-number");
        Assert.Equal("D1002", nextNumber.GetProperty("number").GetString());
        var latest = await f.Host.Client.GetFromJsonAsync<JsonElement>(ReceiptApi + "/latest");
        Assert.Equal(result.GetProperty("id").GetGuid(), latest.GetProperty("id").GetGuid());
        await using var photosHost = await A7Create(sqlConnection: f.Sql.Connection);
        var photoClient = photosHost.Host.Client;
        var path = $"{ReceiptApi}/bank-lines/{line.GetProperty("id").GetGuid()}/attachments";
        using var batch = new MultipartFormDataContent();
        using var picture = new ByteArrayContent(A7Png());
        picture.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("image/png");
        batch.Add(picture, "file", "bank-slip.png");
        using var uploaded = await photoClient.PostAsync(path, batch);
        Assert.True(uploaded.IsSuccessStatusCode, await uploaded.Content.ReadAsStringAsync());
        var photos = await photoClient.GetFromJsonAsync<JsonElement>(path);
        var photoId = Assert.Single(photos.EnumerateArray()).GetProperty("id").GetGuid();
        using var downloaded = await photoClient.GetAsync($"{path}/{photoId}");
        Assert.Equal(HttpStatusCode.OK, downloaded.StatusCode);
        Assert.Equal(1, await db.ReceiptThirdPartyDeposits.CountAsync());
        Assert.Equal(PaymentMethod.BankTransfer, (await db.MoneyDocumentLines.SingleAsync()).PaymentMethod);
    }

    [Fact]
    public async Task CustomerReceiptWorkflow_corrects_and_reverses_posted_documents_with_audit_and_check_history()
    {
        await using var f = await A5Create(role: "Administrator");
        await using var db = f.Sql.Context();
        var customer = f.Sale.CustomerId;
        db.Add(new PersonRole { PersonId = customer, Role = "Customer" });
        await db.SaveChangesAsync();
        var balance = new PersonAccountService(db);
        var before = await balance.GetBalanceAsync(customer);
        var client = f.Host.Client;
        using var post = await client.PostAsJsonAsync(ReceiptApi, new
        {
            requestId = Guid.NewGuid(), customerId = customer, documentDate = f.Sale.SaleDate,
            lines = new[] { new { method = "Check", amountIRR = 1000, checkNumber = "EDITABLE-1000",
                bankName = "Test Bank", dueDate = f.Sale.SaleDate.AddDays(10) } }
        });
        Assert.True(post.IsSuccessStatusCode, await post.Content.ReadAsStringAsync());
        var posted = await post.Content.ReadFromJsonAsync<JsonElement>();
        var id = posted.GetProperty("id").GetGuid();
        var version = posted.GetProperty("rowVersion").GetString();
        var line = Assert.Single(posted.GetProperty("lines").EnumerateArray());
        var checkId = line.GetProperty("checkId").GetGuid();
        var token = await db.Checks.Where(c => c.Id == checkId).Select(c => c.RowVersion).SingleAsync();
        using var bypass = await client.PostAsJsonAsync(A4Version($"/api/finance/checks/{checkId}/transition", token),
            new { toStatus = CheckStatus.Cancelled });
        Assert.Equal(HttpStatusCode.Conflict, bypass.StatusCode);
        Assert.Equal(before - 1000, await balance.GetBalanceAsync(customer));
        var change = new { rowVersion = version, reason = "correct amount", documentDate = f.Sale.SaleDate,
            lines = new[] { new { id = line.GetProperty("id").GetGuid(), amountIRR = 1800 } } };
        using var correction = await client.PutAsJsonAsync($"{ReceiptApi}/{id}/correction", change);
        Assert.True(correction.IsSuccessStatusCode, await correction.Content.ReadAsStringAsync());
        var corrected = await correction.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("D1001", corrected.GetProperty("documentNumber").GetString());
        Assert.Equal(before - 1800, await balance.GetBalanceAsync(customer));
        Assert.Equal(1800, await db.Checks.Where(check => check.Id == checkId).Select(check => check.AmountIRR).SingleAsync());

        using var stale = await client.PostAsJsonAsync($"{ReceiptApi}/{id}/reversal", new { rowVersion = version, reason = "stale version" });
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        Assert.Equal(before - 1800, await balance.GetBalanceAsync(customer));

        using var reversal = await client.PostAsJsonAsync($"{ReceiptApi}/{id}/reversal",
            new { rowVersion = corrected.GetProperty("rowVersion").GetString(), reason = "reverse receipt" });
        Assert.True(reversal.IsSuccessStatusCode, await reversal.Content.ReadAsStringAsync());
        Assert.Equal("Reversed", (await reversal.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("status").GetString());
        Assert.Equal(before, await balance.GetBalanceAsync(customer));
        Assert.Equal(CheckStatus.Cancelled, await db.Checks.Where(check => check.Id == checkId).Select(check => check.CurrentStatus).SingleAsync());
        Assert.Equal(2, await db.CheckOperations.CountAsync(op => op.CheckId == checkId &&
            (op.OperationType == "ReceiptCorrected" || op.OperationType == "ReceiptReversed")));
        Assert.Equal(2, await db.AuditLogs.CountAsync(log => log.EntityId == id.ToString() &&
            (log.Action == "Correct" || log.Action == "Reverse") && log.PreviousValueJson != null && log.NewValueJson != null));
        using var empty = await client.GetAsync(ReceiptApi + "/latest");
        Assert.Equal(HttpStatusCode.NoContent, empty.StatusCode);
        Assert.Equal("Reversed", (await client.GetFromJsonAsync<JsonElement>($"{ReceiptApi}/{id}")).GetProperty("status").GetString());
    }


    private const string ReceiptApi = "/api/finance/customer-receipts";

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task CustomerReceiptWorkflow_mixed_tenders_roundtrip_and_retry(bool fromSale)
    {
        await using var f = await A5Create(role: "Administrator");
        var buyer = f.Sale.CustomerId;
        await using var db = f.Sql.Context();
        db.Add(new PersonRole { PersonId = buyer, Role = "Customer" });
        await db.SaveChangesAsync();
        var client = f.Host.Client;
        var received = f.Sale.SaleDate.AddDays(5);
        Guid? saleId = fromSale ? f.Sale.Id : null;
        var lines = new object[] {
            new { method = "Cash", amountIRR = 1000 },
            new { method = "BankTransfer", amountIRR = 1000, cashOrBankAccount = "Test bank account" },
            new { method = "Check", amountIRR = 1000, checkNumber = "11001", bankName = "Test bank", dueDate = received.AddDays(10),
                accountNumber = "000321", branchCode = "103", branchName = "Own Branch" },
            new { method = "ThirdPartyCheck", amountIRR = 2000, checkNumber = "22002", bankName = "Test bank",
                ownerName = "Third-party drawer", dueDate = received.AddDays(40),
                drawerNationalCode = "۰۰۱۲۳۴۵۶۷۸", accountNumber = "000654", branchCode = "207", branchName = "Drawer Branch" }
        };
        var payload = new { requestId = Guid.NewGuid(), customerId = buyer, documentDate = received, saleId, description = "Receipt test", lines };
        async Task<JsonElement> Submit()
        {
            using var response = await client.PostAsJsonAsync(ReceiptApi, payload);
            Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
            return await response.Content.ReadFromJsonAsync<JsonElement>();
        }
        var saved = await Submit();
        var id = saved.GetProperty("id").GetGuid();
        Assert.Equal(id, (await Submit()).GetProperty("id").GetGuid());
        var detail = await client.GetFromJsonAsync<JsonElement>($"{ReceiptApi}/{id}");
        Assert.Equal(buyer, detail.GetProperty("customerId").GetGuid());
        Assert.Equal(saleId, detail.GetProperty("saleId").Deserialize<Guid?>());
        Assert.Equal(5000, detail.GetProperty("totalIRR").GetDecimal());
        Assert.Equal(1000, detail.GetProperty("cashIRR").GetDecimal());
        Assert.Equal(1000, detail.GetProperty("bankIRR").GetDecimal());
        Assert.Equal(3000, detail.GetProperty("checkIRR").GetDecimal());
        Assert.Equal(2, detail.GetProperty("checkCount").GetInt32());
        // Checks alone: (1000*10 + 2000*40)/3000 = 30 days after receipt.
        // Including immediately received cash/bank: 90000/5000 = 18 days.
        var offset = fromSale ? 5 : 0;
        Assert.Equal(30 + offset, detail.GetProperty("checkWeightedDays").GetDecimal());
        Assert.Equal(18 + offset, detail.GetProperty("weightedDays").GetDecimal());
        Assert.Equal(received.AddDays(30), detail.GetProperty("checkWeightedDate").Deserialize<DateOnly>());
        Assert.Equal(received.AddDays(18), detail.GetProperty("weightedDate").Deserialize<DateOnly>());
        var persisted = detail.GetProperty("lines").EnumerateArray().ToArray();
        Assert.Equal(new[] { "Cash", "BankTransfer", "Check", "ThirdPartyCheck" },
            persisted.Select(l => l.GetProperty("method").GetString()));
        Assert.Equal(detail.GetProperty("customerName").GetString(), persisted[2].GetProperty("ownerName").GetString());
        Assert.Equal("Third-party drawer", persisted[3].GetProperty("ownerName").GetString());
        Assert.Equal("207", persisted[3].GetProperty("branchCode").GetString());
        Assert.False(persisted[3].TryGetProperty("drawerNationalCode", out _));
        // A third-party drawer is identified independently of the customer who delivered the cheque.
        async Task<JsonElement> Accounts(Guid customerId, string bank, string? drawerNationalCode = null)
        {
            using var response = await client.PostAsJsonAsync($"{ReceiptApi}/cheque-accounts", new { customerId, bank, drawerNationalCode });
            response.EnsureSuccessStatusCode();
            return await response.Content.ReadFromJsonAsync<JsonElement>();
        }
        var knownDrawer = await Accounts(Guid.NewGuid(), "Test bank", "0012345678");
        Assert.Equal("000654", Assert.Single(knownDrawer.EnumerateArray()).GetProperty("accountNumber").GetString());
        var wrongBank = await Accounts(buyer, "Other bank", "0012345678");
        Assert.Empty(wrongBank.EnumerateArray());
        var ownAccounts = await Accounts(buyer, "Test bank");
        Assert.Equal("000321", Assert.Single(ownAccounts.EnumerateArray()).GetProperty("accountNumber").GetString());
        var branchMatch = await client.GetFromJsonAsync<JsonElement>($"{ReceiptApi}/cheque-branches?bank=Test%20bank&q=%DB%B2%DB%B0");
        Assert.Equal("Drawer Branch", Assert.Single(branchMatch.EnumerateArray()).GetProperty("branchName").GetString());
        var listing = await client.GetFromJsonAsync<JsonElement>($"{ReceiptApi}?customerId={buyer}" + (fromSale ? $"&saleId={saleId}" : ""));
        Assert.Equal(id, Assert.Single(listing.GetProperty("items").EnumerateArray()).GetProperty("id").GetGuid());
        var documentNumber = detail.GetProperty("documentNumber").GetString();
        async Task<JsonElement> Directory(Guid? scope, string? search)
        {
            var url = ReceiptApi + "/query" + (scope.HasValue ? $"?saleId={scope}" : "");
            using var response = await client.PostAsJsonAsync(url, new {page=1,pageSize=10,search,searchMode="contains"});
            Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
            return await response.Content.ReadFromJsonAsync<JsonElement>();
        }
        var match = await Directory(saleId, documentNumber);
        Assert.Equal(id, Assert.Single(match.GetProperty("items").EnumerateArray()).GetProperty("id").GetGuid());
        Assert.Equal(0, (await Directory(Guid.NewGuid(), documentNumber)).GetProperty("total").GetInt32());
        Assert.Equal(0, (await Directory(saleId, "UNMATCHED-NUMBER")).GetProperty("total").GetInt32());
        using var altered = await client.PostAsJsonAsync(ReceiptApi, payload with { description = "changed" });
        Assert.Equal(HttpStatusCode.Conflict, altered.StatusCode);
        using var duplicate = await client.PostAsJsonAsync(ReceiptApi, payload with { requestId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.Conflict, duplicate.StatusCode);
        Assert.Equal(1, await db.MoneyDocuments.CountAsync(d => d.PersonId == buyer));
        Assert.Equal(2, await db.Checks.CountAsync(c => c.CustomerId == buyer));
        using var genericDuplicate = await client.PostAsJsonAsync("/api/finance/checks", new Check {
            CheckNumber="۱۱۰۰۱", BankName="Test bank", OwnerName="Drawer", AmountIRR=1000,
            CustomerId=buyer, ReceivedDate=received, DueDate=received.AddDays(10)
        });
        Assert.Equal(HttpStatusCode.Conflict, genericDuplicate.StatusCode);

        if (!fromSale) return;
        var sale = await db.Sales.SingleAsync(s => s.Id == saleId);
        sale.SaleDate = sale.SaleDate.AddDays(2);
        await db.SaveChangesAsync();
        var reloaded = await client.GetFromJsonAsync<JsonElement>($"{ReceiptApi}/{id}");
        Assert.Equal(f.Sale.SaleDate, reloaded.GetProperty("baseDate").Deserialize<DateOnly>());
        Assert.Equal(35, reloaded.GetProperty("checkWeightedDays").GetDecimal());
        Assert.Equal(23, reloaded.GetProperty("weightedDays").GetDecimal());
        // A separate authenticated host on the same disposable database isolates the uploaded files.
        await using var photos = await A7Create(sqlConnection: f.Sql.Connection);
        var photoClient = photos.Host.Client;
        var checkIds = persisted.Skip(2).Select(l => l.GetProperty("checkId").GetGuid()).ToArray();
        Assert.NotEqual(checkIds[0], checkIds[1]);
        var images = new[] { A7Png(), A7Jpeg() };
        for (var index = 0; index < images.Length; index++)
        {
            var path = $"{ReceiptApi}/checks/{checkIds[index]}/attachments";
            using var form = A7Form(images[index], index == 0 ? "own.png" : "third.jpg",
                index == 0 ? "image/png" : "image/jpeg", "Check", checkIds[index]);
            using var upload = await photoClient.PostAsync(path, form);
            Assert.True(upload.IsSuccessStatusCode, await upload.Content.ReadAsStringAsync());
        }
        for (var index = 0; index < images.Length; index++)
        {
            var path = $"{ReceiptApi}/checks/{checkIds[index]}/attachments";
            var attachments = await photoClient.GetFromJsonAsync<JsonElement>(path);
            var attachmentId = Assert.Single(attachments.EnumerateArray()).GetProperty("id").GetGuid();
            Assert.Equal(images[index], await photoClient.GetByteArrayAsync($"{path}/{attachmentId}"));
            using var wrongRow = await photoClient.GetAsync($"{ReceiptApi}/checks/{checkIds[1-index]}/attachments/{attachmentId}");
            Assert.Equal(HttpStatusCode.NotFound, wrongRow.StatusCode);
        }
    }

    [Fact]
    public async Task CustomerReceiptWorkflow_rejections_preserve_buyer_balance_and_block_reuse_in_legacy_receipts()
    {
        await using var f = await A5Create(role:"Administrator");
        var client = f.Host.Client;
        var date = f.Sale.SaleDate;
        await using var db = f.Sql.Context();
        var buyer = f.Sale.CustomerId;
        var other = new Person {PersonCode="RECEIPT-OTHER",DisplayName="Other buyer",
            Roles=[new PersonRole {Role="Customer"}]};
        db.Persons.Add(other);
        db.Add(new PersonRole {PersonId=buyer,Role="Customer"});
        await db.SaveChangesAsync();
        var accounts = new PersonAccountService(db);
        async Task<decimal> Balance(Guid person) => (await accounts.GetSummaryAsync(person)).BalanceIRR;
        var before = await Balance(buyer);
        var otherBefore = await Balance(other.Id);
        var payload = new { requestId=Guid.NewGuid(), customerId=buyer, documentDate=date, saleId=f.Sale.Id,
            lines=new[] {new { method="Check", amountIRR=300, checkNumber="77007", bankName="Synthetic bank", dueDate=date.AddDays(10) }} };
        async Task Reject(object input, HttpStatusCode expected)
        {
            using var response = await client.PostAsJsonAsync(ReceiptApi,input);
            Assert.Equal(expected,response.StatusCode);
            Assert.False(await db.MoneyDocuments.AnyAsync());
            Assert.False(await db.Checks.AnyAsync());
            Assert.Equal(before,await Balance(buyer));
            Assert.Equal(otherBefore,await Balance(other.Id));
        }
        await SetPermissions(f.Host,A5Email,"finance.create","finance.view","checks.create");
        await Reject(payload,HttpStatusCode.Forbidden);
        await SetPermissions(f.Host,A5Email,"finance.create","finance.view","finance.post");
        await Reject(payload,HttpStatusCode.Forbidden);
        await SetPermissions(f.Host,A5Email,"finance.create","finance.view","finance.post","checks.create");
        await Reject(payload with {customerId=other.Id},HttpStatusCode.BadRequest);
        var sale = await db.Sales.SingleAsync(s => s.Id == f.Sale.Id);
        sale.Status=DocumentStatus.Reversed;
        await db.SaveChangesAsync();
        await Reject(payload,HttpStatusCode.BadRequest);

        using var accepted = await client.PostAsJsonAsync(ReceiptApi, new {payload.requestId,payload.customerId,payload.documentDate,payload.lines});
        Assert.True(accepted.IsSuccessStatusCode,await accepted.Content.ReadAsStringAsync());
        var receipt=await accepted.Content.ReadFromJsonAsync<JsonElement>();
        var checkId=Assert.Single(receipt.GetProperty("lines").EnumerateArray()).GetProperty("checkId").GetGuid();
        Assert.Equal(before-300,await Balance(buyer));
        var legacy = new MoneyDocument { DocumentNumber="LEGACY-TEST", DocumentDate=date,
            DocumentType=MoneyDocumentType.Receipt,PersonId=buyer,
            Lines=[new MoneyDocumentLine {PaymentMethod=PaymentMethod.Check,AmountIRR=300,CheckId=checkId}] };
        using var draft = await client.PostAsJsonAsync("/api/finance/money-documents",legacy);
        draft.EnsureSuccessStatusCode();
        var stored=(await draft.Content.ReadFromJsonAsync<MoneyDocument>())!;
        using var reuse=await client.PostAsync(A4Version($"/api/finance/money-documents/{stored.Id}/post",stored.RowVersion),null);
        Assert.Equal(HttpStatusCode.Conflict,reuse.StatusCode);
        Assert.Equal(DocumentStatus.Draft,await db.MoneyDocuments.Where(d=>d.Id==stored.Id).Select(d=>d.Status).SingleAsync());
        Assert.Equal(before-300,await Balance(buyer));
    }

    [Fact]
    public async Task CustomerReceiptWorkflow_invalid_mixed_document_is_atomic_and_cash_only_has_no_check_maturity()
    {
        await using var f = await A5Create(role:"Administrator");
        var customer = f.Sale.CustomerId;
        var date = f.Sale.SaleDate;
        var client = f.Host.Client;
        await using var db = f.Sql.Context();
        db.Add(new PersonRole { PersonId=customer, Role="Customer" });
        await db.SaveChangesAsync();
        var cash = new {method="Cash", amountIRR=500};
        var cheque = new {method="ThirdPartyCheck", amountIRR=250, ownerName="Drawer", bankName="Bank",
            dueDate=date.AddDays(10), checkNumber="۴۳۲۱۰"};
        using var standaloneCheck = await client.PostAsJsonAsync("/api/finance/checks", new Check {
            CustomerId=customer, OwnerName="Drawer", BankName="Bank", CheckNumber="43210",
            AmountIRR=250, ReceivedDate=date, DueDate=date.AddDays(10)
        });
        standaloneCheck.EnsureSuccessStatusCode();
        var body = new {customerId=customer, documentDate=date, requestId=Guid.NewGuid(), lines=new object[]{cash,cheque}};
        using var duplicate = await client.PostAsJsonAsync(ReceiptApi, body);
        Assert.Equal(HttpStatusCode.Conflict, duplicate.StatusCode);
        using var invalidAmount = await client.PostAsJsonAsync(ReceiptApi, body with { lines=[cash,cheque with {amountIRR=0}] });
        Assert.Equal(HttpStatusCode.BadRequest, invalidAmount.StatusCode);
        using var missingDrawer = await client.PostAsJsonAsync(ReceiptApi, body with { lines=[cash,cheque with {ownerName=""}] });
        Assert.Equal(HttpStatusCode.BadRequest, missingDrawer.StatusCode);
        Assert.False(await db.MoneyDocuments.AnyAsync(d=>d.PersonId==customer));
        Assert.Equal(1, await db.Checks.CountAsync(c=>c.CustomerId==customer));
        var corrected = body with { lines=[cash] };
        async Task<Guid> SendCash()
        {
            using var result=await client.PostAsJsonAsync(ReceiptApi,corrected);
            Assert.True(result.IsSuccessStatusCode,await result.Content.ReadAsStringAsync());
            var receipt=await result.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal(500, receipt.GetProperty("totalIRR").GetDecimal());
            Assert.Equal(0, receipt.GetProperty("checkCount").GetInt32());
            Assert.Equal(JsonValueKind.Null, receipt.GetProperty("checkWeightedDate").ValueKind);
            Assert.Equal(JsonValueKind.Null, receipt.GetProperty("checkWeightedDays").ValueKind);
            Assert.Equal(0, receipt.GetProperty("weightedDays").GetDecimal());
            return receipt.GetProperty("id").GetGuid();
        }
        var ids=await Task.WhenAll(SendCash(),SendCash());
        Assert.Equal(ids[0], ids[1]);
        Assert.Equal(1, await db.MoneyDocuments.CountAsync(d=>d.PersonId==customer));
    }
}
