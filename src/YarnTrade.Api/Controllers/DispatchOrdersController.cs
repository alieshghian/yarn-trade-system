using System.Security.Claims;
using System.Globalization;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

[ApiController, Authorize, Route("api/dispatch-orders")]
public sealed partial class DispatchOrdersController(AppDbContext db, PermissionService permissions) : ControllerBase
{
    internal sealed record Header(Guid Id, string Number, Guid CustomerId, string Customer, DateOnly DocumentDate,
        Guid CreatedBy, DateTime CreatedAtUtc, bool AllowImmediateIssue, decimal TolerancePercent, string Stage,
        string? ReleaseNumber, DateOnly? ReleaseDate, DateTime? PreparedAtUtc, byte[] RowVersion);
    internal static IQueryable<Header> Orders(AppDbContext db) => db.Database.SqlQuery<Header>($"""
        SELECT d.Id, d.Number, d.CustomerId, p.DisplayName AS Customer, d.DocumentDate, d.CreatedBy, d.CreatedAtUtc,
               d.AllowImmediateIssue, d.TolerancePercent, d.Stage, d.ReleaseNumber, d.ReleaseDate, d.PreparedAtUtc, d.RowVersion
        FROM dbo.DispatchOrders AS d JOIN dbo.Persons AS p ON p.Id=d.CustomerId
        """).Where(o=>!db.MaskIndependentCustomers || db.Persons.Any(p=>p.Id==o.CustomerId));

    public sealed record OrderItem(Guid YarnId, Guid ColorId, decimal NetKg);
    public sealed record CreateOrder(Guid Id, Guid CustomerId, DateOnly Date, bool AllowImmediateIssue, List<OrderItem> Items);
    public sealed record Tolerance(decimal Percent);
    public sealed record PickedLine(int OrderLineNumber, Guid WarehouseId, int Packages, decimal NetKg);
    public sealed record PrepareRelease(DateOnly Date, byte[] RowVersion, List<PickedLine> Items);
    public sealed record ApproveRelease(byte[] RowVersion);

    internal static bool IsWarehouseOperator(ClaimsPrincipal user) =>
        user.IsInRole("WarehouseOperator") || user.IsInRole("Manager") || user.IsInRole("Administrator");
    private Guid Actor => Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var id) ? id : Guid.Empty;
    private static readonly DateOnly SettingDate = new(2000, 1, 1);
    private const string ToleranceKey = "DispatchOrder.NetWeightTolerancePercent";

    private async Task<decimal> ReadTolerance(CancellationToken ct)
    {
        var stored = await db.SystemSettings.Where(x => x.Key == ToleranceKey && x.ValidFrom == SettingDate)
            .Select(x => x.Value).SingleOrDefaultAsync(ct);
        return decimal.TryParse(stored, System.Globalization.CultureInfo.InvariantCulture, out var value) ? value : 5m;
    }

    [HttpGet("tolerance"), RequirePermission("settings.view")]
    public async Task<Tolerance> GetTolerance(CancellationToken ct) => new(await ReadTolerance(ct));

    [HttpPut("tolerance"), RequirePermission("settings.edit")]
    public async Task<IActionResult> PutTolerance(Tolerance input, CancellationToken ct)
    {
        if (input.Percent is < 0 or > 100 || decimal.Round(input.Percent, 2) != input.Percent)
            return BadRequest(new { error = "تلورانس را بین صفر و صد درصد با حداکثر دو رقم اعشار وارد کنید." });
        var serialized = input.Percent.ToString(System.Globalization.CultureInfo.InvariantCulture);
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            SET XACT_ABORT ON;
            BEGIN TRANSACTION;
            UPDATE dbo.SystemSettings WITH (UPDLOCK, HOLDLOCK) SET Value={serialized}
                WHERE [Key]={ToleranceKey} AND ValidFrom={SettingDate};
            IF @@ROWCOUNT=0 INSERT dbo.SystemSettings (Id, [Key], Value, ValidFrom)
                VALUES (NEWID(), {ToleranceKey}, {serialized}, {SettingDate});
            COMMIT TRANSACTION;
            """, ct);
        return Ok(input);
    }

    private async Task<IQueryable<Header>?> VisibleOrders(CancellationToken ct)
    {
        var allowed = await permissions.GetEffectiveAsync(User, ct);
        if (IsWarehouseOperator(User) && allowed.Contains("inventory.view")) return Orders(db);
        return allowed.Contains("sales.view") && Actor != Guid.Empty
            ? Orders(db).Where(row => row.CreatedBy == Actor)
            : null;
    }

    [HttpPost("query"), AuthenticatedOnly("VisibleOrders limits dispatch data to the requesting seller or authorized warehouse staff.")]
    public async Task<IActionResult> Query(WarehouseGridRequest request, CancellationToken ct)
    {
        var source = await VisibleOrders(ct);
        if (source is null) return Forbid();
        var result = await ServerReportQuery.Run(source, request, ct,
            ["Number", "Customer", "DocumentDate", "ReleaseNumber"], recencyColumn: "CreatedAtUtc");
        return result.Result ?? Ok(result.Value);
    }

    private sealed record ItemView(int LineNumber, Guid YarnId, Guid ColorId, string Code, string Name, string Color, decimal NetKg);
    private sealed record PickedView(int LineNumber, int OrderLineNumber, Guid WarehouseId, string Warehouse, int Packages, decimal NetKg);
    private sealed record InvoiceSourceLine(Guid YarnId, Guid ColorId, string Code, string Name, string Color,
        long Packages, decimal NetKg, IReadOnlyList<PickedView> Picks);
    private sealed record InvoiceSource(string OrderNumber, string ReleaseNumber, string InvoiceNumber,
        Guid CustomerId, IReadOnlyList<InvoiceSourceLine> Lines);

    [HttpGet("{id:guid}"), AuthenticatedOnly("VisibleOrders limits dispatch data to the requesting seller or authorized warehouse staff.")]
    public async Task<IActionResult> Get(Guid id, CancellationToken ct)
    {
        var source = await VisibleOrders(ct);
        if (source is null) return Forbid();
        var header = await source.SingleOrDefaultAsync(x => x.Id == id, ct);
        if (header is null) return NotFound();
        var (items, picked) = await ReadLines(id, ct);
        var invoiceSource = header.ReleaseNumber is { } releaseNumber
            ? BuildInvoiceSource(header, releaseNumber, items, picked)
            : null;
        var saleId = invoiceSource is null ? null : await LinkedSaleId(id, ct);
        var warehouse = IsWarehouseOperator(User) && saleId.HasValue &&
            (await permissions.GetEffectiveAsync(User, ct)).IsSupersetOf(["inventory.view", "inventory.edit"]);
        var canIssue = warehouse && header.Stage == "ReadyToIssue";
        var canUploadEvidence = warehouse && header.Stage == "Issued";
        return Ok(new { header, items, picked, invoiceSource, saleId, canIssue, canUploadEvidence });
    }

    private async Task<(List<ItemView> Items, List<PickedView> Picks)> ReadLines(Guid id, CancellationToken ct)
    {
        var items = await db.Database.SqlQuery<ItemView>($"""
            SELECT l.LineNumber, l.YarnId, l.ColorId, y.Code,
                COALESCE(NULLIF(y.ComprehensiveName, N''), y.NameFa) AS Name, c.Value AS Color, l.NetKg
            FROM dbo.DispatchOrderItems l
            JOIN dbo.YarnItems y ON y.Id=l.YarnId JOIN dbo.YarnColors c ON c.Id=l.ColorId
            WHERE l.OrderId={id}
            """).OrderBy(x => x.LineNumber).ToListAsync(ct);
        var picked = await db.Database.SqlQuery<PickedView>($"""
            SELECT l.LineNumber, l.OrderLineNumber, l.WarehouseId, w.NameFa AS Warehouse, l.Packages, l.NetKg
            FROM dbo.DispatchReleaseItems l JOIN dbo.Warehouses w ON w.Id=l.WarehouseId
            WHERE l.OrderId={id} ORDER BY l.LineNumber
            """).ToListAsync(ct);
        return (items, picked);
    }

    private static InvoiceSource BuildInvoiceSource(Header header, string releaseNumber, List<ItemView> items, List<PickedView> picked)
    {
        var itemsByNumber = items.ToDictionary(item => item.LineNumber);
        var groups = picked.GroupBy(pick =>
        {
            var item = itemsByNumber[pick.OrderLineNumber];
            return (item.YarnId, item.ColorId, item.Code, item.Name, item.Color);
        });
        var lines = groups.Select(group => new InvoiceSourceLine(group.Key.YarnId, group.Key.ColorId, group.Key.Code,
            group.Key.Name, group.Key.Color, group.Sum(pick => (long)pick.Packages), group.Sum(pick => pick.NetKg),
            group.ToArray())).ToArray();
        return new InvoiceSource(header.Number, releaseNumber, releaseNumber.Replace('H', 'S'), header.CustomerId, lines);
    }

    [HttpPost, RequirePermission("sales.create"), RequirePermission("sales.view")]
    public async Task<IActionResult> Create(CreateOrder input, CancellationToken ct)
    {
        if (Actor == Guid.Empty) return Unauthorized();
        if (input.Id == Guid.Empty || input.CustomerId == Guid.Empty || input.Date == default ||
            input.Date > DateOnly.FromDateTime(DateTime.Today) || input.Items is not {Count: > 0 and <= 200} ||
            input.Items.Any(x => x is null || x.NetKg <= 0 || x.NetKg >= 1_000_000_000_000m || decimal.Round(x.NetKg, 6) != x.NetKg))
            return BadRequest(new { error = "مشتری، تاریخ و وزن خالص ردیف‌های دستور را بررسی کنید." });

        var actor = Actor;
        return await db.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var lockName = "DispatchOrder/" + input.Id.ToString("D");
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                DECLARE @result int;
                EXEC @result=sys.sp_getapplock @Resource={lockName}, @LockMode='Exclusive', @LockOwner='Transaction', @LockTimeout=10000;
                IF @result < 0 THROW 51000, 'Dispatch order is busy.', 1;
                """, ct);
            var saved = await Orders(db).SingleOrDefaultAsync(x => x.Id == input.Id, ct);
            if (saved is not null)
            {
                var previous = await db.Database.SqlQueryRaw<OrderItem>(
                    "SELECT YarnId,ColorId,NetKg FROM dbo.DispatchOrderItems WHERE OrderId={0} ORDER BY LineNumber", input.Id).ToListAsync(ct);
                if (saved.CreatedBy != actor || saved.CustomerId != input.CustomerId || saved.DocumentDate != input.Date ||
                    saved.AllowImmediateIssue != input.AllowImmediateIssue || !previous.SequenceEqual(input.Items))
                    return (IActionResult)Conflict(new { error = "این شناسه پیش‌تر با اطلاعات دیگری ثبت شده است." });
                await tx.CommitAsync(ct);
                return Ok(new { saved.Id, saved.Number });
            }
            if (!await db.Persons.AnyAsync(p => p.Id == input.CustomerId && p.IsActive &&
                (p.Job!.Code == "CUSTOMER" || p.Roles.Any(role => role.Role == "Customer")), ct))
                return BadRequest(new { error = "مشتری فعال را انتخاب کنید." });
            var ids = input.Items.Select(line => line.ColorId).Distinct().ToArray();
            var colors = await (from color in db.Set<YarnColor>() join yarn in db.YarnItems on color.YarnId equals yarn.Id
                where ids.Contains(color.Id) && yarn.IsActive select new { color.Id, color.YarnId }).ToDictionaryAsync(c => c.Id, c => c.YarnId, ct);
            if (input.Items.Any(line => !colors.TryGetValue(line.ColorId, out var yarnId) || yarnId != line.YarnId))
                return BadRequest(new { error = "رنگ هر ردیف باید متعلق به کالای فعال همان ردیف باشد." });
            var sequence = (await db.Database.SqlQueryRaw<int>("SELECT NEXT VALUE FOR dbo.DispatchOrderNumbers AS Value").ToListAsync(ct)).Single();
            var number = FormattableString.Invariant($"D{sequence}");
            var tolerance = await ReadTolerance(ct);
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT dbo.DispatchOrders (Id,Number,CustomerId,DocumentDate,CreatedBy,CreatedAtUtc,AllowImmediateIssue,TolerancePercent,Stage)
                VALUES ({input.Id},{number},{input.CustomerId},{input.Date},{actor},{DateTime.UtcNow},{input.AllowImmediateIssue},{tolerance},N'WarehouseQueue')
                """, ct);
            var items = JsonSerializer.Serialize(input.Items);
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT dbo.DispatchOrderItems (OrderId,LineNumber,YarnId,ColorId,NetKg)
                SELECT {input.Id}, CONVERT(int, position.[key])+1, line.YarnId, line.ColorId, line.NetKg
                FROM OPENJSON({items}) AS position
                CROSS APPLY OPENJSON(position.[value]) WITH (YarnId uniqueidentifier, ColorId uniqueidentifier, NetKg decimal(18,6)) AS line
                OPTION (LOOP JOIN, MAXDOP 1)
                """, ct);
            await tx.CommitAsync(ct);
            return Ok(new { input.Id, Number = number });
        });
    }

    [HttpPost("{id:guid}/prepare"), RequirePermission("inventory.edit")]
    public async Task<IActionResult> Prepare(Guid id, PrepareRelease input, CancellationToken ct)
    {
        if (!IsWarehouseOperator(User) || Actor == Guid.Empty) return Forbid();
        if (input.Date == default || input.Date > DateOnly.FromDateTime(DateTime.Today) || input.RowVersion is not {Length: 8} ||
            input.Items is not {Count: > 0 and <= 2000} || input.Items.Any(x => x is null || x.WarehouseId == Guid.Empty ||
                x.Packages <= 0 || x.NetKg <= 0 || x.NetKg >= 1_000_000_000_000m || decimal.Round(x.NetKg, 6) != x.NetKg))
            return BadRequest(new { error = "تاریخ، انبار، بسته و وزن واقعی را بررسی کنید." });
        var actor = Actor;
        return await db.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var header = await Orders(db).SingleOrDefaultAsync(d => d.Id == id, ct);
            if (header is null) return (IActionResult)NotFound();
            if (header.ReleaseNumber is { } savedNumber && header.ReleaseDate == input.Date)
            {
                var previous = await db.Database.SqlQuery<PickedLine>($"""
                    SELECT OrderLineNumber, WarehouseId, Packages, NetKg
                    FROM dbo.DispatchReleaseItems WHERE OrderId={id} ORDER BY LineNumber
                    """).ToListAsync(ct);
                if (previous.SequenceEqual(input.Items))
                {
                    await tx.CommitAsync(ct);
                    return Ok(new { id, releaseNumber = savedNumber, stage = header.Stage });
                }
            }
            if (header.Stage != "WarehouseQueue" || !header.RowVersion.SequenceEqual(input.RowVersion))
                return Conflict(new { error = "دستور تغییر کرده است. آن را دوباره باز کنید." });
            if (input.Date < header.DocumentDate)
                return BadRequest(new { error = "تاریخ حواله نمی‌تواند پیش از تاریخ دستور باشد." });
            var requested = await db.Database.SqlQuery<RequestedWeight>($"""
                SELECT LineNumber, NetKg FROM dbo.DispatchOrderItems WHERE OrderId={id}
                """).ToDictionaryAsync(x => x.LineNumber, x => x.NetKg, ct);
            var picked = input.Items.GroupBy(x => x.OrderLineNumber).ToDictionary(g => g.Key, g => g.Sum(x => x.NetKg));
            if (picked.Count != requested.Count || picked.Keys.Any(key => !requested.ContainsKey(key)))
                return BadRequest(new { error = "ریز آماده‌شده را برای همهٔ ردیف‌های دستور مشخص کنید." });
            foreach (var (line, netKg) in requested)
                if (!WithinTolerance(netKg, picked[line], header.TolerancePercent))
                    return BadRequest(new { line, error = $"وزن ردیف {line} خارج از تلورانس {header.TolerancePercent}% است." });
            var warehouses = input.Items.Select(x => x.WarehouseId).Distinct().ToArray();
            if (await db.Warehouses.CountAsync(x => warehouses.Contains(x.Id) && x.IsActive, ct) != warehouses.Length)
                return BadRequest(new { error = "انبار مبدأ همهٔ ردیف‌ها باید فعال باشد." });
            var fiscalYear = new PersianCalendar().GetYear(input.Date.ToDateTime(TimeOnly.MinValue));
            var sequence = (await db.Database.SqlQuery<int>($"""
                SET NOCOUNT ON;
                UPDATE dbo.DispatchReleaseNumbers WITH (UPDLOCK, HOLDLOCK) SET LastNumber=LastNumber+1 WHERE FiscalYear={fiscalYear};
                IF @@ROWCOUNT=0 INSERT dbo.DispatchReleaseNumbers VALUES ({fiscalYear},10001);
                SELECT LastNumber AS Value FROM dbo.DispatchReleaseNumbers WHERE FiscalYear={fiscalYear};
                """).ToListAsync(ct)).Single();
            if (sequence > 99999) return Conflict(new { error = "ظرفیت شماره‌های پنج‌رقمی حواله در این سال تکمیل شده است." });
            var number = FormattableString.Invariant($"{sequence:D5}H{fiscalYear % 100:D2}");
            var stage = header.AllowImmediateIssue ? "ReadyToIssue" : "SalesApproval";
            var changed = await db.Database.ExecuteSqlInterpolatedAsync($"""
                UPDATE dbo.DispatchOrders SET Stage={stage}, ReleaseNumber={number}, ReleaseDate={input.Date}, PreparedBy={actor}, PreparedAtUtc={DateTime.UtcNow}
                WHERE Id={id} AND RowVersion={input.RowVersion} AND Stage=N'WarehouseQueue'
                """, ct);
            if (changed != 1) return Conflict(new { error = "حواله هم‌زمان در حال آماده‌سازی بود. رکورد را بازخوانی کنید." });
            var items = JsonSerializer.Serialize(input.Items);
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT dbo.DispatchReleaseItems (OrderId,OrderLineNumber,LineNumber,WarehouseId,Packages,NetKg)
                SELECT {id}, line.OrderLineNumber, CONVERT(int, position.[key])+1, line.WarehouseId, line.Packages, line.NetKg
                FROM OPENJSON({items}) AS position
                CROSS APPLY OPENJSON(position.[value]) WITH (OrderLineNumber int, WarehouseId uniqueidentifier, Packages int, NetKg decimal(18,6)) AS line
                OPTION (LOOP JOIN, MAXDOP 1)
                """, ct);
            await tx.CommitAsync(ct);
            return Ok(new { id, releaseNumber = number, stage });
        });
    }

    private sealed record RequestedWeight(int LineNumber, decimal NetKg);
    internal static bool WithinTolerance(decimal expected, decimal actual, decimal percentage)
        => Math.Abs(actual - expected) * 100 <= expected * percentage;

    [HttpPost("{id:guid}/approve"), RequirePermission("sales.edit")]
    public async Task<IActionResult> Approve(Guid id, ApproveRelease input, CancellationToken ct)
    {
        if (Actor == Guid.Empty) return Unauthorized();
        if (input.RowVersion is not {Length: 8}) return BadRequest();
        var changed = await db.Database.ExecuteSqlInterpolatedAsync($"""
            UPDATE dbo.DispatchOrders SET Stage=N'ReadyToIssue', ApprovedBy={Actor}
            WHERE Id={id} AND CreatedBy={Actor} AND RowVersion={input.RowVersion} AND Stage=N'SalesApproval'
            """, ct);
        if (changed != 1) return Conflict(new { error = "این درخواست در انتظار تأیید شما نیست یا نسخهٔ آن تغییر کرده است." });
        return Ok(new { id, stage = "ReadyToIssue" });
    }
}
