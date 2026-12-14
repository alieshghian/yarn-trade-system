using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Security;
using YarnTrade.Api.Domain;

namespace YarnTrade.Api.Controllers;

public sealed partial class YarnPurchasePhaseOneController
{
    public sealed class JourneyRow
    {
        public Guid Id { get; set; }
        public Guid BillId { get; set; }
        public string BillNumber { get; set; } = "";
        public string ContainerNumber { get; set; } = "";
        public string ContainerType { get; set; } = "";
        public string Stage { get; set; } = "";
        public string? LoadingNumber { get; set; }
        public string? ArrivalNumber { get; set; }
        public string? EventDate { get; set; }
        public string? TransportMode { get; set; }
        public string? Origin { get; set; }
        public string? Destination { get; set; }
        public DateOnly? LoadedOn { get; set; }
        public DateOnly? ShippedOn { get; set; }
        public DateOnly? ArrivedOn { get; set; }
        public DateOnly? ClearedOn { get; set; }
        public decimal NetKg { get; set; }
        public decimal GrossKg { get; set; }
        public decimal Cbm { get; set; }
    }

    private IQueryable<JourneyRow> Journeys() => db.Database.SqlQuery<JourneyRow>($"SELECT * FROM dbo.YarnShipmentJourneyReport");
    private IQueryable<JourneyRow> CurrentJourneys(string stage)
    {
        var completed = ContainerReportRows("fa").Where(report => report.Status == "received").Select(report => report.Id);
        return Journeys().Where(row => row.Stage == stage && !completed.Contains(row.Id));
    }

    private static bool ValidJourneyDate(DateOnly date) => date != default && date <= DateOnly.FromDateTime(DateTime.Today);
    public sealed record JourneySelection(Guid[] ContainerIds, Guid[] BillIds, string Source);
    public sealed record JourneyTransition(Guid[] ContainerIds, DateOnly Date);
    private static string? PreviousStage(string stage) => stage switch
    {
        "shipped" => "loaded", "arrived" => "shipped", "cleared" => "arrived", _ => null
    };

    [HttpPost("journeys/{stage}/query"), RequirePermission("commerce.view"), RequirePermission("purchases.view")]
    public async Task<IActionResult> JourneyReport(string stage, WarehouseGridRequest request, CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        if (stage != "loaded" && PreviousStage(stage) == null) return BadRequest();
        var result = await ServerReportQuery.Run(CurrentJourneys(stage), request, ct,
            ["LoadingNumber","ArrivalNumber","EventDate","BillNumber","ContainerNumber","ContainerType","TransportMode","Origin","Destination","NetKg","GrossKg","Cbm"],
            defaultSortColumn: "BillNumber",sqlServerIdentifiers:true);
        return result.Result ?? Ok(result.Value);
    }

    [HttpPost("journeys/{stage}/selection"), RequirePermission("commerce.view"), RequirePermission("purchases.view")]
    public async Task<IActionResult> ResolveJourneySelection(string stage, JourneySelection input, CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        var expected = PreviousStage(stage);
        if (expected == null || input.ContainerIds.Length + input.BillIds.Length is 0 or > 1000) return BadRequest();
        if (input.Source != expected && !(stage == "arrived" && input.Source == "loaded")) return BadRequest();
        var rows = await CurrentJourneys(input.Source).Where(x =>
            (input.ContainerIds.Contains(x.Id) || input.BillIds.Contains(x.BillId)))
            .OrderBy(x => x.BillNumber).ThenBy(x => x.ContainerNumber).Take(1001).ToListAsync(ct);
        if (rows.Count > 1000) return BadRequest("حداکثر هزار وسیله در هر ثبت انتخاب کنید.");
        if (rows.Count == 0 || input.ContainerIds.Except(rows.Select(x => x.Id)).Any()
            || input.BillIds.Except(rows.Select(x => x.BillId)).Any()) return Conflict("وضعیت بار تغییر کرده است. گزارش را تازه کنید.");
        return Ok(rows);
    }

    [HttpPost("journeys/{stage}/confirm"), RequirePermission("commerce.edit"), RequirePermission("purchases.edit")]
    public async Task<IActionResult> ConfirmJourney(string stage, JourneyTransition input, CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        var expected = PreviousStage(stage);
        if (expected == null || input.ContainerIds.Length is 0 or > 1000 || !ValidJourneyDate(input.Date)) return BadRequest();
        var ids = input.ContainerIds.Distinct().Order().ToArray();
        return await InTransaction(async () =>
        {
            int? arrivalNumber = null;
            string? existingArrival = null;
            foreach (var id in ids)
            {
                if (await LockContainer(id, ct) == null) return NotFound();
                var row = await Journeys().SingleOrDefaultAsync(x => x.Id == id, ct);
                if (row == null) return Conflict("بارگیری این وسیله تأیید نشده است.");
                var (previous, current) = stage switch
                {
                    "shipped" => (row.LoadedOn, row.ShippedOn),
                    "arrived" => (row.ShippedOn ?? row.LoadedOn, row.ArrivedOn),
                    _ => (row.ArrivedOn, row.ClearedOn)
                };
                if (current == input.Date)
                {
                    if (stage == "arrived")
                    {
                        if (arrivalNumber.HasValue || existingArrival != null && existingArrival != row.ArrivalNumber)
                            return Conflict("برخی از کانتینرها در پروندهٔ دیگری اعلام ورود شده‌اند.");
                        existingArrival = row.ArrivalNumber;
                    }
                    continue;
                }
                if ((row.Stage != expected && !(stage == "arrived" && row.Stage == "loaded")) || input.Date < previous)
                    return Conflict("تاریخ یا وضعیت وسیله تغییر کرده است: " + row.ContainerNumber);
                if (stage == "arrived" && !arrivalNumber.HasValue)
                {
                    if (existingArrival != null) return Conflict("انتخاب شامل کانتینر اعلام‌ورودشده است.");
                    arrivalNumber = await NextJourneyNumber("T", ct);
                    await db.Database.ExecuteSqlInterpolatedAsync($"INSERT dbo.YarnArrivalDocuments VALUES ({arrivalNumber},{input.Date})", ct);
                }
                await db.Database.ExecuteSqlInterpolatedAsync($"""
                    IF NOT EXISTS (SELECT 1 FROM dbo.YarnShipmentJourney WHERE ContainerId={id})
                        INSERT dbo.YarnShipmentJourney (ContainerId) VALUES ({id});
                    UPDATE dbo.YarnShipmentJourney SET
                        ArrivalNumber=COALESCE({arrivalNumber},ArrivalNumber),
                        ShippedOn=CASE WHEN {stage}='shipped' THEN {input.Date} ELSE ShippedOn END,
                        ArrivedOn=CASE WHEN {stage}='arrived' THEN {input.Date} ELSE ArrivedOn END,
                        ClearedOn=CASE WHEN {stage}='cleared' THEN {input.Date} ELSE ClearedOn END
                    WHERE ContainerId={id}
                    """, ct);
            }
            return Ok(new { count = ids.Length, number = arrivalNumber.HasValue ? "T" + arrivalNumber : existingArrival });
        }, ct);
    }

    private async Task<int> NextJourneyNumber(string prefix, CancellationToken ct)
    {
        await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE dbo.YarnJourneyNumbers SET LastNumber=LastNumber+1 WHERE Prefix={prefix}", ct);
        return await db.Database.SqlQuery<int>($"SELECT LastNumber AS Value FROM dbo.YarnJourneyNumbers WHERE Prefix={prefix}").SingleAsync(ct);
    }

    private async Task<int> EnsureLoadingNumber(Guid billId, CancellationToken ct)
    {
        var existing = await db.Database.SqlQuery<int?>($"""
            SELECT Number AS Value FROM dbo.YarnLoadingDocuments WHERE BillId={billId}
            """).SingleOrDefaultAsync(ct);
        if (existing.HasValue) return existing.Value;
        var number = await NextJourneyNumber("L", ct);
        await db.Database.ExecuteSqlInterpolatedAsync($"INSERT dbo.YarnLoadingDocuments VALUES ({billId},{number})", ct);
        return number;
    }

    public sealed record LoadingCargo(Guid Id, Guid SupplierId, string PurchaseKind, Guid? ContractVersionId,
        string Description, string Packaging, int Packages, decimal NetKg, decimal GrossKg, decimal Cbm,
        Guid? YarnItemId=null, Guid? YarnColorId=null, Guid? PackagingId=null, Guid? PurchaseOrderItemId=null);
    public sealed record LoadEquipment(DateOnly Date, string Origin, string Destination, string BillNumber,
        string ContainerNumber, string ContainerType, string TransportMode, LoadingCargo[] Cargo, bool AllowOverage,
        WaybillRate? FreightRate = null, string? LoadingDecision = null);

    [HttpPost("journeys/loading"), RequirePermission("commerce.edit"), RequirePermission("purchases.edit")]
    public async Task<IActionResult> LoadJourney(LoadEquipment input, CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        var cargo = input.Cargo;
        if (!ValidJourneyDate(input.Date) || string.IsNullOrWhiteSpace(input.Origin) || input.Origin.Length > 160
            || string.IsNullOrWhiteSpace(input.Destination) || input.Destination.Length > 160 || cargo.Length is 0 or > 1000
            || cargo.Select(x => x.Id).Distinct().Count() != cargo.Length
            || input.LoadingDecision is not (null or "keepOpen" or "close")) return BadRequest("اطلاعات بارگیری کامل نیست.");
        if (input.LoadingDecision == "close" && ActorId is null) return Unauthorized();
        var weights = await ReadPackageWeights(ct);
        foreach (var line in cargo)
        {
            var range = line.Packaging switch { "SACK" => weights.Sack, "CARTON" => weights.Carton, "PALLET" => weights.Pallet, _ => null };
            if (range == null || line.Id == Guid.Empty || line.Packages <= 0 || line.NetKg <= 0 || line.GrossKg <= line.NetKg
                || line.Cbm <= 0 || !FitsPrecision(line.NetKg) || !FitsPrecision(line.GrossKg) || !FitsPrecision(line.Cbm)
                || line.NetKg / line.Packages < range.Min || line.NetKg / line.Packages > range.Max
                || string.IsNullOrWhiteSpace(line.Description) || line.Description.Length > 240
                || line.PurchaseKind is not ("PARTNERSHIP" or "PARTNER_SALE" or "DIRECT")
                || (line.PurchaseKind == "PARTNERSHIP") != line.ContractVersionId.HasValue)
                return BadRequest("مشخصات ردیف، وزن هر بسته یا قرارداد را بررسی کنید.");
        }
        var suppliers = cargo.Select(x => x.SupplierId).Distinct().ToArray();
        var contracts = cargo.Where(x => x.ContractVersionId.HasValue).Select(x => x.ContractVersionId!.Value).Distinct().ToArray();
        if (await db.Persons.CountAsync(x => suppliers.Contains(x.Id), ct) != suppliers.Length ||
            await db.BusinessContractVersions.CountAsync(x => contracts.Contains(x.Id), ct) != contracts.Length) return BadRequest("فروشنده یا قرارداد معتبر نیست.");
        var type = Normalize(input.ContainerType);
        var volume = type switch { "TRUCK" => 80, "40HC" => 68, "40GP" => 60, "20GP" => 30, _ => 0 };
        var payload = type == "TRUCK" ? 22000 : 27000;
        if (volume == 0 || input.TransportMode is not ("SEA" or "ROAD" or "RAIL")) return BadRequest();
        foreach (var line in cargo.Where(x=>x.YarnItemId.HasValue || x.YarnColorId.HasValue || x.PackagingId.HasValue))
        {
            if (line.YarnItemId is not Guid yarn || line.PackagingId is not Guid packaging ||
                !await db.YarnItems.AnyAsync(x=>x.Id==yarn && x.IsActive,ct) ||
                await ReadInvoiceYarnColors([(yarn,line.YarnColorId)],ct)==null)
                return BadRequest(new {error="کالا، رنگ یا بسته‌بندی ردیف معتبر نیست."});
            var measured=await ReadAssignmentVolume(new PurchaseInvoiceItem {OriginalDescription=line.Description,
                YarnItemId=yarn, NetWeight=line.NetKg, GrossWeight=line.GrossKg},new(0,line.Packaging,packaging,line.Cbm),
                type=="40HC"?"40HQ":type,ct);
            if(measured==null || Math.Abs(measured.Value.Volume-line.Cbm)>0.000001m)
                return BadRequest(new {error="حجم کالا با مرجع بسته‌بندی آن مطابقت ندارد."});
        }
        return await InTransaction(async () =>
        {
            if (await ValidateLoadingOrders(cargo, ct) is { } invalidOrder) return invalidOrder;
            var billResult = await RegisterBill(new(Guid.NewGuid(), input.BillNumber), ct);
            if (billResult is not OkObjectResult { Value: Bill bill }) return billResult;
            var number = await EnsureLoadingNumber(bill.Id, ct);
            var equipment = await RegisterContainer(bill.Id, new(Guid.NewGuid(), input.ContainerNumber, type, payload, input.TransportMode), ct);
            if (equipment is not OkObjectResult { Value: Container container }) return equipment;
            var id = container.Id;
            if (await IsLoadingClosed(id, ct))
                return Conflict(new { code = "CONTAINER_LOADING_CLOSED", error = "بارگیری این کانتینر بسته شده است." });
            if (await FreightCosts().AnyAsync(cost => cost.BillId == bill.Id && cost.IsLocked &&
                (cost.ContainerId == null || cost.ContainerId == id), ct) ||
                await db.Database.SqlQuery<int>($"""
                    SELECT 1 AS Value FROM dbo.YarnPurchaseContainerFreight WHERE ContainerId={id} AND BookedUsd IS NOT NULL
                    """).AnyAsync(ct))
                return Conflict(new { code = "FINAL_FREIGHT_COST_CARGO_LOCKED", error = "تسهیم هزینهٔ حمل قبلاً قطعی شده است." });
            var current = await Journeys().SingleOrDefaultAsync(x => x.Id == id, ct);
            if (current != null && (current.Stage != "loaded" || current.LoadedOn != null && (current.LoadedOn != input.Date ||
                current.Origin != input.Origin.Trim() || current.Destination != input.Destination.Trim()))) return Conflict("مشخصات مسیر یا وضعیت کانتینر قابل تغییر نیست.");
            var gross = (current?.GrossKg ?? 0) + cargo.Sum(x => x.GrossKg);
            var cbm = (current?.Cbm ?? 0) + cargo.Sum(x => x.Cbm);
            if (gross > Math.Min(payload, container.VerifiedPayloadKg ?? payload) || cbm >= volume * 1.1m || !input.AllowOverage && cbm > volume)
                return Conflict("ظرفیت وزن یا حجم وسیله را بررسی کنید.");
            if (input.FreightRate is { } rate)
            {
                try { await EnsureWaybillRate(bill.Id,type == "40HC" ? "40HQ" : type,rate,bill.BillNumber,ct); }
                catch (ShipmentDraftFailure error) { return Conflict(new {error=error.Message}); }
            }
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                IF NOT EXISTS (SELECT 1 FROM dbo.YarnShipmentJourney WHERE ContainerId={id})
                    INSERT dbo.YarnShipmentJourney (ContainerId,LoadedOn,Origin,Destination)
                    VALUES ({id},{input.Date},{input.Origin.Trim()},{input.Destination.Trim()})
                """, ct);
            foreach (var line in cargo)
            {
                if (await db.Database.SqlQuery<Guid>($"SELECT Id AS Value FROM dbo.YarnLoadingContributions WHERE Id={line.Id}").AnyAsync(ct))
                    return Conflict("این ردیف بار قبلاً ثبت شده است.");
                await db.Database.ExecuteSqlInterpolatedAsync($"""
                    INSERT dbo.YarnLoadingContributions (Id,ContainerId,SupplierId,PurchaseKind,ContractVersionId,Description,Packaging,Packages,NetKg,GrossKg,Cbm,YarnItemId,YarnColorId,PackagingId,PurchaseOrderItemId)
                    VALUES ({line.Id},{id},{line.SupplierId},{line.PurchaseKind},{line.ContractVersionId},{line.Description},{line.Packaging},
                        {line.Packages},{Money("net",line.NetKg)},{Money("gross",line.GrossKg)},{Money("cbm",line.Cbm)},{line.YarnItemId},{line.YarnColorId},{line.PackagingId},{line.PurchaseOrderItemId})
                    """, ct);
            }
            if (input.LoadingDecision == "close" && ActorId is Guid actor)
                await db.Database.ExecuteSqlInterpolatedAsync($"""
                    INSERT dbo.YarnPurchaseContainerLoadingClosures(ContainerId,ClosedBy,ClosedUtc)
                    VALUES ({id},{actor},SYSUTCDATETIME())
                    """,ct);
            return Ok(new { container.Id, container.ContainerNumber, number = "L" + number });
        }, ct);
    }
}
