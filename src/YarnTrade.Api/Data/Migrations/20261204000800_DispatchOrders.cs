using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace YarnTrade.Api.Data.Migrations;

[DbContext(typeof(AppDbContext)), Migration("20261204000800_DispatchOrders")]
public sealed class DispatchOrders : Migration
{
    protected override void Up(MigrationBuilder migration) => migration.Sql("""
        CREATE SEQUENCE dbo.DispatchOrderNumbers AS int START WITH 10001 INCREMENT BY 1;
        CREATE TABLE dbo.DispatchOrders (
            Id uniqueidentifier NOT NULL CONSTRAINT PK_DispatchOrders PRIMARY KEY,
            Number nvarchar(24) NOT NULL CONSTRAINT UQ_DispatchOrders_Number UNIQUE,
            CustomerId uniqueidentifier NOT NULL REFERENCES dbo.Persons(Id),
            DocumentDate date NOT NULL,
            CreatedBy uniqueidentifier NOT NULL,
            CreatedAtUtc datetime2 NOT NULL,
            AllowImmediateIssue bit NOT NULL,
            TolerancePercent decimal(5,2) NOT NULL,
            Stage nvarchar(20) NOT NULL,
            ReleaseNumber nvarchar(24) NULL,
            ReleaseDate date NULL,
            PreparedAtUtc datetime2 NULL,
            PreparedBy uniqueidentifier NULL,
            ApprovedBy uniqueidentifier NULL,
            RowVersion rowversion NOT NULL
        );
        CREATE UNIQUE INDEX IX_DispatchOrders_ReleaseNumber ON dbo.DispatchOrders(ReleaseNumber) WHERE ReleaseNumber IS NOT NULL;
        CREATE TABLE dbo.DispatchReleaseNumbers (FiscalYear int NOT NULL PRIMARY KEY, LastNumber int NOT NULL);
        CREATE INDEX IX_DispatchOrders_Stage_CreatedAt ON dbo.DispatchOrders(Stage, CreatedAtUtc, Id);
        CREATE TABLE dbo.DispatchOrderItems (
            OrderId uniqueidentifier NOT NULL REFERENCES dbo.DispatchOrders(Id),
            LineNumber int NOT NULL,
            YarnId uniqueidentifier NOT NULL REFERENCES dbo.YarnItems(Id),
            ColorId uniqueidentifier NOT NULL REFERENCES dbo.YarnColors(Id),
            NetKg decimal(18,6) NOT NULL CHECK(NetKg > 0),
            CONSTRAINT PK_DispatchOrderItems PRIMARY KEY (OrderId, LineNumber)
        );
        CREATE TABLE dbo.DispatchReleaseItems (
            OrderId uniqueidentifier NOT NULL,
            OrderLineNumber int NOT NULL,
            LineNumber int NOT NULL,
            WarehouseId uniqueidentifier NOT NULL REFERENCES dbo.Warehouses(Id),
            Packages int NOT NULL CHECK(Packages > 0),
            NetKg decimal(18,6) NOT NULL CHECK(NetKg > 0),
            CONSTRAINT FK_DispatchReleaseItems_OrderLine FOREIGN KEY (OrderId, OrderLineNumber)
                REFERENCES dbo.DispatchOrderItems(OrderId, LineNumber),
            CONSTRAINT PK_DispatchReleaseItems PRIMARY KEY (OrderId, LineNumber)
        );
        """);

    protected override void Down(MigrationBuilder migration) => migration.Sql("""
        DROP TABLE dbo.DispatchReleaseItems;
        DROP TABLE dbo.DispatchOrderItems;
        DROP TABLE dbo.DispatchReleaseNumbers;
        DROP TABLE dbo.DispatchOrders;
        DROP SEQUENCE dbo.DispatchOrderNumbers;
        """);
}
