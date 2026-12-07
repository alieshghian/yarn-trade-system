using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace YarnTrade.Api.Data.Migrations;

[DbContext(typeof(AppDbContext)), Migration("20261205000200_ReceiptThirdPartyDeposits")]
public sealed class ReceiptThirdPartyDeposits : Migration
{
    protected override void Up(MigrationBuilder migration) => migration.Sql("""
        CREATE TABLE dbo.ReceiptThirdPartyDeposits (
            MoneyDocumentLineId uniqueidentifier NOT NULL PRIMARY KEY REFERENCES dbo.MoneyDocumentLines(Id) ON DELETE CASCADE,
            RecipientId uniqueidentifier NOT NULL REFERENCES dbo.Persons(Id),
            RecipientName nvarchar(250) NOT NULL
        );
        CREATE INDEX IX_ReceiptThirdPartyDeposits_RecipientId ON dbo.ReceiptThirdPartyDeposits(RecipientId);
        """);

    protected override void Down(MigrationBuilder migration) => migration.DropTable("ReceiptThirdPartyDeposits");
}
