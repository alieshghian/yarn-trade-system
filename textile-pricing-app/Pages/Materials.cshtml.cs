using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.RazorPages;
using TextilePricingApp.Models;
using TextilePricingApp.Services;

namespace TextilePricingApp.Pages;

public class MaterialsModel : PageModel
{
    private const string YarnKind = "نخ";
    private const string FabricKind = "پارچه";
    private const string ServiceKind = "خدمت";
    private const string RialUnit = "ریال";
    private const string DollarUnit = "دلار";
    private const string KilogramUnit = "کیلوگرم";
    private const string MeterUnit = "متر";
    private readonly MaterialRepository _materials;
    private readonly AnalysisRepository _analysis;
    private readonly SettingsRepository _settings;
    private readonly SemiFinishedMaterialService _semiFinishedMaterials;
    private readonly MaterialsPdfService _pdf;
    private readonly IWebHostEnvironment _environment;
    private readonly PageAccessService _access;

    public MaterialsModel(
        MaterialRepository materials,
        AnalysisRepository analysis,
        SettingsRepository settings,
        SemiFinishedMaterialService semiFinishedMaterials,
        MaterialsPdfService pdf, IWebHostEnvironment environment, PageAccessService access)
    {
        _materials = materials;
        _analysis = analysis;
        _settings = settings;
        _semiFinishedMaterials = semiFinishedMaterials;
        _pdf = pdf;
        _environment = environment;
        _access = access;
    }

    [BindProperty(SupportsGet = true)]
    public string? Query { get; set; }

    [BindProperty(SupportsGet = true)]
    public int? EditId { get; set; }

    [BindProperty(SupportsGet = true)]
    public string? KindFilter { get; set; }

    [BindProperty(SupportsGet = true)]
    public bool PriceList { get; set; }

    [BindProperty(SupportsGet = true)]
    public bool PickYarn { get; set; }

    public bool IsYarnCatalog => ActiveKind == YarnKind && !PriceList;
    public bool CanEdit => _access.CanEdit("Materials");
    public int UserId => _access.UserId;

    public IActionResult OnPostYarnGrid([FromBody] FabricGridRequest? query) =>
        query is null || !ModelState.IsValid ? BadRequest() : new JsonResult(_materials.QueryYarnCatalog(query));

    [BindProperty]
    public MaterialInput Input { get; set; } = new();

    [BindProperty]
    public string? YarnNameCorrection { get; set; }

    [BindProperty]
    public List<MaterialPriceInput> PriceInputs { get; set; } = [];

    [BindProperty]
    public bool PriceChangeConfirmed { get; set; }

    public IReadOnlyList<MaterialItem> Items { get; private set; } = [];
    public decimal DollarRate { get; private set; }
    public decimal PriceChangeConfirmationThresholdPercent { get; private set; }
    public string ActiveKind { get; private set; } = YarnKind;
    public IReadOnlyDictionary<int, CatalogYarnDefinition> YarnDefinitions { get; private set; } = new Dictionary<int, CatalogYarnDefinition>();
    public CatalogYarnDefinition YarnForm => Input.Yarn ??= new();
    public string? YarnDuplicateMessage { get; private set; }
    public IReadOnlyList<RegisteredYarn> RegisteredYarns { get; private set; } = [];

    public IActionResult OnPostYarnDuplicate(int id, string? shortName, string? description, string? fullName,
        string? countSelection, [ModelBinder(typeof(ProductionDecimalBinder))] decimal count, int? plies, int? cuts)
    {
        if (!CanEdit) return Forbid();
        if (!ModelState.IsValid || string.IsNullOrWhiteSpace(shortName) || count is <= 0 or > 1_000_000 ||
            plies is < 1 or > 100 || cuts is < 1 or > 10_000 ||
            shortName.Length > 160 || description?.Length > 250 || fullName?.Length > 200)
            return new JsonResult(new { duplicate = (object?)null });
        var definition = new CatalogYarnDefinition
        {
            ShortName = shortName, Description = description, Count = count, Plies = plies, CutsPerInch = cuts
        };
        ResolveYarnCountSelection(definition, countSelection);
        if (definition.CountSystem is null) return new JsonResult(new { duplicate = (object?)null });
        var rows = _materials.RegisteredYarns();
        if (rows.FirstOrDefault(row => row.Id == id) is { Definition: var saved, Name: var savedName } &&
            saved.Count == definition.Count && saved.CountSystem == definition.CountSystem)
        {
            definition.SinglePlyCount = saved.SinglePlyCount;
            if ((string.IsNullOrWhiteSpace(fullName) || fullName == savedName) &&
                MaterialRepository.SameYarnIdentity(saved, definition))
                return new JsonResult(new { duplicate = (object?)null });
        }
        var match = MaterialRepository.FindYarnDuplicate(rows, id, definition, fullName);
        return new JsonResult(new { duplicate = match is null ? null : new { match.Code, match.Name } });
    }

    private void ResolveYarnCountSelection(CatalogYarnDefinition yarn, string? value)
    {
        yarn.CountUnitName = null;
        if (value?.StartsWith("alias:", StringComparison.Ordinal) == true)
        {
            var alias = _materials.YarnCountUnits().FirstOrDefault(unit => unit.Name == value[6..]);
            yarn.CountSystem = alias?.System;
            yarn.CountUnitName = alias?.Name;
        }
        else
        {
            yarn.CountSystem = Enum.TryParse<YarnCountSystem>(value, out var system) && Enum.IsDefined(system)
                ? system : null;
        }
    }
    public IReadOnlyList<YarnCountUnit> ExtraYarnCountUnits { get; private set; } = [];
    public IReadOnlyDictionary<string, string> YarnCountSuggestions { get; private set; } = new Dictionary<string, string>();

    public IActionResult OnPostAddYarnCountUnit(string? name, YarnCountSystem? system)
    {
        if (!CanEdit) return Forbid();
        name = name?.Trim();
        if (name is null || name.Length is 0 or > 40 || name.Any(char.IsControl) ||
            system is not (>= YarnCountSystem.Denier and <= YarnCountSystem.Ne))
            return BadRequest(new { error = "نام واحد و واحد معادل را وارد کنید." });

        var key = MaterialRepository.NormalizeYarnCountUnit(name);
        if (key.Length == 0 || Enum.GetValues<YarnCountSystem>().Any(value =>
            MaterialRepository.NormalizeYarnCountUnit(CatalogYarnDefinition.UnitLabel(value)) == key ||
            MaterialRepository.NormalizeYarnCountUnit(value.ToString()) == key) ||
            !_materials.TryAddYarnCountUnit(new(name, system.Value)))
            return new ConflictObjectResult(new { error = "این واحد قبلاً در فهرست ثبت شده است." });

        return new JsonResult(new { name, system = system.ToString() });
    }
    public string DisplayName(MaterialItem item) => item.Name;
    public IActionResult OnGetYarnCode(string? code)
    {
        if (!CanEdit) return Forbid();
        if (code is not null) return new JsonResult(new { available = !_materials.YarnCodeExists(code, 0) });
        try { return new JsonResult(new { suggestion = _materials.SuggestYarnCode() }); }
        catch (ArgumentException error) when (error.ParamName == "code")
        {
            return BadRequest(new { error = error.Message });
        }
    }

    public IActionResult OnGetLameEvidence(int id)
    {
        if (id <= 0 || _materials.GetById(id) is not { Kind: YarnKind }) return NotFound();
        var evidence = _analysis.GetAll().Where(recipe => recipe.MeasurementUnit == MeterUnit)
            .SelectMany(recipe => recipe.Components
                .Where(component => component.MaterialId == id && component.Quantity > 0 && component.MeasurementUnit == KilogramUnit)
                .Select(component => $"آنالیز {recipe.Code} · {component.Quantity * 1000:0.##} گرم در متر پارچه. برای نمره، طول مصرف نخ هم لازم است."))
            .ToArray();
        return new JsonResult(evidence);
    }
    public IReadOnlyList<CatalogYarnReviewRow> YarnReview { get; private set; } = [];
    private string YarnReviewPath => Path.Combine(_environment.ContentRootPath, "App_Data", "yarn-catalog-review-pending.json");

    public IActionResult OnPostApproveYarnReview(bool confirmed)
    {
        if (!User.HasClaim("IsAdmin", "true")) return Forbid();
        if (!confirmed || !System.IO.File.Exists(YarnReviewPath)) return BadRequest();
        try
        {
            var rows = ReadYarnReview();
            var imported = _materials.ApplyYarnReview(rows);
            TempData["YarnReviewResult"] = imported == 0 ? "این فهرست قبلاً ثبت شده است." : $"{imported} نخ ثبت شد.";
            return RedirectToPage(new { KindFilter = YarnKind, saved = "yarn-review" });
        }
        catch (Exception error) when (error is InvalidOperationException or Microsoft.Data.Sqlite.SqliteException)
        {
            LoadPage();
            ErrorMessage = error is InvalidOperationException ? error.Message : "ثبت گروهی انجام نشد. کدهای تکراری را بررسی کنید.";
            return Page();
        }
    }

    private CatalogYarnReviewRow[] ReadYarnReview() =>
        System.IO.File.Exists(YarnReviewPath)
        ? System.Text.Json.JsonSerializer.Deserialize<CatalogYarnReviewRow[]>(System.IO.File.ReadAllText(YarnReviewPath)) ?? []
        : [];

    public int YarnCount { get; private set; }
    public int FabricCount { get; private set; }
    public int ServiceCount { get; private set; }
    public string FormTitle { get; private set; } = "افزودن کالا/خدمت";
    public string? SuccessMessage { get; private set; }
    public string? ErrorMessage { get; private set; }
    public IReadOnlySet<int> SystemProductMaterialIds { get; private set; } = new HashSet<int>();
    public IReadOnlyDictionary<int, int> SystemProductIdsByMaterialId { get; private set; } = new Dictionary<int, int>();
    private PricingSettings CurrentSettings { get; set; } = new();

    public void OnGet()
    {
        LoadPage();
    }

    public async Task<IActionResult> OnGetPrintAsync(CancellationToken cancellationToken, bool download = false)
    {
        LoadPage();
        var calendar = new System.Globalization.PersianCalendar();
        var now = DateTime.Now;
        if (IsYarnCatalog)
        {
            const int pageSize = 100;
            var firstPage = _materials.QueryYarnCatalog(new(PageSize: pageSize, Search: Query));
            var yarns = firstPage.Items.ToList();
            for (var page = 2; (page - 1) * pageSize < firstPage.Total; page++)
                yarns.AddRange(_materials.QueryYarnCatalog(new(Page: page, PageSize: pageSize, Search: Query)).Items);
            var technical = await _pdf.RenderAsync(new
            {
                companyName = CurrentSettings.CompanyName,
                title = "فهرست مشخصات فنی نخ‌ها",
                date = $"{calendar.GetYear(now):0000}/{calendar.GetMonth(now):00}/{calendar.GetDayOfMonth(now):00}",
                query = Query ?? "",
                technical = true,
                rows = yarns.Select(yarn => new
                {
                    code = yarn.Code, name = yarn.Name,
                    count = yarn.Count, countUnit = yarn.CountUnit, plies = yarn.Plies, denier = yarn.Denier, unit = yarn.Unit,
                    status = yarn.Status
                })
            }, cancellationToken);
            return download ? File(technical, "application/pdf", "yarn-catalog.pdf") : File(technical, "application/pdf");
        }
        var document = new
        {
            companyName = CurrentSettings.CompanyName,
            title = $"لیست {ActiveKind}",
            date = $"{calendar.GetYear(now):0000}/{calendar.GetMonth(now):00}/{calendar.GetDayOfMonth(now):00}",
            query = Query ?? "",
            rows = Items.Select(item => new
            {
                name = item.Name,
                measurementUnit = item.MeasurementUnit,
                price = PriceForDisplay(item),
                currency = item.Unit,
                rialPrice = item.RialPrice,
                lastEdited = PersianDate(item.LastEditedAt)
            })
        };
        var bytes = await _pdf.RenderAsync(document, cancellationToken);
        return download ? File(bytes, "application/pdf", "materials.pdf") : File(bytes, "application/pdf");
    }

    private static string PersianDate(DateTime value)
    {
        var local = value.Kind == DateTimeKind.Utc ? value.ToLocalTime() : value;
        var calendar = new System.Globalization.PersianCalendar();
        return $"{calendar.GetYear(local):0000}/{calendar.GetMonth(local):00}/{calendar.GetDayOfMonth(local):00}";
    }

    public IActionResult OnPostSave()
    {
        CurrentSettings = _settings.Get();
        PriceChangeConfirmationThresholdPercent = CurrentSettings.PriceChangeConfirmationThresholdPercent;
        if (Input.Id > 0 && _semiFinishedMaterials.IsSystemMaterial(Input.Id))
        {
            ModelState.AddModelError(string.Empty, "این پارچه از محصول نیمه‌آماده ساخته شده و فقط از قیمت فروش نقدی کارخانه به‌روزرسانی می‌شود.");
            EditId = Input.Id;
            LoadPage();
            return Page();
        }

        var oldMaterial = Input.Id > 0 ? _materials.GetById(Input.Id) : null;
        if (Input.Kind?.Trim() == YarnKind || oldMaterial?.Kind == YarnKind)
            return SaveYarn(oldMaterial);
        if (Input.Kind?.Trim() == "خدمت" || oldMaterial?.Kind == "خدمت")
            return RedirectToPage("/ServiceCatalog", new { EditId = oldMaterial?.Id, embedded = Request.Form["embedded"].FirstOrDefault() });
        NormalizeInput();
        if (oldMaterial is not null && PriceChangeConfirmationRequired(oldMaterial.RialPrice, Input.RialPrice) && !PriceChangeConfirmed)
        {
            ModelState.AddModelError(string.Empty, $"تغییر قیمت این کالا/خدمت بیش از آستانه {PriceChangeConfirmationThresholdPercent:N2}٪ است. برای ثبت، تأیید تغییر را انجام دهید.");
        }
        ValidateInput();
        ValidateDuplicateName();
        if (!ModelState.IsValid)
        {
            LoadPage();
            return Page();
        }

        var savedAction = Input.Id > 0 ? "updated" : "created";
        if (Input.Id > 0)
        {
            _materials.Update(Input);
        }
        else
        {
            _materials.Add(Input);
        }
        _semiFinishedMaterials.SynchronizeAll();

        return RedirectToPage(new { Query, KindFilter = Input.Kind, saved = savedAction });
    }

    private IActionResult SaveYarn(MaterialItem? existing)
    {
        if (Input.Id > 0 && existing?.Kind != YarnKind) return NotFound();
        Input.Kind = YarnKind;
        Input.Unit = RialUnit;
        Input.Price = Input.RialPrice = 0;
        ModelState.Remove("Input.Unit");
        ModelState.Remove("Input.Price");
        ModelState.Remove("Input.RialPrice");
        var registered = existing is null ? null : _materials.YarnDefinitions().GetValueOrDefault(existing.Id);
        if (existing is not null)
        {
            Input.Name = existing.Name;
            Input.MeasurementUnit = existing.MeasurementUnit;
            YarnForm.Code = registered?.Code ?? existing.Id.ToString();
            YarnForm.ShortName = registered?.ShortName ?? existing.Name;
            YarnForm.GeneratedName = registered?.GeneratedName == true;
            ModelState.Remove("Input.Yarn.Code");
            ModelState.Remove("Input.Yarn.ShortName");
            ModelState.Remove("Input.MeasurementUnit");
        }
        else
        {
            Input.MeasurementUnit = NormalizeMeasurementUnit(Input.MeasurementUnit);
            YarnForm.ShortName = (YarnForm.ShortName ?? "").Trim();
            YarnForm.GeneratedName = true;
            ModelState.Remove("Input.Yarn.ShortName");
            if (YarnForm.ShortName.Length is 0 or > 160)
                ModelState.AddModelError("Input.Yarn.ShortName", "نام نخ باید بین ۱ تا ۱۶۰ نویسه باشد.");
        }

        var yarn = YarnForm;
        if (Request.Form.TryGetValue("YarnCountSelection", out var selectedUnit))
        {
            ResolveYarnCountSelection(yarn, selectedUnit.ToString());
        }
        else
        {
            yarn.CountUnitName = registered?.CountSystem == yarn.CountSystem ? registered?.CountUnitName : null;
        }
        if (yarn.CountSystem == YarnCountSystem.LameUnrated)
        {
            yarn.Kind = ProductionYarnKind.Lame;
            yarn.Count = 0;
            yarn.CountSystem = null;
            ModelState.Remove("Input.Yarn.Count");
        }
        else
        {
            yarn.Kind = yarn.CountSystem == YarnCountSystem.Micron ? ProductionYarnKind.Metallic
                : registered?.Kind ?? ProductionYarnKind.Ordinary;
        }
        var originalCount = registered is not null && registered.Count == yarn.Count && registered.CountSystem == yarn.CountSystem;
        yarn.SinglePlyCount = originalCount && registered!.SinglePlyCount;
        yarn.Estimated = originalCount && registered!.Estimated;
        yarn.ThicknessMicrons = registered?.ThicknessMicrons;
        if (yarn.CountSystem == YarnCountSystem.Micron)
        {
            yarn.Plies = null;
            yarn.SinglePlyCount = false;
            ModelState.Remove("Input.Yarn.Plies");
        }
        else yarn.CutsPerInch = registered?.CutsPerInch;

        ModelState.Remove("Input.Name");
        YarnNameCorrection = YarnForm.GeneratedName ? YarnNameCorrection?.Trim() : null;
        ModelState.Remove(nameof(YarnNameCorrection));
        if (YarnNameCorrection?.Length > 200)
            ModelState.AddModelError(nameof(YarnNameCorrection), "نام کامل نخ حداکثر ۲۰۰ نویسه است.");
        var correctedName = string.IsNullOrEmpty(YarnNameCorrection) ? null : YarnNameCorrection;
        Input.Name = correctedName ?? existing?.Name ?? YarnForm.FullName;

        ValidateYarn();
        if (existing is null) ValidateInput();
        if (existing is null || correctedName is not null)
            ValidateDuplicateName();

        if (!ModelState.IsValid || YarnDuplicateMessage is not null)
        {
            Input.Name = existing?.Name ?? "";
            KindFilter = YarnKind;
            PriceList = false;
            LoadPage();
            return Page();
        }

        int id;
        try
        {
            id = existing?.Id ?? _materials.Add(Input);
            if (existing is not null && !_materials.UpdateYarnDefinition(id, YarnForm, correctedName)) return NotFound();
        }
        catch (ArgumentException error) when (error.ParamName is "code" or "yarn")
        {
            if (error.ParamName == "yarn") YarnDuplicateMessage = error.Message;
            else ModelState.AddModelError("Input.Yarn.Code", error.Message);
            KindFilter = YarnKind;
            PriceList = false;
            LoadPage();
            return Page();
        }
        return RedirectToPage(new { KindFilter = YarnKind, saved = existing is null ? "created" : "updated", FocusId = id,
            PickYarn = PickYarn ? true : (bool?)null, embedded = PickYarn ? 1 : (int?)null });
    }

    public IActionResult OnPostSavePrices()
    {
        ActiveKind = NormalizeKind(KindFilter);
        CurrentSettings = _settings.Get();
        DollarRate = CurrentSettings.EffectiveDollarRate;
        PriceChangeConfirmationThresholdPercent = CurrentSettings.PriceChangeConfirmationThresholdPercent;
        var lockedIds = _semiFinishedMaterials.GetSystemMaterialIds();
        var hasLargeChange = PriceInputs
            .Where(input => !lockedIds.Contains(input.Id))
            .Select(input => _materials.GetById(input.Id))
            .Where(item => item is not null)
            .Zip(PriceInputs.Where(input => !lockedIds.Contains(input.Id)), (item, input) =>
                PriceChangeConfirmationRequired(item!.RialPrice, CalculateRialPrice(item, input.Price)))
            .Any(required => required);
        if (hasLargeChange && !PriceChangeConfirmed)
        {
            ModelState.AddModelError(string.Empty, $"حداقل یکی از تغییرات قیمت بیش از آستانه {PriceChangeConfirmationThresholdPercent:N2}٪ است. برای ثبت، تأیید تغییر را انجام دهید.");
            LoadPage();
            return Page();
        }
        _materials.UpdatePrices(PriceInputs.Where(input => !lockedIds.Contains(input.Id)), DollarRate);
        _semiFinishedMaterials.SynchronizeAll();
        return RedirectToPage(new { Query, KindFilter = ActiveKind, PriceList, saved = "prices" });
    }

    public IActionResult OnPostDelete(int id)
    {
        ActiveKind = NormalizeKind(KindFilter);
        var material = _materials.GetById(id);
        if (_semiFinishedMaterials.IsSystemMaterial(id))
        {
            return RedirectToPage(new
            {
                Query,
                KindFilter = ActiveKind, PriceList,
                systemLocked = true, PickYarn = PickYarn ? true : (bool?)null, embedded = PickYarn ? 1 : (int?)null
            });
        }

        var usageCount = _analysis.GetMaterialUsages(id).Count;
        if (usageCount == 0) usageCount = _materials.Delete(id);
        if (usageCount > 0)
        {
            return RedirectToPage(new
            {
                Query,
                KindFilter = ActiveKind, PriceList,
                deleteBlocked = true,
                blockedName = material?.Name ?? "این کالا/خدمت",
                usageCount, PickYarn = PickYarn ? true : (bool?)null, embedded = PickYarn ? 1 : (int?)null
            });
        }

        return RedirectToPage(new { Query, KindFilter = ActiveKind, PriceList, saved = "deleted",
            PickYarn = PickYarn ? true : (bool?)null, embedded = PickYarn ? 1 : (int?)null });
    }

    private void LoadPage()
    {
        CurrentSettings = _settings.Get();
        DollarRate = CurrentSettings.EffectiveDollarRate;
        PriceChangeConfirmationThresholdPercent = CurrentSettings.PriceChangeConfirmationThresholdPercent;
        ActiveKind = NormalizeKind(KindFilter);
        SystemProductMaterialIds = ActiveKind == FabricKind
            ? _semiFinishedMaterials.GetSystemMaterialIds()
            : new HashSet<int>();

        if (ActiveKind == YarnKind || EditId is > 0) YarnDefinitions = _materials.YarnDefinitions();
        if (ActiveKind == YarnKind)
        {
            RegisteredYarns = _materials.RegisteredYarns();
            ExtraYarnCountUnits = _materials.YarnCountUnits();
            YarnCountSuggestions = _materials.YarnCountSuggestions(YarnDefinitions);
        }
        if (ActiveKind == YarnKind && User.HasClaim("IsAdmin", "true"))
        {
            var review = ReadYarnReview();
            if (review.Any(row => !YarnDefinitions.ContainsKey(row.Id))) YarnReview = review;
        }
        if (HttpMethods.IsGet(Request.Method) && EditId is > 0)
        {
            var material = _materials.GetById(EditId.Value);
            if (material is not null)
            {
                ActiveKind = NormalizeKind(material.Kind);
                Input = new MaterialInput
                {
                    Id = material.Id,
                    Name = material.Name,
                    Kind = ActiveKind,
                    Price = material.Price,
                    Unit = NormalizeUnit(material.Unit),
                    MeasurementUnit = NormalizeMeasurementUnit(material.MeasurementUnit),
                    RialPrice = material.RialPrice,
                    Yarn = ActiveKind == YarnKind
                        ? YarnDefinitions.GetValueOrDefault(material.Id) ?? new() { Code = material.Id.ToString(), ShortName = material.Name,
                            Kind = material.Name.Trim() is ("لمه" or "لامه") ? ProductionYarnKind.Lame : ProductionYarnKind.Ordinary }
                        : null
                };
                FormTitle = $"ویرایش {ActiveKind}";
            }
        }
        else
        {
            Input.Kind = ActiveKind;

            if (string.IsNullOrWhiteSpace(Input.Unit))
            {
                Input.Unit = RialUnit;
            }

            if (string.IsNullOrWhiteSpace(Input.MeasurementUnit))
            {
                Input.MeasurementUnit = KilogramUnit;
            }

            FormTitle = Input.Id > 0 ? $"ویرایش {ActiveKind}" : $"افزودن {ActiveKind}";
        }

        var countsByKind = _materials.CountByKind(Query);
        YarnCount = GetKindCount(countsByKind, YarnKind);
        FabricCount = GetKindCount(countsByKind, FabricKind);
        ServiceCount = GetKindCount(countsByKind, ServiceKind);
        Items = IsYarnCatalog ? [] : _materials.GetByKind(ActiveKind, Query, 200);
        SystemProductIdsByMaterialId = ActiveKind == FabricKind
            ? BuildSystemProductIdsByMaterialId(Items)
            : new Dictionary<int, int>();
        var saved = Request.Query["saved"].ToString();
        SuccessMessage = saved switch
        {
            "created" when IsYarnCatalog => "نخ جدید ثبت شد.",
            "updated" when IsYarnCatalog => "مشخصات نخ ذخیره شد.",
            "deleted" when IsYarnCatalog => "نخ حذف شد.",
            "created" => "کالا/خدمت جدید با موفقیت ثبت شد.",
            "updated" => "اطلاعات کالا/خدمت با موفقیت ویرایش شد.",
            "deleted" => "کالا/خدمت با موفقیت حذف شد.",
            "prices" => "همه قیمت‌های ویرایش‌شده با موفقیت ذخیره شدند.",
            "yarn-review" => TempData["YarnReviewResult"] as string,
            _ => null
        };

        if (string.Equals(Request.Query["deleteBlocked"], "true", StringComparison.OrdinalIgnoreCase))
        {
            var blockedName = Request.Query["blockedName"].ToString();
            var usageCountText = Request.Query["usageCount"].ToString();
            ErrorMessage = $"«{(string.IsNullOrWhiteSpace(blockedName) ? "این کالا/خدمت" : blockedName)}» در {usageCountText} آنالیز استفاده شده است. ابتدا آن را از آنالیزها حذف کنید، سپس از اینجا حذف کنید.";
        }
        else if (string.Equals(Request.Query["systemLocked"], "true", StringComparison.OrdinalIgnoreCase))
        {
            ErrorMessage = "پارچه محصول نیمه‌آماده سیستمی است و حذف یا ویرایش دستی آن مجاز نیست.";
        }
    }

    public bool IsSystemProductMaterial(int materialId) => SystemProductMaterialIds.Contains(materialId);

    public int? GetSystemProductId(int materialId) =>
        SystemProductIdsByMaterialId.TryGetValue(materialId, out var productId) ? productId : null;

    private static int GetKindCount(IReadOnlyDictionary<string, int> countsByKind, string kind) =>
        countsByKind.TryGetValue(kind, out var count) ? count : 0;

    public bool IsPriceOutdated(MaterialItem item)
    {
        var validityDays = NormalizeKind(item.Kind) == ServiceKind
            ? CurrentSettings.ServicesRefreshDays
            : CurrentSettings.GoodsRefreshDays;
        var today = DateTime.Now.Date;
        var lastEdited = item.LastEditedAt == default ? today : item.LastEditedAt;
        var localDate = lastEdited.Kind == DateTimeKind.Utc
            ? lastEdited.ToLocalTime().Date
            : lastEdited.Date;
        return (today - localDate).TotalDays >= Math.Max(1, validityDays);
    }

    public decimal PriceForDisplay(MaterialItem item)
    {
        var posted = PriceInputs.FirstOrDefault(input => input.Id == item.Id);
        return posted is null ? item.Price : posted.Price;
    }

    private IReadOnlyDictionary<int, int> BuildSystemProductIdsByMaterialId(IEnumerable<MaterialItem> materials)
    {
        var materialByName = materials
            .Where(material => NormalizeKind(material.Kind) == FabricKind)
            .ToDictionary(material => material.Name.Trim(), material => material, StringComparer.CurrentCultureIgnoreCase);
        var result = new Dictionary<int, int>();
        foreach (var product in _analysis.GetAll(take: 5000).Where(product => product.ProductStatus == ProductStatus.SemiFinished))
        {
            var keys = new[] { product.Name.Trim(), product.Code.Trim() }
                .Where(value => !string.IsNullOrWhiteSpace(value));
            foreach (var key in keys)
            {
                if (materialByName.TryGetValue(key, out var material))
                {
                    result[material.Id] = product.Id;
                }
            }
        }

        return result;
    }

    private void NormalizeInput()
    {
        DollarRate = _settings.Get().EffectiveDollarRate;
        Input.Kind = NormalizeKind(Input.Kind);
        Input.Unit = NormalizeUnit(Input.Unit);
        Input.MeasurementUnit = NormalizeMeasurementUnit(Input.MeasurementUnit);
        Input.Price = RoundPriceByUnit(Input.Price, Input.Unit);
        Input.RialPrice = decimal.Round(Input.Unit == DollarUnit ? Input.Price * DollarRate : Input.Price, 0, MidpointRounding.AwayFromZero);
    }

    private decimal CalculateRialPrice(MaterialItem item, decimal price)
    {
        var roundedPrice = RoundPriceByUnit(price, item.Unit);
        return item.Unit == DollarUnit
            ? decimal.Round(roundedPrice * DollarRate, 0, MidpointRounding.AwayFromZero)
            : roundedPrice;
    }

    private bool PriceChangeConfirmationRequired(decimal oldPrice, decimal newPrice)
    {
        var threshold = Math.Max(0, PriceChangeConfirmationThresholdPercent);
        if (oldPrice == newPrice)
        {
            return false;
        }

        if (oldPrice <= 0)
        {
            return newPrice > 0;
        }

        return Math.Abs(newPrice - oldPrice) / oldPrice * 100m > threshold;
    }

    private static string NormalizeKind(string? kind)
    {
        var value = kind?.Trim();
        if (string.Equals(value, FabricKind, StringComparison.CurrentCultureIgnoreCase))
        {
            return FabricKind;
        }

        if (string.Equals(value, ServiceKind, StringComparison.CurrentCultureIgnoreCase))
        {
            return ServiceKind;
        }

        return YarnKind;
    }

    private static string NormalizeUnit(string? unit)
    {
        return string.Equals(unit?.Trim(), DollarUnit, StringComparison.CurrentCultureIgnoreCase)
            ? DollarUnit
            : RialUnit;
    }

    private static string NormalizeMeasurementUnit(string? unit)
    {
        return string.Equals(unit?.Trim(), MeterUnit, StringComparison.CurrentCultureIgnoreCase)
            ? MeterUnit
            : KilogramUnit;
    }

    public static decimal RoundPriceByUnit(decimal price, string? unit)
    {
        var decimals = string.Equals(unit?.Trim(), DollarUnit, StringComparison.CurrentCultureIgnoreCase) ? 2 : 0;
        return decimal.Round(price, decimals, MidpointRounding.AwayFromZero);
    }

    public static bool IsDollarUnit(string? unit)
    {
        return string.Equals(unit?.Trim(), DollarUnit, StringComparison.CurrentCultureIgnoreCase);
    }

    private void ValidateYarn()
    {
        var yarn = YarnForm;
        yarn.Code = Input.Id == 0 ? MaterialRepository.NormalizeYarnCode(yarn.Code ?? "") : (yarn.Code ?? "").Trim();
        yarn.Description = string.IsNullOrWhiteSpace(yarn.Description) ? null : yarn.Description.Trim();
        if (yarn.Description?.Length > 250)
            ModelState.AddModelError("Input.Yarn.Description", "شرح نخ حداکثر ۲۵۰ نویسه است.");
        if (yarn.Code.Length > 40 || !string.IsNullOrEmpty(yarn.Code) && _materials.YarnCodeExists(yarn.Code, Input.Id))
            ModelState.AddModelError("Input.Yarn.Code", "کد نخ باید یکتا و حداکثر ۴۰ نویسه باشد.");
        var wire = CatalogYarnDefinition.IsWireName(yarn.ShortName);
        if (wire && yarn.CountSystem != YarnCountSystem.Micron)
            ModelState.AddModelError("Input.Yarn.CountSystem", "واحد نمرهٔ نخ سیمی باید میکرون باشد.");
        if (yarn.CountSystem == YarnCountSystem.Micron)
        {
            if (!wire)
                ModelState.AddModelError("Input.Yarn.ShortName", "برای واحد میکرون، واژهٔ «سیم» باید در نام نخ باشد.");
            if (yarn.Count is < 1 or > CatalogYarnDefinition.MaxWireMicrons)
                ModelState.AddModelError("Input.Yarn.Count", "ضخامت نوار باید بین ۱ و ۳۰ میکرون باشد.");
            if (yarn.CutsPerInch is not (>= 1 and <= 10_000))
                ModelState.AddModelError("Input.Yarn.CutsPerInch", "مخرج عرض برش را وارد کنید. برای ۱/۶۹ اینچ عدد ۶۹ را وارد کنید.");
        }
        else if (!yarn.UnratedLame)
        {
            if (yarn.Count < 0.000001m || yarn.Count > CatalogYarnDefinition.MaximumCount(yarn.CountSystem))
                ModelState.AddModelError("Input.Yarn.Count", yarn.CountSystem switch
                {
                    YarnCountSystem.Nm when yarn.Count > CatalogYarnDefinition.MaxNm => "نمرهٔ نخ با واحد Nm حداکثر ۲۰ است.",
                    YarnCountSystem.Ne when yarn.Count > CatalogYarnDefinition.MaxNe => "نمرهٔ نخ با واحد Ne حداکثر ۱۰۰ است.",
                    _ => "نمرهٔ معتبر نخ را وارد کنید."
                });
            if (yarn.CountSystem is not (>= YarnCountSystem.Denier and <= YarnCountSystem.Ne))
                ModelState.AddModelError("Input.Yarn.CountSystem", "واحد نمره را انتخاب کنید.");
        }
        if (yarn.Plies is < 1 or > 100 || yarn.Plies is null && yarn.SinglePlyCount)
            ModelState.AddModelError("Input.Yarn.Plies", "برای نمرهٔ هر لا، تعداد لا را وارد کنید.");
        if (yarn.ThicknessMicrons is < 1 or > 10_000 || yarn.CutsPerInch is < 1 or > 10_000)
            ModelState.AddModelError("Input.Yarn.ThicknessMicrons", "ضخامت و تعداد برش معتبر نیست.");
    }

    private void ValidateInput()
    {
        if (string.IsNullOrWhiteSpace(Input.Name))
        {
            ModelState.AddModelError("Input.Name", "نام کالا/خدمت الزامی است.");
        }

        if (Input.Kind is not YarnKind and not FabricKind and not ServiceKind)
        {
            ModelState.AddModelError("Input.Kind", "نوع باید نخ، پارچه یا خدمت باشد.");
        }

        if (Input.Unit is not RialUnit and not DollarUnit)
        {
            ModelState.AddModelError("Input.Unit", "واحد باید ریال یا دلار باشد.");
        }

        if (Input.MeasurementUnit is not KilogramUnit and not MeterUnit)
        {
            ModelState.AddModelError("Input.MeasurementUnit", "واحد باید کیلوگرم یا متر باشد.");
        }

        if (Input.Price < 0)
        {
            ModelState.AddModelError("Input.Price", "قیمت نمی‌تواند منفی باشد.");
        }

    }

    private void ValidateDuplicateName()
    {
        if (string.IsNullOrWhiteSpace(Input.Name))
        {
            return;
        }

        var duplicate = _materials.GetAll(take: 5000)
            .FirstOrDefault(item => item.Id != Input.Id &&
                string.Equals(item.Name.Trim(), Input.Name.Trim(), StringComparison.CurrentCultureIgnoreCase));
        if (duplicate is null) return;
        if (Input.Kind == YarnKind && duplicate.Kind == YarnKind)
        {
            var code = _materials.YarnDefinitions().GetValueOrDefault(duplicate.Id)?.Code ?? duplicate.Id.ToString();
            YarnDuplicateMessage = $"این نخ قبلاً با کد {code} تعریف شده است.";
            return;
        }
        ModelState.AddModelError("Input.Name", "کالا یا خدمت دیگری با این نام قبلا ثبت شده است.");
    }
}
