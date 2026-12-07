using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Controllers;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;

namespace YarnTrade.Tests;

public sealed class IranianBankBranchesTests
{
    [Fact]
    public async Task Branch_lookup_searches_official_codes_and_keeps_manually_recorded_branches()
    {
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        db.Checks.Add(new Check { CheckNumber = "123", BankName = "بانک صنعت و معدن", BranchCode = "890099", BranchName = "شعبه محلی", OwnerName = "Test" });
        await db.SaveChangesAsync();
        var api = new CustomerReceiptsController(db, null!);
        async Task<(string? Code, string? Name)[]> Search(string term)
        {
            var value = Assert.IsType<OkObjectResult>(await api.ChequeBranches("بانک صنعت و معدن", term, default)).Value;
            return JsonSerializer.SerializeToElement(value).EnumerateArray()
                .Select(row => (row.GetProperty("BranchCode").GetString(), row.GetProperty("BranchName").GetString())).ToArray();
        }
        Assert.Equal(("1100101", "تهران مرکزی"), (await Search("۱۱۰۰۱۰۱"))[0]);
        Assert.Equal(("101", "تهران مرکزی"), (await Search("۱۰۱"))[0]);
        Assert.Contains(("1100101", "تهران مرکزی"), await Search("تهران مرکزی"));
        Assert.Equal(("890099", "شعبه محلی"), Assert.Single(await Search("۸۹۰۰۹۹")));
        var banks = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(await api.ChequeBanks("مرکزی", default)).Value);
        Assert.Contains(banks.EnumerateArray(), bank => bank.GetString() == "بانک مرکزی ج.ا.ا");
    }
}
