using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Controllers;
using YarnTrade.Api.Domain;

namespace YarnTrade.Tests;

public sealed partial class SecurityBaselineTests
{
    [Fact]
    public async Task Dispatch_sale_issues_and_reverses_the_exact_color_and_warehouse_once()
    {
        await using var fixture = await A5Create(credit: false, schedules: false, role: "Administrator");
        var client = fixture.Host.Client;
        var buyer = fixture.Sale.CustomerId;
        var yarn = fixture.Sale.Items[0].YarnItemId;
        var firstWarehouse = fixture.Sale.WarehouseId;
        var secondWarehouse = new Warehouse { Code = "DISPATCH-ALT", NameFa = "انبار دوم", NameEn = "Second warehouse" };
        var seller = new Person { PersonCode = "S898", DisplayName = "Dispatch seller", Roles = [new PersonRole { Role = "Seller" }] };
        var red = new YarnColor { YarnId = yarn, Value = "1400", NormalizedValue = "1400" };
        var blue = new YarnColor { YarnId = yarn, Value = "1900", NormalizedValue = "1900" };
        await using var db = fixture.Sql.Context();
        db.AddRange(secondWarehouse, seller, red, blue, new PersonRole { PersonId = buyer, Role = "Customer" });
        (await db.Users.SingleAsync(user => user.Id == fixture.ActorId)).PersonId = buyer;
        await db.SaveChangesAsync();

        InventoryLayer Layer(Guid warehouse, Guid color, decimal quantity, decimal cost)
        {
            var layer = new InventoryLayer { WarehouseId = warehouse, YarnItemId = yarn, PurchaseInvoiceItemId = Guid.NewGuid(),
                ReceivedAtUtc = A5Date.AddDays(-1).ToDateTime(TimeOnly.MinValue), OriginalQuantity = quantity,
                RemainingQuantity = quantity, UnitPurchaseUSD = cost };
            db.Add(layer).Property(nameof(InventoryLayer.YarnColorId)).CurrentValue = color;
            return layer;
        }
        var redFirst = Layer(firstWarehouse, red.Id, 10, 2);
        var blueFirst = Layer(firstWarehouse, blue.Id, 10, 9);
        var blueSecond = Layer(secondWarehouse.Id, blue.Id, 20, 6);
        await db.SaveChangesAsync();
        var id = Guid.NewGuid();
        var orderPath = "/api/dispatch-orders/" + id;
        async Task<JsonElement> Json(string route) => await client.GetFromJsonAsync<JsonElement>(route);
        async Task<JsonElement> Success(HttpResponseMessage response)
        {
            using (response)
            {
                Assert.True(response.IsSuccessStatusCode,
                    $"{(int)response.StatusCode} {response.RequestMessage?.RequestUri}: {await response.Content.ReadAsStringAsync()}");
                return await response.Content.ReadFromJsonAsync<JsonElement>();
            }
        }
        async Task<Dictionary<(string Warehouse, string Color), (decimal Quantity, decimal Value)>> WarehouseBalances()
        {
            var report = await Success(await client.PostAsJsonAsync("/api/reports/warehouse-stock/query",
                new WarehouseGridRequest(PageSize: 20, Filters: new()
                {
                    ["color"] = new(SelectedValues: ["string:1400", "string:1900"])
                })));
            return report.GetProperty("items").EnumerateArray().ToDictionary(
                row => (row.GetProperty("warehouse").GetString()!, row.GetProperty("color").GetString()!),
                row => (row.GetProperty("quantity").GetDecimal(), row.GetProperty("valueUSD").GetDecimal()));
        }
        await Success(await client.PostAsJsonAsync("/api/dispatch-orders", new
        {
            id, customerId=buyer, date=A5Date, allowImmediateIssue=true,
            items=new[] { new { yarnId=yarn, colorId=red.Id, netKg=5m }, new { yarnId=yarn, colorId=blue.Id, netKg=1m } }
        }));
        var placed = await Json(orderPath);
        await Success(await client.PostAsJsonAsync(orderPath + "/prepare", new
        {
            date=A5Date, rowVersion=placed.GetProperty("header").GetProperty("rowVersion").GetString(),
            items=new[] { new { orderLineNumber=1, warehouseId=firstWarehouse, packages=2, netKg=2m },
                new { orderLineNumber=1, warehouseId=secondWarehouse.Id, packages=3, netKg=3m },
                new { orderLineNumber=2, warehouseId=firstWarehouse, packages=1, netKg=1m } }
        }));
        var ready = await Json(orderPath);
        var draftTaskId = $"dispatch-sales-draft:{id}";
        async Task<bool> IsWaitingForSale() => (await Success(await client.GetAsync("/api/work-items?dispatchPricing=true")))
            .EnumerateArray().Any(row => row.GetProperty("id").GetString() == draftTaskId);
        Assert.True(await IsWaitingForSale());
        var command = new { rowVersion=ready.GetProperty("header").GetProperty("rowVersion").GetString(), sellerId=seller.Id };
        var drafted = await Success(await client.PostAsJsonAsync(orderPath + "/sale", command));
        Assert.False(await IsWaitingForSale());
        var retried = await Success(await client.PostAsJsonAsync(orderPath + "/sale", command));
        var saleId = drafted.GetProperty("id").GetGuid();
        Assert.Equal(saleId, retried.GetProperty("id").GetGuid());
        var path = "/api/sales/" + saleId;
        var signedPath = path + "/signed-invoice";
        using var signedUpload = new MultipartFormDataContent();
        signedUpload.Add(new ByteArrayContent(A7Png()), "file", "signed-invoice.png");
        var signed = await Success(await client.PostAsync(signedPath, signedUpload));
        var signedId = signed.GetProperty("id").GetGuid();
        Assert.Equal(signedId, Assert.Single((await Json(signedPath)).EnumerateArray()).GetProperty("id").GetGuid());
        Assert.Equal(A7Png(), await client.GetByteArrayAsync(signedPath + "/" + signedId));
        using (var mismatchedSale = await client.GetAsync($"/api/sales/{Guid.NewGuid()}/signed-invoice/{signedId}"))
            Assert.Equal(HttpStatusCode.NotFound, mismatchedSale.StatusCode);
        var taskId = $"dispatch-price:{saleId}";
        async Task<JsonElement[]> PricingTasks(string report = "/api/work-items?dispatchPricing=true") =>
            (await Success(await client.GetAsync(report))).EnumerateArray()
                .Where(row => row.GetProperty("id").GetString() == taskId).ToArray();
        var entry = await Json("/api/sales/entry-view?direction=select&anchor=" + saleId);
        var reference = entry.GetProperty("dispatch");
        Assert.Equal(ready.GetProperty("header").GetProperty("number").GetString(), reference.GetProperty("orderNumber").GetString());
        Assert.Equal(reference.GetProperty("releaseNumber").GetString()!.Replace('H', 'S'), drafted.GetProperty("number").GetString());
        Assert.Empty(await PricingTasks());
        async Task<Sale> Read() => (await client.GetFromJsonAsync<Sale>(path))!;
        const string warehouseEmail = "dispatch-warehouse-issue@example.test";
        await CreateUser(fixture.Host.App, warehouseEmail, "WarehouseOperator");
        var sellerAuthorization = client.DefaultRequestHeaders.Authorization;
        var warehouseSession = await Login(fixture.Host, warehouseEmail);
        client.DefaultRequestHeaders.Authorization = sellerAuthorization;
        using var warehouse = fixture.Host.App.GetTestServer().CreateClient();
        warehouse.BaseAddress = client.BaseAddress;
        warehouse.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", warehouseSession.AccessToken);
        var issueTaskId = $"dispatch-warehouse-issue:{id}";
        async Task<JsonElement[]> IssueTasks() => (await Success(await warehouse.GetAsync("/api/work-items?dispatchIssue=true")))
            .EnumerateArray().Where(row => row.GetProperty("id").GetString() == issueTaskId).ToArray();
        Assert.True((await Success(await warehouse.GetAsync(orderPath))).GetProperty("canIssue").GetBoolean());
        Assert.Single(await IssueTasks());
        await Success(await warehouse.PostAsync("/api/work-items/" + Uri.EscapeDataString(issueTaskId) + "/action", null));
        var version = ready.GetProperty("header").GetProperty("rowVersion").GetString();
        Task<HttpResponseMessage> Issue(string? expectedVersion) => warehouse.PostAsJsonAsync(orderPath + "/issue",
            new { date=A5Date, rowVersion=expectedVersion });
        using (var stale = await Issue(Convert.ToBase64String(new byte[8])))
            Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        using (var wrongColor = await Issue(version))
            Assert.Equal(HttpStatusCode.Conflict, wrongColor.StatusCode);
        Assert.False(await db.InventoryMovements.AnyAsync(movement => movement.SourceDocumentId == saleId));
        var redSecond = Layer(secondWarehouse.Id, red.Id, 10, 4);
        await db.SaveChangesAsync();
        var concurrent = await Task.WhenAll(Issue(version), Issue(version));
        await Success(Assert.Single(concurrent, response => response.IsSuccessStatusCode));
        Assert.Single(concurrent, response => response.StatusCode == HttpStatusCode.Conflict).Dispose();
        using (var duplicate = await Issue(version))
            Assert.Equal(HttpStatusCode.Conflict, duplicate.StatusCode);
        Assert.Empty(await IssueTasks());
        Assert.Equal("Issued", (await Json(orderPath)).GetProperty("header").GetProperty("stage").GetString());
        var issuedBalances = await WarehouseBalances();
        Assert.Equal(4, issuedBalances.Count);
        Assert.Equal((8m, 16m), issuedBalances[("A5-W", "1400")]);
        Assert.Equal((7m, 28m), issuedBalances[(secondWarehouse.Code, "1400")]);
        Assert.Equal((9m, 81m), issuedBalances[("A5-W", "1900")]);
        Assert.Equal((20m, 120m), issuedBalances[(secondWarehouse.Code, "1900")]);
        var evidencePath = orderPath + "/evidence";
        using var upload = new MultipartFormDataContent();
        upload.Add(new ByteArrayContent(A7Png()), "file", "warehouse.png");
        var evidence = await Success(await warehouse.PostAsync(evidencePath, upload));
        var evidenceId = evidence.GetProperty("id").GetGuid();
        var evidenceTasks = (await Json("/api/work-items?dispatchIssue=true")).EnumerateArray();
        Assert.Contains(evidenceTasks, row => row.GetProperty("id").GetString() == $"dispatch-sales-evidence:{evidenceId}");
        Assert.Equal(A7Png(), await client.GetByteArrayAsync(evidencePath + "/" + evidenceId));
        Assert.Empty(await PricingTasks("/api/work-items"));
        Assert.Equal("در انتظار قیمت قطعی", Assert.Single(await PricingTasks()).GetProperty("title").GetString());
        const string otherSeller = "dispatch-price-other@example.test";
        await CreateUser(fixture.Host.App, otherSeller, "SalesOperator");
        var ownerAuthorization = client.DefaultRequestHeaders.Authorization;
        var otherSession = await Login(fixture.Host, otherSeller);
        client.DefaultRequestHeaders.Authorization = ownerAuthorization;
        using (var otherClient = fixture.Host.App.GetTestServer().CreateClient())
        {
            otherClient.BaseAddress = client.BaseAddress;
            otherClient.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", otherSession.AccessToken);
            using var forbiddenTask = await otherClient.PostAsync("/api/work-items/" + Uri.EscapeDataString(taskId) + "/action", null);
            Assert.Equal(HttpStatusCode.NotFound, forbiddenTask.StatusCode);
            using var forbiddenIssue = await otherClient.PostAsJsonAsync(orderPath + "/issue", new { date=A5Date, rowVersion=version });
            Assert.Equal(HttpStatusCode.Forbidden, forbiddenIssue.StatusCode);
            using var forbiddenEvidence = await otherClient.GetAsync(evidencePath + "/" + evidenceId);
            Assert.Equal(HttpStatusCode.NotFound, forbiddenEvidence.StatusCode);
            using var forbiddenSignature = await otherClient.GetAsync(signedPath + "/" + signedId);
            Assert.Equal(HttpStatusCode.NotFound, forbiddenSignature.StatusCode);
        }
        await Success(await client.PostAsync("/api/work-items/" + Uri.EscapeDataString(taskId) + "/action", null));

        using (var unpriced = await client.PostAsJsonAsync(path + "/invoice-from-release",
            new { date=A5Date, rowVersion=(await Read()).RowVersion }))
            Assert.Equal(HttpStatusCode.Conflict, unpriced.StatusCode);
        foreach (var item in (await Read()).Items)
            await Success(await client.PutAsJsonAsync(path + "/price",
                new { lineId=item.Id, unitPriceIRR=1200m, rowVersion=(await Read()).RowVersion }));
        Assert.Equal("در انتظار ثبت قطعی فاکتور", Assert.Single(await PricingTasks()).GetProperty("title").GetString());
        var issueRow = await db.InventoryMovements.SingleAsync(m => m.SourceDocumentId == saleId && m.WarehouseId == secondWarehouse.Id);
        issueRow.Quantity += 1m;
        await db.SaveChangesAsync();
        using (var mismatch = await client.PostAsJsonAsync(path + "/invoice-from-release",
            new { date=A5Date, rowVersion=(await Read()).RowVersion }))
            Assert.Equal(HttpStatusCode.Conflict, mismatch.StatusCode);
        Assert.Equal(DocumentStatus.Draft, (await Read()).Status);
        issueRow.Quantity -= 1m;
        await db.SaveChangesAsync();
        await Success(await client.PostAsJsonAsync(path + "/invoice-from-release", new { date=A5Date, rowVersion=(await Read()).RowVersion }));
        var posted = await Read();
        Assert.Equal(DocumentStatus.Posted, posted.Status);
        var accounting = await Json(path + "/accounting");
        Assert.Equal("7200", accounting.GetProperty("cashIRR").GetString());
        Assert.Equal("7200", accounting.GetProperty("remainingIRR").GetString());
        Assert.Equal("25", accounting.GetProperty("costUSD").GetString());
        Assert.Equal("2500", accounting.GetProperty("costIRR").GetString());
        Assert.Equal("4700", accounting.GetProperty("cashResultIRR").GetString());
        Assert.Equal("100", accounting.GetProperty("minRate").GetString());
        Assert.NotEmpty(accounting.GetProperty("shares").EnumerateArray());
        Assert.Empty(await PricingTasks());
        Assert.Equal(25m, posted.Items.Sum(item => item.CostUSD));
        var issues = await db.InventoryMovements.AsNoTracking().Where(movement => movement.SourceDocumentId == saleId).ToListAsync();
        Assert.Equal(3, issues.Count);
        Assert.Equal(-3m, issues.Where(movement => movement.WarehouseId == secondWarehouse.Id).Sum(movement => movement.Quantity));
        async Task<decimal> Remaining(InventoryLayer layer) => await db.InventoryLayers.Where(x => x.Id == layer.Id).Select(x => x.RemainingQuantity).SingleAsync();
        Assert.Equal(8m, await Remaining(redFirst));
        Assert.Equal(7m, await Remaining(redSecond));
        Assert.Equal(9m, await Remaining(blueFirst));
        Assert.Equal(20m, await Remaining(blueSecond));
        Assert.Equal(issuedBalances.OrderBy(pair => pair.Key), (await WarehouseBalances()).OrderBy(pair => pair.Key));
        await Success(await client.PostAsync(A4Version(path + "/reverse", posted.RowVersion), null));
        using (var repeated = await client.PostAsync(A4Version(path + "/reverse", (await Read()).RowVersion), null))
            Assert.Equal(HttpStatusCode.Conflict, repeated.StatusCode);
        Assert.Equal("Reversed", (await Json(orderPath)).GetProperty("header").GetProperty("stage").GetString());
        var reversedAccounting = await Json(path + "/accounting");
        Assert.Equal(JsonValueKind.Null, reversedAccounting.GetProperty("remainingIRR").ValueKind);
        Assert.Contains(reversedAccounting.GetProperty("shares").EnumerateArray(), row => row.GetProperty("entryType").GetString()=="Reversal");
        Assert.Equal(A7Png(), await client.GetByteArrayAsync(evidencePath + "/" + evidenceId));
        Assert.Equal(A7Png(), await client.GetByteArrayAsync(signedPath + "/" + signedId));
        using (var reversedUpload = new MultipartFormDataContent())
        {
            reversedUpload.Add(new ByteArrayContent(A7Png()), "file", "new-signature.png");
            using var blocked = await client.PostAsync(signedPath, reversedUpload);
            Assert.Equal(HttpStatusCode.NotFound, blocked.StatusCode);
        }
        Assert.Equal(10m, await Remaining(redFirst));
        Assert.Equal(10m, await Remaining(redSecond));
        Assert.Equal(10m, await Remaining(blueFirst));
        Assert.Equal(0m, await db.InventoryMovements.Where(movement => movement.SourceDocumentId == saleId).SumAsync(movement => movement.Quantity));
        var restoredBalances = await WarehouseBalances();
        Assert.Equal(4, restoredBalances.Count);
        Assert.Equal((10m, 20m), restoredBalances[("A5-W", "1400")]);
        Assert.Equal((10m, 40m), restoredBalances[(secondWarehouse.Code, "1400")]);
        Assert.Equal((10m, 90m), restoredBalances[("A5-W", "1900")]);
        Assert.Equal((20m, 120m), restoredBalances[(secondWarehouse.Code, "1900")]);
        var returnDate = await db.InventoryMovements.Where(move => move.SourceDocumentId == saleId && move.MovementType == MovementType.ReturnIn)
            .MaxAsync(move => move.MovementDateUtc);
        var returnIso = returnDate.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);
        var customerReturns = await Json($"/api/reports/yarn-transactions?personId={buyer}&from={returnIso}&to={returnIso}");
        Assert.Equal(6m, customerReturns.GetProperty("quantityIn").GetDecimal());
        Assert.All(customerReturns.GetProperty("rows").EnumerateArray(), movement =>
        {
            Assert.Equal(posted.SaleNumber, movement.GetProperty("documentNumber").GetString());
            Assert.Equal(buyer, movement.GetProperty("personId").GetGuid());
        });

        // Existing single-warehouse dispatch contract with DB-09 active and explicit global scope.
        var warehouseUser = await db.Users.SingleAsync(u => u.Email == warehouseEmail);
        warehouseUser.BusinessAccess = BusinessAccess.AllCenters;
        var administrator = await db.Users.SingleAsync(u => u.Id == fixture.ActorId);
        administrator.BusinessAccess = BusinessAccess.AllCenters;
        await db.SaveChangesAsync();
        fixture.Host.App.Configuration["DB09:Enabled"] = "true";
        foreach (var (issued, finalize) in new[] { (false, false), (true, false), (true, true) })
        {
            var nextId = Guid.NewGuid();
            var nextOrder = "/api/dispatch-orders/" + nextId;
            await Success(await client.PostAsJsonAsync("/api/dispatch-orders", new
            {
                id=nextId, customerId=buyer, date=A5Date, allowImmediateIssue=true,
                items=new[] { new { yarnId=yarn, colorId=red.Id, netKg=2m } }
            }));
            var next = await Json(nextOrder);
            await Success(await warehouse.PostAsJsonAsync(nextOrder + "/prepare", new
            {
                date=A5Date, rowVersion=next.GetProperty("header").GetProperty("rowVersion").GetString(),
                items=new[] { new { orderLineNumber=1, warehouseId=firstWarehouse, packages=1, netKg=2m } }
            }));
            next = await Json(nextOrder);
            var nextVersion = next.GetProperty("header").GetProperty("rowVersion").GetString();
            var nextSale = await Success(await client.PostAsJsonAsync(nextOrder + "/sale", new { rowVersion=nextVersion, sellerId=seller.Id }));
            var nextSaleId = nextSale.GetProperty("id").GetGuid();
            var nextSalePath = "/api/sales/" + nextSaleId;
            if (issued)
                await Success(await warehouse.PostAsJsonAsync(nextOrder + "/issue", new { date=A5Date,rowVersion=nextVersion }));
            var draft = (await client.GetFromJsonAsync<Sale>(nextSalePath))!;
            if (finalize)
            {
                var line = Assert.Single(draft.Items);
                Assert.Equal((yarn, 2m), (line.YarnItemId, line.Quantity));
                Assert.Equal(red.Id, (await Json(nextSalePath)).GetProperty("items")[0].GetProperty("yarnColorId").GetGuid());
                Assert.Equal(firstWarehouse, draft.WarehouseId);
                await Success(await client.PutAsJsonAsync(nextSalePath + "/price",
                    new { lineId = line.Id, unitPriceIRR = 1200m, rowVersion = draft.RowVersion }));
                async Task<Sale> Current() => (await client.GetFromJsonAsync<Sale>(nextSalePath))!;
                await Success(await client.PostAsJsonAsync(nextSalePath + "/invoice-from-release",
                    new { date = A5Date, rowVersion = (await Current()).RowVersion }));
                var final = await Current();
                Assert.Equal(DocumentStatus.Posted, final.Status);
                Assert.Equal(8m, await Remaining(redFirst));
                using var proof = new MultipartFormDataContent();
                proof.Add(new ByteArrayContent(A7Png()), "file", "signed.png");
                var signatures = nextSalePath + "/signed-invoice";
                var file = await Success(await client.PostAsync(signatures, proof));
                await Success(await client.PostAsync(A4Version(nextSalePath + "/reverse", final.RowVersion), null));
                Assert.Equal(DocumentStatus.Reversed, (await Current()).Status);
                Assert.Equal(A7Png(), await client.GetByteArrayAsync(signatures + "/" + file.GetProperty("id").GetGuid()));
                Assert.Equal(10m, await Remaining(redFirst));
                Assert.Equal("Reversed", (await Json(nextOrder)).GetProperty("header").GetProperty("stage").GetString());
                continue;
            }
            var cancel = A4Version(nextSalePath + "/cancel-dispatch", draft.RowVersion);
            administrator.BusinessAccess = BusinessAccess.Centers;
            await db.SaveChangesAsync();
            using (var denied = await client.PostAsync(cancel, null))
                Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
            administrator.BusinessAccess = BusinessAccess.AllCenters;
            await db.SaveChangesAsync();
            await Success(await client.PostAsync(cancel,null));
            var cancelled = (await client.GetFromJsonAsync<Sale>(nextSalePath))!;
            using var repeatCancel = await client.PostAsync(A4Version(nextSalePath + "/cancel-dispatch", cancelled.RowVersion),null);
            Assert.Equal(HttpStatusCode.Conflict, repeatCancel.StatusCode);
            using var repeatIssue = await warehouse.PostAsJsonAsync(nextOrder + "/issue", new { date=A5Date,rowVersion=nextVersion });
            Assert.Equal(HttpStatusCode.Conflict, repeatIssue.StatusCode);
            Assert.Equal(issued ? "Reversed" : "Cancelled", (await Json(nextOrder)).GetProperty("header").GetProperty("stage").GetString());
            Assert.Equal(issued ? 2 : 0,await db.InventoryMovements.CountAsync(movement => movement.SourceDocumentId == nextSaleId));
            Assert.Equal(10m,await Remaining(redFirst));
        }
    }

    [Fact]
    public async Task Cash_and_bank_payment_posts_once_and_browses_independently()
    {
        await using var fixture = await A5Create(credit:false, schedules:false, role:"Administrator");
        var input = new { requestId=Guid.NewGuid(),personId=fixture.Sale.CustomerId,date=A5Date,description="Outgoing settlement",
            lines=new[] { new { method="Cash",amountIRR=150m,account=(string?)null },
                new { method="BankTransfer",amountIRR=850m,account=(string?)"TR-101" } } };
        var client = fixture.Host.Client;
        const string endpoint = "/api/finance/payments";
        await using var seed=fixture.Sql.Context();
        seed.Add(new PersonRole{PersonId=fixture.Sale.CustomerId,Role="Customer"});
        await seed.SaveChangesAsync();
        var opening=await client.PostAsJsonAsync(ReceiptApi,new { requestId=Guid.NewGuid(),customerId=fixture.Sale.CustomerId,
            documentDate=A5Date,lines=new[]{new {method="Cash",amountIRR=300,treasuryAccountId=TreasuryAccount.DefaultCashboxId}} });
        opening.EnsureSuccessStatusCode();
        var results = await Task.WhenAll(client.PostAsJsonAsync(endpoint,input),client.PostAsJsonAsync(endpoint,input));
        foreach (var response in results)
        {
            using (response)
                Assert.True(response.IsSuccessStatusCode,await response.Content.ReadAsStringAsync());
        }
        using var collision = await client.PostAsJsonAsync(endpoint,input with { description="Changed" });
        Assert.Equal(HttpStatusCode.Conflict,collision.StatusCode);
        using var missingAccount = await client.PostAsJsonAsync(endpoint,input with { requestId=Guid.NewGuid(),
            lines=[input.lines[1] with { account=null }] });
        Assert.Equal(HttpStatusCode.BadRequest,missingAccount.StatusCode);
        var detail = await client.GetFromJsonAsync<JsonElement>(endpoint+"/"+input.requestId);
        Assert.Equal(1000m,detail.GetProperty("header").GetProperty("total").GetDecimal());
        Assert.Equal(2,detail.GetProperty("lines").GetArrayLength());
        await using var db = fixture.Sql.Context();
        var saved=await db.MoneyDocuments.SingleAsync(doc=>doc.Id==input.requestId);
        Assert.Equal(MoneyDocumentType.Payment,saved.DocumentType);
        Assert.Equal(DocumentStatus.Posted,saved.Status);
        Assert.Single(await db.AuditLogs.Where(log=>log.EntityId==input.requestId.ToString()).ToListAsync());
        var other=new Person{PersonCode="CASH-RACE",DisplayName="Concurrent recipient"};
        db.Add(other);
        await db.SaveChangesAsync();
        var attempts=new[]{input.personId,other.Id}.Select(personId=>input with{requestId=Guid.NewGuid(),personId=personId,
            lines=[input.lines[0] with{amountIRR=75m},input.lines[0] with{amountIRR=75m}]}).ToArray();
        var race=await Task.WhenAll(attempts.Select(a=>client.PostAsJsonAsync(endpoint,a)));
        Assert.Single(race,r=>r.IsSuccessStatusCode);
        var rejected=Assert.Single(race,r=>r.StatusCode==HttpStatusCode.Conflict);
        Assert.Contains("INSUFFICIENT_CASH",await rejected.Content.ReadAsStringAsync());
        var keys=attempts.Select(a=>a.requestId).ToArray();
        Assert.Equal(1,await db.MoneyDocuments.CountAsync(d=>keys.Contains(d.Id)));
        var receipt=await opening.Content.ReadFromJsonAsync<JsonElement>();
        var undo=await client.PostAsJsonAsync(ReceiptApi+"/"+receipt.GetProperty("id").GetGuid()+"/reversal",
            new{rowVersion=receipt.GetProperty("rowVersion").GetString(),reason="spent"});
        Assert.Equal(HttpStatusCode.Conflict,undo.StatusCode);
        Assert.Contains("INSUFFICIENT_CASH",await undo.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task Usd_and_cashbox_payment_preserves_final_rate_and_cannot_reuse_check()
    {
        await using var fixture = await A5Create(credit:false, schedules:false, role:"Administrator");
        await using var db = fixture.Sql.Context();
        var check = new Check
        {
            CheckNumber="CASHBOX-PAY-101", OwnerName="Test drawer", BankName="Test bank", AmountIRR=650m,
            CustomerId=fixture.Sale.CustomerId, CurrentStatus=CheckStatus.InCashbox,
            ReceivedDate=A5Date.AddDays(-1), DueDate=A5Date.AddDays(10)
        };
        db.Checks.Add(check);
        await db.SaveChangesAsync();
        var client = fixture.Host.Client;
        const string endpoint = "/api/finance/payments";
        var cashbox = await client.PostAsJsonAsync(endpoint+"/cashbox-checks/query",new {page=1,pageSize=10,search="CASHBOX"});
        cashbox.EnsureSuccessStatusCode();
        var offered = await cashbox.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Contains(offered.GetProperty("items").EnumerateArray(), item=>item.GetProperty("id").GetGuid()==check.Id);

        var input = new
        {
            requestId=Guid.NewGuid(),personId=fixture.Sale.CustomerId,date=A5Date,
            lines=new[]
            {
                new PaymentsController.PaymentLine("ThirdPartyCheck",0,null,null,CheckId:check.Id,CheckVersion:check.RowVersion),
                new PaymentsController.PaymentLine("USD",0,"USD cashbox",null,AmountUSD:10)
            }
        };
        using var unpriced = await client.PostAsJsonAsync(endpoint,input with { date=A5Date.AddDays(-1) });
        Assert.Equal(HttpStatusCode.Conflict,unpriced.StatusCode);
        var successes = await Task.WhenAll(client.PostAsJsonAsync(endpoint,input),client.PostAsJsonAsync(endpoint,input));
        foreach (var response in successes)
            using (response) Assert.True(response.IsSuccessStatusCode,await response.Content.ReadAsStringAsync());
        using var repeatCheck = await client.PostAsJsonAsync(endpoint,input with { requestId=Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.Conflict,repeatCheck.StatusCode);
        var saved=await db.MoneyDocuments.Include(row=>row.Lines).SingleAsync(row=>row.Id==input.requestId);
        Assert.Equal(1650m,saved.TotalIRR);
        Assert.Equal(10m,saved.TotalUSD);
        Assert.Equal(100m,Assert.Single(saved.Lines,row=>row.PaymentMethod==PaymentMethod.USD).ExchangeRate);
        Assert.Equal(CheckStatus.TransferredToThirdParty,await db.Checks.Where(row=>row.Id==check.Id).Select(row=>row.CurrentStatus).SingleAsync());
        Assert.Single(await db.CheckOperations.Where(row=>row.CheckId==check.Id&&row.RelatedMoneyDocumentId==saved.Id).ToListAsync());
        var balances = new YarnTrade.Api.Services.PersonAccountService(db);
        Assert.Equal(1650m, await balances.GetBalanceAsync(saved.PersonId));
        var legacy = new MoneyDocument { DocumentNumber="LEGACY-PAY", DocumentDate=A5Date,
            DocumentType=MoneyDocumentType.Payment, PersonId=saved.PersonId,
            Lines=[new MoneyDocumentLine { PaymentMethod=PaymentMethod.ThirdPartyCheck, AmountIRR=650, CheckId=check.Id }] };
        using var created = await client.PostAsJsonAsync("/api/finance/money-documents", legacy);
        var draft = (await created.Content.ReadFromJsonAsync<MoneyDocument>())!;
        using var duplicate = await client.PostAsync(A4Version($"/api/finance/money-documents/{draft.Id}/post", draft.RowVersion), null);
        Assert.Equal(HttpStatusCode.Conflict, duplicate.StatusCode);
        var reverse = endpoint + "/" + saved.Id + "/reversal";
        var request = new { rowVersion=saved.RowVersion, reason="cashbox return" };
        Assert.Equal(HttpStatusCode.Conflict, (await client.PostAsJsonAsync(reverse, request)).StatusCode);
        await db.Entry(check).ReloadAsync();
        using var returned = await client.PostAsJsonAsync(A4Version($"/api/finance/checks/{check.Id}/transition", check.RowVersion),
            new CheckTransitionRequest(CheckStatus.Returned, "returned"));
        returned.EnsureSuccessStatusCode();
        var attempts = await Task.WhenAll(client.PostAsJsonAsync(reverse, request), client.PostAsJsonAsync(reverse, request));
        Assert.Single(attempts, a => a.IsSuccessStatusCode);
        Assert.Single(attempts, a => a.StatusCode == HttpStatusCode.Conflict);
        Assert.Equal(0m, await balances.GetBalanceAsync(saved.PersonId));
        Assert.Equal(1, await db.AuditLogs.CountAsync(a => a.Action=="Reverse" && a.EntityId==saved.Id.ToString()));
        Assert.Equal(CheckStatus.Returned, await db.Checks.Where(c => c.Id==check.Id).Select(c=>c.CurrentStatus).SingleAsync());
    }
}
