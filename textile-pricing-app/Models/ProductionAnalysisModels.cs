namespace TextilePricingApp.Models;

public enum YarnCountSystem { Denier, Dtex, Tex, Nm, Ne }
public enum ProductionBeamSlot { Single, Upper, Lower }

public sealed class ProductionAnalysisInput
{
    public DateOnly? AnalysisDate { get; set; }
    public int? ExistingProductId { get; set; }
    public int? DraftProductId { get; set; }
    public int BaseVersion { get; set; }
    [System.ComponentModel.DataAnnotations.DisplayFormat(ConvertEmptyStringToNull = false)]
    public string Code { get; set; } = "";
    public string Description { get; set; } = "";
    [System.ComponentModel.DataAnnotations.DisplayFormat(ConvertEmptyStringToNull = false)]
    public string Group { get; set; } = "";
    public ProductType ProductType { get; set; } = ProductType.WeavingAndFinishing;
    public string Unit { get; set; } = MeasurementUnitCatalog.Meter;
    [Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionDecimalBinder))]
    public decimal ReedCm { get; set; }
    [Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionDecimalBinder))]
    public decimal RawWidthCm { get; set; }
    [Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionDecimalBinder))]
    public decimal WeftPerCm { get; set; }
    [Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionDecimalBinder))]
    public decimal PickExtraCm { get; set; } = 10;
    [Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionDecimalBinder))]
    public decimal WarpExtraPercent { get; set; }
    [Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionDecimalBinder))]
    public decimal WarpWastePercent { get; set; }
    [Microsoft.AspNetCore.Mvc.ModelBinder(typeof(ProductionDecimalBinder))]
    public decimal WeftWastePercent { get; set; }
    public bool UseSuggestedWeftWaste { get; set; }
    public int CycleCapacity { get; set; } = 8;
    public int StartPick { get; set; } = 1;
    public List<ProductionBeamInput> Beams { get; set; } = [];
    public List<ProductionWeftInput> Weft { get; set; } = [];
}

public sealed class ProductionBeamInput
{
    public ProductionBeamSlot Slot { get; set; }
    public int? Ends { get; set; }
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
    public int? YarnId { get; set; }
    public int? Repeat { get; set; }
}

public sealed record ProductionYarn(int Id, int MaterialId, string Name, string YarnType, YarnCountSystem CountSystem,
    decimal Count, int Plies, bool SinglePlyCount);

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
}

public sealed record ProductionYarnRequest(int Id, string Description);
public sealed record ProductionDraft(int Id, string Code, int Version);
public sealed record ProductionEstimateLine(string Field, int YarnId, int Count, decimal Meters, decimal Grams, decimal PlannedWasteGrams);
public sealed record ProductionEstimate(decimal WarpDensity, decimal PickLengthCm, decimal GramsPerMeter, decimal Gsm,
    decimal PlannedWasteGrams, IReadOnlyList<ProductionEstimateLine> Lines);
public sealed record ProductionEstimateResult(ProductionEstimate? Estimate, IReadOnlyDictionary<string, string> Errors);
