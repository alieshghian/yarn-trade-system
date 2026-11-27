namespace TextilePricingApp.Models;

public sealed record FabricCatalogView(IReadOnlyList<string> Groups, IReadOnlyList<ProductTypeOption> ProductTypes,
    int UserId, bool CanEdit, bool Picker)
{
    public static IReadOnlyList<ProductTypeOption> Types { get; } = ProductTypeCatalog.SaveOptions
        .Where(option => Includes(option.Value)).ToArray();

    public static bool Includes(ProductType type) => type != ProductType.Commercial;
}
