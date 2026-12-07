using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace YarnTrade.Api.Data.Migrations;

[DbContext(typeof(AppDbContext)), Migration("20261204000200_YarnLookupIndex")]
public sealed class YarnLookupIndex : Migration
{
    protected override void Up(MigrationBuilder migration)
    {
        if (ActiveProvider != "Microsoft.EntityFrameworkCore.SqlServer") return;
        migration.Sql("""
            ALTER TABLE dbo.YarnItems ADD LookupCode AS
                TRANSLATE(REPLACE(LOWER(Code), N'‌', N''), N'يىك۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩', N'ییک01234567890123456789') PERSISTED;
            CREATE INDEX IX_YarnItems_LookupCode ON dbo.YarnItems(LookupCode, IsActive);
            """);
    }

    protected override void Down(MigrationBuilder migration)
    {
        if (ActiveProvider != "Microsoft.EntityFrameworkCore.SqlServer") return;
        migration.Sql("DROP INDEX IX_YarnItems_LookupCode ON dbo.YarnItems; ALTER TABLE dbo.YarnItems DROP COLUMN LookupCode;");
    }
}
