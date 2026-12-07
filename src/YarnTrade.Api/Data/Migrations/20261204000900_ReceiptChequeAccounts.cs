using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace YarnTrade.Api.Data.Migrations;

[DbContext(typeof(AppDbContext)), Migration("20261204000900_ReceiptChequeAccounts")]
public sealed class ReceiptChequeAccounts : Migration
{
    protected override void Up(MigrationBuilder migration)
    {
        migration.AddColumn<string>("DrawerNationalCode", "Checks", maxLength: 10, nullable: true);
        migration.AddColumn<string>("BranchCode", "Checks", maxLength: 30, nullable: true);
        migration.CreateIndex("IX_Checks_DrawerNationalCode", "Checks", "DrawerNationalCode", filter: "[DrawerNationalCode] IS NOT NULL");
        migration.CreateIndex("IX_Checks_CustomerId_ReceivedDate", "Checks", new[] {"CustomerId", "ReceivedDate"});
    }

    protected override void Down(MigrationBuilder migration)
    {
        migration.DropIndex("IX_Checks_DrawerNationalCode", "Checks");
        migration.DropIndex("IX_Checks_CustomerId_ReceivedDate", "Checks");
        migration.DropColumn("DrawerNationalCode", "Checks");
        migration.DropColumn("BranchCode", "Checks");
    }
}
