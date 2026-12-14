namespace YarnTrade.Api.Domain;

public sealed class TreasuryAccount : AuditedEntity
{
    public static readonly Guid DefaultCashboxId = Guid.Parse("40000000-0000-0000-0000-000000000099");
    public Guid? SalesCenterId { get; internal set; }
    public required string Code { get; init; }
    public required string Name { get; set; }
    public required string Kind { get; init; }
    public required string CurrencyCode { get; init; }
    public string? CashboxCurrencies { get; set; }
    public string? BranchCode { get; set; }
    public string? BranchAddress { get; set; }
    public string? BankName { get; set; }
    public string? BranchName { get; set; }
    public string? AccountNumber { get; set; }
    public string? BankAccountType { get; set; }
    public string? OwnerType { get; set; }
    public string? OwnerName { get; set; }
    public string? OwnerIdentifier { get; set; }
}
