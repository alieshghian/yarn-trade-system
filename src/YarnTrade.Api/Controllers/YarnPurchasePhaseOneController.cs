using System.Data;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;
using YarnTrade.Api.Services;

namespace YarnTrade.Api.Controllers;

// Cross-supplier record access is restricted to administrators with purchasing permissions.
[ApiController, Authorize(Roles = "Administrator"), Route("api/yarn-purchase-phase1")]
public sealed partial class YarnPurchasePhaseOneController(AppDbContext db, PostingService posting, YarnPurchaseRuntime runtime) : ControllerBase
{
    private static readonly JsonDocument ContainerTypes = LoadContainerTypes();

    private bool Enabled => posting.YarnPurchaseEnabled;

    [HttpGet("readiness"), RequirePermission("commerce.view"), RequirePermission("purchases.view")]
    public IActionResult Readiness() => Enabled && (runtime.Restored || runtime.Evidence.HasValue)
        ? Ok(new { enabled = true, runtime.Restored, runtime.Evidence }) : NotFound();

    [HttpGet("invoices/{invoiceId:guid}/allocations"), RequirePermission("commerce.view"), RequirePermission("purchases.view")]
    public async Task<IActionResult> InvoiceAllocations(Guid invoiceId, int page = 1, int pageSize = 25, CancellationToken ct = default)
    {
        if (!Enabled) return NotFound();
        if (!await db.PurchaseInvoices.AnyAsync(invoice => invoice.Id == invoiceId, ct)) return NotFound();
        var rows = db.Database.SqlQuery<AllocationLine>($"""
            SELECT a.Id, i.Id AS InvoiceLineId, i.OriginalDescription AS Product, i.LineNumber, a.PackageCount,
                a.Packaging, a.NetWeightKg, a.GrossWeightKg, a.CommercialCbm,
                c.Id AS ContainerId, c.ContainerNumber, c.ContainerType, c.VerifiedPayloadKg, b.BillNumber,
                COALESCE(c.TransportMode, CASE WHEN c.ContainerType = 'TRUCK' THEN 'ROAD' END) AS TransportMode,
                CASE WHEN c.ContainerType = 'TRUCK' THEN c.ContainerNumber END AS TruckNumber,
                b.EquipmentRosterJson AS BillRosterJson, COALESCE(a.CbmPerTonSnapshot, reference.CbmPerTon) AS CbmPerTon
            FROM dbo.YarnPurchaseCargoAllocations a
            JOIN dbo.PurchaseInvoiceItems i ON i.Id = a.PurchaseInvoiceItemId
            JOIN dbo.YarnPurchaseShipmentContainers c ON c.Id = a.ShipmentContainerId
            JOIN dbo.YarnPurchaseBillsOfLading b ON b.Id = c.BillOfLadingId
            OUTER APPLY (
                SELECT CASE WHEN COUNT_BIG(*) = 1 THEN MAX(p.CbmPerTon) END AS CbmPerTon
                FROM dbo.YarnPackagingCoefficients p
                JOIN dbo.YarnDefinitionReferences k ON k.Id = p.PackagingId AND k.FieldId = 'packaging'
                WHERE p.YarnId = i.YarnItemId AND TRIM(k.Name) = CASE a.Packaging
                    WHEN 'SACK' THEN N'گونی' WHEN 'CARTON' THEN N'کارتن' WHEN 'PALLET' THEN N'پالت' WHEN 'BALE' THEN N'عدل' END
            ) reference
            WHERE i.PurchaseInvoiceId = {invoiceId} AND a.Status = 'Allocated'
            """);
        return Ok(await ListPage.ReadAsync(rows.OrderBy(row => row.LineNumber).ThenBy(row => row.Id), page, pageSize, ct));
    }
    [HttpPost("bills"), RequirePermission("commerce.edit")]
    public async Task<IActionResult> RegisterBill(RegisterBillRequest request, CancellationToken ct)
    {
        if (!Enabled) return NotFound();
        var billNumber = Normalize(request.Number);
        if (billNumber.Length is 0 or > 120 || request.Id == Guid.Empty)
            return BadRequest(new { error = "شمارهٔ بارنامه و شناسهٔ معتبر الزامی است." });

        return await InTransaction(async () =>
        {
            var existing = await db.Database.SqlQuery<Bill>($"""
                SELECT Id, BillNumber FROM dbo.YarnPurchaseBillsOfLading WITH (UPDLOCK, HOLDLOCK)
                WHERE BillNumber = {billNumber}
                """).SingleOrDefaultAsync(ct);
            if (existing is not null) return Ok(existing);
            if (await db.Database.SqlQuery<Guid>($"""
                SELECT Id AS Value FROM dbo.YarnPurchaseBillsOfLading WITH (UPDLOCK, HOLDLOCK) WHERE Id = {request.Id}
                """).AnyAsync(ct)) return Conflict(new { error = "شناسه قبلاً برای بارنامه‌ای دیگر استفاده شده است." });
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT dbo.YarnPurchaseBillsOfLading (Id, BillNumber) VALUES ({request.Id}, {billNumber})
                """, ct);
            return Ok(new Bill { Id = request.Id, BillNumber = billNumber });
        }, ct);
    }

    [HttpPost("bills/{billId:guid}/containers"), RequirePermission("commerce.edit")]
    public async Task<IActionResult> RegisterContainer(Guid billId, RegisterContainerRequest request, CancellationToken ct)
    {
        if (!Enabled) return NotFound();
        var number = Normalize(request.Number);
        var type = Normalize(request.Type);
        var mode = request.TransportMode is null ? null : Normalize(request.TransportMode);
        if (type == "40HQ") type = "40HC";
        if (mode == "RAIL" && type == "20GP")
            return BadRequest(new { error = "برای حمل ریلی فقط کانتینر ۴۰ فوت یا ۴۰ فوت های‌کیوب مجاز است." });
        if (mode is not null && (mode is not ("SEA" or "ROAD" or "RAIL") || (mode == "ROAD") != (type == "TRUCK")))
            return BadRequest(new { error = "روش حمل با نوع وسیله مطابقت ندارد." });
        if (number.Length is 0 or > 40 || request.Id == Guid.Empty || !TryGetCapacity(type, out _)
            || request.VerifiedPayloadKg <= 0 || (type == "TRUCK" && request.VerifiedPayloadKg > 22_000) || !FitsPrecision(request.VerifiedPayloadKg))
            return BadRequest(new { error = "شماره، نوع و ظرفیت وزنی تأییدشدهٔ کانتینر لازم است." });
        return await InTransaction(async () =>
        {
            var billNumber = await db.Database.SqlQuery<string>($"""
                SELECT BillNumber AS Value FROM dbo.YarnPurchaseBillsOfLading WITH (UPDLOCK, HOLDLOCK) WHERE Id = {billId}
                """).SingleOrDefaultAsync(ct);
            if (billNumber is null) return NotFound();
            if (type == "TRUCK" && SameTruckAndBillNumber(number, billNumber))
                return BadRequest(new { code = "BILL_NUMBER_CONFLICT", error = "شمارهٔ بارنامه باید با شمارهٔ تراک متفاوت باشد." });
            var existing = await db.Database.SqlQuery<Container>($"""
                SELECT Id, ContainerNumber, ContainerType, VerifiedPayloadKg, RowVersion, TransportMode
                FROM dbo.YarnPurchaseShipmentContainers WITH (UPDLOCK, HOLDLOCK)
                WHERE BillOfLadingId = {billId} AND ContainerNumber = {number}
                """).SingleOrDefaultAsync(ct);
            if (mode is not null && (existing is null || existing.TransportMode is null) && !await AllowMixedTransport(ct)
                && await db.Database.SqlQuery<int>($"""
                    SELECT TOP (1) 1 AS Value FROM dbo.YarnPurchaseShipmentContainers
                    WHERE BillOfLadingId={billId} AND TransportMode IS NOT NULL AND TransportMode<>{mode}
                    """).AnyAsync(ct)) return MixedTransportConflict();
            if (existing is not null)
            {
                if (existing.ContainerType != type || existing.VerifiedPayloadKg != request.VerifiedPayloadKg
                    || (mode is not null && existing.TransportMode is not null && existing.TransportMode != mode))
                    return Conflict(new { error = "این وسیله با مشخصات دیگری در بارنامه ثبت شده است." });
                if (mode is null || existing.TransportMode is not null) return Ok(existing);
                await db.Database.ExecuteSqlInterpolatedAsync($"""
                    UPDATE dbo.YarnPurchaseShipmentContainers SET TransportMode = {mode} WHERE Id = {existing.Id}
                    """, ct);
                return Ok(await LockContainer(existing.Id, ct));
            }
            if (runtime.Restored && await db.Database.SqlQuery<Guid>($"""
                SELECT c.Id AS Value FROM dbo.YarnPurchaseShipmentContainers c WITH (UPDLOCK, HOLDLOCK)
                WHERE c.BillOfLadingId = {billId} AND ({type} = N'TRUCK' OR c.ContainerType = N'TRUCK')
                """).AnyAsync(ct))
                return Conflict(new { error = "برای هر بارنامهٔ زمینی فقط یک شماره تراک مجاز است." });
            if (await LockContainer(request.Id, ct) is not null) return Conflict(new { error = "شناسهٔ کانتینر قبلاً استفاده شده است." });
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT dbo.YarnPurchaseShipmentContainers (Id, BillOfLadingId, ContainerNumber, ContainerType, VerifiedPayloadKg, TransportMode)
                VALUES ({request.Id}, {billId}, {number}, {type}, {Money("payload", request.VerifiedPayloadKg)}, {mode})
                """, ct);
            return Ok(await LockContainer(request.Id, ct));
        }, ct);
    }

    [HttpPost("containers/{containerId:guid}/allocations"), RequirePermission("commerce.edit"), RequirePermission("purchases.edit")]
    public async Task<IActionResult> Allocate(Guid containerId, AllocateRequest request, CancellationToken ct)
    {
        if (!Enabled) return NotFound();
        if (!Valid(request))
            return BadRequest(new { error = "وزن ناخالص باید بیشتر از وزن خالص باشد. مقدار، تعداد بسته و ابعاد را بررسی کنید." });

        return await InTransaction(async () =>
        {
            var container = await LockContainer(containerId, ct);
            if (container is null) return NotFound();
            // Take the same locks for every operation. Container and source-line limits
            // are checked after locking, so simultaneous contributions cannot overbook either.
            var source = await db.Database.SqlQuery<InvoiceLine>($"""
                SELECT i.NetWeight, i.GrossWeight, i.PackageCount, i.Unit, p.Status,
                       p.RowVersion AS InvoiceRowVersion
                FROM dbo.PurchaseInvoiceItems i WITH (UPDLOCK, HOLDLOCK)
                JOIN dbo.PurchaseInvoices p WITH (UPDLOCK, HOLDLOCK) ON i.PurchaseInvoiceId = p.Id
                WHERE i.Id = {request.InvoiceLineId}
                """).SingleOrDefaultAsync(ct);
            if (source is null) return NotFound();
            var existing = await ReadAllocation(request.RequestId, ct);
            if (existing is not null) return existing.Matches(containerId, request)
                ? Ok(new { allocation = existing, container }) : Conflict(new { error = "شناسهٔ درخواست قبلاً با مقادیر دیگری ثبت شده است." });
            if (runtime.Restored && await IsLoadingClosed(containerId, ct))
                return Conflict(new { code = "CONTAINER_LOADING_CLOSED", error = "بارگیری این کانتینر بسته شده است." });
            if (runtime.Restored && await db.Database.SqlQuery<int>($"""
                SELECT 1 AS Value FROM dbo.YarnPurchaseFreightCosts cost
                JOIN dbo.YarnPurchaseShipmentContainers c ON c.BillOfLadingId=cost.BillId
                WHERE c.Id={containerId} AND cost.ContainerId IS NULL AND cost.IsLocked=1
                """).AnyAsync(ct))
                return Conflict(new { code = "FINAL_WAYBILL_COST_CARGO_LOCKED", error = "تسهیم هزینهٔ کل بارنامه قطعی شده است و نمی‌توان بار تازه به آن افزود." });
            if (await db.Database.SqlQuery<Guid>($"""
                SELECT ContainerId AS Value FROM dbo.YarnPurchaseContainerFreightShares WHERE ContainerId = {containerId} AND BookedUsd IS NOT NULL
                """).AnyAsync(ct)) return Conflict(new { code = "FINAL_CONTAINER_FREIGHT_CARGO_LOCKED" });
            if (!source.InvoiceRowVersion.SequenceEqual(request.InvoiceRowVersion!)
                || !container.RowVersion.SequenceEqual(request.ContainerRowVersion!))
                return Conflict(new { code = "CONCURRENCY_CONFLICT", error = "اطلاعات تغییر کرده است. رکورد را دوباره باز کنید." });
            if (await db.Database.SqlQuery<Guid>($"""
                SELECT ContainerId AS Value FROM dbo.YarnPurchaseContainerReceipts WHERE ContainerId = {containerId}
                """).AnyAsync(ct)) return Conflict(new { code = "CONTAINER_RECEIVED" });
            if (source.Status != (int)DocumentStatus.Draft && (source.Status != (int)DocumentStatus.Posted ||
                !await db.Database.SqlQuery<Guid>($"""
                    SELECT s.PurchaseInvoiceId AS Value FROM dbo.YarnPurchaseCurrencySnapshots s
                    JOIN dbo.PurchaseInvoiceItems i ON i.PurchaseInvoiceId = s.PurchaseInvoiceId
                    WHERE i.Id = {request.InvoiceLineId} AND s.FinalizedAtUtc IS NOT NULL
                    """).AnyAsync(ct)) || !string.Equals(source.Unit, "KG", StringComparison.OrdinalIgnoreCase))
                return Conflict(new { error = "تخصیص فقط برای ردیف خرید نخ با واحد کیلوگرم مجاز است." });
            if (!TryGetCapacity(container.ContainerType, out var capacity) || container.VerifiedPayloadKg is null)
                return Conflict(new { error = "ظرفیت وزنی تأییدشدهٔ کانتینر لازم است." });
            if (request.LengthMm is int length && (length > capacity.LengthMm || request.WidthMm > capacity.DoorWidthMm
                || request.HeightMm > capacity.DoorHeightMm))
                return BadRequest(new { error = "ابعاد بسته از محدودهٔ طول بارگیری یا دهانهٔ در بزرگ‌تر است." });

            var usedLine = await db.Database.SqlQuery<AllocationUsage>($"""
                SELECT COALESCE(SUM(AllocatedQuantityKg), 0) AS Quantity,
                    COALESCE(SUM(NetWeightKg), 0) AS NetWeight,
                    COALESCE(SUM(GrossWeightKg), 0) AS GrossWeight,
                    COALESCE(SUM(CAST(PackageCount AS bigint)), 0) AS Packages
                FROM dbo.YarnPurchaseCargoAllocations
                WHERE PurchaseInvoiceItemId = {request.InvoiceLineId} AND Status = 'Allocated'
                """).SingleAsync(ct);
            if (usedLine.Quantity + request.QuantityKg > source.NetWeight
                || usedLine.NetWeight + request.NetWeightKg > source.NetWeight
                || usedLine.GrossWeight + request.GrossWeightKg > source.GrossWeight
                || usedLine.Packages + request.PackageCount > source.PackageCount)
                return Conflict(new { error = "تخصیص از مقدار، وزن یا تعداد بستهٔ باقی‌مانده در ردیف بیشتر است." });

            var usedContainer = await db.Database.SqlQuery<ContainerUsage>($"""
                SELECT COALESCE(SUM(GrossWeightKg), 0) AS GrossWeight,
                  COALESCE(SUM(CAST(PackageLengthMm AS decimal(10,0)) * PackageWidthMm * PackageHeightMm * PackageCount
                    / 1000000000.0), 0) AS MeasuredCbm
                FROM dbo.YarnPurchaseCargoAllocations
                WHERE ShipmentContainerId = {containerId} AND Status = 'Allocated'
                """).SingleAsync(ct);
            var requestedVolume = ((decimal?)request.LengthMm * request.WidthMm * request.HeightMm * request.PackageCount ?? 0) / 1_000_000_000m;
            if (usedContainer.GrossWeight + request.GrossWeightKg > container.VerifiedPayloadKg
                || usedContainer.MeasuredCbm + requestedVolume > capacity.InternalCbm)
                return Conflict(new { error = "وزن بار یا مجموع حجم فیزیکی اندازه‌گیری‌شده از سقف کانتینر بیشتر است." });

            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT dbo.YarnPurchaseCargoAllocations
                    (Id, ShipmentContainerId, PurchaseInvoiceItemId, AllocatedQuantityKg, PackageCount,
                    NetWeightKg, GrossWeightKg, CommercialCbm, PackageLengthMm, PackageWidthMm, PackageHeightMm, Packaging, Status)
                VALUES ({request.RequestId}, {containerId}, {request.InvoiceLineId}, {Money("quantity", request.QuantityKg)}, {request.PackageCount},
                    {Money("net", request.NetWeightKg)}, {Money("gross", request.GrossWeightKg)}, {Money("cbm", request.CommercialCbm)}, {request.LengthMm},
                    {request.WidthMm}, {request.HeightMm}, {request.Packaging}, 'Allocated')
                """, ct);
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                UPDATE dbo.YarnPurchaseShipmentContainers SET VerifiedPayloadKg = VerifiedPayloadKg WHERE Id = {containerId}
                """, ct);

            // Touch the invoice token so an edit that read pre-allocation limits cannot commit.
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                UPDATE p SET UpdatedAtUtc = SYSUTCDATETIME() FROM dbo.PurchaseInvoices p
                JOIN dbo.PurchaseInvoiceItems i ON i.PurchaseInvoiceId = p.Id WHERE i.Id = {request.InvoiceLineId}
                """, ct);
            return Ok(new { allocation = await ReadAllocation(request.RequestId, ct), container = await LockContainer(containerId, ct) });
        }, ct);
    }

    private static bool Valid(AllocateRequest request)
    {
        var dimensions = new[] { request.LengthMm, request.WidthMm, request.HeightMm };
        return request.RequestId != Guid.Empty && request.InvoiceLineId != Guid.Empty
            && request.InvoiceRowVersion?.Length == 8 && request.ContainerRowVersion?.Length == 8
            && request.QuantityKg > 0 && request.NetWeightKg > 0 && request.GrossWeightKg > request.NetWeightKg
            && request.PackageCount >= 0 && request.CommercialCbm >= 0 && request.Packaging is ("CARTON" or "SACK" or "PALLET" or "BALE" or "OTHER")
            && (dimensions.All(x => x == null) || dimensions.All(x => x is > 0))
            && new[] { request.QuantityKg, request.NetWeightKg, request.GrossWeightKg, request.CommercialCbm }.All(FitsPrecision);
    }

    private async Task<IActionResult> InTransaction(Func<Task<IActionResult>> action, CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is not null) return await action();
        var retry = false;
        return await db.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            if (retry) db.ChangeTracker.Clear();
            retry = true;
            await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.Serializable, ct);
            var response = await action();
            if (response is ObjectResult {StatusCode: >= 400} or StatusCodeResult {StatusCode: >= 400})
            {
                await transaction.RollbackAsync(ct);
                db.ChangeTracker.Clear();
                return response;
            }
            await transaction.CommitAsync(ct);
            return response;
        });
    }

    private Task<Container?> LockContainer(Guid id, CancellationToken ct) => db.Database.SqlQuery<Container>($"""
        SELECT Id, ContainerNumber, ContainerType, VerifiedPayloadKg, RowVersion, TransportMode
        FROM dbo.YarnPurchaseShipmentContainers WITH (UPDLOCK, HOLDLOCK) WHERE Id = {id}
        """).SingleOrDefaultAsync(ct);

    private Task<Allocation?> ReadAllocation(Guid id, CancellationToken ct) => db.Database.SqlQuery<Allocation>($"""
        SELECT Id, ShipmentContainerId, PurchaseInvoiceItemId, AllocatedQuantityKg, PackageCount, NetWeightKg,
            GrossWeightKg, CommercialCbm, PackageLengthMm, PackageWidthMm, PackageHeightMm, Packaging, Status, RowVersion
        FROM dbo.YarnPurchaseCargoAllocations WITH (UPDLOCK, HOLDLOCK) WHERE Id = {id}
        """).SingleOrDefaultAsync(ct);

    private static string Normalize(string? value) => (value ?? "").Trim().ToUpperInvariant();

    private static bool FitsPrecision(decimal value) => value < 100_000_000_000_000m && decimal.Round(value, 6) == value;

    private static JsonDocument LoadContainerTypes()
    {
        using var stream = typeof(YarnPurchasePhaseOneController).Assembly.GetManifestResourceStream("YarnTrade.ContainerTypes.Stage1.json")
            ?? throw new InvalidOperationException("Container specification unavailable.");
        return JsonDocument.Parse(stream);
    }

    private static bool TryGetCapacity(string id, out Capacity capacity)
    {
        if (id == "TRUCK")
        {
            // The planning profile has a volume and payload limit. Actual door dimensions are unknown.
            capacity = new Capacity(0, 0, 0, 80m);
            return true;
        }
        foreach (var item in ContainerTypes.RootElement.GetProperty("containerTypes").EnumerateArray())
        {
            if (item.GetProperty("id").GetString() != id) continue;
            var interior = item.GetProperty("internal");
            var door = item.GetProperty("doorOpening");
            var length = interior.GetProperty("length").GetDecimal();
            capacity = new Capacity(length * 1000, door.GetProperty("width").GetDecimal() * 1000,
                door.GetProperty("height").GetDecimal() * 1000,
                length * interior.GetProperty("width").GetDecimal() * interior.GetProperty("height").GetDecimal());
            return true;
        }

        capacity = default;
        return false;
    }

    public sealed record RegisterBillRequest(Guid Id, string Number);
    public sealed record RegisterContainerRequest(Guid Id, string Number, string Type, decimal VerifiedPayloadKg, string? TransportMode = null);
    public sealed record AllocateRequest(Guid RequestId, Guid InvoiceLineId, byte[]? InvoiceRowVersion, byte[]? ContainerRowVersion,
        decimal QuantityKg, int PackageCount, decimal NetWeightKg, decimal GrossWeightKg, decimal CommercialCbm,
        int? LengthMm, int? WidthMm, int? HeightMm, string Packaging);

    private readonly record struct Capacity(decimal LengthMm, decimal DoorWidthMm, decimal DoorHeightMm, decimal InternalCbm);

    private sealed class Bill
    {
        public Guid Id { get; set; }
        public string BillNumber { get; set; } = "";
    }

    private sealed class Container
    {
        public Guid Id { get; set; }
        public string ContainerNumber { get; set; } = "";
        public string ContainerType { get; set; } = "";
        public string? TransportMode { get; set; }
        public decimal? VerifiedPayloadKg { get; set; }
        public byte[] RowVersion { get; set; } = [];
    }

    private sealed class InvoiceLine
    {
        public decimal NetWeight { get; set; }
        public decimal GrossWeight { get; set; }
        public int PackageCount { get; set; }
        public string Unit { get; set; } = "";
        public int Status { get; set; }
        public byte[] InvoiceRowVersion { get; set; } = [];
    }

    private sealed class AllocationUsage
    {
        public decimal Quantity { get; set; }
        public decimal NetWeight { get; set; }
        public decimal GrossWeight { get; set; }
        public long Packages { get; set; }
    }

    private sealed class ContainerUsage
    {
        public decimal GrossWeight { get; set; }
        public decimal MeasuredCbm { get; set; }
    }

    private sealed class AllocationLine
    {
        public Guid ContainerId { get; set; }
        public Guid Id { get; set; }
        public Guid InvoiceLineId { get; set; }
        public string Product { get; set; } = "";
        public int LineNumber { get; set; }
        public int PackageCount { get; set; }
        public string? Packaging { get; set; }
        public decimal NetWeightKg { get; set; }
        public decimal GrossWeightKg { get; set; }
        public decimal CommercialCbm { get; set; }
        public string ContainerNumber { get; set; } = "";
        public string ContainerType { get; set; } = "";
        public string? TransportMode { get; set; }
        public string? TruckNumber { get; set; }
        public decimal? VerifiedPayloadKg { get; set; }
        public string? BillRosterJson { get; set; }
        public decimal? CbmPerTon { get; set; }
        public string BillNumber { get; set; } = "";
    }
    private sealed class Allocation
    {
        public Guid Id { get; set; }
        public Guid ShipmentContainerId { get; set; }
        public Guid PurchaseInvoiceItemId { get; set; }
        public decimal AllocatedQuantityKg { get; set; }
        public int PackageCount { get; set; }
        public decimal NetWeightKg { get; set; }
        public decimal GrossWeightKg { get; set; }
        public decimal CommercialCbm { get; set; }
        public int? PackageLengthMm { get; set; }
        public int? PackageWidthMm { get; set; }
        public int? PackageHeightMm { get; set; }
        public string? Packaging { get; set; }
        public string Status { get; set; } = "";
        public byte[] RowVersion { get; set; } = [];

        public bool Matches(Guid containerId, AllocateRequest request) =>
            ShipmentContainerId == containerId && PurchaseInvoiceItemId == request.InvoiceLineId
            && AllocatedQuantityKg == request.QuantityKg && PackageCount == request.PackageCount
            && NetWeightKg == request.NetWeightKg && GrossWeightKg == request.GrossWeightKg && CommercialCbm == request.CommercialCbm
            && PackageLengthMm == request.LengthMm && PackageWidthMm == request.WidthMm && PackageHeightMm == request.HeightMm && Packaging == request.Packaging;
    }
}
