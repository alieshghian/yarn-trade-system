using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.RazorPages;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Configuration;
using TextilePricingApp.Models;
using TextilePricingApp.Pages;
using TextilePricingApp.Services;

Run("assignment lookup pages server results and a rejected write preserves existing links", db =>
{
    var owner = db.Customers.Save(new() { Name = "مشتری آزمایش" });
    var first = db.Analysis.Save(new() { Code = "QA-LINK-01", Name = "ويژه" });
    var second = db.Analysis.Save(new() { Code = "QA-LINK-02", Name = "ساتن" });
    for (var index = 3; index <= 44; index++)
        db.Analysis.Save(new() { Code = $"QA-LINK-{index:00}", Name = "پارچهٔ آزمایش" });
    Equal(40, db.Assignments.Search("product", "QA-LINK", 1).Rows.Count);
    Equal(4, db.Assignments.Search("product", "QA-LINK", 2).Rows.Count);
    Equal(first, db.Assignments.Search("product", "ویژه", 1).Rows.Single().Id);
    Equal(true, db.Assignments.Save("customer", owner, [first, first, second]));
    Equal(false, db.Assignments.Save("customer", owner, [int.MaxValue]));
    Equal(2, db.Assignments.RelatedChoices("customer", owner).Count);
    Equal(true, db.Assignments.Save("customer", owner, [second]));
    Equal(second, db.Assignments.RelatedChoices("customer", owner).Single().Id);
});

Run("service catalog keeps old material identities and prices and blocks normalized duplicates", db =>
{
    var oldId = db.Materials.Add(new() { Name = "اجرت بافت آزمایشی", Kind = "خدمت", Unit = "دلار",
        MeasurementUnit = "متر", Price = 2, RialPrice = 600 });
    var old = db.Materials.GetById(oldId)!;
    var product = db.Analysis.Save(new() { Code = "QA-SERVICE-CATALOG", Name = "QA service catalog" });
    db.AddComponent(product, old.Name);
    var row = db.Materials.QueryServiceCatalog(new(Search: "خدمت قدیمی", SearchMode: "exact")).Items.Single();
    Equal(oldId, row.Id);
    Equal("11", row.Code);
    Equal("خدمت قدیمی", row.Status);
    Equal(true, db.Materials.SaveServiceDefinition(new(0, "اجرت بافت آزمايشي", "بافت", "متر", true)).Error is not null);
    var renamed = "اجرت بافت تغییر نام‌یافته";
    Equal(oldId, db.Materials.SaveServiceDefinition(new(oldId, renamed, "بافت", "متر")).Id);
    var edited = db.Materials.GetById(oldId)!;
    Equal(old.Price, edited.Price);
    Equal(old.RialPrice, edited.RialPrice);
    Equal(old.Unit, edited.Unit);
    Equal(old.LastEditedAt, edited.LastEditedAt);
    Equal(renamed, db.Analysis.GetById(product)!.Components.Single().MaterialName);
    Equal("خدمت قدیمی", db.Materials.QueryServiceCatalog(new(Search: row.Code, SearchMode: "exact")).Items.Single().Status);

    var input = new ServiceCatalogInput(0, renamed + " ویژه", "تکمیل", "متر");
    Equal(oldId, db.Materials.SaveServiceDefinition(input).Similar!.Single().Id);
    var saved = db.Materials.SaveServiceDefinition(input with { ConfirmSimilar = true });
    var newId = saved.Id;
    Equal("12", saved.Code);
    Equal(true, newId > oldId);
    Equal(0m, db.Materials.GetById(newId)!.Price);
    Equal("ثبت‌شده", db.Materials.QueryServiceCatalog(new(Search: "12", SearchMode: "exact")).Items.Single().Status);
    Equal("11,12", string.Join(",", db.Materials.QueryServiceCatalog(new()).Items.Select(item => item.Code)));
    Equal(newId, db.Materials.QueryServiceCatalog(new(FocusId: newId)).Items.First().Id);
    Equal(true, db.Materials.SaveServiceDefinition(input with { ConfirmSimilar = true }).Error is not null);
    Equal(true, db.Materials.SaveServiceDefinition(new(0, "خدمت ترکیبی آزمایشی", "بافت و تکمیل", "متر")).Error is not null);
    Equal(true, db.Materials.SaveServiceDefinition(new(0, "بسته‌بندی آزمایشی", "بسته‌بندی", "کیلوگرم")).Error is not null);
    foreach (var liningType in new[] { "بافت آستری", "تکمیل آستری", "خارزنی آستری" })
    {
        var lining = new ServiceCatalogInput(0, $"{liningType} آزمایشی", liningType, "متر");
        Equal(true, db.Materials.SaveServiceDefinition(lining).Error is not null);
        var savedLining = db.Materials.SaveServiceDefinition(lining with { Unit = null });
        Equal("کیلوگرم", db.Materials.GetById(savedLining.Id)!.MeasurementUnit);
    }
    foreach (var (type, suppliedUnit, expectedUnit) in new (string, string?, string)[]
    {
        ("چله‌کشی", null, "کیلوگرم"), ("بافت", null, "متر"), ("تکمیل", null, "متر"),
        ("رنگرزی", null, "کیلوگرم"), ("رنگرزی", "متر", "متر"), ("بسته‌بندی", null, "متر"),
        ("سایر", "کیلوگرم", "کیلوگرم"), ("سایر", "متر", "متر"), ("لمینیت", "متر", "متر")
    })
    {
        var service = db.Materials.SaveServiceDefinition(new(0, $"{type} آزمون {suppliedUnit}", type, suppliedUnit, true));
        Equal(expectedUnit, db.Materials.GetById(service.Id)!.MeasurementUnit);
    }

    int AddName(string name) => db.Materials.Add(new()
    {
        Name = name, Kind = "خدمت", Unit = "ریال", MeasurementUnit = "متر"
    });
    var exact = AddName("تکمیل ویژه ویسکوز");
    var reordered = AddName("تکمیل ویسکوز ویژه");
    var related = AddName("تکمیل تازه ویژه ویسکوز");
    AddName("تکمیل خشک");
    var ranked = db.Materials.QueryServiceCatalog(new(), "تکمیل ویژه ویسکوز");
    Equal($"{exact},{reordered},{related}", string.Join(",", ranked.Items.Take(3).Select(row => row.Id)));
    Equal(true, ranked.Duplicate!.Contains(ranked.Items[0].Code));
    var partial = db.Materials.QueryServiceCatalog(new(), "ویسک");
    Equal(true, partial.Items.Any(row => row.Id == exact));
    Equal<string?>(null, partial.Duplicate);
    var entered = db.Materials.SaveServiceDefinition(new(0, "ویسکوز ويژه تکمیل", "سایر", "متر", true));
    Equal(true, entered.NameDuplicate);
    Equal(ranked.Duplicate, entered.Error);
    Equal<string?>(null, db.Materials.QueryServiceCatalog(new(), "تکمیل ویژه ویسکوز", exact).Duplicate);
    Equal(ranked.Duplicate, db.Materials.QueryServiceCatalog(new(Search: "بدون نتیجه"), "تکمیل ویژه ویسکوز").Duplicate);
});

Run("all production color variants persist and price dyeing only when selected", db =>
{
    Equal("WeavingAndFinishing", ProductionColor.Selection(ProductType.Dyeing, ProductionColor.Colored));
    Equal("WeavingAndFinishingDyed", ProductionColor.Selection(ProductType.Dyeing, null));
    Equal(false, ProductionColor.RequiresDyeing(ProductType.Dyeing, ProductionColor.Colored));
    Equal(ProductionColor.Dyed, ProductionColor.FromProductName("پارچه رنگ‌شو ۱۰۲"));
    Equal(ProductionColor.Colored, ProductionColor.FromProductName("پارچه رنگي ۱۰۲"));
    Equal<string?>(null, ProductionColor.FromProductName("پارچه آبرنگی"));
    Equal<string?>(null, ProductionColor.FromProductName("نمونه رنگشو و رنگی"));
    var fee = db.Materials.Add(new() { Name = "اجرت رنگرزی آزمون", Kind = "خدمت", Unit = "ریال",
        MeasurementUnit = MeasurementUnitCatalog.Kilogram, Price = 400, RialPrice = 400 });
    db.SetMaterial("Base yarn", 100);
    var engine = new ProductAnalysisRuleEngine(db.Materials, db.Analysis, new MaterialSuggestionService(), db.Settings);
    var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        { ["Features:ProductionAnalysis"] = "true" }).Build();
    var productionPricing = new ProductionPricing(db.Production, engine, db.Materials, configuration);
    foreach (var type in new[] { ProductType.WeavingAndFinishing, ProductType.Lining, ProductType.Laminated })
    {
        var code = $"QA-COLOR-{type}";
        var recipe = db.Analysis.Save(new() { Code = code, Name = code, ProductType = type });
        db.AddComponent(recipe, "Base yarn");
        var input = SampleProduction(1, 1);
        input.ExistingProductId = recipe;
        input.ProductKind = ProductionColor.Selection(type, ProductionColor.Dyed);
        var draft = db.Production.Save(input, 1);
        Equal(input.ProductKind, db.Production.Load(draft)!.ProductKind);
        Equal(ProductionColor.Dyed, db.Production.LatestColorForPricing(recipe));
        Equal(ProductionColor.Colored, db.Analysis.GetById(recipe)!.DyeType);
        var dyedSheet = productionPricing.Read(db.Analysis.GetById(recipe)!)!;
        Equal(ProductionColor.Dyed, dyedSheet.Context.DyeType);
        Equal(true, dyedSheet.Rows.Any(row => row.Key == "dyeing"));
        var namedColored = db.Analysis.GetById(recipe)!;
        namedColored.Name += " رنگی";
        Equal(false, productionPricing.Read(namedColored)!.Rows.Any(row => row.Key == "dyeing"));
        var omittedColor = db.Production.Load(draft)!;
        omittedColor.DyeType = null;
        db.Production.Save(omittedColor, 1);
        Equal(ProductionColor.Dyed, db.Production.LatestColorForPricing(recipe));
        Equal(100m, db.Pricing.Calculate(code).Summary.CashTotal);

        AnalysisRuleResult Rules(string color) => engine.Evaluate(
            new(recipe, type, ProductStatus.ReadyForSale, "تک لایه", color, "تک چله", 1, 200, 0, 0, "بدون خار"), []);
        Equal(true, Rules(ProductionColor.Dyed).Rows.Any(row => row.Definition.Key == "dyeing"));
        Equal(false, Rules(ProductionColor.Colored).Rows.Any(row => row.Definition.Key == "dyeing"));
        db.Analysis.SaveRuleComponents(recipe, [new("dyeing", null, fee, "اجرت رنگرزی آزمون", .2m, "")],
            ProductionColor.Dyed);
        Equal(180m, db.Pricing.Calculate(code).Summary.CashTotal);

        input = db.Production.Load(draft)!;
        input.ProductKind = ProductionColor.Selection(type, ProductionColor.Colored);
        db.Production.Save(input, 1);
        Equal(ProductionColor.Colored, db.Production.LatestColorForPricing(recipe));
        Equal(ProductionColor.Dyed, db.Production.Load(draft, 1)!.DyeType);
        Equal(ProductionColor.Dyed, db.Analysis.GetById(recipe)!.DyeType);
        var coloredSheet = productionPricing.Read(db.Analysis.GetById(recipe)!)!;
        Equal(ProductionColor.Colored, coloredSheet.Context.DyeType);
        Equal(false, coloredSheet.Rows.Any(row => row.Key == "dyeing"));
        var namedDyed = db.Analysis.GetById(recipe)!;
        namedDyed.Name += " رنگ شو";
        Equal(true, productionPricing.Read(namedDyed)!.Rows.Any(row => row.Key == "dyeing"));
        db.Analysis.SaveRuleComponents(recipe, [], ProductionColor.Colored);
        Equal(100m, db.Pricing.Calculate(code).Summary.CashTotal);
        db.Analysis.ChangeProductionCatalog(recipe, new() { Name = code + " رنگی" },
            nameOnly: true, catalogDyeType: ProductionColor.Dyed);
        var defined = db.Analysis.GetById(recipe)!;
        Equal(ProductionColor.Dyed, defined.CatalogDyeType);
        Equal(type, defined.ProductType);
        Equal(true, productionPricing.Read(defined)!.Rows.Any(row => row.Key == "dyeing"));
        db.Analysis.ChangeProductionCatalog(recipe, new() { Name = code + " رنگشو" },
            nameOnly: true, catalogDyeType: ProductionColor.Colored);
        defined = db.Analysis.GetById(recipe)!;
        Equal(ProductionColor.Colored, defined.CatalogDyeType);
        Equal(false, productionPricing.Read(defined)!.Rows.Any(row => row.Key == "dyeing"));
        if (type == ProductType.Lining)
        {
            db.Analysis.ChangeProductionCatalog(recipe, new() { Name = code + " رنگشو" },
                nameOnly: true, catalogDyeType: ProductionColor.White);
            defined = db.Analysis.GetById(recipe)!;
            Equal(ProductionColor.White, defined.CatalogDyeType);
            var whiteSheet = productionPricing.Read(defined)!;
            Equal(ProductionColor.White, whiteSheet.Context.DyeType);
            Equal(false, whiteSheet.Rows.Any(row => row.Key == "dyeing"));
        }
    }

    foreach (var (name, recordedColor, expectedCash) in new[]
    {
        ("پارچه رنگی", ProductionColor.Dyed, 100m), ("پارچه رنگشو", ProductionColor.Colored, 180m)
    })
    {
        var recipe = db.Analysis.Save(new() { Code = name, Name = name, DyeType = recordedColor,
            ProductType = ProductType.WeavingAndFinishing });
        db.AddComponent(recipe, "Base yarn");
        db.Analysis.SaveRuleComponents(recipe, [new("dyeing", null, fee, "اجرت رنگرزی آزمون", .2m, "")], recordedColor);
        Equal(expectedCash, db.Pricing.Calculate(name).Summary.CashTotal);
    }
});

Run("catalog count limits are independent of plies for Nm and Ne", _ =>
{
    var definition = new CatalogYarnDefinition { CountSystem = YarnCountSystem.Nm, Count = 20 };
    Equal(450m, definition.EquivalentDenier!.Value);
    definition.Count = 20.01m;
    Equal<decimal?>(null, definition.EquivalentDenier);
    definition.CountSystem = YarnCountSystem.Ne;
    definition.Count = 100;
    definition.Plies = 2;
    definition.SinglePlyCount = true;
    Equal(true, definition.EquivalentDenier.HasValue);
    definition.Count = 100.01m;
    Equal<decimal?>(null, definition.EquivalentDenier);
    definition.CountSystem = YarnCountSystem.Denier;
    definition.Count = 1500;
    definition.SinglePlyCount = false;
    Equal(1500m, definition.EquivalentDenier!.Value);
});

Run("yarn codes remain consistent with the SQLite reservation after a catalog deletion", db =>
{
    var code = db.Materials.SuggestYarnCode();
    var id = db.Materials.Add(new() { Kind = "نخ", Name = "Yarn before deletion", Unit = "ریال", MeasurementUnit = "کیلوگرم",
        Yarn = new() { Code = code, ShortName = "Yarn before deletion", Count = 200, CountSystem = YarnCountSystem.Denier } });
    Equal(0, db.Materials.Delete(id));
    Equal(true, db.Materials.YarnCodeExists(code, 0));
    var next = db.Materials.SuggestYarnCode();
    Equal(false, db.Materials.YarnCodeExists(next, 0));
    var nextId = db.Materials.Add(new() { Kind = "نخ", Name = "Yarn after deletion", Unit = "ریال", MeasurementUnit = "کیلوگرم",
        Yarn = new() { Code = next, ShortName = "Yarn after deletion", Count = 201, CountSystem = YarnCountSystem.Denier } });
    Equal(next, db.Materials.YarnDefinitions()[nextId].Code);
});

Run("yarn duplicate detection checks the technical identity independently of code and display name", db =>
{
    MaterialInput Yarn(string code, string name, string description, decimal count)
        => new()
        {
            Name = name, Kind = "نخ", Unit = "ریال",
            Yarn = new() { Code = code, ShortName = "شانل پرو", Description = description,
                Count = count, CountSystem = YarnCountSystem.Nm }
        };

    var existing = Yarn("QA-42", "شانل پرو رنگی سهیل 4.2 Nm", "رنگی سهیل", 4.2m);
    var id = db.Materials.Add(existing);
    var duplicate = Yarn("QA-42-NEW", "نام نمایشی متفاوت", "رنگي سهیل ", 4.200m);
    try
    {
        db.Materials.Add(duplicate);
        throw new InvalidOperationException("The same yarn was registered with a different code and display name.");
    }
    catch (ArgumentException error) when (error.ParamName == "yarn") { }
    var shortened = Yarn("QA-42-SHORT", "شانل پرو 4.2", "", 4.2m);
    Equal(id, MaterialRepository.FindYarnDuplicate(db.Materials.RegisteredYarns(), 0, shortened.Yarn!)!.Id);
    shortened.Yarn!.ShortName = "چلهٔ شانل پرو";
    Equal(id, MaterialRepository.FindYarnDuplicate(db.Materials.RegisteredYarns(), 0, shortened.Yarn)!.Id);
    Equal<RegisteredYarn?>(null, MaterialRepository.FindYarnDuplicate(db.Materials.RegisteredYarns(), id, existing.Yarn!));
    db.Materials.Add(Yarn("QA-42-RAW", "شانل پرو خام سهیل", "خام سهیل", 4.2m));
    db.Materials.Add(Yarn("QA-43", "شانل پرو رنگی سهیل 4.3 Nm", "رنگی سهیل", 4.3m));
});

Run("lining yarn choices use the role and color before paging", db =>
{
    var underFdy = KnitTestYarn(db, "K-FDY-W75", "اف دی وای ۷۵ دنیر سفید", 75);
    var underDty = KnitTestYarn(db, "K-DTY-W150", "دی تی وای ۱۵۰ دنیر سفید", 150);
    var heavyDty = KnitTestYarn(db, "K-DTY-W300", "دی تی وای ۳۰۰ دنیر سفید", 300);
    var rawDty = KnitTestYarn(db, "K-DTY-R100", "DTY 100 دنیر خام", 100);
    var rawFdy = KnitTestYarn(db, "K-FDY-R150", "FDY 150 دنیر خام", 150);
    var colored = KnitTestYarn(db, "K-DTY-C75", "دی تی وای ۷۵ دنیر رنگی", 75);
    var doubleDyed = KnitTestYarn(db, "K-DTY-DD150", "دی تی وای ۱۵۰ دنیر (دوب داید)", 150);
    var coloredFdy = KnitTestYarn(db, "K-FDY-DD150", "اف دی وای ۱۵۰ دنیر (دوب داید)", 150);
    var spun = KnitTestYarn(db, "K-SPUN-W150", "اسپان ۱۵۰ دنیر سفید", 150);
    var metallic = KnitTestYarn(db, "K-WIRE-W100", "DTY سیم ۱۰۰ دنیر سفید", 100);

    foreach (var color in new[] { ProductionColor.Colored, ProductionColor.White, ProductionColor.Dyed })
    {
        Equal(true, ProductionColor.TryParseSelection(ProductionColor.Selection(ProductType.Lining, color), out var type, out var parsed));
        Equal(ProductType.Lining, type);
        Equal(color, parsed);
        AssertChoices(LiningYarnRole.Under, color, underFdy, underDty);
    }
    AssertChoices(LiningYarnRole.Face, ProductionColor.Colored, colored, doubleDyed);
    AssertChoices(LiningYarnRole.Face, ProductionColor.White, underDty, rawDty);
    AssertChoices(LiningYarnRole.Face, ProductionColor.Dyed, underFdy, underDty, heavyDty, rawDty, rawFdy);
    foreach (var id in new[] { coloredFdy, spun, metallic })
    {
        var (items, _) = db.Production.FindYarnChoices(null, 0, selectedId: id, materialId: -id,
            liningRole: LiningYarnRole.Face, liningColor: ProductionColor.Colored);
        Equal(0, items.Count);
    }
    Equal(false, ProductionColor.RequiresDyeing(ProductType.Lining, ProductionColor.White));
    Equal(true, ProductionColor.RequiresDyeing(ProductType.Lining, ProductionColor.Dyed));

    void AssertChoices(LiningYarnRole role, string color, params int[] expected)
    {
        var (items, hasMore) = db.Production.FindYarnChoices(null, 0, liningRole: role, liningColor: color);
        Equal(false, hasMore);
        Equal(string.Join(",", expected.Order()), string.Join(",", items.Select(item => item.Id).Order()));
    }
});

Run("circular knit catalog and analysis preserve weight, units and yarn roles", db =>
{
    var definition = new ProductRecipeInput
    {
        Code = "KNIT-85", Name = "گردباف ۸۵", KnittedGsm = 85, ProductType = FabricCatalogView.CircularKnitProductType,
        MeasurementUnit = MeasurementUnitCatalog.Kilogram, ProductGroupName = FabricCatalogView.CircularKnitGroup
    };
    var product = db.Analysis.Save(definition);
    Equal<decimal?>(85, db.Analysis.GetById(product)!.KnittedGsm);
    Equal<decimal?>(null, db.Analysis.GetById(product)!.KnitMetersPerKg);
    definition.KnitMetersPerKg = 8;
    definition.KnitFinishedWidthCm = 150;
    db.Analysis.ChangeProductionCatalog(product, definition);
    var underYarn = KnitTestYarn(db, "KNIT-UNDER", "اف دی وای ۱۰۰ دنیر سفید", 100);
    var faceYarn = KnitTestYarn(db, "KNIT-FACE", "دی تی وای ۱۵۰ دنیر دوب داید", 150);
    var analysis = SampleProduction(1, 1);
    analysis.ExistingProductId = product;
    analysis.KnitUnderYarnId = underYarn;
    analysis.KnitUnderGrams = 1000;
    analysis.KnitWastePercent = 2.5m;
    var id = db.Production.Save(analysis, 1);
    var saved = db.Production.Load(id)!;
    Equal<decimal?>(85, saved.KnittedGsm);
    var measured = db.Analysis.GetById(product)!;
    Equal<decimal?>(8, measured.KnitMetersPerKg);
    Equal<decimal?>(150, measured.KnitFinishedWidthCm);
    Equal(125m, measured.GramPerMeter);
    var row = db.Analysis.QueryFabricCatalog(new() { Search = "KNIT-85" }).Items.Single();
    Equal<decimal?>(8, row.KnitMetersPerKg);
    Equal<decimal?>(125, row.KnitGramsPerMeter);
    Equal<decimal?>(150, row.KnitFinishedWidthCm);
    Equal(85m, FabricCatalogView.KnitNominalGsm(83m));
    Equal(80m, FabricCatalogView.KnitNominalGsm(82m));
    Equal(80m, FabricCatalogView.KnitNominalGsm(FabricCatalogView.KnitActualGsm(8m, 160m)!.Value));
    Equal(false, FabricCatalogView.KnitWeightMatches(FabricCatalogView.KnitActualGsm(8m, 160m)!.Value, 85m));
    Equal(false, FabricCatalogView.KnitWeightMatches(42.5m, 45m));
    Equal(true, FabricCatalogView.KnitWeightMatches(80.75m, 85m));
    Equal("آستری · 85 گرم", FabricCatalogView.FabricFullName("آستری · 80 گرم", 85m, null));
    Equal("پارچه · تراکم 12", FabricCatalogView.FabricFullName("پارچه · تراکم 10", null, new(12m, null, [])));
    Equal("پارچه · تراکم متغیر 20", FabricCatalogView.FabricFullName("پارچه", null,
        new(null, 30, [new(10, 10m), new(20, 40m)])));
    definition.Name = "آستری ویژه · 85 گرم";
    db.Analysis.ChangeProductionCatalog(product, definition);
    Equal(definition.Name, db.Analysis.GetById(product)!.Name);
    Equal("125.0", db.Production.QueryWorkbench(new()).Items.Single().EstimatedWeight);
    Equal<int?>(underYarn, saved.KnitUnderYarnId);
    Equal<int?>(null, saved.KnitFaceYarnId);
    Equal<decimal?>(1000m, saved.KnitUnderGrams);
    Equal<decimal?>(null, saved.KnitFaceGrams);
    Equal<decimal?>(2.5m, saved.KnitWastePercent);

    var copySource = db.Production.CopySources(new(), 42, true, false).Items.Single();
    Equal(id, copySource.Draft);
    var copy = new ProductionAnalysisInput { ExistingProductId = 42, KnittedGsm = 150 };
    Equal(true, ProductionAnalysisRepository.CopySpecifications(copy, saved));
    Equal<decimal?>(150, copy.KnittedGsm);
    Equal<decimal?>(1000m, copy.KnitUnderGrams);
    Equal<decimal?>(2.5m, copy.KnitWastePercent);

    saved.KnitFaceYarnId = faceYarn;
    saved.KnitWastePercent = 101;
    var errors = ProductionEstimator.Calculate(saved, db.Production.Yarns()).Errors;
    Equal(true, errors.ContainsKey("Input.KnitFaceGrams"));
    Equal(true, errors.ContainsKey("Input.KnitWastePercent"));
    saved.KnitFaceYarnId = null;
    saved.KnitWastePercent = 2.5m;
    saved.KnitFaceYarnId = underYarn;
    saved.KnitUnderGrams = 250.5m;
    try
    {
        db.Production.Save(saved, 1);
        throw new InvalidOperationException("White FDY was accepted as colored lining face yarn.");
    }
    catch (ArgumentException ex) when (ex.Message.Contains("دوب داید")) { }
    saved.KnitFaceYarnId = faceYarn;
    saved.KnitFaceGrams = 600m;
    Equal(true, ProductionEstimator.Calculate(saved, db.Production.Yarns()).Errors.ContainsKey("Input.KnitUnderGrams"));
    db.Production.Save(saved, 1);
    saved = db.Production.Load(id)!;
    Equal<decimal?>(8, saved.KnitMetersPerKg);
    Equal<decimal?>(250.5m, saved.KnitUnderGrams);
    Equal<decimal?>(749.5m, saved.KnitFaceGrams);
    saved.KnitUnderGrams = 1000m;
    saved.ApplyCatalogConstruction(85m);
    Equal(true, ProductionEstimator.Calculate(saved, db.Production.Yarns()).Errors.ContainsKey("Input.KnitUnderGrams"));
    saved.KnitFaceYarnId = null;
    Equal(MeasurementUnitCatalog.Kilogram, saved.Unit);
    Equal(ProductType.Lining, saved.ProductType);
    Equal("آستری", saved.Group);
    Equal(0, saved.Weft.Count);
    Equal(0, saved.Beams.Count);
    saved.KnitUnderYarnId = null;
    try
    {
        db.Production.Save(saved, 1);
        throw new InvalidOperationException("Knit analysis without yarn was accepted.");
    }
    catch (ArgumentException) { }
    definition.KnittedGsm = 150;
    try
    {
        db.Analysis.ChangeProductionCatalog(product, definition);
        throw new Exception("Knit nominal weight was updated without a new code.");
    }
    catch (InvalidOperationException) { }
    definition.Code = "KNIT-150";
    definition.KnitFinishedWidthCm = 160m;
    definition.KnitMetersPerKg = 4.2m;
    Equal<decimal?>(150, db.Analysis.GetById(db.Analysis.Save(definition))!.KnittedGsm);
});

Run("unfinished production is isolated per user and cleared only by a matching completed save", db =>
{
    var input = SampleProduction(1, 1);
    var checkpoint = new ProductionUnfinishedAnalysis("initial", new() { PickExtraCm = 17.5m }, null,
        new() { ["Input.ReedCm"] = [""] }, []);
    db.Production.KeepUnfinished(1, null, checkpoint);
    Equal(17.5m, db.Production.Unfinished(1)!.Input.PickExtraCm);
    Equal("", db.Production.Unfinished(1)!.Fields["Input.ReedCm"][0]);
    Equal<ProductionUnfinishedAnalysis?>(null, db.Production.Unfinished(2));
    try
    {
        db.Production.Save(input, 1);
        throw new Exception("A new analysis bypassed the unfinished record.");
    }
    catch (InvalidOperationException) { }
    var next = checkpoint with { Token = "updated" };
    db.Production.KeepUnfinished(1, checkpoint.Token, next);
    try
    {
        db.Production.KeepUnfinished(1, checkpoint.Token, checkpoint);
        throw new Exception("A stale tab overwrote the unfinished record.");
    }
    catch (InvalidOperationException) { }
    Equal(next.Token, db.Production.Unfinished(1)!.Token);
    db.Production.Save(input, 1, unfinishedToken: next.Token);
    Equal<ProductionUnfinishedAnalysis?>(null, db.Production.Unfinished(1));
});

Run("latest saved analysis, selected version and protected deletion", db =>
{
    var first = SampleProduction(1, 1);
    first.Code = "FIRST-ANALYSIS";
    var firstId = db.Production.Save(first, 1);
    var second = SampleProduction(1, 1);
    second.Code = "SECOND-ANALYSIS";
    var secondId = db.Production.Save(second, 1);
    Equal<(int, int)?>((secondId, 1), db.Production.LatestWorkbenchVersion(1, false));
    db.Production.Save(db.Production.Load(firstId)!, 1);
    Equal<(int, int)?>((firstId, 2), db.Production.LatestWorkbenchVersion(1, false));
    Equal(false, db.Production.QueryWorkbench(new()).Items.Single(r => r.DraftId == firstId && r.Version == 1).IsLatest);
    try
    {
        db.Production.DeleteWorkbenchVersion(firstId, 1);
        throw new InvalidOperationException("An earlier version was deleted.");
    }
    catch (ArgumentException) { }
    db.Production.DeleteWorkbenchVersion(firstId, 2);
    Equal(1, db.Production.Load(firstId)!.BaseVersion);
    db.Production.DeleteWorkbenchVersion(secondId, 1);
    Equal<ProductionAnalysisInput?>(null, db.Production.Load(secondId));
    Equal(firstId, db.Production.QueryWorkbench(new()).Items.Single().DraftId);
});

Run("production analysis copy retains destination identity and weave order", db =>
{
    var yarn = db.Materials.Add(new() { Name = "Copy yarn", Kind = "نخ", Unit = "ریال",
        MeasurementUnit = "کیلوگرم", Yarn = new()
        {
            Code = "COPY-YARN", ShortName = "Copy yarn", Count = 30, CountSystem = YarnCountSystem.Ne, Plies = 1
        } });
    var source = SampleProduction(-yarn, -yarn);
    source.Code = "COPY-SOURCE";
    source.WeftPerCm = 10;
    source.WeftPickCount = 4;
    Equal(0, ProductionEstimator.Calculate(source, db.Production.Yarns()).Errors.Count);
    var id = db.Production.Save(source, 1);
    db.Production.Save(db.Production.Load(id)!, 1);

    var match = db.Production.CopySources(new() { Search = "COPY-SOURCE" }, 42, false, false).Items.Single();
    Equal(id, match.Draft);
    Equal(2, match.Version);
    var destination = new ProductionAnalysisInput { ExistingProductId = 42, Code = "COPY-TARGET", Description = "Destination" };
    Equal(true, ProductionAnalysisRepository.CopySpecifications(destination, db.Production.Load(match.Draft, match.Version)!));
    Equal<int?>(42, destination.ExistingProductId);
    Equal("COPY-TARGET", destination.Code);
    Equal("Destination", destination.Description);
    Equal(10m, destination.WeftPerCm);
    Equal(160m, destination.ReedCm);
    Equal(4, destination.StartPick);
    Equal(2, destination.Beams.Count);
    Equal("2,1,1", string.Join(",", destination.Weft.Select(step => step.Repeat)));
    Equal<int?>(null, destination.DraftProductId);
    destination.WeftPerCm = 12;
    Equal("2,1,1", string.Join(",", destination.Weft.Select(step => step.Repeat)));
});

Run("temporary fabric photos are required and retained across versions", db =>
{
    var input = SampleProduction(1, 1);
    input.Code = "TEMPORARY-FABRIC";
    input.TemporaryCode = true;
    input.TemporaryDesigner = "Designer";
    input.TemporaryDescription = "Fabric description";
    try
    {
        db.Production.Save(input, 1);
        throw new InvalidOperationException("Temporary analysis was saved without a photo.");
    }
    catch (ArgumentException) { }

    byte[] image = Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL5UAAAAASUVORK5CYII=");
    var id = db.Production.Save(input, 1, [(image, "image/png"), (image, "image/png")]);
    var saved = db.Production.Load(id)!;
    Equal("Designer", saved.TemporaryDesigner);
    Equal("Fabric description", saved.TemporaryDescription);
    Equal(id, db.Production.TemporaryPricingProducts("TEMPORARY").Single().DraftId);
    Equal<int?>(null, db.Production.TemporaryPricingVersion(id)!.Input.ExistingProductId);
    db.SetMaterial("Temporary pricing fee", 1000);
    var fee = db.Materials.GetAll().Single(item => item.Name == "Temporary pricing fee");
    Equal(true, db.Production.SaveTemporaryPricing(id, 1, [new("weaving-fee", null, fee.Id, fee.Name, 9m, "")]));
    var photos = db.Production.PhotoIds(id, 1);
    Equal(2, photos.Count);
    var photo = db.Production.ReadPhoto(id, 1, photos[0])!.Value;
    Equal("image/png", photo.ContentType);
    Equal(true, image.SequenceEqual(photo.Content));
    db.Production.Save(saved, 1);
    Equal(false, db.Production.SaveTemporaryPricing(id, 1, []));
    Equal(2, db.Production.TemporaryPricingVersion(id)!.Version);
    Equal(true, db.Production.SaveTemporaryPricing(id, 2, []));
    Equal(0, db.Analysis.GetAll("TEMPORARY-FABRIC").Count);
    Equal(true, photos.SequenceEqual(db.Production.PhotoIds(id, 2)));

    var official = SampleProduction(1, 1);
    official.Code = "OFFICIAL-FABRIC";
    var officialId = db.Production.Save(official, 1);
    Equal(0, db.Production.PhotoIds(officialId, 1).Count);
    Equal(true, db.Production.ReadPhoto(officialId, 1, photos[0]) is null);
});

Run("weft feed allocation, weighing and immutable verification history", TrialWeighingRegression);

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

Run("temporary pricing rounds displayed grams without changing priced consumption", db =>
{
    db.Materials.Add(new() { Name = "Weight QA", Kind = "نخ", MeasurementUnit = MeasurementUnitCatalog.Kilogram,
        Price = 100000m, RialPrice = 100000m, Unit = "ریال" });
    db.Materials.Add(new() { Name = "Length QA", Kind = "خدمت", MeasurementUnit = MeasurementUnitCatalog.Meter,
        Price = 1000m, RialPrice = 1000m, Unit = "ریال" });
    var id = db.AddRecipe("P0-GRAMS", "Weight QA", quantity: 0.1495m);
    db.AddComponent(id, "Length QA", 1.25m);
    var temporary = db.TemporaryPrice("P0-GRAMS");
    IsResult<PageResult>(temporary.OnGet());
    var weight = temporary.Lines.Single(row => row.MaterialName == "Weight QA");
    Equal("گرم", weight.QuantityUnit);
    Equal(150m, weight.DisplayQuantity);
    Equal(0.1495m, weight.Quantity);
    var length = temporary.Lines.Single(row => row.MaterialName == "Length QA");
    Equal(1.25m, length.DisplayQuantity);
});

Run("updating the shared dollar rate preserves settings and converts temporary-price units to hundreds of toman", db =>
{
    db.Settings.Update(new() { CompanyName = "Company QA", DollarRate = 260000m,
        DollarIncreasePercent = 1m, PriceChangeConfirmationThresholdPercent = 17m });
    db.Materials.Add(new() { Name = "Dollar yarn QA", Kind = "نخ", MeasurementUnit = MeasurementUnitCatalog.Kilogram,
        Price = 5.5m, RialPrice = 1430000m, Unit = "دلار" });
    db.AddRecipe("P0-DOLLAR", "Dollar yarn QA", quantity: 0.15m);

    db.Settings.UpdateDollarRate(269801m, db.Materials);

    var settings = db.Settings.Get();
    Equal(269801m, settings.DollarRate);
    Equal(272499.01m, settings.EffectiveDollarRate);
    Equal(DateTime.UtcNow.Date, settings.DollarUpdatedAt.ToUniversalTime().Date);
    Equal("Company QA", settings.CompanyName);
    Equal(17m, settings.PriceChangeConfirmationThresholdPercent);
    var material = db.Materials.GetAll().Single(row => row.Name == "Dollar yarn QA");
    Equal(5.5m, material.Price);
    Equal(1498745m, material.RialPrice);
    var temporary = db.TemporaryPrice("P0-DOLLAR");
    IsResult<PageResult>(temporary.OnGet());
    Equal(1498700m, temporary.Lines.Single().EditableUnitPrice);
    Equal(5.5m, temporary.Lines.Single().SourceDollarPrice!.Value);
    Equal(true, db.Pricing.Calculate("P0-DOLLAR").UsesDollarRate);
    Equal(true, db.Report("P0-DOLLAR").UsesDollarRate);
    Equal(true, temporary.IsDollarUpdatedToday);
    Equal(true, temporary.ProductName is null);
    settings.DollarRefreshDays = 7;
    settings.DollarUpdatedAt = DateTime.Today.AddDays(-1).AddHours(23).ToUniversalTime();
    Equal(false, PriceFreshnessService.IsDollarCurrentToday(settings, DateTime.Today));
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
    Equal(true, calculation.UsesDollarRate);
    Equal(2, calculation.Lines.Count(line => line.UsesDollarRate));
    Equal(false, calculation.Lines.Single(line => line.MaterialName == "حمل داخلی کانتینر").UsesDollarRate);
    Equal(11250m, calculation.Summary.CashCost);
    Equal(12375m, calculation.Summary.CashFinal);
});

Run("missing material is listed and the currently calculated partial price is preserved", db =>
{
    db.SetMaterial("available yarn", 700);
    var id = db.AddRecipe("P0-MISSING", "available yarn");
    db.AddComponent(id, "unlisted yarn");

    var calculation = db.Pricing.Calculate("P0-MISSING");
    Equal(false, calculation.UsesDollarRate);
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
    Equal(59.1484m, estimate.YarnGramsWithWastePerMeter);
    var report = new ProductionWeightReport(estimate with
    {
        Lines =
        [
            new("Upper", 1, 1, 1, 30.4m, 1.4m),
            new("Upper", 2, 1, 1, 21.5m, 0.8m),
            new("Lower", 2, 1, 1, 39.7m, 2.6m),
            new("Weft", 1, 1, 1, 24.6m, 3.5m),
            new("Weft", 1, 1, 1, 30.6m, 3.4m)
        ]
    });
    Equal(new ProductionWeightAmount("۵۲", "۲", "۵۴"), report.Beams["Upper"]);
    Equal(new ProductionWeightAmount("۴۰", "۳", "۴۳"), report.Beams["Lower"]);
    Equal(new ProductionWeightAmount("۹۲", "۵", "۹۷"), report.Warp);
    Equal(new ProductionWeightAmount("۲۵", "۴", "۲۹"), report.WeftRows[0]);
    Equal(new ProductionWeightAmount("۳۱", "۳", "۳۴"), report.WeftRows[1]);
    Equal(new ProductionWeightAmount("۵۶", "۷", "۶۳"), report.Weft);
    Equal(new ProductionWeightAmount("۱۴۸", "۱۲", "۱۶۰"), report.Total);
    Equal<decimal?>(null, estimate.FinishedGsm);
    draft.FinishedWidthCm = 140;
    draft.WeftStageCount = draft.Weft.Count;
    draft.Beams[0].PatternStageCount = draft.Beams[0].Steps.Count;
    var finished = ProductionEstimator.Calculate(draft, yarns).Estimate!;
    Equal<decimal?>(estimate.GramsPerMeter / 1.4m, finished.FinishedGsm);
    Equal(estimate.GramsPerMeter, finished.GramsPerMeter);
    draft.WeftStageCount++;
    Equal(true, ProductionEstimator.Calculate(draft, yarns).Errors.ContainsKey("Input.WeftStageCount"));
    draft.WeftStageCount--;
    draft.ReedCm = 165;
    draft.RawWidthCm = 150;
    draft.PickExtraCm = 15;
    draft.UseSuggestedWeftWaste = true;
    var suggested = ProductionEstimator.Calculate(draft, yarns).Estimate!;
    Equal(180m, suggested.PickLengthCm);
    Equal(8.333m, ProductionEstimator.EffectiveWeftWastePercent(draft));
    var weft = suggested.Lines.First(line => line.Field == "Weft");
    Equal(3.3m, weft.Meters);
    Equal(0.003m, decimal.Round(weft.PlannedWasteGrams, 9));
    Equal(0.036m, decimal.Round(weft.Grams + weft.PlannedWasteGrams, 9));
    draft.UseSuggestedWeftWaste = false;
    draft.WeftWastePercent = 7;
    var manual = ProductionEstimator.Calculate(draft, yarns).Estimate!.Lines.First(line => line.Field == "Weft");
    Equal(3.6m, manual.Meters);
    Equal(manual.Grams * 0.07m, manual.PlannedWasteGrams);
    draft.RawWidthCm = 149.99m;
    Equal(true, ProductionEstimator.Calculate(draft, yarns).Errors.ContainsKey("Input.RawWidthCm"));
    draft.RawWidthCm = 150;
    draft.CycleCapacity = 3;
    Equal(false, ProductionEstimator.Calculate(draft, yarns).Errors.ContainsKey("Input.Weft"));
});

Run("weft rows must fill exactly the selected cycle within machine capacity", db =>
{
    var input = SampleProduction(1, 1);
    var yarns = new Dictionary<int, ProductionYarn>
    {
        [1] = new(1, 1, "Test yarn", "filament", YarnCountSystem.Tex, 10, 1, false)
    };
    input.StartPick = 1;

    void CheckCycle(int total, bool accepted, params int[] repeats)
    {
        input.WeftPickCount = total;
        input.WeftStageCount = repeats.Length;
        input.Weft = repeats.Select(repeat => new ProductionWeftInput { YarnId = 1, Repeat = repeat }).ToList();
        var calculation = ProductionEstimator.Calculate(input, yarns);
        Equal(accepted, !calculation.Errors.ContainsKey("Input.WeftPickCount"));
    }

    CheckCycle(3, true, 1, 2);
    CheckCycle(3, true, 1, 1, 1);
    CheckCycle(3, false, 1, 1);
    CheckCycle(4, false, 1, 1, 4);
    CheckCycle(6, true, 1, 1, 4);
    CheckCycle(8, true, 1, 1, 1, 1, 1, 1, 1, 1);
    CheckCycle(8, false, 2, 1, 1, 1, 1, 1, 1, 1);
    CheckCycle(8, true, 2, 1, 1, 1, 1, 1, 1);
    CheckCycle(8, false, 2, 2, 1, 1, 1, 1, 1);
    CheckCycle(8, true, 1, 3, 1, 1, 1, 1);
    CheckCycle(8, true, 2, 2, 1, 1, 1, 1);
    CheckCycle(8, false, 4, 1, 1, 1, 1, 1);
    CheckCycle(9, true, 3, 2, 1, 1, 1, 1);
    CheckCycle(40, true, 18, 12, 10);
    CheckCycle(30, true, 18, 12);

    var machineYarns = Enumerable.Range(1, 9).ToDictionary(id => id,
        id => new ProductionYarn(id, id, "Yarn " + id, "filament", YarnCountSystem.Tex, 10, 1, false));
    input.Weft = machineYarns.Keys.Select(id => new ProductionWeftInput { YarnId = id, Repeat = 2 }).ToList();
    input.WeftPickCount = 18;
    input.WeftStageCount = 9;
    Equal(true, ProductionEstimator.Calculate(input, machineYarns).Errors.ContainsKey("Input.Weft"));
    input.Weft[^1].YarnId = 1;
    Equal(true, ProductionEstimator.Calculate(input, machineYarns).Estimate is not null);
    CheckCycle(30, false, 18, 11);

    try { db.Production.Save(input, 1); }
    catch (ArgumentException) when (ProductionEstimator.WeftPickCountError(input) is not null)
    {
        Equal(0, db.Production.Drafts().Count);
        return;
    }
    throw new InvalidOperationException("The repository accepted an invalid cycle.");
});

Run("variable density uses a shared yarn list and complete cycles in every zone", db =>
{
    Equal(10, db.Settings.GetWeftDensityTolerance());
    db.Settings.SetWeftDensityTolerance(15);
    Equal(false, db.Settings.GetRequireEnteredWeftCycle());
    Equal(false, db.Settings.GetRequireFixedPlanPicks());
    db.Settings.SetWeftCycleSettings(8, true);
    Equal(true, db.Settings.GetRequireEnteredWeftCycle());
    db.Settings.SetWeftCycleSettings(8, null, true);
    Equal(true, db.Settings.GetRequireFixedPlanPicks());
    Equal(true, db.Settings.GetRequireEnteredWeftCycle());
    db.Settings.SetWeftCycleSettings(8, null, false);
    Equal(false, db.Settings.GetRequireFixedPlanPicks());
    Equal(15, db.Settings.GetWeftDensityTolerance());
    var design = new FabricWeftDesign(null, 4000, [new(1000, 20), new(1000, 30), new(1000, 40), new(1000, 50)]);
    Equal<string?>(null, design.ValidationError());
    Equal(false, (design with { TotalPicks = 4001 }).ValidationError() is null);
    var fiveZones = new FabricWeftDesign(null, 5000, Enumerable.Repeat(new FabricWeftZone(1000, 20), 5).ToArray());
    Equal<string?>(null, fiveZones.ValidationError());
    var sixZones = fiveZones with { TotalPicks = 6000, Zones = [.. fiveZones.Zones, new(1000, 20)] };
    Equal("هر طرح تراکم متغیر حداکثر ۵ زون دارد.", sixZones.ValidationError());
    var product = db.Analysis.Save(new() { Code = "VARIABLE-QA", Name = "Variable density", ProductType = ProductType.WeavingAndFinishing,
        MeasurementUnit = MeasurementUnitCatalog.Kilogram, WeftDesign = design });
    Equal<int?>(4000, db.Analysis.GetById(product)!.WeftDesign!.TotalPicks);
    db.Production.Drafts();
    Equal(4, db.Analysis.QueryFabricCatalog(new(Search: "VARIABLE-QA")).Items.Single().WeftDesign!.Zones.Count);

    var input = SampleProduction(1, 1);
    var yarns = Enumerable.Range(1, 9).ToDictionary(id => id,
        id => new ProductionYarn(id, id, "Yarn " + id, "filament", YarnCountSystem.Tex, 10, 1, false));
    input.WeftDesign = design;
    input.WeftZones = design.Zones.Select(zone => new FabricWeftZoneInput { Density = zone.Density }).ToList();
    input.WeftStageCount = 2;
    input.Weft =
    [
        new() { YarnId = 1, ZoneRepeats = [2, null, 2, null] },
        new() { YarnId = 2, ZoneRepeats = [2, 1, null, 1] }
    ];
    input.RequireEnteredWeftCycle = true;
    Equal(true, ProductionEstimator.Calculate(input, yarns).Errors.ContainsKey("Input.WeftZones[0].CyclePicks"));
    for (var index = 0; index < input.WeftZones.Count; index++)
        input.WeftZones[index].CyclePicks = input.Weft.Sum(step => step.ZoneRepeats[index] ?? 0);
    Equal(true, ProductionEstimator.Calculate(input, yarns).Estimate is not null);
    input.WeftZones[0].CyclePicks = 5;
    Equal(true, ProductionEstimator.Calculate(input, yarns).Errors.ContainsKey("Input.WeftZones[0].CyclePicks"));
    input.RequireEnteredWeftCycle = false;
    input.WeftZones.ForEach(zone => zone.CyclePicks = null);
    var estimate = ProductionEstimator.Calculate(input, yarns).Estimate!;
    var length = 50m + 1000m / 30 + 25m + 20m;
    Equal(length, estimate.WeftPattern!.LengthCm);
    Equal(4000m / length, estimate.WeftPattern.EffectiveDensity);
    var zones = estimate.WeftZoneUsages!;
    Equal(250, zones[0].CompleteCycles);
    Equal(1000, zones[1].CompleteCycles);
    Equal(500, zones[0].Yarns[0]!.Picks);
    Equal(1000, zones[2].Yarns[0]!.Picks);
    Equal<ProductionWeftZoneYarnUsage?>(null, zones[1].Yarns[0]);
    Equal(8.5m, decimal.Round(zones[0].Yarns[0]!.Grams, 6));
    Equal(17m, decimal.Round(zones[2].Yarns[0]!.Grams, 6));
    var totalsByYarn = estimate.Lines.Where(line => line.Field == "Weft").ToArray();
    for (var index = 0; index < totalsByYarn.Length; index++)
    {
        var zoneTotal = zones.Sum(zone => zone.Yarns[index]?.Grams ?? 0);
        Equal(true, Math.Abs(zoneTotal * estimate.WeftPattern.RepetitionsPerMeter - totalsByYarn[index].Grams) < 0.000001m);
    }
    var weights = new ProductionWeightReport(estimate);
    Equal("۸٫۵", weights.ZoneWeftRows![0][0]!.Net);
    Equal<ProductionWeightAmount?>(null, weights.ZoneWeftRows![1][0]);
    var weftLines = estimate.Lines.Where(line => line.Field == "Weft").ToArray();
    Equal(true, Math.Abs(1500 * (100m / length) * 1.7m - weftLines[0].Meters) < 0.000001m);
    Equal(true, Math.Abs(2500 * (100m / length) * 1.7m - weftLines[1].Meters) < 0.000001m);

    input.Weft[1].ZoneRepeats[0] = 1;
    var bad = ProductionEstimator.Calculate(input, yarns);
    Equal(true, bad.Errors["Input.WeftZones[0].Picks"].Contains("باقی‌مانده: 1"));
    Equal<ProductionEstimate?>(null, bad.Estimate);
    input.Weft[1].ZoneRepeats[0] = 2;
    foreach (var difference in new[] { -1, 1 })
    {
        input.WeftDesign = design with { Zones = [new(1000 + difference, 20), new(1000 - difference, 30), new(1000, 40), new(1000, 50)] };
        Equal(true, ProductionEstimator.Calculate(input, yarns).Errors.ContainsKey("Input.WeftZones[0].Picks"));
    }
    input.WeftDesign = design;
    input.WeftZones[0].Density = 22;
    Equal(true, ProductionEstimator.Calculate(input, yarns).Estimate is not null);
    input.WeftZones[0].Density = 22.01m;
    Equal(true, ProductionEstimator.Calculate(input, yarns).Errors.ContainsKey("Input.WeftZones[0].Density"));
    input.WeftZones[0].Density = 20;
    input.Weft[1].YarnId = 1;
    Equal(true, ProductionEstimator.Calculate(input, yarns).Errors.ContainsKey("Input.Weft[1].YarnId"));
    input.Weft[1].YarnId = 2;
    for (var id = 3; id <= 9; id++) input.Weft.Add(new() { YarnId = id, ZoneRepeats = [1, null, null, null] });
    input.WeftStageCount = 9;
    Equal(true, ProductionEstimator.Calculate(input, yarns).Errors.ContainsKey("Input.WeftStageCount"));
});

Run("weft repeats distribute a fixed density and denier uses total warp ends", db =>
{
    var input = SampleProduction(1, 1);
    input.WeftPerCm = 35;
    input.StartPick = 1;
    input.Beams = [new() { Ends = 1100, YarnTypes = 1, Steps = [new() { YarnId = 1 }] }];
    input.Weft = [new() { YarnId = 1, Repeat = 1 }, new() { YarnId = 1, Repeat = 2 }];
    var yarns = new Dictionary<int, ProductionYarn>
    {
        [1] = new(1, 1, "105 denier", "filament", YarnCountSystem.Denier, 105, 1, false)
    };
    var estimate = ProductionEstimator.Calculate(input, yarns).Estimate!;
    Equal(12.833333m, decimal.Round(estimate.Lines[0].Grams, 6));
    Equal("1167,2333", string.Join(",", estimate.Lines.Skip(1).Select(line => line.Count)));
    input.WeftPlanPickCount = 800;
    var mismatched = ProductionEstimator.Calculate(input, yarns);
    Equal(true, mismatched.Errors.ContainsKey("Input.WeftPlanPickCount"));
    Equal<ProductionEstimate?>(null, mismatched.Estimate);
    var preview = ProductionEstimator.Calculate(input, yarns, preview: true);
    Equal(mismatched.Errors["Input.WeftPlanPickCount"], preview.Errors["Input.WeftPlanPickCount"]);
    Equal(estimate.GramsPerMeter, preview.Estimate!.GramsPerMeter);
    Equal(estimate.PlannedWasteGrams, preview.Estimate.PlannedWasteGrams);
    Equal(estimate.Lines.Count, preview.Estimate.Lines.Count);
    input.WeftDesign = new FabricWeftDesign(35, null, []);
    input.WeftPerCm = 15;
    var densityPreview = ProductionEstimator.Calculate(input, yarns, preview: true);
    Equal(true, densityPreview.Errors.ContainsKey("Input.WeftPerCm"));
    Equal(1500, densityPreview.Estimate!.Lines.Skip(1).Sum(line => line.Count));
    Equal<ProductionEstimate?>(null, ProductionEstimator.Calculate(input, yarns).Estimate);
    input.Beams[0].Ends = null;
    input.Weft[0].YarnId = null;
    var partial = ProductionEstimator.CalculatePartial(input, yarns)!;
    Equal(true, partial.IsPartial);
    Equal<int?>(1, partial.Lines.Single().RowIndex);
    Equal(1000, partial.Lines.Single().Count);
    input.Weft[0].YarnId = 1;
    input.Beams[0].Ends = 1100;
    input.WeftPerCm = 35;
    input.WeftPlanPickCount = 801;
    Equal<string?>(null, ProductionEstimator.WeftPlanPickCountError(input));
    input.Weft = [new() { YarnId = 1, Repeat = 1 }, new() { YarnId = 1, Repeat = 1 }, new() { YarnId = 1, Repeat = 1 }];
    Equal(3500, ProductionEstimator.Calculate(input, yarns).Estimate!.Lines.Skip(1).Sum(line => line.Count));
});

Run("production ISO date parsing and legacy double conversion recovery", db =>
{
    var original = new DateOnly(2026, 11, 29);
    Equal(true, ProductionAnalysisDateBinder.TryParseIso("2026-11-29", out var parsed));
    Equal(original, parsed);
    Equal(false, ProductionAnalysisDateBinder.TryParseIso("۱۴۰۵/۰۹/۰۸", out _));
    Equal<DateOnly?>(original, ProductionAnalysisDateBinder.RestoreLegacy(new DateOnly(2648, 2, 18), original));
    Equal<DateOnly?>(original, ProductionAnalysisDateBinder.RestoreLegacy(original, original));
    Equal<DateOnly?>(new DateOnly(2651, 2, 18), ProductionAnalysisDateBinder.RestoreLegacy(new DateOnly(2651, 2, 18), original));
});

Run("production review rejects implausible weights and learns suggestions from comparable yarn history", db =>
{
    var yarns = new Dictionary<int, ProductionYarn>
    {
        [1] = new(1, 10, "Chenille", "yarn", YarnCountSystem.Nm, 2, 1, false)
    };
    var input = SampleProduction(1, 1);
    input.ExistingProductId = 99;
    ProductionEstimate Estimate(decimal fabric, decimal warp, decimal weft, decimal waste = 0) =>
        new(10, 170, fabric, 100, waste,
            [new("Upper", 1, 1, 500, warp, 0), new("Weft", 1, 1, 500, weft, waste)]);
    var warning = ProductionAnalysisQuality.Review(input, Estimate(1001, 500, 501), yarns, []);
    Equal(false, warning.Blocked);
    Equal(1, warning.Issues.Count);
    Equal(true, ProductionAnalysisQuality.Review(input, Estimate(1200, 600, 600), yarns, []).Blocked);
    Equal(true, ProductionAnalysisQuality.Review(input, Estimate(1100, 600, 500, 150), yarns, []).Blocked);
    Equal(true, ProductionAnalysisQuality.Review(input, Estimate(18, 8, 10), yarns, []).Blocked);
    Equal(false, ProductionAnalysisQuality.CanLearnFrom(Estimate(4258, 1000, 3258)));

    ProductionHistorySample Sample(int id, decimal length, decimal warp, decimal weft)
    {
        var saved = SampleProduction(1, 1);
        saved.WarpExtraPercent = length;
        saved.PickExtraCm = length + 5;
        return new(id, id, saved, Estimate(warp + weft, warp, weft));
    }

    var history = new[] { Sample(1, 5, 110, 200), Sample(2, 10, 120, 240), Sample(3, 15, 130, 260), Sample(99, 70, 600, 10) };
    var normal = ProductionAnalysisQuality.Review(input, Estimate(370, 120, 250), yarns, history);
    Equal(false, normal.Blocked);
    Equal(new ProductionLengthSuggestion(10, 3), normal.WarpExtra);
    Equal(new ProductionLengthSuggestion(15, 3), normal.PickExtra);
    Equal(true, ProductionAnalysisQuality.Review(input, Estimate(530, 120, 410), yarns, history).Blocked);
    Equal(true, ProductionAnalysisQuality.Review(input, Estimate(200, 120, 80), yarns, history).Blocked);
    Equal<ProductionLengthSuggestion?>(null, ProductionAnalysisQuality.Review(input, null, yarns, [history[0], history[1]]).PickExtra);
});

Run("variable density low weft uses a configurable confirmation without weakening fixed-density checks", db =>
{
    var yarns = new Dictionary<int, ProductionYarn>
    {
        [1] = new(1, 10, "Warp", "yarn", YarnCountSystem.Nm, 2, 1, false),
        [2] = new(2, 20, "Weft", "yarn", YarnCountSystem.Nm, 2, 1, false)
    };
    var input = SampleProduction(1, 2);
    var warp = new ProductionEstimateLine("Single", 1, 1, 100, 150, 0);
    var weft = new ProductionEstimateLine("Weft", 2, 1, 100, 20, 0);
    ProductionEstimate Estimate(ProductionEstimateLine weftLine) =>
        new(10, 170, warp.Grams + weftLine.Grams, 100, 0, [warp, weftLine]);

    var fixedReview = ProductionAnalysisQuality.Review(input, Estimate(weft with { Grams = 15 }), yarns, []);
    Equal(true, fixedReview.Blocked);
    Equal<string?>(null, fixedReview.LowWeftConfirmation);
    input.WeftDesign = new(null, 800, [new(800, 30)]);
    var variableReview = ProductionAnalysisQuality.Review(input, Estimate(weft), yarns, []);
    Equal(false, variableReview.Blocked);
    Equal(true, variableReview.LowWeftConfirmation is not null);
    var issue = variableReview.Issues.Single();
    Equal(true, issue.ConfirmLowWeft && issue.Affects(weft));
    Equal(false, issue.Affects(warp));
    var smaller = ProductionAnalysisQuality.Review(input, Estimate(weft with { Grams = 15 }), yarns, []);
    Equal(false, smaller.Blocked);
    Equal(false, smaller.LowWeftConfirmation == variableReview.LowWeftConfirmation);
    Equal(20, db.Settings.GetLowWeftWarningGrams());
    Equal(20, db.Settings.GetFixedYarnMinimumGrams());
    db.Settings.UpdateProductionLimits(2, 3, 10, fixedYarnMinimumGrams: 12);
    Equal(12, db.Settings.GetFixedYarnMinimumGrams());
    input.WeftDesign = null;
    Equal(false, ProductionAnalysisQuality.Review(input, Estimate(weft with { Grams = 15 }), yarns, [],
        fixedYarnMinimumGrams: db.Settings.GetFixedYarnMinimumGrams()).Blocked);
    Equal(true, ProductionAnalysisQuality.Review(input, Estimate(weft with { Grams = 11 }), yarns, [],
        fixedYarnMinimumGrams: db.Settings.GetFixedYarnMinimumGrams()).Blocked);
    input.WeftDesign = new(null, 800, [new(800, 30)]);
    foreach (var grams in new[] { 3, 5 })
    {
        var low = ProductionAnalysisQuality.Review(input, Estimate(weft with { Grams = grams }), yarns, [],
            lowWeftWarningGrams: db.Settings.GetLowWeftWarningGrams());
        Equal(false, low.Blocked);
        Equal(true, low.LowWeftConfirmation is not null);
    }
    Equal(10, db.Settings.GetLowWeftWarningGrams());
    Equal<string?>(null, ProductionAnalysisQuality.Review(input, Estimate(weft with { Grams = 15 }), yarns, [],
        lowWeftWarningGrams: db.Settings.GetLowWeftWarningGrams()).LowWeftConfirmation);
    Equal<string?>(null, ProductionAnalysisQuality.Review(input, Estimate(weft with { Grams = 1 }), yarns, [],
        lowWeftWarningGrams: 0).LowWeftConfirmation);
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
    var firstWithSelection = db.Production.FindYarnChoices(null, 0, -material.Id);
    var nextWithSelection = db.Production.FindYarnChoices(null, 30, -material.Id);
    Equal(-material.Id, firstWithSelection.Items[0].Id);
    Equal(32, firstWithSelection.Items.Concat(nextWithSelection.Items).Select(row => row.Id).Distinct().Count());
    var search = db.Production.FindYarnChoices($"yarn {material.Id.ToString().Replace('3', '۳').Replace('2', '۲')} Catalog", 0);
    var choice = search.Items.Single(row => row.MaterialId == material.Id);
    Equal(-material.Id, choice.Id);
    var draft = SampleProduction(choice.Id, choice.Id);
    var id = db.Production.Save(draft, 1);
    Equal(choice.Id, db.Production.Load(id)!.Beams[0].Steps[0].YarnId!.Value);
    Equal(choice.Id, db.Production.Load(id)!.Weft[0].YarnId!.Value);
    Equal(true, ProductionEstimator.Calculate(draft, db.Production.Yarns()).Errors["Input.Weft[0].YarnId"].Contains("تأیید"));
    db.SetMaterial("کروچت نایس نمره 2 خام چینی", 100);
    db.SetMaterial("کروچت نایس نمره 2/4 خام چینی", 100);
    db.SetMaterial("کروچت نایس نمره 12/4 خام چینی", 100);
    db.SetMaterial("کروچت نایس نمره 2 خام چینی بسته 4", 100);
    foreach (var query in new[] { "2/4", "نا کر ۲ / ۴", "٢٫٤" })
        Equal("کروچت نایس نمره 2/4 خام چینی", db.Production.FindYarnChoices(query, 0).Items.Single().Name);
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
    Equal(true, db.Materials.UpdateYarnDefinition(first.Id, specification, "Forbidden historical rename"));
    Equal("کامل", row.Status);
    var needsReview = db.Materials.QueryYarnCatalog(new(Search: "LAME")).Items.Single();
    Equal("راستی‌آزمایی مصرف در آنالیز", needsReview.Status);
    var after = db.Materials.GetById(first.Id)!;
    Equal(priced.Name, after.Name);
    Equal(priced.Price, after.Price);
    Equal(priced.RialPrice, after.RialPrice);
    Equal(priced.LastEditedAt, after.LastEditedAt);
    Equal("YARN-X", db.Materials.YarnDefinitions()[first.Id].Code);
    Equal("Structured yarn", db.Materials.YarnDefinitions()[first.Id].ShortName);
    Equal("Checked textile construction", db.Materials.YarnDefinitions()[first.Id].Description);
    var generated = new CatalogYarnDefinition { ShortName = "Spun", Count = 30, CountSystem = YarnCountSystem.Ne,
        Plies = 2, GeneratedName = true };
    Equal("Spun 30 Ne 2 لا", generated.FullName);
    var generatedId = db.Materials.Add(new() { Name = generated.FullName, Kind = "نخ", Unit = "ریال",
        MeasurementUnit = "کیلوگرم", Price = 840, RialPrice = 840, Yarn = generated });
    generated.Count = 32;
    Equal(true, db.Materials.UpdateYarnDefinition(generatedId, generated));
    Equal("Spun 30 Ne 2 لا", db.Materials.GetById(generatedId)!.Name);
    Equal(true, db.Materials.UpdateYarnDefinition(generatedId, generated, "Spun 32 Ne Custom"));
    Equal("Spun 32 Ne Custom", db.Materials.GetById(generatedId)!.Name);
    Equal(840m, db.Materials.GetById(generatedId)!.RialPrice);
    Equal(generatedId, db.Production.FindYarnChoices("Spun 32 Ne Custom", 0).Items.Single().MaterialId);
    var yarns = db.Production.Yarns();
    Equal(true, yarns[-lame.Id].UnratedLame);
    Equal(true, yarns[-first.Id].SinglePlyCount);
    var draft = SampleProduction(-first.Id, -first.Id);
    var id = db.Production.Save(draft, 1);
    Equal(-first.Id, db.Production.Load(id)!.Weft[0].YarnId!.Value);
    Equal(1, db.Materials.Delete(first.Id));
    Equal(first.Id, db.Materials.GetById(first.Id)!.Id);
});

Run("metallic strip geometry and unrated lame estimates yield to measured consumption", db =>
{
    var strip = new CatalogYarnDefinition { ShortName = "Film", Kind = ProductionYarnKind.Metallic,
        Count = 23, CountSystem = YarnCountSystem.Micron, CutsPerInch = 69 };
    Equal(105.918m, strip.EquivalentDenier!.Value);
    Equal("Film 23 میکرون ۱/69 اینچ", strip.FullName);
    strip.Plies = 2;
    Equal("Film 23 میکرون ۱/69 اینچ", strip.FullName);
    strip.Count = CatalogYarnDefinition.MaxWireMicrons;
    Equal(true, strip.EquivalentDenier.HasValue);
    strip.Count = 1500;
    Equal<decimal?>(null, strip.EquivalentDenier);
    Equal(true, CatalogYarnDefinition.IsWireName("سیم نقره‌ای"));
    Equal(false, CatalogYarnDefinition.IsWireName("ایرتکسچره سفید"));
    Equal(false, CatalogYarnDefinition.IsWireName("سیمان"));
    strip.Count = 23;
    strip.CutsPerInch = 110;
    Equal(66.439m, decimal.Round(strip.EquivalentDenier!.Value, 3));
    strip.CutsPerInch = 100;
    Equal(73.083m, decimal.Round(strip.EquivalentDenier!.Value, 3));
    strip.CutsPerInch = null;
    Equal<decimal?>(null, strip.EquivalentDenier);

    var lameId = db.Materials.Add(new() { Name = "Composite Lame", Kind = "نخ", Unit = "ریال",
        MeasurementUnit = "کیلوگرم", Yarn = new() { ShortName = "Composite Lame", Kind = ProductionYarnKind.Lame } });
    var input = SampleProduction(-lameId, -lameId);
    var yarns = db.Production.Yarns();
    Equal<ProductionEstimate?>(null, ProductionEstimator.Calculate(input, yarns).Estimate);
    input.LameUsages[-lameId] = new() { EstimatedGrams = 40 };
    var estimate = ProductionEstimator.Calculate(input, yarns).Estimate!;
    Equal(40m, decimal.Round(estimate.GramsPerMeter, 6));
    Equal(true, estimate.NeedsConfirmation);
    var id = db.Production.Save(input, 1);
    Equal(true, db.Production.Drafts().Single().NeedsConfirmation);
    Equal<decimal?>(null, db.Production.Yarns()[-lameId].VerifiedGramsPerYarnMeter);

    input = db.Production.Load(id)!;
    input.LameUsages[-lameId].MeasuredGrams = 30;
    estimate = ProductionEstimator.Calculate(input, yarns).Estimate!;
    Equal(30m, decimal.Round(estimate.GramsPerMeter, 6));
    Equal(false, estimate.NeedsConfirmation);
    db.Production.Save(input, 1);
    Equal(false, db.Production.Drafts().Single().NeedsConfirmation);
    var verified = db.Production.Yarns()[-lameId];
    Equal(true, verified.VerifiedGramsPerYarnMeter > 0);

    var next = SampleProduction(-lameId, -lameId);
    next.WeftPerCm *= 2;
    estimate = ProductionEstimator.Calculate(next, db.Production.Yarns()).Estimate!;
    Equal(false, estimate.NeedsConfirmation);
    Equal(true, estimate.GramsPerMeter > 30);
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

Run("fabric catalog records and restores Tehran dates without changing the registration day", db =>
{
    var definition = new ProductRecipeInput { Code = "CATALOG-DATE", Name = "Fabric date", ProductType = ProductType.WeavingAndFinishing };
    var id = db.Analysis.Save(definition);
    var query = new FabricGridRequest { Search = "CATALOG-DATE" };
    var created = db.Analysis.QueryFabricCatalog(query).Items.Single();
    Equal(false, string.IsNullOrEmpty(created.CreatedOn));
    Equal(false, created.IsLegacy);
    Equal("", created.EditedOn);
    Equal(created.CreatedOn, created.LatestDate);

    definition.Id = id;
    definition.Name = "Edited fabric";
    db.Analysis.Save(definition);
    var sameDay = db.Analysis.QueryFabricCatalog(query).Items.Single();
    Equal(created.CreatedOn, sameDay.CreatedOn);
    Equal(sameDay.EditedOn, sameDay.LatestDate);

    using (var connection = new SqliteConnection("Data Source=" + db.DatabasePath))
    {
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            UPDATE ProductRecipes SET CatalogCreatedOn=NULL, CatalogEditedOn=NULL WHERE Id=$id;
            UPDATE AuditLogs SET ChangedAt='2024-03-19T21:15:00.0000000Z' WHERE Operation='ثبت' AND EntityId=$entity;
            UPDATE AuditLogs SET ChangedAt='2024-03-21T02:00:00.0000000Z' WHERE Operation='ویرایش' AND EntityId=$entity;
            """;
        command.Parameters.AddWithValue("$id", id);
        command.Parameters.AddWithValue("$entity", id.ToString());
        command.ExecuteNonQuery();
    }
    var environment = WebApplication.CreateBuilder(new WebApplicationOptions
    {
        ContentRootPath = Directory.GetParent(Path.GetDirectoryName(db.DatabasePath)!)!.FullName
    }).Environment;
    var reopened = new AnalysisRepository(environment, db.Audit, db.Materials);
    var restored = reopened.QueryFabricCatalog(new() { Search = "1403/01/02", SearchMode = "exact" }).Items.Single();
    Equal("1403/01/01", restored.CreatedOn);
    Equal(true, restored.IsLegacy);
    Equal("1403/01/02", restored.EditedOn);
    Equal("1403/01/02", restored.LatestDate);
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
        ["type"] = new(["string:لمینتی رنگی"], "include", null),
        ["group"] = new(null, null, new("and", new("equals", "grid-group"), null))
    };
    Equal(newer, db.Analysis.QueryFabricCatalog(new(Filters: filters)).Items.Single().Id);
    filters["type"] = new(["string:لمینتی رنگی"], "exclude", null);
    Equal(older, db.Analysis.QueryFabricCatalog(new(Filters: filters)).Items.Single().Id);
    filters["type"] = new([], "include", null);
    Equal(0, db.Analysis.QueryFabricCatalog(new(Filters: filters)).Total);
    var choices = db.Analysis.QueryFabricCatalog(new(Filters: filters, OptionsColumn: "type", OptionsSearch: "استر"));
    Equal("آستری رنگی", choices.FilterValues!.Single());
    Equal(older, db.Analysis.QueryFabricCatalog(new(Filters: new() {
        ["status"] = new(["string:نیمه‌آماده"], "include", null)
    })).Items.Single().Id);
    Equal("لمینتی", db.Analysis.QueryFabricCatalog(new(FocusId: newer, PageSize: 1)).Items.Single().StatusLabel);
    var dyed = db.Analysis.Save(new() { Code = "GRID-DYED", Name = "پارچه رنگرزی", ProductType = ProductType.Dyeing });
    Equal(ProductType.Dyeing, db.Analysis.GetById(dyed)!.ProductType);
    var exact = db.Analysis.Save(new() { Code = "LOOKUP-2.4", Name = "پارچه نمونه", ProductType = ProductType.Dyeing });
    db.Analysis.Save(new() { Code = "OTHER", Name = "پارچه ۲/۴", ProductType = ProductType.Dyeing });
    db.Analysis.Save(new() { Code = "LOOKUP-12/4", Name = "پارچه مجاور", ProductType = ProductType.Dyeing });
    var lookup = db.Analysis.QueryFabricCatalog(new(Search: "۲ / ۴", SearchMode: "contains", PageSize: 1, LookupOrder: true));
    Equal(2, lookup.Total);
    Equal(exact, db.Analysis.QueryFabricCatalog(new(Search: "LOOKUP-2/4", SearchMode: "contains", PageSize: 1, LookupOrder: true)).Items.Single().Id);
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
    Equal(priced, db.Analysis.ChangeProductionCatalog(priced, entry));
    Equal(true, db.Analysis.QueryFabricCatalog(new() { Search = "CAT-PRICED" }).Items.Single().NameOnly);
    entry.ProductStatus = ProductStatus.SemiFinished;
    MustReject(priced, entry);
    Equal(ProductStatus.ReadyForSale, db.Analysis.GetById(priced)!.ProductStatus);
    Equal(priced, db.Analysis.ChangeProductionCatalog(priced, new() { Name = "Renamed fabric" }, nameOnly: true));
    Equal("Renamed fabric", db.Analysis.GetById(priced)!.Name);
    Equal(entry.Code, db.Analysis.GetById(priced)!.Code);

    entry.Code = "CAT-LINKED";
    var linked = db.Analysis.Save(entry);
    var draft = SampleProduction(1, 1);
    draft.ExistingProductId = linked;
    db.Production.Save(draft, 1);
    MustReject(linked, null);
    entry.WeftDesign = new FabricWeftDesign(13, null, []);
    MustReject(linked, entry);
    Equal(true, db.Analysis.QueryFabricCatalog(new() { Search = "CAT-LINKED" }).Items.Single().NameOnly);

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

Console.WriteLine("All pricing and production regressions passed.");

static void TrialWeighingRegression(PricingFixture db)
{
    var plan = new[] { new ProductionTrialStage(3, 24, "test yarn", 1, 65),
        new ProductionTrialStage(4, 24, "test yarn", 2, 85) };
    var feed3 = new ProductionTrialFeed { Stage = 3, Feed = 3, Pack = 3, Bobbins = 1, NetPerBobbin = 6000,
        PackDescription = "test sack", Tare = 400, GrossOut = 12400, GrossBack = 2800, ReturnedBobbins = 2, Waste = 600 };
    var feed4 = new ProductionTrialFeed { Stage = 4, Feed = 4, Pack = 3, Bobbins = 1, NetPerBobbin = 6000 };
    var sample = new ProductionTrialInput { TargetMeters = 60, ActualMeters = 60, SampleMeters = 0.5m,
        SampleGrams = 200, Feeds = [feed3, feed4] };
    var result = ProductionConsumptionTrial.Verify(plan, sample);
    Equal(400m, result.FabricGramsPerMeter);
    Equal(160m, result.ConsumedGramsPerMeter);
    Equal(10m, result.WasteGramsPerMeter);
    Equal(2L, result.Packs.Single().RequiredBobbins);
    Equal(5100m, result.Allotments.Last().RequiredGrams);
    var zonePlan = new[] { new FabricWeftZone(800, 30), new FabricWeftZone(1000, 25) };
    sample.ZoneDensities = [new() { Actual = "22.5" }, new() { Actual = "32" }];
    var measured = ProductionConsumptionTrial.Verify(plan, sample, zonePlan);
    Equal(-7.5m, measured.ZoneDensityChecks[0].Difference);
    Equal(7m, measured.ZoneDensityChecks[1].Difference);
    Equal(26.944m, measured.ActualEffectiveDensity);
    Equal(30m, zonePlan[0].Density);
    sample.ZoneDensities = [];
    feed3.ReturnedBobbins = 1;
    RejectTrial();
    feed3.ReturnedBobbins = 2;
    feed4.NetPerBobbin = 5000;
    RejectTrial();
    feed4.NetPerBobbin = 5900;
    RejectTrial();
    feed4.NetPerBobbin = 6000;
    feed3.NetPerBobbin = 12000;
    feed3.GrossOut = 12400;
    feed3.ReturnedBobbins = 1;
    feed4.Feed = 3;
    Equal(1, ProductionConsumptionTrial.Verify(plan, sample).Allotments.Count);

    db.SetMaterial("trial test yarn", 1000);
    var material = db.Materials.GetAll().Single(item => item.Name == "trial test yarn");
    db.Production.RequestYarn("trial fixture", 1);
    Equal(true, db.Production.ApproveYarn(new() { RequestId = db.Production.PendingYarns().Single().Id,
        MaterialId = material.Id, YarnType = "filament", CountSystem = YarnCountSystem.Tex, Count = 10, Plies = 1 }, 2));
    var yarn = db.Production.Yarns().Values.Single(item => item.MaterialId == material.Id);
    var input = SampleProduction(yarn.Id, yarn.Id);
    input.WeftPerCm = 5;
    input.Code = "TRIAL-REGRESSION";
    var draft = db.Production.Save(input, 1);
    var context = db.Production.ReadTrialContext(draft, 1, db.Production.Yarns())!;
    Equal(draft, db.Production.QueryWorkbench(new(Search: "TRIAL-REGRESSION")).Items.Single().DraftId);
    Equal("تخمینی · نیازمند بررسی", db.Production.QueryWorkbench(new()).Items.Single(row => row.DraftId == draft).Status);
    Equal(3, context.Stages.Count);
    var measurement = new ProductionTrialInput { VersionId = context.VersionId, RequestKey = Guid.NewGuid().ToString("N"),
        TargetMeters = 1, ActualMeters = 1, SampleMeters = 1, SampleGrams = 400,
        Feeds = context.Stages.Select(stage => new ProductionTrialFeed { Stage = stage.Index, Feed = stage.Index,
            Pack = stage.Index, Bobbins = 1, NetPerBobbin = 6000, PackDescription = "test sack",
            Tare = 200, GrossOut = 6200, GrossBack = 6000, ReturnedBobbins = 1, Waste = 5 }).ToList() };
    var test = db.Production.SaveTrial(draft, 1, measurement, 1);
    Equal(test, db.Production.SaveTrial(draft, 1, measurement, 1));
    measurement.RequestKey = Guid.NewGuid().ToString("N");
    measurement.SampleGrams = 420;
    Equal(true, db.Production.SaveTrial(draft, 1, measurement, 1) > test);
    Equal(2, db.Production.ReadTrialContext(draft, 1, db.Production.Yarns())!.History.Count);
    Equal("قطعی", db.Production.QueryWorkbench(new()).Items.Single(row => row.DraftId == draft).Status);
    Equal(false, db.Production.QueryWorkbench(new(), worklist: true).Items.Any(row => row.DraftId == draft));
    var variable = SampleProduction(yarn.Id, yarn.Id);
    variable.Code = "TRIAL-ZONES";
    variable.StartPick = 1;
    variable.WeftPerCm = 0;
    variable.WeftStageCount = 1;
    variable.WeftDesign = new FabricWeftDesign(null, 1800, zonePlan);
    variable.WeftZones = zonePlan.Select(zone => new FabricWeftZoneInput { Density = zone.Density }).ToList();
    variable.Weft = [new() { YarnId = yarn.Id, ZoneRepeats = [2, 2] }];
    var variableDraft = db.Production.Save(variable, 1);
    var variableTrial = db.Production.ReadTrialContext(variableDraft, 1, db.Production.Yarns())!;
    Equal(2, variableTrial.PlannedZones.Count);
    measurement.VersionId = variableTrial.VersionId;
    measurement.RequestKey = Guid.NewGuid().ToString("N");
    measurement.Feeds = [measurement.Feeds[0]];
    measurement.ZoneDensities = [new() { Actual = "22.5" }, new()];
    try
    {
        db.Production.SaveTrial(variableDraft, 1, measurement, 1);
        throw new InvalidOperationException("Incomplete zone measurements were accepted.");
    }
    catch (ArgumentException) { }
    measurement.ZoneDensities[1].Actual = "32";
    db.Production.SaveTrial(variableDraft, 1, measurement, 1);
    var verified = db.Production.ReadTrialContext(variableDraft, 1, db.Production.Yarns())!;
    Equal(25m, verified.PlannedZones[1].Density);
    Equal(32m, verified.History.Single().Result.ZoneDensityChecks[1].Actual);
    Equal(30m, db.Production.Load(variableDraft, 1)!.WeftZones[0].Density);
    try
    {
        db.Production.DeleteWorkbenchVersion(draft, 1);
        throw new InvalidOperationException("A verified version was deleted.");
    }
    catch (ArgumentException) { }

    void RejectTrial()
    {
        try { ProductionConsumptionTrial.Verify(plan, sample); }
        catch (ArgumentException) { return; }
        throw new InvalidOperationException("Invalid weft weighing was accepted.");
    }
}

Run("fabric group classification upgrades old groups without changing existing product links", db =>
{
    var id = db.Analysis.Save(new() { Code = "GROUP-QA", Name = "پارچه قدیمی", ProductType = ProductType.WeavingAndFinishing,
        ProductGroupName = "132 رنگشو", DyeType = ProductionColor.Dyed, WeftDensity = 28 });
    db.SetMaterial("Historic group yarn", 100);
    db.AddComponent(id, "Historic group yarn");
    using (var connection = new SqliteConnection($"Data Source={db.DatabasePath}"))
    {
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            CREATE TABLE ProductGroups (Id INTEGER PRIMARY KEY AUTOINCREMENT, Name TEXT NOT NULL);
            INSERT INTO ProductGroups (Id, Name) VALUES (9, '132 رنگشو'), (10, 'ساتن');
            """;
        command.ExecuteNonQuery();
    }

    var dyed = db.Groups.GetById(9)!;
    var satin = db.Groups.GetById(10)!;
    Equal(true, dyed.AllowsWovenColor(ProductionColor.Dyed));
    Equal(false, dyed.AllowsWovenColor(ProductionColor.Colored));
    Equal(true, satin.AllowsWovenColor(ProductionColor.Colored));
    Equal(false, satin.AllowsWovenColor(ProductionColor.Dyed));
    Equal(false, db.Groups.GetAll().Any(group => group.Name == "بافت و تکمیل رنگی" || group.Name == "بافت و تکمیل رنگرزی"));
    db.Groups.Update(new() { Id = satin.Id, Name = satin.Name, FabricColor = FabricGroupColor.Both });
    Equal(true, db.Groups.GetById(10)!.AllowsWovenColor(ProductionColor.Dyed));
    Equal("132 رنگشو", db.Analysis.GetById(id)!.ProductGroupName);
    db.Analysis.ChangeProductionCatalog(id, new() { Name = "پارچه اصلاح‌شده" }, nameOnly: true,
        catalogDyeType: ProductionColor.Colored, catalogGroup: satin.Name);
    var revised = db.Analysis.GetById(id)!;
    Equal("ساتن", revised.ProductGroupName);
    Equal(ProductType.WeavingAndFinishing, revised.ProductType);
    Equal(28m, revised.WeftDensity);
    Equal(1, revised.Components.Count);
    Equal("آنالیز قدیمی", ProductionPricing.Status(revised, db.Production.PricingStatuses()));
});

Run("connected production pricing preserves old totals and reads each production version", db =>
{
    Equal(22m, ProductionPricing.BillableWeftDensity(22.4m));
    Equal(23m, ProductionPricing.BillableWeftDensity(22.6m));
    Equal(24.5m, ProductionPricing.BillableWeftDensity(24.5m));
    var counsel = new ProductAnalysisRuleEngine(db.Materials, db.Analysis, new MaterialSuggestionService(), db.Settings);
    var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        { ["Features:ProductionAnalysis"] = "true" }).Build();
    var projection = new ProductionPricing(db.Production, counsel, db.Materials, configuration);
    var id = db.Analysis.Save(new() { Code = "CONNECTED-QA", Name = "Connected fabric", ProductType = ProductType.Laminated,
        ProductGroupName = "Synthetic", DyeType = ProductionColor.Dyed, LayerType = "دولایه" });
    var product = db.Analysis.GetById(id)!;
    Equal("بدون آنالیز تولید", ProductionPricing.Status(product, projection.Statuses()));
    db.SetMaterial("Legacy historical yarn", 1000);
    db.AddComponent(id, "Legacy historical yarn", 3);
    Equal("آنالیز قدیمی", ProductionPricing.Status(db.Analysis.GetById(id)!, projection.Statuses()));
    db.Materials.Add(new() { Name = "Production projected yarn", Kind = "نخ", Unit = "دلار",
        MeasurementUnit = MeasurementUnitCatalog.Kilogram, Price = 5.5m, RialPrice = 1000m });
    var material = db.Materials.GetAll().Single(item => item.Name == "Production projected yarn");
    db.Production.RequestYarn("Connected fixture yarn", 1);
    Equal(true, db.Production.ApproveYarn(new() { RequestId = db.Production.PendingYarns().Single().Id,
        MaterialId = material.Id, YarnType = "filament", CountSystem = YarnCountSystem.Tex, Count = 10, Plies = 1 }, 2));
    var yarn = db.Production.Yarns().Values.Single(item => item.MaterialId == material.Id);
    var input = SampleProduction(yarn.Id, yarn.Id);
    input.ExistingProductId = id;
    input.Code = product.Code;
    input.WeftPerCm = 5.6m;
    var draft = db.Production.Save(input, 1);
    var sheet = projection.Read(db.Analysis.GetById(id)!)!;
    Equal(5.6m, sheet.Version.Input.WeftPerCm);
    Equal(6m, sheet.WeftDensity);
    Equal<decimal?>(6m, sheet.Rows.Single(row => row.Key == "weaving-fee").Quantity);
    Equal("تخمینی", sheet.Version.Status);
    Equal("تخمینی", ProductionPricing.Status(db.Analysis.GetById(id)!, projection.Statuses()));
    var weftTotal = sheet.Rows.Single(row => row.Key == "weft-1");
    var warpTotal = sheet.Rows.Single(row => row.Key == "warp-1");
    Equal<decimal?>(5.5m, weftTotal.DollarUnitPrice);
    Equal<decimal?>(5.5m, warpTotal.DollarUnitPrice);
    Equal(1000m, weftTotal.UnitPrice);
    Equal(1, sheet.Context.WeftCount);
    Equal<long?>(4, weftTotal.RepeatCount);
    Equal<long?>(4, warpTotal.RepeatCount);
    Equal<decimal?>(sheet.Version.Estimate!.Lines.Where(line => line.Field == "Weft").Sum(line => line.Grams) / 1000m,
        weftTotal.Quantity);
    Equal<decimal?>(sheet.Version.Estimate.Lines.Where(line => line.Field != "Weft").Sum(line => line.Grams) / 1000m,
        warpTotal.Quantity);
    Equal(2, sheet.Rows.Count(row => row.Key.StartsWith("warping-service-")));
    Equal(true, sheet.Rows.Any(row => row.Key == "dyeing"));
    Equal(true, sheet.Rows.Any(row => row.Key == "lamination-service"));
    Equal(1, db.Analysis.GetById(id)!.Components.Count);
    var context = db.Production.ReadTrialContext(draft, sheet.Version.Version, db.Production.Yarns())!;
    db.Production.SaveTrial(draft, 1, new() { VersionId = context.VersionId, RequestKey = Guid.NewGuid().ToString("N"),
        TargetMeters = 1, ActualMeters = 1, SampleMeters = 1, SampleGrams = 400,
        Feeds = context.Stages.Select(stage => new ProductionTrialFeed { Stage = stage.Index, Feed = stage.Index, Pack = stage.Index,
            Bobbins = 1, NetPerBobbin = 6000, PackDescription = "test sack", Tare = 200, GrossOut = 6200, GrossBack = 6000,
            ReturnedBobbins = 1, Waste = 5 }).ToList() }, 1);
    var verified = projection.Read(db.Analysis.GetById(id)!)!;
    Equal("قطعی · راستی‌آزمایی‌شده", verified.Version.Status);
    Equal<decimal?>(.585m, verified.Rows.Single(row => row.Key == "weft-1").Quantity);
    Equal(400m, verified.Context.GramPerMeter);
    db.Production.Save(db.Production.Load(draft)!, 1);
    Equal("تخمینی", projection.Read(db.Analysis.GetById(id)!)!.Version.Status);
    Equal(1, db.Analysis.GetById(id)!.Components.Count);
});

Run("production pricing separates woven and knit services and bills fixed meter rows", db =>
{
    var rules = new ProductAnalysisRuleEngine(db.Materials, db.Analysis, new MaterialSuggestionService(), db.Settings);
    var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        { ["Features:ProductionAnalysis"] = "true" }).Build();
    var pricing = new ProductionPricing(db.Production, rules, db.Materials, configuration);
    db.SetMaterial("Pricing fixture yarn", 1000);
    var material = db.Materials.GetAll().Single(item => item.Name == "Pricing fixture yarn");
    db.Production.RequestYarn("Pricing fixture yarn", 1);
    Equal(true, db.Production.ApproveYarn(new() { RequestId = db.Production.PendingYarns().Single().Id,
        MaterialId = material.Id, YarnType = "filament", CountSystem = YarnCountSystem.Tex, Count = 10, Plies = 1 }, 2));
    var yarn = db.Production.Yarns().Values.Single(item => item.MaterialId == material.Id);
    var fees = new[] { "اجرت چله‌کشی آزمایشی", "اجرت بافت ژاکارد آزمایشی", "اجرت بافت آستری 85 گرمی آزمایشی",
        "اجرت بافت و تکمیل آستری 90 گرمی آزمایشی", "تکمیل خشک آزمایشی", "تکمیل آستری 85 آزمایشی",
        "آیرو آزمایشی", "بسته‌بندی آزمایشی" };
    var serviceIds = fees.Select(name => db.Materials.Add(new()
        { Name = name, Kind = "خدمت", RialPrice = 100, MeasurementUnit = "کیلوگرم" })).ToArray();
    var image = Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL5UAAAAASUVORK5CYII=");

    var woven = SampleProduction(yarn.Id, yarn.Id);
    var wovenDraft = SaveTemporary(woven, "WOVEN-FEES");
    var defaultPackage = pricing.ReadTemporary(wovenDraft)!.Rows.Single(row => row.Key == "packaging");
    Equal(true, defaultPackage.MaterialId is > 0 && defaultPackage.UnitPrice > 0);
    Equal<decimal?>(1m, defaultPackage.Quantity);
    Equal(true, db.Production.SaveTemporaryPricing(wovenDraft, 1,
        [new("airo", null, serviceIds[6], fees[6], 5m, ""), new("packaging", null, serviceIds[7], fees[7], 6m, "")]));
    var wovenSheet = pricing.ReadTemporary(wovenDraft)!;
    Equal<int?>(serviceIds[7], wovenSheet.Rows.Single(row => row.Key == "packaging").MaterialId);
    Equal(wovenSheet.Version.Estimate!.PlannedWasteGrams / 1000m,
        wovenSheet.Rows.Sum(row => row.WasteQuantity.GetValueOrDefault()));
    CheckChoices(wovenSheet, "warping-service-1", 0);
    CheckChoices(wovenSheet, "weaving-fee", 1);
    CheckChoices(wovenSheet, "finishing", 4);
    foreach (var key in new[] { "airo", "packaging" })
    {
        var row = wovenSheet.Rows.Single(row => row.Key == key);
        Equal(true, row.QuantityIsDerived);
        Equal("متر", row.Unit);
        Equal<decimal?>(1m, row.Quantity);
        Equal<decimal?>(1m, ProductionPricing.DerivedQuantity(wovenSheet, row, row.Choices!.Single(item => item.Id == row.MaterialId)));
    }

    var knitYarn = KnitTestYarn(db, "KNIT-PRICING", "FDY 100 دنیر سفید", 100);
    var knit = new ProductionAnalysisInput { ProductType = ProductType.Lining, KnitUnderYarnId = knitYarn, KnitWastePercent = 3 };
    knit.ApplyCatalogConstruction(85m, 8m);
    var knitSheet = pricing.ReadTemporary(SaveTemporary(knit, "KNIT-FEES"))!;
    Equal<decimal?>(0.03m, knitSheet.Rows.Single(row => row.Key == "knit-under").WasteQuantity);
    Equal(false, knitSheet.Rows.Any(row => row.Key == "weaving-fee" || row.Key.StartsWith("warping-service", StringComparison.Ordinal)));
    CheckChoices(knitSheet, "lining-weaving-fee", 2, 3);
    CheckChoices(knitSheet, "finishing", 5);

    int SaveTemporary(ProductionAnalysisInput input, string code)
    {
        input.Code = input.Description = input.TemporaryDescription = code;
        input.TemporaryDesigner = "Fixture designer";
        input.TemporaryCode = true;
        return db.Production.Save(input, 1, [(image, "image/png")]);
    }

    void CheckChoices(ProductionPricingSheet sheet, string key, params int[] expected)
    {
        var ids = sheet.Rows.Single(row => row.Key == key).Choices!.Select(choice => choice.Id).ToHashSet();
        Equal(string.Join(",", expected), string.Join(",", Enumerable.Range(0, fees.Length).Where(i => ids.Contains(serviceIds[i]))));
    }
});

Run("fabric catalog blocks equivalent legacy and BOM base codes", db =>
{
    var plain = db.Analysis.Save(new() { Code = "2152", Name = "Legacy fabric" });
    db.Analysis.Save(new() { Code = "2152k1", Name = "Legacy suffix" });
    Equal("2152", db.Analysis.FindCatalogCodeConflict("۲۱۵۲۰"));
    Equal("2152k1", db.Analysis.FindCatalogCodeConflict("21520K01"));
    Equal<string?>(null, db.Analysis.FindCatalogCodeConflict("21520", plain));
    Equal<string?>(null, db.Analysis.FindCatalogCodeConflict("21520K02"));
    Equal(0, db.Analysis.Save(new() { Code = "21520", Name = "Duplicate base" }, requireUniqueCatalogCode: true));
    Equal(0, db.Analysis.Save(new() { Code = "21520K01", Name = "Duplicate suffix" }, requireUniqueCatalogCode: true));
    Equal(true, db.Analysis.Save(new() { Code = "21520K02", Name = "Distinct suffix" }, requireUniqueCatalogCode: true) > 0);
    Equal("2152", db.Analysis.GetById(plain)!.Code);
});

Run("BOM families retain existing codes and save replacement yarns as independent analyses", db =>
{
    Equal<string?>(null, ProductionAnalysisRepository.BomStemFromManualZero("2152"));
    Equal("2152", ProductionAnalysisRepository.BomStemFromManualZero("21520"));
    Equal("5452K01", ProductionAnalysisRepository.BomStemFromManualZero("54520K01"));
    Equal<string?>(null, ProductionAnalysisRepository.BomStemFromManualZero("5452K010"));
    int Yarn(string name, decimal tex)
    {
        db.SetMaterial(name, 1000);
        var material = db.Materials.GetAll().Single(item => item.Name == name);
        db.Production.RequestYarn(name, 1);
        Equal(true, db.Production.ApproveYarn(new() { RequestId = db.Production.PendingYarns().Single().Id,
            MaterialId = material.Id, YarnType = "filament", CountSystem = YarnCountSystem.Tex, Count = tex, Plies = 1 }, 2));
        return db.Production.Yarns().Values.Single(item => item.MaterialId == material.Id).Id;
    }
    var a = Yarn("BOM fixture yarn A", 110);
    var b = Yarn("BOM fixture yarn B", 125);
    var old = db.Analysis.Save(new() { Code = "52152", Name = "Original fabric", ProductGroupName = "Synthetic",
        ProductType = ProductType.WeavingAndFinishing, WeftDesign = new(6, null, [], 2400) });
    var input = SampleProduction(a, b);
    input.ExistingProductId = old;
    input.WeftDesign = new(6, null, [], 2400);
    input.WeftPerCm = 6;
    input.WeftPlanPickCount = 2400;
    input.Beams[0].Ends = 603;
    input.Beams[1].Ends = 300;
    var original = db.Production.Save(input, 1);
    var plan = db.Production.BomPlan(original, 1);
    Equal("521521", plan.Code);
    var replacement = new int?[] { b, b, a };
    var child = db.Production.SaveBom(plan, replacement, new DateOnly(2026, 12, 7), 1, name: "نام جدید BOM");
    var saved = db.Production.Load(child)!;
    Equal("521521", saved.Code);
    Equal("52152", db.Analysis.GetById(old)!.Code);
    Equal("521521", db.Analysis.GetById(saved.ExistingProductId!.Value)!.Code);
    Equal("نام جدید BOM · تراکم 6", db.Analysis.GetById(saved.ExistingProductId.Value)!.Name);
    Equal("نام جدید BOM", saved.Description);
    Equal("Original fabric", db.Analysis.GetById(old)!.Name);
    Equal("تخمینی", db.Production.LatestPricingVersion(saved.ExistingProductId.Value)!.Status);
    Equal(true, saved.Weft.Select(step => step.YarnId).SequenceEqual(replacement));
    Equal(true, saved.Weft.Select(step => step.Repeat).SequenceEqual(input.Weft.Select(step => step.Repeat)));
    Equal(true, saved.Beams.Select(beam => beam.Ends).SequenceEqual(input.Beams.Select(beam => beam.Ends)));
    Equal("521522", db.Production.BomPlan(child, 1).Code);
    Equal(2, db.Production.BomSources(old).Count);
    Equal(2, db.Analysis.GetAll().Count);
    try { db.Production.SaveBom(plan, replacement, new DateOnly(2026, 12, 7), 1); throw new Exception("A stale BOM proposal was accepted"); }
    catch (InvalidOperationException) { }
    Equal(2, db.Analysis.GetAll().Count);
    var densityPlan = db.Production.BomPlan(original, 1);
    try
    {
        db.Production.SaveBom(densityPlan, replacement, new DateOnly(2026, 12, 7), 1, density: 7.81m);
        throw new Exception("A density above the BOM tolerance was accepted");
    }
    catch (ArgumentException) { }
    var densityDraft = db.Production.SaveBom(densityPlan, input.Weft.Select(step => step.YarnId).ToArray(),
        new DateOnly(2026, 12, 7), 1, density: 7.8m);
    var densityVersion = db.Production.Load(densityDraft)!;
    Equal(7.8m, densityVersion.WeftPerCm);
    Equal(7.8m, db.Analysis.GetById(densityVersion.ExistingProductId!.Value)!.WeftDesign!.FixedDensity!.Value);
    Equal(6m, db.Production.Load(original)!.WeftPerCm);
    var modern = db.Analysis.Save(new() { Code = "21520", Name = "Zero-coded fabric", ProductGroupName = "Synthetic",
        ProductType = ProductType.WeavingAndFinishing, WeftDesign = new(6, null, [], 2400) },
        requireUniqueCatalogCode: true, bomStem: "2152");
    input.ExistingProductId = modern;
    var modernDraft = db.Production.Save(input, 1);
    Equal("21521", db.Production.BomPlan(modernDraft, 1).Code);
    var zeroRow = db.Production.QueryWorkbench(new(Search: "۲۱۵۲۰", SearchMode: "exact")).Items.Single();
    Equal("21520", zeroRow.Code);
    Equal<int?>(4, zeroRow.BomDigitIndex);
    Equal(true, zeroRow.StandardBomCode);
    var fabricZero = db.Analysis.QueryFabricCatalog(new(Search: "21520", SearchMode: "exact")).Items.Single();
    Equal("21520", fabricZero.Code);
    Equal<int?>(4, fabricZero.BomDigitIndex);
    db.Analysis.ChangeProductionCatalog(modern, new() { Name = "۲۱۵۲۰" }, nameOnly: true);
    Equal("", db.Production.QueryWorkbench(new(Search: "21520", SearchMode: "exact")).Items.Single().Name);
    db.Analysis.ChangeProductionCatalog(modern, new() { Name = "نام متمایز" }, nameOnly: true);
    Equal("نام متمایز · تراکم 6", db.Production.QueryWorkbench(new(Search: "21520", SearchMode: "exact")).Items.Single().Name);
    Equal("21520", db.Production.Load(modernDraft)!.Code);
    Equal<int?>(4, db.Production.BomIdentity(modern, "21520")?.DigitIndex);

    int AddFabric(string code, string? stem = null)
    {
        var recipe = db.Analysis.Save(new() { Code = code, Name = code, ProductGroupName = "Synthetic",
            ProductType = ProductType.WeavingAndFinishing, WeftDesign = new(6, null, [], 2400) },
            requireUniqueCatalogCode: true, bomStem: stem);
        input.ExistingProductId = recipe;
        return db.Production.Save(input, 1);
    }
    var oldSuffixDraft = AddFabric("5452K01");
    Equal("54521K01", db.Production.BomPlan(oldSuffixDraft, 1).Code);
    var sameLookingLegacy = AddFabric("64520K01");
    var legacyZero = db.Production.QueryWorkbench(new(Search: "64520K01", SearchMode: "exact")).Items.Single();
    Equal<int?>(sameLookingLegacy, legacyZero.DraftId);
    Equal<int?>(null, legacyZero.BomDigitIndex);
    var newSuffixDraft = AddFabric("74520K01", "7452K01");
    var suffixZero = db.Production.QueryWorkbench(new(Search: "۷۴۵۲۰k۰۱", SearchMode: "exact")).Items.Single();
    Equal("74520K01", suffixZero.Code);
    Equal<int?>(4, suffixZero.BomDigitIndex);
    Equal(true, suffixZero.StandardBomCode);
    var suffixPlan = db.Production.BomPlan(newSuffixDraft, 1);
    Equal("74521K01", suffixPlan.Code);
    var suffixChild = db.Production.SaveBom(suffixPlan, replacement, new DateOnly(2026, 12, 7), 1);
    Equal("74522K01", db.Production.BomPlan(suffixChild, 1).Code);
    var workbench = db.Production.QueryWorkbench(new());
    Equal<int?>(null, workbench.Items.Single(row => row.DraftId == original).BomDigitIndex);
    Equal<int?>(5, workbench.Items.Single(row => row.DraftId == child).BomDigitIndex);
    Equal<int?>(4, workbench.Items.Single(row => row.DraftId == suffixChild).BomDigitIndex);
    var previousFormatDraft = AddFabric("8452K010", "8452K01");
    Equal("84521K010", db.Production.BomPlan(previousFormatDraft, 1).Code);

    var zones = new FabricWeftDesign(null, 1800, [new(800, 30m), new(1000, 25m)]);
    var zoneRecipe = db.Analysis.Save(new() { Code = "3218", Name = "Variable BOM", ProductGroupName = "Synthetic",
        ProductType = ProductType.WeavingAndFinishing, WeftDesign = zones });
    input.ExistingProductId = zoneRecipe;
    input.WeftDesign = zones;
    input.WeftPerCm = 0;
    input.WeftPickCount = input.WeftPlanPickCount = null;
    input.WeftStageCount = 2;
    input.WeftZones = zones.Zones.Select(zone => new FabricWeftZoneInput { Density = zone.Density }).ToList();
    input.Weft = [new() { YarnId = a, ZoneRepeats = [1, 1] }, new() { YarnId = b, ZoneRepeats = [1, 1] }];
    var zoneSource = db.Production.Save(input, 1);
    var zonePlan = db.Production.BomPlan(zoneSource, 1);
    var zonedBom = db.Production.SaveBom(zonePlan, [a, b], new DateOnly(2026, 12, 7), 1,
        density: zones.VariableAverageDensity()!.Value * 1.2m);
    var zoneVersion = db.Production.Load(zonedBom)!;
    Equal(36m, zoneVersion.WeftZones[0].Density);
    Equal(30m, zoneVersion.WeftZones[1].Density);
    Equal(800, zoneVersion.WeftDesign!.Zones[0].Picks);
    Equal<int?>(1, zoneVersion.Weft[0].ZoneRepeats[0]);
    Equal(30m, db.Production.Load(zoneSource)!.WeftZones[0].Density);
});

static int KnitTestYarn(PricingFixture db, string code, string name, decimal denier)
{
    db.SetMaterial(name, 100);
    var material = db.Materials.GetAll().Single(row => row.Name == name);
    db.Materials.ApplyYarnReview([new(material.Id, material.Name, new()
    {
        Code = code, ShortName = name, Count = denier, CountSystem = YarnCountSystem.Denier, Plies = 1
    })]);
    return -material.Id;
}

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
    var filter = Environment.GetEnvironmentVariable("PRICING_REGRESSION_FILTER");
    if (!string.IsNullOrEmpty(filter) && !name.Contains(filter, StringComparison.OrdinalIgnoreCase)) return;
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
        Groups = new ProductGroupRepository(environment, audit);
        Materials = new MaterialRepository(environment, audit);
        Analysis = new AnalysisRepository(environment, audit, Materials);
        Settings = new SettingsRepository(environment, audit);
        Production = new ProductionAnalysisRepository(environment, Analysis, Materials, Settings);
        WasteTiers = new WasteTierRepository(environment, audit);
        Pricing = new PricingService(environment, Materials, WasteTiers, Settings, Analysis, _cache);
        FactoryPrices = new FactoryPriceRepository(environment, audit);
        Customers = new CustomerRepository(environment, audit);
        Assignments = new CustomerProductAssignmentRepository(environment, Customers, Analysis);
        CustomerPrices = new CustomerPriceRepository(environment, Customers, audit, Assignments);
        Reports = new CustomerPriceReportService(Customers, CustomerPrices, FactoryPrices, Pricing);
        SemiFinished = new SemiFinishedMaterialService(Analysis, Materials, FactoryPrices, Settings, Pricing);
    }

    public FormLayoutStore Layouts { get; }
    public string DatabasePath => Path.Combine(_root.FullName, "App_Data", "pricing.db");
    public AnalysisRepository Analysis { get; }
    public AuditLogRepository Audit { get; }
    public ProductGroupRepository Groups { get; }
    public ProductionAnalysisRepository Production { get; }
    public MaterialRepository Materials { get; }
    public SettingsRepository Settings { get; }
    public WasteTierRepository WasteTiers { get; }
    public PricingService Pricing { get; }
    public FactoryPriceRepository FactoryPrices { get; }
    public CustomerRepository Customers { get; }
    public CustomerProductAssignmentRepository Assignments { get; }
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
        Pricing.Dispose();
        _cache.Dispose();
        SqliteConnection.ClearAllPools();
        _root.Delete(recursive: true);
    }
}
