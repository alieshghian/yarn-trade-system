using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace YarnTrade.Api.Data.Migrations;

[DbContext(typeof(AppDbContext)), Migration("20261215000700_CenterSettlement")]
public sealed class CenterSettlement : Migration
{
    protected override void Up(MigrationBuilder migration) => migration.Sql("""
        ALTER TABLE dbo.SalesCenters ADD ShareCustomerIdentity bit NOT NULL CONSTRAINT DF_CenterIdentity DEFAULT 0;
        ALTER TABLE dbo.CenterDeposits ADD
            SourceAccountId uniqueidentifier NULL CONSTRAINT FK_DepositSourceAccountId REFERENCES dbo.TreasuryAccounts(Id),
            DestinationAccountId uniqueidentifier NULL CONSTRAINT FK_DepositDestinationAccountId REFERENCES dbo.TreasuryAccounts(Id),
            ToCenter bit NOT NULL CONSTRAINT DF_DepositDirection DEFAULT 0,
            ReversalRequestedBy uniqueidentifier NULL CONSTRAINT FK_DepositReversalRequestedBy REFERENCES dbo.AspNetUsers(Id),
            ReversalReason nvarchar(300) NULL,
            ReversedAt datetime2 NULL, ReversedBy uniqueidentifier NULL CONSTRAINT FK_DepositReversedBy REFERENCES dbo.AspNetUsers(Id);
        """);

    protected override void Down(MigrationBuilder migration) => migration.Sql("""
        IF EXISTS(SELECT 1 FROM dbo.CenterDeposits WHERE SourceAccountId IS NOT NULL OR ReversalRequestedBy IS NOT NULL)
            THROW 51003,'Settlement history must be retained',1;
        ALTER TABLE dbo.SalesCenters DROP CONSTRAINT DF_CenterIdentity;
        ALTER TABLE dbo.SalesCenters DROP COLUMN ShareCustomerIdentity;
        ALTER TABLE dbo.CenterDeposits DROP CONSTRAINT DF_DepositDirection,FK_DepositSourceAccountId,FK_DepositDestinationAccountId,FK_DepositReversalRequestedBy,FK_DepositReversedBy;
        ALTER TABLE dbo.CenterDeposits DROP COLUMN ToCenter,ReversalReason,ReversedAt,SourceAccountId,DestinationAccountId,ReversalRequestedBy,ReversedBy;
        """);
}
