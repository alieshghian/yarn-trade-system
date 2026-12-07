using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace YarnTrade.Api.Data.Migrations;

[DbContext(typeof(AppDbContext)), Migration("20261204000100_PersonIdentifierLookup")]
public sealed class PersonIdentifierLookup : Migration
{
    // Physical search indexes only. Person creation/editing continues to write
    // the original fields. SQL Server maintains the normalized values atomically.
    private static readonly string[] Fields=["PersonCode","DisplayName","Mobile","Phone"];
    protected override void Up(MigrationBuilder migration)
    {
        if(ActiveProvider!="Microsoft.EntityFrameworkCore.SqlServer")return;
        foreach(var field in Fields)
        {
            migration.Sql($"ALTER TABLE dbo.Persons ADD [Lookup{field}] AS CONVERT(nvarchar(250),TRANSLATE([{field}],N'يىك۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩',N'ییک01234567890123456789')) PERSISTED");
            migration.Sql($"CREATE INDEX [IX_Persons_Lookup{field}] ON dbo.Persons([Lookup{field}])");
        }
    }

    protected override void Down(MigrationBuilder migration)
    {
        if(ActiveProvider!="Microsoft.EntityFrameworkCore.SqlServer")return;
        foreach(var field in Fields)
        {
            migration.Sql($"DROP INDEX [IX_Persons_Lookup{field}] ON dbo.Persons");
            migration.Sql($"ALTER TABLE dbo.Persons DROP COLUMN [Lookup{field}]");
        }
    }
}
