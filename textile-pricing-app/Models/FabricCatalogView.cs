namespace TextilePricingApp.Models;

public sealed record FabricCatalogView(IReadOnlyList<string> Groups, IReadOnlyList<ProductTypeOption> ProductTypes,
    int UserId, bool CanEdit, bool Picker)
{
    public static IReadOnlyList<ProductTypeOption> Types { get; } = ProductTypeCatalog.SaveOptions
        .Where(option => Includes(option.Value)).ToArray();

    public static string StatusLabel(ProductType type, ProductStatus status) => type == ProductType.Laminated
        ? "لمینتی" : status == ProductStatus.SemiFinished ? "نیمه‌آماده" : "آماده";

    public static bool Includes(ProductType type) => type != ProductType.Commercial;
}
