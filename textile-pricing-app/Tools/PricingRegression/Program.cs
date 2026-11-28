using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.RazorPages;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Caching.Memory;
using TextilePricingApp.Models;
using TextilePricingApp.Pages;
using TextilePricingApp.Services;

Run("raw cost, waste and the existing list/print rounding difference", db =>
{
    db.Settings.Update(new() { GlobalProfitPercent = 20 });
    db.WasteTiers.Add(new() { CategoryName = "Phase-zero waste", Percent = 5 });
    db.SetMaterial("yarn", 1050);
    db.AddRecipe("P0-ROUND", "yarn", wasteCategory: "Phase-zero waste");

    var calculation = db.Pricing.Calculate("P0-ROUND");
    Equal(1050m, calculation.Summary.CashTotal);
    Equal(52.5m, calculation.Summary.CashWaste);
    Equal(1102.5m, calculation.Summary.CashCost);
    Equal(1323m, calculation.Summary.CashFinal);
    Equal(1323m, calculation.Summary.CreditFinal);

    Equal(1300m, db.Report("P0-ROUND").CustomerCashPrice);
    var print = db.CustomerPrint("P0-ROUND");
    IsResult<PageResult>(print.OnGet());
    Equal(1200m, print.CashCost);
    Equal(1400m, print.CashPrice);

    var temporary = db.TemporaryPrice("P0-ROUND");
    IsResult<PageResult>(temporary.OnGet());
    Equal(print.CreditMultiplier, temporary.CreditMultiplier);
});

Run("stored factory price, customer discounts, VAT and assigned report", db =>
{
    db.Settings.Update(new() { VatPercent = 10, CashPaymentDiscountPercent = 10 });
    db.SetMaterial("yarn", 5000);
    db.AddRecipe("P0-CUSTOMER", "yarn");
    db.FactoryPrices.UpsertMany([new("P0-CUSTOMER", 10000, 100)]);

    var taxable = db.Customers.Save(new() { Name = "Synthetic taxable customer" });
    var exempt = db.Customers.Save(new() { Name = "Synthetic exempt customer", IsVatExempt = true });
    db.CustomerPrices.UpsertMany([new(taxable, "P0-CUSTOMER", 7, 5), new(exempt, "P0-CUSTOMER", 7, 5)]);

    var row = db.Report("P0-CUSTOMER", taxable);
    Equal(10000m, row.FactoryPrice);
    Equal(10200m, row.CustomerPrice);
    Equal(9500m, row.CustomerCashPrice);
    var exemptRow = db.Report("P0-CUSTOMER", exempt);
    Equal(9300m, exemptRow.CustomerPrice);
    Equal(8600m, exemptRow.CustomerCashPrice);

    var print = db.CustomerPrint("P0-CUSTOMER", taxable);
    IsResult<PageResult>(print.OnGet());
    // The print multiplier searches totals on a 100-rial grid.
    Equal(10100m, print.CreditPrice);
    Equal(9500m, print.CashPrice);
    var assigned = db.Reports.BuildAssigned(db.Customers.GetById(taxable)!, ["P0-CUSTOMER"]).Single();
    Equal(row.CustomerCashPrice, assigned.CustomerCashPrice);
    Equal(row.CustomerPrice, assigned.CustomerPrice);
});

Run("commercial import uses the effective exchange rate and container costs", db =>
{
    db.Settings.Update(new()
    {
        DollarRate = 1000,
        DollarIncreasePercent = 10,
        ForeignTransportPerContainerUsd = 20,
        DomesticTransportPerContainerRial = 3000,
        VatPercent = 10
    });
    db.Analysis.Save(new()
    {
        Code = "P0-IMPORT",
        Name = "P0-IMPORT",
        ProductType = ProductType.Commercial,
        LaminationOrigin = LaminationOriginCatalog.Foreign,
        ProductPurchasePrice = 10,
        ContainerMeters = 100
    });

    var calculation = db.Pricing.Calculate("P0-IMPORT");
    Equal(3, calculation.Lines.Count);
    Equal(11250m, calculation.Summary.CashCost);
    Equal(12375m, calculation.Summary.CashFinal);
});

Run("missing material is listed and the currently calculated partial price is preserved", db =>
{
    db.SetMaterial("available yarn", 700);
    var id = db.AddRecipe("P0-MISSING", "available yarn");
    db.AddComponent(id, "unlisted yarn");

    var calculation = db.Pricing.Calculate("P0-MISSING");
    Equal("unlisted yarn", calculation.MissingMaterials.Single());
    Equal(700m, calculation.Summary.CashCost);
    Equal(700m, db.Report("P0-MISSING").CustomerCashPrice);
});

Run("unknown code is rejected by each public price page handler", db =>
{
    db.SetMaterial("yarn", 100);
    db.AddRecipe("P0-VALID", "yarn");

    Equal("P0-VALID", db.Pricing.Calculate(null).Recipe.Code);
    Equal("P0-VALID", db.Pricing.Calculate(" p0-valid ").Recipe.Code);
    Equal("", db.Pricing.Calculate("P0-UNKNOWN").Recipe.Code);
    IsResult<NotFoundResult>(new IndexModel(db.Pricing) { ProductCode = "P0-UNKNOWN" }.OnGet());
    IsResult<NotFoundResult>(new PrintModel(db.Pricing) { ProductCode = "P0-UNKNOWN" }.OnGet());
    IsResult<NotFoundResult>(db.CustomerPrint("P0-UNKNOWN").OnGet());
    IsResult<NotFoundResult>(db.TemporaryPrice("P0-UNKNOWN").OnGet());
    var factory = new FactoryPricesModel(db.Pricing, db.FactoryPrices, db.SemiFinished)
    {
        SingleInput = new() { ProductCode = "P0-UNKNOWN", Price = 500, ConfirmWarnings = true }
    };
    IsResult<NotFoundResult>(factory.OnPostSaveOne());
    Equal(0, db.FactoryPrices.GetAll().Count);
});

Run("semi-finished material passes cash factory price to its consumer", db =>
{
    db.Settings.Update(new() { GlobalProfitPercent = 20, CashPaymentDiscountPercent = 10, VatPercent = 10 });
    db.SetMaterial("yarn", 1000);
    var semi = db.AddRecipe("P0-SEMI", "yarn", ProductStatus.SemiFinished);
    db.SemiFinished.Synchronize(semi);
    Equal(1100m, db.Materials.GetAll().Single(item => item.Name == "P0-SEMI").RialPrice);

    db.AddRecipe("P0-OUTER", "P0-SEMI", quantity: 2);
    Equal(2200m, db.Pricing.Calculate("P0-OUTER").Summary.CashCost);

    db.FactoryPrices.UpsertMany([new("P0-SEMI", 1500, 50)]);
    db.SemiFinished.Synchronize(semi);
    Equal(1400m, db.Materials.GetAll().Single(item => item.Name == "P0-SEMI").RialPrice);
    Equal(2800m, db.Pricing.Calculate("P0-OUTER").Summary.CashCost);
});

Run("two-pass synchronization takes an additional run for a reverse-ordered chain", db =>
{
    db.Settings.Update(new());
    db.SetMaterial("base yarn", 1000);
    var c = db.AddRecipe("C-SEMI", "base yarn", ProductStatus.SemiFinished);
    db.SemiFinished.Synchronize(c);
    var b = db.AddRecipe("B-SEMI", "C-SEMI", ProductStatus.SemiFinished);
    db.SemiFinished.Synchronize(b);
    var a = db.AddRecipe("A-SEMI", "B-SEMI", ProductStatus.SemiFinished);
    db.SemiFinished.Synchronize(a);
    db.AddRecipe("Z-OUTER", "A-SEMI");
    Equal(1000m, db.Pricing.Calculate("Z-OUTER").Summary.CashCost);

    db.SetMaterial("base yarn", 2000);
    db.SemiFinished.SynchronizeAll();
    Equal(2000m, db.Materials.GetAll().Single(item => item.Name == "B-SEMI").RialPrice);
    Equal(1000m, db.Pricing.Calculate("Z-OUTER").Summary.CashCost);

    db.SemiFinished.SynchronizeAll();
    Equal(2000m, db.Pricing.Calculate("Z-OUTER").Summary.CashCost);
});

Run("fresh production schema, yarn units, plies, two beams, ordered weft and estimated mass", db =>
{
    Equal(0, db.Production.Drafts().Count);
    Equal(0, db.Production.Drafts().Count);
    Equal(100m / 3, ProductionEstimator.Tex(YarnCountSystem.Denier, 300, 1, false));
    Equal(20m, ProductionEstimator.Tex(YarnCountSystem.Dtex, 100, 2, true));
    Equal(10m, ProductionEstimator.Tex(YarnCountSystem.Tex, 10, 3, false));
    Equal(20m, ProductionEstimator.Tex(YarnCountSystem.Nm, 50, 1, false));
    Equal(10m, ProductionEstimator.Tex(YarnCountSystem.Ne, 59.0541247m, 1, false));
    var yarns = new Dictionary<int, ProductionYarn>
    {
        [1] = new(1, 1, "Yarn A", "filament", YarnCountSystem.Tex, 10, 1, false),
        [2] = new(2, 2, "Yarn B", "filament", YarnCountSystem.Tex, 20, 1, false)
    };
    var draft = SampleProduction(1, 2);
    var estimate = ProductionEstimator.Calculate(draft, yarns).Estimate!;
    Equal(3350m / 145m, estimate.WarpDensity);
    Equal(23m, decimal.Truncate(estimate.WarpDensity));
    Equal(170m, estimate.PickLengthCm);
    Equal(1334, estimate.Lines[0].Count);
    Equal(666, estimate.Lines[1].Count);
    Equal("Lower", estimate.Lines[2].Field);
    Equal("2,1,2", string.Join(",", estimate.Lines.Skip(3).Select(line => line.Count)));
    Equal(53.762m, estimate.GramsPerMeter);
    Equal(53.762m / 1.45m, estimate.Gsm);
    Equal(5.3864m, estimate.PlannedWasteGrams);
    draft.ReedCm = 165;
    draft.RawWidthCm = 150;
    draft.PickExtraCm = 15;
    draft.UseSuggestedWeftWaste = true;
    var suggested = ProductionEstimator.Calculate(draft, yarns).Estimate!;
    Equal(180m, suggested.PickLengthCm);
    Equal(8.333m, ProductionEstimator.EffectiveWeftWastePercent(draft));
    var weft = suggested.Lines.First(line => line.Field == "Weft");
    Equal(weft.Grams * 0.08333m, weft.PlannedWasteGrams);
    draft.UseSuggestedWeftWaste = false;
    draft.WeftWastePercent = 7;
    var manual = ProductionEstimator.Calculate(draft, yarns).Estimate!.Lines.First(line => line.Field == "Weft");
    Equal(weft.Grams * 0.07m, manual.PlannedWasteGrams);
    draft.RawWidthCm = 149.99m;
    Equal(true, ProductionEstimator.Calculate(draft, yarns).Errors.ContainsKey("Input.RawWidthCm"));
    draft.RawWidthCm = 150;
    draft.CycleCapacity = 3;
    if (!ProductionEstimator.Calculate(draft, yarns).Errors.ContainsKey("Input.Weft"))
    {
        throw new InvalidOperationException("Over-capacity cycle was accepted.");
    }
});

Run("production migration idempotency, yarn review and draft isolation from legacy prices", db =>
{
    db.Settings.Update(new());
    db.SetMaterial("Phase one yarn", 1200);
    var legacyId = db.AddRecipe("P1-LEGACY", "Phase one yarn");
    var legacyPrice = db.Pricing.Calculate("P1-LEGACY").Summary.CashFinal;
    var production = db.Production;
    Equal(0, production.Drafts().Count);
    production.RequestYarn("Phase one technical yarn", 1);
    Equal(0, production.Yarns().Count);
    var request = production.PendingYarns().Single();
    var material = db.Materials.GetAll().Single(row => row.Name == "Phase one yarn");
    var approval = new ProductionYarnApproval
    {
        RequestId = request.Id, MaterialId = material.Id, YarnType = "filament", CountSystem = YarnCountSystem.Tex,
        Count = 10, Plies = 1
    };
    Equal(true, production.ApproveYarn(approval, 2));
    Equal(false, production.ApproveYarn(approval, 2));
    Equal(0, production.PendingYarns().Count);

    var yarn = production.Yarns().Values.Single();
    using (var connection = new SqliteConnection("Data Source=" + db.DatabasePath))
    {
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = "ALTER TABLE ProductionYarns DROP COLUMN SpecificationJson; DELETE FROM ProductionSchemaMigrations WHERE Version=2;";
        command.ExecuteNonQuery();
    }
    Equal(yarn, production.Yarns().Values.Single());
    var draft = SampleProduction(yarn.Id, yarn.Id);
    draft.ExistingProductId = legacyId;
    var id = production.Save(draft, 1);
    var loaded = production.Load(id)!;
    Equal("P1-LEGACY", loaded.Code);
    Equal(1, loaded.BaseVersion);
    Equal(2, loaded.Beams.Count);
    production.Save(loaded, 1);
    Equal(2, production.Load(id)!.BaseVersion);
    try
    {
        production.Save(loaded, 1);
        throw new Exception("A stale draft was allowed to overwrite newer work.");
    }
    catch (InvalidOperationException)
    {
        // The older draft must be reloaded before saving again.
    }

    var newDraft = SampleProduction(yarn.Id, yarn.Id);
    newDraft.Code = "P1-NEW";
    newDraft.Weft[0].YarnId = int.MaxValue;
    if (ProductionEstimator.Calculate(newDraft, production.Yarns()).Estimate is not null)
    {
        throw new InvalidOperationException("An unapproved yarn produced a complete estimate.");
    }

    production.Save(newDraft, 1);
    Equal(2, production.Drafts().Count);
    Equal(1, db.Pricing.Recipes.Count);
    Equal("", db.Pricing.Calculate("P1-NEW").Recipe.Code);
    Equal(legacyPrice, db.Pricing.Calculate("P1-LEGACY").Summary.CashFinal);
});

Run("exact warp counts, single yarn, two width bases and metallic yarn evidence", db =>
{
    db.Settings.Update(new());
    db.SetMaterial("Fixture metallic", 100);
    var material = db.Materials.GetAll().Single();
    db.Production.RequestYarn("Fixture measured metallic", 1);
    var input = new ProductionYarnApproval
    {
        RequestId = db.Production.PendingYarns().Single().Id, MaterialId = material.Id, YarnType = "PET metallized",
        Specification = new() { Kind = ProductionYarnKind.Metallic, MetersPerKg = 73_000 }
    };
    Equal(true, db.Production.ApproveYarn(input, 2));
    var measured = db.Production.Yarns().Values.Single();
    Equal(1_000_000m / 73_000, measured.Count);
    Equal(false, measured.Details!.NeedsConfirmation);
    var secondShade = measured with { Id = 99, Name = "Another shade" };
    Equal(1, ProductionYarnMass.CountTypes(new() { Steps = [new() { YarnId = measured.Id }, new() { YarnId = secondShade.Id }] },
        new Dictionary<int, ProductionYarn> { [measured.Id] = measured, [secondShade.Id] = secondShade }));

    db.Production.RequestYarn("Fixture estimated lame", 1);
    input.RequestId = db.Production.PendingYarns().Single().Id;
    input.Specification = new()
    {
        Kind = ProductionYarnKind.Lame, ThicknessMicrons = 23, CutsPerInch = 69, Density = 1.38m,
        Components = [new() { Material = "PA", System = YarnCountSystem.Denier, Count = 20, Ends = 2, MetersPerMeter = 1.1m }]
    };
    Equal(true, db.Production.ApproveYarn(input, 2));
    var yarns = db.Production.Yarns();
    var lame = yarns.Values.Single(yarn => yarn.Id != measured.Id);
    Equal(25.4m / 69 * 23 * 1.38m + 20m / 9 * 2 * 1.1m, lame.Count);
    var draft = SampleProduction(measured.Id, lame.Id);
    draft.Beams[0].YarnTypes = 2;
    draft.Beams[0].Allocation = WarpAllocation.Exact;
    draft.Beams[0].Steps[0].Repeat = 1200;
    draft.Beams[0].Steps[1].Repeat = draft.Beams[0].Ends - 1200;
    draft.Beams[1].YarnTypes = 1;
    draft.Beams[1].Steps[0].Repeat = null;
    var estimate = ProductionEstimator.Calculate(draft, yarns).Estimate!;
    Equal(1200, estimate.Lines[0].Count);
    Equal(draft.Beams[1].Ends!.Value, estimate.Lines[2].Count);
    Equal(3350m / 160, estimate.ReedWarpDensity);
    Equal(3350m / 145, estimate.WarpDensity);
    Equal(true, estimate.NeedsConfirmation);
    var id = db.Production.Save(draft, 1);
    Equal(WarpAllocation.Exact, db.Production.Load(id)!.Beams[0].Allocation);
    Equal(true, db.Production.Drafts().Single().NeedsConfirmation);
    draft.Beams[0].YarnTypes = 0;
    try
    {
        db.Production.Save(draft, 1);
        throw new Exception("An invalid yarn type count was saved.");
    }
    catch (ArgumentException error) when (error.Message.Contains("تعداد نوع نخ"))
    {
    }
    draft.Beams[0].YarnTypes = 2;
    Equal((2, 3), db.Settings.GetProductionLimits());
    try
    {
        db.Settings.UpdateProductionLimits(4, 3);
        throw new Exception("Four warp beams were allowed in settings.");
    }
    catch (ArgumentOutOfRangeException)
    {
    }

    db.Settings.UpdateProductionLimits(1, 1);
    Equal((1, 1), db.Settings.GetProductionLimits());
    var limits = db.Production.ValidateLimits(draft, yarns);
    Equal(true, limits.ContainsKey("Input.Beams"));
    Equal(true, limits.ContainsKey("Input.Beams[0].YarnTypes"));

    draft.Code = "P1-THREE-BEAMS";
    draft.Beams.Add(new() { Slot = ProductionBeamSlot.Third, Ends = 700, YarnTypes = 1,
        Steps = [new() { YarnId = measured.Id }] });
    Equal(true, db.Production.ValidateLimits(draft, yarns).ContainsKey("Input.Beams"));
    db.Settings.UpdateProductionLimits(3, 4);
    Equal((3, 4), db.Settings.GetProductionLimits());
    var threeBeamEstimate = ProductionEstimator.Calculate(draft, yarns).Estimate!;
    Equal(true, threeBeamEstimate.Lines.Any(line => line.Field == nameof(ProductionBeamSlot.Third)));
    var threeBeamId = db.Production.Save(draft, 1);
    Equal(ProductionBeamSlot.Third, db.Production.Load(threeBeamId)!.Beams[2].Slot);
    draft.Beams[0].Steps[1].Repeat--;
    Equal(true, ProductionEstimator.Calculate(draft, yarns).Errors.ContainsKey("Input.Beams[0].Ends"));
});

Run("production yarn lookup pages the pricing catalog and preserves an unapproved selection", db =>
{
    for (var i = 1; i <= 32; i++) db.SetMaterial($"Catalog yarn {i:00}", 100);
    var all = db.Production.FindYarnChoices(null, 0);
    Equal(30, all.Items.Count);
    Equal(true, all.HasMore);
    Equal(2, db.Production.FindYarnChoices(null, 30).Items.Count);
    var material = db.Materials.GetAll().Single(row => row.Name == "Catalog yarn 32");
    var search = db.Production.FindYarnChoices($"yarn {material.Id.ToString().Replace('3', '۳').Replace('2', '۲')} Catalog", 0);
    var choice = search.Items.Single(row => row.MaterialId == material.Id);
    Equal(-material.Id, choice.Id);
    var draft = SampleProduction(choice.Id, choice.Id);
    var id = db.Production.Save(draft, 1);
    Equal(choice.Id, db.Production.Load(id)!.Beams[0].Steps[0].YarnId!.Value);
    Equal(choice.Id, db.Production.Load(id)!.Weft[0].YarnId!.Value);
    Equal(true, ProductionEstimator.Calculate(draft, db.Production.Yarns()).Errors["Input.Weft[0].YarnId"].Contains("تأیید"));
});

Run("catalog yarn review is atomic and structured yarns are used in production", db =>
{
    db.SetMaterial("Imported yarn original name", 100);
    db.SetMaterial("Lame original name", 100);
    var first = db.Materials.GetAll().Single(row => row.Name.StartsWith("Imported", StringComparison.Ordinal));
    var lame = db.Materials.GetAll().Single(row => row.Name.StartsWith("Lame", StringComparison.Ordinal));
    var specification = new CatalogYarnDefinition { Code = "YARN-X", ShortName = "Structured yarn", Count = 30,
        CountSystem = YarnCountSystem.Ne, Plies = 2, SinglePlyCount = true };
    var unresolved = new CatalogYarnDefinition { Code = "YARN-L", ShortName = "Lame", Kind = ProductionYarnKind.Lame };
    try
    {
        db.Materials.ApplyYarnReview([new(first.Id, first.Name, specification), new(lame.Id, "Changed", unresolved)]);
        throw new Exception("A stale review was applied.");
    }
    catch (InvalidOperationException)
    {
        Equal(0, db.Materials.YarnDefinitions().Count);
    }
    CatalogYarnReviewRow[] batch = [new(first.Id, first.Name, specification), new(lame.Id, lame.Name, unresolved)];
    Equal(2, db.Materials.ApplyYarnReview(batch));
    Equal(0, db.Materials.ApplyYarnReview(batch));
    Equal(first.Name, db.Materials.GetById(first.Id)!.Name);
    var row = db.Materials.QueryYarnCatalog(new(Search: "YARN-X", SearchMode: "exact")).Items.Single();
    Equal(first.Id, row.Id);
    Equal(first.Name, row.Name);
    Equal("Ne", row.CountUnit);
    Equal("2", row.Plies);
    Equal(first.Id, db.Materials.QueryYarnCatalog(new(FocusId: first.Id, PageSize: 1)).Items.Single().Id);
    Equal(first.Id, db.Materials.QueryYarnCatalog(new(Search: "YARN", Page: 2, PageSize: 1)).Items.Single().Id);
    var filtered = db.Materials.QueryYarnCatalog(new(Filters: new() { ["countUnit"] = new(["string:Ne"], "include", null) }));
    Equal(first.Id, filtered.Items.Single().Id);
    Equal("Ne", db.Materials.QueryYarnCatalog(new(OptionsColumn: "countUnit", OptionsSearch: "Ne")).FilterValues!.Single());
    Equal(first.Name, db.Production.FindYarnChoices("YARN-X", 0).Items.Single().Name);
    Equal(first.Id, db.Production.FindYarnChoices("Structured yarn", 0).Items.Single().MaterialId);
    Equal(first.Id, db.Production.FindYarnChoices(first.Name, 0).Items.Single().MaterialId);
    db.Materials.UpdatePrices([new() { Id = first.Id, Price = 150 }], 1);
    var priced = db.Materials.GetById(first.Id)!;
    specification.ShortName = "Technical rename";
    specification.Description = "Checked textile construction";
    specification.Code = "should be preserved";
    Equal(true, db.Materials.UpdateYarnDefinition(first.Id, specification));
    var after = db.Materials.GetById(first.Id)!;
    Equal(priced.Name, after.Name);
    Equal(priced.Price, after.Price);
    Equal(priced.RialPrice, after.RialPrice);
    Equal(priced.LastEditedAt, after.LastEditedAt);
    Equal("YARN-X", db.Materials.YarnDefinitions()[first.Id].Code);
    Equal("Structured yarn", db.Materials.YarnDefinitions()[first.Id].ShortName);
    Equal("Checked textile construction", db.Materials.YarnDefinitions()[first.Id].Description);
    var yarns = db.Production.Yarns();
    Equal(false, yarns.ContainsKey(-lame.Id));
    Equal(true, yarns[-first.Id].SinglePlyCount);
    var draft = SampleProduction(-first.Id, -first.Id);
    var id = db.Production.Save(draft, 1);
    Equal(-first.Id, db.Production.Load(id)!.Weft[0].YarnId!.Value);
    Equal(1, db.Materials.Delete(first.Id));
    Equal(first.Id, db.Materials.GetById(first.Id)!.Id);
});

Run("commercial fabric is excluded from production even when its posted type is changed", db =>
{
    var commercialId = db.Analysis.Save(new()
    {
        Code = "P1-COMMERCIAL", Name = "Commercial fabric", ProductType = ProductType.Commercial
    });
    var draft = SampleProduction(1, 1);
    draft.ExistingProductId = commercialId;
    Equal(ProductType.WeavingAndFinishing, draft.ProductType);
    ExpectCommercialRejection(draft);

    var manufacturedId = db.Analysis.Save(new()
    {
        Code = "P1-MANUFACTURED", Name = "Manufactured fabric", ProductType = ProductType.WeavingAndFinishing
    });
    draft.ExistingProductId = manufacturedId;
    draft.ProductType = ProductType.Commercial;
    ExpectCommercialRejection(draft);
    Equal(0, db.Production.Drafts().Count);

    draft.ProductType = ProductType.WeavingAndFinishing;
    draft.AnalysisDate = new DateOnly(2026, 11, 27);
    var draftId = db.Production.Save(draft, 1);
    Equal(draftId, db.Production.Drafts().Single().Id);
    var saved = db.Production.Load(draftId)!;
    Equal(draft.AnalysisDate, saved.AnalysisDate);

    db.Analysis.Save(new()
    {
        Id = manufacturedId, Code = "P1-MANUFACTURED", Name = "Manufactured fabric", ProductType = ProductType.Commercial
    });
    Equal(0, db.Production.Drafts().Count);
    Equal(true, db.Production.Load(draftId) is null);
    ExpectCommercialRejection(saved);
    Equal(ProductType.Commercial, db.Analysis.GetById(commercialId)!.ProductType);

    void ExpectCommercialRejection(ProductionAnalysisInput input)
    {
        try
        {
            db.Production.Save(input, 1);
        }
        catch (ArgumentException error) when (error.Message == ProductionAnalysisRepository.CommercialProductMessage)
        {
            return;
        }
        throw new Exception("A commercial fabric was accepted in production.");
    }
});

Run("the existing product editor retains a before-and-after log of a change to laminated fabric", db =>
{
    var recipe = new ProductRecipeInput
    {
        Code = "P1-LAMINATION", Name = "Face fabric", ProductType = ProductType.WeavingAndFinishing
    };
    recipe.Id = db.Analysis.Save(recipe);
    recipe.ProductType = ProductType.Laminated;
    recipe.FaceGramPerMeter = 160;
    recipe.LiningGramPerMeter = 80;
    db.Analysis.Save(recipe);
    db.Analysis.Save(recipe);

    var change = db.Audit.Get(new() { EntityName = recipe.Code, FieldName = "نوع محصول", Operation = "ویرایش" }).Single();
    Equal("بافت و تکمیل", change.OldValue);
    Equal("لمینتی", change.NewValue);
    Equal(recipe.Code, db.Analysis.GetById(recipe.Id)!.Code);
});

Run("fabric catalog pages, searches and filters across the full SQLite catalog", db =>
{
    var older = db.Analysis.Save(new()
    {
        Code = "GRID-2041", Name = "پارچه آبی", ProductGroupName = "GRID-GROUP", ProductType = ProductType.Lining, ProductStatus = ProductStatus.SemiFinished
    });
    var newer = db.Analysis.Save(new()
    {
        Code = "GRID-2150", Name = "پارچه سفید", ProductGroupName = "GRID-GROUP", ProductType = ProductType.Laminated
    });
    db.Analysis.Save(new()
    {
        Code = "GRID-2350", Name = "پارچه بازرگانی", ProductGroupName = "GRID-GROUP", ProductType = ProductType.Commercial
    });

    var first = db.Analysis.QueryFabricCatalog(new(Search: "GRID", PageSize: 1));
    Equal(2, first.Total);
    Equal(newer, first.Items.Single().Id);
    Equal(older, db.Analysis.QueryFabricCatalog(new(Search: "GRID", Page: 2, PageSize: 1)).Items.Single().Id);
    Equal(older, db.Analysis.QueryFabricCatalog(new(Search: "۲۰۴ آبی")).Items.Single().Id);
    Equal(older, db.Analysis.QueryFabricCatalog(new(Search: "041 آبی", SearchMode: "contains")).Items.Single().Id);
    Equal(older, db.Analysis.QueryFabricCatalog(new(Search: "grid-2041", SearchMode: "exact")).Items.Single().Id);
    Equal(older, db.Analysis.QueryFabricCatalog(new(Search: "GRID", Sort: [new("code", "asc")])).Items[0].Id);
    Equal(older, db.Analysis.QueryFabricCatalog(new(FocusId: older, PageSize: 1)).Items.Single().Id);

    Dictionary<string, FabricGridFilter> filters = new()
    {
        ["type"] = new(["string:لمینتی"], "include", null),
        ["group"] = new(null, null, new("and", new("equals", "grid-group"), null))
    };
    Equal(newer, db.Analysis.QueryFabricCatalog(new(Filters: filters)).Items.Single().Id);
    filters["type"] = new(["string:لمینتی"], "exclude", null);
    Equal(older, db.Analysis.QueryFabricCatalog(new(Filters: filters)).Items.Single().Id);
    filters["type"] = new([], "include", null);
    Equal(0, db.Analysis.QueryFabricCatalog(new(Filters: filters)).Total);
    var choices = db.Analysis.QueryFabricCatalog(new(Filters: filters, OptionsColumn: "type", OptionsSearch: "استر"));
    Equal("آستری", choices.FilterValues!.Single());
    Equal(older, db.Analysis.QueryFabricCatalog(new(Filters: new() {
        ["status"] = new(["string:نیمه‌آماده"], "include", null)
    })).Items.Single().Id);
    Equal("لمینتی", db.Analysis.QueryFabricCatalog(new(FocusId: newer, PageSize: 1)).Items.Single().StatusLabel);
    var dyed = db.Analysis.Save(new() { Code = "GRID-DYED", Name = "پارچه رنگرزی", ProductType = ProductType.Dyeing });
    Equal(ProductType.Dyeing, db.Analysis.GetById(dyed)!.ProductType);
});

Run("production catalog edit and delete preserve priced or linked products", db =>
{
    var entry = new ProductRecipeInput { Code = "CAT-EMPTY", Name = "Shallow catalog entry", ProductType = ProductType.WeavingAndFinishing };
    var id = db.Analysis.Save(entry);
    entry.Name = "Edited entry";
    Equal(id, db.Analysis.ChangeProductionCatalog(id, entry));
    Equal("Edited entry", db.Analysis.GetById(id)!.Name);
    Equal(1, db.Audit.Get(new() { EntityName = entry.Code, FieldName = "نام محصول", Operation = "ویرایش" }).Count);
    Equal(id, db.Analysis.ChangeProductionCatalog(id, null));
    Equal(true, db.Analysis.GetById(id) is null);

    entry.Code = "CAT-PRICED";
    var priced = db.Analysis.Save(entry);
    db.FactoryPrices.UpsertMany([new(entry.Code, 5000, 30)]);
    MustReject(priced, null);
    MustReject(priced, entry);
    entry.ProductStatus = ProductStatus.SemiFinished;
    Equal(priced, db.Analysis.ChangeProductionCatalog(priced, entry));
    Equal(ProductStatus.SemiFinished, db.Analysis.GetById(priced)!.ProductStatus);
    Equal(entry.Code, db.Analysis.GetById(priced)!.Code);

    entry.Code = "CAT-LINKED";
    var linked = db.Analysis.Save(entry);
    var draft = SampleProduction(1, 1);
    draft.ExistingProductId = linked;
    db.Production.Save(draft, 1);
    MustReject(linked, null);

    void MustReject(int productId, ProductRecipeInput? replacement)
    {
        try { db.Analysis.ChangeProductionCatalog(productId, replacement); }
        catch (InvalidOperationException error) when (error.Message.Contains("متصل است")) { return; }
        throw new Exception("A protected catalog entry was changed.");
    }
});

Run("organization layouts persist independently for each form and reject invalid geometry", db =>
{
    var layout = new OrganizationLayout(2, [
        new("Input_Code", "main", 1, 0, 40, 1, Enter: 1),
        new("Input_Description", "main", 1, 40, 80, 2, Enter: 2)
    ]);
    Equal(true, FormLayoutStore.IsValid(layout));
    Equal(false, FormLayoutStore.IsValid(layout with
    {
        Fields = [layout.Fields[0], layout.Fields[1] with { Start = 20 }]
    }));
    Equal(false, FormLayoutStore.IsValid(layout with
    {
        Fields = [layout.Fields[0], layout.Fields[1] with { Enter = 1 }]
    }));
    OrganizationLayout WithHidden(string field) => new(2, [new(field, "main", 1, 0, 40, 1, Hidden: true)]);
    Equal<string?>(null, FormLayoutStore.HiddenFieldConflict("yarn-catalog", WithHidden("yarn-equivalent-denier"), db.Materials.YarnDefinitions));
    Equal(true, FormLayoutStore.HiddenFieldConflict("yarn-catalog", WithHidden("Input_Yarn_Count"), db.Materials.YarnDefinitions) is not null);
    Equal<string?>(null, FormLayoutStore.HiddenFieldConflict("production-analysis", WithHidden("Input_Description"), db.Materials.YarnDefinitions));
    IReadOnlyDictionary<int, CatalogYarnDefinition> ExistingWire() => new Dictionary<int, CatalogYarnDefinition>
    {
        [1] = new() { Kind = ProductionYarnKind.Metallic, ThicknessMicrons = 25, CutsPerInch = 60 }
    };
    Equal(true, FormLayoutStore.HiddenFieldConflict("yarn-catalog", WithHidden("Input_Yarn_ThicknessMicrons"), ExistingWire) is not null);
    Equal(true, FormLayoutStore.HiddenFieldConflict("yarn-catalog", WithHidden("Input_Yarn_CutsPerInch"), ExistingWire) is not null);
    var nestedLayout = layout with
    {
        Fields = [.. layout.Fields, new("warp-yarn", "warp-step", 1, 0, 60, 1, Enter: 1, RowGap: 8)]
    };
    Equal(true, FormLayoutStore.IsValid(nestedLayout));
    Equal(false, FormLayoutStore.IsValid(nestedLayout with
    {
        Fields = [.. nestedLayout.Fields, new("warp-repeat", "warp-step", 1, 30, 60, 2, Enter: 2, RowGap: 8)]
    }));
    db.Layouts.Write("production-analysis", nestedLayout);
    Equal("Input_Description", db.Layouts.Read("production-analysis")!.Fields[1].Id);
    Equal("warp-step", db.Layouts.Read("production-analysis")!.Fields[2].Group);
    Equal(true, db.Layouts.Read("fabric-catalog") is null);
    db.Layouts.Write("production-analysis", null);
    Equal(true, db.Layouts.Read("production-analysis") is null);
});

Console.WriteLine("All 15 pricing and production regressions passed.");

static ProductionAnalysisInput SampleProduction(int yarnA, int yarnB) => new()
{
    Code = "P1-DRAFT", Description = "Phase one test", Group = "Synthetic",
    ReedCm = 160, RawWidthCm = 145, WeftPerCm = 0.05m, StartPick = 4,
    WarpWastePercent = 10, WeftWastePercent = 20,
    Beams = [
        new() { Slot = ProductionBeamSlot.Upper, Ends = 2000, Steps = [new() { YarnId = yarnA, Repeat = 2 }, new() { YarnId = yarnB, Repeat = 1 }] },
        new() { Slot = ProductionBeamSlot.Lower, Ends = 1350, Steps = [new() { YarnId = yarnB, Repeat = 1 }] }
    ],
    Weft = [new() { YarnId = yarnA, Repeat = 2 }, new() { YarnId = yarnB, Repeat = 1 }, new() { YarnId = yarnA, Repeat = 1 }]
};

static void Run(string name, Action<PricingFixture> test)
{
    using var db = new PricingFixture();
    try
    {
        test(db);
        Console.WriteLine($"PASS {name}");
    }
    catch (Exception error)
    {
        throw new InvalidOperationException($"FAIL {name}", error);
    }
}

static void Equal<T>(T expected, T actual)
{
    if (!EqualityComparer<T>.Default.Equals(expected, actual))
    {
        throw new InvalidOperationException($"Expected {expected}; received {actual}.");
    }
}

static void IsResult<T>(IActionResult result) where T : IActionResult
{
    if (result is not T)
    {
        throw new InvalidOperationException($"Expected {typeof(T).Name}; received {result.GetType().Name}.");
    }
}

sealed class PricingFixture : IDisposable
{
    private readonly DirectoryInfo _root = Directory.CreateTempSubdirectory("pricing-phase-zero-");
    private readonly MemoryCache _cache = new(new MemoryCacheOptions());

    public PricingFixture()
    {
        var data = _root.CreateSubdirectory("Data");
        File.WriteAllText(Path.Combine(data.FullName, "seed.json"), """{"settings":{},"materials":[],"recipes":[]}""");

        // Build no host and start no workers. Every repository uses this synthetic content root.
        var environment = WebApplication.CreateBuilder(new WebApplicationOptions
        {
            Args = [],
            ContentRootPath = _root.FullName
        }).Environment;
        Layouts = new FormLayoutStore(environment);
        var audit = Audit = new AuditLogRepository(environment);
        Materials = new MaterialRepository(environment, audit);
        Analysis = new AnalysisRepository(environment, audit, Materials);
        Settings = new SettingsRepository(environment, audit);
        Production = new ProductionAnalysisRepository(environment, Analysis, Materials, Settings);
        WasteTiers = new WasteTierRepository(environment, audit);
        Pricing = new PricingService(environment, Materials, WasteTiers, Settings, Analysis, _cache);
        FactoryPrices = new FactoryPriceRepository(environment, audit);
        Customers = new CustomerRepository(environment, audit);
        var assignments = new CustomerProductAssignmentRepository(environment, Customers, Analysis);
        CustomerPrices = new CustomerPriceRepository(environment, Customers, audit, assignments);
        Reports = new CustomerPriceReportService(Customers, CustomerPrices, FactoryPrices, Pricing);
        SemiFinished = new SemiFinishedMaterialService(Analysis, Materials, FactoryPrices, Settings, Pricing);
    }

    public FormLayoutStore Layouts { get; }
    public string DatabasePath => Path.Combine(_root.FullName, "App_Data", "pricing.db");
    public AnalysisRepository Analysis { get; }
    public AuditLogRepository Audit { get; }
    public ProductionAnalysisRepository Production { get; }
    public MaterialRepository Materials { get; }
    public SettingsRepository Settings { get; }
    public WasteTierRepository WasteTiers { get; }
    public PricingService Pricing { get; }
    public FactoryPriceRepository FactoryPrices { get; }
    public CustomerRepository Customers { get; }
    public CustomerPriceRepository CustomerPrices { get; }
    public CustomerPriceReportService Reports { get; }
    public SemiFinishedMaterialService SemiFinished { get; }

    public void SetMaterial(string name, decimal price)
    {
        var existing = Materials.GetAll().SingleOrDefault(item => item.Name == name);
        var input = new MaterialInput { Name = name, Kind = "نخ", Price = price, RialPrice = price, Unit = "ریال" };
        if (existing is null)
        {
            Materials.Add(input);
        }
        else
        {
            input.Id = existing.Id;
            Materials.Update(input);
        }
    }

    public int AddRecipe(
        string code,
        string material,
        ProductStatus status = ProductStatus.ReadyForSale,
        decimal quantity = 1,
        string wasteCategory = "")
    {
        var id = Analysis.Save(new()
        {
            Code = code,
            Name = code,
            ProductType = ProductType.WeavingAndFinishing,
            ProductStatus = status,
            WasteCategoryName = wasteCategory
        });
        AddComponent(id, material, quantity);
        return id;
    }

    public void AddComponent(int id, string material, decimal quantity = 1) =>
        Analysis.AddComponent(new() { ProductRecipeId = id, MaterialName = material, Quantity = quantity });

    public CustomerPriceRow Report(string code, int? customer = null) =>
        Reports.Build(customer, code, "all").Rows.Single(item => item.ProductCode == code);

    public CustomerPrintModel CustomerPrint(string code, int? customer = null) =>
        new(CustomerPrices, Customers, FactoryPrices, Pricing) { ProductCode = code, CustomerId = customer };

    public TemporaryPriceModel TemporaryPrice(string code) =>
        new(CustomerPrices, Customers, FactoryPrices, Pricing) { ProductCode = code };

    public void Dispose()
    {
        _cache.Dispose();
        SqliteConnection.ClearAllPools();
        _root.Delete(recursive: true);
    }
}
