using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace YarnTrade.Api.Data.Migrations;

[DbContext(typeof(AppDbContext)), Migration("20261204000900_PersonRoleCodes")]
public sealed class PersonRoleCodes : Migration
{
    private static readonly Guid EmployeeJobId = new("51000000-0000-0000-0000-000000000011");
    protected override void Up(MigrationBuilder migration)
    {
        migration.AddColumn<string>("NationalCode", "Persons", maxLength: 10, nullable: true);
        migration.AddColumn<string>("Code", "PersonRoles", maxLength: 5, nullable: true);
        migration.CreateIndex("IX_PersonRoles_Code", "PersonRoles", "Code", unique: true, filter: "[Code] IS NOT NULL");
        migration.InsertData("ParameterValues",
            ["Id", "Code", "CreatedAtUtc", "IsActive", "NameEn", "NameFa", "ParameterType", "SortOrder"],
            ["uniqueidentifier", "nvarchar(50)", "datetime2", "bit", "nvarchar(150)", "nvarchar(150)", "int", "int"],
            [EmployeeJobId, "EMPLOYEE", new DateTime(2026, 7, 27, 0, 0, 0, DateTimeKind.Utc), true, "Employee", "پرسنل", 0, 95]);
    }

    protected override void Down(MigrationBuilder migration)
    {
        migration.Sql("UPDATE Persons SET JobId = NULL WHERE JobId = '51000000-0000-0000-0000-000000000011'");
        migration.DeleteData("ParameterValues", "Id", "uniqueidentifier", EmployeeJobId);
        migration.DropIndex("IX_PersonRoles_Code", "PersonRoles");
        migration.DropColumn("Code", "PersonRoles");
        migration.DropColumn("NationalCode", "Persons");
    }
}
