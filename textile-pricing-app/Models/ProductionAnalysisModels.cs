namespace TextilePricingApp.Models;

public enum YarnCountSystem { Denier, Dtex, Tex, Nm, Ne, Micron, LameUnrated }
public enum ProductionBeamSlot { Single, Upper, Lower, Third }
public enum WarpAllocation { Pattern, Exact }
public enum ProductionYarnKind { Ordinary, Metallic, Lame }

public sealed class ProductionAnalysisInput
{
    public const int KnitBasisGrams = 1000;

    [Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionAnalysisDateBinder))]
    public DateOnly? AnalysisDate { get; set; }
    public int? ExistingProductId { get; set; }
    public int? DraftProductId { get; set; }
    public int BaseVersion { get; set; }
    public bool TemporaryCode { get; set; }
    public string? TemporaryDesigner { get; set; }
    public string? TemporaryDescription { get; set; }
    [System.ComponentModel.DataAnnotations.DisplayFormat(ConvertEmptyStringToNull = false)]
    public string Code { get; set; } = "";
    public string Description { get; set; } = "";
    [System.ComponentModel.DataAnnotations.DisplayFormat(ConvertEmptyStringToNull = false)]
    public string Group { get; set; } = "";
    public ProductType ProductType { get; set; } = ProductType.WeavingAndFinishing;
    [Microsoft.AspNetCore.Mvc.ModelBinding.BindNever]
    public string? DyeType { get; set; }

    [System.Text.Json.Serialization.JsonIgnore]
    [System.ComponentModel.DataAnnotations.RegularExpression("^((WeavingAndFinishing|Lining|Laminated)(Dyed)?|LiningWhite)$")]
    public string ProductKind
    {
        get => ProductionColor.Selection(ProductType, DyeType);
        set
        {
            DyeType = ProductionColor.TryParseSelection(value, out var type, out var color) ? color : null;
            ProductType = type;
        }
    }

    public void ApplyCatalogColor(ProductRecipe catalog, ProductionAnalysisInput? previous = null)
    {
        var family = ProductionColor.Family(catalog.ProductType);
        var selectedColor = ProductionColor.Family(ProductType) == family ? DyeType : null;
        var previousColor = previous is not null && ProductionColor.Family(previous.ProductType) == family
            ? previous.DyeType : null;
        ProductType = catalog.ProductType;
        DyeType = ProductionColor.Normalize(ProductType, catalog.CatalogDyeType ?? selectedColor ?? previousColor ?? catalog.DyeType);
    }

    public string Unit { get; set; } = MeasurementUnitCatalog.Meter;
    [Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionDecimalBinder))]
    public decimal ReedCm { get; set; }
    [Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionDecimalBinder))]
    [Microsoft.AspNetCore.Mvc.ModelBinding.BindNever]
    public decimal RawWidthCm { get; set; }
    [Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionDecimalBinder))]
    [Microsoft.AspNetCore.Mvc.ModelBinding.BindNever]
    public decimal FinishedWidthCm { get; set; }
    [Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionDecimalBinder))]
    public decimal WeftPerCm { get; set; }
    [Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionDecimalBinder))]
    public decimal PickExtraCm { get; set; } = 10;
    [Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionDecimalBinder))]
    [Microsoft.AspNetCore.Mvc.ModelBinding.BindNever]
    public decimal WarpExtraPercent { get; set; }
    [Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionDecimalBinder))]
    [Microsoft.AspNetCore.Mvc.ModelBinding.BindNever]
    public decimal WarpWastePercent { get; set; }
    [Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionDecimalBinder))]
    [Microsoft.AspNetCore.Mvc.ModelBinding.BindNever]
    public decimal WeftWastePercent { get; set; }
    [Microsoft.AspNetCore.Mvc.ModelBinding.BindNever]
    public bool UseSuggestedWeftWaste { get; set; }
    [Microsoft.AspNetCore.Mvc.ModelBinding.BindNever]
    public int CycleCapacity { get; set; } = 8;
    [Microsoft.AspNetCore.Mvc.ModelBinding.BindNever]
    public FabricWeftDesign? WeftDesign { get; set; }
    [Microsoft.AspNetCore.Mvc.ModelBinding.BindNever]
    public decimal? KnittedGsm { get; set; }
    [Microsoft.AspNetCore.Mvc.ModelBinding.BindNever]
    public decimal? KnitMetersPerKg { get; set; }
    public int? KnitUnderYarnId { get; set; }
    public int? KnitFaceYarnId { get; set; }
    public decimal? KnitUnderGrams { get; set; }
    public decimal? KnitFaceGrams { get; set; }
    public decimal? KnitWastePercent { get; set; }

    public void ApplyCatalogConstruction(decimal? knittedGsm, decimal? metersPerKg = null)
    {
        KnittedGsm = knittedGsm;
        KnitMetersPerKg = knittedGsm.HasValue ? metersPerKg : null;
        if (KnittedGsm is null)
        {
            KnitUnderYarnId = KnitFaceYarnId = null;
            KnitUnderGrams = KnitFaceGrams = KnitWastePercent = null;
            return;
        }

        Unit = MeasurementUnitCatalog.Kilogram;
        if (KnitUnderYarnId.HasValue && KnitFaceYarnId.HasValue)
            KnitFaceGrams = KnitUnderGrams is > 0 and < KnitBasisGrams ? KnitBasisGrams - KnitUnderGrams : null;
        else
        {
            KnitUnderGrams = KnitUnderYarnId.HasValue ? KnitBasisGrams : null;
            KnitFaceGrams = KnitFaceYarnId.HasValue ? KnitBasisGrams : null;
        }
        WeftDesign = null;
        Beams.Clear();
        Weft.Clear();
        WeftZones.Clear();
        LameUsages.Clear();
        WeftPlanPickCount = WeftPickCount = WeftStageCount = null;
        ReedCm = RawWidthCm = FinishedWidthCm = WeftPerCm = PickExtraCm = 0;
    }
    [Microsoft.AspNetCore.Mvc.ModelBinding.BindNever]
    public int DensityTolerance { get; set; } = 10;
    public List<FabricWeftZoneInput> WeftZones { get; set; } = [];
    public int StartPick { get; set; } = 1;
    public int? WeftStageCount { get; set; }
    public int? WeftPickCount { get; set; }
    public int? WeftPlanPickCount { get; set; }
    [Microsoft.AspNetCore.Mvc.ModelBinding.BindNever]
    public bool RequireEnteredWeftCycle { get; set; }
    public List<ProductionBeamInput> Beams { get; set; } = [];
    public List<ProductionWeftInput> Weft { get; set; } = [];
    public Dictionary<int, ProductionLameUsage> LameUsages { get; set; } = [];
}

public sealed class ProductionBeamInput
{
    public ProductionBeamSlot Slot { get; set; }
    public int? Ends { get; set; }
    public int? YarnTypes { get; set; }
    public WarpAllocation Allocation { get; set; }
    public int? PatternStageCount { get; set; }
    public List<ProductionWarpInput> Steps { get; set; } = [];
}

public sealed class ProductionWarpInput
{
    public int? YarnId { get; set; }
    public int? Repeat { get; set; }
    [Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionDecimalBinder))]
    public decimal ExtraPercent { get; set; }
}

public sealed class ProductionWeftInput
{
    public List<int?> ZoneRepeats { get; set; } = [];
    public int? YarnId { get; set; }
    public int? Repeat { get; set; }
}

public sealed class ProductionLameUsage
{
    [Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionDecimalBinder))]
    public decimal EstimatedGrams { get; set; }
    [Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionDecimalBinder))]
    public decimal MeasuredGrams { get; set; }
}

public sealed record ProductionLameMeasurement(int YarnId, decimal GramsPerYarnMeter);

public sealed record ProductionYarn(int Id, int MaterialId, string Name, string YarnType, YarnCountSystem CountSystem,
    decimal Count, int Plies, bool SinglePlyCount, ProductionYarnDetails? Details = null, string? CatalogCode = null, bool UnratedLame = false, decimal? VerifiedGramsPerYarnMeter = null,
    ProductionYarnKind CatalogKind = ProductionYarnKind.Ordinary);

public sealed class ProductionYarnComponent
{
    public string? Material { get; set; }
    public YarnCountSystem System { get; set; }
    [Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionDecimalBinder))]
    public decimal Count { get; set; }
    public int Ends { get; set; } = 1;
    [Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionDecimalBinder))]
    public decimal MetersPerMeter { get; set; }
}

public sealed class ProductionYarnSpecification
{
    public ProductionYarnKind Kind { get; set; }
    public string? Reference { get; set; }
    public bool RoundWire { get; set; }
    [Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionDecimalBinder))]
    public decimal MetersPerKg { get; set; }
    [Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionDecimalBinder))]
    public decimal StripMetersPerKg { get; set; }
    [Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionDecimalBinder))]
    public decimal ThicknessMicrons { get; set; }
    [Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionDecimalBinder))]
    public decimal CutsPerInch { get; set; }
    [Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionDecimalBinder))]
    public decimal Density { get; set; }
    [Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionDecimalBinder))]
    public decimal StripMetersPerMeter { get; set; }
    public List<ProductionYarnComponent> Components { get; set; } = [];
}

public sealed record ProductionYarnDetails(ProductionYarnSpecification Specification, string Basis, bool NeedsConfirmation);

public sealed class ProductionYarnApproval
{
    public int RequestId { get; set; }
    public int MaterialId { get; set; }
    public string YarnType { get; set; } = "";
    public YarnCountSystem CountSystem { get; set; }
    [Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionDecimalBinder))]
    public decimal Count { get; set; }
    public int Plies { get; set; } = 1;
    public bool SinglePlyCount { get; set; }
    public ProductionYarnSpecification Specification { get; set; } = new();
}

public sealed record ProductionYarnRequest(int Id, string Description);
public sealed record ProductionDraft(int Id, string Code, int Version, bool NeedsConfirmation = false);
public sealed record ProductionEstimateLine(string Field, int YarnId, int Count, decimal Meters, decimal Grams, decimal PlannedWasteGrams,
    bool NeedsConfirmation = false, int? RowIndex = null);
public sealed record ProductionBeamDensity(string Slot, int Ends, decimal OnReed, decimal InRawFabric);
public sealed record ProductionEstimate(decimal WarpDensity, decimal PickLengthCm, decimal GramsPerMeter, decimal Gsm,
    decimal PlannedWasteGrams, IReadOnlyList<ProductionEstimateLine> Lines, decimal ReedWarpDensity = 0,
    IReadOnlyList<ProductionBeamDensity>? BeamDensities = null, bool NeedsConfirmation = false,
    IReadOnlyList<ProductionLameMeasurement>? LameMeasurements = null, decimal? FinishedGsm = null, ProductionWeftPattern? WeftPattern = null, IReadOnlyList<ProductionWeftZoneUsage>? WeftZoneUsages = null, bool IsPartial = false)
{
    public decimal YarnGramsWithWastePerMeter => GramsPerMeter + PlannedWasteGrams;
}
public sealed record ProductionEstimateResult(ProductionEstimate? Estimate, IReadOnlyDictionary<string, string> Errors);
