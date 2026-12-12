using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Controllers;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Services;
using static YarnTrade.Api.Controllers.YarnPurchasePhaseOneController;

namespace YarnTrade.Tests;

[Collection("Restored purchase database")]
public sealed class PurchaseEntryDraftTests
{
    [Theory]
    [InlineData("SEA", "ROAD", true)]
    [InlineData("SEA", "RAIL", true)]
    [InlineData("ROAD", "ROAD", false)]
    [InlineData("SEA", "SEA", false)]
    public async Task Reject_invoices_with_incompatible_transport_or_multiple_waybills(
        string firstMode, string secondMode, bool mixed)
    {
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>()
            .UseSqlServer("Server=.;Database=unused;Trusted_Connection=True").Options);
        var runtime = new YarnPurchaseRuntime(true, true);
        var controller = new YarnPurchasePhaseOneController(db, new PostingService(db, null!, null!, runtime), runtime);
        var yarn = Guid.NewGuid();
        var invoice = new PurchaseDraft("TEST", null, null, new DateOnly(2026, 12, 8),
            Guid.NewGuid(), null, Guid.NewGuid(), [new(yarn, 100, 110, 3), new(yarn, 100, 110, 3)], null, null);

        ShipmentDraftContainer Equipment(string mode, int index) => new(Guid.NewGuid(), $"BILL-{index}",
            mode == "ROAD" ? null : $"BOX-{index}", mode == "ROAD" ? "TRUCK" : "40HQ",
            20_000, null, [new(index, "SACK", Guid.NewGuid(), 1)], mode,
            mode == "ROAD" ? $"TRUCK-{index}" : null);

        var result = await controller.CreateShipmentDraft(new(invoice, [Equipment(firstMode, 0), Equipment(secondMode, 1)]), default);
        if (mixed)
        {
            var conflict = Assert.IsType<ConflictObjectResult>(result);
            Assert.Equal("PURCHASE_MIXED_TRANSPORT", JsonSerializer.SerializeToElement(conflict.Value).GetProperty("code").GetString());
        }
        else
        {
            var rejected = Assert.IsType<BadRequestObjectResult>(result);
            Assert.Contains(secondMode == "ROAD" ? "فاکتور جداگانه" : "فقط یک بارنامه",
                JsonSerializer.SerializeToElement(rejected.Value).GetProperty("error").GetString());
        }
    }

    private sealed class VerifiedDraftDatabaseFactAttribute : FactAttribute
    {
        public VerifiedDraftDatabaseFactAttribute()
        {
            if (!SecurityBaselineTests.IsolatedPurchaseTests && Environment.GetEnvironmentVariable("YARN_ENTRY_DRAFT_SQL_TEST") != "1")
                Skip = "Requires the verified local purchase restore and entry draft schema.";
        }
    }

    [VerifiedDraftDatabaseFact]
    public async Task Server_draft_survives_reload_and_protects_other_users_and_newer_revisions()
    {
        const string connection = "Server=.;Database=YarnTrade_LocalPurchaseRestore_ac221c709d;Trusted_Connection=True;TrustServerCertificate=True";
        await using var fixture = await SecurityBaselineTests.PurchaseFixtureAsync();
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseSqlServer(fixture?.Connection ?? connection).Options);
        Assert.Equal(fixture?.Id ?? Guid.Parse("477634b1-6254-44ce-9656-0a9ce6d36c86"), await db.Database.SqlQuery<Guid>(
            $"SELECT database_guid AS Value FROM sys.database_recovery_status WHERE database_id=DB_ID()").SingleAsync());
        await using var rollback = await db.Database.BeginTransactionAsync();
        var runtime = new YarnPurchaseRuntime(true, true);
        var actor = Guid.NewGuid();
        YarnPurchasePhaseOneController Session(Guid id) => new(db, new PostingService(db, null!, null!, runtime), runtime)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, id.ToString())]))
                }
            }
        };
        var first = Session(actor);
        var second = Session(actor);
        var other = Session(Guid.NewGuid());
        var draft = new EntryDraft("create", null, new() { ["internalNumber"] = "DRAFT-TEST", ["items"] = "incomplete row" });
        Assert.IsType<NoContentResult>(await first.ReadEntryDraft(default));
        var written = Assert.IsType<OkObjectResult>(await first.WriteEntryDraft(new(draft, null), default));
        var initial = JsonSerializer.SerializeToElement(written.Value).GetProperty("version").GetBytesFromBase64();
        Assert.Equal(initial, JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(
            await first.WriteEntryDraft(new(draft, null), default)).Value).GetProperty("Version").GetBytesFromBase64());
        Assert.IsType<NoContentResult>(await other.ReadEntryDraft(default));
        var read = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(
            await second.ReadEntryDraft(default)).Value).GetProperty("draft");
        Assert.Equal("incomplete row", read.GetProperty("Values").GetProperty("items").GetString());
        var revised = draft with { Values = new() { ["internalNumber"] = "DRAFT-TEST", ["items"] = "completed row" } };
        var updated = Assert.IsType<OkObjectResult>(await second.WriteEntryDraft(new(revised, initial), default));
        var current = JsonSerializer.SerializeToElement(updated.Value).GetProperty("version").GetBytesFromBase64();
        Assert.IsType<ConflictObjectResult>(await first.WriteEntryDraft(new(draft, initial), default));
        Assert.IsType<ConflictObjectResult>(await first.DeleteEntryDraft(Convert.ToBase64String(initial), default));
        Assert.IsType<NoContentResult>(await other.DeleteEntryDraft(Convert.ToBase64String(current), default));
        Assert.IsType<OkObjectResult>(await second.ReadEntryDraft(default));
        Assert.IsType<NoContentResult>(await second.DeleteEntryDraft(Convert.ToBase64String(current), default));
        Assert.IsType<NoContentResult>(await first.ReadEntryDraft(default));
    }

    [VerifiedDraftDatabaseFact]
    public async Task An_open_container_can_receive_another_invoice_until_explicitly_closed()
    {
        const string connection = "Server=.;Database=YarnTrade_LocalPurchaseRestore_ac221c709d;Trusted_Connection=True;TrustServerCertificate=True";
        await using var fixture = await SecurityBaselineTests.PurchaseFixtureAsync();
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseSqlServer(fixture?.Connection ?? connection).Options);
        Assert.Equal(fixture?.Id ?? Guid.Parse("477634b1-6254-44ce-9656-0a9ce6d36c86"), await db.Database.SqlQuery<Guid>(
            $"SELECT database_guid AS Value FROM sys.database_recovery_status WHERE database_id=DB_ID()").SingleAsync());
        await using var rollback = await db.Database.BeginTransactionAsync();
        var runtime = new YarnPurchaseRuntime(true, true);
        var actor = await db.Users.Select(user => user.Id).FirstAsync();
        var controller = new YarnPurchasePhaseOneController(db, new PostingService(db, null!, null!, runtime), runtime)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, actor.ToString())]))
                }
            }
        };
        var settings = Assert.IsType<PurchaseFormSettings>(Assert.IsType<OkObjectResult>(await controller.ReadFormSettings(default)).Value);
        Assert.IsType<OkObjectResult>(await controller.SaveFormSettings(settings with { RequireOrder = false }, default));
        var date = DateOnly.FromDateTime(DateTime.Today);
        var contract = await db.BusinessContractVersions.Where(x => x.PartnerPersonId != null && x.EffectiveFrom <= date)
            .OrderByDescending(x => x.EffectiveFrom).Select(x => x.Id).FirstAsync();
        var supplier = await db.Persons.Where(x => x.IsActive).Select(x => x.Id).FirstAsync();
        var package = await (from coefficient in db.Set<YarnPackagingCoefficient>()
            join yarn in db.YarnItems on coefficient.YarnId equals yarn.Id
            join reference in db.Set<YarnDefinitionReference>() on coefficient.PackagingId equals reference.Id
            where yarn.IsActive && reference.FieldId == "packaging" && reference.Name == "گونی" && coefficient.CbmPerTon > 0
            orderby coefficient.CbmPerTon
            select coefficient).FirstAsync();
        var fieldsJson = await db.Set<YarnDefinitionState>().Where(x => x.YarnId == package.YarnId)
            .Select(x => x.ValuesJson).SingleOrDefaultAsync();
        var fields = JsonSerializer.Deserialize<Dictionary<string, string>>(fieldsJson ?? "{}") ?? [];
        var usesGross = fields.TryGetValue("__packagingGrossLoadReferences", out var loads) &&
            (JsonSerializer.Deserialize<Dictionary<Guid, JsonElement>>(loads)?.ContainsKey(package.PackagingId) ?? false);
        var tag = "LOAD-" + Guid.NewGuid().ToString("N")[..12].ToUpperInvariant();
        var bill = tag + "-BILL";
        var number = tag + "-BOX";
        decimal Volume(decimal net, decimal gross) =>
            decimal.Round((usesGross ? gross : net) * package.CbmPerTon / 1000, 6, MidpointRounding.AwayFromZero);
        var volume = Volume(100, 110);
        ShipmentDraft Shipment(string suffix, decimal prior, string? decision, decimal net = 100, decimal gross = 110) =>
            new(new(tag + suffix, null, null, date, supplier, null, contract,
                [new(package.YarnId, net, gross, 1, 21m)], null, null),
                [new(Guid.NewGuid(), bill, number, "40HQ", 27_000m, null, [new(0, "SACK", package.PackagingId, Volume(net, gross))],
                    TransportMode: "SEA", TruckNumber: null, Rate: new(100, 0), PriorCbm: prior, LoadingDecision: decision)],
                [new(bill, [number])]);
        async Task ExpectConflict(ShipmentDraft shipment, string message)
        {
            await rollback.CreateSavepointAsync("before_rejection");
            var result = Assert.IsType<ConflictObjectResult>(await controller.CreateShipmentDraft(shipment, default));
            Assert.Contains(message, JsonSerializer.SerializeToElement(result.Value).GetProperty("error").GetString());
            await rollback.RollbackToSavepointAsync("before_rejection");
            db.ChangeTracker.Clear();
        }

        await ExpectConflict(Shipment("-NO-DECISION", 0m, null), "نیمه‌پر");
        var first = Shipment("-FIRST", 0m, "keepOpen");
        Assert.IsType<OkObjectResult>(await controller.CreateShipmentDraft(first, default));
        await ExpectConflict(first, "قبلاً ثبت شده");
        await ExpectConflict(Shipment("-STALE", 0m, "keepOpen"), "تغییر کرده");
        await ExpectConflict(Shipment("-OVER", volume, "close", 27_000m, 27_001m), "وزن ناخالص");
        Assert.IsType<OkObjectResult>(await controller.CreateShipmentDraft(Shipment("-SECOND", volume, "close"), default));
        var preview = Assert.IsType<OkObjectResult>(await controller.ShipmentFreightPreview(
            [new(Guid.NewGuid(), bill, number, "40HQ", supplier)], default));
        var saved = JsonSerializer.SerializeToElement(preview.Value)[0];
        Assert.True(saved.GetProperty("loadingClosed").GetBoolean());
        Assert.Equal(2, saved.GetProperty("cargo").GetArrayLength());
        await ExpectConflict(Shipment("-CLOSED", volume * 2, "keepOpen"), "بسته شده");

        var splitBill = tag + "-SPLIT";
        var splitNumbers = new[] { tag + "-CNY1", tag + "-CNY2" };
        var split = first with {
            Invoice = first.Invoice with { InternalNumber = tag + "-SPLIT", Items = [first.Invoice.Items[0], first.Invoice.Items[0]] },
            BillRosters = [new(splitBill, splitNumbers)],
            Containers = splitNumbers.Select((equipment,index) => first.Containers[0] with {
                Id = Guid.NewGuid(), BillNumber = splitBill, Number = equipment, Rate = null,
                Lines = [first.Containers[0].Lines[0] with { Index = index }],
                FreightAmount = index == 0 ? 140m : 160m, FreightCurrency = Currency.CNY, IndividualFreight = true, FreightGroupTotal = 300m
            }).ToArray()
        };
        await rollback.CreateSavepointAsync("before_bad_total");
        var invalidSplit = split with { Containers = split.Containers.Select(item => item with { FreightGroupTotal = 301m }).ToArray() };
        var rejectedTotal = Assert.IsType<BadRequestObjectResult>(await controller.CreateShipmentDraft(invalidSplit, default));
        Assert.Equal("FREIGHT_TOTAL_MISMATCH", JsonSerializer.SerializeToElement(rejectedTotal.Value).GetProperty("code").GetString());
        await rollback.RollbackToSavepointAsync("before_bad_total");
        db.ChangeTracker.Clear();
        Assert.IsType<OkObjectResult>(await controller.CreateShipmentDraft(split, default));
        var requested = splitNumbers.Select(equipment=>new FreightPreviewInput(Guid.NewGuid(),splitBill,equipment,"40HQ",supplier)).ToArray();
        var splitPreview = Assert.IsType<OkObjectResult>(await controller.ShipmentFreightPreview(requested,default));
        var byId = JsonSerializer.SerializeToElement(splitPreview.Value).EnumerateArray().ToDictionary(item=>item.GetProperty("id").GetGuid());
        Assert.Equal(new[]{140m,160m},requested.Select(item=>decimal.Parse(byId[item.Id].GetProperty("existingAmount").GetString()!,
            System.Globalization.CultureInfo.InvariantCulture)));
        Assert.All(byId.Values,item=>Assert.Equal((int)Currency.CNY,item.GetProperty("currency").GetInt32()));
    }
}
