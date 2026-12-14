using System.Data.SqlTypes;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Controllers;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Services;

public sealed record PurchasePostingConfirmation(Guid UserId, bool DiscrepancyAccepted, string ComparisonSnapshotJson);
public sealed record SalePostingResult(Guid SaleId, byte[] RowVersion);
public sealed record PurchasePostingResult(Guid InvoiceId, byte[] RowVersion);

public sealed partial class PostingService(AppDbContext db, PersonAccountService personAccounts, PermissionService permissions,
    YarnPurchaseRuntime? yarnPurchase = null, IHttpContextAccessor? requestContext = null, IDataScope? dataScope = null)
{
    private readonly BusinessContractService contracts = new(db);
    private static readonly Guid IranianPartnerId = Guid.Parse("11111111-1111-1111-1111-111111111111");
    private static readonly Guid ChinesePartnerId = Guid.Parse("22222222-2222-2222-2222-222222222222");

    public async Task<PurchasePostingResult> PostPurchaseAsync(Guid invoiceId, Guid warehouseId, CancellationToken ct)
        => await PostPurchaseAsync(invoiceId, warehouseId, null, ct);

    public async Task<PurchasePostingResult> PostPurchaseAsync(Guid invoiceId, Guid warehouseId, PurchasePostingConfirmation? confirmation, CancellationToken ct)
    {
        var tracked = db.ChangeTracker.Entries<PurchaseInvoice>().SingleOrDefault(x => x.Entity.Id == invoiceId);
        byte[]? expectedVersion = tracked?.Property(x => x.RowVersion).OriginalValue.ToArray();
        var retry = false;
        return await db.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            if (retry) db.ChangeTracker.Clear();
            retry = true;
            await using var transaction = await db.Database.BeginTransactionAsync(ct);
            var invoice = await db.PurchaseInvoices.Include(x => x.Items).Include(x => x.Costs).SingleAsync(x => x.Id == invoiceId, ct);
            expectedVersion ??= invoice.RowVersion.ToArray();
            if (!invoice.RowVersion.SequenceEqual(expectedVersion)) throw new DbUpdateConcurrencyException("Purchase changed before posting.");
            db.Entry(invoice).Property(x => x.RowVersion).OriginalValue = expectedVersion;
            await PostPurchaseCoreAsync(invoice, warehouseId, confirmation, ct);
            await transaction.CommitAsync(ct);
            return new PurchasePostingResult(invoice.Id, invoice.RowVersion.ToArray());
        });
    }

    private async Task PostPurchaseCoreAsync(PurchaseInvoice invoice, Guid warehouseId, PurchasePostingConfirmation? confirmation, CancellationToken ct)
    {
        if (invoice.Status != DocumentStatus.Draft) throw new InvalidOperationException("Only draft purchases can be posted.");
        if (invoice.Items.Count == 0 || invoice.Items.Any(x => x.YarnItemId is null || x.NetWeight <= 0))
            throw new InvalidOperationException("All purchase lines must be mapped and have positive net weight.");
        if (Math.Abs(invoice.Items.Sum(x => x.NetWeight) - invoice.TotalNetWeight) > 0.01m)
            throw new InvalidOperationException("Item net weights do not reconcile with invoice total.");
        if (invoice.PurchaseOrderId.HasValue && confirmation is null)
            throw new InvalidOperationException("Commerce confirmation is required for an invoice created from a purchase order.");
        if (YarnPurchaseEnabled
            && await db.Database.SqlQuery<Guid>($"""
                SELECT a.Id AS Value FROM dbo.YarnPurchaseCargoAllocations a WITH (HOLDLOCK)
                JOIN dbo.PurchaseInvoiceItems i ON i.Id = a.PurchaseInvoiceItemId
                WHERE i.PurchaseInvoiceId = {invoice.Id} AND a.Status = 'Allocated'
                """).AnyAsync(ct))
            throw new InvalidOperationException("This purchase must be physically received by container.");
        var contractVersion = await contracts.ResolveForDateAsync(invoice.InvoiceDate, ct);
        invoice.BusinessContractVersionId = contractVersion.Id;

        foreach (var item in invoice.Items)
            AddPurchaseInventory(invoice, item, warehouseId, item.NetWeight, nameof(PurchaseInvoice), invoice.Id, DateTime.UtcNow);

        var chineseCostContribution = invoice.Costs.Where(x => x.ResponsiblePartner == PartnerKind.Chinese
            && BusinessContractRules.ShouldCountCostTowardCapital(contractVersion.CostResponsibilitiesJson, x.CostType)).Sum(x => x.AmountUSD);
        db.PartnerLedgerEntries.Add(new PartnerLedgerEntry
        {
            PartnerId = ChinesePartnerId,
            EntryDate = invoice.InvoiceDate,
            EntryType = "PurchaseAndFreightContribution",
            DescriptionFa = $"خرید و حمل فاکتور {invoice.ExternalInvoiceNumber}",
            DescriptionEn = $"Purchase and freight for invoice {invoice.ExternalInvoiceNumber}",
            CreditUSD = invoice.GoodsTotal + invoice.InternationalFreight + chineseCostContribution,
            SourceDocumentType = nameof(PurchaseInvoice),
            SourceDocumentId = invoice.Id,
            IsPosted = true
        });
        var iranianCostTotal = invoice.Costs.Where(x => x.ResponsiblePartner == PartnerKind.Iranian
            && BusinessContractRules.ShouldCountCostTowardCapital(contractVersion.CostResponsibilitiesJson, x.CostType)).Sum(x => x.AmountUSD);
        if (iranianCostTotal > 0)
            db.PartnerLedgerEntries.Add(new PartnerLedgerEntry
            {
                PartnerId = IranianPartnerId,
                EntryDate = invoice.InvoiceDate,
                EntryType = "IranianImportCostContribution",
                DescriptionFa = $"هزینه‌های واردات فاکتور {invoice.ExternalInvoiceNumber}",
                DescriptionEn = $"Iran-side import costs for invoice {invoice.ExternalInvoiceNumber}",
                CreditUSD = iranianCostTotal,
                SourceDocumentType = nameof(PurchaseInvoice),
                SourceDocumentId = invoice.Id,
                IsPosted = true
            });

        invoice.Status = DocumentStatus.Posted;
        invoice.PostedAtUtc = DateTime.UtcNow;
        if (invoice.PurchaseOrderId.HasValue)
        {
            var order = await db.PurchaseOrders.SingleAsync(x => x.Id == invoice.PurchaseOrderId.Value, ct);
            order.Status = PurchaseOrderStatus.Completed;
            order.CompletedAtUtc = DateTime.UtcNow;
        }
        if (confirmation is not null)
            db.AuditLogs.Add(new AuditLog
            {
                UserId = confirmation.UserId, Action = confirmation.DiscrepancyAccepted ? "ConfirmPurchaseWithDiscrepancy" : "ConfirmPurchase",
                EntityName = nameof(PurchaseInvoice), EntityId = invoice.Id.ToString(), NewValueJson = confirmation.ComparisonSnapshotJson
            });
        db.AuditLogs.Add(Audit("Post", invoice));
        await db.SaveChangesAsync(ct);
    }

    public Task<SalePostingResult> PostSaleAsync(Guid saleId, ClaimsPrincipal actor, bool creditLimitOverrideRequested, CancellationToken ct) =>
        PostSaleTransaction(saleId,actor,creditLimitOverrideRequested,null,ct);

    public Task<SalePostingResult> FinalizeReleasedSale(Guid saleId,ClaimsPrincipal actor,DateOnly invoiceDate,CancellationToken ct) =>
        PostSaleTransaction(saleId,actor,false,invoiceDate,ct);

    private async Task<SalePostingResult> PostSaleTransaction(Guid saleId, ClaimsPrincipal actor, bool creditLimitOverrideRequested, DateOnly? invoiceDate,CancellationToken ct)
    {
        HashSet<string> effectivePermissions;
        using (PerformanceRequestTiming.Stage(requestContext?.HttpContext, "post-permission"))
            effectivePermissions = await permissions.GetEffectiveAsync(actor, ct);
        if (actor.Identity?.IsAuthenticated != true || !Guid.TryParse(actor.FindFirstValue(ClaimTypes.NameIdentifier), out var actorId) ||
            !effectivePermissions.Contains("sales.post"))
            throw new SalePostingRejectedException(403, new { code = "SALE_POST_FORBIDDEN", permission = "sales.post",
                error = "شما مجوز قطعی‌کردن فروش را ندارید." });

        // Keep A4's original client token across SQL transient retries; never adopt a newer sale version.
        var tracked = db.ChangeTracker.Entries<Sale>().SingleOrDefault(x => x.Entity.Id == saleId);
        byte[]? expectedVersion = tracked?.Property(x => x.RowVersion).OriginalValue.ToArray();
        var retry = false;
        return await db.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            if (retry) db.ChangeTracker.Clear();
            retry = true;
            await using var transaction = await db.Database.BeginTransactionAsync(ct);
            using var transactionTimer = PerformanceRequestTiming.Stage(requestContext?.HttpContext, "transaction");
            var sale = await db.Sales.Include(x => x.Items).Include(x => x.PaymentSchedules).SingleAsync(x => x.Id == saleId, ct);
            var currentRights = await RequireSaleScope(sale, actor, ct) ?? effectivePermissions;
            expectedVersion ??= sale.RowVersion.ToArray();
            if (!sale.RowVersion.SequenceEqual(expectedVersion)) throw new DbUpdateConcurrencyException("Sale changed before posting.");
            db.Entry(sale).Property(x => x.RowVersion).OriginalValue = expectedVersion;
            if(invoiceDate.HasValue)
            {
                var release=await db.SaleWarehouseReleases.SingleOrDefaultAsync(r=>r.SaleId==sale.Id,ct);
                if(release?.PhysicalDate==null || invoiceDate.Value<release.PhysicalDate.Value || invoiceDate>DateOnly.FromDateTime(DateTime.Today))
                    throw new SalePostingRejectedException(400,new {error="تاریخ فاکتور باید از روز خروج انبار تا امروز باشد."});
                sale.SaleDate=invoiceDate.Value;
            }
            await PostSaleCoreAsync(sale, actorId, creditLimitOverrideRequested,
                currentRights.Contains("sales.creditOverride"), ct);
            await transaction.CommitAsync(ct);
            return new SalePostingResult(sale.Id, sale.RowVersion.ToArray());
        });
    }

    private async Task<HashSet<string>?> RequireSaleScope(Sale sale, ClaimsPrincipal actor, CancellationToken ct,
        string permission = "sales.post", bool alsoPost = false, bool approving = false)
    {
        if (dataScope?.BusinessEnabled != true) return null;
        var currentRights = await permissions.GetEffectiveAsync(actor, ct, fresh: true);
        var scope = await dataScope.BusinessAsync(actor, ct, fresh: true);
        if (!currentRights.Contains(permission) || alsoPost && !currentRights.Contains("sales.post") ||
            !await scope.CanWriteSale(db, sale, ct) || approving &&
            !await (from membership in db.UserRoles join role in db.Roles on membership.RoleId equals role.Id
                    where membership.UserId == scope.UserId && (role.Name == "Administrator" || role.Name == "Manager")
                    select role.Id).AnyAsync(ct))
            throw new SalePostingRejectedException(403, new { code = "SALE_SCOPE_FORBIDDEN" });
        return currentRights;
    }

    private async Task PostSaleCoreAsync(Sale sale, Guid actorId, bool overrideRequested, bool overrideAuthorized, CancellationToken ct)
    {
        using var validation = PerformanceRequestTiming.Stage(requestContext?.HttpContext, "validation");
        if (sale.Status != DocumentStatus.Draft)
            throw new SalePostingRejectedException(409, new
            {
                code = "SALE_ALREADY_FINALIZED", error = "فقط پیش‌نویس فروش قابل ثبت قطعی است."
            });
        if (sale.Items.Count == 0 || sale.Items.Any(x => x.Quantity <= 0))
            throw new SalePostingRejectedException(400,new { code="SALE_NET_WEIGHT_REQUIRED",error="برای ثبت نهایی، وزن خالص هر ردیف باید بیشتر از صفر باشد." });
        if(sale.Items.Any(i=>i.PriceProvisional))
            throw new SalePostingRejectedException(409,new {code="SALE_PRICE_PROVISIONAL",error="قیمت علی‌الحساب است. ابتدا قیمت قطعی هر ردیف را تأیید کنید."});
        if (sale.Items.Any(x => x.CashUnitPriceSnapshotIRR <= 0 || x.PackageCount is <= 0 || x.GrossWeight < x.Quantity))
            throw new SalePostingRejectedException(400,new { code="SALE_LINE_INVALID",error="قیمت یا تعداد بسته نامعتبر است یا وزن ناخالص از وزن خالص کمتر است." });
        sale.BusinessContractVersionId = (await contracts.ResolveForDateAsync(sale.SaleDate, ct)).Id;

        var overrideUsed = await CheckSaleCreditAsync(sale, overrideRequested, overrideAuthorized, ct);
        var authority = await SalePostingAuthority.ResolveAsync(db, sale.SaleDate, ct);
        var saleDateUsdRate = authority.UsdRate;
        var method = authority.CostingMethod;

        sale.TotalCashEquivalentIRR = sale.Items.Sum(x => x.Quantity * x.CashUnitPriceSnapshotIRR);
        sale.TotalCreditSaleIRR = sale.Items.Sum(x => x.Quantity * (sale.SaleMode == SaleMode.Credit ? x.CreditUnitPriceIRR : x.CashUnitPriceSnapshotIRR));
        sale.TotalCreditIncreaseIRR = sale.TotalCreditSaleIRR - sale.TotalCashEquivalentIRR;
        if (sale.PaymentSchedules.Count > 0)
        {
            foreach (var row in sale.PaymentSchedules)
            {
                row.ExchangeRate = saleDateUsdRate;
                row.DueDaysFromSale = row.DueDate.DayNumber - sale.SaleDate.DayNumber;
            }
            try
            {
                BusinessCalculations.ValidatePaymentTotal(sale.TotalCreditSaleIRR,
                    sale.PaymentSchedules.Select(x => (x.AmountIRR, x.AmountUSD, x.ExchangeRate)), authority.PaymentToleranceIRR);
            }
            catch (InvalidOperationException)
            {
                throw new SalePostingRejectedException(409, new { code = "SALE_PAYMENT_TOTAL_MISMATCH",
                    error = "جمع برنامه پرداخت با مبلغ فروش و تلورانس مجاز تطابق ندارد." });
            }
            sale.WeightedCreditDays = BusinessCalculations.CalculateWeightedDueDays(sale.PaymentSchedules.Select(x =>
                (x.AmountIRR + x.AmountUSD * (x.ExchangeRate ?? 0m), x.DueDaysFromSale)));
            sale.WeightedDueDate = BusinessCalculations.CalculateWeightedDueDate(sale.SaleDate, sale.WeightedCreditDays);
        }
        else { sale.WeightedCreditDays = 0; sale.WeightedDueDate = null; }

        validation?.Dispose();
        var release = await db.SaleWarehouseReleases.SingleOrDefaultAsync(r=>r.SaleId==sale.Id,ct);
        if (release != null && release.Stage != "Issued")
            throw new SalePostingRejectedException(409,new {code="WAREHOUSE_RELEASE_REQUIRED",error="خروج فیزیکی حواله هنوز ثبت نشده است."});
        if (release == null)
            await IssueSaleInventory(sale,method,saleDateUsdRate,sale.SaleDate,ct);
        else if(sale.SaleDate < release.PhysicalDate)
            throw new SalePostingRejectedException(400,new {error="تاریخ صدور فاکتور را بعد از خروج انبار تعیین کنید."});
        else
        {
            if (sale.Items.Any(item => item.YarnColorId.HasValue))
                await ReadIssuedStock(sale, await InventoryDemand(sale, ct), ct);
            if (sale.Items.Any(i => i.ExchangeRateSnapshot != saleDateUsdRate))
                await ValueReleasedInventory(sale, saleDateUsdRate, ct);
        }
        foreach (var item in sale.Items)
        {
            item.CashTotalIRR = item.Quantity * item.CashUnitPriceSnapshotIRR;
            item.CreditTotalIRR = item.Quantity * (sale.SaleMode == SaleMode.Credit ? item.CreditUnitPriceIRR : item.CashUnitPriceSnapshotIRR);
            item.CreditIncreaseIRR = item.CreditTotalIRR - item.CashTotalIRR;
            item.CashProfitOrLossIRR = item.CashTotalIRR - item.CostIRR;
        }
        await PostPartnerShares(sale, ct);
        sale.Status = DocumentStatus.Posted;
        sale.PostedAtUtc = DateTime.UtcNow;
        db.AuditLogs.Add(Audit("Post", sale));
        db.AuditLogs.Add(new AuditLog
        {
            UserId = actorId, Action = "SalePostingAuthority", EntityName = nameof(Sale), EntityId = sale.Id.ToString(),
            NewValueJson = JsonSerializer.Serialize(new
            {
                exchangeRateId = authority.RateId, rateDate = authority.RateDate, usdRate = authority.UsdRate,
                costingMethod = authority.CostingMethod.ToString(), paymentToleranceIRR = authority.PaymentToleranceIRR,
                creditOverrideUsed = overrideUsed, creditOverrideApproverUserId = overrideUsed ? (Guid?)actorId : null
            })
        });
        await db.SaveChangesAsync(ct);
    }

    private async Task IssueSaleInventory(Sale sale, CostingMethod method, decimal saleDateUsdRate, DateOnly physicalDate, CancellationToken ct)
    {
        var demand = await InventoryDemand(sale, ct);
        Dictionary<(Guid Warehouse, Guid Yarn), List<InventoryLayer>> lockedLayers;
        using (PerformanceRequestTiming.Stage(requestContext?.HttpContext, "stock-lock-query"))
            lockedLayers = await LockDemandLayers(demand, ct);
        PerformanceRequestTiming.StockLocked(requestContext?.HttpContext);
        foreach (var group in demand.GroupBy(part => part.Key))
        {
            var required = group.Sum(part => part.Quantity);
            var available = EligibleLayers(lockedLayers, group.Key).Where(x => x.RemainingQuantity > 0).Sum(x => x.RemainingQuantity);
            if (available < required)
                throw new SalePostingRejectedException(409, new
                {
                    code = "INSUFFICIENT_STOCK", error = "موجودی انبار برای قطعی‌کردن این فروش کافی نیست.",
                    warehouseId = group.Key.WarehouseId, yarnItemId = group.Key.YarnItemId, yarnColorId = group.Key.YarnColorId,
                    requiredQuantity = required, availableQuantity = available
                });
        }

        var byLine = demand.ToLookup(part => part.SaleItemId);
        foreach (var item in sale.Items)
        {
            item.CostingMethodSnapshot = method;
            item.ExchangeRateSnapshot = saleDateUsdRate;
            item.CostUSD = item.CostIRR = 0;
            foreach (var part in byLine[item.Id])
                AllocateSaleInventory(sale, item, part, EligibleLayers(lockedLayers, part.Key), method, saleDateUsdRate, physicalDate);
        }
        EnsureNonNegativeStock(lockedLayers.Values.SelectMany(x => x));
    }

    private void AllocateSaleInventory(Sale sale, SaleItem item, SaleDemand part, List<InventoryLayer> layers,
        CostingMethod method, decimal saleDateUsdRate, DateOnly physicalDate)
    {
        var inputs = layers.Select(x => new LayerInput(x.Id, x.ReceivedAtUtc, x.RemainingQuantity, x.UnitPurchaseUSD, x.UnitInternationalFreightUSD, x.UnitIranianImportCostUSD));
        var allocations = BusinessCalculations.AllocateLayers(part.Quantity, inputs, method);
        IReadOnlyList<LayerAllocation> physicalAllocations = allocations;
        decimal averagePurchase = 0, averageFreight = 0, averageIranianCost = 0;
        if (method == CostingMethod.WeightedAverage)
        {
            var available = layers.Where(x => x.RemainingQuantity > 0).ToArray();
            var totalAvailable = available.Sum(x => x.RemainingQuantity);
            // Match existing SQL unit precision; the last component absorbs only its rounding residual.
            averagePurchase = Math.Round(available.Sum(x => x.RemainingQuantity * x.UnitPurchaseUSD) / totalAvailable, 6, MidpointRounding.AwayFromZero);
            averageFreight = Math.Round(available.Sum(x => x.RemainingQuantity * x.UnitInternationalFreightUSD) / totalAvailable, 6, MidpointRounding.AwayFromZero);
            averageIranianCost = Math.Round(allocations[0].UnitTotalCostUSD, 6, MidpointRounding.AwayFromZero) - averagePurchase - averageFreight;
            var physical = new List<LayerAllocation>();
            var remaining = part.Quantity;
            foreach (var layer in available.OrderBy(x => x.ReceivedAtUtc).ThenBy(x => new SqlGuid(x.Id)))
            {
                var used = Math.Min(remaining, layer.RemainingQuantity);
                physical.Add(new LayerAllocation(layer.Id, used, allocations[0].UnitTotalCostUSD, used * allocations[0].UnitTotalCostUSD));
                layer.RemainingQuantity -= used;
                remaining -= used;
                if (remaining == 0) break;
            }
            physicalAllocations = physical;
        }
        else
        {
            foreach (var allocation in allocations)
                layers.Single(x => x.Id == allocation.LayerId).RemainingQuantity -= allocation.Quantity;
        }

        var costUsd = allocations.Sum(x => x.TotalCostUSD);
        var costIrr = costUsd * saleDateUsdRate;
        if (part.YarnColorId.HasValue)
        {
            costUsd = Math.Round(costUsd, 6, MidpointRounding.AwayFromZero);
            costIrr = Math.Round(costIrr, 2, MidpointRounding.AwayFromZero);
        }
        item.CostUSD += costUsd;
        item.CostIRR += costIrr;
        decimal allocatedUsd = 0, allocatedIrr = 0;
        foreach (var allocation in physicalAllocations)
        {
            var layer = layers.Single(x => x.Id == allocation.LayerId);
            var totalUsd = allocation.TotalCostUSD;
            var totalIrr = totalUsd * saleDateUsdRate;
            if (method == CostingMethod.WeightedAverage || part.YarnColorId.HasValue)
            {
                // Reconcile independently to the existing persisted item totals (USD scale 6, IRR scale 2).
                var last = ReferenceEquals(allocation, physicalAllocations[^1]);
                totalUsd = last ? Math.Round(costUsd, 6, MidpointRounding.AwayFromZero) - allocatedUsd
                    : Math.Round(totalUsd, 6, MidpointRounding.AwayFromZero);
                totalIrr = last ? Math.Round(costIrr, 2, MidpointRounding.AwayFromZero) - allocatedIrr
                    : Math.Round(totalIrr, 2, MidpointRounding.AwayFromZero);
                allocatedUsd += totalUsd; allocatedIrr += totalIrr;
            }
            db.SaleCostAllocations.Add(new SaleCostAllocation
            {
                SaleItemId = item.Id,
                InventoryLayerId = layer.Id,
                Quantity = allocation.Quantity,
                UnitPurchaseUSD = method == CostingMethod.WeightedAverage ? averagePurchase : layer.UnitPurchaseUSD,
                UnitInternationalFreightUSD = method == CostingMethod.WeightedAverage ? averageFreight : layer.UnitInternationalFreightUSD,
                UnitIranianImportCostUSD = method == CostingMethod.WeightedAverage ? averageIranianCost : layer.UnitIranianImportCostUSD,
                UnitTotalCostUSD = allocation.UnitTotalCostUSD,
                ExchangeRateAtSale = saleDateUsdRate,
                UnitTotalCostIRR = allocation.UnitTotalCostUSD * saleDateUsdRate,
                TotalCostUSD = totalUsd,
                TotalCostIRR = totalIrr
            });
        }
        db.InventoryMovements.Add(new InventoryMovement
        {
            MovementDateUtc = physicalDate.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc),
            MovementType = MovementType.SaleIssue,
            WarehouseId = part.WarehouseId,
            YarnItemId = item.YarnItemId,
            Quantity = -part.Quantity,
            SourceDocumentType = nameof(Sale),
            SourceDocumentId = sale.Id,
            SaleItemId = item.Id,
            UnitCostUSD = costUsd / part.Quantity,
            UnitCostIRR = costIrr / part.Quantity,
            PostedAtUtc = DateTime.UtcNow
        });
    }

    private async Task<bool> CheckSaleCreditAsync(Sale sale, bool overrideRequested, bool overrideAuthorized, CancellationToken ct)
    {
        if (sale.SaleMode != SaleMode.Credit) return false;
        var customer = await personAccounts.LockAccountAsync(sale.CustomerId, ct);
        var summary = await personAccounts.GetSummaryAsync(customer.Id, ct);
        var saleAmount = sale.Items.Sum(x => x.Quantity * x.CreditUnitPriceIRR);
        var projectedDebt = summary.BalanceIRR + saleAmount;
        if (projectedDebt <= customer.CreditLimitIRR) return false;
        if (!overrideRequested)
            throw new SalePostingRejectedException(409, new
            {
                code = "CREDIT_LIMIT_EXCEEDED",
                error = "بدهی پیش‌بینی‌شده از سقف اعتبار شخص بیشتر است. ادامه عملیات نیاز به تأیید دارد.",
                currentDebtIRR = summary.BalanceIRR, saleAmountIRR = saleAmount, projectedDebtIRR = projectedDebt,
                creditLimitIRR = customer.CreditLimitIRR, requiresConfirmation = true
            });
        if (!overrideAuthorized)
            throw new SalePostingRejectedException(403, new { code = "CREDIT_OVERRIDE_FORBIDDEN", permission = "sales.creditOverride",
                error = "شما مجوز تأیید عبور از سقف اعتبار فروش را ندارید." });
        return true;
    }

    private async Task PostPartnerShares(Sale sale, CancellationToken ct)
    {
        foreach (var item in sale.Items)
        {
            var cashType = item.CashProfitOrLossIRR >= 0 ? PartnerResultType.CashProfit : PartnerResultType.CashLoss;
            var cashRule = await FindShareRule(cashType, sale, item, ct);
            AddShareEntries(sale, item.CashProfitOrLossIRR, cashType.ToString(), cashRule);
            if (item.CreditIncreaseIRR != 0)
            {
                var creditRule = await FindShareRule(PartnerResultType.CreditIncrease, sale, item, ct);
                AddShareEntries(sale, item.CreditIncreaseIRR, "CreditIncrease", creditRule);
            }
        }
    }

    private Task<PartnerShareRule> FindShareRule(PartnerResultType type, Sale sale, SaleItem item, CancellationToken ct) =>
        db.PartnerShareRules.Where(x => x.IsActive && x.ResultType == type && x.ValidFrom <= sale.SaleDate && (x.ValidTo == null || x.ValidTo >= sale.SaleDate) && (x.YarnItemId == null || x.YarnItemId == item.YarnItemId) && (x.SellerId == null || x.SellerId == sale.SellerId))
            .OrderByDescending(x => x.YarnItemId != null).ThenByDescending(x => x.SellerId != null).FirstAsync(ct);

    private void AddShareEntries(Sale sale, decimal amount, string type, PartnerShareRule rule)
    {
        var (iranian, chinese) = BusinessCalculations.SplitPartnerResult(amount, rule.IranianPartnerPercent, rule.ChinesePartnerPercent);
        AddPartnerEntry(IranianPartnerId, iranian);
        AddPartnerEntry(ChinesePartnerId, chinese);
        void AddPartnerEntry(Guid partnerId, decimal share) => db.PartnerLedgerEntries.Add(new PartnerLedgerEntry
        {
            PartnerId = partnerId,
            EntryDate = sale.SaleDate,
            EntryType = type,
            DescriptionFa = $"سهم از فروش {sale.SaleNumber}",
            DescriptionEn = $"Share from sale {sale.SaleNumber}",
            DebitIRR = share < 0 ? -share : 0,
            CreditIRR = share > 0 ? share : 0,
            SourceDocumentType = nameof(Sale),
            SourceDocumentId = sale.Id,
            IsPosted = true
        });
    }

    private async Task<Dictionary<Guid, List<InventoryLayer>>> LockInventoryLayersAsync(Guid warehouseId, IEnumerable<Guid> yarnItemIds, CancellationToken ct)
    {
        var result = new Dictionary<Guid, List<InventoryLayer>>();
        foreach (var yarnItemId in yarnItemIds.Distinct().OrderBy(x => new SqlGuid(x)))
        {
            // Include depleted rows: a reversal can restore them. The indexed key range also protects an empty stock key.
            var layers = await db.InventoryLayers.FromSqlInterpolated($"""
                SELECT * FROM [InventoryLayers] WITH
                    (UPDLOCK, HOLDLOCK, ROWLOCK, INDEX([IX_InventoryLayers_WarehouseId_YarnItemId_ReceivedAtUtc]), FORCESEEK)
                WHERE [WarehouseId] = {warehouseId} AND [YarnItemId] = {yarnItemId}
                ORDER BY [ReceivedAtUtc] ASC, [Id] ASC
                """).AsNoTracking().ToListAsync(ct);
            // Use the locked database values even when an internal caller had previously tracked this stock.
            foreach (var entry in db.ChangeTracker.Entries<InventoryLayer>().Where(x =>
                x.Entity.WarehouseId == warehouseId && x.Entity.YarnItemId == yarnItemId).ToArray())
                entry.State = EntityState.Detached;
            db.InventoryLayers.AttachRange(layers);
            result.Add(yarnItemId, layers);
        }
        return result;
    }

    private static void EnsureNonNegativeStock(IEnumerable<InventoryLayer> layers)
    {
        if (layers.Any(x => x.RemainingQuantity < 0)) throw new InvalidOperationException("Inventory quantity invariant violated.");
    }

    public async Task<SalePostingResult> ReverseSaleAsync(Guid saleId, CancellationToken ct)
    {
        var tracked = db.ChangeTracker.Entries<Sale>().SingleOrDefault(x => x.Entity.Id == saleId);
        byte[]? expectedVersion = tracked?.Property(x => x.RowVersion).OriginalValue.ToArray();
        var retry = false;
        return await db.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            if (retry) db.ChangeTracker.Clear();
            retry = true;
            await using var transaction = await db.Database.BeginTransactionAsync(ct);
            var sale = await db.Sales.Include(x => x.Items).SingleAsync(x => x.Id == saleId, ct);
            await RequireSaleScope(sale, requestContext?.HttpContext?.User ?? new ClaimsPrincipal(), ct);
            expectedVersion ??= sale.RowVersion.ToArray();
            if (!sale.RowVersion.SequenceEqual(expectedVersion)) throw new DbUpdateConcurrencyException("Sale changed before reversal.");
            db.Entry(sale).Property(x => x.RowVersion).OriginalValue = expectedVersion;
            await ReverseSaleCoreAsync(sale, ct);
            await transaction.CommitAsync(ct);
            return new SalePostingResult(sale.Id, sale.RowVersion.ToArray());
        });
    }

    private async Task<ILookup<(Guid, Guid), InventoryMovement>> ReadIssuedStock(
        Sale sale, IReadOnlyList<SaleDemand> demand, CancellationToken ct, bool reversing = false)
    {
        var issues = await db.InventoryMovements.AsNoTracking()
            .Where(m => m.SourceDocumentId == sale.Id && m.SourceDocumentType == nameof(Sale)
                && m.MovementType == MovementType.SaleIssue && m.SaleItemId.HasValue)
            .ToListAsync(ct);
        var issuedBySource = issues.ToLookup(movement => (movement.SaleItemId!.Value, movement.WarehouseId));
        if (demand.Any(part => part.YarnColorId.HasValue) &&
            (issues.Count != demand.Count || demand.Any(part =>
                issuedBySource[(part.SaleItemId, part.WarehouseId)].ToArray() is not [var issue] ||
                issue.Quantity != -part.Quantity || issue.YarnItemId != part.YarnItemId)))
            throw reversing ? MissingReversalLineage() : MissingInventoryLineage();
        return issuedBySource;
    }

    private async Task ReverseSaleCoreAsync(Sale sale, CancellationToken ct, bool issuedDraft = false)
    {
        if (sale.Status != (issuedDraft ? DocumentStatus.Draft : DocumentStatus.Posted))
            throw new SalePostingRejectedException(409, new { error = "فقط فروش قطعی و برگشت‌نخورده قابل برگشت است." });
        if (sale.SaleMode == SaleMode.Credit) await personAccounts.LockAccountAsync(sale.CustomerId, ct);
        var allocations = await db.SaleCostAllocations.Where(x => sale.Items.Select(i => i.Id).Contains(x.SaleItemId)).ToListAsync(ct);
        var demand = await InventoryDemand(sale, ct);
        var locked = await LockDemandLayers(demand, ct);
        var layers = locked.Values.SelectMany(x => x).ToDictionary(x => x.Id);
        var byItem = sale.Items.ToDictionary(item => item.Id);
        if (sale.Items.Count == 0 || sale.Items.Any(item => item.Quantity <= 0) ||
            allocations.Any(x => x.Quantity <= 0 || !layers.ContainsKey(x.InventoryLayerId) || !byItem.ContainsKey(x.SaleItemId)))
            throw MissingReversalLineage();
        var assigned = allocations.GroupBy(allocation =>
        {
            var layer = layers[allocation.InventoryLayerId];
            var item = byItem[allocation.SaleItemId];
            return (allocation.SaleItemId, new StockKey(layer.WarehouseId, layer.YarnItemId,
                item.YarnColorId.HasValue ? layer.YarnColorId : null));
        }).ToDictionary(group => group.Key, group => group.Sum(allocation => allocation.Quantity));
        if (assigned.Count != demand.Count || demand.Any(part => assigned.GetValueOrDefault((part.SaleItemId, part.Key)) != part.Quantity))
            throw MissingReversalLineage();
        EnsureNonNegativeStock(layers.Values);
        foreach (var allocation in allocations) layers[allocation.InventoryLayerId].RemainingQuantity += allocation.Quantity;
        EnsureNonNegativeStock(layers.Values);
        var issuedBySource = await ReadIssuedStock(sale, demand, ct, reversing: true);
        foreach (var part in demand)
        {
            var item = byItem[part.SaleItemId];
            var original = issuedBySource[(item.Id, part.WarehouseId)].SingleOrDefault();
            db.InventoryMovements.Add(new InventoryMovement
            {
                MovementDateUtc = DateTime.UtcNow, MovementType = MovementType.ReturnIn, WarehouseId = part.WarehouseId, YarnItemId = item.YarnItemId,
                Quantity = part.Quantity, SourceDocumentType = "SaleReversal", SourceDocumentId = sale.Id, SaleItemId = item.Id,
                UnitCostUSD = original?.UnitCostUSD ?? item.CostUSD / item.Quantity,
                UnitCostIRR = original?.UnitCostIRR ?? item.CostIRR / item.Quantity, PostedAtUtc = DateTime.UtcNow
            });
        }
        var entries = await db.PartnerLedgerEntries.Where(x => x.SourceDocumentType == nameof(Sale) && x.SourceDocumentId == sale.Id && x.IsPosted).ToListAsync(ct);
        foreach (var entry in entries)
            db.PartnerLedgerEntries.Add(new PartnerLedgerEntry
            {
                PartnerId = entry.PartnerId, EntryDate = DateOnly.FromDateTime(DateTime.UtcNow), EntryType = "Reversal", DescriptionFa = $"برگشت {entry.DescriptionFa}", DescriptionEn = $"Reversal of {entry.DescriptionEn}",
                DebitIRR = entry.CreditIRR, CreditIRR = entry.DebitIRR, DebitUSD = entry.CreditUSD, CreditUSD = entry.DebitUSD, SourceDocumentType = "SaleReversal", SourceDocumentId = sale.Id,
                IsPosted = true, ReversalOfEntryId = entry.Id
            });
        sale.Status = DocumentStatus.Reversed;
        if (sale.Items.Any(item => item.YarnColorId.HasValue))
        {
            var changed = await db.Database.ExecuteSqlInterpolatedAsync($"""
                UPDATE orders SET Stage=N'Reversed'
                FROM dbo.DispatchOrders orders JOIN dbo.DispatchSales links ON links.OrderId=orders.Id
                WHERE links.SaleId={sale.Id} AND orders.Stage=N'Issued';
                """, ct);
            if (changed != 1) throw MissingReversalLineage();
        }
        db.AuditLogs.Add(Audit("Reverse", sale));
        await db.SaveChangesAsync(ct);
    }

    private static SalePostingRejectedException MissingReversalLineage() => new(409, new
    {
        code = "REVERSAL_INVENTORY_LINEAGE_MISSING",
        error = "سابقه معتبر برداشت موجودی برای برگشت این فروش موجود نیست. هیچ تغییری اعمال نشد."
    });

    private static AuditLog Audit(string action, Entity entity) => new() { Action = action, EntityName = entity.GetType().Name, EntityId = entity.Id.ToString() };
}
