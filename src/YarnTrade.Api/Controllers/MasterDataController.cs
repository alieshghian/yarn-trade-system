using YarnTrade.Api.Security;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Services;
using System.Text.Json;

namespace YarnTrade.Api.Controllers;

[ApiController, Route("api/master-data"), Authorize]
public sealed partial class MasterDataController(AppDbContext db, PersonAccountService personAccounts) : ControllerBase
{
    [RequirePermission("persons.view")]
    [HttpGet("persons")]
    public async Task<object> Persons([FromQuery] string? q, [FromQuery] bool includeInactive = true, [FromQuery] int page = 1, [FromQuery] int pageSize = 50, CancellationToken ct = default, [FromQuery] bool purchaseSuppliersOnly = false)
    {
        var query = db.Persons.AsNoTracking().Include(x => x.Job).Include(x => x.Title).Include(x => x.Nationality).Include(x => x.Roles).Include(x => x.BrandLinks).Include(x => x.CapitalInvestor).AsQueryable();
        if (!includeInactive) query = query.Where(x => x.IsActive);
        if (purchaseSuppliersOnly) query = query.Where(x => x.Job == null || x.Job.Code == "SUPPLIER" || x.Job.Code == "PARTNER"
            || x.Roles.Any(role => role.Role == "Supplier" || role.Role == "ForeignSupplier"));
        if (!string.IsNullOrWhiteSpace(q))
        {
            var term = q.Trim();
            query = query.Where(x => x.PersonCode.Contains(term) || x.DisplayName.Contains(term)
                || (x.FirstName != null && x.FirstName.Contains(term)) || (x.LastName != null && x.LastName.Contains(term))
                || (x.CompanyName != null && x.CompanyName.Contains(term)) || (x.Mobile != null && x.Mobile.Contains(term))
                || (x.Job != null && (x.Job.NameFa.Contains(term) || x.Job.NameEn.Contains(term))));
        }
        var total = await query.CountAsync(ct);
        var take = Math.Clamp(pageSize, 1, 500);
        var entities = await query.OrderBy(x => x.PersonCode).ThenBy(x => x.Id).Skip((Math.Max(page, 1) - 1) * take).Take(take).ToListAsync(ct);
        var ids = entities.Select(x => x.Id).ToArray();
        var linked = await db.BusinessContractVersions.Where(x => x.PartnerPersonId.HasValue && ids.Contains(x.PartnerPersonId.Value)).Select(x => x.PartnerPersonId!.Value).Distinct().ToListAsync(ct);
        var items = entities.Select(x => PersonView.From(x, linked.Contains(x.Id))).ToList();
        return new { items, total, page, pageSize };
    }

    [RequirePermission("persons.view")]
    [HttpGet("persons/latest")]
    public async Task<ActionResult<PersonView>> LatestPerson(CancellationToken ct){var id=await db.Persons.AsNoTracking().OrderByDescending(x=>x.UpdatedAtUtc??x.CreatedAtUtc).ThenByDescending(x=>x.Id).Select(x=>(Guid?)x.Id).FirstOrDefaultAsync(ct);return id is null?NotFound():await PersonById(id.Value,ct);}

    [RequirePermission("persons.view")]
    [HttpGet("persons/{id:guid}")]
    public async Task<ActionResult<PersonView>> PersonById(Guid id, CancellationToken ct)
    {
        var item = await db.Persons.AsNoTracking().Include(x => x.Job).Include(x => x.Title).Include(x => x.Nationality).Include(x => x.Roles).Include(x => x.BrandLinks).Include(x => x.CapitalInvestor).SingleOrDefaultAsync(x => x.Id == id, ct);
        return item is null ? NotFound() : Ok(PersonView.From(item, await LinkedToContract(id, ct)));
    }

    [RequirePermission("persons.create")]
    [HttpPost("persons")]
    public Task<ActionResult<PersonView>> CreatePerson(PersonInput input, CancellationToken ct) => CreatePersonCore(input, false, ct);

    [RequirePermission("settings.edit"), RequirePermission("persons.create")]
    [HttpPost("contract-persons")]
    public async Task<ActionResult<PersonView>> CreateContractPerson(PersonInput input, CancellationToken ct)
    {
        var partnerJob = await db.ParameterValues.SingleOrDefaultAsync(x => x.ParameterType == ParameterType.Job && x.Code == "PARTNER" && x.IsActive, ct);
        if (partnerJob is null) return Conflict(new { code = "PARTNER_ROLE_UNAVAILABLE" });
        input.JobId = partnerJob.Id;
        return await CreatePersonCore(input, true, ct);
    }

    private async Task<ActionResult<PersonView>> CreatePersonCore(PersonInput input, bool contractWorkflow, CancellationToken ct)
    {
        var error = await ValidatePersonAsync(input, null, ct, contractWorkflow);
        if (error is not null) return BadRequest(new { error });
        var person = new Person { Id = Guid.NewGuid(), PersonCode = string.Empty, DisplayName = string.Empty };
        Apply(person, input);
        if (contractWorkflow) person.Roles.Add(new PersonRole { Role = "Partner" });
        db.Persons.Add(person);
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateConcurrencyException) { return AggregateConcurrency.Conflict(); }
        catch (DbUpdateException e) when (e.InnerException is Microsoft.Data.SqlClient.SqlException { Number: 2601 or 2627 } sql && sql.Message.Contains("IX_PersonBrands_BrandId")) { return Conflict(new { error = "این برند هم‌زمان به شخص دیگری اختصاص یافته است.", code = "BRAND_ALREADY_ASSIGNED" }); }
        catch (DbUpdateException) { return Conflict(new { error = "کد شخص تکراری است.", code = "DUPLICATE_PERSON_CODE" }); }
        return CreatedAtAction(nameof(PersonById), new { id = person.Id }, PersonView.From(person));
    }

    [RequirePermission("persons.edit")]
    [HttpPut("persons/{id:guid}")]
    public Task<ActionResult<PersonView>> UpdatePerson(Guid id, PersonInput input, [FromQuery] string? rowVersion, CancellationToken ct) => UpdatePersonCore(id, input, rowVersion, false, ct);

    [RequirePermission("settings.edit"), RequirePermission("persons.edit")]
    [HttpPut("contract-persons/{id:guid}")]
    public Task<ActionResult<PersonView>> UpdateContractPerson(Guid id, PersonInput input, [FromQuery] string? rowVersion, CancellationToken ct) =>
        db.Database.CreateExecutionStrategy().ExecuteAsync(async () => {
            await using var transaction = db.Database.IsRelational() ? await db.Database.BeginTransactionAsync(ct) : null;
            await new BusinessContractService(db).LatestForUpdateAsync(ct);
            var result = await UpdatePersonCore(id, input, rowVersion, true, ct);
            if (result.Result is OkObjectResult && transaction is not null) await transaction.CommitAsync(ct);
            return result;
        });

    private async Task<ActionResult<PersonView>> UpdatePersonCore(Guid id, PersonInput input, string? rowVersion, bool contractWorkflow, CancellationToken ct)
    {
        var person = await db.Persons.Include(x => x.Job).Include(x => x.Roles).Include(x => x.BrandLinks).SingleOrDefaultAsync(x => x.Id == id, ct);
        if (person is null) return NotFound();
        var linked = await LinkedToContract(id, ct);
        var partner = IsPartner(person) || linked;
        if (!contractWorkflow && partner) return PartnerProtected();
        if (contractWorkflow && !partner) return BadRequest(new { code = "CONTRACT_PARTNER_REQUIRED" });
        if (contractWorkflow && linked && await new BusinessContractService(db).HasOperationalTransactionsAsync(ct))
            return Conflict(new { code = "CONTRACT_VERSION_LOCKED" });
        if (contractWorkflow) input.JobId = person.JobId;
        if (!contractWorkflow && (await personAccounts.GetSummaryAsync(id, ct)).HasHistory
            && !string.Equals(input.PersonCode?.Trim(), person.PersonCode, StringComparison.OrdinalIgnoreCase))
            return Conflict(new { code = "PERSON_CODE_IMMUTABLE", error = "کد شخص دارای سابقه عملیاتی قابل تغییر نیست." });
        if (await db.Investors.AnyAsync(x => x.Id == person.CapitalInvestorId && x.InvestorCode == person.PersonCode, ct))
            return Conflict(new { code = "INVESTOR_IDENTITY_MANAGED_BY_CONTRACT" });
        var concurrency = AggregateConcurrency.Apply(db, person, rowVersion);
        if (concurrency is not null) return concurrency;
        var error = await ValidatePersonAsync(input, id, ct, contractWorkflow, person);
        if (error is not null) return BadRequest(new { error });
        Apply(person, input);
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateConcurrencyException) { return AggregateConcurrency.Conflict(); }
        catch (DbUpdateException e) when (e.InnerException is Microsoft.Data.SqlClient.SqlException { Number: 2601 or 2627 } sql && sql.Message.Contains("IX_PersonBrands_BrandId")) { return Conflict(new { error = "این برند هم‌زمان به شخص دیگری اختصاص یافته است.", code = "BRAND_ALREADY_ASSIGNED" }); }
        catch (DbUpdateException) { return Conflict(new { error = "کد شخص تکراری است.", code = "DUPLICATE_PERSON_CODE" }); }
        return Ok(PersonView.From(person, linked));
    }

    [HttpPost("persons/bulk-delete"), RequirePermission("persons.delete")]
    public Task<IActionResult> DeletePersons(DefinitionBulkDeleteInput input,CancellationToken ct) =>
        DefinitionBulkDelete.Run(db,input,(row,token)=>DeletePersonCore(row.Id,row.RowVersion,false,token),ct);
    [RequirePermission("persons.delete")]
    [HttpDelete("persons/{id:guid}")]
    public Task<IActionResult> DeletePerson(Guid id, [FromQuery] string? rowVersion, CancellationToken ct) => DeletePersonCore(id, rowVersion, false, ct);

    [RequirePermission("settings.edit"), RequirePermission("persons.delete")]
    [HttpDelete("contract-persons/{id:guid}")]
    public Task<IActionResult> DeleteContractPerson(Guid id, [FromQuery] string? rowVersion, CancellationToken ct) =>
        db.Database.CreateExecutionStrategy().ExecuteAsync(async () => {
            await using var transaction = db.Database.IsRelational() ? await db.Database.BeginTransactionAsync(ct) : null;
            await new BusinessContractService(db).LatestForUpdateAsync(ct);
            var result = await DeletePersonCore(id, rowVersion, true, ct);
            if (result is NoContentResult && transaction is not null) await transaction.CommitAsync(ct);
            return result;
        });

    private async Task<IActionResult> DeletePersonCore(Guid id, string? rowVersion, bool contractWorkflow, CancellationToken ct)
    {
        var person = await db.Persons.Include(x => x.Roles).Include(x => x.Job).Include(x => x.BrandLinks).SingleOrDefaultAsync(x => x.Id == id, ct);
        if (person is null) return NotFound();
        var linked = await LinkedToContract(id, ct);
        if (!contractWorkflow && (linked || IsPartner(person))) return PartnerProtected();
        if (contractWorkflow && !linked && !IsPartner(person)) return BadRequest(new { code = "CONTRACT_PARTNER_REQUIRED" });
        if (contractWorkflow && linked) return Conflict(new { code = "CONTRACT_PARTNER_STILL_LINKED" });
        if (await db.Investors.AnyAsync(x => x.Id == person.CapitalInvestorId && x.InvestorCode == person.PersonCode, ct))
            return Conflict(new { code = "INVESTOR_IDENTITY_MANAGED_BY_CONTRACT" });
        var concurrency = AggregateConcurrency.Apply(db, person, rowVersion, touch: false);
        if (concurrency is not null) return concurrency;
        var summary = await personAccounts.GetSummaryAsync(id, ct);
        if (person.PartnerKind != PartnerKind.None || summary.HasHistory || summary.BalanceIRR != 0)
            return Conflict(new { error = "حذف شخص فقط در صورت نداشتن سابقه و مانده صفر مجاز است.", code = "PERSON_HAS_HISTORY_OR_BALANCE", summary.BalanceIRR, summary.HasHistory });
        db.PersonRoles.RemoveRange(person.Roles);
        db.PersonBrands.RemoveRange(person.BrandLinks);
        db.Persons.Remove(person);
        await db.SaveChangesAsync(ct);
        return NoContent();
    }

    [RequirePermission("persons.view")]
    [HttpGet("parameters")]
    public async Task<List<ParameterView>> Parameters([FromQuery] ParameterType? type, CancellationToken ct)
    {
        var query = db.ParameterValues.AsNoTracking().Where(x => x.IsActive);
        if (type.HasValue) query = query.Where(x => x.ParameterType == type);
        return await query.OrderBy(x => x.ParameterType).ThenBy(x => x.SortOrder).Select(x => new ParameterView(x.Id, x.ParameterType, x.Code, x.NameFa, x.NameEn, x.TitlePersonType)).ToListAsync(ct);
    }

    [RequirePermission("persons.create")]
    [HttpPost("parameters/titles")]
    public async Task<ActionResult<ParameterView>> CreateTitle(TitleInput input, CancellationToken ct)
    {
        var name = input.Name?.Trim() ?? "";
        if (name.Length is 0 or > 100 || input.PersonType is not (PersonType.Individual or PersonType.Company))
            return BadRequest(new { error = "عنوان (حداکثر ۱۰۰ کاراکتر) و انتخاب حقیقی یا حقوقی الزامی است." });
        var normalized = PersianTextNormalizer.NormalizeName(name == "آقا" ? "آقای" : name);
        var titles = await db.ParameterValues.AsNoTracking().Where(x => x.ParameterType == ParameterType.Title).ToListAsync(ct);
        if (titles.Any(x => PersianTextNormalizer.NormalizeName(x.NameFa == "آقا" ? "آقای" : x.NameFa) == normalized))
            return Conflict(new { error = "این عنوان قبلاً ثبت شده است.", code = "DUPLICATE_TITLE" });
        // The existing unique code index also rejects concurrent submissions of the same normalized title.
        var code = "TITLE_" + Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(normalized)))[..24];
        var title = new ParameterValue { Code = code, NameFa = name, NameEn = name, ParameterType = ParameterType.Title,
            TitlePersonType = input.PersonType, SortOrder = Math.Max(100, titles.Select(x => x.SortOrder).DefaultIfEmpty().Max() + 1) };
        db.ParameterValues.Add(title);
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateException e) when (e.InnerException is Microsoft.Data.SqlClient.SqlException { Number: 2601 or 2627 })
        { return Conflict(new { error = "این عنوان قبلاً ثبت شده است.", code = "DUPLICATE_TITLE" }); }
        return Ok(new ParameterView(title.Id, title.ParameterType, title.Code, title.NameFa, title.NameEn, title.TitlePersonType));
    }

    // One SaveChanges transaction for the complete shared list, with per-change
    // permissions and protected references. No deletion of historical parameters.
    [RequirePermission("persons.view")]
    [HttpPost("parameters/titles/changes")]
    public async Task<IActionResult> ChangeTitles(TitleListChanges input, [FromServices] PermissionService permissions, CancellationToken ct)
    {
        if (input.Items.Count > 200 || input.Removed.Count > 200 || input.PersonType is not (PersonType.Individual or PersonType.Company))
            return BadRequest(new { error = "فهرست عنوان نامعتبر است." });
        var effective = await permissions.GetEffectiveAsync(User, ct);
        var all = await db.ParameterValues.Where(x => x.ParameterType == ParameterType.Title).ToListAsync(ct);
        static string Normalize(string name) => PersianTextNormalizer.NormalizeName(name == "آقا" ? "آقای" : name.Trim());
        var names = input.Items.Select(item => Normalize(item.Name)).ToArray();
        if (input.Items.Any(item => string.IsNullOrWhiteSpace(item.Name) || item.Name.Trim().Length > 100) || names.Distinct().Count() != names.Length)
            return BadRequest(new { error = "عنوان نامعتبر یا تکراری است." });
        if (input.Items.Count > 0 && !names.Contains(Normalize(input.DefaultName)))
            return BadRequest(new { error = "پیش‌فرض باید یکی از گزینه‌های همین فهرست باشد." });
        var existingIds = input.Items.Where(item => item.Id.HasValue).Select(item => item.Id!.Value).ToArray();
        if (existingIds.Distinct().Count() != existingIds.Length || input.Removed.Any(item => item.Id is null || existingIds.Contains(item.Id.Value)))
            return BadRequest(new { error = "شناسهٔ عنوان تکراری یا نامعتبر است." });
        var updates = new List<(ParameterValue Value, string Name)>();
        var removes = new List<ParameterValue>();
        foreach (var item in input.Items.Concat(input.Removed).Where(item => item.Id.HasValue))
        {
            var old = all.SingleOrDefault(value => value.Id == item.Id && value.IsActive);
            if (old is null || old.NameFa != item.ExpectedName) return Conflict(new { error = "فهرست عنوان تغییر کرده است؛ دوباره بارگذاری کنید." });
        }
        foreach (var item in input.Items.Where(item => item.Id.HasValue))
        {
            var old = all.Single(value => value.Id == item.Id);
            if (old.NameFa != item.Name.Trim()) updates.Add((old, item.Name.Trim()));
        }
        foreach (var item in input.Removed) removes.Add(all.Single(value => value.Id == item.Id));
        if (input.Items.Any(item => item.Id is null) && !effective.Contains("persons.create") || updates.Count > 0 && !effective.Contains("persons.edit") || removes.Count > 0 && !effective.Contains("persons.delete")) return Forbid();
        var changed = updates.Select(item => item.Value).Concat(removes).ToArray();
        var changedIds = changed.Select(item => item.Id).ToArray();
        if (changed.Any(item => !item.Code.StartsWith("TITLE_", StringComparison.Ordinal)) || await db.Persons.AnyAsync(person => person.TitleId.HasValue && changedIds.Contains(person.TitleId.Value), ct))
            return Conflict(new { error = "عنوان سیستمی یا استفاده‌شده قابل ویرایش و حذف نیست." });
        foreach (var item in input.Items)
            if (all.Any(old => old.Id != item.Id && !removes.Contains(old) && Normalize(old.NameFa) == Normalize(item.Name) && old.IsActive))
                return Conflict(new { error = "این عنوان قبلاً ثبت شده است." });
        var result = new List<ParameterValue>();
        foreach (var item in input.Items)
        {
            var value = item.Id.HasValue ? all.Single(old => old.Id == item.Id) : all.FirstOrDefault(old => !old.IsActive && Normalize(old.NameFa) == Normalize(item.Name));
            if (value is null)
            {
                var normalized = Normalize(item.Name);
                value = new ParameterValue { ParameterType = ParameterType.Title, Code = "TITLE_" + Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(normalized)))[..24], NameFa = item.Name.Trim(), NameEn = item.Name.Trim(), TitlePersonType = input.PersonType, SortOrder = 100 + all.Count + result.Count };
                db.ParameterValues.Add(value);
            }
            value.IsActive = true;
            if (updates.Any(update => update.Value == value)) { value.NameFa = item.Name.Trim(); value.NameEn = item.Name.Trim(); }
            result.Add(value);
        }
        foreach (var removed in removes) removed.IsActive = false;
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateConcurrencyException) { return AggregateConcurrency.Conflict(); }
        catch (DbUpdateException) { return Conflict(new { error = "تغییر هم‌زمان یا ارتباط وابسته مانع ثبت شد؛ فهرست را دوباره بخوانید." }); }
        var selected = result.FirstOrDefault(value => Normalize(value.NameFa) == Normalize(input.DefaultName));
        return Ok(new { options = result.Select(value => new ParameterView(value.Id, value.ParameterType, value.Code, value.NameFa, value.NameEn, value.TitlePersonType)), defaultId = selected?.Id });
    }

    [RequirePermission("yarns.view")]
    [HttpGet("yarns")]
    public async Task<object> Yarns([FromQuery] string? q, [FromQuery] int page = 1, [FromQuery] int pageSize = 25, CancellationToken ct = default)
    {
        var query = db.YarnItems.AsNoTracking().Include(x => x.YarnType).Where(x => x.IsActive);
        if (!string.IsNullOrWhiteSpace(q)) query = query.Where(x => x.Code.Contains(q) || x.NameFa.Contains(q) || x.NameEn.Contains(q) || x.SearchText.Contains(q));
        return await ListPage.ReadAsync(query.OrderBy(x => x.Code).ThenBy(x => x.Id), page, pageSize, ct);
    }

    [RequirePermission("yarns.create")]
    [HttpPost("yarn-types")]
    public async Task<ActionResult<YarnType>> CreateYarnType(YarnType item, CancellationToken ct)
    {
        item.Id = Guid.NewGuid(); db.YarnTypes.Add(item); await db.SaveChangesAsync(ct); return Ok(item);
    }

    [RequirePermission("yarns.create")]
    [HttpPost("yarns")]
    public async Task<ActionResult<YarnItem>> CreateYarn(YarnItem item, CancellationToken ct)
    {
        item.Id = Guid.NewGuid();
        item.SearchText = PersianTextNormalizer.Normalize($"{item.Code} {item.NameFa} {item.NameEn} {item.Property1Value} {item.Property2Value}");
        db.YarnItems.Add(item); await db.SaveChangesAsync(ct); return Ok(item);
    }

    [RequirePermission("inventory.view")]
    [HttpGet("warehouses")]
    public Task<List<Warehouse>> Warehouses(CancellationToken ct) => db.Warehouses.AsNoTracking().Where(x => x.IsActive).OrderBy(x => x.Code).ToListAsync(ct);

    // Warehouse creation uses the validated warehouse aggregate.
    [RequirePermission("finance.view")]
    [HttpGet("exchange-rates")]
    public Task<List<ExchangeRate>> Rates([FromQuery] DateOnly? from, [FromQuery] DateOnly? to, CancellationToken ct)
    {
        var q = db.ExchangeRates.AsNoTracking().AsQueryable();
        if (from.HasValue) q = q.Where(x => x.RateDate >= from);
        if (to.HasValue) q = q.Where(x => x.RateDate <= to);
        return q.OrderByDescending(x => x.RateDate).ToListAsync(ct);
    }

    [RequirePermission("finance.create")]
    [HttpPost("exchange-rates")]
    public async Task<ActionResult<ExchangeRate>> CreateRate(ExchangeRate item, CancellationToken ct)
    { item.Id = Guid.NewGuid(); db.ExchangeRates.Add(item); await db.SaveChangesAsync(ct); return Ok(item); }

    private async Task<string?> ValidatePersonAsync(PersonInput input, Guid? currentId, CancellationToken ct, bool contractWorkflow = false, Person? current = null)
    {
        if (input.BrandIds is not null)
        {
            var ids = input.BrandIds.Distinct().ToArray();
            if (ids.Length != input.BrandIds.Length || await db.Brands.CountAsync(x => ids.Contains(x.Id), ct) != ids.Length)
                return "برندهای انتخاب‌شده نامعتبر یا تکراری هستند.";
            if (await db.PersonBrands.AnyAsync(x => ids.Contains(x.BrandId) && x.PersonId != currentId, ct))
                return "این برند قبلاً به شخص دیگری اختصاص یافته است.";
            if (input.DefaultBrandId is { } defaultId && !ids.Contains(defaultId))
                return "برند پیش‌فرض باید از برندهای انتخاب‌شدهٔ شخص باشد.";
        }
        else if (input.DefaultBrandId is not null) return "برای تغییر برند پیش‌فرض، برندهای انتخاب‌شده را نیز ارسال کنید.";
        var keepPrimaryCode = current is not null && input.PersonCode.Trim() == current.PersonCode;
        input.PersonCode = keepPrimaryCode ? current!.PersonCode : SerialCode.NormalizeCode(input.PersonCode);
        if (string.IsNullOrWhiteSpace(input.PersonCode) || input.PersonCode.Length > 30) return "کد شخص الزامی و حداکثر ۳۰ کاراکتر است.";
        var job = await db.ParameterValues.Where(x => x.Id == input.JobId && x.ParameterType == ParameterType.Job).Select(x => x.Code).SingleOrDefaultAsync(ct);
        if (input.JobId.HasValue && job is null) return "شغل انتخاب‌شده معتبر نیست.";
        var coding = PersonRoleCoding.ForJob(job);
        var previousRole = PersonRoleCoding.ForJob(current?.Job?.Code)?.Role;
        if (coding is not null && (!keepPrimaryCode || coding.Role != previousRole) && !coding.Matches(input.PersonCode))
            return "کد شخص با قالب نقش انتخاب‌شده مطابقت ندارد.";
        if (input.AdditionalRole is { } additional)
        {
            var extra = PersonRoleCoding.ForJob(additional.Job);
            if (current is null || contractWorkflow || extra is null || extra.Role == coding?.Role || extra.Role == previousRole
                || current.Roles.Any(role => role.Role == extra.Role && role.Code != null))
                return "نقش جدید برای این پرونده قابل افزودن نیست.";
            additional.Code = SerialCode.NormalizeCode(additional.Code);
            if (!extra.Matches(additional.Code)) return "کد نقش جدید با قالب آن مطابقت ندارد.";
            if (additional.Code == input.PersonCode || await PersonCodeOccupied(additional.Code, null, ct))
                return "کد نقش جدید تکراری است.";
        }
        var addingCustomer = PersonRoleCoding.ForJob(input.AdditionalRole?.Job)?.Role == "Customer"
            || coding?.Role == "Customer" && previousRole != "Customer" && current?.Roles.Any(role => role.Role == "Customer") != true;
        var customer = addingCustomer || coding?.Role == "Customer" || current?.Roles.Any(role => role.Role == "Customer") == true;
        if (input.NationalCode is not null)
        {
            input.NationalCode = SerialCode.FormatCode(input.NationalCode);
            if (!PersonRoleCoding.IsNationalCode(input.NationalCode)) return "کد ملی باید دقیقاً ۱۰ رقم باشد.";
        }
        if (customer && (addingCustomer || current is null) && input.NationalCode is null && current?.NationalCode is null)
            return "کد ملی مشتری الزامی است و باید دقیقاً ۱۰ رقم باشد.";
        if (input.CreditLimitIRR < 0) return "مبلغ اعتبار نمی‌تواند منفی باشد.";
        if (input.PreferredLanguage is not ("fa" or "en" or "zh")) return "زبان باید فارسی، انگلیسی یا چینی باشد.";
        input.LastName = Clean(input.LastName) ?? Clean(input.CompanyName);
        if (string.IsNullOrWhiteSpace(input.LastName)) return "نام خانوادگی، نام شرکت یا نام اداره الزامی است.";
        if (input.DirectorName?.Length > 200) return "نام مدیر حداکثر ۲۰۰ کاراکتر است.";
        if (input.PhoneNumbers?.Any(string.IsNullOrWhiteSpace) == true) return "شمارهٔ تلفن نمی‌تواند خالی باشد.";
        if (input.MobileNumbers?.Any(string.IsNullOrWhiteSpace) == true) return "شمارهٔ موبایل نمی‌تواند خالی باشد.";
        if (await PersonCodeOccupied(input.PersonCode, currentId, ct)) return "کد شخص تکراری یا رزروشده است.";
        if (!contractWorkflow && job == "PARTNER")
            return "نقش شریک فقط از مسیر مجاز قرارداد قابل تخصیص است.";
        if (!contractWorkflow && currentId is null && input.TitleId is null) return "عنوان الزامی است.";
        if (!await IsParameterAsync(input.TitleId, ParameterType.Title, ct)) return "عنوان انتخاب‌شده معتبر نیست.";
        var title = await db.ParameterValues.AsNoTracking().SingleOrDefaultAsync(x => x.Id == input.TitleId, ct);
        var titleCode = title?.Code;
        input.PersonType = title?.TitlePersonType ?? (titleCode switch { "MR" or "MRS" => PersonType.Individual, "COMPANY" or "OFFICE" or "INSTITUTE" or "ORGANIZATION" => PersonType.Company, _ => input.PersonType });
        var candidatePeople = db.Persons.AsNoTracking().Where(x => x.Id != currentId && x.PersonType == input.PersonType);
        if (coding is not null)
        {
            var role = coding.Role;
            candidatePeople = candidatePeople.Where(x => x.JobId == input.JobId || x.Roles.Any(item => item.Role == role));
        }
        var candidates = await candidatePeople
            .Select(x => new { x.FirstName, x.LastName, x.CompanyName, TitleCode = x.Title == null ? null : x.Title.Code }).ToListAsync(ct);
        var name = PersianTextNormalizer.NormalizeName(input.LastName!);
        if (candidates.Any(x => PersianTextNormalizer.NormalizeName(x.LastName ?? x.CompanyName ?? "") == name
            && (input.PersonType == PersonType.Individual
                ? PersianTextNormalizer.NormalizeName(x.FirstName ?? "") == PersianTextNormalizer.NormalizeName(input.FirstName ?? "")
                : (x.TitleCode == "OFFICE") == (titleCode == "OFFICE"))))
            return "نام شخص، شرکت یا اداره تکراری است.";
        if (!await IsParameterAsync(input.NationalityId, ParameterType.Nationality, ct)) return "ملیت انتخاب‌شده معتبر نیست.";
        input.ResolvedRole = coding;
        return null;
    }

    private async Task<bool> PersonCodeOccupied(string code, Guid? currentId, CancellationToken ct) =>
        await db.Persons.AnyAsync(x => x.PersonCode == code && x.Id != currentId, ct)
        || await db.PersonRoles.AnyAsync(x => x.Code == code && x.PersonId != currentId, ct)
        || await db.Investors.AnyAsync(x => x.InvestorCode == code, ct);

    private Task<bool> IsParameterAsync(Guid? id, ParameterType type, CancellationToken ct) => id is null
        ? Task.FromResult(true)
        : db.ParameterValues.AnyAsync(x => x.Id == id && x.ParameterType == type && x.IsActive, ct);

    private void Apply(Person person, PersonInput input)
    {
        // Omitted associations preserve legacy clients' existing brands and default.
        if (input.BrandIds is not null)
        {
            db.PersonBrands.RemoveRange(person.BrandLinks.Where(x => !input.BrandIds.Contains(x.BrandId)));
            person.BrandLinks.RemoveAll(x => !input.BrandIds.Contains(x.BrandId));
            foreach (var id in input.BrandIds.Where(id => person.BrandLinks.All(x => x.BrandId != id)))
                person.BrandLinks.Add(new PersonBrand { PersonId = person.Id, BrandId = id });
            person.DefaultBrandId = input.DefaultBrandId;
        }
        var previousCode = person.PersonCode;
        person.PersonCode = input.PersonCode;
        if (input.ResolvedRole is { } role && role.Matches(person.PersonCode)
            && (previousCode != person.PersonCode || person.JobId != input.JobId))
            SaveRoleCode(role.Role, person.PersonCode);
        if (input.AdditionalRole is { } additional)
            SaveRoleCode(PersonRoleCoding.ForJob(additional.Job)!.Role, additional.Code);
        if (input.NationalCode is not null) person.NationalCode = input.NationalCode;
        person.AccountingCode = string.IsNullOrWhiteSpace(input.AccountingCode) ? person.PersonCode : input.AccountingCode.Trim();
        person.PersonType = input.PersonType;
        person.FirstName = input.PersonType == PersonType.Individual ? Clean(input.FirstName) : null;
        person.LastName = Clean(input.LastName);
        person.DirectorName = Clean(input.DirectorName);
        person.CompanyName = null;
        person.DisplayName = input.PersonType == PersonType.Company ? person.LastName! : $"{person.FirstName} {person.LastName}".Trim();
        person.JobId = input.JobId; person.TitleId = input.TitleId; person.NationalityId = input.NationalityId;
        person.PreferredLanguage = input.PreferredLanguage; person.CreditLimitIRR = input.CreditLimitIRR;
        var primaryPhone = Clean(input.Phone) ?? (input.PhoneNumbers is null && person.PhoneNumbersJson is not null ? person.Phone : null);
        var phones = PersonNumberList.Read(input.PhoneNumbers is null ? person.PhoneNumbersJson : JsonSerializer.Serialize(input.PhoneNumbers), primaryPhone);
        person.Phone = primaryPhone ?? phones.FirstOrDefault();
        if (input.PhoneNumbers is not null || person.PhoneNumbersJson is not null) person.PhoneNumbersJson = JsonSerializer.Serialize(phones);
        var primaryMobile = Clean(input.Mobile) ?? (input.MobileNumbers is null && person.MobileNumbersJson is not null ? person.Mobile : null);
        var mobiles = PersonNumberList.Read(input.MobileNumbers is null ? person.MobileNumbersJson : JsonSerializer.Serialize(input.MobileNumbers), primaryMobile);
        person.Mobile = primaryMobile ?? mobiles.FirstOrDefault();
        if (input.MobileNumbers is not null || person.MobileNumbersJson is not null) person.MobileNumbersJson = JsonSerializer.Serialize(mobiles);
        var primaryAddress = Clean(input.Address) ?? (input.Addresses is null && person.AddressesJson is not null ? person.Address : null);
        var addresses = PersonNumberList.Read(input.Addresses is null ? person.AddressesJson : JsonSerializer.Serialize(input.Addresses), primaryAddress);
        person.Address = primaryAddress ?? addresses.FirstOrDefault();
        if (input.Addresses is not null || person.AddressesJson is not null) person.AddressesJson = JsonSerializer.Serialize(addresses);
        person.Notes = Clean(input.Notes);
        person.IsActive = input.IsActive;

        void SaveRoleCode(string role, string code)
        {
            var existing = person.Roles.FirstOrDefault(x => x.Role == role);
            if (existing is not null)
            {
                existing.Code = code;
                return;
            }
            var added = new PersonRole { PersonId = person.Id, Role = role, Code = code };
            person.Roles.Add(added);
            if (db.Entry(person).State != EntityState.Detached) db.PersonRoles.Add(added);
        }
    }

    private static string? Clean(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
    private Task<bool> LinkedToContract(Guid id, CancellationToken ct) => db.BusinessContractVersions.AnyAsync(x => x.PartnerPersonId == id, ct);
    private static bool IsPartner(Person person) => person.PartnerKind != PartnerKind.None || person.Job?.Code == "PARTNER" || person.Roles.Any(x => x.Role == "Partner");
    private static ConflictObjectResult PartnerProtected() => new(new { code = "CONTRACT_PARTNER_MANAGED_BY_CONTRACT", error = "این شخص شریک قرارداد است؛ تغییرات فقط از مسیر قرارداد مجاز است." });
}

public sealed class PersonInput
{
    public Guid[]? BrandIds { get; set; }
    public Guid? DefaultBrandId { get; set; }
    public string PersonCode { get; set; } = string.Empty;
    public string? NationalCode { get; set; }
    public PersonRoleInput? AdditionalRole { get; set; }
    internal PersonRoleCoding? ResolvedRole { get; set; }
    public string? AccountingCode { get; set; }
    public PersonType PersonType { get; set; }
    public string? FirstName { get; set; }
    public string? LastName { get; set; }
    public string? DirectorName { get; set; }
    public string? CompanyName { get; set; }
    public Guid? JobId { get; set; }
    public Guid? TitleId { get; set; }
    public Guid? NationalityId { get; set; }
    public string PreferredLanguage { get; set; } = "fa";
    public decimal CreditLimitIRR { get; set; }
    public string? Phone { get; set; }
    public string[]? PhoneNumbers { get; set; }
    public string? Mobile { get; set; }
    public string[]? MobileNumbers { get; set; }
    public string? Address { get; set; }
    public string[]? Addresses { get; set; }
    public string? Notes { get; set; }
    public bool IsActive { get; set; } = true;
}
public sealed class PersonRoleInput
{
    public string Job { get; set; } = "";
    public string Code { get; set; } = "";
}
public sealed record PersonRoleCodeView(string Role, string Code);

public sealed record TitleInput(string? Name, PersonType? PersonType);
public sealed record ParameterView(Guid Id, ParameterType ParameterType, string Code, string NameFa, string NameEn, PersonType? PersonType = null);
public sealed record PersonView(Guid Id, string PersonCode, string? AccountingCode, PersonType PersonType, string? FirstName, string? LastName,
    string? CompanyName, string DisplayName, Guid? JobId, ParameterView? Job, Guid? TitleId, ParameterView? Title,
    Guid? NationalityId, ParameterView? Nationality, string PreferredLanguage, decimal CreditLimitIRR, string? Phone,
    string? Mobile, string? Address, string? Notes, bool IsActive, byte[] RowVersion)
{
    public Guid[] BrandIds { get; init; } = [];
    public Guid? DefaultBrandId { get; init; }
    public string? DirectorName { get; init; }
    public string[] PhoneNumbers { get; init; } = [];
    public string[] MobileNumbers { get; init; } = [];
    public string[] Addresses { get; init; } = [];
    public bool IsContractPartner { get; init; }
    public bool IsShareholder { get; init; }
    public string? NationalCode { get; init; }
    public string[] Roles { get; init; } = [];
    public PersonRoleCodeView[] RoleCodes { get; init; } = [];
    public static PersonView From(Person x) => From(x, false);
    public static PersonView From(Person x, bool linked) => new(x.Id, x.PersonCode, x.AccountingCode, x.PersonType, x.FirstName, x.LastName ?? x.CompanyName, x.CompanyName,
        x.DisplayName, x.JobId, Map(x.Job), x.TitleId, Map(x.Title), x.NationalityId, Map(x.Nationality), x.PreferredLanguage,
        x.CreditLimitIRR, x.Phone, x.Mobile, x.Address, x.Notes, x.IsActive, x.RowVersion) { DirectorName = x.DirectorName, PhoneNumbers = PersonNumberList.Read(x.PhoneNumbersJson, x.Phone), MobileNumbers = PersonNumberList.Read(x.MobileNumbersJson, x.Mobile),
            IsContractPartner = linked || x.PartnerKind != PartnerKind.None || x.Job?.Code == "PARTNER" || x.Roles.Any(role => role.Role == "Partner"),
            IsShareholder = x.CapitalInvestor?.InvestorCode == x.PersonCode, NationalCode = x.NationalCode,
            Roles = x.Roles.Select(role => role.Role).ToArray(),
            RoleCodes = x.Roles.Where(role => role.Code != null).Select(role => new PersonRoleCodeView(role.Role, role.Code!)).ToArray(),
            Addresses = PersonNumberList.Read(x.AddressesJson, x.Address), BrandIds = x.BrandLinks.Select(b => b.BrandId).ToArray(), DefaultBrandId = x.DefaultBrandId };
    private static ParameterView? Map(ParameterValue? x) => x is null ? null : new(x.Id, x.ParameterType, x.Code, x.NameFa, x.NameEn, x.TitlePersonType);
}

public static class PersianTextNormalizer
{
    public static string NormalizeName(string value) => string.Join(' ', value.Replace('ي', 'ی').Replace('ى', 'ی').Replace('ك', 'ک')
        .Replace('\u200c', ' ').Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries)).ToLowerInvariant();
    public static string Normalize(string value) => string.Join(' ', value.Replace('ي', 'ی').Replace('ك', 'ک').Replace('\u200c', ' ').Split(' ', StringSplitOptions.RemoveEmptyEntries)).Trim().ToLowerInvariant();
}

internal static class PersonNumberList
{
    public static string[] Read(string? json, string? primary)
    {
        string[] values;
        try { values = json is null ? [] : JsonSerializer.Deserialize<string[]>(json) ?? []; }
        catch (JsonException) { values = []; }
        return values.Append(primary ?? "").Where(x => !string.IsNullOrWhiteSpace(x)).Select(x => x.Trim()).Distinct(StringComparer.Ordinal).ToArray();
    }
}

public sealed record TitleListItem(Guid? Id, string Name, string? ExpectedName);
public sealed record TitleListChanges(List<TitleListItem> Items, List<TitleListItem> Removed, string DefaultName, PersonType PersonType);
