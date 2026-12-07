using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace YarnTrade.Api.Data.Migrations;

[DbContext(typeof(AppDbContext)), Migration("20261205000100_DispatchSaleSources")]
public sealed class DispatchSaleSources : Migration
{
    protected override void Up(MigrationBuilder migration)
    {
        migration.AddColumn<Guid>("YarnColorId", "PurchaseInvoiceItems", nullable: true);
        migration.AddColumn<Guid>("YarnColorId", "InventoryLayers", nullable: true);
        migration.AddColumn<Guid>("YarnColorId", "SaleItems", nullable: true);
        migration.Sql("""
            CREATE TABLE dbo.DispatchSales (
                OrderId uniqueidentifier NOT NULL PRIMARY KEY REFERENCES dbo.DispatchOrders(Id),
                SaleId uniqueidentifier NOT NULL UNIQUE REFERENCES dbo.Sales(Id)
            );
            CREATE TABLE dbo.DispatchSalePicks (
                SaleItemId uniqueidentifier NOT NULL REFERENCES dbo.SaleItems(Id),
                OrderId uniqueidentifier NOT NULL REFERENCES dbo.DispatchSales(OrderId),
                PickLineNumber int NOT NULL,
                CONSTRAINT PK_DispatchSalePicks PRIMARY KEY (OrderId, PickLineNumber),
                CONSTRAINT FK_DispatchSalePicks_Release FOREIGN KEY (OrderId, PickLineNumber)
                    REFERENCES dbo.DispatchReleaseItems(OrderId, LineNumber)
            );
            """);
    }

    protected override void Down(MigrationBuilder migration)
    {
        migration.DropTable("DispatchSalePicks");
        migration.DropTable("DispatchSales");
        migration.DropColumn("YarnColorId", "SaleItems");
        migration.DropColumn("YarnColorId", "InventoryLayers");
        migration.DropColumn("YarnColorId", "PurchaseInvoiceItems");
    }
}
