using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace YarnTrade.Api.Data.Migrations;

[DbContext(typeof(AppDbContext)), Migration("20261215000500_CenterDeposits")]
public sealed class CenterDeposits : Migration
{
    protected override void Up(MigrationBuilder migration) => migration.Sql("""
        ALTER TABLE dbo.SalesCenters ADD Kind nvarchar(16) NOT NULL CONSTRAINT DF_CenterKind DEFAULT 'Internal',
            ManagerPersonId uniqueidentifier NULL CONSTRAINT FK_CenterManager REFERENCES dbo.Persons(Id),
            SettlementPersonId uniqueidentifier NULL CONSTRAINT FK_CenterSettlement REFERENCES dbo.Persons(Id);
        ALTER TABLE dbo.TreasuryAccounts ADD SalesCenterId uniqueidentifier NULL CONSTRAINT FK_TreasuryCenter REFERENCES dbo.SalesCenters(Id);
        ALTER TABLE dbo.MoneyDocuments ADD SalesCenterId uniqueidentifier NULL CONSTRAINT FK_MoneyCenter REFERENCES dbo.SalesCenters(Id),
            SettlementPersonId uniqueidentifier NULL CONSTRAINT FK_MoneySettlement REFERENCES dbo.Persons(Id);
        EXEC(N'CREATE INDEX IX_MoneyDocuments_CenterSettlement ON dbo.MoneyDocuments(SalesCenterId,SettlementPersonId,PersonId)
            INCLUDE(Status,DocumentType,TotalIRR) WHERE SalesCenterId IS NOT NULL');
        CREATE TABLE dbo.CenterDepositOrders(
            SettlementPersonId uniqueidentifier NOT NULL REFERENCES dbo.Persons(Id),
            Id uniqueidentifier PRIMARY KEY, CenterId uniqueidentifier NOT NULL REFERENCES dbo.SalesCenters(Id),
            OrderedBy uniqueidentifier NOT NULL REFERENCES dbo.AspNetUsers(Id), OrderedAt datetime2 NOT NULL DEFAULT SYSUTCDATETIME());
        CREATE INDEX IX_CenterDepositOrders_Center ON dbo.CenterDepositOrders(CenterId,OrderedAt);
        CREATE TABLE dbo.CenterDeposits(
            Id uniqueidentifier PRIMARY KEY DEFAULT NEWID(), OrderId uniqueidentifier NOT NULL REFERENCES dbo.CenterDepositOrders(Id),
            LineNumber int NOT NULL, Recipient nvarchar(250) NOT NULL, NationalCode char(10) NOT NULL,
            Bank nvarchar(250) NOT NULL, Account nvarchar(250) NOT NULL, Amount decimal(18,0) NOT NULL CHECK(Amount>0),
            PaidOn date NULL, Tracking nvarchar(120) NULL, ReportedBy uniqueidentifier NULL REFERENCES dbo.AspNetUsers(Id),
            ConfirmedBy uniqueidentifier NULL REFERENCES dbo.AspNetUsers(Id), ConfirmedAt datetime2 NULL,
            UNIQUE (OrderId,LineNumber),
            CHECK ((PaidOn IS NULL AND Tracking IS NULL AND ReportedBy IS NULL AND ConfirmedAt IS NULL) OR
                   (PaidOn IS NOT NULL AND Tracking IS NOT NULL AND ReportedBy IS NOT NULL)),
            CHECK ((ConfirmedBy IS NULL AND ConfirmedAt IS NULL) OR (ConfirmedBy IS NOT NULL AND ConfirmedAt IS NOT NULL)));
        """);

    protected override void Down(MigrationBuilder migration) => migration.Sql("""
        DROP TABLE dbo.CenterDeposits;
        DROP TABLE dbo.CenterDepositOrders;
        DROP INDEX IX_MoneyDocuments_CenterSettlement ON dbo.MoneyDocuments;
        ALTER TABLE dbo.MoneyDocuments DROP CONSTRAINT FK_MoneyCenter,FK_MoneySettlement;
        ALTER TABLE dbo.TreasuryAccounts DROP CONSTRAINT FK_TreasuryCenter;
        ALTER TABLE dbo.SalesCenters DROP CONSTRAINT FK_CenterManager,FK_CenterSettlement;
        ALTER TABLE dbo.MoneyDocuments DROP COLUMN SalesCenterId,SettlementPersonId;
        ALTER TABLE dbo.TreasuryAccounts DROP COLUMN SalesCenterId;
        ALTER TABLE dbo.SalesCenters DROP CONSTRAINT DF_CenterKind;
        ALTER TABLE dbo.SalesCenters DROP COLUMN Kind,ManagerPersonId,SettlementPersonId;
        """);
}
