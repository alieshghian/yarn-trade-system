using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using YarnTrade.Api.Data;

namespace YarnTrade.Api.Data.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261211013000_ReceiptDocumentNumberSeries")]
public sealed class ReceiptDocumentNumberSeries : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder) =>
        migrationBuilder.CreateSequence<long>("ReceiptDocumentNumbers", startValue: 1001L);

    protected override void Down(MigrationBuilder migrationBuilder) =>
        migrationBuilder.DropSequence("ReceiptDocumentNumbers");
}
