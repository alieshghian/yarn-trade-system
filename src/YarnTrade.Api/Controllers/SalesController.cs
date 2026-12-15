using YarnTrade.Api.Security;
using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Data.SqlClient;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Services;

namespace YarnTrade.Api.Controllers;

[ApiController, Route("api/sales"), Authorize]
public sealed partial class SalesController(AppDbContext db, PostingService posting, IDataScope? dataScope = null) : ControllerBase
{
    private Task<BusinessScope> Scope(CancellationToken ct) => CurrentUserDataScope.Resolve(dataScope, User, ct);

    [CenterScoped, RequirePermission("sales.view")]
    [HttpGet]
    public async Task<object> Search([FromQuery] string? number, [FromQuery] Guid? customerId, [FromQuery] Guid? sellerId, [FromQuery] Guid? warehouseId,
        [FromQuery] DateOnly? from, [FromQuery] DateOnly? to, [FromQuery] int page = 1, [FromQuery] int pageSize = 25, CancellationToken ct = default)
    {
        var q = (await Scope(ct)).Sales(db).AsNoTracking();
        if (!string.IsNullOrWhiteSpace(number)) q = q.Where(x => x.SaleNumber.Contains(number));
        if (customerId.HasValue) q = q.Where(x => x.CustomerId == customerId);
        if (sellerId.HasValue) q = q.Where(x => x.SellerId == sellerId);
        if (warehouseId.HasValue) q = q.Where(x => x.WarehouseId == warehouseId);
        if (from.HasValue) q = q.Where(x => x.SaleDate >= from);
        if (to.HasValue) q = q.Where(x => x.SaleDate <= to);
        return await ListPage.ReadAsync(q.OrderByDescending(x => x.SaleDate).ThenBy(x => x.Id), page, pageSize, ct);
    }

    [CenterScoped, RequirePermission("sales.view")]
    [HttpGet("{id:guid}")]
    public async Task<ActionResult<Sale>> Get(Guid id, CancellationToken ct)
    {
        var item = await (await Scope(ct)).Sales(db).AsNoTracking().Include(x => x.Items.OrderBy(line => line.LineNumber).ThenBy(line => line.Id)).Include(x => x.PaymentSchedules).SingleOrDefaultAsync(x => x.Id == id, ct);
        return item is null ? NotFound() : Ok(item);
    }

    [CenterScoped, RequirePermission("sales.create")]
    [HttpPost]
    public async Task<ActionResult<Sale>> Create(Sale sale, CancellationToken ct)
    {
        if (!await (await Scope(ct)).CanWriteSale(db, sale, ct)) return Forbid();
        sale.Id = Guid.NewGuid(); sale.Status = DocumentStatus.Draft;
        var lineNumber = 0;
        foreach (var item in sale.Items)
        {
            item.Id = Guid.NewGuid();
            item.SaleId = sale.Id;
            item.LineNumber = ++lineNumber;
        }
        foreach (var row in sale.PaymentSchedules) { row.Id = Guid.NewGuid(); row.SaleId = sale.Id; row.DueDaysFromSale = row.DueDate.DayNumber - sale.SaleDate.DayNumber; }
        db.Sales.Add(sale); await db.SaveChangesAsync(ct); return CreatedAtAction(nameof(Get), new { id = sale.Id }, sale);
    }

    [RequirePermission("sales.create")]
    [HttpPost("calculate-credit")]
    public async Task<ActionResult<CreditPriceResult>> CalculateCredit(CreditCalculationRequest input, CancellationToken ct)
    {
        var rules = await db.CreditRateRules.AsNoTracking().Where(x => x.IsActive && x.ValidFrom <= input.SaleDate && (x.ValidTo == null || x.ValidTo >= input.SaleDate) && (x.YarnItemId == null || x.YarnItemId == input.YarnItemId) && (x.SellerId == null || x.SellerId == input.SellerId)).ToListAsync(ct);
        return Ok(input.AgreedCreditPrice.HasValue && input.DueDate.HasValue
            ? BusinessCalculations.AnalyzeNegotiatedCreditPrice(input.CashUnitPrice, input.AgreedCreditPrice.Value, input.SaleDate, input.DueDate.Value)
            : BusinessCalculations.CalculateSystemCreditPrice(input.CashUnitPrice, input.CreditDays ?? 0, rules));
    }

    public sealed record EntryLine(Guid YarnItemId,int Packages,decimal NetKg,decimal? GrossKg,decimal UnitPriceIRR,bool PriceProvisional=false);
    public sealed record EntryDraft(Guid Id,string Number,DateOnly Date,Guid BuyerId,Guid WarehouseId,List<EntryLine> Items,Guid? SellerId=null,Guid? SalesCenterId=null);
    private Task<Guid?> UserSeller(CancellationToken ct)
    {
        Guid.TryParse(User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value,out var userId);
        return db.Users.Where(u=>u.Id==userId&&db.Persons.Any(p=>p.Id==u.PersonId&&p.IsActive)).Select(u=>u.PersonId).SingleOrDefaultAsync(ct);
    }

    [CenterScoped, HttpPost("reserve-number"),RequirePermission("sales.create")]
    public async Task<IActionResult> ReserveNumber(CancellationToken ct)
    {
        var scope = await Scope(ct);
        if (scope.Access == BusinessAccess.Centers && !await scope.Memberships(db).AnyAsync(ct)) return Forbid();
        using var numbering = PerformanceRequestTiming.Stage(HttpContext, "numbering");
        var today=DateOnly.FromDateTime(DateTime.Today);
        var prefix=FormattableString.Invariant($"SAL-{today.Year}-");
        var start=new DateOnly(today.Year,1,1);
        const string counter="Sales.InvoiceNumber";
        return await db.Database.CreateExecutionStrategy().ExecuteAsync(async ()=>
        {
            db.ChangeTracker.Clear();
            await using var tx=await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.Serializable,ct);
            using (PerformanceRequestTiming.Stage(HttpContext, "number-lock"))
                await db.Database.ExecuteSqlRawAsync("""
                DECLARE @result int;
                EXEC @result=sys.sp_getapplock @Resource='Sales.InvoiceNumber',@LockMode='Exclusive',@LockOwner='Transaction',@LockTimeout=10000;
                IF @result<0 THROW 51000,'Could not reserve sale number.',1;
                """,ct);
            var setting=await db.SystemSettings.SingleOrDefaultAsync(x=>x.Key==counter&&x.ValidFrom==start,ct);
            long next;
            if(setting==null)
            {
                var previous=await db.Database.SqlQuery<long>($"""
                    SELECT COALESCE(MAX(TRY_CONVERT(bigint,SUBSTRING(SaleNumber,{prefix.Length+1},20))),0) AS Value
                    FROM dbo.Sales WHERE SaleNumber LIKE {prefix+"%"}
                    """).SingleAsync(ct);
                next=checked(previous+1);
                setting=new SystemSetting{Key=counter,ValidFrom=start,Value=""};
                db.SystemSettings.Add(setting);
            }
            else next=checked(long.Parse(setting.Value,System.Globalization.CultureInfo.InvariantCulture)+1);
            string number=prefix+next.ToString("D4",System.Globalization.CultureInfo.InvariantCulture);
            while(await db.Sales.AnyAsync(s=>s.SaleNumber==number,ct))
                number=prefix+(++next).ToString("D4",System.Globalization.CultureInfo.InvariantCulture);
            setting.Value=next.ToString(System.Globalization.CultureInfo.InvariantCulture);
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
            var centers = db.Set<SalesCenter>().Where(center => center.IsActive);
            if (scope.Access == BusinessAccess.Centers)
                centers = centers.Where(center => scope.Memberships(db).Any(member => member.CenterId == center.Id));
            var permittedCenters = dataScope?.BusinessEnabled == true
                ? await centers.OrderBy(center => center.Code).Select(center => new { center.Id, center.Name }).ToArrayAsync(ct) : null;
            return (IActionResult)Ok(new{number,sellerId=await UserSeller(ct),centers=permittedCenters,centerRequired=scope.Access==BusinessAccess.Centers});
        });
    }

    public sealed class SaleReportRow
    {
        public Guid Id {get;init;}
        public string Number {get;init;}="";
        public DateOnly Date {get;init;}
        public string Buyer {get;init;}="";
        public decimal TotalIRR {get;init;}
    }

    [CenterScoped, HttpGet("navigate"), RequirePermission("sales.view")]
    public async Task<IActionResult> Navigate(Guid? anchor,string direction,CancellationToken ct) =>
        Ok(new { id = await InvoiceNavigation.Seek((await Scope(ct)).Sales(db).AsNoTracking(),anchor,direction,ct) });

    [CenterScoped, HttpGet("entry-view"), RequirePermission("sales.view")]
    public async Task<IActionResult> EntryView(string direction, Guid? anchor, CancellationToken ct)
    {
        if (direction is not ("first" or "last" or "previous" or "next" or "select"))
            return BadRequest();
        var scope = await Scope(ct);
        var sales = scope.Sales(db).AsNoTracking();
        var key = direction == "select" ? anchor : await InvoiceNavigation.Seek(sales, anchor, direction, ct);
        if (!key.HasValue) return Ok(new { document = (object?)null });
        Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var signatureActor);
        var signatures = AttachmentsController.SignedSaleScope(db, signatureActor, User.IsInRole("Administrator"));
        var document = await sales.Where(s => s.Id == key).Select(s => new
        {
            s.Id, s.SaleNumber, s.SaleDate, s.CustomerId, s.WarehouseId, s.SalesCenterId, s.Status, s.RowVersion,
            s.TotalCashEquivalentIRR, s.TotalCreditIncreaseIRR, s.TotalCreditSaleIRR,
            CanAccessSignature = signatures.Any(sale => sale.Id == s.Id),
            CustomerName = db.Persons.Where(person => person.Id == s.CustomerId).Select(person => person.DisplayName).FirstOrDefault(),
            Release = db.SaleWarehouseReleases.Where(r => r.SaleId == s.Id)
                .Select(r => new { r.Stage, r.PhysicalDate }).FirstOrDefault(),
            Items = (from line in db.SaleItems
                     join yarn in db.YarnItems on line.YarnItemId equals yarn.Id
                     where line.SaleId == s.Id
                     orderby line.LineNumber, line.Id
                     select new { line.Id, line.YarnItemId, line.YarnColorId, line.PackageCount, line.Quantity, line.GrossWeight,
                         line.CashUnitPriceSnapshotIRR, line.PriceProvisional, yarn.Code,
                         Name = yarn.ComprehensiveName == "" ? yarn.NameFa : yarn.ComprehensiveName,
                         Color = db.Set<YarnColor>().Where(color => color.Id == line.YarnColorId).Select(color => color.Value).FirstOrDefault() }).ToList()
        }).SingleOrDefaultAsync(ct);
        var dispatch = scope.Access == BusinessAccess.AllCenters && document?.Items.Any(line => line.YarnColorId.HasValue) == true
            ? await db.Database.SqlQuery<DispatchReference>($"""
                SELECT o.Id AS OrderId, o.Number AS OrderNumber, o.ReleaseNumber
                FROM dbo.DispatchSales d JOIN dbo.DispatchOrders o ON o.Id=d.OrderId
                WHERE d.SaleId={key.Value}
                """).SingleOrDefaultAsync(ct)
            : null;
        return Ok(new { document, dispatch });
    }

    private sealed record DispatchReference(Guid OrderId, string OrderNumber, string ReleaseNumber);

    [CenterScoped, HttpGet("{id:guid}/lines"), RequirePermission("sales.view")]
    public async Task<IActionResult> DisplayLines(Guid id,CancellationToken ct)
    {
        var sales = (await Scope(ct)).Sales(db);
        return Ok(await (from line in db.SaleItems.AsNoTracking()
                  join yarn in db.YarnItems on line.YarnItemId equals yarn.Id
                  where line.SaleId == id && sales.Any(sale => sale.Id == id)
                  select new {line.Id, yarn.Code, Name=yarn.ComprehensiveName == "" ? yarn.NameFa : yarn.ComprehensiveName}).ToListAsync(ct));
    }

    [CenterScoped, HttpPost("query"),RequirePermission("sales.view")]
    public async Task<IActionResult> Report(WarehouseGridRequest request,CancellationToken ct,bool issuedOnly=false)
    {
        var scope = await Scope(ct);
        var outputPolicy = dataScope?.BusinessEnabled == true ? await db.OutputPrivacy(scope.Access.ToString(),ct) : null;
        var reporting = db.MaskIndependentCustomers ? db.Sales : scope.Sales(db);
        var source=from s in reporting.AsNoTracking()
                   join p in db.Persons on s.CustomerId equals p.Id into buyers
                   from p in buyers.DefaultIfEmpty()
                   select new SaleReportRow {Id=s.Id,Number=s.SaleNumber,Date=s.SaleDate,
                       Buyer=p==null?db.Set<SalesCenterCustomer>().Where(link=>link.CenterId==s.SalesCenterId && link.CustomerId==s.CustomerId)
                           .Select(link=>link.AnonymousCode.ToString()).FirstOrDefault()??"":p.DisplayName,TotalIRR=s.TotalCashEquivalentIRR};
        if(issuedOnly)source=source.Where(row=>db.SaleWarehouseReleases.Any(r=>r.SaleId==row.Id && r.Stage=="Issued") &&
            db.Sales.Any(s=>s.Id==row.Id && s.Status==DocumentStatus.Draft));
        if (request.OutputIds is { } ids)
            return outputPolicy is not null && request.OutputPolicy == outputPolicy &&
                await source.CountAsync(row => ids.Contains(row.Id), ct) == ids.Length
                ? NoContent() : Forbid();
        var result=await ServerReportQuery.Run(source,request,ct,["Number","Buyer","Date","TotalIRR"],defaultSortColumn:"Number");
        return ServerReportQuery.WithOutputPolicy(result, outputPolicy).Result ?? Ok(result.Value);
    }

    [CenterScoped, HttpPost("entry"),RequirePermission("sales.create")]
    public async Task<IActionResult> SaveEntry(EntryDraft input,CancellationToken ct)
    {
        if(input.Id==Guid.Empty || string.IsNullOrWhiteSpace(input.Number) || input.Number.Length>80 ||
            input.Date==default || input.Date>DateOnly.FromDateTime(DateTime.Today) || input.Items.Count is 0 or > 2000)
            return BadRequest(new {error="شماره، تاریخ و ردیف‌های فاکتور را بررسی کنید."});
        foreach(var line in input.Items)
            if(line.Packages<=0 || line.NetKg<=0 || line.GrossKg<line.NetKg || line.UnitPriceIRR<0 ||
                decimal.Round(line.NetKg,6)!=line.NetKg || decimal.Round(line.UnitPriceIRR,2)!=line.UnitPriceIRR)
                return BadRequest(new {error="تعداد بسته و وزن خالص الزامی است. وزن ناخالص اختیاری باید حداقل برابر وزن خالص باشد."});
        if(!await db.Persons.AnyAsync(x=>x.Id==input.BuyerId && x.IsActive &&
            (x.Job!.Code=="CUSTOMER" || x.Roles.Any(role=>role.Role=="Customer")),ct))
            return BadRequest(new {error="خریدار فعال را از تعریف اشخاص انتخاب کنید."});
        if(!await db.Warehouses.AnyAsync(x=>x.Id==input.WarehouseId && x.IsActive,ct))
            return BadRequest(new {error="انبار خروج معتبر نیست."});
        var codes=input.Items.Select(i=>i.YarnItemId).Distinct().ToArray();
        if(await db.YarnItems.CountAsync(x=>codes.Contains(x.Id) && x.IsActive,ct)!=codes.Length)
            return BadRequest(new {error="یکی از کالاها فعال نیست یا یافت نشد."});
        var seller=await UserSeller(ct);
        if(!seller.HasValue && input.SellerId is Guid entered &&
            await db.Persons.AnyAsync(p=>p.Id==entered && p.IsActive && (p.Job!.Code=="SELLER"||p.Roles.Any(r=>r.Role=="Seller")),ct))
            seller=entered;
        if(!seller.HasValue)return BadRequest(new {error="مسئول فروش این فاکتور را انتخاب کنید."});
        var sale=new Sale {Id=input.Id,SaleNumber=input.Number.Trim(),SaleDate=input.Date,CustomerId=input.BuyerId,
            WarehouseId=input.WarehouseId,SellerId=seller.Value,SalesCenterId=input.SalesCenterId,SaleMode=SaleMode.Cash,Status=DocumentStatus.Draft};
        if (!await (await Scope(ct)).CanWriteSale(db, sale, ct)) return Forbid();
        foreach(var line in input.Items)
            sale.Items.Add(new SaleItem {LineNumber=sale.Items.Count+1,YarnItemId=line.YarnItemId,Quantity=line.NetKg,PackageCount=line.Packages,
                GrossWeight=line.GrossKg,PriceProvisional=line.PriceProvisional||line.UnitPriceIRR==0,
                CashUnitPriceSnapshotIRR=line.UnitPriceIRR,CashTotalIRR=line.NetKg*line.UnitPriceIRR});
        sale.TotalCashEquivalentIRR=sale.Items.Sum(i=>i.CashTotalIRR);
        db.Sales.Add(sale);
        db.SaleWarehouseReleases.Add(new SaleWarehouseRelease {SaleId=sale.Id});
        try {await db.SaveChangesAsync(ct);}
        catch(DbUpdateException ex) when(ex.InnerException is SqlException {Number:2601 or 2627})
        { return Conflict(new {error="این فاکتور یا شماره آن قبلاً ثبت شده است. فهرست فاکتورها را بررسی کنید."}); }
        return CreatedAtAction(nameof(Get),new {id=sale.Id},sale);
    }

    [CenterScoped, RequirePermission("sales.post")]
    [HttpPost("{id:guid}/post")]
    public async Task<IActionResult> Post(Guid id, PostSaleRequest input, [FromQuery] string? rowVersion, CancellationToken ct)
    {
        using (PerformanceRequestTiming.Stage(HttpContext, "load-draft"))
        {
            var sale = await (await Scope(ct)).Sales(db).Include(x => x.Items).SingleOrDefaultAsync(x => x.Id == id, ct);
            if (sale is null) return NotFound();
            if (AggregateConcurrency.Apply(db, sale, rowVersion) is { } concurrencyError) return concurrencyError;
        }
        try
        {
            var result = await posting.PostSaleAsync(id, User, input.CreditLimitOverrideRequested, ct);
            return Ok(new { id = result.SaleId, rowVersion = result.RowVersion });
        }
        catch (SalePostingRejectedException ex) { return StatusCode(ex.StatusCode, ex.Response); }
    }

    [CenterScoped, HttpGet("{id:guid}/release"),RequirePermission("sales.view")]
    public async Task<IActionResult> Release(Guid id,CancellationToken ct)
    {
        if (!await (await Scope(ct)).Sales(db).AnyAsync(x => x.Id == id, ct)) return NotFound();
        return Ok(new {release=await db.SaleWarehouseReleases.AsNoTracking().SingleOrDefaultAsync(x=>x.SaleId==id,ct)});
    }

    public sealed record ReleaseCommand(DateOnly Date,string RowVersion,bool PriceConfirmed=false);
    [CenterScoped, HttpPost("{id:guid}/invoice-from-release"),RequirePermission("sales.post")]
    public async Task<IActionResult> InvoiceFromRelease(Guid id,ReleaseCommand input,CancellationToken ct)
    {
        var sale=await (await Scope(ct)).Sales(db).SingleOrDefaultAsync(x=>x.Id==id,ct);
        if(sale==null)return NotFound();
        if(AggregateConcurrency.Apply(db,sale,input.RowVersion) is {} invalid)return invalid;
        try {return Ok(await posting.FinalizeReleasedSale(id,User,input.Date,ct));}
        catch(SalePostingRejectedException e){return StatusCode(e.StatusCode,e.Response);}
    }
    [CenterScoped, HttpPost("{id:guid}/release/{actionName}"),RequirePermission("inventory.edit")]
    public async Task<IActionResult> Advance(Guid id,string actionName,ReleaseCommand input,CancellationToken ct)
    {
        if(actionName is not ("prepare" or "approve" or "issue" or "issue-and-post"))return BadRequest();
        if(!await (await Scope(ct)).Sales(db).AnyAsync(x=>x.Id==id,ct) ||
            !await db.SaleWarehouseReleases.AnyAsync(x=>x.SaleId==id,ct))return NotFound();
        if(AggregateConcurrency.Parse(input.RowVersion,out var version) is {} invalid)return invalid;
        try{return Ok(await posting.AdvanceRelease(id,version,actionName,input.Date,User,input.PriceConfirmed,ct));}
        catch(SalePostingRejectedException e){return StatusCode(e.StatusCode,e.Response);}
    }

    public sealed record ConfirmPrice(Guid LineId,decimal UnitPriceIRR,string RowVersion);
    [CenterScoped, HttpPut("{id:guid}/price"),RequirePermission("sales.edit")]
    public async Task<IActionResult> Price(Guid id,ConfirmPrice input,CancellationToken ct)
    {
        var scope = await Scope(ct);
        var sale=await scope.Sales(db).Include(x=>x.Items).SingleOrDefaultAsync(x=>x.Id==id,ct);
        if (sale is not null && !await scope.CanWriteSale(db, sale, ct)) return Forbid();
        if(sale==null || !await db.SaleWarehouseReleases.AnyAsync(r=>r.SaleId==id,ct))return NotFound();
        if(sale.Status!=DocumentStatus.Draft)return Conflict(new {error="فاکتور قطعی است."});
        if(AggregateConcurrency.Apply(db,sale,input.RowVersion) is {} invalid)return invalid;
        var line=sale.Items.SingleOrDefault(x=>x.Id==input.LineId);
        if(line==null||input.UnitPriceIRR<=0||decimal.Round(input.UnitPriceIRR,2)!=input.UnitPriceIRR)return BadRequest(new {error="ردیف یا مبلغ ریالی معتبر نیست."});
        line.CashUnitPriceSnapshotIRR=input.UnitPriceIRR;
        line.PriceProvisional=false;
        line.CashTotalIRR=input.UnitPriceIRR*line.Quantity;
        sale.TotalCashEquivalentIRR=sale.Items.Sum(i=>i.CashTotalIRR);
        await db.SaveChangesAsync(ct);
        return Ok(sale);
    }

    [CenterScoped, RequirePermission("sales.post")]
    [HttpPost("{id:guid}/reverse")]
    public async Task<IActionResult> Reverse(Guid id, [FromQuery] string? rowVersion, CancellationToken ct)
    {
        var sale = await (await Scope(ct)).Sales(db).SingleOrDefaultAsync(x => x.Id == id, ct);
        if (sale is null) return NotFound();
        if (AggregateConcurrency.Apply(db, sale, rowVersion) is { } concurrencyError) return concurrencyError;
        try
        {
            var result = await posting.ReverseSaleAsync(id, ct);
            return Ok(new { id = result.SaleId, rowVersion = result.RowVersion });
        }
        catch (SalePostingRejectedException ex) { return StatusCode(ex.StatusCode, ex.Response); }
    }

    [RequirePermission("sales.post")]
    [HttpPost("{id:guid}/cancel-dispatch")]
    public async Task<IActionResult> CancelDispatch(Guid id, [FromQuery] string? rowVersion, CancellationToken ct)
    {
        if (!Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var actor)) return Unauthorized();
        if (AggregateConcurrency.Parse(rowVersion, out var version) is { } invalid) return invalid;
        try { return Ok(await posting.CancelDispatchSale(id, version, actor, User.IsInRole("Administrator") || User.IsInRole("Manager"), ct)); }
        catch (SalePostingRejectedException error) { return StatusCode(error.StatusCode, error.Response); }
    }
}

public sealed record CreditCalculationRequest(DateOnly SaleDate, Guid? YarnItemId, Guid? SellerId, decimal CashUnitPrice, int? CreditDays, DateOnly? DueDate, decimal? AgreedCreditPrice);
public sealed record PostSaleRequest(bool CreditLimitOverrideRequested = false);
