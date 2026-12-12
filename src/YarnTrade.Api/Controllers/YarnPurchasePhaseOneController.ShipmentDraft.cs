using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

public sealed partial class YarnPurchasePhaseOneController
{
    [HttpGet("shipment-bill"), RequirePermission("commerce.view"), RequirePermission("purchases.view")]
    public async Task<IActionResult> FindShipmentBill(string number, CancellationToken ct)
    {
        if (!Enabled) return NotFound();
        number = Normalize(number);
        if (number.Length is 0 or > 120) return BadRequest();
        var bill = await db.Database.SqlQuery<Bill>($"""
            SELECT Id, BillNumber FROM dbo.YarnPurchaseBillsOfLading WHERE BillNumber = {number}
            """).SingleOrDefaultAsync(ct);
        return bill is null ? NotFound() : Ok(bill);
    }

    [HttpGet("shipment-equipment"), RequirePermission("commerce.view"), RequirePermission("purchases.view")]
    public async Task<IActionResult> FindShipmentEquipment(string number, CancellationToken ct)
    {
        if (!Enabled) return NotFound();
        number = Normalize(number);
        if (number.Length is 0 or > 40) return BadRequest();
        var matches = await db.Database.SqlQuery<EquipmentMatch>($"""
            SELECT b.BillNumber, b.EquipmentRosterJson, c.Id AS ContainerId, c.ContainerType, c.TransportMode, c.VerifiedPayloadKg
            FROM dbo.YarnPurchaseBillsOfLading b
            LEFT JOIN dbo.YarnPurchaseShipmentContainers c ON c.BillOfLadingId = b.Id AND c.ContainerNumber = {number}
            WHERE c.Id IS NOT NULL OR EXISTS (
                SELECT 1 FROM OPENJSON(b.EquipmentRosterJson) WHERE [value] = {number}
            )
            """).Take(2).ToListAsync(ct);
        if (matches.Count > 1)
            return Conflict(new { error = "این شماره در چند بارنامه ثبت شده است و اتصال خودکار ممکن نیست." });
        if (matches.Count == 0) return Ok(new { number });
        var match = matches[0];
        var containers = await db.Database.SqlQuery<string>($"""
            SELECT c.ContainerNumber AS Value FROM dbo.YarnPurchaseShipmentContainers c
            JOIN dbo.YarnPurchaseBillsOfLading b ON b.Id = c.BillOfLadingId
            WHERE b.BillNumber = {match.BillNumber}
            """).OrderBy(value => value).ToListAsync(ct);
        var roster = JsonSerializer.Deserialize<string[]>(match.EquipmentRosterJson ?? "[]") ?? [];
        var loadingClosed = runtime.Restored && match.ContainerId is Guid id && await IsLoadingClosed(id, ct);
        return Ok(new { number, match.ContainerType, match.TransportMode, match.VerifiedPayloadKg, loadingClosed,
            roster = new { number = match.BillNumber, containers = roster.Concat(containers.Where(value => !roster.Contains(value))).ToArray() } });
    }

    private sealed class EquipmentMatch
    {
        public string BillNumber { get; set; } = "";
        public string? EquipmentRosterJson { get; set; }
        public Guid? ContainerId { get; set; }
        public string? ContainerType { get; set; }
        public string? TransportMode { get; set; }
        public decimal? VerifiedPayloadKg { get; set; }
    }

    [HttpPost("shipment-roster/check"), RequirePermission("commerce.view"), RequirePermission("purchases.view")]
    public async Task<IActionResult> CheckShipmentRoster(ShipmentDraftBillRoster roster, CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        var bill = Normalize(roster.Number);
        if (bill.Length is 0 or > 120 || roster.Containers is not { Count: > 0 and <= 999 })
            return BadRequest(new { error = "شماره و فهرست بارنامه معتبر نیست." });
        var numbers = roster.Containers.Select(Normalize).ToArray();
        if (numbers.Any(number => number.Length is 0 or > 40) || numbers.Distinct().Count() != numbers.Length)
            return BadRequest(new { error = "شماره‌های وسیله باید کامل و یکتا باشند." });
        if (roster.Truck is bool truck)
        {
            if (truck && numbers.Length != 1)
                return BadRequest(new { error = "برای هر بارنامهٔ زمینی فقط یک شماره تراک مجاز است." });
            if (truck && SameTruckAndBillNumber(numbers[0], bill))
                return BadRequest(new { code = "BILL_NUMBER_CONFLICT", error = "شمارهٔ بارنامه باید با شمارهٔ تراک متفاوت باشد." });
            var incompatibleType = await db.Database.SqlQuery<string>($"""
                SELECT c.ContainerType AS Value FROM dbo.YarnPurchaseShipmentContainers c
                JOIN dbo.YarnPurchaseBillsOfLading b ON b.Id = c.BillOfLadingId
                WHERE b.BillNumber = {bill} AND (
                    ({truck} = 1 AND (c.ContainerType <> N'TRUCK' OR c.ContainerNumber <> {numbers[0]}))
                    OR ({truck} = 0 AND c.ContainerType = N'TRUCK'))
                """).FirstOrDefaultAsync(ct);
            if (incompatibleType is not null)
                return Conflict(new { code = "BILL_NUMBER_CONFLICT", error = !truck
                    ? "شمارهٔ بارنامه تکراری است و قبلاً برای حمل زمینی استفاده شده است."
                    : incompatibleType == "TRUCK"
                        ? "شمارهٔ بارنامه تکراری است و قبلاً برای تراک دیگری استفاده شده است."
                        : "شمارهٔ بارنامه تکراری است و قبلاً برای حمل دریایی یا ریلی استفاده شده است." });
        }
        var conflict = await EquipmentOnOtherBill(bill, JsonSerializer.Serialize(numbers), ct);
        return conflict is null ? NoContent() :
            Conflict(new { error = $"شمارهٔ {conflict} قبلاً در بارنامهٔ دیگری ثبت شده است." });
    }

    [HttpPost("shipment-drafts"), RequirePermission("commerce.edit"), RequirePermission("purchases.create"), RequirePermission("purchases.edit")]
    public async Task<IActionResult> CreateShipmentDraft(ShipmentDraft request, CancellationToken ct)
    {
        if (!Enabled) return NotFound();
        if (request.Invoice?.Items is not { Count: > 0 and <= 200 } || request.Containers is not { Count: > 0 and <= 200 }
            || request.Containers.Any(x => x is null || x.Id == Guid.Empty || x.Lines is not { Count: > 0 }
                || !ValidEquipment(x) || Normalize(x.BillNumber).Length == 0
                || x.FreightCurrency is not (null or Currency.USD or Currency.CNY)
                || x.IndividualFreight && (x.FreightAmount is not > 0 || x.Rate is not null || !FitsPrecision(x.FreightAmount.Value))
                || !x.IndividualFreight && (x.FreightCurrency is Currency.CNY || x.FreightAmount is not null)
                || x.FreightGroupTotal.HasValue && !x.IndividualFreight
                || x.LoadingDecision is not (null or "keepOpen" or "close")
                || x.LoadingDecision is not null && (!runtime.Restored || Normalize(x.Type) == "TRUCK"))
            || request.Containers.Select(x => x.Id).Distinct().Count() != request.Containers.Count
            || request.Containers.Select(x => (Normalize(x.BillNumber), EquipmentNumber(x))).Distinct().Count() != request.Containers.Count)
            return BadRequest(new { error = "روش حمل، شمارهٔ کانتینر یا تراک، بارنامه و ردیف‌های هر وسیله را بررسی کنید." });
        if (request.Containers.Select(x => Normalize(x.TransportMode)).Distinct().Skip(1).Any())
            return InvoiceTransportConflict();
        var freightGroups = request.Containers.GroupBy(item => (Normalize(item.BillNumber), Normalize(item.Type) == "40HC" ? "40HQ" : Normalize(item.Type)));
        if (freightGroups.Any(group => group.Any(item => item.FreightGroupTotal.HasValue) && !ValidFreightGroupTotal(
            group.Select(item => (item.IndividualFreight, item.FreightGroupTotal, item.FreightAmount, item.FreightCurrency ?? Currency.USD)))))
            return InvalidFreightTotal();
        var assignments = request.Containers.SelectMany(x => x.Lines).ToArray();
        if (assignments.Length > request.Invoice.Items.Count
            || assignments.Any(x => x is null || x.Index < 0 || x.Index >= request.Invoice.Items.Count)
            || assignments.Select(x => x.Index).Distinct().Count() != assignments.Length)
            return BadRequest(new { error = "برای هر ردیف فاکتور حداکثر یک وسیله انتخاب کنید." });
        var rosters = request.BillRosters ?? [];
        var bills = request.Containers.GroupBy(x => Normalize(x.BillNumber)).ToDictionary(group => group.Key, group => group.ToArray());
        var roadBills = bills.Where(bill => bill.Value.Any(x => Normalize(x.TransportMode) == "ROAD")).ToArray();
        if (roadBills.Length > 1)
            return BadRequest(new { error = "برای هر تراک فاکتور جداگانه ثبت کنید." });
        if (roadBills.Any(bill => bill.Value.Any(item => SameTruckAndBillNumber(EquipmentNumber(item), bill.Key))))
            return BadRequest(new { code = "BILL_NUMBER_CONFLICT", error = "شمارهٔ بارنامه باید با شمارهٔ تراک متفاوت باشد." });
        if (roadBills.Any(bill => bill.Value.Length != 1 ||
            rosters.FirstOrDefault(roster => roster is not null && Normalize(roster.Number) == bill.Key)?.Containers?.Count != 1))
            return BadRequest(new { error = "برای هر بارنامهٔ زمینی فقط یک شماره تراک مجاز است." });
        if (bills.Count - roadBills.Length > 1)
            return BadRequest(new { error = "برای حمل دریایی و ریلی فاکتور فقط یک بارنامه مجاز است." });
        if (rosters.Count != bills.Count || rosters.Any(x => x is null || !bills.TryGetValue(Normalize(x.Number), out var equipment)
            || x.Containers is not { Count: > 0 and <= 999 } || x.Containers.Any(number => Normalize(number).Length is 0 or > 40)
            || equipment.Any(item => !x.Containers.Select(Normalize).Contains(EquipmentNumber(item)))
            || x.Containers.Select(Normalize).Where(number => number.Length > 0).GroupBy(number => number).Any(group => group.Count() > 1))
            || rosters.Select(x => Normalize(x.Number)).Distinct().Count() != rosters.Count)
            return BadRequest(new { error = "فهرست وسیله‌های بارنامه معتبر نیست." });

        try
        {
            return await InTransaction(async () =>
            {
                var created = Require<CreatedDraft>(await CreateDraft(request.Invoice, ct), "فاکتور");
                var lines = await db.PurchaseInvoiceItems.AsNoTracking().Where(x => x.PurchaseInvoiceId == created.Id)
                    .OrderBy(x => x.LineNumber).ToListAsync(ct);
                var freight = new List<FreightSharesInput>();
                foreach (var equipment in request.Containers.OrderBy(x => Normalize(x.BillNumber)).ThenBy(EquipmentNumber))
                {
                    var number = EquipmentNumber(equipment);
                    var caption = Normalize(equipment.BillNumber) + " / " + number;
                    var bill = Require<Bill>(await RegisterBill(new(Guid.NewGuid(), equipment.BillNumber), ct), caption);
                    var maximumGross = Normalize(equipment.Type) == "TRUCK" ? 22_000m : 27_000m;
                    var payload = equipment.VerifiedPayloadKg;
                    if (runtime.Restored)
                    {
                        payload = await db.Database.SqlQuery<decimal?>($"""
                            SELECT VerifiedPayloadKg AS Value FROM dbo.YarnPurchaseShipmentContainers WITH (UPDLOCK, HOLDLOCK)
                            WHERE BillOfLadingId = {bill.Id} AND ContainerNumber = {number}
                            """).SingleOrDefaultAsync(ct) ?? maximumGross;
                    }
                    var container = Require<Container>(await RegisterContainer(bill.Id,
                        new(equipment.Id, number, equipment.Type, payload, equipment.TransportMode), ct), caption);
                    var planningCbm = container.ContainerType switch { "20GP" => 30m, "40GP" => 60m, "TRUCK" => 80m, _ => 68m };
                    var initialUsage = await db.Database.SqlQuery<ShipmentPlanningUsage>($"""
                        SELECT COALESCE(SUM(CommercialCbm), 0) AS Volume, COALESCE(SUM(GrossWeightKg), 0) AS Gross,
                            COALESCE(SUM(NetWeightKg), 0) AS Net
                        FROM dbo.YarnPurchaseCargoAllocations WITH (UPDLOCK, HOLDLOCK)
                        WHERE ShipmentContainerId = {container.Id} AND Status = 'Allocated'
                        """).SingleAsync(ct);
                    var used = initialUsage.Volume;
                    var grossUsed = initialUsage.Gross;
                    var referenceUsed = used / planningCbm;
                    var physicalLimit = Math.Min(maximumGross, payload);
                    var referenceNetUsed = initialUsage.Net / physicalLimit;
                    var vehicle = container.ContainerType == "40HC" ? "40HQ" : container.ContainerType;
                    if (equipment.PriorCbm.HasValue && equipment.PriorCbm != initialUsage.Volume)
                        throw new ShipmentDraftFailure(caption, "بار این کانتینر تغییر کرده است. سهم کرایه و ظرفیت را دوباره بررسی کنید.");
                    foreach (var assignment in equipment.Lines)
                    {
                        var line = lines[assignment.Index];
                        var rowLabel = caption + "، ردیف " + (assignment.Index + 1);
                        var measurement = await ReadAssignmentVolume(line, assignment, vehicle, ct);
                        if (measurement is null || measurement.Value.Volume <= 0 || Math.Abs(measurement.Value.Volume - assignment.Cbm) > 0.000001m)
                            throw new ShipmentDraftFailure(rowLabel, "ضریب یا حجم ردیف تغییر کرده است؛ پیش‌نمایش کرایه را دوباره باز کنید.");
                        var (volume, coefficient, referenceGross) = measurement.Value;
                        used += volume;
                        grossUsed += line.GrossWeight;
                        referenceUsed += referenceGross is > 0 ? line.GrossWeight / referenceGross.Value : volume / planningCbm;
                        referenceNetUsed += line.NetWeight / (referenceGross is > 0 ? referenceGross.Value : physicalLimit);
                        if (runtime.Restored)
                        {
                            if (grossUsed > physicalLimit)
                                throw new ShipmentDraftFailure(rowLabel, "وزن ناخالص از سقف مجاز وسیله بیشتر است.");
                            if (referenceNetUsed > 1.00000001m)
                                throw new ShipmentDraftFailure(rowLabel, "وزن خالص از ظرفیت مرجع وسیله بیشتر است.");
                            var load = Math.Max(used / planningCbm, referenceUsed);
                            if (load >= 1.10m)
                                throw new ShipmentDraftFailure(rowLabel, "اضافه‌بار به ۱۰ درصد ظرفیت مرجع رسیده یا از آن بیشتر است.");
                            if (load > 1.00000001m && !equipment.ConfirmOverage)
                                throw new ShipmentDraftFailure(rowLabel, "اضافه‌بار کمتر از ۱۰ درصد را در فرم تأیید کنید.");
                        }
                        else if (used > planningCbm)
                            throw new ShipmentDraftFailure(rowLabel, "حجم برنامه‌ریزی از ظرفیت وسیله بیشتر است.");
                        var id = Guid.NewGuid();
                        var version = await db.PurchaseInvoices.AsNoTracking().Where(x => x.Id == created.Id).Select(x => x.RowVersion).SingleAsync(ct);
                        var result = await Allocate(container.Id, new(id, line.Id, version, container.RowVersion, line.NetWeight,
                            line.PackageCount, line.NetWeight, line.GrossWeight, volume, null, null, null, assignment.Packaging), ct);
                        Require<object>(result, rowLabel);
                        await db.Database.ExecuteSqlInterpolatedAsync($"""
                            UPDATE dbo.YarnPurchaseCargoAllocations SET CbmPerTonSnapshot = {Money("cbmPerTon", coefficient)} WHERE Id = {id}
                            """, ct);
                        container = (await LockContainer(container.Id, ct))!;
                    }
                    if (equipment.PriorCbm.HasValue && vehicle != "TRUCK" && used < planningCbm &&
                        grossUsed < physicalLimit && !equipment.ConfirmPartial && equipment.LoadingDecision is null)
                        throw new ShipmentDraftFailure(caption, "ثبت فاکتور با کانتینر نیمه‌پر نیاز به تأیید دارد.");
                    if (equipment.LoadingDecision == "close")
                    {
                        if (ActorId is not Guid actor)
                            throw new ShipmentDraftFailure(caption, "بستن بارگیری نیاز به حساب معتبر دارد.");
                        await db.Database.ExecuteSqlInterpolatedAsync($"""
                            INSERT dbo.YarnPurchaseContainerLoadingClosures (ContainerId, ClosedBy, ClosedUtc)
                            VALUES ({container.Id}, {actor}, SYSUTCDATETIME())
                            """, ct);
                    }
                    var quote = await FreightRows(created.Id).SingleAsync(x => x.ContainerId == container.Id, ct);
                    if (runtime.Restored && quote.Currency is not (null or Currency.USD or Currency.CNY))
                        throw new ShipmentDraftFailure(caption, "کرایهٔ تاریخی این وسیله با ارز دیگری ثبت شده و تخصیص تازه به آن ممکن نیست.");
                    WaybillRate? storedRate = null;
                    if (runtime.Restored && !equipment.IndividualFreight && quote.Currency is not Currency.CNY)
                    {
                        storedRate = await ReadWaybillRate(bill.Id, vehicle, ct);
                        var rate = equipment.Rate ?? storedRate;
                        if (rate is null && (equipment.FreightUsd ?? quote.Amount) is decimal previous)
                            rate = new(previous, 0m);
                        if (rate is null || rate.BaseUsd <= 0m)
                            throw new ShipmentDraftFailure(caption, "کرایهٔ قطعی این نوع وسیله در بارنامه الزامی است.");
                        if (equipment.FreightUsd.HasValue && equipment.FreightUsd != rate.BaseUsd + rate.ExtraUsd)
                            throw new ShipmentDraftFailure(caption, "مبلغ با کرایهٔ قطعی بارنامه و هزینهٔ اضافی مطابقت ندارد.");
                        if (storedRate != rate)
                            await EnsureWaybillRate(bill.Id, vehicle, rate, caption, ct);
                        storedRate = rate;
                    }
                    var amount = equipment.IndividualFreight ? equipment.FreightAmount
                        : storedRate is null ? equipment.FreightUsd ?? quote.Amount : storedRate.BaseUsd + storedRate.ExtraUsd;
                    var currency = equipment.FreightCurrency ?? quote.Currency ?? Currency.USD;
                    if (runtime.Restored && (!amount.HasValue || quote.Currency == Currency.CNY && !equipment.IndividualFreight))
                        throw new ShipmentDraftFailure(caption, "مبلغ و ارز کرایهٔ این وسیله را مشخص کنید.");
                    if (amount.HasValue)
                    {
                        var cargo = await FreightCargoRows(created.Id).Where(x => x.ContainerId == container.Id).ToListAsync(ct);
                        if (!equipment.PriorCbm.HasValue && cargo.Any(row => row.InvoiceId != created.Id))
                            throw new ShipmentDraftFailure(caption, "این وسیله بار فاکتور دیگری هم دارد. کرایهٔ مشترک را پس از بازخوانی هر دو فاکتور تأیید کنید.");
                        freight.Add(new(container.Id, amount, currency, quote.RowVersion,
                            cargo.Select(x => new FreightCargoShareInput(x.Id, x.RowVersion, null)).ToArray(),
                            Individual: equipment.IndividualFreight, GroupTotal: equipment.FreightGroupTotal));
                    }
                    await WriteFreightCosts(bill.Id, container.Id, request.Invoice.SupplierId, request.Invoice.InvoiceDate,
                        request.Invoice.Kind is "partner" or "free" ? BuyerFreightPayer : request.Invoice.Payer, equipment.Costs, ct);
                }
                foreach (var roster in rosters.OrderBy(x => Normalize(x.Number)))
                    await SaveEquipmentRoster(roster, ct);
                var freightFailure = await WriteFreightShares(created.Id, freight, ct);
                if (freightFailure is not null) throw new ShipmentDraftFailure("کرایه", FailureMessage(freightFailure));
                return Ok(created);
            }, ct);
        }
        catch (ShipmentDraftFailure error)
        {
            db.ChangeTracker.Clear();
            return Conflict(new { error = error.Message });
        }
    }

    private async Task SaveEquipmentRoster(ShipmentDraftBillRoster roster, CancellationToken ct)
    {
        var number = Normalize(roster.Number);
        var incoming = roster.Containers.Select(Normalize).ToArray();
        var incomingJson = JsonSerializer.Serialize(incoming);
        var json = await db.Database.SqlQuery<string?>($"""
            SELECT EquipmentRosterJson AS Value
            FROM dbo.YarnPurchaseBillsOfLading WITH (UPDLOCK, HOLDLOCK) WHERE BillNumber = {number}
            """).SingleAsync(ct);
        var existing = json is null ? [] : JsonSerializer.Deserialize<string[]>(json) ?? [];
        if (incoming.Length < existing.Length || existing.Where((item, index) => item.Length > 0 && item != incoming[index]).Any())
            throw new ShipmentDraftFailure(number, "فهرست بارنامه تغییر کرده است. آن را بازخوانی کنید.");
        var conflict = await EquipmentOnOtherBill(number, incomingJson, ct);
        if (conflict is not null)
            throw new ShipmentDraftFailure(number, $"شمارهٔ {conflict} قبلاً در بارنامهٔ دیگری ثبت شده است.");
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            UPDATE dbo.YarnPurchaseBillsOfLading SET EquipmentRosterJson = {incomingJson} WHERE BillNumber = {number}
            """, ct);
    }

    private Task<string?> EquipmentOnOtherBill(string bill, string numbersJson, CancellationToken ct) =>
        db.Database.SqlQuery<string>($"""
            SELECT supplied.[value] AS Value FROM OPENJSON({numbersJson}) supplied
            WHERE EXISTS (
                SELECT 1 FROM dbo.YarnPurchaseBillsOfLading b WITH (HOLDLOCK)
                WHERE b.BillNumber <> {bill} AND (
                    EXISTS (SELECT 1 FROM OPENJSON(b.EquipmentRosterJson) old WHERE old.[value] = supplied.[value])
                    OR EXISTS (SELECT 1 FROM dbo.YarnPurchaseShipmentContainers c WITH (HOLDLOCK)
                        WHERE c.BillOfLadingId = b.Id AND c.ContainerNumber = supplied.[value])
                )
            )
            """).FirstOrDefaultAsync(ct);

    private static string EquipmentNumber(ShipmentDraftContainer equipment) =>
        Normalize(equipment.TruckNumber ?? equipment.Number);

    private static bool SameTruckAndBillNumber(string truck, string bill)
    {
        static string NumberKey(string value) => string.Concat(Normalize(value)
            .Where(c => !char.IsWhiteSpace(c)).Select(c => c switch
            {
                >= '۰' and <= '۹' => (char)('0' + c - '۰'),
                >= '٠' and <= '٩' => (char)('0' + c - '٠'),
                _ => c
            }));
        return NumberKey(truck) == NumberKey(bill);
    }

    private ConflictObjectResult InvoiceTransportConflict() => Conflict(new {
        code = "PURCHASE_MIXED_TRANSPORT", error = "هر فاکتور فقط یک روش حمل دارد."
    });

    private static bool ValidEquipment(ShipmentDraftContainer equipment)
    {
        var mode = Normalize(equipment.TransportMode);
        var type = Normalize(equipment.Type);
        var hasContainer = !string.IsNullOrWhiteSpace(equipment.Number);
        var hasTruck = !string.IsNullOrWhiteSpace(equipment.TruckNumber);
        return mode switch
        {
            "ROAD" => type == "TRUCK" && hasTruck && !hasContainer,
            "SEA" => (type is "40HQ" or "40HC" or "40GP" or "20GP") && hasContainer && !hasTruck,
            "RAIL" => (type is "40HQ" or "40HC" or "40GP") && hasContainer && !hasTruck,
            _ => false
        };
    }

    private async Task<(decimal Volume, decimal Coefficient, decimal? ReferenceGross)?> ReadAssignmentVolume(
        PurchaseInvoiceItem line, ShipmentDraftLine assignment, string vehicle, CancellationToken ct)
    {
        var coefficient = await (from value in db.Set<YarnPackagingCoefficient>().AsNoTracking()
            join kind in db.Set<YarnDefinitionReference>().AsNoTracking() on value.PackagingId equals kind.Id
            where value.YarnId == line.YarnItemId && kind.Id == assignment.PackagingId && kind.FieldId == "packaging"
            select new { value.CbmPerTon, kind.Name }).SingleOrDefaultAsync(ct);
        if (coefficient is null) return null;
        var code = coefficient.Name.Trim() switch
        {
            "گونی" => "SACK", "کارتن" => "CARTON", "پالت" => "PALLET", "عدل" => "BALE", _ => "OTHER"
        };
        if (code != assignment.Packaging) return null;
        var json = await db.Set<YarnDefinitionState>().AsNoTracking().Where(x => x.YarnId == line.YarnItemId)
            .Select(x => x.ValuesJson).SingleOrDefaultAsync(ct);
        var fields = JsonSerializer.Deserialize<Dictionary<string, string>>(json ?? "{}") ?? [];
        var reference = YarnsController.ReadGrossLoads(fields).GetValueOrDefault(assignment.PackagingId);
        var referenceGross = reference is null ? null : YarnsController.CalculateGrossLoads(reference).FirstOrDefault(load => load.Vehicle == vehicle)?.GrossKg;
        var weight = reference is null ? line.NetWeight : line.GrossWeight;
        return (decimal.Round(weight * coefficient.CbmPerTon / 1000, 6, MidpointRounding.AwayFromZero), coefficient.CbmPerTon, referenceGross);
    }

    private static T Require<T>(IActionResult result, string stage) =>
        result is OkObjectResult { Value: T value } ? value : throw new ShipmentDraftFailure(stage, FailureMessage(result));

    private static string FailureMessage(IActionResult result)
    {
        var value = (result as ObjectResult)?.Value;
        var message = value?.GetType().GetProperty("error")?.GetValue(value) ?? value?.GetType().GetProperty("code")?.GetValue(value);
        return message?.ToString() ?? "اطلاعات ثبت نشد.";
    }

    private sealed class ShipmentDraftFailure(string stage, string message) : Exception(stage + " — " + message);
    private sealed record ShipmentPlanningUsage(decimal Volume, decimal Gross, decimal Net);

    public sealed record ShipmentDraft(PurchaseDraft Invoice, IReadOnlyList<ShipmentDraftContainer> Containers, IReadOnlyList<ShipmentDraftBillRoster>? BillRosters = null);
    public sealed record ShipmentDraftBillRoster(string Number, IReadOnlyList<string> Containers, bool? Truck = null);
    public sealed record ShipmentDraftContainer(Guid Id, string BillNumber, string? Number, string Type, decimal VerifiedPayloadKg,
        decimal? FreightUsd, IReadOnlyList<ShipmentDraftLine> Lines, string TransportMode, string? TruckNumber, bool ConfirmOverage = false,
        WaybillRate? Rate = null, decimal? PriorCbm = null, bool ConfirmPartial = false, IReadOnlyList<FreightCostEdit>? Costs = null,
        string? LoadingDecision = null, decimal? FreightAmount = null, Currency? FreightCurrency = null, bool IndividualFreight = false,
        decimal? FreightGroupTotal = null);
    public sealed record ShipmentDraftLine(int Index, string Packaging, Guid PackagingId, decimal Cbm);
}
