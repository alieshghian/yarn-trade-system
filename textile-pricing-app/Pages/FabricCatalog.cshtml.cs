using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.RazorPages;
using TextilePricingApp.Models;
using TextilePricingApp.Services;

namespace TextilePricingApp.Pages;

public sealed class FabricCatalogModel(AnalysisRepository products, ProductGroupRepository groups, PageAccessService access, SettingsRepository settings) : PageModel
{
    public FabricCatalogView Catalog { get; private set; } = null!;

    public void OnGet()
    {
        Catalog = new FabricCatalogView(groups.GetAll(),
            FabricCatalogView.Types, access.UserId, access.CanEdit("ProductionAnalysis"), false, settings.GetRequireFixedPlanPicks());
    }

    public IActionResult OnPostGrid([FromBody] FabricGridRequest? query) =>
        query is null || !ModelState.IsValid ? BadRequest() : new JsonResult(products.QueryFabricCatalog(query));
}
