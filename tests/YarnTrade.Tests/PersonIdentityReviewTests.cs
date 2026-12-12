using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Controllers;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Services;

namespace YarnTrade.Tests;

[Collection("Restored purchase database")]
public sealed class PersonIdentityReviewTests
{
    private const string Connection = "Server=.;Database=YarnTrade_LocalPurchaseRestore_ac221c709d;Trusted_Connection=True;TrustServerCertificate=True";
    private sealed class IdentityRestoreFactAttribute : FactAttribute
    {
        public IdentityRestoreFactAttribute()
        {
            if (!SecurityBaselineTests.IsolatedPurchaseTests && Environment.GetEnvironmentVariable("YARN_PERSON_IDENTITY_SQL_TEST") != "1")
                Skip = "Requires the isolated purchase restore.";
        }
    }

    [IdentityRestoreFact]
    public async Task Admin_review_prioritizes_identity_evidence_without_linking_records()
    {
        await using var fixture = await SecurityBaselineTests.PurchaseFixtureAsync();
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseSqlServer(fixture?.Connection ?? Connection).Options);
        Assert.Equal(fixture?.Id ?? Guid.Parse("477634b1-6254-44ce-9656-0a9ce6d36c86"), await db.Database.SqlQuery<Guid>(
            $"SELECT database_guid AS Value FROM sys.database_recovery_status WHERE database_id=DB_ID()").SingleAsync());
        await using var rollback = await db.Database.BeginTransactionAsync();
        var marker = Guid.NewGuid().ToString("N")[..12];
        var id = Random.Shared.NextInt64(1_000_000_000L, 9_999_999_999L).ToString();
        var phone = "09" + Random.Shared.Next(100_000_000, 999_999_999);
        var source = new Person { PersonCode = marker + "1", DisplayName = marker + " علي كريمي", Mobile = phone, NationalCode = id };
        var exactId = new Person { PersonCode = marker + "2", DisplayName = "Different " + marker, NationalCode = id };
        var exactPhone = new Person { PersonCode = marker + "3", DisplayName = "Another " + marker, Phone = phone };
        var sameName = new Person { PersonCode = marker + "4", DisplayName = marker + " علی کریمی" };
        var similar = new Person { PersonCode = marker + "5", DisplayName = marker + " علی کریمی‌نیا" };
        db.Persons.AddRange(source, exactId, exactPhone, sameName, similar);
        await db.SaveChangesAsync();

        var api = new MasterDataController(db, new PersonAccountService(db))
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() }
        };
        var runtime = new YarnPurchaseRuntime(true, true);
        Assert.IsType<ForbidResult>(await api.PersonIdentityCandidates(source.Id, runtime, default));
        api.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.Role, "Administrator")], "test"));
        Assert.IsType<NotFoundResult>(await api.PersonIdentityCandidates(source.Id, new(true, false), default));
        var result = Assert.IsType<OkObjectResult>(await api.PersonIdentityCandidates(source.Id, runtime, default));
        var rows = Assert.IsType<MasterDataController.PersonIdentityCandidate[]>(result.Value);
        Assert.Equal(new[] { exactId.Id, exactPhone.Id, sameName.Id, similar.Id },
            rows.Where(row => row.PersonCode.StartsWith(marker, StringComparison.Ordinal)).Select(row => row.Id));
        Assert.True(rows.Single(row => row.Id == exactId.Id).SameNationalCode);
        Assert.True(rows.Single(row => row.Id == exactPhone.Id).SameContact);
        Assert.True(rows.Single(row => row.Id == sameName.Id).SameName);
        Assert.False(rows.Single(row => row.Id == similar.Id).SameName);
        Assert.Equal(5, await db.Persons.CountAsync(row => row.PersonCode.StartsWith(marker)));
        await rollback.RollbackAsync();
    }

    [IdentityRestoreFact]
    public async Task Official_branch_search_combines_with_bounded_SQL_history()
    {
        await using var fixture = await SecurityBaselineTests.PurchaseFixtureAsync();
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseSqlServer(fixture?.Connection ?? Connection).Options);
        Assert.Equal(fixture?.Id ?? Guid.Parse("477634b1-6254-44ce-9656-0a9ce6d36c86"), await db.Database.SqlQuery<Guid>(
            $"SELECT database_guid AS Value FROM sys.database_recovery_status WHERE database_id=DB_ID()").SingleAsync());
        var api = new CustomerReceiptsController(db, null!);
        var result = Assert.IsType<OkObjectResult>(await api.ChequeBranches("بانک صنعت و معدن", "۱۱۰۰۱۰۱", default));
        var rows = JsonSerializer.SerializeToElement(result.Value).EnumerateArray().ToArray();
        Assert.InRange(rows.Length, 1, 30);
        Assert.Contains(rows, row => row.GetProperty("BranchCode").GetString() == "1100101"
            && row.GetProperty("BranchName").GetString() == "تهران مرکزی");
    }
}
