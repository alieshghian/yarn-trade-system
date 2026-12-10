using System.Globalization;
using Microsoft.Data.Sqlite;
using System.Text.Json;
using TextilePricingApp.Models;

namespace TextilePricingApp.Services;

public sealed record ProductionBomIdentity(string RootCode, string? Stem, int DigitIndex);
public sealed record ProductionBomSource(int Draft, int Version, string Code);
public sealed record ProductionBomPlan(int SourceDraft, int SourceVersion, int SourceRecipeId, int RootId,
    string RootCode, string Stem, int Number, bool CanUsePublishedZero, bool PublishedZero)
{
    public int DigitIndex => ProductionAnalysisRepository.BomNumberPosition(Stem);
    public string Code => Stem.Insert(DigitIndex, Number.ToString(CultureInfo.InvariantCulture));
}

public sealed record ProductionBomCandidate(ProductionAnalysisInput Input, decimal BaseDensity, decimal Density,
    string? DensityError, bool Changed);

public sealed partial class ProductionAnalysisRepository
{
    public const int BomDensityTolerance = 30;
    private const string BomSourceUnavailable = "برای ساخت BOM جدید، یک آنالیز تولید تارپودی ثبت‌شده را انتخاب کنید.";

    internal static int BomNumberPosition(string code)
    {
        var index = 0;
        while (index < code.Length && !char.IsAsciiLetter(code[index])) index++;
        return index;
    }

    public static bool IsStandardBomCode(string code, int? digitIndex) =>
        digitIndex == 4 && BomNumberPosition(code) == 5 && code[..5].All(char.IsDigit) &&
        code[5..].All(character => char.IsAsciiLetter(character) || char.IsDigit(character));

    public static string? BomStemFromManualZero(string code)
    {
        var position = BomNumberPosition(code);
        return position > 1 && code[position - 1] is '0' or '۰' or '٠' ? code.Remove(position - 1, 1) : null;
    }

    public ProductionBomIdentity? BomIdentity(int recipeId, string code)
    {
        using var db = Open();
        using var query = Command(db, null, """
            SELECT COALESCE(root.Code, r.Code), r.ProductionBomStem, r.ProductionBomNumber FROM ProductRecipes r
            LEFT JOIN ProductRecipes root ON root.Id=r.ProductionBomRootId WHERE r.Id=$id
            """, ("$id", recipeId));
        using var row = query.ExecuteReader();
        if (!row.Read()) return null;
        var stem = row.IsDBNull(1) ? null : row.GetString(1);
        return WorkbenchBomDigitIndex(code, OptionalInt(row, 2), stem) is int index
            ? new(row.GetString(0), stem, index) : null;
    }

    public static string BomSuggestedName(ProductionBomPlan plan, string sourceCode, string sourceName)
    {
        var name = FabricCatalogView.FabricShortName(sourceName);
        return string.IsNullOrWhiteSpace(name) || name == sourceCode || name == plan.RootCode || name == plan.Stem
            ? plan.Code : name;
    }

    public ProductionBomPlan BomPlan(int draft, int? version, bool publishedZero = false)
    {
        using var db = Open();
        return ResolveBomPlan(db, null, draft, version, publishedZero);
    }

    private static ProductionBomPlan ResolveBomPlan(SqliteConnection db, SqliteTransaction? transaction,
        int draft, int? version, bool publishedZero)
    {
        using var query = Command(db, transaction, """
            SELECT v.Version, r.Id, root.Id, root.Code,
                   COALESCE(root.ProductionBomStem, r.ProductionBomStem, child.ProductionBomStem),
                   COALESCE((SELECT MAX(c.ProductionBomNumber) FROM ProductRecipes c WHERE c.ProductionBomRootId=root.Id),0)
            FROM ProductionProducts p
            JOIN ProductionAnalysisVersions v ON v.ProductId=p.Id
            JOIN ProductRecipes r ON r.Id=p.LegacyRecipeId
            JOIN ProductRecipes root ON root.Id=COALESCE(r.ProductionBomRootId,r.Id)
            LEFT JOIN ProductRecipes child ON child.Id=(
                SELECT c.Id FROM ProductRecipes c WHERE c.ProductionBomRootId=root.Id
                ORDER BY c.ProductionBomNumber LIMIT 1)
            WHERE p.Id=$draft
              AND v.Version=COALESCE($version,(SELECT MAX(latest.Version) FROM ProductionAnalysisVersions latest WHERE latest.ProductId=p.Id))
              AND v.EstimateJson IS NOT NULL
              AND COALESCE(json_type(v.InputJson,'$.KnittedGsm'),'null')='null'
              AND json_array_length(v.InputJson,'$.Weft')>0
              AND r.CircularKnitGsm IS NULL AND root.CircularKnitGsm IS NULL
              AND r.ProductType NOT IN ('بازرگانی','لمینتی')
              AND r.LayerType<>'دولایه'
            """, ("$draft", draft), ("$version", version));
        using var row = query.ExecuteReader();
        if (!row.Read()) throw new ArgumentException(BomSourceUnavailable);
        var rootCode = row.GetString(3);
        if (BomNumberPosition(rootCode) == 0)
            throw new ArgumentException("کد پارچهٔ مبنا با حرف انگلیسی آغاز شده و برای شماره‌گذاری BOM معتبر نیست.");
        var savedStem = row.IsDBNull(4) ? null : row.GetString(4);
        var zeroStem = BomStemFromManualZero(rootCode);
        var number = row.GetInt32(5) + 1;
        var canUsePublishedZero = savedStem is null && zeroStem is not null;
        if (number > 9) throw new InvalidOperationException("شماره‌های ۱ تا ۹ این نقشه استفاده شده‌اند.");
        if (savedStem is not null && savedStem != rootCode && savedStem != zeroStem)
        {
            // Earlier alphanumeric stems could omit a zero from the suffix instead of the BOM position.
            savedStem = zeroStem ?? rootCode;
        }
        var stem = savedStem ?? (publishedZero ? zeroStem : null) ?? rootCode;
        if (stem.Length > 79) throw new InvalidOperationException("کد این نقشه برای افزودن رقم BOM بیش از حد بلند است.");
        return new(draft, row.GetInt32(0), row.GetInt32(1), row.GetInt32(2), rootCode, stem, number,
            canUsePublishedZero, publishedZero && canUsePublishedZero);
    }

    public IReadOnlyList<ProductionBomSource> BomSources(int root)
    {
        using var db = Open();
        using var query = Command(db, null, """
            SELECT p.Id, v.Version, r.Code
            FROM ProductRecipes r JOIN ProductionProducts p ON p.LegacyRecipeId=r.Id
            JOIN ProductionAnalysisVersions v ON v.ProductId=p.Id
            WHERE COALESCE(r.ProductionBomRootId,r.Id)=$root AND v.EstimateJson IS NOT NULL
              AND r.CircularKnitGsm IS NULL
              AND COALESCE(json_type(v.InputJson,'$.KnittedGsm'),'null')='null'
              AND json_array_length(v.InputJson,'$.Weft')>0
              AND v.Version=(SELECT MAX(l.Version) FROM ProductionAnalysisVersions l
                             WHERE l.ProductId=p.Id AND l.EstimateJson IS NOT NULL)
            ORDER BY COALESCE(r.ProductionBomNumber,0)
            """, ("$root", root));
        using var rows = query.ExecuteReader();
        var result = new List<ProductionBomSource>();
        while (rows.Read()) result.Add(new(rows.GetInt32(0), rows.GetInt32(1), rows.GetString(2)));
        return result;
    }

    private static decimal BomDensity(ProductionAnalysisInput input)
    {
        if (input.WeftDesign is not { Variable: true } design) return input.WeftPerCm;
        if (input.WeftZones.Count != design.Zones.Count ||
            input.WeftZones.Any(zone => !FabricWeftDesign.ValidDensity(zone.Density)))
            return design.VariableAverageDensity() ?? 0;
        return design.TotalPicks!.Value / design.Zones.Select((zone, i) => zone.Picks / input.WeftZones[i].Density).Sum();
    }

    private static decimal DensityKey(decimal density) => Math.Round(density, 9);

    public ProductionBomCandidate PrepareBom(ProductionBomPlan plan, DateOnly date,
        IReadOnlyList<int?>? yarnIds = null, decimal? requestedDensity = null)
    {
        var source = Load(plan.SourceDraft, plan.SourceVersion);
        if (source is null || source.ExistingProductId != plan.SourceRecipeId || source.KnittedGsm.HasValue)
            throw new ArgumentException(BomSourceUnavailable);
        if (yarnIds is not null && yarnIds.Count != source.Weft.Count)
            throw new ArgumentException("برای هر ردیف پود یک نخ معتبر انتخاب کنید.");

        if (source.WeftDesign is { Variable: true } sourceDesign && source.WeftZones.Count != sourceDesign.Zones.Count)
            throw new ArgumentException("اطلاعات تراکم زون‌های آنالیز مبنا کامل نیست.");
        var baseDensity = BomDensity(source);
        if (!FabricWeftDesign.ValidDensity(baseDensity))
            throw new ArgumentException("تراکم آنالیز مبنا معتبر نیست.");
        var density = requestedDensity ?? baseDensity;
        var densityChanged = DensityKey(density) != DensityKey(baseDensity);
        var yarnChanged = yarnIds is not null && !source.Weft.Select(step => step.YarnId).SequenceEqual(yarnIds);
        var densityError = FabricWeftDesign.WithinTolerance(density, baseDensity, BomDensityTolerance)
            ? null : $"تراکم BOM باید در محدودهٔ ±{BomDensityTolerance}٪ تراکم آنالیز مبنا باشد.";
        if (densityChanged && FabricWeftDesign.ValidDensity(density))
        {
            if (source.WeftDesign is { Variable: true } design)
            {
                var factor = density / baseDensity;
                var zones = design.Zones.Select((zone, i) => zone with
                {
                    Density = (source.WeftZones.ElementAtOrDefault(i) is { Density: > 0 } saved ? saved.Density : zone.Density) * factor
                }).ToArray();
                if (zones.All(zone => FabricWeftDesign.ValidDensity(zone.Density)))
                {
                    source.WeftDesign = design with { Zones = zones };
                    for (var i = 0; i < zones.Length; i++)
                        source.WeftZones[i].Density = zones[i].Density;
                }
                else densityError ??= "تراکم یک یا چند زون خارج از محدودهٔ معتبر است.";
            }
            else
            {
                source.WeftPerCm = density;
                if (source.WeftDesign is { } fixedDesign)
                    source.WeftDesign = fixedDesign with { FixedDensity = density };
            }
        }

        if (yarnIds is not null)
            for (var i = 0; i < source.Weft.Count; i++) source.Weft[i].YarnId = yarnIds[i];
        foreach (var measurement in source.LameUsages.Values) measurement.MeasuredGrams = 0;
        source.DraftProductId = null;
        source.BaseVersion = 0;
        source.AnalysisDate = date;
        return new(source, baseDensity, density, densityError, densityChanged || yarnChanged);
    }

    public int SaveBom(ProductionBomPlan plan, IReadOnlyList<int?> yarnIds, DateOnly date, int user,
        string? lowWeftConfirmation = null, decimal? density = null, string? name = null)
    {
        var candidate = PrepareBom(plan, date, yarnIds, density);
        if (candidate.DensityError is { } densityError) throw new ArgumentException(densityError);
        if (yarnIds.Any(id => id is null or 0)) throw new ArgumentException("برای هر ردیف پود یک نخ معتبر انتخاب کنید.");
        if (!candidate.Changed) throw new ArgumentException("برای BOM جدید تراکم یا دست‌کم یک نخ پود را تغییر دهید.");
        var input = candidate.Input;
        if (settings.GetRequireFixedPlanPicks() && input.WeftDesign?.Variable != true && !input.WeftPlanPickCount.HasValue)
            throw new ArgumentException(FabricWeftDesign.MissingCatalogTotalPicks);
        var productName = FabricCatalogView.FabricShortName(name ?? BomSuggestedName(plan, input.Code,
            legacy.GetById(plan.SourceRecipeId)?.Name ?? input.Description));
        if (string.IsNullOrWhiteSpace(productName) || productName.Length > 250)
            throw new ArgumentException("نام کالای BOM را وارد کنید. نام حداکثر ۲۵۰ نویسه باشد.");
        input.Description = productName;
        var yarns = Yarns();
        if (ProductionEstimator.WeftPlanPickCountError(input) is { } planError) throw new ArgumentException(planError);
        var calculation = ProductionEstimator.Calculate(input, yarns);
        if (calculation.Estimate is null || calculation.Errors.Count > 0)
            throw new ArgumentException(calculation.Errors.Values.FirstOrDefault() ?? "محاسبهٔ BOM انجام نشد.");
        var quality = Review(input, calculation.Estimate, yarns);
        if (quality.Issues.FirstOrDefault(issue => issue.Blocking) is { } issue)
            throw new ArgumentException(issue.Message);
        if (quality.LowWeftConfirmation is { } token && token != lowWeftConfirmation)
            throw new ProductionBomReviewException(token, quality.Issues.Where(item => item.ConfirmLowWeft).Select(item => item.Message).ToArray());
        return SaveCore(input, user, null, null, plan);
    }

    private static (int Id, string Code) CreateBomRecipe(SqliteConnection db, SqliteTransaction transaction, ProductionBomPlan requested,
        ProductionAnalysisInput input)
    {
        var plan = ResolveBomPlan(db, transaction, requested.SourceDraft, requested.SourceVersion, requested.PublishedZero);
        if (plan != requested) throw new InvalidOperationException("شمارهٔ پیشنهادی BOM تغییر کرده است. فرم را دوباره باز کنید.");
        using (var patterns = Command(db, transaction, """
            SELECT v.InputJson FROM ProductRecipes r
            JOIN ProductionProducts p ON p.LegacyRecipeId=r.Id
            JOIN ProductionAnalysisVersions v ON v.ProductId=p.Id
            WHERE COALESCE(r.ProductionBomRootId,r.Id)=$root
              AND v.Version=(SELECT MAX(l.Version) FROM ProductionAnalysisVersions l WHERE l.ProductId=p.Id)
            """, ("$root", plan.RootId)))
        using (var rows = patterns.ExecuteReader())
        {
            while (rows.Read())
            {
                if (!rows.IsDBNull(0) && JsonSerializer.Deserialize<ProductionAnalysisInput>(rows.GetString(0)) is { } previous &&
                    DensityKey(BomDensity(previous)) == DensityKey(BomDensity(input)) &&
                    previous.Weft.Select(step => step.YarnId).SequenceEqual(input.Weft.Select(step => step.YarnId)))
                    throw new ArgumentException("همین تراکم و ترتیب نخ پود قبلاً برای این نقشه ثبت شده است.");
            }
        }
        using var verify = Command(db, transaction, """
            SELECT EXISTS(SELECT 1 FROM ProductRecipes WHERE Code=$code COLLATE NOCASE)
                OR EXISTS(SELECT 1 FROM ProductionProducts WHERE Code=$code COLLATE NOCASE)
            """, ("$code", plan.Code));
        if (Convert.ToInt32(verify.ExecuteScalar(), CultureInfo.InvariantCulture) != 0)
            throw new InvalidOperationException("کد پیشنهادی BOM قبلاً برای کالای دیگری ثبت یا رزرو شده است.");

        using var insert = Command(db, transaction, """
            INSERT INTO ProductRecipes (Code,Name,ProductGroupName,ImagePath,ProfitCategoryName,WasteCategoryName,
                ProductType,ProductStatus,MeasurementUnit,LaminationOrigin,WeftDensity,DyeType,LayerType,
                BrushingMode,FinishingType,ProductionWeftDesign,CatalogCreatedOn,CatalogDyeType,
                ProductionBomStem,ProductionBomRootId,ProductionBomNumber)
            SELECT $code,$name,ProductGroupName,ImagePath,ProfitCategoryName,WasteCategoryName,
                ProductType,ProductStatus,MeasurementUnit,LaminationOrigin,$density,DyeType,LayerType,
                BrushingMode,FinishingType,$design,$day,CatalogDyeType,$stem,$root,$number
            FROM ProductRecipes WHERE Id=$source RETURNING Id
            """, ("$code", plan.Code), ("$source", plan.SourceRecipeId), ("$stem", plan.Stem), ("$root", plan.RootId),
            ("$number", plan.Number), ("$density", BomDensity(input).ToString(CultureInfo.InvariantCulture)),
            ("$name", FabricCatalogView.FabricFullName(input.Description, null, input.WeftDesign, BomDensity(input))),
            ("$design", input.WeftDesign is null ? null : JsonSerializer.Serialize(input.WeftDesign)), ("$day", DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeBySystemTimeZoneId(
                DateTimeOffset.UtcNow, "Asia/Tehran").DateTime).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)));
        return (Convert.ToInt32(insert.ExecuteScalar(), CultureInfo.InvariantCulture), plan.Code);
    }
}

public sealed class ProductionBomReviewException(string token, IReadOnlyList<string> issues) : ArgumentException("مصرف کم بعضی نخ‌ها نیازمند بررسی است.")
{
    public string Token { get; } = token;
    public IReadOnlyList<string> Issues { get; } = issues;
}
