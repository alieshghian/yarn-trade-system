using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using YarnTrade.Api.Data;

namespace YarnTrade.Api.Data.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261211014500_ReceiptDepositBankDetails")]
public sealed class ReceiptDepositBankDetails : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<string>("ReceiptBankName", "MoneyDocumentLines", type: "nvarchar(250)", maxLength: 250, nullable: true);
        migrationBuilder.AddColumn<string>("ReceiptBankBranch", "MoneyDocumentLines", type: "nvarchar(250)", maxLength: 250, nullable: true);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn("ReceiptBankBranch", "MoneyDocumentLines");
        migrationBuilder.DropColumn("ReceiptBankName", "MoneyDocumentLines");
    }
}
