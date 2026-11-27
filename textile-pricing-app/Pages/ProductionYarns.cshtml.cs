using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.RazorPages;
using TextilePricingApp.Models;
using TextilePricingApp.Services;

namespace TextilePricingApp.Pages;

public sealed class ProductionYarnsModel(IConfiguration config, ProductionAnalysisRepository production,
    MaterialRepository materials, PageAccessService access) : PageModel
{
    [BindProperty]
    public ProductionYarnApproval Input { get; set; } = new();

    public IReadOnlyList<ProductionYarnRequest> Requests { get; private set; } = [];
    public IReadOnlyList<MaterialItem> Materials { get; private set; } = [];
    public bool CanEdit => access.CanEdit("ProductionYarns");
    private bool Enabled => config.GetValue<bool>("Features:ProductionAnalysis");

    public IActionResult OnGet()
    {
        if (!Enabled)
        {
            return NotFound();
        }

        Load();
        return Page();
    }

    public IActionResult OnPostApprove()
    {
        if (!Enabled)
        {
            return NotFound();
        }

        if (!CanEdit)
        {
            return Forbid();
        }

        if (ModelState.IsValid)
        {
            try
            {
                if (production.ApproveYarn(Input, access.UserId))
                {
                    return RedirectToPage();
                }

                ModelState.AddModelError(string.Empty, "درخواست در انتظار پیدا نشد یا قبلاً تأیید شده است.");
            }
            catch (ArgumentException error)
            {
                ModelState.AddModelError(string.Empty, error.Message);
            }
        }

        Load();
        return Page();
    }

    private void Load()
    {
        Requests = production.PendingYarns();
        Materials = materials.GetAll().Where(item => item.Kind.Trim() == "نخ").ToList();
    }
}
