using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace YarnTrade.Api.Data.Migrations;

[DbContext(typeof(AppDbContext)), Migration("20261211000100_PurchaseOrderFollowUp")]
public sealed class PurchaseOrderFollowUp : Migration
{
    protected override void Up(MigrationBuilder migration)
    {
        migration.AddColumn<int>("Kind", "PurchaseOrders", nullable: true);
        migration.AddColumn<DateOnly>("PromisedDeliveryDate", "PurchaseOrders", type: "date", nullable: true);
        migration.AddColumn<string>("ProformaNumber", "PurchaseOrders", maxLength: 80, nullable: true);
        migration.AddColumn<DateOnly>("ProformaDate", "PurchaseOrders", type: "date", nullable: true);
        migration.CreateIndex("IX_PurchaseOrders_Kind_OrderDate", "PurchaseOrders", new[] { "Kind", "OrderDate" });
    }

    protected override void Down(MigrationBuilder migration)
    {
        migration.DropIndex("IX_PurchaseOrders_Kind_OrderDate", "PurchaseOrders");
        foreach (var column in new[] { "Kind", "PromisedDeliveryDate", "ProformaNumber", "ProformaDate" })
            migration.DropColumn(column, "PurchaseOrders");
    }
}
