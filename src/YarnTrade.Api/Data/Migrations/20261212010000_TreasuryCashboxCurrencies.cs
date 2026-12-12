using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using YarnTrade.Api.Data;

namespace YarnTrade.Api.Data.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261212010000_TreasuryCashboxCurrencies")]
public sealed class TreasuryCashboxCurrencies : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<string>("CashboxCurrencies", "TreasuryAccounts", maxLength: 15, nullable: true);
        migrationBuilder.AddColumn<string>("BranchCode", "TreasuryAccounts", maxLength: 30, nullable: true);
        migrationBuilder.AddColumn<string>("BranchAddress", "TreasuryAccounts", maxLength: 400, nullable: true);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn("BranchAddress", "TreasuryAccounts");
        migrationBuilder.DropColumn("BranchCode", "TreasuryAccounts");
        migrationBuilder.DropColumn("CashboxCurrencies", "TreasuryAccounts");
    }
}

