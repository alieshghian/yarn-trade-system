using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace YarnTrade.Api.Data.Migrations;

[DbContext(typeof(AppDbContext)), Migration("20261203000100_SalePacking")]
public sealed class SalePacking : Migration
{
    protected override void Up(MigrationBuilder migration)
    {
        migration.AddColumn<int>("PackageCount","SaleItems",nullable:true);
        migration.AddColumn<decimal>("GrossWeight","SaleItems",type:"decimal(20,6)",nullable:true);
        migration.Sql("""
            CREATE TABLE dbo.SaleWarehouseReleases (
                SaleId uniqueidentifier NOT NULL PRIMARY KEY REFERENCES dbo.Sales(Id) ON DELETE CASCADE,
                Stage nvarchar(16) NOT NULL CHECK(Stage IN ('Requested','Prepared','Approved','Issued')),
                PhysicalDate date NULL, PreparedBy uniqueidentifier NULL, ApprovedBy uniqueidentifier NULL, IssuedBy uniqueidentifier NULL);
            """);
    }

    protected override void Down(MigrationBuilder migration)
    {
        migration.DropTable("SaleWarehouseReleases");
        migration.DropColumn("PackageCount","SaleItems");
        migration.DropColumn("GrossWeight","SaleItems");
    }
}
