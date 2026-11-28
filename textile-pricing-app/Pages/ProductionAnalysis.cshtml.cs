using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.RazorPages;
using TextilePricingApp.Models;
using TextilePricingApp.Services;

namespace TextilePricingApp.Pages;

public sealed class ProductionAnalysisModel(IConfiguration config, ProductionAnalysisRepository production,
    AnalysisRepository products, ProductGroupRepository groups, PageAccessService access) : PageModel
{
    [BindProperty]
    public ProductionAnalysisInput Input { get; set; } = new();

    public ProductRecipe? CurrentProduct { get; private set; }
    public IReadOnlyList<ProductTypeOption> ProductTypes => FabricCatalogView.Types;
    public IReadOnlyList<ProductionDraft> Drafts { get; private set; } = [];
    public IReadOnlyDictionary<int, ProductionYarn> Yarns { get; private set; } = new Dictionary<int, ProductionYarn>();
    public ProductionEstimate? Estimate { get; private set; }
    public IReadOnlyDictionary<int, string> PendingYarnLabels { get; private set; } = new Dictionary<int, string>();
    public bool CanDefineYarn => access.CanEdit("Materials");
    public string YarnLabel(int? id) => id is not int key ? "" :
        Yarns.TryGetValue(key, out var yarn) ? $"{yarn.CatalogCode ?? yarn.MaterialId.ToString()} — {yarn.Name}" : PendingYarnLabels.GetValueOrDefault(key, "");

    public IActionResult OnGetYarnOptions(string? search, int offset = 0)
    {
        if (!Enabled) return NotFound();
        if (!CanEdit) return Forbid();
        if (offset < 0 || search?.Length > 120) return BadRequest();
        var (items, hasMore) = production.FindYarnChoices(search, offset);
        return new JsonResult(new { items, hasMore });
    }

    public IReadOnlyList<string> ProductGroups { get; private set; } = [];
    public bool StartInEntry { get; private set; }
    public int? ReturnDraftId { get; private set; }
    public (int Beams, int YarnTypes) Limits { get; private set; }
    public bool CanEdit => access.CanEdit("ProductionAnalysis");
    public int EditorUserId => access.UserId;
    public bool CanReviewYarns => access.CanView("ProductionYarns");
    private bool Enabled => config.GetValue<bool>("Features:ProductionAnalysis");

    public IActionResult OnGet(int? draft, bool entry = false, int? returnDraft = null)
    {
        if (!Enabled)
        {
            return NotFound();
        }

        var saved = draft.HasValue ? production.Load(draft.Value) : null;
        if (draft.HasValue && saved is null)
        {
            return NotFound();
        }

        Input = saved ?? new()
        {
            UseSuggestedWeftWaste = true,
            AnalysisDate = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeBySystemTimeZoneId(DateTimeOffset.UtcNow, "Asia/Tehran").DateTime),
            CycleCapacity = Math.Clamp(config.GetValue("ProductionAnalysis:CycleCapacity", 8), 1, 12),
            PickExtraCm = Math.Clamp(config.GetValue("ProductionAnalysis:PickExtraCm", 10m), 0, 3000),
            Beams = [new() { Slot = ProductionBeamSlot.Single, YarnTypes = 1, Steps = [new()] }],
            Weft = [new()]
        };
        StartInEntry = entry && CanEdit && saved is null;
        LoadChoices();
        if (StartInEntry) SetReturnDraft(returnDraft);
        if (saved is not null)
        {
            var result = ProductionEstimator.Calculate(Input, Yarns);
            Estimate = result.Estimate;
            foreach (var (field, message) in result.Errors)
            {
                ModelState.AddModelError(field, message);
            }
        }
        return Page();
    }

    public IActionResult OnPostCreateProduct([Bind(Prefix = "Catalog")] ProductRecipeInput input)
    {
        if (!Enabled) return NotFound();
        if (!CanEdit) return Forbid();
        if (input.ProductType == ProductType.Commercial)
        {
            return BadRequest(new { error = ProductionAnalysisRepository.CommercialProductMessage });
        }

        var existing = input.Id > 0 ? products.GetById(input.Id) : null;
        var statusSelection = Request.Form["Catalog.StatusSelection"].ToString();
        if (input.ProductType == ProductType.Laminated || statusSelection == "Laminated")
        {
            if (statusSelection != "Laminated" || existing?.ProductType != ProductType.Laminated ||
                input.ProductType != ProductType.Laminated)
                return BadRequest(new { error = "ثبت ترکیب لمینتی از مسیر فروش انجام می‌شود." });
            input.ProductStatus = existing.ProductStatus;
        }
        else
        {
            if (statusSelection is not ("ReadyForSale" or "SemiFinished"))
                return BadRequest(new { error = "وضعیت پارچه را انتخاب کنید." });
            input.ProductStatus = Enum.Parse<ProductStatus>(statusSelection);
        }

        var code = input.Code?.Trim() ?? "";
        var name = input.Name?.Trim() ?? "";
        var group = groups.GetAll().FirstOrDefault(row =>
            string.Equals(row.Name, input.ProductGroupName?.Trim(), StringComparison.CurrentCultureIgnoreCase));
        if (code.Length is 0 or > 80 || name.Length is 0 or > 250 || group is null ||
            input.Id < 0 || ModelState["Catalog.Id"]?.Errors.Count > 0 ||
            ModelState["Catalog.ProductType"]?.Errors.Count > 0 || !ProductTypeCatalog.CanSave(input.ProductType) || !MeasurementUnitCatalog.IsValid(input.MeasurementUnit))
        {
            return BadRequest(new { error = "کد، نام، گروه، نوع و واحد معتبر کالا را وارد کنید." });
        }

        // Only register identity and catalog fields here. The technical draft is stored separately.
        // Opening the draft catalog also ensures its migration has run before the uniqueness check.
        production.Drafts();
        var catalog = new ProductRecipeInput
        {
            Id = input.Id, Code = code, Name = name, ProductGroupName = group.Name, ProductType = input.ProductType,
            MeasurementUnit = input.MeasurementUnit, ProductStatus = input.ProductStatus
        };
        int id;
        try
        {
            id = input.Id > 0 ? products.ChangeProductionCatalog(input.Id, catalog) : products.Save(catalog, requireUniqueCatalogCode: true);
        }
        catch (InvalidOperationException error)
        {
            return new JsonResult(new { error = error.Message }) { StatusCode = StatusCodes.Status422UnprocessableEntity };
        }
        if (id == 0)
        {
            return new JsonResult(new { error = "این کد قبلاً ثبت یا در پیش‌نویس رزرو شده است. کالا یا پیش‌نویس موجود را انتخاب کنید." })
            {
                StatusCode = StatusCodes.Status409Conflict
            };
        }

        return new JsonResult(new { id, code, name, group = group.Name, type = input.ProductType.ToString(),
            typeLabel = ProductTypeCatalog.Label(input.ProductType), unit = input.MeasurementUnit,
            status = input.ProductType == ProductType.Laminated ? "Laminated" : input.ProductStatus.ToString(), statusLabel = FabricCatalogView.StatusLabel(input.ProductType, input.ProductStatus) });
    }

    public IActionResult OnPostDeleteCatalogProduct(int id)
    {
        if (!Enabled) return NotFound();
        if (!CanEdit) return Forbid();
        try
        {
            products.ChangeProductionCatalog(id, null);
            return new JsonResult(new { id });
        }
        catch (InvalidOperationException error)
        {
            return new JsonResult(new { error = error.Message }) { StatusCode = StatusCodes.Status422UnprocessableEntity };
        }
    }

    public IActionResult OnPostPreview()
    {
        if (!Enabled)
        {
            return NotFound();
        }

        if (!CanEdit)
        {
            return Forbid();
        }

        if (Input.ProductType == ProductType.Commercial ||
            Input.ExistingProductId is int productId && products.GetById(productId)?.ProductType == ProductType.Commercial)
        {
            return new JsonResult(new { estimate = (ProductionEstimate?)null, errors = new Dictionary<string, string>
            {
                ["Input.ProductType"] = ProductionAnalysisRepository.CommercialProductMessage
            } });
        }

        if (Input.DraftProductId is int draftId && production.Load(draftId) is null) return NotFound();

        var yarns = production.Yarns();
        var result = ProductionEstimator.Calculate(Input, yarns);
        var errors = result.Errors.ToDictionary(pair => pair.Key, pair => pair.Value);
        foreach (var (field, message) in production.ValidateLimits(Input, yarns))
            errors[field] = message;
        foreach (var state in ModelState.Where(entry => entry.Value?.Errors.Count > 0))
        {
            errors[state.Key] = "ورودی عددی یا قالب مقدار معتبر نیست.";
        }
        return new JsonResult(new { estimate = errors.Count == 0 ? result.Estimate : null, errors });
    }

    public IActionResult OnPostSave(int? returnDraft = null)
    {
        if (!Enabled)
        {
            return NotFound();
        }

        if (!CanEdit)
        {
            return Forbid();
        }

        if (!Input.ExistingProductId.HasValue && !Input.DraftProductId.HasValue)
        {
            ModelState.AddModelError("Input.ExistingProductId", "کالا را انتخاب کنید یا با دکمهٔ «تعریف کالای جدید» در فهرست ثبت کنید.");
        }

        if (ModelState.IsValid)
        {
            try
            {
                var id = production.Save(Input, access.UserId);
                return RedirectToPage(new { draft = id });
            }
            catch (Exception error) when (error is ArgumentException or InvalidOperationException)
            {
                ModelState.AddModelError(string.Empty, error.Message);
            }
        }

        StartInEntry = true;
        LoadChoices();
        SetReturnDraft(returnDraft);
        return Page();
    }

    public IActionResult OnPostRequestYarn(string? description, int? draft)
    {
        if (!Enabled)
        {
            return NotFound();
        }

        if (!CanEdit)
        {
            return Forbid();
        }

        try
        {
            production.RequestYarn(description ?? "", access.UserId);
            TempData["ProductionNotice"] = "درخواست مشخصات نخ برای بررسی مدیر ثبت شد.";
        }
        catch (ArgumentException error)
        {
            TempData["ProductionNotice"] = error.Message;
        }
        return RedirectToPage(new { draft });
    }

    private void SetReturnDraft(int? id)
    {
        ReturnDraftId = id is int draftId && Drafts.Any(draft => draft.Id == draftId) ? draftId : null;
    }

    private void LoadChoices()
    {
        var current = Input.ExistingProductId is int id ? products.GetById(id) : null;
        CurrentProduct = current is not null && FabricCatalogView.Includes(current.ProductType) ? current : null;
        ProductGroups = groups.GetAll().Select(group => group.Name).ToList();
        Limits = production.GetLimits();
        Drafts = production.Drafts();
        Yarns = production.Yarns();
        PendingYarnLabels = Input.Beams.SelectMany(beam => beam.Steps.Select(step => step.YarnId))
            .Concat(Input.Weft.Select(step => step.YarnId)).OfType<int>().Where(id => id < 0)
            .Distinct().ToDictionary(id => id, production.CatalogYarnLabel);
    }
}
