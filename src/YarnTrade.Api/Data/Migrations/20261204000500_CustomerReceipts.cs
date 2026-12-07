using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace YarnTrade.Api.Data.Migrations;

[DbContext(typeof(AppDbContext)), Migration("20261204000500_CustomerReceipts")]
public sealed class CustomerReceipts : Migration
{
    protected override void Up(MigrationBuilder m)
    {
        m.CreateSequence<long>("CustomerReceiptNumbers");
        m.AddColumn<Guid>("ReceiptRequestId", "MoneyDocuments", nullable: true);
        m.AddColumn<string>("ReceiptRequestHash", "MoneyDocuments", maxLength: 64, nullable: true);
        m.AddColumn<Guid>("ReceiptSaleId", "MoneyDocuments", nullable: true);
        m.AddColumn<DateOnly>("ReceiptBaseDate", "MoneyDocuments", nullable: true);
        m.AddColumn<int>("LineNumber", "MoneyDocumentLines", nullable: true);
        m.CreateIndex("IX_MoneyDocuments_ReceiptRequestId", "MoneyDocuments", "ReceiptRequestId", unique: true,
            filter: "[ReceiptRequestId] IS NOT NULL");
        m.CreateIndex("IX_MoneyDocuments_ReceiptSaleId", "MoneyDocuments", "ReceiptSaleId");
        m.CreateIndex("IX_MoneyDocuments_DocumentDate_Id", "MoneyDocuments", new[] { "DocumentDate", "Id" },
            filter: "[ReceiptRequestId] IS NOT NULL");
        m.AddForeignKey("FK_MoneyDocuments_Sales_ReceiptSaleId", "MoneyDocuments", "ReceiptSaleId", "Sales",
            principalColumn: "Id", onDelete: ReferentialAction.Restrict);
        m.CreateIndex("IX_MoneyDocumentLines_CheckId", "MoneyDocumentLines", "CheckId", filter: "[CheckId] IS NOT NULL");

        // Historical duplicates keep their original numbers. One existing row reserves each number
        // so neither entry point can accept it again, including under concurrent posting.
        foreach (var column in new[] { "CheckNumber", "SayadNumber" })
        {
            var key = column + "Key";
            m.AddColumn<string>(key, "Checks", maxLength: 450, nullable: true);
            m.Sql($"""
                WITH numbered AS (
                    SELECT Id, canonical, ROW_NUMBER() OVER (PARTITION BY canonical ORDER BY Id) AS ordinal
                    FROM dbo.Checks
                    CROSS APPLY (VALUES (TRANSLATE(LTRIM(RTRIM([{column}])),
                        N'يىك۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩', N'ییک01234567890123456789'))) numbers(canonical)
                    WHERE LEN(canonical) BETWEEN 1 AND 450
                )
                UPDATE c SET [{key}] = n.canonical
                FROM dbo.Checks c JOIN numbered n ON n.Id = c.Id WHERE n.ordinal = 1;
                """);
            m.CreateIndex("IX_Checks_" + key, "Checks", key, unique: true, filter: $"[{key}] IS NOT NULL");
        }
    }

    protected override void Down(MigrationBuilder m)
    {
        m.DropForeignKey("FK_MoneyDocuments_Sales_ReceiptSaleId", "MoneyDocuments");
        foreach (var key in new[] { "CheckNumberKey", "SayadNumberKey" })
        {
            m.DropIndex("IX_Checks_" + key, "Checks");
            m.DropColumn(key, "Checks");
        }
        m.DropIndex("IX_MoneyDocumentLines_CheckId", "MoneyDocumentLines");
        m.DropIndex("IX_MoneyDocuments_DocumentDate_Id", "MoneyDocuments");
        m.DropIndex("IX_MoneyDocuments_ReceiptRequestId", "MoneyDocuments");
        m.DropIndex("IX_MoneyDocuments_ReceiptSaleId", "MoneyDocuments");
        foreach (var key in new[] { "ReceiptRequestId", "ReceiptRequestHash", "ReceiptSaleId", "ReceiptBaseDate" })
            m.DropColumn(key, "MoneyDocuments");
        m.DropColumn("LineNumber", "MoneyDocumentLines");
        m.DropSequence("CustomerReceiptNumbers");
    }
}
