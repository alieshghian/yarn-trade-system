using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.RazorPages;
using TextilePricingApp.Models;
using TextilePricingApp.Services;

namespace TextilePricingApp.Pages;

public sealed partial class ProductionAnalysisModel(IConfiguration config, ProductionAnalysisRepository production,
    AnalysisRepository products, ProductGroupRepository groups, PageAccessService access, MaterialsPdfService pdf, SettingsRepository settings) : PageModel
{
    [BindProperty]
    public ProductionAnalysisInput Input { get; set; } = new();

    [BindProperty] public bool TemporaryCircularKnit { get; set; }
    [BindProperty, Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionDecimalBinder))]
    public decimal? TemporaryKnitGsm { get; set; }
    [BindProperty, Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionDecimalBinder))]
    public decimal? TemporaryKnitMeters { get; set; }

    public bool RequireEnteredWeftCycle => settings.GetRequireEnteredWeftCycle();
    public bool RequireFixedPlanPicks => settings.GetRequireFixedPlanPicks();
    public int WeftCycleCapacity => settings.GetWeftCycleCapacity(config.GetValue("ProductionAnalysis:CycleCapacity", 8));

    public int WeftDensityTolerance => settings.GetWeftDensityTolerance();

    public IActionResult OnPostDensitySettings(int tolerance)
    {
        if (!Enabled) return NotFound();
        if (!CanEdit) return Forbid();
        if (tolerance is < 0 or > 100 || !ModelState.IsValid)
            return BadRequest(new { error = "دامنهٔ تراکم را بین صفر تا صد درصد وارد کنید." });
        settings.SetWeftDensityTolerance(tolerance);
        return new JsonResult(new { tolerance });
    }

    public IActionResult OnPostCycleSettings(int capacity, bool? requireEnteredCycle, bool? requireFixedPlanPicks)
    {
        if (!Enabled) return NotFound();
        if (!CanEdit) return Forbid();
        if (capacity is < 1 or > SettingsRepository.MaximumWeftCycleCapacity)
            return BadRequest(new { error = "ظرفیت نخ پود دستگاه را بین ۱ و ۸ وارد کنید." });
        if (!ModelState.IsValid) return BadRequest();

        settings.SetWeftCycleSettings(capacity, requireEnteredCycle, requireFixedPlanPicks);
        return new JsonResult(new { capacity, requireEnteredCycle = RequireEnteredWeftCycle, requireFixedPlanPicks = RequireFixedPlanPicks });
    }

    public IReadOnlyList<int> PhotoIds => Input.DraftProductId is int productId && Input.BaseVersion > 0
        ? production.PhotoIds(productId, Input.BaseVersion) : [];

    public IActionResult OnGetPhoto(int draft, int version, int photo)
    {
        if (!Enabled) return NotFound();
        if (!access.CanView("ProductionAnalysis")) return Forbid();
        if (production.Load(draft, version) is null || production.ReadPhoto(draft, version, photo) is not { } image)
            return NotFound();

        Response.Headers.CacheControl = "private, no-store";
        Response.Headers.XContentTypeOptions = "nosniff";
        return File(image.Content, image.ContentType);
    }

    public ProductRecipe? CurrentProduct { get; private set; }
    public IReadOnlyList<ProductTypeOption> ProductTypes => FabricCatalogView.Types;
    public IReadOnlyList<ProductionDraft> Drafts { get; private set; } = [];
    public IReadOnlyDictionary<int, ProductionYarn> Yarns { get; private set; } = new Dictionary<int, ProductionYarn>();
    public ProductionTrialContext? Trial { get; private set; }
    public int? SelectedRowId { get; private set; }
    public bool OpenTrial { get; private set; }
    public bool CanEditVersion => CanEdit && (!Input.DraftProductId.HasValue ||
        Drafts.Any(draft => draft.Id == Input.DraftProductId && draft.Version == Input.BaseVersion));
    public bool Worklist { get; private set; }
    public ProductRecipe? LegacyRecipe { get; private set; }
    public ProductionEstimate? Estimate { get; private set; }
    public ProductionQualityReview Quality { get; private set; } = new([], null, null);
    public IReadOnlyList<ProductionYarn> LameYarns => ProductionEstimator.SelectedLame(Input, Yarns);
    public IReadOnlyDictionary<int, string> PendingYarnLabels { get; private set; } = new Dictionary<int, string>();
    public bool CanDefineYarn => access.CanEdit("Materials");
    public string YarnLabel(int? id) => id is not int key ? "" :
        Yarns.TryGetValue(key, out var yarn) ? $"{yarn.CatalogCode ?? yarn.MaterialId.ToString()} — {yarn.Name}" : PendingYarnLabels.GetValueOrDefault(key, "");

    public IActionResult OnGetYarnOptions(string? search, int offset = 0, int? selectedId = null, int? materialId = null,
        LiningYarnRole? liningRole = null, string? liningKind = null)
    {
        if (!Enabled) return NotFound();
        if (!CanEdit) return Forbid();
        if (offset < 0 || search?.Length > 120 || !ModelState.IsValid) return BadRequest();
        string? color = null;
        if (liningRole is not null &&
            (!ProductionColor.TryParseSelection(liningKind, out var type, out color) || type != ProductType.Lining))
            return BadRequest();
        var (items, hasMore) = production.FindYarnChoices(search, offset, selectedId, materialId, liningRole, color);
        return new JsonResult(new { items, hasMore });
    }

    public IReadOnlyList<ProductGroup> ProductGroups { get; private set; } = [];
    public bool StartInEntry { get; private set; }
    public bool EditorPanelOnly { get; private set; }
    public bool HasUnfinished { get; private set; }
    public ProductionUnfinishedAnalysis? UnfinishedForEntry { get; private set; }
    public int? ReturnDraftId { get; private set; }
    public (int Beams, int YarnTypes) Limits { get; private set; }
    public bool CanEdit => access.CanEdit("ProductionAnalysis");
    public int EditorUserId => access.UserId;
    private bool Enabled => config.GetValue<bool>("Features:ProductionAnalysis");

    public IActionResult OnGet(int? draft, bool entry = false, int? returnDraft = null, int? version = null, bool weigh = false, int? recipe = null, bool worklist = false, bool edit = false, int? copyDraft = null, int? copyVersion = null, int? bomDraft = null, int? bomVersion = null, bool bomAlreadyZero = false)
    {
        if (!Enabled)
        {
            return NotFound();
        }

        if (bomDraft is int sourceDraft) return OpenBom(sourceDraft, bomVersion, bomAlreadyZero);

        var unfinished = CanEdit ? production.Unfinished(access.UserId) : null;
        HasUnfinished = unfinished is not null;
        if ((entry || edit) && unfinished is not null)
        {
            UnfinishedForEntry = unfinished;
            Input = unfinished.Input;
            StartInEntry = true;
            LoadChoices();
            SetReturnDraft(unfinished.ReturnDraft);
            foreach (var (key, values) in unfinished.Fields)
                ModelState.SetModelValue(key, values, string.Join(",", values));
            if (CurrentProduct is not null)
            {
                ApplyCatalogIdentity(CurrentProduct);
                Input.WeftPlanPickCount = CatalogDesign(CurrentProduct)?.FixedTotalPicks;
                ModelState.Remove("Input.WeftPlanPickCount");
            }
            return Page();
        }

        if (!entry && !draft.HasValue && !recipe.HasValue &&
            production.LatestWorkbenchVersion(access.UserId, worklist) is { } latest)
        {
            draft = latest.Draft;
            version = latest.Version;
        }
        var saved = draft.HasValue ? production.Load(draft.Value, version) : null;
        if (draft.HasValue && saved is null)
        {
            return NotFound();
        }

        Input = saved ?? new()
        {
            UseSuggestedWeftWaste = true,
            AnalysisDate = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeBySystemTimeZoneId(DateTimeOffset.UtcNow, "Asia/Tehran").DateTime),
            CycleCapacity = WeftCycleCapacity,
            PickExtraCm = Math.Clamp(config.GetValue("ProductionAnalysis:PickExtraCm", 10m), 0, 3000),
            Beams = [new() { Slot = ProductionBeamSlot.Single, YarnTypes = 1, Steps = [new()] }],
            Weft = [new()]
        };
        Worklist = worklist;
        if (saved is null && recipe is int recipeId)
        {
            var legacy = products.GetById(recipeId);
            if (legacy is null || !FabricCatalogView.Includes(legacy.ProductType) || !production.CanStartLegacyAnalysis(recipeId))
                return NotFound();
            LegacyRecipe = legacy;
            Input.ExistingProductId = legacy.Id;
            Input.Code = legacy.Code;
            Input.Description = legacy.Name;
            Input.Group = legacy.ProductGroupName;
            Input.ProductType = legacy.ProductType;
            Input.DyeType = ProductionColor.Normalize(legacy.ProductType, legacy.DyeType);
            Input.Unit = legacy.MeasurementUnit is MeasurementUnitCatalog.Meter or MeasurementUnitCatalog.Kilogram
                ? legacy.MeasurementUnit : MeasurementUnitCatalog.Meter;
            Input.WeftDesign = CatalogDesign(legacy);
            Input.ApplyCatalogConstruction(legacy.KnittedGsm, legacy.KnitMetersPerKg);
            Input.WeftPerCm = Input.WeftDesign?.FixedDensity ?? legacy.WeftDensity;
            if (Input.WeftDesign?.Variable == true)
                Input.WeftZones = Input.WeftDesign.Zones.Select(zone => new FabricWeftZoneInput { Density = zone.Density }).ToList();
            Input.DensityTolerance = WeftDensityTolerance;
        }
        if (copyDraft is int sourceId)
        {
            if (!CanEdit) return Forbid();
            if (!entry || saved is not null || Input.ExistingProductId is null || copyVersion is not > 0)
                return BadRequest();
            var source = production.Load(sourceId, copyVersion);
            if (source is null || !ProductionAnalysisRepository.CopySpecifications(Input, source))
                ModelState.AddModelError(string.Empty, "آنالیز مبنا در دسترس نیست یا ساختار بافت و زون‌های آن با کالای مقصد سازگار نیست.");
        }
        SelectedRowId = saved is not null ? production.WorkbenchRowId(draft, version) : recipe.HasValue ? -recipe.Value : null;
        LoadChoices();
        StartInEntry = CanEdit && (entry && saved is null || edit && saved is not null && CanEditVersion);
        if (StartInEntry)
        {
            SetReturnDraft(returnDraft);
            if (CurrentProduct is not null)
                Input.WeftPlanPickCount = CatalogDesign(CurrentProduct)?.FixedTotalPicks;
            foreach (var step in Input.Beams.SelectMany(beam => beam.Steps))
                step.ExtraPercent += Input.WarpExtraPercent;
            ApplyEntryDefaults();
        }
        if (saved is not null)
        {
            var result = ProductionEstimator.Calculate(Input, Yarns, requireKnitConsumption: false);
            Estimate = result.Estimate;
            Trial = Input.KnittedGsm is null ? production.ReadTrialContext(draft!.Value, version, Yarns) : null;
            OpenTrial = weigh && CanEdit && Trial is not null;
            Quality = production.Review(Input, Estimate, Yarns);
            foreach (var (field, message) in result.Errors)
            {
                ModelState.AddModelError(field, message);
            }
        }
        return Page();
    }

    public IActionResult OnPostCopySources(int target, [FromBody] FabricGridRequest? query)
    {
        if (!Enabled) return NotFound();
        if (!CanEdit) return Forbid();
        var product = products.GetById(target);
        if (product is null || !FabricCatalogView.Includes(product.ProductType)) return NotFound();
        return new JsonResult(production.CopySources(query ?? new(), target, product.KnittedGsm.HasValue,
            product.KnittedGsm is null && CatalogDesign(product)?.Variable == true));
    }

    public IActionResult OnGetEditorPanel(int? draft, int? version, int? recipe, bool worklist = false)
    {
        if (draft.HasValue == recipe.HasValue) return BadRequest();
        var page = OnGet(draft, version: version, recipe: recipe, worklist: worklist);
        if (page is PageResult)
        {
            EditorPanelOnly = true;
            Response.Headers.CacheControl = "no-store";
        }
        return page;
    }

    public IActionResult OnPostWorkbenchGrid([FromBody] FabricGridRequest? query, bool worklist = false)
        => Enabled ? new JsonResult(production.QueryWorkbench(query ?? new(), worklist)) : NotFound();

    public async Task<IActionResult> OnGetReportAsync(bool download, string? grid, bool worklist, CancellationToken cancellationToken)
    {
        if (!Enabled) return NotFound();
        const int size = 100;
        var query = new FabricGridRequest(PageSize: size);
        if (!string.IsNullOrWhiteSpace(grid))
        {
            try
            {
                query = System.Text.Json.JsonSerializer.Deserialize<FabricGridRequest>(grid,
                    new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web)) ?? query;
            }
            catch (System.Text.Json.JsonException)
            {
                return BadRequest();
            }
        }
        query = query with { Page = 1, PageSize = size, FocusId = null, OptionsColumn = null, OptionsSearch = null };
        var first = production.QueryWorkbench(query, worklist);
        var rows = first.Items.ToList();
        for (var page = 2; (page - 1) * size < first.Total; page++)
            rows.AddRange(production.QueryWorkbench(query with { Page = page }, worklist).Items);
        var date = DateTime.Now;
        var calendar = new System.Globalization.PersianCalendar();
        var bytes = await pdf.RenderAsync(new
        {
            title = "کارتابل آنالیز و راستی‌آزمایی تولید",
            date = $"{calendar.GetYear(date):0000}/{calendar.GetMonth(date):00}/{calendar.GetDayOfMonth(date):00}",
            query = query.Search ?? "",
            production = true,
            rows = rows.Select(row => new { code = row.Code, name = row.Name, analysisNumber = row.AnalysisNumber, version = row.Version,
                status = row.Status, estimated = row.EstimatedWeight, actual = row.ActualWeight, difference = row.Difference })
        }, cancellationToken);
        return download ? File(bytes, "application/pdf", "production-analysis.pdf") : File(bytes, "application/pdf");
    }

    public IActionResult OnPostDelete(int draft, int version)
    {
        if (!Enabled) return NotFound();
        if (!CanEdit) return Forbid();
        try
        {
            production.DeleteWorkbenchVersion(draft, version);
            TempData["ProductionNotice"] = "نسخهٔ انتخاب‌شده حذف شد.";
            return new JsonResult(new { deleted = true });
        }
        catch (ArgumentException error)
        {
            return BadRequest(new { error = error.Message });
        }
    }

    public IActionResult OnPostTrial(int draft, int version, [Bind(Prefix = "TrialInput")] ProductionTrialInput input)
    {
        if (!Enabled) return NotFound();
        if (!CanEdit) return Forbid();
        if (!ModelState.IsValid) return BadRequest(new { error = "اطلاعات عددی آزمون را بررسی کنید." });
        try
        {
            var id = production.SaveTrial(draft, version, input, access.UserId);
            TempData["ProductionNotice"] = "آزمون مصرف واقعی ثبت و به همین نسخه پیوست شد.";
            return new JsonResult(new { id, url = Url.Page("/ProductionAnalysis", new { draft, version }) });
        }
        catch (ArgumentException error)
        {
            return BadRequest(new { error = error.Message });
        }
    }

    public bool CanAddProductGroup => CanEdit && access.CanEdit("ProductGroups");
    public bool CanViewProductGroups => access.CanView("ProductGroups");

    public IActionResult OnGetGroupChoices() => Enabled
        ? new JsonResult(groups.GetAll().Select(group => new { group.Name, FabricColor = group.FabricColor.ToString() }))
        : NotFound();

    public IActionResult OnPostCreateGroup(string? name, string? catalogProductionKind = null)
    {
        if (!Enabled) return NotFound();
        if (!CanAddProductGroup) return Forbid();
        var value = name?.Trim();
        if (string.IsNullOrEmpty(value) || value.Length > 150) return BadRequest();
        if (groups.GetAll().Any(group => string.Equals(group.Name, value, StringComparison.OrdinalIgnoreCase))) return StatusCode(StatusCodes.Status409Conflict);
        FabricGroupColor? fabricColor = null;
        if (catalogProductionKind is not null)
        {
            if (!ProductionColor.TryParseSelection(catalogProductionKind, out var family, out var color) || family == ProductType.Lining)
                return BadRequest();
            fabricColor = color == ProductionColor.Dyed ? FabricGroupColor.Dyed : FabricGroupColor.Colored;
        }
        try { groups.Add(new ProductGroupInput { Name = value, FabricColor = fabricColor }); }
        catch (Microsoft.Data.Sqlite.SqliteException error) when (error.SqliteErrorCode == 19) { return StatusCode(StatusCodes.Status409Conflict); }
        var added = groups.GetAll().Single(group => group.Name == value);
        return new JsonResult(new { name = value, FabricColor = added.FabricColor.ToString() });
    }

    public IActionResult OnGetCatalogCode(string? code, int id = 0)
    {
        if (!Enabled) return NotFound();
        if (!CanEdit) return Forbid();
        var value = code?.Trim() ?? "";
        var conflict = value.Length is > 0 and <= 80 ? products.FindCatalogCodeConflict(value, id) : null;
        return new JsonResult(new { error = conflict is null ? null : DuplicateCatalogCode(conflict) });
    }

    private static string DuplicateCatalogCode(string code) =>
        $"این کد تکراری است. کد «{code}» قبلاً ثبت شده یا برای پیش‌نویس رزرو شده است.";

    public IActionResult OnPostCreateProduct([Bind(Prefix = "Catalog")] ProductRecipeInput input, bool catalogNameOnly = false, string? catalogProductionKind = null, int? catalogFixedPlanPicks = null)
    {
        if (!Enabled) return NotFound();
        if (!CanEdit) return Forbid();
        if (catalogNameOnly)
        {
            if (input.Id <= 0 || string.IsNullOrWhiteSpace(input.Name)) return BadRequest(new { error = "نام پارچه را وارد کنید." });
            if (ModelState["catalogFixedPlanPicks"]?.Errors.Count > 0)
                return BadRequest(new { error = "تعداد کل پود نقشه باید عدد صحیح باشد." });
            var current = products.GetById(input.Id);
            if (current is null) return NotFound();
            string? selectedColor = null;
            string? selectedGroup = null;
            if (catalogProductionKind is not null)
            {
                if (!ProductionColor.TryParseSelection(catalogProductionKind, out var family, out var linkedColor) ||
                    family != ProductionColor.Family(current.ProductType))
                    return BadRequest(new { error = "حالت رنگ مجاز را برای نوع فعلی پارچه انتخاب کنید.", field = "kind" });
                selectedColor = linkedColor;
                if (!current.KnittedGsm.HasValue)
                {
                    var linkedGroupName = Request.Form.ContainsKey("Catalog.ProductGroupName")
                        ? input.ProductGroupName : current.ProductGroupName;
                    selectedGroup = FindWovenGroup(linkedGroupName, linkedColor)?.Name;
                    if (selectedGroup is null) return InvalidFabricGroup();
                }
            }
            try
            {
                products.ChangeProductionCatalog(input.Id, input, nameOnly: true, fixedPlanPicks: catalogFixedPlanPicks,
                    catalogDyeType: selectedColor, catalogGroup: selectedGroup);
            }
            catch (InvalidOperationException error)
            {
                return new JsonResult(new { error = error.Message }) { StatusCode = StatusCodes.Status422UnprocessableEntity };
            }
            var saved = products.GetById(input.Id);
            if (saved is null) return NotFound();
            var bomIdentity = production.BomIdentity(saved.Id, saved.Code);
            return new JsonResult(new { id = saved.Id, code = saved.Code, name = saved.Name,
                bomDigitIndex = bomIdentity?.DigitIndex, standardBomCode = ProductionAnalysisRepository.IsStandardBomCode(saved.Code, bomIdentity?.DigitIndex),
                group = saved.ProductGroupName, layerType = saved.LayerType, type = saved.ProductType.ToString(), typeLabel = ProductionColor.Label(saved.ProductType, saved.DyeType), productionKind = ProductionColor.Selection(saved.ProductType, saved.CatalogDyeType ?? saved.DyeType), catalogColorDefined = saved.CatalogDyeType is not null,
                unit = saved.MeasurementUnit, knittedGsm = saved.KnittedGsm, knitMetersPerKg = saved.KnitMetersPerKg,
                knitFinishedWidthCm = saved.KnitFinishedWidthCm, knitGramsPerMeter = FabricCatalogView.KnitGramsPerMeter(saved.KnitMetersPerKg),
                weftDesign = saved.WeftDesign, legacyDensity = saved.WeftDensity, nameOnly = true,
                status = saved.ProductType == ProductType.Laminated ? "Laminated" : saved.ProductStatus.ToString(),
                statusLabel = FabricCatalogView.StatusLabel(saved.ProductType, saved.ProductStatus) });
        }
        var existing = input.Id > 0 ? products.GetById(input.Id) : null;
        var code = input.Code?.Trim() ?? "";
        if (code != existing?.Code && code.Length is > 0 and <= 80 &&
            products.FindCatalogCodeConflict(code, input.Id) is { } conflict)
            return new JsonResult(new { error = DuplicateCatalogCode(conflict), field = "code" })
                { StatusCode = StatusCodes.Status409Conflict };
        if ((existing is null || code != existing.Code || input.IsCircularKnit != existing.KnittedGsm.HasValue) &&
            FabricCatalogView.NewCodeError(code, input.IsCircularKnit) is { } codeError)
            return BadRequest(new { error = codeError, field = "code" });
        if (input.ProductType == ProductType.Commercial && catalogProductionKind is null && Request.Form.ContainsKey("Catalog.ProductType"))
            return BadRequest(new { error = ProductionAnalysisRepository.CommercialProductMessage });
        if (!ProductionColor.TryParseSelection(catalogProductionKind, out var type, out var color))
            return BadRequest(new { error = "نوع محصول و حالت رنگ آن را انتخاب کنید.", field = "kind" });
        if (input.IsCircularKnit && type != ProductType.Lining)
            return BadRequest(new { error = "برای گردباف، آستری رنگی، سفید یا رنگرزی را انتخاب کنید.", field = "kind" });
        if (!input.IsCircularKnit && type != ProductionColor.Family(existing?.ProductType ?? ProductType.WeavingAndFinishing))
            return BadRequest(new { error = "نوع محصول را متناسب با نوع بافت انتخاب کنید.", field = "kind" });
        input.ProductType = existing?.ProductType == ProductType.Dyeing && type == ProductType.WeavingAndFinishing
            ? ProductType.Dyeing : type;
        input.DyeType = color;

        if (input.IsCircularKnit)
        {
            if (FabricCatalogView.KnitGramsPerMeter(input.KnitMetersPerKg) is null)
                return BadRequest(new { error = "طول یک کیلو پارچهٔ گردباف را بر حسب متر وارد کنید." });
            input.KnitFinishedWidthCm ??= FabricCatalogView.DefaultKnitFinishedWidthCm;
            if (ModelState["Catalog.KnitFinishedWidthCm"]?.Errors.Count > 0 ||
                FabricCatalogView.KnitActualGsm(input.KnitMetersPerKg, input.KnitFinishedWidthCm) is not decimal actual)
                return BadRequest(new { error = "عرض تکمیل پارچه را به سانتی‌متر و بزرگ‌تر از صفر وارد کنید." });
            input.KnittedGsm = FabricCatalogView.KnitNominalGsm(actual);
            if (!FabricCatalogView.KnitWeightMatches(actual, input.KnittedGsm.Value))
                return BadRequest(new { error = FabricCatalogView.KnitWeightError });

            input.ProductGroupName = FabricCatalogView.CircularKnitGroup;
            input.ProductType = FabricCatalogView.CircularKnitProductType;
            input.MeasurementUnit = MeasurementUnitCatalog.Kilogram;
            ModelState.Remove("Catalog.ProductType");
        }
        else if (Request.Form.ContainsKey("Catalog.IsCircularKnit"))
        {
            input.MeasurementUnit = MeasurementUnitCatalog.Meter;
        }
        if (input.ProductType == ProductType.Commercial)
        {
            return BadRequest(new { error = ProductionAnalysisRepository.CommercialProductMessage });
        }

        var statusSelection = Request.Form["Catalog.StatusSelection"].ToString();
        if (input.IsCircularKnit)
        {
            input.ProductStatus = FabricCatalogView.CircularKnitStatus;
        }
        else if (statusSelection == "Laminated")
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

        var bomStem = input.Id == 0 && !input.IsCircularKnit ? ProductionAnalysisRepository.BomStemFromManualZero(code) : null;
        var name = FabricCatalogView.FabricShortName(input.Name ?? "");
        var groupName = input.IsCircularKnit ? FabricCatalogView.CircularKnitGroup : FindWovenGroup(input.ProductGroupName, color)?.Name;
        if (groupName is null) return InvalidFabricGroup();
        if (code.Length is 0 or > 80 || name.Length is 0 or > 250 ||
            input.Id < 0 || ModelState["Catalog.Id"]?.Errors.Count > 0 ||
            ModelState["Catalog.ProductType"]?.Errors.Count > 0 || !ProductTypeCatalog.CanSave(input.ProductType) || !MeasurementUnitCatalog.IsValid(input.MeasurementUnit))
        {
            return BadRequest(new { error = "کد، نام، گروه، نوع و واحد معتبر کالا را وارد کنید." });
        }

        FabricWeftDesign? design = null;
        var designValue = input.IsCircularKnit ? "" : Request.Form["Catalog.WeftDesign"].ToString();
        var requirePlan = !input.IsCircularKnit && RequireFixedPlanPicks;
        if (!input.IsCircularKnit && designValue.Length == 0)
        {
            if (existing is null || CatalogDesign(existing) is not { } currentDesign)
                return BadRequest(new { error = "تراکم ثابت یا طرح تراکم متغیر پارچه را وارد کنید." });
            if (currentDesign.ValidationError(requireFixedTotalPicks: requirePlan) is { } currentError)
                return BadRequest(new { error = currentError });
        }
        if (designValue.Length > 0)
        {
            if (designValue.Length > 8000) return BadRequest(new { error = "اطلاعات طرح پود معتبر نیست." });
            try
            {
                design = System.Text.Json.JsonSerializer.Deserialize<FabricWeftDesign>(designValue, new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web));
            }
            catch (System.Text.Json.JsonException)
            {
                return BadRequest(new { error = "اطلاعات طرح پود معتبر نیست." });
            }
            if (design is null) return BadRequest(new { error = "اطلاعات طرح پود معتبر نیست." });
            if (design.ValidationError(requireFixedTotalPicks: requirePlan) is { } designError) return BadRequest(new { error = designError });
        }

        name = FabricCatalogView.FabricFullName(name, input.IsCircularKnit ? input.KnittedGsm : null,
            design ?? existing?.WeftDesign, existing?.WeftDensity ?? 0);
        if (name.Length > 250) return BadRequest(new { error = "نام کامل کالا باید حداکثر ۲۵۰ نویسه باشد." });

        // Register the catalog definition independently of the technical draft.
        // Opening the draft catalog also ensures its migration has run before the uniqueness check.
        production.Drafts();
        var catalog = new ProductRecipeInput
        {
            Id = input.Id, Code = code, Name = name, ProductGroupName = groupName, ProductType = input.ProductType,
            MeasurementUnit = input.MeasurementUnit, ProductStatus = input.ProductStatus, WeftDesign = design,
            LayerType = input.ProductType == ProductType.Laminated ? "دولایه" :
                input.IsCircularKnit ? "تک لایه" :
                (Request.Form.ContainsKey("Catalog.LayerType") ? input.LayerType : existing?.LayerType) == "دولایه" ? "دولایه" : "تک لایه",
            DyeType = ProductionColor.Normalize(input.ProductType, input.DyeType),
            KnittedGsm = input.IsCircularKnit ? input.KnittedGsm : null,
            KnitMetersPerKg = input.IsCircularKnit ? input.KnitMetersPerKg : null,
            KnitFinishedWidthCm = input.IsCircularKnit ? input.KnitFinishedWidthCm : null
        };
        int id;
        try
        {
            id = input.Id > 0 ? products.ChangeProductionCatalog(input.Id, catalog, catalogDyeType: color)
                : products.Save(catalog, requireUniqueCatalogCode: true, bomStem: bomStem, catalogDyeType: color);
        }
        catch (InvalidOperationException error)
        {
            return new JsonResult(new { error = error.Message }) { StatusCode = StatusCodes.Status422UnprocessableEntity };
        }
        if (id == 0)
        {
            return new JsonResult(new { error = DuplicateCatalogCode(products.FindCatalogCodeConflict(code, input.Id) ?? code), field = "code" })
            {
                StatusCode = StatusCodes.Status409Conflict
            };
        }

        var savedBom = production.BomIdentity(id, code);
        return new JsonResult(new { id, code, name, group = groupName, layerType = catalog.LayerType, type = input.ProductType.ToString(),
            bomDigitIndex = savedBom?.DigitIndex, standardBomCode = ProductionAnalysisRepository.IsStandardBomCode(code, savedBom?.DigitIndex),
            typeLabel = ProductionColor.Label(input.ProductType, catalog.DyeType), productionKind = ProductionColor.Selection(input.ProductType, catalog.DyeType), catalogColorDefined = true, unit = input.MeasurementUnit, knittedGsm = catalog.KnittedGsm, knitMetersPerKg = catalog.KnitMetersPerKg,
            knitFinishedWidthCm = catalog.KnitFinishedWidthCm,
            knitGramsPerMeter = FabricCatalogView.KnitGramsPerMeter(catalog.KnitMetersPerKg), weftDesign = design ?? existing?.WeftDesign, legacyDensity = existing?.WeftDensity ?? 0,
            status = input.ProductType == ProductType.Laminated ? "Laminated" : input.ProductStatus.ToString(), statusLabel = FabricCatalogView.StatusLabel(input.ProductType, input.ProductStatus) });
    }

    private ProductGroup? FindWovenGroup(string? name, string color) => groups.GetAll().FirstOrDefault(group =>
        string.Equals(group.Name, name?.Trim(), StringComparison.CurrentCultureIgnoreCase) && group.AllowsWovenColor(color));

    private IActionResult InvalidFabricGroup() =>
        BadRequest(new { error = "گروه محصول متناسب با نوع انتخاب‌شده را انتخاب کنید.", field = "group" });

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

    public IActionResult OnPostPreview(int? bomDraft = null, int? bomVersion = null, bool bomAlreadyZero = false)
    {
        if (!Enabled)
        {
            return NotFound();
        }

        if (!CanEdit)
        {
            return Forbid();
        }

        string? bomDensityError = null;
        if (bomDraft is int sourceDraft)
        {
            try
            {
                var plan = production.BomPlan(sourceDraft, bomVersion, bomAlreadyZero);
                var candidate = production.PrepareBom(plan, BomDate(), Input.Weft.Select(step => step.YarnId).ToArray(), Input.WeftPerCm);
                Input = candidate.Input;
                bomDensityError = candidate.DensityError;
            }
            catch (Exception error) when (error is ArgumentException or InvalidOperationException)
            {
                return new JsonResult(new { errors = new Dictionary<string, string> { [string.Empty] = error.Message } });
            }
        }
        if (Input.ProductType == ProductType.Commercial ||
            Input.ExistingProductId is int productId && products.GetById(productId)?.ProductType == ProductType.Commercial)
        {
            return new JsonResult(new { estimate = (ProductionEstimate?)null, errors = new Dictionary<string, string>
            {
                ["Input.ProductKind"] = ProductionAnalysisRepository.CommercialProductMessage
            } });
        }

        if (Input.DraftProductId is int draftId && production.Load(draftId) is null) return NotFound();

        var yarns = production.Yarns();
        if (!bomDraft.HasValue)
        {
            ApplyPostedCatalog();
            ApplyEntryDefaults();
            DeriveWarpYarnTypes(yarns);
        }
        var result = ProductionEstimator.Calculate(Input, yarns, requireKnitConsumption: false, preview: true);
        var errors = result.Errors.ToDictionary(pair => pair.Key, pair => pair.Value);
        if (bomDensityError is not null) errors["Input.WeftPerCm"] = bomDensityError;
        // The repeat total is checked when saving. While entering rows it is normal for it to be incomplete.
        if (errors.GetValueOrDefault("Input.WeftPickCount") == ProductionEstimator.WeftRepeatTotalError)
            errors.Remove("Input.WeftPickCount");
        foreach (var (field, message) in production.ValidateLimits(Input, yarns))
            errors[field.Replace(".YarnTypes", ".PatternStageCount", StringComparison.Ordinal)] = message;
        foreach (var state in ModelState.Where(entry => entry.Key != "Input.Description" && entry.Value?.Errors.Count > 0))
        {
            errors[state.Key] = "ورودی عددی یا قالب مقدار معتبر نیست.";
        }
        var lameYarns = ProductionEstimator.SelectedLame(Input, yarns).Select(yarn => new
        {
            yarn.Id, yarn.Name, Verified = yarn.VerifiedGramsPerYarnMeter.HasValue
        });
        const string planField = "Input.WeftPlanPickCount";
        var estimate = result.Estimate ?? ProductionEstimator.CalculatePartial(Input, yarns);
        var provisionalWeftPlan = estimate is not null && errors.ContainsKey(planField);
        var weights = estimate is null ? null : new ProductionWeightReport(estimate);
        var quality = production.Review(Input, result.Estimate, yarns);
        var bomZoneDensities = bomDraft.HasValue && Input.WeftDesign?.Variable == true
            ? Input.WeftZones.Select(zone => zone.Density).ToArray() : null;
        return new JsonResult(new { estimate, weights, errors, lameYarns, quality, provisionalWeftPlan, bomZoneDensities });
    }

    public async Task<IActionResult> OnPostKeepUnfinishedAsync(int? returnDraft, string? unfinishedToken, List<IFormFile>? photos)
    {
        if (!Enabled) return NotFound();
        if (!CanEdit || !CanEditVersion) return Forbid();
        var previous = production.Unfinished(access.UserId);
        if (previous?.Token != unfinishedToken)
            return new JsonResult(new { error = "ابتدا آنالیز نیمه‌تمام را ادامه دهید." }) { StatusCode = 409 };

        try
        {
            ApplyPostedCatalog();
            ApplyEntryDefaults();
            var images = previous?.Photos ?? [];
            images.AddRange((await ReadPhotos(photos, HttpContext.RequestAborted))
                .Select(photo => new ProductionUnfinishedPhoto(photo.Content, photo.ContentType)));
            if (PhotoIds.Count + images.Count > ProductionAnalysisRepository.MaximumPhotos)
                throw new ArgumentException("حداکثر ۵ عکس برای هر آنالیز مجاز است.");
            var fields = Request.Form.Where(field => field.Key.StartsWith("Input.", StringComparison.Ordinal))
                .ToDictionary(field => field.Key, field => field.Value.Select(value => value ?? "").ToArray());
            if (fields.Sum(field => (long)field.Key.Length + field.Value.Sum(value => (long)value.Length)) > 262144)
                throw new ArgumentException("حجم اطلاعات آنالیز نیمه‌تمام بیش از حد مجاز است.");
            var token = Guid.NewGuid().ToString("N");
            production.KeepUnfinished(access.UserId, unfinishedToken, new(token,
                Input, Input.DraftProductId ?? returnDraft, fields, images));
            return new JsonResult(new { token });
        }
        catch (ArgumentException error)
        {
            return BadRequest(new { error = error.Message });
        }
        catch (InvalidOperationException error)
        {
            return new JsonResult(new { error = error.Message }) { StatusCode = 409 };
        }
    }

    public IActionResult OnGetUnfinishedPhoto(string token, int index)
    {
        if (!Enabled) return NotFound();
        if (!CanEdit) return Forbid();
        var checkpoint = production.Unfinished(access.UserId);
        if (checkpoint is null || checkpoint.Token != token || index < 0 || index >= checkpoint.Photos.Count) return NotFound();
        var photo = checkpoint.Photos[index];
        return File(photo.Content, photo.ContentType);
    }

    public async Task<IActionResult> OnPostSaveAsync(int? returnDraft = null, List<IFormFile>? photos = null, string? unfinishedToken = null, string? lowWeftConfirmation = null)
    {
        if (!Enabled)
        {
            return NotFound();
        }

        if (!CanEdit)
        {
            return Forbid();
        }

        var checkpoint = production.Unfinished(access.UserId);
        if (checkpoint?.Token != unfinishedToken)
            return StatusCode(409, "ابتدا آنالیز نیمه‌تمام را ادامه دهید و ذخیره کنید.");
        UnfinishedForEntry = checkpoint;
        HasUnfinished = checkpoint is not null;
        var yarns = production.Yarns();
        ApplyPostedCatalog();
        ApplyEntryDefaults();
        DeriveWarpYarnTypes(yarns);
        if (Input.TemporaryCode)
        {
            if (string.IsNullOrWhiteSpace(Input.TemporaryDesigner) || string.IsNullOrWhiteSpace(Input.TemporaryDescription) ||
                string.IsNullOrWhiteSpace(Input.Code))
                ModelState.AddModelError("Input.TemporaryCode", "کد موقت، نام طراح و شرح پارچه الزامی است.");
            if (!Input.DraftProductId.HasValue && photos is not { Count: > 0 } && checkpoint?.Photos is not { Count: > 0 })
                ModelState.AddModelError("Photos", "برای کد موقت، دست‌کم یک عکس پارچه الزامی است.");
        }
        if (!Input.TemporaryCode && !Input.ExistingProductId.HasValue && !Input.DraftProductId.HasValue)
        {
            ModelState.AddModelError("Input.ExistingProductId", "کالا را انتخاب کنید یا با دکمهٔ «تعریف کالای جدید» در فهرست ثبت کنید.");
        }
        if (!Input.TemporaryCode && !Input.KnittedGsm.HasValue && Input.ExistingProductId is int linkedId &&
            production.LatestPricingVersion(linkedId)?.Status is null or "آنالیز قدیمی" &&
            (Input.ProductType == ProductType.LegacyProduction ||
                FindWovenGroup(Input.Group, ProductionColor.Normalize(Input.ProductType, Input.DyeType)) is null))
        {
            ModelState.AddModelError("Input.Group",
                "برای ثبت آنالیز این پارچه، ابتدا نوع و گروه متناسب را در فرم «تعریف پارچه» تنظیم کنید.");
        }

        if (Input.KnittedGsm is null && Input.WeftDesign?.Variable != true)
        {
            if (!Input.WeftPickCount.HasValue)
                ModelState.AddModelError("Input.WeftPickCount", "تعداد کل پود سیکل را وارد کنید.");
            if (RequireFixedPlanPicks && !Input.WeftPlanPickCount.HasValue)
                ModelState.AddModelError("Input.WeftPlanPickCount", Input.ExistingProductId.HasValue
                    ? FabricWeftDesign.MissingCatalogTotalPicks : "تعداد کل پود نقشه را وارد کنید.");
            if (Input.WeftStageCount is not (>= 1 and <= 12) || Input.WeftStageCount != Input.Weft.Count)
                ModelState.AddModelError("Input.WeftStageCount", "تعداد مراحل پود باید بین ۱ و ۱۲ و برابر تعداد ردیف‌ها باشد.");
            if (Input.Weft.Any(step => step.YarnId is null or 0 || step.Repeat is not (>= 1 and <= FabricWeftDesign.MaximumPicks)))
                ModelState.AddModelError("Input.Weft", "برای هر مرحلهٔ پود، نخ و تعداد تکرار را وارد کنید.");
        }
        for (var index = 0; index < Input.Beams.Count; index++)
        {
            var beam = Input.Beams[index];
            if (beam.Ends is not > 0 || beam.PatternStageCount != beam.Steps.Count ||
                beam.Steps.Any(step => step.YarnId is null or 0 ||
                    ((beam.Allocation == WarpAllocation.Exact || beam.Steps.Count != 1) && step.Repeat is not > 0)))
                ModelState.AddModelError($"Input.Beams[{index}]", "تعداد سرنخ و مشخصات همهٔ ردیف‌های تار را وارد کنید.");
            if (beam.Allocation == WarpAllocation.Exact && beam.Steps.Sum(step => (long)(step.Repeat ?? 0)) != beam.Ends)
                ModelState.AddModelError($"Input.Beams[{index}].Ends", "جمع سرنخ نخ‌ها باید با تعداد سرنخ چله برابر باشد.");
        }

        if (ModelState.IsValid)
        {
            try
            {
                var calculation = ProductionEstimator.Calculate(Input, yarns);
                Estimate = calculation.Estimate;
                Quality = production.Review(Input, Estimate, yarns);
                foreach (var (field, message) in calculation.Errors)
                    ModelState.AddModelError(field, message);
                if (!Quality.Blocked && Quality.LowWeftConfirmation is { } expected && expected != lowWeftConfirmation)
                    ModelState.AddModelError(string.Empty, "برای ثبت، مصرف کم نخ‌های پود مشخص‌شده را تأیید کنید.");
                if (ModelState.IsValid && !Quality.Blocked)
                {
                    var images = await ReadPhotos(photos, HttpContext.RequestAborted);
                    if (checkpoint is not null) images.AddRange(checkpoint.Photos.Select(photo => (photo.Content, photo.ContentType)));
                    var id = production.Save(Input, access.UserId, images, unfinishedToken);
                    TempData["ProductionDataChanged"] = true;
                    return RedirectToPage(new { draft = id });
                }
                foreach (var issue in Quality.Issues.Where(item => item.Blocking))
                    ModelState.AddModelError(string.Empty, issue.Message);
            }
            catch (Exception error) when (error is ArgumentException or InvalidOperationException)
            {
                ModelState.AddModelError(string.Empty, error.Message);
            }
        }

        StartInEntry = true;
        SelectedRowId = production.WorkbenchRowId(Input.DraftProductId, Input.BaseVersion);
        LoadChoices();
        SetReturnDraft(returnDraft);
        return Page();
    }

    private void DeriveWarpYarnTypes(IReadOnlyDictionary<int, ProductionYarn> yarns)
    {
        foreach (var beam in Input.Beams)
            beam.YarnTypes = Math.Max(1, ProductionYarnMass.CountTypes(beam, yarns));
    }

    private static FabricWeftDesign? CatalogDesign(ProductRecipe product) =>
        product.WeftDesign ?? (FabricWeftDesign.ValidDensity(product.WeftDensity) ? new(product.WeftDensity, null, []) : null);

    private void ApplyPostedCatalog()
    {
        Input.DensityTolerance = WeftDensityTolerance;
        if (Input.TemporaryCode)
        {
            Input.ExistingProductId = null;
            if (TemporaryCircularKnit)
            {
                if (TemporaryKnitGsm is not (> 0 and <= 2000) || TemporaryKnitMeters is not (> 0 and <= 1000))
                    ModelState.AddModelError("Input.TemporaryCode", "وزن اسمی و متر در کیلوگرم گردباف موقت را وارد کنید.");
                Input.ApplyCatalogConstruction(TemporaryKnitGsm, TemporaryKnitMeters);
                Input.Group = FabricCatalogView.CircularKnitGroup;
                Input.ProductType = ProductType.Lining;
                Input.DyeType = ProductionColor.Normalize(Input.ProductType, Input.DyeType);
            }
            else
            {
                Input.Unit = MeasurementUnitCatalog.Meter;
            }
            ModelState.Remove("Input.Unit");
            ModelState.Remove("Input.Group");
            return;
        }
        if (Input.ExistingProductId is not int id || products.GetById(id) is not { } product) return;

        Input.Unit = product.MeasurementUnit;
        ModelState.Remove("Input.Unit");
        Input.WeftPlanPickCount = CatalogDesign(product)?.FixedTotalPicks;
        ModelState.Remove("Input.WeftPlanPickCount");
        var saved = Input.DraftProductId is int draft ? production.Load(draft, Input.BaseVersion) : null;
        Input.WeftDesign = saved?.ExistingProductId == id ? saved.WeftDesign : CatalogDesign(product);
        Input.ApplyCatalogConstruction(product.KnittedGsm, product.KnitMetersPerKg);
        ApplyCatalogIdentity(product, saved);
        if (Input.WeftDesign?.Variable == true)
        {
            Input.WeftPickCount = null;
            Input.WeftPlanPickCount = null;
            Input.StartPick = 1;
            Input.WeftPerCm = 0;
        }
    }

    private void ApplyCatalogIdentity(ProductRecipe product, ProductionAnalysisInput? previous = null)
    {
        Input.Group = product.ProductGroupName;
        Input.ApplyCatalogColor(product, previous);
        ModelState.Remove("Input.Group");
        ModelState.Remove("Input.ProductKind");
        ModelState.Remove("Input.ProductType");
    }

    private void ApplyEntryDefaults()
    {
        Input.RawWidthCm = Input.ReedCm;
        Input.FinishedWidthCm = 0;
        Input.WarpExtraPercent = 0;
        Input.CycleCapacity = WeftCycleCapacity;
        var posting = !HttpMethods.IsGet(Request.Method);
        Input.RequireEnteredWeftCycle = posting && RequireEnteredWeftCycle;
        if (posting && Input.WeftDesign is { Variable: true } design)
        {
            for (var index = 0; index < Math.Min(design.Zones.Count, Input.WeftZones.Count); index++)
            {
                Input.WeftZones[index].Density = design.Zones[index].Density;
                ModelState.Remove($"Input.WeftZones[{index}].Density");
            }
        }
        if (posting && !Input.RequireEnteredWeftCycle && Input.KnittedGsm is null)
        {
            if (Input.WeftDesign?.Variable == true)
            {
                for (var index = 0; index < Input.WeftZones.Count; index++)
                {
                    var picks = Input.Weft.Sum(step => (long)(step.ZoneRepeats.ElementAtOrDefault(index) ?? 0));
                    Input.WeftZones[index].CyclePicks = picks is > 0 and <= FabricWeftDesign.MaximumPicks ? (int)picks : null;
                    ModelState.Remove($"Input.WeftZones[{index}].CyclePicks");
                }
            }
            else
            {
                var picks = Input.Weft.Sum(step => (long)(step.Repeat ?? 0));
                Input.WeftPickCount = picks is > 0 and <= FabricWeftDesign.MaximumPicks ? (int)picks : null;
                ModelState.Remove("Input.WeftPickCount");
            }
        }
        Input.WarpWastePercent = 0;
        Input.WeftWastePercent = 0;
        Input.UseSuggestedWeftWaste = true;
    }

    private static async Task<List<(byte[] Content, string ContentType)>> ReadPhotos(
        List<IFormFile>? photos, CancellationToken cancellationToken)
    {
        var images = new List<(byte[], string)>();
        if (photos is null) return images;
        if (photos.Count > ProductionAnalysisRepository.MaximumPhotos)
            throw new ArgumentException("حداکثر ۵ عکس برای هر آنالیز مجاز است.");

        foreach (var photo in photos)
        {
            if (photo.Length is <= 0 or > ProductionAnalysisRepository.MaximumPhotoBytes)
                throw new ArgumentException("حجم هر عکس باید حداکثر ۵ مگابایت باشد.");
            using var buffer = new MemoryStream((int)photo.Length);
            await photo.CopyToAsync(buffer, cancellationToken);
            var bytes = buffer.ToArray();
            var type = bytes switch
            {
                [0xFF, 0xD8, 0xFF, .., 0xFF, 0xD9] => "image/jpeg",
                [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, ..] => "image/png",
                [0x52, 0x49, 0x46, 0x46, _, _, _, _, 0x57, 0x45, 0x42, 0x50, ..] => "image/webp",
                _ => throw new ArgumentException("عکس پارچه باید از نوع JPEG، PNG یا WebP باشد.")
            };
            images.Add((bytes, type));
        }
        return images;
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
        CurrentBomIdentity = Bom is null && Input.DraftProductId.HasValue && CurrentProduct is { } bomProduct
            ? production.BomIdentity(bomProduct.Id, Input.Code) : null;
        if (CurrentProduct is not null) ApplyCatalogIdentity(CurrentProduct);
        if (Input.KnittedGsm.HasValue) Input.KnitMetersPerKg ??= CurrentProduct?.KnitMetersPerKg;
        ProductGroups = groups.GetAll();
        Limits = production.GetLimits();
        Drafts = production.Drafts();
        Yarns = production.Yarns();
        PendingYarnLabels = Input.Beams.SelectMany(beam => beam.Steps.Select(step => step.YarnId))
            .Concat(Input.Weft.Select(step => step.YarnId)).OfType<int>().Where(id => id < 0)
            .Distinct().ToDictionary(id => id, production.CatalogYarnLabel);
    }
}
