using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using YarnTrade.Api.Data;

namespace YarnTrade.Api.Data.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261211010000_ReceiptDetailsAndDocumentSeries")]
public sealed class ReceiptDetailsAndDocumentSeries : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<string>("ReceiptTrackingNumber", "MoneyDocumentLines", type: "nvarchar(120)", maxLength: 120, nullable: true);
        migrationBuilder.AddColumn<string>("ReceiptVoucherNumber", "MoneyDocumentLines", type: "nvarchar(120)", maxLength: 120, nullable: true);
        migrationBuilder.Sql("""
            IF EXISTS (
                SELECT 1 FROM sys.sequences
                WHERE object_id = OBJECT_ID(N'dbo.CustomerReceiptNumbers', N'SO')
                  AND CONVERT(bigint, current_value) < 1001)
            BEGIN
                DECLARE @next bigint = ISNULL((
                    SELECT MAX(TRY_CONVERT(bigint, SUBSTRING(DocumentNumber, 4, 30))) + 1
                    FROM dbo.MoneyDocuments WHERE DocumentNumber LIKE 'CR-%'), 1001);
                IF @next < 1001 SET @next = 1001;
                DECLARE @statement nvarchar(200) = N'ALTER SEQUENCE dbo.CustomerReceiptNumbers RESTART WITH ' + CONVERT(nvarchar(20), @next);
                EXEC sys.sp_executesql @statement;
            END
            """);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn("ReceiptTrackingNumber", "MoneyDocumentLines");
        migrationBuilder.DropColumn("ReceiptVoucherNumber", "MoneyDocumentLines");
    }
}
