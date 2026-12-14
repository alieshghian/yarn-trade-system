using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace YarnTrade.Api.Data.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261214012000_SalesCenterScope")]
public sealed class SalesCenterScope : Migration
{
    protected override void Up(MigrationBuilder migrations)
    {
        migrations.AddColumn<int>("BusinessAccess", "AspNetUsers", nullable: false, defaultValue: 0);
        migrations.Sql("""
            CREATE TABLE dbo.SalesCenters (
                Id uniqueidentifier NOT NULL PRIMARY KEY, Code nvarchar(40) NOT NULL, Name nvarchar(200) NOT NULL, IsActive bit NOT NULL);
            CREATE UNIQUE INDEX IX_SalesCenters_Code ON dbo.SalesCenters(Code);
            CREATE TABLE dbo.SalesCenterMembers (
                UserId uniqueidentifier NOT NULL, CenterId uniqueidentifier NOT NULL, ViewTeam bit NOT NULL,
                CONSTRAINT PK_SalesCenterMembers PRIMARY KEY(UserId, CenterId),
                CONSTRAINT FK_SalesCenterMembers_AspNetUsers_UserId FOREIGN KEY(UserId) REFERENCES dbo.AspNetUsers(Id),
                CONSTRAINT FK_SalesCenterMembers_SalesCenters_CenterId FOREIGN KEY(CenterId) REFERENCES dbo.SalesCenters(Id));
            CREATE INDEX IX_SalesCenterMembers_CenterId ON dbo.SalesCenterMembers(CenterId);
            CREATE TABLE dbo.SalesCenterWarehouses (
                CenterId uniqueidentifier NOT NULL, WarehouseId uniqueidentifier NOT NULL, CanSell bit NOT NULL,
                CONSTRAINT PK_SalesCenterWarehouses PRIMARY KEY(CenterId, WarehouseId),
                CONSTRAINT FK_SalesCenterWarehouses_SalesCenters_CenterId FOREIGN KEY(CenterId) REFERENCES dbo.SalesCenters(Id),
                CONSTRAINT FK_SalesCenterWarehouses_Warehouses_WarehouseId FOREIGN KEY(WarehouseId) REFERENCES dbo.Warehouses(Id));
            CREATE INDEX IX_SalesCenterWarehouses_WarehouseId ON dbo.SalesCenterWarehouses(WarehouseId);
            CREATE TABLE dbo.SalesCenterCustomers (
                CenterId uniqueidentifier NOT NULL, CustomerId uniqueidentifier NOT NULL, ShowIdentity bit NOT NULL,
                CONSTRAINT PK_SalesCenterCustomers PRIMARY KEY(CenterId, CustomerId),
                CONSTRAINT FK_SalesCenterCustomers_SalesCenters_CenterId FOREIGN KEY(CenterId) REFERENCES dbo.SalesCenters(Id),
                CONSTRAINT FK_SalesCenterCustomers_Persons_CustomerId FOREIGN KEY(CustomerId) REFERENCES dbo.Persons(Id));
            CREATE INDEX IX_SalesCenterCustomers_CustomerId ON dbo.SalesCenterCustomers(CustomerId);
            """);
        migrations.AddColumn<Guid>("SalesCenterId", "Sales", nullable: true);
        migrations.CreateIndex("IX_Sales_SalesCenterId_SaleDate_Id", "Sales", new[] { "SalesCenterId", "SaleDate", "Id" });
        migrations.AddForeignKey("FK_Sales_SalesCenters_SalesCenterId", "Sales", "SalesCenterId", "SalesCenters", principalColumn: "Id");
    }

    protected override void Down(MigrationBuilder migrations)
    {
        migrations.DropForeignKey("FK_Sales_SalesCenters_SalesCenterId", "Sales");
        migrations.DropIndex("IX_Sales_SalesCenterId_SaleDate_Id", "Sales");
        migrations.DropColumn("SalesCenterId", "Sales");
        migrations.DropTable("SalesCenterCustomers");
        migrations.DropTable("SalesCenterWarehouses");
        migrations.DropTable("SalesCenterMembers");
        migrations.DropTable("SalesCenters");
        migrations.DropColumn("BusinessAccess", "AspNetUsers");
    }
}
