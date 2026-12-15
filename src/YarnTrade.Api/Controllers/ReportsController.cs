using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using YarnTrade.Api.Security;
using Microsoft.AspNetCore.Authorization;
using Microsoft.EntityFrameworkCore;
using System.Globalization;
using System.Security.Claims;
using System.Text;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Services;

namespace YarnTrade.Api.Controllers;

[ApiController, Route("api/reports"), Authorize, EnableRateLimiting(InternetSecurity.Reports)]
public sealed partial class ReportsController(AppDbContext db, YarnPurchaseRuntime? yarnPurchase = null, IDataScope? dataScope = null) : ControllerBase
{
    [RequirePermission("reports.view")]
    [HttpGet("yarn-transactions")]
    public async Task<object> YarnTransactions([FromQuery] Guid? warehouseId, [FromQuery] Guid? yarnItemId,
        [FromQuery] Guid? personId, [FromQuery] DateOnly? from, [FromQuery] DateOnly? to, CancellationToken ct,
        [FromQuery] string? reportLanguage = null, [FromQuery] string? format = null)
    {
        if (reportLanguage is not null && reportLanguage is not ("fa" or "en" or "zh"))
            return BadRequest("Unsupported report language.");
        if (format is not null and not "csv") return BadRequest("Unsupported report format.");
        var query = VisibleMovements();
        if (warehouseId.HasValue) query = query.Where(x => x.WarehouseId == warehouseId);
        if (yarnItemId.HasValue) query = query.Where(x => x.YarnItemId == yarnItemId);
        if (from.HasValue) query = query.Where(x => x.MovementDateUtc >= from.Value.ToDateTime(TimeOnly.MinValue));
        if (to.HasValue) query = query.Where(x => x.MovementDateUtc < to.Value.AddDays(1).ToDateTime(TimeOnly.MinValue));
        if (personId.HasValue)
        {
            if(db.MaskIndependentCustomers && !await db.Persons.AnyAsync(p=>p.Id==personId,ct)) return NotFound();
            var counterpartyPurchases = db.PurchaseInvoices.Where(invoice => invoice.SupplierId == personId).Select(invoice => invoice.Id);
            var counterpartyLines = db.PurchaseInvoiceItems.Where(item => counterpartyPurchases.Contains(item.PurchaseInvoiceId)).Select(item => item.Id);
            var counterpartySales = db.Sales.Where(sale => sale.CustomerId == personId).Select(sale => sale.Id);
            query = query.Where(move =>
                (move.SourceDocumentType == nameof(Sale) || move.SourceDocumentType == "SaleReversal")
                    ? counterpartySales.Contains(move.SourceDocumentId)
                    : move.SourceDocumentType == "YarnPurchaseCargoAllocation" || move.SourceDocumentType == "YarnPurchaseReceiptCorrection"
                        ? move.PurchaseInvoiceItemId.HasValue && counterpartyLines.Contains(move.PurchaseInvoiceItemId.Value)
                        : counterpartyPurchases.Contains(move.SourceDocumentId));
        }
        var movements = await query.OrderBy(x => x.MovementDateUtc).ThenBy(x => x.Id).Take(10_000).ToListAsync(ct);
        var purchaseItemIds = movements.Where(x => x.PurchaseInvoiceItemId.HasValue).Select(x => x.PurchaseInvoiceItemId!.Value).Distinct().ToArray();
        var purchaseItems = await db.PurchaseInvoiceItems.AsNoTracking().Where(x => purchaseItemIds.Contains(x.Id)).ToDictionaryAsync(x => x.Id, ct);
        var purchaseIds = movements.Where(x => x.SourceDocumentType == nameof(PurchaseInvoice)).Select(x => x.SourceDocumentId)
            .Concat(purchaseItems.Values.Select(x => x.PurchaseInvoiceId)).Distinct().ToArray();
        var saleIds = movements.Where(x => x.SourceDocumentType is nameof(Sale) or "SaleReversal").Select(x => x.SourceDocumentId).Distinct().ToArray();
        var purchases = await db.PurchaseInvoices.AsNoTracking().Where(x => purchaseIds.Contains(x.Id)).ToDictionaryAsync(x => x.Id, ct);
        var sales = await db.Sales.AsNoTracking().Where(x => saleIds.Contains(x.Id))
            .Select(s=>new{s.Id,s.SaleNumber,s.SaleDate,Hidden=db.MaskIndependentCustomers && !db.Persons.Any(p=>p.Id==s.CustomerId),
                CustomerId=db.MaskIndependentCustomers && !db.Persons.Any(p=>p.Id==s.CustomerId)
                    ? db.Set<SalesCenterCustomer>().Where(l=>l.CenterId==s.SalesCenterId && l.CustomerId==s.CustomerId)
                        .Select(l=>l.AnonymousCode).FirstOrDefault() : s.CustomerId}).ToDictionaryAsync(x => x.Id, ct);
        var saleItemIds = movements.Where(x => x.SaleItemId.HasValue).Select(x => x.SaleItemId!.Value).Distinct().ToArray();
        var saleItems = await db.SaleItems.AsNoTracking().Where(x => saleItemIds.Contains(x.Id)).ToDictionaryAsync(x => x.Id, ct);
        var containers = (await db.PurchaseContainers.AsNoTracking().Where(x => purchaseIds.Contains(x.PurchaseInvoiceId))
            .Select(x => new { x.PurchaseInvoiceId, x.ContainerNumber }).ToListAsync(ct)).ToLookup(x => x.PurchaseInvoiceId, x => x.ContainerNumber);
        var reportYarnIds = movements.Select(m => m.YarnItemId).Distinct().ToArray();
        var reportWarehouseIds = movements.Select(m => m.WarehouseId).Distinct().ToArray();
        var yarns = await db.YarnItems.AsNoTracking().Where(x => reportYarnIds.Contains(x.Id)).ToDictionaryAsync(x => x.Id, ct);
        var warehouses = await db.Warehouses.AsNoTracking().Where(x => reportWarehouseIds.Contains(x.Id)).ToDictionaryAsync(x => x.Id, ct);

        var rows = movements.Select(m =>
        {
            purchaseItems.TryGetValue(m.PurchaseInvoiceItemId ?? Guid.Empty, out var purchaseItem);
            var purchaseId = m.SourceDocumentType is "YarnPurchaseCargoAllocation" or "YarnPurchaseReceiptCorrection"
                ? purchaseItem?.PurchaseInvoiceId ?? Guid.Empty : m.SourceDocumentId;
            purchases.TryGetValue(purchaseId, out var purchase);
            sales.TryGetValue(m.SourceDocumentId, out var sale);
            var counterpartyId = purchase?.SupplierId ?? sale?.CustomerId;
            saleItems.TryGetValue(m.SaleItemId ?? Guid.Empty, out var saleItem);
            yarns.TryGetValue(m.YarnItemId, out var yarn);
            warehouses.TryGetValue(m.WarehouseId, out var warehouse);
            return new
            {
                m.Id, m.MovementDateUtc, m.MovementType, m.WarehouseId, WarehouseCode = warehouse?.Code,
                m.YarnItemId, YarnCode = yarn?.Code, YarnName = yarn?.ComprehensiveName,
                PersonId = counterpartyId, DocumentType = m.SourceDocumentType, m.SourceDocumentId,
                DocumentNumber = purchase?.InternalNumber ?? sale?.SaleNumber,
                ExternalInvoiceNumber = purchase?.ExternalInvoiceNumber,
                DocumentDate = purchase?.InvoiceDate ?? sale?.SaleDate,
                BillOfLadingNumber = purchase?.BillOfLadingNumber,
                ContainerNumbers = purchase is null ? null : string.Join("، ", containers[purchase.Id]),
                QuantityIn = m.Quantity > 0 ? m.Quantity : 0, QuantityOut = m.Quantity < 0 ? -m.Quantity : 0,
                Unit = purchaseItem?.Unit ?? "KG", PurchaseUnitPriceUSD = purchaseItem?.UnitPriceUSD,
                PurchaseAmountUSD = purchaseItem?.GoodsAmountUSD, SaleUnitPriceIRR = saleItem?.CreditUnitPriceIRR,
                SaleAmountIRR = saleItem?.CreditTotalIRR, m.UnitCostUSD, m.UnitCostIRR, m.PostedAtUtc, Notes=sale?.Hidden==true ? null : m.Notes
            };
        }).Where(x => !personId.HasValue || x.PersonId == personId).ToList();
        if (format == "csv")
        {
            var csv = new StringBuilder("\uFEFFMovementDate,DocumentNumber,YarnCode,QuantityIn,QuantityOut,Unit,UnitCostUSD\r\n");
            foreach (var row in rows)
                csv.Append(row.MovementDateUtc.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)).Append(',')
                    .Append(CsvText(row.DocumentNumber)).Append(',').Append(CsvText(row.YarnCode)).Append(',')
                    .Append(row.QuantityIn.ToString(CultureInfo.InvariantCulture)).Append(',')
                    .Append(row.QuantityOut.ToString(CultureInfo.InvariantCulture)).Append(',')
                    .Append(CsvText(row.Unit)).Append(',')
                    .Append(row.UnitCostUSD.ToString(CultureInfo.InvariantCulture)).Append("\r\n");
            return File(Encoding.UTF8.GetBytes(csv.ToString()), "text/csv; charset=utf-8", "yarn-transactions.csv");
        }
        return new { rows, total = rows.Count, quantityIn = rows.Sum(x => x.QuantityIn), quantityOut = rows.Sum(x => x.QuantityOut),
            reportLanguage = await RecipientLanguage(personId, reportLanguage, ct) };
    }

    [RequirePermission("reports.view")]
    [HttpGet("stock")]
    public async Task<object> Stock([FromQuery] Guid? warehouseId, [FromQuery] Guid? yarnItemId, CancellationToken ct)
    {
        var q = VisibleMovements();
        if (warehouseId.HasValue) q = q.Where(x => x.WarehouseId == warehouseId);
        if (yarnItemId.HasValue) q = q.Where(x => x.YarnItemId == yarnItemId);
        return await q.GroupBy(x => new { x.WarehouseId, x.YarnItemId }).Select(x => new
        {
            x.Key.WarehouseId, x.Key.YarnItemId, Quantity = x.Sum(m => m.Quantity),
            Purchased = x.Where(m => m.MovementType == MovementType.PurchaseReceipt).Sum(m => m.Quantity),
            Sold = -x.Where(m => m.MovementType == MovementType.SaleIssue).Sum(m => m.Quantity)
        }).OrderBy(x => x.WarehouseId).ThenBy(x => x.YarnItemId).ToListAsync(ct);
    }

    [CenterScoped(BusinessAccess.Partner), RequirePermission("reports.view")]
    [HttpGet("partner-ledger/{partnerId:guid}")]
    public async Task<object> PartnerLedger(Guid partnerId, [FromQuery] DateOnly? from, [FromQuery] DateOnly? to, CancellationToken ct,
        [FromQuery] string? reportLanguage = null)
    {
        if (reportLanguage is not null && reportLanguage is not ("fa" or "en" or "zh"))
            return BadRequest("Unsupported report language.");
        var scope = await CurrentUserDataScope.Resolve(dataScope, User, ct);
        if (scope.Access == BusinessAccess.Partner && scope.PersonId != partnerId) return NotFound();
        var q = VisiblePartnerLedger(forceContractScope: scope.Access == BusinessAccess.Partner).Where(x => x.PartnerId == partnerId);
        if (from.HasValue) q = q.Where(x => x.EntryDate >= from);
        if (to.HasValue) q = q.Where(x => x.EntryDate <= to);
        if (scope.Access == BusinessAccess.Partner)
        {
            var permittedRows = await q.OrderBy(x => x.EntryDate).ThenBy(x => x.CreatedAtUtc).ThenBy(x => x.Id)
                .Select(x => new { x.Id, x.EntryDate, x.EntryType, x.DebitIRR, x.CreditIRR, x.DebitUSD, x.CreditUSD }).ToListAsync(ct);
            return new { rows = permittedRows, totals = new { debitIRR = permittedRows.Sum(x => x.DebitIRR), creditIRR = permittedRows.Sum(x => x.CreditIRR), debitUSD = permittedRows.Sum(x => x.DebitUSD), creditUSD = permittedRows.Sum(x => x.CreditUSD) }, reportLanguage = reportLanguage ?? "zh" };
        }
        var rows = await q.OrderBy(x => x.EntryDate).ThenBy(x => x.CreatedAtUtc).ThenBy(x => x.Id).ToListAsync(ct);
        return new { rows, totals = new { debitIRR = rows.Sum(x => x.DebitIRR), creditIRR = rows.Sum(x => x.CreditIRR), debitUSD = rows.Sum(x => x.DebitUSD), creditUSD = rows.Sum(x => x.CreditUSD) },
            reportLanguage = await RecipientLanguage(partnerId, reportLanguage, ct) };
    }

    private IQueryable<PartnerLedgerEntry> VisiblePartnerLedger(bool forceContractScope = false)
    {
        var q = db.PartnerLedgerEntries.AsNoTracking().Where(x => x.IsPosted);
        if (forceContractScope || IsScopedPartner)
        {
            var contracts = VisibleContracts();
            q = q.Where(x => (x.SourceDocumentType == nameof(PurchaseInvoice) && db.PurchaseInvoices.Any(p => p.Id == x.SourceDocumentId
                    && contracts.Contains(p.BusinessContractVersionId)))
                || ((x.SourceDocumentType == nameof(Sale) || x.SourceDocumentType == "SaleReversal") && db.Sales.Any(s => s.Id == x.SourceDocumentId
                    && contracts.Contains(s.BusinessContractVersionId)))
                || (x.SourceDocumentType == nameof(PartnerSettlement) && db.PartnerSettlements.Any(s => s.Id == x.SourceDocumentId
                    && contracts.Contains(s.BusinessContractVersionId))));
        }
        return q;
    }

    private async Task<string?> RecipientLanguage(Guid? personId, string? selectedLanguage, CancellationToken ct)
    {
        if (selectedLanguage is not null || personId is null) return selectedLanguage;
        var recipient = await db.Persons.AsNoTracking().Include(x => x.Nationality).SingleOrDefaultAsync(x => x.Id == personId, ct);
        return recipient?.Nationality?.Code.Trim().ToUpperInvariant() switch {
            "IR" => "fa", "CN" => "zh", _ => recipient?.PreferredLanguage
        };
    }

    [RequirePermission("reports.view")]
    [HttpGet("checks-due")]
    public async Task<IActionResult> ChecksDue([FromQuery] DateOnly through, CancellationToken ct)
    {
        if (IsScopedPartner) return Forbid();
        var checks=db.Checks.AsNoTracking().Where(x => x.DueDate <= through && x.CurrentStatus != CheckStatus.Collected
            && x.CurrentStatus != CheckStatus.Cancelled && x.CurrentStatus != CheckStatus.Returned).OrderBy(x => x.DueDate);
        if(!db.MaskIndependentCustomers) return Ok(await checks.ToListAsync(ct));
        Response.Headers.CacheControl="private, no-store";
        return Ok(await checks.Select(c=>db.Persons.Any(p=>p.Id==c.CustomerId)?c:new Check{
            Id=c.Id,CheckNumber=c.Id.ToString(),BankName=c.BankName,OwnerName="",
            CustomerId=db.Set<SalesCenterCustomer>().Where(l=>l.CustomerId==c.CustomerId &&
                db.TreasuryAccounts.Any(a=>a.Id==c.TreasuryCashboxId && a.SalesCenterId==l.CenterId))
                .Select(l=>l.AnonymousCode).FirstOrDefault(),
            DueDate=c.DueDate,ReceivedDate=c.ReceivedDate,AmountIRR=c.AmountIRR,CurrentStatus=c.CurrentStatus
        }).ToListAsync(ct));
    }

    [RequirePermission("reports.view")]
    [HttpGet("partnership")]
    public async Task<object> Partnership([FromQuery] DateOnly? from, [FromQuery] DateOnly? to, CancellationToken ct)
    {
        var q = db.SaleItems.AsNoTracking().Join(db.Sales.AsNoTracking(), i => i.SaleId, s => s.Id, (i, s) => new { i, s }).Where(x => x.s.Status == DocumentStatus.Posted);
        if (IsScopedPartner)
        {
            var contracts = VisibleContracts();
            q = q.Where(x => contracts.Contains(x.s.BusinessContractVersionId));
        }
        if (from.HasValue) q = q.Where(x => x.s.SaleDate >= from);
        if (to.HasValue) q = q.Where(x => x.s.SaleDate <= to);
        return await q.Select(x => new
        {
            x.s.SaleDate, x.s.SaleNumber,
            CustomerId=db.MaskIndependentCustomers && !db.Persons.Any(p=>p.Id==x.s.CustomerId)
                ? db.Set<SalesCenterCustomer>().Where(l=>l.CenterId==x.s.SalesCenterId && l.CustomerId==x.s.CustomerId)
                    .Select(l=>l.AnonymousCode).FirstOrDefault() : x.s.CustomerId, x.s.SellerId, x.s.WarehouseId, x.i.YarnItemId, x.i.Quantity,
            x.i.CashUnitPriceSnapshotIRR, x.s.ContractCreditDays, x.s.WeightedCreditDays, x.i.CreditUnitPriceIRR,
            CashEquivalentIRR = x.i.CashTotalIRR, CreditSaleIRR = x.i.CreditTotalIRR, x.i.CreditIncreaseIRR,
            CostUSD = x.i.CostUSD, x.i.ExchangeRateSnapshot, CostIRR = x.i.CostIRR, x.i.CashProfitOrLossIRR
        }).OrderBy(x => x.SaleDate).ThenBy(x => x.SaleNumber).ToListAsync(ct);
    }

    private bool IsScopedPartner => yarnPurchase?.Enabled == true
        && User.IsInRole("Partner") && !User.IsInRole("Administrator");

    private static string CsvText(string? value)
    {
        var text = value ?? "";
        if (text.TrimStart() is [var first, ..] && first is '=' or '+' or '-' or '@')
            text = "'" + text;
        return "\"" + text.Replace("\"", "\"\"") + "\"";
    }

    private IQueryable<Guid?> VisibleContracts()
    {
        if (!Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var userId))
            return db.BusinessContractVersions.Where(_ => false).Select(x => (Guid?)x.Id);
        return from contract in db.BusinessContractVersions
               join user in db.Users on contract.PartnerPersonId equals user.PersonId
               where user.Id == userId && user.IsActive && user.PersonId.HasValue
               select (Guid?)contract.Id;
    }

    private IQueryable<InventoryMovement> VisibleMovements()
    {
        var query = db.InventoryMovements.AsNoTracking();
        if (!IsScopedPartner) return query;
        var contracts = VisibleContracts();
        var purchaseItems = from item in db.PurchaseInvoiceItems
                            join invoice in db.PurchaseInvoices on item.PurchaseInvoiceId equals invoice.Id
                            where contracts.Contains(invoice.BusinessContractVersionId)
                            select item.Id;
        var saleItems = from item in db.SaleItems join sale in db.Sales on item.SaleId equals sale.Id
                        where contracts.Contains(sale.BusinessContractVersionId)
                        select item.Id;
        return query.Where(x => x.SaleItemId.HasValue ? saleItems.Contains(x.SaleItemId.Value)
            : x.PurchaseInvoiceItemId.HasValue && purchaseItems.Contains(x.PurchaseInvoiceItemId.Value));
    }
}
