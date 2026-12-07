namespace YarnTrade.Api.Domain;

public sealed class SaleWarehouseRelease
{
    public Guid SaleId {get;set;}
    public string Stage {get;set;}="Requested";
    public DateOnly? PhysicalDate {get;set;}
    public Guid? PreparedBy {get;set;}
    public Guid? ApprovedBy {get;set;}
    public Guid? IssuedBy {get;set;}
}
