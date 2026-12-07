using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace YarnTrade.Api.Data.Migrations;

[DbContext(typeof(AppDbContext)), Migration("20261204000400_SaleLineOrder")]
public sealed class SaleLineOrder : Migration
{
    protected override void Up(MigrationBuilder migration)
    {
        migration.AddColumn<int>("LineNumber", "SaleItems", nullable: true);
    }

    protected override void Down(MigrationBuilder migration)
    {
        migration.DropColumn("LineNumber", "SaleItems");
    }
}
