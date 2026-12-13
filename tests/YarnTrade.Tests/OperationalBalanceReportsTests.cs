using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Controllers;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Services;

namespace YarnTrade.Tests;

public sealed partial class SecurityBaselineTests
{
    [Fact]
    public async Task Stock_movement_approved_release_keeps_large_ledger_pages_stable_and_scoped()
    {
        const int movementCount = 2048;
        await using var fixture = await A5Create(credit: false, schedules: false, role: "Administrator");
        await using var db = fixture.Sql.Context();
        Assert.Matches("^YarnTrade_A4_Test_[0-9a-f]{32}$", db.Database.GetDbConnection().Database);
        var yarnId = fixture.Sale.Items[0].YarnItemId;
        var warehouse = new Warehouse { Code = "LEDGER-RELEASE", NameFa = "انبار آزمون", NameEn = "Release fixture" };
        db.Add(warehouse);
        await db.SaveChangesAsync();

        for (var index = 0; index < movementCount; index++)
            db.InventoryMovements.Add(new InventoryMovement
            {
                WarehouseId = warehouse.Id,
                YarnItemId = yarnId,
                Quantity = index % 2 == 0 ? 2 : -1,
                MovementDateUtc = A5Date.ToDateTime(TimeOnly.MinValue).AddMinutes(index / 2 * 2),
                MovementType = index % 2 == 0 ? MovementType.PurchaseReceipt : MovementType.SaleIssue,
                SourceDocumentType = index % 2 == 0 ? nameof(PurchaseInvoice) : nameof(Sale),
                SourceDocumentId = index % 2 == 0 ? Guid.NewGuid() : fixture.Sale.Id,
            });
        await db.SaveChangesAsync();

        var path = $"/api/reports/stock/activity/query?warehouses={warehouse.Id}&productId={yarnId}";
        async Task<ServerGridPage<ReportsController.StockActivityRow>> Query(WarehouseGridRequest request, string query = "")
        {
            using var response = await fixture.Host.Client.PostAsJsonAsync(path + query, request);
            Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
            return (await response.Content.ReadFromJsonAsync<ServerGridPage<ReportsController.StockActivityRow>>())!;
        }
        var sort = new List<GridSortRequest> { new("date", "asc") };
        var firstRequest = new WarehouseGridRequest(Page: 1, PageSize: 41, Sort: sort);
        var first = await Query(firstRequest);
        var second = await Query(firstRequest with { Page = 2 });
        var last = await Query(firstRequest with { Page = 50 });
        Assert.Equal(movementCount, first.Total);
        Assert.Equal(41, first.Items.Count);
        Assert.Equal(41, second.Items.Count);
        Assert.Equal(39, last.Items.Count);
        Assert.Empty(first.Items.Select(row => row.Id).Intersect(second.Items.Select(row => row.Id)));
        Assert.Equal(first.Items.Select(row => row.Id), (await Query(firstRequest)).Items.Select(row => row.Id));
        Assert.Equal(first.Items.Select(row => row.Date).Order(), first.Items.Select(row => row.Date));
        Assert.All(first.Items, row =>
        {
            Assert.Equal(warehouse.Code, row.Warehouse);
            Assert.True((row.Incoming > 0) != (row.Outgoing > 0));
        });
        Assert.Equal(2048m, first.Totals!["incoming"]);
        Assert.Equal(1024m, first.Totals!["outgoing"]);
        var nextDay = A5Date.AddDays(1).ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);
        var openingBalance = await Query(firstRequest with { Page = 1441, PageSize = 1 });
        var fromNextDay = await Query(firstRequest with { PageSize = 1 }, "&from=" + nextDay);
        Assert.Equal(608, fromNextDay.Total);
        Assert.Equal(Assert.Single(openingBalance.Items).Balance, Assert.Single(fromNextDay.Items).Balance);
        var outgoing = await Query(firstRequest, "&movement=outgoing");
        Assert.Equal(1024, outgoing.Total);
        Assert.All(outgoing.Items, row => { Assert.Null(row.Incoming); Assert.Equal(1m, row.Outgoing); });
        var filtered = await Query(firstRequest with { Filters = new() { ["warehouse"] = new(SelectedValues: ["string:other"]) } });
        Assert.Empty(filtered.Items);
        var options = await Query(firstRequest with { OptionsColumn = "warehouse" });
        Assert.Equal(warehouse.Code, Assert.IsType<JsonElement>(Assert.Single(options.FilterValues!)).GetString());
        var searched = await Query(firstRequest with { Search = fixture.Sale.SaleNumber, SearchMode = "exact" });
        Assert.Equal(1024, searched.Total);

        const string reader = "stock-ledger-volume-reader@example.test";
        await CreateUser(fixture.Host.App, reader, "WarehouseOperator");
        await SignIn(fixture.Host, reader);
        Assert.Equal(movementCount, (await Query(firstRequest)).Total);
        const string denied = "stock-ledger-volume-denied@example.test";
        await CreateUser(fixture.Host.App, denied, "Customer");
        await SignIn(fixture.Host, denied);
        using var rejected = await fixture.Host.Client.PostAsJsonAsync(path, firstRequest);
        Assert.Equal(System.Net.HttpStatusCode.Forbidden, rejected.StatusCode);
    }

    [Fact]
    public async Task Operational_balance_reports_separate_colors_warehouses_cost_components_and_partner_currencies()
    {
        await using var fixture = await A5Create(credit: false, schedules: false, role: "Administrator");
        await using var db = fixture.Sql.Context();
        var sale = await db.Sales.SingleAsync(row => row.Id == fixture.Sale.Id);
        var yarn = await db.YarnItems.SingleAsync(row => row.Id == fixture.Sale.Items[0].YarnItemId);
        var alternate = new Warehouse { Code = "BAL-2", NameFa = "كيان ۱۲۳", NameEn = "Other warehouse" };
        var color = new YarnColor { YarnId = yarn.Id, Value = "۱۹۰۰", NormalizedValue = "1900" };
        var partner = new Person { PersonCode = "BALANCE-1", DisplayName = "Report partner" };
        db.AddRange(alternate, color, partner);
        await db.SaveChangesAsync();

        void Layer(Guid warehouse, Guid? colorId, decimal quantity, decimal goods, decimal freight, decimal imports) =>
            db.Add(new InventoryLayer
            {
                YarnItemId = yarn.Id, WarehouseId = warehouse,
                PurchaseInvoiceItemId = Guid.NewGuid(), ReceivedAtUtc = DateTime.UtcNow, OriginalQuantity = quantity,
                RemainingQuantity = quantity, UnitPurchaseUSD = goods, UnitInternationalFreightUSD = freight,
                UnitIranianImportCostUSD = imports,
            }).Property(layer => layer.YarnColorId).CurrentValue = colorId;
        await db.InventoryLayers.ExecuteDeleteAsync();
        Layer(sale.WarehouseId, color.Id, 10, 2, 0.4m, 0.100001m);
        Layer(alternate.Id, color.Id, 20, 3, 0.5m, 0.2m);
        Layer(alternate.Id, null, 2, 6, 0, 0);
        Layer(alternate.Id, color.Id, 0, 99, 99, 99);

        void Ledger(string source, decimal debitIRR, decimal creditIRR, decimal debitUSD, decimal creditUSD,
            bool posted = true, string? entryType = null) =>
            db.PartnerLedgerEntries.Add(new PartnerLedgerEntry
            {
                PartnerId = partner.Id, IsPosted = posted, EntryType = entryType ?? source, EntryDate = A5Date,
                SourceDocumentId = sale.Id, SourceDocumentType = source, DescriptionFa = source, DescriptionEn = source,
                DebitIRR = debitIRR, CreditIRR = creditIRR, DebitUSD = debitUSD, CreditUSD = creditUSD
            });
        Ledger(nameof(Sale), 0, 1200, 0, 20);
        Ledger("SaleReversal", 1200, 0, 20, 0);
        Ledger(nameof(Sale), 0, 2400, 0, 50, entryType: "PurchaseAndFreightContribution");
        Ledger(nameof(Sale), 200, 0, 10, 0, entryType: "Settlement");
        Ledger(nameof(Sale), 0, 0, 0, 8, entryType: "IranianImportCostContribution");
        Ledger(nameof(Sale), 0, 99999, 0, 99999, posted: false);
        var historicalId = Guid.NewGuid();
        var investor = new Investor { InvestorCode = "BALANCE-INVESTOR", LegalName = "Registered investment account" };
        db.Investors.Add(investor);
        db.PartnerLedgerEntries.Add(new PartnerLedgerEntry
        {
            PartnerId = investor.Id, IsPosted = true, EntryType = "YarnPurchaseContribution", EntryDate = A5Date,
            SourceDocumentId = Guid.NewGuid(), SourceDocumentType = nameof(PurchaseInvoice),
            DescriptionFa = "کرایه خرید نخ", DescriptionEn = "Yarn purchase and freight", CreditUSD = 75m
        });
        db.PartnerLedgerEntries.Add(new PartnerLedgerEntry
        {
            PartnerId = historicalId, IsPosted = true, EntryType = "Settlement", EntryDate = A5Date,
            SourceDocumentId = Guid.NewGuid(), SourceDocumentType = nameof(PartnerSettlement),
            DescriptionFa = "تسویهٔ قدیمی", DescriptionEn = "Historical settlement", DebitUSD = 5m
        });
        await db.SaveChangesAsync();

        var reports = new ReportsController(db, new YarnPurchaseRuntime(true, true));
        reports.ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext
        {
            User = new ClaimsPrincipal(new ClaimsIdentity([new(ClaimTypes.Role, "Administrator")], "fixture"))
        } };
        var goods = Page(await reports.StockByGoods(new(Search: "1900", SearchMode: "exact"), default));
        var item = Assert.Single(goods.Items);
        Assert.Equal(30m, item.Quantity);
        Assert.Equal(80m, item.GoodsUSD);
        Assert.Equal(14m, item.FreightUSD);
        Assert.Equal(5.00001m, item.ImportUSD);
        Assert.Equal(99.00001m, item.ValueUSD);

        async Task<ServerGridPage<ReportsController.StockBalanceRow>> StockAtWarehouse(WarehouseGridRequest query)
        {
            using var response = await fixture.Host.Client.PostAsJsonAsync("/api/reports/warehouse-stock/query", query);
            Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
            return (await response.Content.ReadFromJsonAsync<ServerGridPage<ReportsController.StockBalanceRow>>())!;
        }
        var warehouse = await StockAtWarehouse(new(Search: alternate.Code, SearchMode: "exact",
            Filters: new() { ["color"] = new(SelectedValues: ["string:۱۹۰۰"]) }));
        Assert.Equal(74m, Assert.Single(warehouse.Items).ValueUSD);
        var firstPage = await StockAtWarehouse(new(PageSize: 1));
        var secondPage = await StockAtWarehouse(new(Page: 2, PageSize: 1));
        Assert.Equal(3, firstPage.Total);
        Assert.NotEqual(Assert.Single(firstPage.Items).Id, Assert.Single(secondPage.Items).Id);
        db.InventoryMovements.AddRange(
            new InventoryMovement { WarehouseId = alternate.Id, YarnItemId = yarn.Id, Quantity = 26, MovementDateUtc = A5Date.AddDays(-1).ToDateTime(TimeOnly.MinValue),
                MovementType = MovementType.PurchaseReceipt, SourceDocumentType = nameof(PurchaseInvoice) },
            new InventoryMovement { WarehouseId = alternate.Id, YarnItemId = yarn.Id, Quantity = -6, MovementDateUtc = A5Date.ToDateTime(TimeOnly.MinValue),
                MovementType = MovementType.SaleIssue, SourceDocumentType = nameof(Sale), SourceDocumentId = sale.Id },
            new InventoryMovement { WarehouseId = alternate.Id, YarnItemId = yarn.Id, Quantity = 0, MovementDateUtc = A5Date.ToDateTime(TimeOnly.MinValue),
                MovementType = MovementType.PurchaseReceipt, SourceDocumentType = nameof(PurchaseInvoice) });
        var depositedCheck = new Check { CheckNumber = "BAL-CHECK", OwnerName = "Check fixture", BankName = "Fixture bank",
            AmountIRR = 400, CustomerId = sale.CustomerId, DueDate = A5Date, ReceivedDate = A5Date.AddDays(-1), CurrentStatus = CheckStatus.Deposited };
        db.Add(depositedCheck);
        foreach (var (status, amount) in new[]
        {
            (CheckStatus.InCashbox, 300m), (CheckStatus.Collected, 500m), (CheckStatus.TransferredToThirdParty, 600m)
        })
            db.Add(new Check { CheckNumber = "BAL-" + status, OwnerName = "Check fixture", BankName = "Fixture bank",
                AmountIRR = amount, CustomerId = sale.CustomerId, DueDate = A5Date, ReceivedDate = A5Date.AddDays(-1), CurrentStatus = status });
        db.CheckOperations.Add(new CheckOperation { CheckId = depositedCheck.Id, OperationDateUtc = A5Date.ToDateTime(TimeOnly.MinValue),
            OperationType = nameof(CheckStatus.Deposited), FromStatus = CheckStatus.InCashbox, ToStatus = CheckStatus.Deposited, CreatedBy = fixture.ActorId });
        await db.SaveChangesAsync();
        foreach (var (state, amount) in new[] { ("cashbox", 300m), ("bank", 400m), ("collected", 500m), ("spent", 600m) })
        {
            using var response = await fixture.Host.Client.PostAsJsonAsync("/api/reports/checks/circulation/query?state=" + state, new WarehouseGridRequest());
            Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
            var checks = (await response.Content.ReadFromJsonAsync<ServerGridPage<ReportsController.CheckReportRow>>())!;
            Assert.Equal(amount, Assert.Single(checks.Items).Amount);
            Assert.Equal(amount, checks.Totals!["amount"]);
        }
        using (var events = await fixture.Host.Client.PostAsJsonAsync($"/api/reports/checks/{depositedCheck.Id}/circulation/query", new WarehouseGridRequest()))
        {
            Assert.True(events.IsSuccessStatusCode, await events.Content.ReadAsStringAsync());
            var eventPage = (await events.Content.ReadFromJsonAsync<ServerGridPage<ReportsController.CheckEventRow>>())!;
            Assert.Equal(nameof(CheckStatus.Deposited), Assert.Single(eventPage.Items).Operation);
        }
        var activity = Assert.IsType<ServerGridPage<ReportsController.WarehouseActivityRow>>(Assert.IsType<OkObjectResult>(
            await reports.WarehouseActivity(new(Search: alternate.Code, SearchMode: "exact"), default, A5Date, A5Date)).Value);
        var activityRow = Assert.Single(activity.Items);
        Assert.Equal(0m, activityRow.Incoming);
        Assert.Equal(6m, activityRow.Outgoing);
        Assert.Equal(20m, activityRow.Balance);
        Assert.Equal(6m, activity.FilteredTotals!["outgoing"]);
        using (var moves = await fixture.Host.Client.PostAsJsonAsync(
            $"/api/reports/stock/activity/query?warehouses={alternate.Id}", new WarehouseGridRequest()))
        {
            Assert.True(moves.IsSuccessStatusCode, await moves.Content.ReadAsStringAsync());
            var movementPage = (await moves.Content.ReadFromJsonAsync<ServerGridPage<ReportsController.StockActivityRow>>())!;
            Assert.Equal(2, movementPage.Total);
            Assert.Collection(movementPage.Items,
                first => { Assert.Equal(26m, first.Balance); Assert.Equal(26m, first.Incoming); Assert.Null(first.Outgoing); },
                second => { Assert.Equal(20m, second.Balance); Assert.Null(second.Incoming); Assert.Equal(6m, second.Outgoing); Assert.Equal(sale.SaleNumber, second.Reference); });
            Assert.Equal(26m, movementPage.Totals!["incoming"]);
            Assert.Equal(6m, movementPage.Totals["outgoing"]);
            Assert.Equal(46m, movementPage.Totals["balance"]);
        }
        using (var outgoing = await fixture.Host.Client.PostAsJsonAsync(
            $"/api/reports/stock/activity/query?warehouses={alternate.Id}&movement=outgoing", new WarehouseGridRequest()))
        {
            Assert.True(outgoing.IsSuccessStatusCode, await outgoing.Content.ReadAsStringAsync());
            var filtered = (await outgoing.Content.ReadFromJsonAsync<ServerGridPage<ReportsController.StockActivityRow>>())!;
            Assert.Equal(20m, Assert.Single(filtered.Items).Balance);
            Assert.Equal(46m, filtered.Totals!["balance"]);
            Assert.Equal(0m, filtered.FilteredTotals!["incoming"]);
            Assert.Equal(6m, filtered.FilteredTotals["outgoing"]);
            Assert.Equal(20m, filtered.FilteredTotals["balance"]);
        }
        var warehousePage = Assert.IsType<ServerGridPage<ReportsController.StockOverviewRow>>(Assert.IsType<OkObjectResult>(
            await reports.StockByItemWarehouses(new(Search: alternate.Code, SearchMode: "exact"), default, yarn.Id, null, A5Date, A5Date)).Value);
        var warehouseItem = Assert.Single(warehousePage.Items, item => item.Warehouse == alternate.Code);
        Assert.Equal(0m, warehouseItem.Incoming);
        Assert.Equal(6m, warehouseItem.Outgoing);
        Assert.Equal(20m, warehouseItem.Quantity);
        Assert.DoesNotContain("expected", warehousePage.FilteredTotals!.Keys);
        foreach (var query in new[] { "BAL-۲", "BAL-٢", "کیان 123", "كيان ١٢٣" })
        {
            var equivalent = Assert.IsType<ServerGridPage<ReportsController.StockOverviewRow>>(
                Assert.IsType<OkObjectResult>(await reports.StockByItemWarehouses(
                    new(Search: query, SearchMode: "exact"), default, yarn.Id, null, A5Date, A5Date)).Value);
            Assert.Equal(warehousePage.Total, equivalent.Total);
            Assert.Equal(warehouseItem.Id, Assert.Single(equivalent.Items).Id);
            Assert.Equal(warehousePage.Totals!.ToArray(), equivalent.Totals!.ToArray());
            Assert.Equal(warehousePage.FilteredTotals!.ToArray(), equivalent.FilteredTotals!.ToArray());
        }
        const string warehouseReader = "balance-warehouse@example.test";
        await CreateUser(fixture.Host.App, warehouseReader, "WarehouseOperator");
        await SignIn(fixture.Host, warehouseReader);
        var restricted = Assert.Single((await StockAtWarehouse(new(Search: "1900", SearchMode: "exact",
            Filters: new() { ["warehouse"] = new(SelectedValues: ["string:" + alternate.Code]) }))).Items);
        Assert.Equal(20m, restricted.Quantity);
        Assert.Null(restricted.ValueUSD);
        Assert.Null(restricted.GoodsUSD);
        Assert.Null(restricted.ImportUSD);
        Assert.Null(restricted.FreightUSD);
        using (var quantities = await fixture.Host.Client.PostAsJsonAsync("/api/reports/stock/warehouse-user/query",
            new WarehouseGridRequest(Search: "1900", SearchMode: "exact")))
        {
            Assert.True(quantities.IsSuccessStatusCode, await quantities.Content.ReadAsStringAsync());
            var page = (await quantities.Content.ReadFromJsonAsync<ServerGridPage<ReportsController.StockBalanceRow>>())!;
            Assert.Null(Assert.Single(page.Items).ValueUSD);
            Assert.Equal(30m, page.FilteredTotals!["quantity"]);
        }

        var balance = Assert.Single(Page(await reports.PartnerBalances(new(Search: partner.PersonCode, SearchMode: "exact"), default)).Items);
        Assert.Equal(2200m, balance.BalanceIRR);
        Assert.Equal(48m, balance.BalanceUSD);
        Assert.Equal(50m, balance.PurchaseContributionUSD);
        Assert.Equal(8m, balance.ImportContributionUSD);
        Assert.Equal(10m, balance.SettlementUSD);
        var historical = Assert.Single(Page(await reports.PartnerBalances(new(Search: historicalId.ToString(), SearchMode: "exact"), default)).Items);
        Assert.Equal(-5m, historical.BalanceUSD);
        var investorBalance = Assert.Single(Page(await reports.PartnerBalances(new(Search: investor.InvestorCode, SearchMode: "exact"), default)).Items);
        Assert.Equal(investor.LegalName, investorBalance.Partner);
        Assert.Equal(75m, investorBalance.PurchaseContributionUSD);

        var contract = await db.BusinessContractVersions.FirstAsync();
        contract.PartnerPersonId = partner.Id;
        sale.BusinessContractVersionId = contract.Id;
        var scopedUser = await db.Users.SingleAsync(user => user.Id == fixture.ActorId);
        scopedUser.PersonId = contract.PartnerPersonId;
        await db.SaveChangesAsync();
        reports.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity(
            [new(ClaimTypes.NameIdentifier, scopedUser.Id.ToString()), new(ClaimTypes.Role, "Partner")], "fixture"));
        var scoped = Assert.Single(Page(await reports.PartnerBalances(new(), default)).Items);
        Assert.Equal(2200m, scoped.BalanceIRR);
        Assert.Equal(48m, scoped.BalanceUSD);
        var ledger = JsonSerializer.SerializeToElement(await reports.PartnerLedger(partner.Id, null, null, default));
        Assert.Equal(5, ledger.GetProperty("rows").GetArrayLength());
        var entries = Page(await reports.PartnerBalanceEntries(partner.Id, new(PageSize: 1, Search: "SaleReversal", SearchMode: "exact"), default, "fa"));
        Assert.Equal(1200m, Assert.Single(entries.Items).DebitIRR);
        Assert.Equal(20m, Assert.Single(entries.Items).DebitUSD);
        Assert.Empty(Page(await reports.StockByGoods(new(), default)).Items);
        var scopedBefore = await reports.StockActivity(new(), default, null, null, null, [alternate.Id], null, null, null);
        Assert.Empty(Assert.IsType<ServerGridPage<ReportsController.StockActivityRow>>(Assert.IsType<OkObjectResult>(scopedBefore).Value).Items);
        db.InventoryMovements.Add(new InventoryMovement { WarehouseId = alternate.Id, YarnItemId = yarn.Id, Quantity = -2m,
            MovementDateUtc = A5Date.ToDateTime(TimeOnly.MinValue), MovementType = MovementType.SaleIssue,
            SourceDocumentType = nameof(Sale), SourceDocumentId = sale.Id, SaleItemId = fixture.Sale.Items[0].Id });
        await db.SaveChangesAsync();
        var scopedAfter = await reports.StockActivity(new(), default, null, null, null, [alternate.Id], null, null, null);
        var scopedMovement = Assert.Single(Assert.IsType<ServerGridPage<ReportsController.StockActivityRow>>(Assert.IsType<OkObjectResult>(scopedAfter).Value).Items);
        Assert.Equal(-2m, scopedMovement.Balance);
        Assert.Equal(2m, scopedMovement.Outgoing);
    }

    private static ServerGridPage<T> Page<T>(ActionResult<ServerGridPage<T>> response) where T : class =>
        Assert.IsType<ServerGridPage<T>>(Assert.IsType<OkObjectResult>(response.Result).Value);
}
