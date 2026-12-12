using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using YarnTrade.Api.Data;

namespace YarnTrade.Api.Data.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261211020000_TreasuryAccounts")]
public sealed class TreasuryAccounts : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder) => migrationBuilder.Sql("""
        CREATE TABLE dbo.TreasuryAccounts (
            Id uniqueidentifier NOT NULL PRIMARY KEY, Code nvarchar(20) NOT NULL, Name nvarchar(160) NOT NULL,
            Kind nvarchar(16) NOT NULL, CurrencyCode nvarchar(3) NOT NULL, BankName nvarchar(160) NULL,
            BranchName nvarchar(160) NULL, AccountNumber nvarchar(60) NULL, BankAccountType nvarchar(16) NULL,
            OwnerType nvarchar(16) NULL, OwnerName nvarchar(160) NULL, OwnerIdentifier nvarchar(12) NULL,
            CreatedAtUtc datetime2 NOT NULL, UpdatedAtUtc datetime2 NULL, RowVersion rowversion NOT NULL
        );
        CREATE UNIQUE INDEX IX_TreasuryAccounts_Code ON dbo.TreasuryAccounts(Code);
        INSERT INTO dbo.TreasuryAccounts(Id,Code,Name,Kind,CurrencyCode,CreatedAtUtc)
        VALUES ('40000000-0000-0000-0000-000000000099',N'99',N'صندوق پیش‌فرض ریالی',N'Cashbox',N'IRR','20000101');
        ALTER TABLE dbo.MoneyDocumentLines ADD TreasuryAccountId uniqueidentifier NULL,
             ExternalDepositRecipientName nvarchar(250) NULL, ExternalDepositRecipientNationalCode nvarchar(10) NULL;
        ALTER TABLE dbo.MoneyDocumentLines ADD CONSTRAINT FK_MoneyDocumentLines_TreasuryAccounts_TreasuryAccountId
            FOREIGN KEY (TreasuryAccountId) REFERENCES dbo.TreasuryAccounts(Id);
        CREATE INDEX IX_MoneyDocumentLines_TreasuryAccountId ON dbo.MoneyDocumentLines(TreasuryAccountId);
        ALTER TABLE dbo.Checks ADD TreasuryCashboxId uniqueidentifier NULL;
        ALTER TABLE dbo.Checks ADD CONSTRAINT FK_Checks_TreasuryAccounts_TreasuryCashboxId
            FOREIGN KEY (TreasuryCashboxId) REFERENCES dbo.TreasuryAccounts(Id);
        CREATE INDEX IX_Checks_TreasuryCashboxId ON dbo.Checks(TreasuryCashboxId);
        """);

    protected override void Down(MigrationBuilder migrationBuilder) => migrationBuilder.Sql("""
        ALTER TABLE dbo.Checks DROP CONSTRAINT FK_Checks_TreasuryAccounts_TreasuryCashboxId;
        ALTER TABLE dbo.MoneyDocumentLines DROP CONSTRAINT FK_MoneyDocumentLines_TreasuryAccounts_TreasuryAccountId;
        DROP INDEX IX_Checks_TreasuryCashboxId ON dbo.Checks;
        DROP INDEX IX_MoneyDocumentLines_TreasuryAccountId ON dbo.MoneyDocumentLines;
        ALTER TABLE dbo.Checks DROP COLUMN TreasuryCashboxId;
        ALTER TABLE dbo.MoneyDocumentLines DROP COLUMN TreasuryAccountId, ExternalDepositRecipientName, ExternalDepositRecipientNationalCode;
        DELETE FROM dbo.SystemSettings WHERE [Key] = N'Treasury.Company' OR [Key] LIKE N'Treasury.Defaults.%';
        DROP TABLE dbo.TreasuryAccounts;
        """);
}
