using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Controllers;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Services;

namespace YarnTrade.Tests;

public sealed partial class SecurityBaselineTests
{
    [Theory]
    [InlineData("CUSTOMER", "10001", "۱۲۳۴", "۱۰۰۰۲", "10002")]
    [InlineData("SUPPLIER", "1001", "10002", "۱۰۰۲", "1002")]
    [InlineData("SELLER", "S001", "P001", "S۰۰۲", "S002")]
    [InlineData("EMPLOYEE", "P001", "P0001", "P۰۰۲", "P002")]
    public async Task Person_role_code_format_and_suggestion(string job, string first, string invalid, string code, string saved)
    {
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        var (role, title) = await SeedPersonRole(db, job);
        var api = new MasterDataController(db, new PersonAccountService(db));
        var sequences = new SequenceSuggestionsController(db);
        Assert.Equal(first, Suggestion(await sequences.PersonByRole(job, default)));
        var input = new PersonInput { JobId = role.Id, TitleId = title.Id, PersonCode = invalid, LastName = "Role test" };
        Assert.IsType<BadRequestObjectResult>((await api.CreatePerson(input, default)).Result);
        input.PersonCode = code;
        if (job == "CUSTOMER")
        {
            foreach (var bad in new string?[] { null, "۰۱۲۳۴۵۶۷۸", "۰۱۲۳۴۵۶۷۸۹۰", "۰۱۲۳۴۵۶۷۸x" })
            {
                input.NationalCode = bad;
                Assert.IsType<BadRequestObjectResult>((await api.CreatePerson(input, default)).Result);
            }
            input.NationalCode = "۰١۲۳۴۵۶۷۸۹";
        }
        var person = Assert.IsType<PersonView>(Assert.IsType<CreatedAtActionResult>((await api.CreatePerson(input, default)).Result).Value);
        Assert.Equal(saved, person.PersonCode);
        Assert.Equal(saved, Assert.Single(person.RoleCodes).Code);
        if (job == "CUSTOMER") Assert.Equal("0123456789", person.NationalCode);
        Assert.EndsWith("3", Suggestion(await sequences.PersonByRole(job, default)));
    }

    [Fact]
    public async Task Person_role_codes_SQL_preserve_legacy_records_and_share_identity()
    {
        await using var sql = await A4SqlDatabase.CreateLatest(false);
        await using var db = sql.Context();
        var supplier = await db.ParameterValues.SingleAsync(x => x.ParameterType == ParameterType.Job && x.Code == "SUPPLIER");
        var title = await db.ParameterValues.SingleAsync(x => x.ParameterType == ParameterType.Title && x.Code == "MR");
        var existing = new Person { PersonCode = "LEGACY-SUP-1", DisplayName = "Legacy supplier", LastName = "Legacy supplier", JobId = supplier.Id, TitleId = title.Id };
        db.Persons.Add(existing); await db.SaveChangesAsync();
        var api = new MasterDataController(db, new PersonAccountService(db));
        var customerCode = Suggestion(await new SequenceSuggestionsController(db).PersonByRole("CUSTOMER", default));
        var input = new PersonInput { PersonCode = existing.PersonCode, JobId = supplier.Id, TitleId = title.Id,
            LastName = existing.LastName, AdditionalRole = new() { Job = "CUSTOMER", Code = customerCode } };
        var token = Convert.ToBase64String(existing.RowVersion);
        Assert.IsType<BadRequestObjectResult>((await api.UpdatePerson(existing.Id, input, token, default)).Result);
        input.NationalCode = "۰۱۲۳۴۵۶۷۸۹";
        var update = (await api.UpdatePerson(existing.Id, input, token, default)).Result;
        Assert.True(update is OkObjectResult, JsonSerializer.Serialize((update as ObjectResult)?.Value));
        var saved = Assert.IsType<PersonView>(((OkObjectResult)update).Value);
        Assert.Equal(existing.Id, saved.Id);
        Assert.Equal("LEGACY-SUP-1", saved.PersonCode);
        Assert.Equal(new PersonRoleCodeView("Customer", customerCode), Assert.Single(saved.RoleCodes));
        var lookups = new SystemLookupsController(db);
        var customer = Assert.IsType<SystemLookupsController.Item>(Assert.IsType<OkObjectResult>(await lookups.Buyer(existing.Id, default)).Value);
        var supply = Assert.IsType<SystemLookupsController.Item>(Assert.IsType<OkObjectResult>(await lookups.PurchaseSupplier(existing.Id, default)).Value);
        Assert.Equal(existing.Id, customer.Id); Assert.Equal(customerCode, customer.Code);
        Assert.Equal(existing.Id, supply.Id); Assert.Equal("LEGACY-SUP-1", supply.Code);
        Assert.True(await db.ParameterValues.AnyAsync(job => job.Code == "EMPLOYEE"));
    }

    private static string Suggestion(ActionResult<object> result) =>
        JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(result.Result).Value).GetProperty("suggestion").GetString()!;

    private static async Task<(ParameterValue, ParameterValue)> SeedPersonRole(AppDbContext db, string job)
    {
        var role = new ParameterValue { ParameterType = ParameterType.Job, Code = job, NameFa = job, NameEn = job };
        var title = new ParameterValue { ParameterType = ParameterType.Title, Code = "MR", NameFa = "آقای", NameEn = "Mr." };
        db.AddRange(role,title); await db.SaveChangesAsync();
        return (role,title);
    }
}
