using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;

namespace YarnTrade.Api.Services;

public sealed record PersonAccountSummary(decimal BalanceIRR, bool HasHistory);

public sealed class PersonAccountService(AppDbContext db)
{
    // Call inside the balance-changing transaction, before any inventory lock.
    public async Task<Person> LockAccountAsync(Guid personId, CancellationToken ct) =>
        await LockAccountOrDefaultAsync(personId, ct) ?? throw new InvalidOperationException("Account does not exist.");

    public async Task<Person?> LockAccountOrDefaultAsync(Guid personId, CancellationToken ct)
    {
        var people = await db.Persons.FromSqlInterpolated($"""
            SELECT * FROM [Persons] WITH (UPDLOCK, HOLDLOCK, ROWLOCK, FORCESEEK)
            WHERE [Id] = {personId}
            """).AsNoTracking().ToListAsync(ct);
        return people.SingleOrDefault();
    }

    public async Task<PersonAccountSummary> GetSummaryAsync(Guid personId, CancellationToken ct = default)
    {
        var balance = await GetBalanceAsync(personId, ct: ct);

        var hasHistory = await db.PurchaseInvoices.AnyAsync(x => x.SupplierId == personId, ct)
            || await db.Sales.AnyAsync(x => x.CustomerId == personId || x.SellerId == personId, ct)
            || await db.MoneyDocuments.AnyAsync(x => x.PersonId == personId, ct)
            || await db.Checks.AnyAsync(x => x.CustomerId == personId, ct)
            || await db.CheckOperations.AnyAsync(x => x.RelatedPersonId == personId, ct)
            || await db.Warehouses.AnyAsync(x => x.OwnerPersonId == personId || x.CustodianPersonId == personId, ct)
            || await db.PriceListItems.AnyAsync(x => x.SellerId == personId, ct)
            || await db.CreditRateRules.AnyAsync(x => x.SellerId == personId, ct)
            || await db.PartnerShareRules.AnyAsync(x => x.SellerId == personId, ct)
            || await db.PartnerLedgerEntries.AnyAsync(x => x.PartnerId == personId, ct)
            || await db.PartnerSettlements.AnyAsync(x => x.PartnerId == personId, ct);

        return new(balance, hasHistory);
    }

    // A re-deposit alone does not clear a dishonoured check. Restore the credit only on collection.
    public IQueryable<Guid> UnpaidChecks(DateOnly? asOf = null)
    {
        var events = db.CheckOperations.Where(o => !asOf.HasValue || DateOnly.FromDateTime(o.OperationDateUtc) <= asOf.Value);
        return events.Where(o => o.ToStatus == CheckStatus.Bounced &&
            !events.Any(e => e.CheckId == o.CheckId && e.ToStatus == CheckStatus.Collected)).Select(o => o.CheckId);
    }

    public async Task<decimal> GetBalanceAsync(Guid personId, DateOnly? asOf = null, CancellationToken ct = default, Guid? centerId = null)
    {
        var postedSales = await db.Sales.AsNoTracking()
            .Where(x => (!centerId.HasValue || x.SalesCenterId==centerId) && x.CustomerId == personId && (!asOf.HasValue || x.SaleDate <= asOf.Value) && x.Status == DocumentStatus.Posted && (x.SaleMode == SaleMode.Credit || x.SalesCenterId != null))
            .SumAsync(x => (decimal?)(x.SaleMode == SaleMode.Credit ? x.TotalCreditSaleIRR : x.TotalCashEquivalentIRR), ct) ?? 0m;
        var receipts = await db.MoneyDocuments.AsNoTracking()
            .Where(x => (!centerId.HasValue || x.SalesCenterId==centerId) && x.PersonId == personId && (!asOf.HasValue || x.DocumentDate <= asOf.Value) && x.Status == DocumentStatus.Posted && x.DocumentType == MoneyDocumentType.Receipt)
            .SumAsync(x => (decimal?)x.TotalIRR, ct) ?? 0m;
        var payments = await db.MoneyDocuments.AsNoTracking()
            .Where(x => (!centerId.HasValue || x.SalesCenterId==centerId) && x.PersonId == personId && (!asOf.HasValue || x.DocumentDate <= asOf.Value) && x.Status == DocumentStatus.Posted && x.DocumentType == MoneyDocumentType.Payment)
            .SumAsync(x => (decimal?)x.TotalIRR, ct) ?? 0m;

        var unpaid = UnpaidChecks(asOf);
        var bounced = await db.MoneyDocumentLines.Where(l => l.CheckId.HasValue && unpaid.Contains(l.CheckId.Value) &&
            db.MoneyDocuments.Any(d => d.Id==l.MoneyDocumentId && (!centerId.HasValue || d.SalesCenterId==centerId) && d.PersonId==personId && d.SalesCenterId!=null &&
            d.Status==DocumentStatus.Posted && d.DocumentType==MoneyDocumentType.Receipt &&
            (!asOf.HasValue || d.DocumentDate<=asOf.Value))).SumAsync(l=>l.AmountIRR,ct);
        return postedSales + payments - receipts + bounced;
    }
}
