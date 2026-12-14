using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace YarnTrade.Api.Data.Migrations;

[DbContext(typeof(AppDbContext)), Migration("20261215000600_CenterCustody")]
public sealed class CenterCustody : Migration
{
    protected override void Up(MigrationBuilder migration)
    {
        migration.Sql("""
            ALTER TABLE dbo.CenterDepositOrders ALTER COLUMN SettlementPersonId uniqueidentifier NULL;
            UPDATE dbo.SalesCenters SET Kind='Independent' WHERE Kind IN ('Commission','Contractual');
            ALTER TABLE dbo.SalesCenters ADD CONSTRAINT CK_CenterKind CHECK(
                (Kind='Internal' AND SettlementPersonId IS NULL) OR
                (Kind='Independent' AND SettlementPersonId IS NOT NULL));
            ALTER TABLE dbo.SalesCenterCustomers ADD AnonymousCode uniqueidentifier NOT NULL
                CONSTRAINT DF_CenterCustomerCode DEFAULT NEWID();
            """);
        migration.Sql("""
            CREATE TRIGGER dbo.GuardCenterParty ON dbo.SalesCenters AFTER UPDATE AS
            BEGIN
              SET NOCOUNT ON;
              IF EXISTS (SELECT 1 FROM inserted i JOIN deleted d ON i.Id=d.Id
                  WHERE (i.Kind<>d.Kind OR i.SettlementPersonId<>d.SettlementPersonId)
                    AND (EXISTS(SELECT 1 FROM dbo.MoneyDocuments WITH (HOLDLOCK) WHERE SalesCenterId=i.Id)
                      OR EXISTS(SELECT 1 FROM dbo.CenterDepositOrders WITH (HOLDLOCK) WHERE CenterId=i.Id)
                      OR EXISTS(SELECT 1 FROM dbo.Sales WITH (HOLDLOCK) WHERE SalesCenterId=i.Id)))
                THROW 51002,'Settlement party is bound to prior activity',1;
            END
            """);
    }

    protected override void Down(MigrationBuilder migration) => migration.Sql("""
        IF EXISTS(SELECT 1 FROM dbo.CenterDepositOrders WHERE SettlementPersonId IS NULL)
            THROW 51003,'Cannot assign a personal balance to an internal center',1;
        DROP TRIGGER dbo.GuardCenterParty;
        ALTER TABLE dbo.SalesCenters DROP CONSTRAINT CK_CenterKind;
        ALTER TABLE dbo.SalesCenterCustomers DROP CONSTRAINT DF_CenterCustomerCode;
        ALTER TABLE dbo.SalesCenterCustomers DROP COLUMN AnonymousCode;
        ALTER TABLE dbo.CenterDepositOrders ALTER COLUMN SettlementPersonId uniqueidentifier NOT NULL;
        """);
}
