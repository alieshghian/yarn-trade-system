using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.RazorPages;
using TextilePricingApp.Services;

namespace TextilePricingApp.Pages;

public sealed class ServiceCatalogModel(MaterialRepository materials, PageAccessService access) : PageModel
{
    [BindProperty(SupportsGet = true)] public int? EditId { get; set; }
    public bool CanEdit => access.CanEdit("Materials");
    public int UserId => access.UserId;
    public IReadOnlyList<ServiceTypeOption> ServiceTypes => MaterialRepository.ServiceTypes;

    public IActionResult OnPostGrid([FromBody] FabricGridRequest? query, string? nameQuery, int editingId = 0) =>
        query is null || !ModelState.IsValid ? BadRequest() : new JsonResult(materials.QueryServiceCatalog(query, nameQuery, editingId));

    public IActionResult OnPostSave(ServiceCatalogInput input)
    {
        if (!ModelState.IsValid) return BadRequest(new ServiceCatalogSave(Error: "مشخصات خدمت معتبر نیست."));
        var result = materials.SaveServiceDefinition(input);
        return result.Id == 0 ? new JsonResult(result) { StatusCode = 409 } : new JsonResult(result);
    }
}
