using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

[ApiController, Route("api/users/business-scope"), Authorize(Roles = "Administrator"), CenterAdministration]
public sealed class SalesCenterAccessController(AppDbContext db, IDataScope scope) : ControllerBase
{
    public sealed record WarehouseLink(Guid WarehouseId, bool CanSell);
    public sealed record CustomerLink(Guid CustomerId, bool ShowIdentity);
    public sealed record MemberLink(Guid CenterId, bool ViewTeam);
    public sealed record UserAccess(BusinessAccess Access, MemberLink[] Memberships);
    public sealed record CenterSettings(Guid? Id, string Code, string Name, bool IsActive, WarehouseLink[] Warehouses, CustomerLink[] Customers,
        string Kind = "Internal", Guid? ManagerPersonId = null, Guid? SettlementPersonId = null, string? HandoverReference = null);

    [HttpGet, RequirePermission("users.permissions")]
    public async Task<IActionResult> List(CancellationToken ct)
    {
        if (!scope.BusinessEnabled) return NotFound();
        return Ok(new
        {
            Centers = await db.Set<SalesCenter>().AsNoTracking().OrderBy(x => x.Code).ToArrayAsync(ct),
            Warehouses = await db.Warehouses.Where(x => x.IsActive).OrderBy(x => x.Code)
                .Select(x => new { x.Id, x.Code, Name = x.NameFa }).ToArrayAsync(ct)
        });
    }

    [HttpGet("center/{id:guid}"), RequirePermission("users.permissions")]
    public async Task<IActionResult> Center(Guid id, CancellationToken ct)
    {
        if (!scope.BusinessEnabled) return NotFound();
        var center = await db.Set<SalesCenter>().AsNoTracking().SingleOrDefaultAsync(x => x.Id == id, ct);
        return center is null ? NotFound() : Ok(await ReadCenter(center, ct));
    }

    [HttpPut("center"), RequirePermission("users.permissions")]
    public async Task<IActionResult> SaveCenter(CenterSettings input, CancellationToken ct)
    {
        if (!scope.BusinessEnabled) return NotFound();
        var code = input.Code.Trim().ToUpperInvariant();
        var name = input.Name.Trim();
        if (code.Length is 0 or > 40 || name.Length is 0 or > 200 ||
            input.Warehouses.Select(x => x.WarehouseId).Distinct().Count() != input.Warehouses.Length ||
            input.Customers.Select(x => x.CustomerId).Distinct().Count() != input.Customers.Length)
            return BadRequest();
        var persons = new[] { input.ManagerPersonId, input.SettlementPersonId }.OfType<Guid>().Distinct().ToArray();
        if (input.Kind is not ("Internal" or "Independent") ||
            (input.Kind == "Independent") != input.SettlementPersonId.HasValue ||
            await db.Persons.CountAsync(p => persons.Contains(p.Id) && p.IsActive, ct) != persons.Length) return BadRequest();
        var warehouseLinks = input.Warehouses.ToDictionary(x => x.WarehouseId);
        var customerLinks = input.Customers.ToDictionary(x => x.CustomerId);
        var warehouses = warehouseLinks.Keys.ToArray();
        var customers = customerLinks.Keys.ToArray();
        // A previously assigned confidential customer stays valid without revealing their name.
        var retained=CustomerLinks(input.Id).Select(l=>l.Key);
        if (await db.Warehouses.CountAsync(x => warehouses.Contains(x.Id) && x.IsActive, ct) != warehouses.Length ||
            await db.Persons.CountAsync(x => customers.Contains(x.Id) && !retained.Contains(x.Id) && x.IsActive &&
                (x.Job!.Code == "CUSTOMER" || x.Roles.Any(role => role.Role == "Customer")), ct) + await retained.CountAsync(id=>customers.Contains(id),ct) != customers.Length)
            return BadRequest();
        return await db.Database.CreateExecutionStrategy().ExecuteAsync<IActionResult>(async () =>
        {
        await using var tx=await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.Serializable,ct);
        var center = input.Id.HasValue
            ? await db.Set<SalesCenter>().SingleOrDefaultAsync(x => x.Id == input.Id, ct)
            : new SalesCenter { Id = Guid.NewGuid(), Code = code, Name = name };
        if (center is null) return NotFound();
        var close=center.Kind=="Independent" && center.IsActive && !input.IsActive;
        if(input.Id.HasValue && (center.Kind!=input.Kind || center.Kind=="Independent" &&
            (!center.IsActive || center.SettlementPersonId!=input.SettlementPersonId))) return Conflict();
        var before = input.Id.HasValue ? await ReadCenter(center, ct) : null;
        if(close || center.Kind=="Internal" && center.ManagerPersonId.HasValue && center.ManagerPersonId!=input.ManagerPersonId)
        {
            if(before==null || string.IsNullOrWhiteSpace(input.HandoverReference) ||
                !before.Warehouses.ToHashSet().SetEquals(input.Warehouses) || !before.Customers.ToHashSet().SetEquals(input.Customers) ||
                (close ? center.ManagerPersonId!=input.ManagerPersonId : !input.ManagerPersonId.HasValue)) return Conflict();
            var events=db.AuditLogs.Where(a=>a.EntityName==nameof(SalesCenter) && a.EntityId==center.Id.ToString());
            var approval=await events.Where(a=>a.Action=="CenterReconciled" || a.Action=="BusinessScopeChanged")
                .OrderByDescending(a=>a.TimestampUtc).FirstOrDefaultAsync(ct);
            if(approval?.Action!="CenterReconciled" || approval.UserId==scope.GetUserId(User)) return Conflict();
            if(approval.UserId is not Guid reviewer ||
                !await db.Users.AnyAsync(u=>u.Id==reviewer && u.IsActive && u.BusinessAccess==BusinessAccess.AllCenters,ct) ||
                !(await HttpContext.RequestServices.GetRequiredService<PermissionService>().EffectiveForUser(reviewer,ct))
                    .IsSupersetOf(["finance.view","finance.post","center.approve"])) return Conflict();
            var clearance=JsonSerializer.Deserialize<CenterDepositsController.Clearance>(approval.NewValueJson!)!;
            var review=clearance.Review;
            if(review.Reference!=input.HandoverReference || review.Close!=close || review.NextManager!=(close?null:input.ManagerPersonId)) return Conflict();
            var file=await CenterDepositsController.Evidence(db,center.Id,review.AttachmentId,ct);
            if(file==null || file.FileHash!=clearance.FileHash ||
                await events.AnyAsync(a=>a.Action=="CenterHandoverConsumed" && a.NewValueJson==file.FileHash,ct)) return Conflict();
            await using var stream=await HttpContext.RequestServices.GetRequiredService<YarnTrade.Api.Services.AttachmentSecurityService>().OpenVerifiedAsync(file,ct);
            var state=await new CenterDepositsController(db,scope).Reconciliation(center,ct);
            if(state==null || CenterDepositsController.Digest(state)!=review.Digest) return Conflict();
            db.AuditLogs.Add(new AuditLog{Action="CenterHandoverConsumed",EntityName=nameof(SalesCenter),
                EntityId=center.Id.ToString(),UserId=scope.GetUserId(User),NewValueJson=file.FileHash});
        }
        if(close || center.ManagerPersonId!=input.ManagerPersonId) center.ShareCustomerIdentity=false;
        if (!input.Id.HasValue) db.Add(center);
        center.Kind = input.Kind;
        center.ManagerPersonId = input.ManagerPersonId;
        center.SettlementPersonId = input.SettlementPersonId;
        center.Name = name;
        center.Code = code;
        center.IsActive = input.IsActive;
        var warehouseRows = await db.Set<SalesCenterWarehouse>().Where(x => x.CenterId == center.Id).ToArrayAsync(ct);
        foreach (var row in warehouseRows)
        {
            if (!warehouseLinks.Remove(row.WarehouseId, out var link))
            {
                if(center.Kind=="Independent" && (await db.InventoryLayers.AnyAsync(l=>l.WarehouseId==row.WarehouseId && l.RemainingQuantity!=0,ct)
                    || await ReportsController.InventoryFacts(db,db.InventoryMovements.Where(m=>m.WarehouseId==row.WarehouseId)).GroupBy(f=>new{f.Movement.YarnItemId,f.ColorId})
                        .AnyAsync(g=>g.Sum(f=>f.Movement.Quantity)!=0,ct))) return Conflict();
                db.Remove(row);
            }
            else row.CanSell = link.CanSell;
        }
        db.AddRange(warehouseLinks.Values
            .Select(x => new SalesCenterWarehouse { CenterId = center.Id, WarehouseId = x.WarehouseId, CanSell = x.CanSell }));
        var customerRows = await db.Set<SalesCenterCustomer>().Where(x => x.CenterId == center.Id).ToArrayAsync(ct);
        foreach (var row in customerRows)
        {
            if (!customerLinks.Remove(row.CustomerId, out var link) && !customerLinks.Remove(row.AnonymousCode, out link))
            {
                if (before?.Kind=="Independent") return Conflict(new { error="حذف ارتباط محرمانه مجاز نیست." });
                db.Remove(row);
            }
            else row.ShowIdentity = link.ShowIdentity;
        }
        db.AddRange(customerLinks.Values
            .Select(x => new SalesCenterCustomer { CenterId = center.Id, CustomerId = x.CustomerId, ShowIdentity = x.ShowIdentity }));
        Audit(nameof(SalesCenter), center.Id, before, input with { Id = center.Id, Code = code, Name = name });
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateException) { return Conflict(); }
        await tx.CommitAsync(ct);
        return Ok(new { center.Id });
        });
    }

    [HttpGet("{id:guid}"), RequirePermission("users.permissions")]
    public async Task<IActionResult> UserScope(Guid id, CancellationToken ct)
    {
        if (!scope.BusinessEnabled) return NotFound();
        var access = await db.Users.Where(x => x.Id == id).Select(x => (BusinessAccess?)x.BusinessAccess).SingleOrDefaultAsync(ct);
        return access is null ? NotFound() : Ok(new UserAccess(access.Value, await ReadMembers(id, ct)));
    }

    [HttpPut("{id:guid}"), RequirePermission("users.permissions")]
    public async Task<IActionResult> SaveUserScope(Guid id, UserAccess input, CancellationToken ct)
    {
        if (!scope.BusinessEnabled) return NotFound();
        if (scope.GetUserId(User) == id && input.Access != BusinessAccess.None) return Forbid();
        if (!Enum.IsDefined(input.Access) || input.Memberships.Select(x => x.CenterId).Distinct().Count() != input.Memberships.Length ||
            (input.Access == BusinessAccess.Centers) != (input.Memberships.Length > 0))
            return BadRequest();
        var user = await db.Users.SingleOrDefaultAsync(x => x.Id == id, ct);
        if (user is null) return NotFound();
        var centerIds = input.Memberships.Select(x => x.CenterId).ToArray();
        if (await db.Set<SalesCenter>().CountAsync(x => centerIds.Contains(x.Id) && x.IsActive, ct) != centerIds.Length ||
            input.Access == BusinessAccess.Centers && user.PersonId is null ||
            input.Access == BusinessAccess.Partner && (user.PersonId is not Guid personId ||
                !await db.BusinessContractVersions.AnyAsync(x => x.PartnerPersonId == personId, ct)))
            return BadRequest();
        var existing = await db.Set<SalesCenterMember>().Where(x => x.UserId == id).ToArrayAsync(ct);
        Audit(nameof(AppUser), id, new UserAccess(user.BusinessAccess,
            existing.Select(x => new MemberLink(x.CenterId, x.ViewTeam)).ToArray()), input);
        user.BusinessAccess = input.Access;
        user.ConcurrencyStamp = Guid.NewGuid().ToString();
        foreach (var row in existing)
        {
            var link = input.Memberships.SingleOrDefault(x => x.CenterId == row.CenterId);
            if (link is null) db.Remove(row);
            else row.ViewTeam = link.ViewTeam;
        }
        db.AddRange(input.Memberships.Where(x => !existing.Any(row => row.CenterId == x.CenterId))
            .Select(x => new SalesCenterMember { CenterId = x.CenterId, UserId = id, ViewTeam = x.ViewTeam }));
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateException) { return Conflict(); }
        return NoContent();
    }

    private Task<MemberLink[]> ReadMembers(Guid id, CancellationToken ct) =>
        db.Set<SalesCenterMember>().Where(x => x.UserId == id).OrderBy(x => x.CenterId)
            .Select(x => new MemberLink(x.CenterId, x.ViewTeam)).ToArrayAsync(ct);

    private IQueryable<ExposedLink> CustomerLinks(Guid? centerId) =>
        db.Set<SalesCenterCustomer>().Where(x=>x.CenterId==centerId)
            .Select(x=>new ExposedLink { Key=db.MaskIndependentCustomers && !db.Persons.Any(p=>p.Id==x.CustomerId)
                ? x.AnonymousCode : x.CustomerId, ShowIdentity=x.ShowIdentity });

    private sealed class ExposedLink
    {
        public Guid Key { get; init; }
        public bool ShowIdentity { get; init; }
    }

    private async Task<CenterSettings> ReadCenter(SalesCenter center, CancellationToken ct) =>
        new(center.Id, center.Code, center.Name, center.IsActive,
            await db.Set<SalesCenterWarehouse>().Where(x => x.CenterId == center.Id).OrderBy(x => x.WarehouseId)
                .Select(x => new WarehouseLink(x.WarehouseId, x.CanSell)).ToArrayAsync(ct),
            await CustomerLinks(center.Id).OrderBy(x=>x.Key)
                .Select(x => new CustomerLink(x.Key, x.ShowIdentity)).ToArrayAsync(ct), center.Kind, center.ManagerPersonId, center.SettlementPersonId);

    private void Audit(string entity, Guid id, object? before, object after) =>
        db.AuditLogs.Add(new AuditLog { UserId = scope.GetUserId(User), Action = "BusinessScopeChanged", EntityName = entity,
            EntityId = id.ToString(), PreviousValueJson = before is null ? null : JsonSerializer.Serialize(before),
            NewValueJson = JsonSerializer.Serialize(after) });
}
