using Microsoft.AspNetCore.Mvc.RazorPages;
using TextilePricingApp.Models;
using TextilePricingApp.Services;

namespace TextilePricingApp.Pages;

public sealed class FabricCatalogModel(AnalysisRepository products, ProductGroupRepository groups, PageAccessService access) : PageModel
{
    public IReadOnlyList<ProductRecipe> Products { get; private set; } = [];
    public FabricCatalogView Catalog { get; private set; } = null!;

    public void OnGet()
    {
        Products = products.GetAll().Where(product => FabricCatalogView.Includes(product.ProductType)).ToArray();
        Catalog = new FabricCatalogView(groups.GetAll().Select(group => group.Name).ToArray(),
            FabricCatalogView.Types, access.UserId, access.CanEdit("ProductionAnalysis"), false);
    }
}
