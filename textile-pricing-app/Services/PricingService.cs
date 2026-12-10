using System.Text.Json;
using System.Globalization;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Caching.Memory;
using TextilePricingApp.Models;

namespace TextilePricingApp.Services;

public sealed class PricingService : IDisposable
{
    private readonly Lazy<PricingData> _data;
    private readonly MaterialRepository _materials;
    private readonly WasteTierRepository _wasteTiers;
    private readonly SettingsRepository _settings;
    private readonly AnalysisRepository _analysis;
    private readonly IMemoryCache _cache;
    private readonly string _databasePath;
    private readonly object _versionGate = new();
    private SqliteConnection? _versionConnection;
    private readonly ProductionPricing? _productionPricing;

    public PricingService(
        IWebHostEnvironment environment,
        MaterialRepository materials,
        WasteTierRepository wasteTiers,
        SettingsRepository settings,
        AnalysisRepository analysis,
        IMemoryCache cache, ProductionPricing? productionPricing = null)
    {
        _materials = materials;
        _wasteTiers = wasteTiers;
        _settings = settings;
        _analysis = analysis;
        _cache = cache;
        _productionPricing = productionPricing;
        _databasePath = Path.Combine(environment.ContentRootPath, "App_Data", "pricing.db");
        _data = new Lazy<PricingData>(() =>
        {
            var path = Path.Combine(environment.ContentRootPath, "Data", "seed.json");
            using var stream = File.OpenRead(path);
            return JsonSerializer.Deserialize<PricingData>(stream, new JsonSerializerOptions
            {
                PropertyNameCaseInsensitive = true
            }) ?? new PricingData();
        });
    }

    public PricingData Data => _data.Value;

    public PricingSettings Settings => GetSettingsSnapshot(GetDatabaseStamp());

    public IReadOnlyList<ProductRecipe> Recipes => GetRecipeSnapshot(GetDatabaseStamp());

    public IReadOnlyList<MaterialItem> SearchMaterials(string? query, int take = 40)
    {
        return _materials.GetAll(query, take);
    }

    private static bool IsPriceableRecipe(ProductRecipe recipe) =>
        recipe.Components.Count > 0 ||
        (recipe.ProductType == ProductType.Commercial && recipe.ProductPurchasePrice > 0);

    public ProductCalculation Calculate(string? productCode)
    {
        var stamp = GetDatabaseStamp();
        var recipes = GetRecipeSnapshot(stamp);
        var recipe = string.IsNullOrWhiteSpace(productCode)
            ? recipes.FirstOrDefault()
            : GetRecipeIndex(stamp, recipes).GetValueOrDefault(productCode.Trim());
        return Calculate(recipe, stamp);
    }

    internal Func<string, ProductCalculation> CreateBatchCalculator()
    {
        var stamp = GetDatabaseStamp();
        var index = GetRecipeIndex(stamp, GetRecipeSnapshot(stamp));
        return code => Calculate(index.GetValueOrDefault(code.Trim()), stamp);
    }

    private ProductCalculation Calculate(ProductRecipe? recipe, string stamp)
    {
        if (recipe is null)
        {
            return new ProductCalculation();
        }

        var cacheKey = $"pricing:calculation:{stamp}:{recipe.Code}";

        return _cache.GetOrCreate(cacheKey, entry =>
        {
            entry.SlidingExpiration = TimeSpan.FromMinutes(30);
            return CalculateCore(recipe, stamp);
        })!;
    }

    private ProductCalculation CalculateCore(ProductRecipe recipe, string stamp)
    {
        var settings = GetSettingsSnapshot(stamp);
        var wasteTiers = GetWasteTierSnapshot(stamp);
        var (materialLookup, materialIdLookup) = GetMaterialIndexes(stamp);
        var wasteCategory = string.IsNullOrWhiteSpace(recipe.WasteCategoryName)
            ? recipe.WasteRate.ToString(System.Globalization.CultureInfo.InvariantCulture)
            : recipe.WasteCategoryName;
        var appliedProfitRate = settings.GlobalProfitPercent / 100m;
        var appliedWasteRate = ResolveWasteRate(wasteTiers, wasteCategory, recipe.WasteRate);
        var lines = new List<ComponentLine>();
        var missing = new List<string>();

        var ruleMappings = ProductionColor.Supports(recipe.ProductType)
            ? _analysis.GetRuleComponentMappings(recipe.Id) : new Dictionary<string, int>();
        var sheet = _productionPricing?.Read(recipe);
        var priceColor = ProductionColor.ForPricing(recipe.ProductType, recipe.Name, recipe.DyeType, recipe.CatalogDyeType);
        var components = sheet is null ? recipe.Components : sheet.Rows
            .Where(row => row.MaterialId is > 0 && row.Quantity is > 0)
            .Select(row => new ProductComponent { MaterialId = row.MaterialId, MaterialName = row.MaterialName, Quantity = row.Quantity!.Value })
            .ToList();
        if (sheet is not null)
            missing.AddRange(sheet.Rows.Where(row => row.Required && (row.MaterialId is not > 0 || row.Quantity is not > 0))
                .Select(row => row.Label));
        foreach (var component in components)
        {
            if (sheet is null && ProductAnalysisRuleEngine.IsInactiveColorService(recipe.ProductType, priceColor,
                    component, materialIdLookup, materialLookup, ruleMappings) ||
                UsesManagedContainerTransport(recipe) && IsLegacyTransportComponent(component.MaterialName))
            {
                continue;
            }

            MaterialItem? material = null;
            if (component.MaterialId is > 0)
            {
                materialIdLookup.TryGetValue(component.MaterialId.Value, out material);
            }

            if (material is null)
            {
                materialLookup.TryGetValue(component.MaterialName, out material);
            }

            if (material is null)
            {
                missing.Add(component.MaterialName);
                continue;
            }

            var unitPrice = material.RialPrice > 0 ? material.RialPrice : material.Price;
            var cashAmount = component.Quantity * unitPrice;
            lines.Add(new ComponentLine(
                material.Name,
                material.Kind,
                component.Quantity,
                unitPrice,
                cashAmount,
                cashAmount,
                ProductionPricing.SourceDollarPrice(material).HasValue));
        }

        var hasDollarPurchase = recipe.ProductType == ProductType.Commercial &&
            recipe.ProductPurchasePrice > 0 && recipe.LaminationOrigin == LaminationOriginCatalog.Foreign;
        var hasDollarFreight = UsesAutomaticContainerTransport(recipe) &&
            recipe.ContainerMeters > 0 && settings.ForeignTransportPerContainerUsd > 0;
        if (recipe.ProductType == ProductType.Commercial && recipe.ProductPurchasePrice > 0)
        {
            var purchaseAmount = recipe.LaminationOrigin == LaminationOriginCatalog.Foreign
                ? recipe.ProductPurchasePrice * settings.EffectiveDollarRate
                : recipe.ProductPurchasePrice;
            AddCalculatedPurchaseLine(lines, purchaseAmount, hasDollarPurchase);
        }

        if (UsesAutomaticContainerTransport(recipe) && recipe.ContainerMeters > 0)
        {
            var foreignTransport = settings.ForeignTransportPerContainerUsd * settings.EffectiveDollarRate / recipe.ContainerMeters;
            var domesticTransport = settings.DomesticTransportPerContainerRial / recipe.ContainerMeters;
            AddCalculatedTransportLine(lines, "حمل خارجی کانتینر", foreignTransport, hasDollarFreight);
            AddCalculatedTransportLine(lines, "حمل داخلی کانتینر", domesticTransport);
        }

        var cashTotal = lines.Sum(line => line.CashAmount);
        var creditTotal = lines.Sum(line => line.CreditAmount);
        var cashWaste = cashTotal * appliedWasteRate;
        var creditWaste = creditTotal * appliedWasteRate;
        var cashCost = cashTotal + cashWaste;
        var creditCost = creditTotal + creditWaste;
        var cashSale = cashCost * (1 + appliedProfitRate);
        var creditSale = creditCost * (1 + appliedProfitRate);
        var cashVat = cashSale * settings.VatRate;
        var creditVat = creditSale * settings.VatRate;

        return new ProductCalculation
        {
            Recipe = recipe,
            AppliedProfitRate = appliedProfitRate,
            AppliedWasteRate = appliedWasteRate,
            Lines = lines,
            UsesDollarRate = hasDollarPurchase || hasDollarFreight ||
                lines.Any(line => line.UsesDollarRate && line.Quantity > 0),
            MissingMaterials = missing,
            Summary = new PriceSummary(
                cashTotal,
                creditTotal,
                cashWaste,
                creditWaste,
                cashCost,
                creditCost,
                cashSale,
                creditSale,
                cashVat,
                creditVat,
                cashSale + cashVat,
                creditSale + creditVat)
        };
    }

    private IReadOnlyList<ProductRecipe> GetRecipeSnapshot(string stamp)
    {
        return _cache.GetOrCreate($"pricing:recipes:{stamp}", entry =>
        {
            entry.SlidingExpiration = TimeSpan.FromMinutes(30);
            var productionStatuses = _productionPricing?.Statuses();
            return _analysis.GetAll()
                .Where(recipe => IsPriceableRecipe(recipe) || productionStatuses?.ContainsKey(recipe.Id) == true)
                .OrderBy(recipe => recipe.Code, StringComparer.CurrentCulture)
                .ToList();
        })!;
    }

    private IReadOnlyList<MaterialItem> GetMaterialSnapshot(string stamp)
    {
        return _cache.GetOrCreate($"pricing:materials:{stamp}", entry =>
        {
            entry.SlidingExpiration = TimeSpan.FromMinutes(30);
            return _materials.GetAll();
        })!;
    }

    private Dictionary<string, ProductRecipe> GetRecipeIndex(string stamp, IReadOnlyList<ProductRecipe> recipes) =>
        _cache.GetOrCreate($"pricing:recipe-index:{stamp}:{CultureInfo.CurrentCulture.Name}", entry =>
        {
            entry.SlidingExpiration = TimeSpan.FromMinutes(30);
            var index = new Dictionary<string, ProductRecipe>(recipes.Count, StringComparer.CurrentCultureIgnoreCase);
            foreach (var recipe in recipes) index.TryAdd(recipe.Code, recipe);
            return index;
        })!;

    private (Dictionary<string, MaterialItem> Names, Dictionary<int, MaterialItem> Ids) GetMaterialIndexes(string stamp) =>
        _cache.GetOrCreate($"pricing:material-index:{stamp}:{CultureInfo.CurrentCulture.Name}", entry =>
        {
            entry.SlidingExpiration = TimeSpan.FromMinutes(30);
            var materials = GetMaterialSnapshot(stamp);
            return (materials.ToDictionary(item => item.Name, StringComparer.CurrentCultureIgnoreCase),
                materials.ToDictionary(item => item.Id));
        });

    private IReadOnlyList<RateTier> GetWasteTierSnapshot(string stamp)
    {
        return _cache.GetOrCreate($"pricing:waste-tiers:{stamp}", entry =>
        {
            entry.SlidingExpiration = TimeSpan.FromMinutes(30);
            return _wasteTiers.GetAll();
        })!;
    }

    private PricingSettings GetSettingsSnapshot(string stamp)
    {
        return _cache.GetOrCreate($"pricing:settings:{stamp}", entry =>
        {
            entry.SlidingExpiration = TimeSpan.FromMinutes(30);
            return _settings.Get();
        })!;
    }

    private string GetDatabaseStamp()
    {
        lock (_versionGate)
        {
            if (_versionConnection is null)
            {
                if (!File.Exists(_databasePath)) return "missing";
                var connection = new SqliteConnection(new SqliteConnectionStringBuilder
                {
                    DataSource = _databasePath,
                    Mode = SqliteOpenMode.ReadOnly,
                    Pooling = false
                }.ToString());
                try { connection.Open(); }
                catch { connection.Dispose(); throw; }
                _versionConnection = connection;
            }

            // SQLite data_version is comparable only on the same connection across calls.
            using var version = _versionConnection.CreateCommand();
            version.CommandText = "PRAGMA data_version";
            return Convert.ToString(version.ExecuteScalar(), System.Globalization.CultureInfo.InvariantCulture)!;
        }
    }

    public void Dispose()
    {
        lock (_versionGate)
        {
            _versionConnection?.Dispose();
            _versionConnection = null;
        }
    }

    private static decimal ResolveWasteRate(
        IEnumerable<RateTier> wasteTiers,
        string categoryName,
        decimal fallbackWasteRate)
    {
        var tier = wasteTiers.FirstOrDefault(item =>
            string.Equals(item.CategoryName, categoryName, StringComparison.CurrentCultureIgnoreCase));

        return tier is null ? fallbackWasteRate : tier.Percent / 100m;
    }

    private static bool UsesManagedContainerTransport(ProductRecipe recipe) =>
        recipe.ProductType is ProductType.Commercial or ProductType.Laminated;

    private static bool UsesAutomaticContainerTransport(ProductRecipe recipe) =>
        recipe.ProductType is ProductType.Commercial or ProductType.Laminated &&
        recipe.LaminationOrigin == LaminationOriginCatalog.Foreign;

    private static bool IsLegacyTransportComponent(string materialName) =>
        materialName.Contains("حمل خارجی", StringComparison.CurrentCultureIgnoreCase) ||
        materialName.Contains("حمل داخلی", StringComparison.CurrentCultureIgnoreCase);

    private static void AddCalculatedTransportLine(
        ICollection<ComponentLine> lines,
        string name,
        decimal amount,
        bool usesDollarRate = false)
    {
        if (amount <= 0)
        {
            return;
        }

        lines.Add(new ComponentLine(
            name,
            "هزینه حمل محاسباتی",
            1,
            amount,
            amount,
            amount,
            usesDollarRate));
    }

    private static void AddCalculatedPurchaseLine(
        ICollection<ComponentLine> lines,
        decimal amount,
        bool usesDollarRate)
    {
        if (amount <= 0)
        {
            return;
        }

        lines.Add(new ComponentLine(
            "قیمت خرید محصول",
            "هزینه خرید محاسباتی",
            1,
            amount,
            amount,
            amount,
            usesDollarRate));
    }
}
