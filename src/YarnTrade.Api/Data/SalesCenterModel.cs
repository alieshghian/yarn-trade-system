using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;

namespace YarnTrade.Api.Data;

public sealed class SalesCenter
{
    public Guid Id { get; init; }
    public string Kind { get; set; } = "Internal";
    public bool ShareCustomerIdentity { get; set; }
    public Guid? ManagerPersonId { get; set; }
    public Guid? SettlementPersonId { get; set; }
    public required string Code { get; set; }
    public required string Name { get; set; }
    public bool IsActive { get; set; } = true;
}

public sealed class SalesCenterMember
{
    public Guid UserId { get; init; }
    public Guid CenterId { get; init; }
    public bool ViewTeam { get; set; }
}

public sealed class SalesCenterWarehouse
{
    public Guid CenterId { get; init; }
    public Guid WarehouseId { get; init; }
    public bool CanSell { get; set; }
}

public sealed class SalesCenterCustomer
{
    public Guid CenterId { get; init; }
    public Guid CustomerId { get; init; }
    public Guid AnonymousCode { get; init; } = Guid.NewGuid();
    public bool ShowIdentity { get; set; }
}

internal static class SalesCenterModel
{
    internal static void Configure(ModelBuilder builder)
    {
        var center = builder.Entity<SalesCenter>();
        center.ToTable("SalesCenters", t => t.UseSqlOutputClause(false));
        center.Property(x => x.ShareCustomerIdentity).IsConcurrencyToken();
        center.Property(x => x.ManagerPersonId).IsConcurrencyToken();
        center.Property(x => x.SettlementPersonId).IsConcurrencyToken();
        center.Property(x => x.Kind).HasMaxLength(16);
        center.Property(x => x.Code).HasMaxLength(40);
        center.Property(x => x.Name).HasMaxLength(200);
        center.HasIndex(x => x.Code).IsUnique();

        var member = builder.Entity<SalesCenterMember>();
        member.ToTable("SalesCenterMembers");
        member.HasKey(x => new { x.UserId, x.CenterId });
        member.HasOne<AppUser>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Restrict);
        member.HasOne<SalesCenter>().WithMany().HasForeignKey(x => x.CenterId).OnDelete(DeleteBehavior.Restrict);

        var warehouse = builder.Entity<SalesCenterWarehouse>();
        warehouse.ToTable("SalesCenterWarehouses");
        warehouse.HasKey(x => new { x.CenterId, x.WarehouseId });
        warehouse.HasOne<SalesCenter>().WithMany().HasForeignKey(x => x.CenterId).OnDelete(DeleteBehavior.Restrict);
        warehouse.HasOne<Warehouse>().WithMany().HasForeignKey(x => x.WarehouseId).OnDelete(DeleteBehavior.Restrict);

        var customer = builder.Entity<SalesCenterCustomer>();
        customer.ToTable("SalesCenterCustomers");
        customer.HasKey(x => new { x.CenterId, x.CustomerId });
        customer.HasOne<SalesCenter>().WithMany().HasForeignKey(x => x.CenterId).OnDelete(DeleteBehavior.Restrict);
        customer.HasOne<Person>().WithMany().HasForeignKey(x => x.CustomerId).OnDelete(DeleteBehavior.Restrict);

        var sale = builder.Entity<Sale>();
        sale.HasOne<SalesCenter>().WithMany().HasForeignKey(x => x.SalesCenterId).OnDelete(DeleteBehavior.Restrict);
        sale.HasIndex(x => new { x.SalesCenterId, x.SaleDate, x.Id });
    }
}
