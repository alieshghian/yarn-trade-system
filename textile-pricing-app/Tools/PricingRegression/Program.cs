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

Console.WriteLine("All seven phase-zero pricing regressions passed.");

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
        var audit = new AuditLogRepository(environment);
        Materials = new MaterialRepository(environment, audit);
        Analysis = new AnalysisRepository(environment, audit, Materials);
        Settings = new SettingsRepository(environment, audit);
        WasteTiers = new WasteTierRepository(environment, audit);
        Pricing = new PricingService(environment, Materials, WasteTiers, Settings, Analysis, _cache);
        FactoryPrices = new FactoryPriceRepository(environment, audit);
        Customers = new CustomerRepository(environment, audit);
        var assignments = new CustomerProductAssignmentRepository(environment, Customers, Analysis);
        CustomerPrices = new CustomerPriceRepository(environment, Customers, audit, assignments);
        Reports = new CustomerPriceReportService(Customers, CustomerPrices, FactoryPrices, Pricing);
        SemiFinished = new SemiFinishedMaterialService(Analysis, Materials, FactoryPrices, Settings, Pricing);
    }

    public AnalysisRepository Analysis { get; }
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
