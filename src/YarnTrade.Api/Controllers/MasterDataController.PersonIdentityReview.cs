using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Data;
using YarnTrade.Api.Security;
using YarnTrade.Api.Services;

namespace YarnTrade.Api.Controllers;

public sealed partial class MasterDataController
{
    public sealed record PersonIdentityCandidate(Guid Id, string PersonCode, string DisplayName, string? JobCode,
        bool IsActive, bool SameNationalCode, bool SameContact, bool SameName);

    [HttpGet("persons/{id:guid}/identity-candidates")]
    [Authorize(Roles = "Administrator"), RequirePermission("persons.view")]
    public async Task<IActionResult> PersonIdentityCandidates(Guid id, [FromServices] YarnPurchaseRuntime runtime, CancellationToken ct)
    {
        if (!runtime.Restored) return NotFound();
        if (!User.IsInRole("Administrator")) return Forbid();
        var source = await db.Persons.AsNoTracking().Where(person => person.Id == id)
            .Select(person => new { person.DisplayName, person.NationalCode, person.Mobile, person.Phone }).SingleOrDefaultAsync(ct);
        if (source is null) return NotFound();

        var name = AppDbContext.CheckKey(source.DisplayName) ?? "";
        var separator = name.LastIndexOf(' ');
        var prefix = separator >= 4 ? name[..separator] + " " : "";
        var mobile = AppDbContext.CheckKey(source.Mobile) ?? "";
        var phone = AppDbContext.CheckKey(source.Phone) ?? "";
        var national = AppDbContext.CheckKey(source.NationalCode) ?? "";
        var validNational = PersonRoleCoding.IsNationalCode(national);
        var validMobile = mobile.Count(char.IsAsciiDigit) >= 7;
        var validPhone = phone.Count(char.IsAsciiDigit) >= 7;
        var rows =
            from person in db.Persons.AsNoTracking()
            where person.Id != id
            let candidateName = AppDbContext.TranslateLookupCharacters(person.DisplayName, AppDbContext.LookupSourceCharacters, AppDbContext.LookupTargetCharacters)
            let candidateMobile = AppDbContext.TranslateLookupCharacters(person.Mobile ?? "", AppDbContext.LookupSourceCharacters, AppDbContext.LookupTargetCharacters)
            let candidatePhone = AppDbContext.TranslateLookupCharacters(person.Phone ?? "", AppDbContext.LookupSourceCharacters, AppDbContext.LookupTargetCharacters)
            let candidateNational = AppDbContext.TranslateLookupCharacters(person.NationalCode ?? "", AppDbContext.LookupSourceCharacters, AppDbContext.LookupTargetCharacters)
            let sameName = name.Length >= 3 && candidateName == name
            let sameContact = validMobile && (candidateMobile == mobile || candidatePhone == mobile)
                || validPhone && (candidateMobile == phone || candidatePhone == phone)
            let sameNational = validNational && candidateNational == national
            where sameNational || sameContact || sameName || prefix.Length > 0 && candidateName.StartsWith(prefix)
            orderby sameNational descending, sameContact descending, sameName descending, person.PersonCode, person.Id
            select new PersonIdentityCandidate(person.Id, person.PersonCode, person.DisplayName, person.JobId == null ? null : person.Job!.Code,
                person.IsActive, sameNational, sameContact, sameName);
        return Ok(await rows.Take(30).ToArrayAsync(ct));
    }
}
