using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.RazorPages;
using TextilePricingApp.Services;

namespace TextilePricingApp.Pages;

public sealed class FormLayoutModel(FormLayoutStore layouts, PageAccessService access, IConfiguration config, MaterialRepository materials) : PageModel
{
    public IActionResult OnGet(string form)
    {
        if (!Available(form)) return NotFound();
        if (!access.CanView(form switch { "yarn-catalog" or "service-catalog" => "Materials", "product-pricing" or "temporary-pricing" or "legacy-pricing" => "Analyses", _ => "ProductionAnalysis" })) return Forbid();
        Response.Headers.CacheControl = "no-store";
        return new JsonResult(new { Organization = layouts.Read(form), CanPublish = access.IsAdmin });
    }

    public IActionResult OnPostPublish(string form, [FromBody] OrganizationLayout? layout)
    {
        if (!Available(form)) return NotFound();
        if (!access.IsAdmin) return Forbid();
        if (!ModelState.IsValid || !FormLayoutStore.IsValid(layout))
            return BadRequest(new { error = "چیدمان معتبر نیست. محدوده و هم‌پوشانی فیلدها را بررسی کنید." });
        if (FormLayoutStore.HiddenFieldConflict(form, layout!, materials.YarnDefinitions) is { } conflict)
            return BadRequest(new { error = conflict });
        layouts.Write(form, layout);
        return new NoContentResult();
    }

    public IActionResult OnPostRemove(string form)
    {
        if (!Available(form)) return NotFound();
        if (!access.IsAdmin) return Forbid();
        layouts.Write(form, null);
        return new NoContentResult();
    }

    private bool Available(string form) => form is "yarn-catalog" or "service-catalog" or "product-pricing" or "temporary-pricing" or "legacy-pricing" || config.GetValue<bool>("Features:ProductionAnalysis") &&
        form is "production-analysis" or "fabric-catalog";
}
