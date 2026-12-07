using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace YarnTrade.Api.Data.Migrations;

[DbContext(typeof(AppDbContext)), Migration("20261204000300_DocumentBrowseIndexes")]
public sealed class DocumentBrowseIndexes : Migration
{
    protected override void Up(MigrationBuilder migration)
    {
        if (ActiveProvider != "Microsoft.EntityFrameworkCore.SqlServer") return;
        migration.Sql("""
            ALTER TABLE dbo.YarnItems ADD BrowseChanged AS COALESCE(UpdatedAtUtc,CreatedAtUtc);
            CREATE INDEX IX_YarnItems_BrowseChanged ON dbo.YarnItems(BrowseChanged DESC,Id);
            CREATE INDEX IX_Sales_Browse ON dbo.Sales(CreatedAtUtc,Id);
            CREATE INDEX IX_PurchaseInvoices_Browse ON dbo.PurchaseInvoices(CreatedAtUtc,Id);
            """);
    }
    protected override void Down(MigrationBuilder migration)
    {
        if (ActiveProvider != "Microsoft.EntityFrameworkCore.SqlServer") return;
        migration.Sql("""
            DROP INDEX IX_PurchaseInvoices_Browse ON dbo.PurchaseInvoices;
            DROP INDEX IX_Sales_Browse ON dbo.Sales;
            DROP INDEX IX_YarnItems_BrowseChanged ON dbo.YarnItems;
            ALTER TABLE dbo.YarnItems DROP COLUMN BrowseChanged;
            """);
    }
}
