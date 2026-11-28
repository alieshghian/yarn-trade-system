using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Controllers;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;

namespace YarnTrade.Tests;

public sealed class PurchaseInvoiceGridTests
{
    [Fact]
    public async Task InvoiceGridScopesRowsAndContainersAndAppliesFiltersBeforePaging()
    {
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        var invoice = new PurchaseInvoice { InternalNumber = "PUR-GRID", InvoiceDate = new(2026, 11, 27) };
        var other = new PurchaseInvoice { InternalNumber = "PUR-OTHER", InvoiceDate = invoice.InvoiceDate };
        db.PurchaseInvoices.AddRange(invoice, other);
        var container = new PurchaseContainer { PurchaseInvoiceId = invoice.Id, ContainerNumber = "CNU 1", BillOfLadingNumber = "BOL-1" };
        var otherContainer = new PurchaseContainer { PurchaseInvoiceId = other.Id, ContainerNumber = "OTHER" };
        db.PurchaseContainers.AddRange(container, otherContainer);
        db.PurchaseInvoiceItems.AddRange(Enumerable.Range(1, 1200).Select(line => new PurchaseInvoiceItem
        {
            PurchaseInvoiceId = invoice.Id,
            LineNumber = line,
            OriginalDescription = line % 2 == 0 ? "Polyester yarn" : "Cotton yarn",
            NetWeight = line,
            GrossWeight = line + 5,
            ContainerId = line == 2 ? container.Id : line == 4 ? otherContainer.Id : null
        }));
        db.PurchaseInvoiceItems.Add(new PurchaseInvoiceItem
        {
            PurchaseInvoiceId = other.Id, LineNumber = 1, OriginalDescription = "Conflicting invoice polyester yarn"
        });
        await db.SaveChangesAsync();
        var controller = new PurchasesController(db, null!, null!);

        async Task<ServerGridPage<PurchaseInvoiceGridRow>> Query(WarehouseGridRequest input) =>
            Assert.IsType<ServerGridPage<PurchaseInvoiceGridRow>>(
                Assert.IsType<OkObjectResult>((await controller.QueryItems(invoice.Id, input, default)).Result).Value);

        var first = await Query(new(PageSize: 4));
        Assert.Equal(1200, first.Total);
        Assert.Equal([1, 2, 3, 4], first.Items.Select(row => row.LineNumber));
        Assert.Equal("BOL-1", first.Items[1].BillOfLading);
        Assert.Null(first.Items[3].ContainerNumber);
        Assert.IsType<NotFoundResult>((await controller.QueryItems(Guid.NewGuid(), new(), default)).Result);

        var filtered = await Query(new(Page: 2, PageSize: 2, Search: "Polyester",
            Sort: [new GridSortRequest("grossWeight", "desc")]));
        Assert.Equal(600, filtered.Total);
        Assert.Equal([1196, 1194], filtered.Items.Select(row => row.LineNumber));

        var filteredByContainer = await Query(new(Filters: new()
        {
            ["containerNumber"] = new GridColumnFilterRequest(SelectedValues: ["string:CNU 1"])
        }));
        Assert.Equal(container.ContainerNumber, Assert.Single(filteredByContainer.Items).ContainerNumber);

        var options = await Query(new(OptionsColumn: "originalDescription"));
        Assert.Equal(["Cotton yarn", "Polyester yarn"], options.FilterValues);
        Assert.Equal(500, (await Query(new(PageSize: 1000))).Items.Count);
    }
}
