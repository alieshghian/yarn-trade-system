using TextilePricingApp.Models;

namespace TextilePricingApp.Services;

public sealed class SemiFinishedMaterialService
{
    private const string FabricKind = "پارچه";
    private const string RialUnit = "ریال";
    private readonly AnalysisRepository _analysis;
    private readonly MaterialRepository _materials;
    private readonly FactoryPriceRepository _factoryPrices;
    private readonly SettingsRepository _settings;
    private readonly PricingService _pricing;

    public SemiFinishedMaterialService(
        AnalysisRepository analysis,
        MaterialRepository materials,
        FactoryPriceRepository factoryPrices,
        SettingsRepository settings,
        PricingService pricing)
    {
        _analysis = analysis;
        _materials = materials;
        _factoryPrices = factoryPrices;
        _settings = settings;
        _pricing = pricing;
    }

    public IReadOnlySet<int> GetSystemMaterialIds()
    {
        var productKeys = _analysis.GetAll(take: 5000)
            .SelectMany(product => new[] { product.Name.Trim(), product.Code.Trim() })
            .Where(value => !string.IsNullOrWhiteSpace(value))
            .ToHashSet(StringComparer.CurrentCultureIgnoreCase);

        return _materials.GetAll(take: 5000)
            .Where(material =>
                string.Equals(material.Kind.Trim(), FabricKind, StringComparison.CurrentCultureIgnoreCase) &&
                productKeys.Contains(material.Name.Trim()))
            .Select(material => material.Id)
            .ToHashSet();
    }

    public bool IsSystemMaterial(int materialId) =>
        materialId > 0 && GetSystemMaterialIds().Contains(materialId);

    public void Synchronize(int productId, ProductRecipe? previousProduct = null)
    {
        var product = _analysis.GetById(productId);
        if (product is not null)
            SynchronizeProduct(product, previousProduct, ReadMaterials,
                item => CalculateCashFactoryPrice(item, _factoryPrices.GetAll(), _settings.Get()));
    }

    private IReadOnlyList<MaterialItem> ReadMaterials() => _materials.GetAll(take: 5000);

    private bool SynchronizeProduct(ProductRecipe product, ProductRecipe? previousProduct,
        Func<IReadOnlyList<MaterialItem>> readMaterials, Func<ProductRecipe, decimal> calculatePrice)
    {
        if (product.ProductStatus != ProductStatus.SemiFinished)
            return RemoveManagedMaterial(product, previousProduct, readMaterials);

        var materialName = string.IsNullOrWhiteSpace(product.Name) ? product.Code.Trim() : product.Name.Trim();
        if (string.IsNullOrWhiteSpace(materialName))
        {
            return false;
        }

        var candidates = new[]
        {
            materialName,
            product.Code.Trim(),
            previousProduct?.Name.Trim() ?? "",
            previousProduct?.Code.Trim() ?? ""
        }.Where(value => !string.IsNullOrWhiteSpace(value)).ToHashSet(StringComparer.CurrentCultureIgnoreCase);
        var existing = readMaterials()
            .FirstOrDefault(material => candidates.Contains(material.Name.Trim()));
        var cashFactoryPrice = calculatePrice(product);
        var input = new MaterialInput
        {
            Id = existing?.Id ?? 0,
            Name = materialName,
            Kind = FabricKind,
            Price = cashFactoryPrice,
            Unit = RialUnit,
            MeasurementUnit = MeasurementUnitCatalog.Normalize(product.MeasurementUnit),
            RialPrice = cashFactoryPrice
        };

        if (existing is null)
        {
            _materials.Add(input);
            return true;
        }
        else if (existing.Name != input.Name ||
                 existing.Kind != input.Kind ||
                 existing.Price != input.Price ||
                 existing.Unit != input.Unit ||
                 existing.MeasurementUnit != input.MeasurementUnit ||
                 existing.RialPrice != input.RialPrice)
        {
            _materials.Update(input);
            return true;
        }
        return false;
    }

    public void SynchronizeAll()
    {
        var products = _analysis.GetAll(take: 5000);
        IReadOnlyList<MaterialItem>? materials = null;
        IReadOnlyDictionary<string, decimal>? storedPrices = null;
        PricingSettings? settings = null;
        IReadOnlyList<MaterialItem> Materials() => materials ??= ReadMaterials();
        decimal Price(ProductRecipe product) => CalculateCashFactoryPrice(product,
            storedPrices ??= _factoryPrices.GetAll(), settings ??= _settings.Get());
        void SynchronizeRow(ProductRecipe product)
        {
            if (SynchronizeProduct(product, null, Materials, Price)) materials = null;
        }
        foreach (var product in products.Where(product => product.ProductStatus == ProductStatus.ReadyForSale))
        {
            SynchronizeRow(product);
        }

        var semiFinished = products
            .Where(product => product.ProductStatus == ProductStatus.SemiFinished)
            .ToList();

        // Two passes also refresh products whose analysis consumes another semi-finished product.
        for (var pass = 0; pass < 2; pass++)
        {
            foreach (var product in semiFinished)
            {
                SynchronizeRow(product);
            }
        }
    }

    private bool RemoveManagedMaterial(ProductRecipe product, ProductRecipe? previousProduct,
        Func<IReadOnlyList<MaterialItem>> readMaterials)
    {
        var candidates = new[]
        {
            product.Name.Trim(),
            product.Code.Trim(),
            previousProduct?.Name.Trim() ?? "",
            previousProduct?.Code.Trim() ?? ""
        }.Where(value => !string.IsNullOrWhiteSpace(value))
            .ToHashSet(StringComparer.CurrentCultureIgnoreCase);
        if (candidates.Count == 0)
        {
            return false;
        }

        var managedMaterial = readMaterials()
            .FirstOrDefault(material =>
                candidates.Contains(material.Name.Trim()) &&
                string.Equals(material.Kind.Trim(), FabricKind, StringComparison.CurrentCultureIgnoreCase) &&
                string.Equals(material.Unit.Trim(), RialUnit, StringComparison.CurrentCultureIgnoreCase) &&
                material.Price == material.RialPrice);
        if (managedMaterial is null)
        {
            return false;
        }

        var isUsedByAnotherProduct = _analysis.GetMaterialUsages(managedMaterial.Id)
            .Any(usage => usage.ProductRecipeId != product.Id);
        if (isUsedByAnotherProduct)
        {
            return false;
        }

        _materials.Delete(managedMaterial.Id);
        return true;
    }

    private decimal CalculateCashFactoryPrice(ProductRecipe product, IReadOnlyDictionary<string, decimal> storedPrices,
        PricingSettings settings)
    {
        var factoryPrice = storedPrices.TryGetValue(product.Code, out var storedFactoryPrice)
            ? storedFactoryPrice
            : CalculateSystemFactoryPrice(product, settings.GlobalProfitPercent);

        var discount = Math.Clamp(settings.CashPaymentDiscountPercent, 0, 100);
        return RoundPrice(factoryPrice * (1 - discount / 100m));
    }

    private decimal CalculateSystemFactoryPrice(ProductRecipe product, decimal profitPercent)
    {
        var cost = _pricing.Calculate(product.Code).Summary.CashCost;
        return RoundPrice(cost * (1 + Math.Max(0, profitPercent) / 100m));
    }

    private static decimal RoundPrice(decimal value) =>
        decimal.Round(Math.Max(0, value) / 100m, 0, MidpointRounding.AwayFromZero) * 100m;
}
