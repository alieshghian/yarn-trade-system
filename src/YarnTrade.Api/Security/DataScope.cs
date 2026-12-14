using System.Security.Claims;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;

namespace YarnTrade.Api.Security;

public enum DataScopeKind { OwnUser, BusinessRecord }
public sealed record DataScopeRequest(DataScopeKind Kind, Guid? OwnerUserId = null);

[AttributeUsage(AttributeTargets.Method)]
public sealed class CenterScopedAttribute(BusinessAccess access = BusinessAccess.Centers) : Attribute
{
    public BusinessAccess Access { get; } = access;
}

[AttributeUsage(AttributeTargets.Class | AttributeTargets.Method)]
public sealed class CenterAdministrationAttribute : Attribute;

public sealed record BusinessScope(Guid UserId, Guid? PersonId, BusinessAccess Access)
{
    public static BusinessScope Unrestricted { get; } = new(Guid.Empty, null, BusinessAccess.AllCenters);

    public IQueryable<SalesCenterMember> Memberships(AppDbContext db) =>
        db.Set<SalesCenterMember>().Where(member => member.UserId == UserId &&
            db.Set<SalesCenter>().Any(center => center.Id == member.CenterId && center.IsActive));

    public IQueryable<Sale> Sales(AppDbContext db)
    {
        if (Access == BusinessAccess.AllCenters) return db.MaskIndependentCustomers
            ? db.Sales.Where(s=>db.Persons.Any(p=>p.Id==s.CustomerId)) : db.Sales;
        if (Access != BusinessAccess.Centers) return db.Sales.Where(_ => false);
        var memberships = Memberships(db);
        return db.Sales.Where(sale => memberships.Any(member => member.CenterId == sale.SalesCenterId &&
                (member.ViewTeam || PersonId.HasValue && sale.SellerId == PersonId)) &&
            db.Set<SalesCenterWarehouse>().Any(link => link.CenterId == sale.SalesCenterId && link.WarehouseId == sale.WarehouseId) &&
            db.Set<SalesCenterCustomer>().Any(link => link.CenterId == sale.SalesCenterId &&
                link.CustomerId == sale.CustomerId && link.ShowIdentity));
    }

    public IQueryable<Guid> WarehouseIds(AppDbContext db, bool sell = false)
    {
        if (Access == BusinessAccess.AllCenters) return db.Warehouses.Select(warehouse => warehouse.Id);
        if (Access != BusinessAccess.Centers) return db.Warehouses.Where(_ => false).Select(warehouse => warehouse.Id);
        var memberships = Memberships(db);
        return db.Set<SalesCenterWarehouse>().Where(link => (!sell || link.CanSell) &&
            memberships.Any(member => member.CenterId == link.CenterId)).Select(link => link.WarehouseId);
    }

    public IQueryable<Person> Buyers(AppDbContext db)
    {
        if (Access == BusinessAccess.AllCenters) return db.Persons;
        if (Access != BusinessAccess.Centers) return db.Persons.Where(_ => false);
        var memberships = Memberships(db);
        return db.Persons.Where(person => db.Set<SalesCenterCustomer>().Any(link => link.CustomerId == person.Id &&
            link.ShowIdentity && memberships.Any(member => member.CenterId == link.CenterId)));
    }

    public async Task<bool> CanWriteSale(AppDbContext db, Sale sale, CancellationToken ct)
    {
        if (Access == BusinessAccess.AllCenters && db.MaskIndependentCustomers &&
            !await db.Persons.AnyAsync(p=>p.Id==sale.CustomerId,ct)) return false;
        if (Access == BusinessAccess.AllCenters && sale.SalesCenterId is null) return true;
        if (Access is not (BusinessAccess.Centers or BusinessAccess.AllCenters) || sale.SalesCenterId is not Guid centerId)
            return false;
        var memberships = Memberships(db);
        return await db.Set<SalesCenter>().AnyAsync(center => center.Id == centerId && center.IsActive &&
            (Access == BusinessAccess.AllCenters || memberships.Any(member => member.CenterId == center.Id &&
                (member.ViewTeam || PersonId.HasValue && sale.SellerId == PersonId))) &&
            db.Set<SalesCenterWarehouse>().Any(link => link.CenterId == center.Id && link.WarehouseId == sale.WarehouseId && link.CanSell) &&
            db.Set<SalesCenterCustomer>().Any(link => link.CenterId == center.Id && link.CustomerId == sale.CustomerId && link.ShowIdentity) &&
            (Access == BusinessAccess.AllCenters || db.Set<SalesCenterMember>().Any(member => member.CenterId == center.Id &&
                db.Users.Any(user => user.Id == member.UserId && user.PersonId == sale.SellerId && user.IsActive))), ct);
    }
}

public interface IDataScope
{
    Guid? GetUserId(ClaimsPrincipal principal);
    bool Allows(ClaimsPrincipal principal, DataScopeRequest request);
    bool BusinessEnabled { get; }
    Task<BusinessScope> BusinessAsync(ClaimsPrincipal principal, CancellationToken ct, bool fresh = false);
}

// Use the existing request-scoped service and the current user record. Never embed center grants in a session.
public sealed class CurrentUserDataScope(AppDbContext? db = null, IConfiguration? config = null) : IDataScope
{
    public bool BusinessEnabled => config?.GetValue<bool>("DB09:Enabled") == true;
    private Guid? cachedUser;
    private Task<BusinessScope>? cachedScope;

    public Guid? GetUserId(ClaimsPrincipal principal) => principal.Identity?.IsAuthenticated == true &&
        Guid.TryParse(principal.FindFirstValue(ClaimTypes.NameIdentifier), out var userId) ? userId : null;

    public bool Allows(ClaimsPrincipal principal, DataScopeRequest request) => request.Kind == DataScopeKind.OwnUser &&
        GetUserId(principal) is { } userId && request.OwnerUserId == userId;

    public Task<BusinessScope> BusinessAsync(ClaimsPrincipal principal, CancellationToken ct, bool fresh = false)
    {
        if (!BusinessEnabled) return Task.FromResult(BusinessScope.Unrestricted);
        if (GetUserId(principal) is not Guid userId) return Task.FromResult(new BusinessScope(Guid.Empty, null, BusinessAccess.None));
        if (fresh) return LoadAsync(userId, ct);
        if (cachedScope is null || cachedUser != userId)
        {
            cachedUser = userId;
            cachedScope = LoadAsync(userId, ct);
        }
        return cachedScope;
    }

    private async Task<BusinessScope> LoadAsync(Guid userId, CancellationToken ct) =>
        await db!.Users.AsNoTracking().Where(user => user.Id == userId && user.IsActive)
            .Select(user => new BusinessScope(user.Id, user.PersonId, user.BusinessAccess)).SingleOrDefaultAsync(ct)
        ?? new BusinessScope(userId, null, BusinessAccess.None);

    public static Task<BusinessScope> Resolve(IDataScope? scope, ClaimsPrincipal principal, CancellationToken ct) =>
        scope?.BusinessAsync(principal, ct) ?? Task.FromResult(BusinessScope.Unrestricted);
}
