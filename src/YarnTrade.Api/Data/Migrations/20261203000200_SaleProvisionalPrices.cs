using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace YarnTrade.Api.Data.Migrations;

[DbContext(typeof(AppDbContext)), Migration("20261203000200_SaleProvisionalPrices")]
public sealed class SaleProvisionalPrices : Migration
{
    protected override void Up(MigrationBuilder m) => m.AddColumn<bool>("PriceProvisional","SaleItems",nullable:false,defaultValue:false);
    protected override void Down(MigrationBuilder m) => m.DropColumn("PriceProvisional","SaleItems");
}
