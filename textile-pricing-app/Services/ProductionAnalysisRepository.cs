using System.Globalization;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using TextilePricingApp.Models;

namespace TextilePricingApp.Services;

public sealed partial class ProductionAnalysisRepository(
    IWebHostEnvironment environment, AnalysisRepository legacy, MaterialRepository materials, SettingsRepository settings)
{
    public const string CommercialProductMessage = "پارچهٔ بازرگانی در مسیر فروش و بازرگانی ثبت و بررسی می‌شود.";
    private const string ProductionDraftFilter = """
        COALESCE(trim(r.ProductType), '') <> $commercialType
        AND COALESCE(json_extract(v.InputJson, '$.ProductType'), -1) <> $commercialValue
        """;
    private readonly string _database = Path.Combine(environment.ContentRootPath, "App_Data", "pricing.db");

    private readonly object _historyLock = new();
    private DateOnly _historyDate;
    private ProductionHistorySample[] _history = [];
    private LegacyYarnConsumption[] _legacyHistory = [];

    public ProductionQualityReview Review(ProductionAnalysisInput input, ProductionEstimate? estimate, IReadOnlyDictionary<int, ProductionYarn> yarns)
    {
        var today = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeBySystemTimeZoneId(DateTimeOffset.UtcNow, "Asia/Tehran").DateTime);
        ProductionHistorySample[] history;
        LegacyYarnConsumption[] legacyHistory;
        lock (_historyLock)
        {
            if (_historyDate != today)
            {
                _history = LoadHistory(yarns);
                _legacyHistory = LoadLegacyConsumption();
                _historyDate = today;
            }
            history = _history;
            legacyHistory = _legacyHistory;
        }
        var lowWeftWarningGrams = input.WeftDesign?.Variable == true && estimate is not null
            ? settings.GetLowWeftWarningGrams() : ProductionAnalysisQuality.MinimumYarnGrams;
        var fixedMinimum = estimate is not null && input.KnittedGsm is null && input.WeftDesign?.Variable != true
            ? settings.GetFixedYarnMinimumGrams() : ProductionAnalysisQuality.MinimumYarnGrams;
        return ProductionAnalysisQuality.Review(input, estimate, yarns, history, legacyHistory, lowWeftWarningGrams, fixedMinimum);
    }

    private ProductionHistorySample[] LoadHistory(IReadOnlyDictionary<int, ProductionYarn> yarns)
    {
        using var db = Open();
        using var command = Command(db, null, $"""
            SELECT p.Id, p.LegacyRecipeId, v.InputJson
            FROM ProductionProducts p JOIN ProductionAnalysisVersions v ON v.ProductId=p.Id
            LEFT JOIN ProductRecipes r ON r.Id=p.LegacyRecipeId
            WHERE v.Version=(SELECT MAX(latest.Version) FROM ProductionAnalysisVersions latest WHERE latest.ProductId=p.Id)
                AND v.EstimateJson IS NOT NULL AND {ProductionDraftFilter}
            """, ("$commercialType", ProductTypeCatalog.ToStorage(ProductType.Commercial)), ("$commercialValue", (int)ProductType.Commercial));
        using var reader = command.ExecuteReader();
        var samples = new List<ProductionHistorySample>();
        while (reader.Read())
        {
            var input = JsonSerializer.Deserialize<ProductionAnalysisInput>(reader.GetString(2));
            var estimate = input is null ? null : ProductionEstimator.Calculate(input, yarns).Estimate;
            if (input is null || estimate is null || !ProductionAnalysisQuality.CanLearnFrom(estimate) ||
                estimate.Lines.GroupBy(line => ProductionAnalysisQuality.Material(line.YarnId, yarns))
                .Any(group => group.Sum(line => line.Grams) < ProductionAnalysisQuality.MinimumYarnGrams))
                continue;
            samples.Add(new(reader.GetInt32(0), reader.IsDBNull(1) ? null : reader.GetInt32(1), input, estimate));
        }
        return samples.ToArray();
    }

    private LegacyYarnConsumption[] LoadLegacyConsumption()
    {
        using var db = Open();
        using var command = Command(db, null, """
            SELECT r.Id, r.Code, m.Id, SUM(CAST(c.Quantity AS REAL)) * 1000
            FROM ProductComponents c
            JOIN ProductRecipes r ON r.Id=c.ProductRecipeId
            JOIN Materials m ON m.Id=c.MaterialId
            WHERE r.MeasurementUnit=$meter AND m.MeasurementUnit=$kilogram AND trim(m.Kind)='نخ'
                AND COALESCE(trim(r.ProductType), '') <> $commercialType
                AND CAST(r.GramPerMeter AS REAL) BETWEEN 1 AND 1000
                AND CAST(c.Quantity AS REAL)>0
            GROUP BY r.Id, r.Code, m.Id
            HAVING SUM(CAST(c.Quantity AS REAL)) * 1000 BETWEEN 20 AND 1200
            """, ("$meter", MeasurementUnitCatalog.Meter), ("$kilogram", MeasurementUnitCatalog.Kilogram),
            ("$commercialType", ProductTypeCatalog.ToStorage(ProductType.Commercial)));
        using var reader = command.ExecuteReader();
        var samples = new List<LegacyYarnConsumption>();
        while (reader.Read())
            samples.Add(new(reader.GetInt32(0), reader.GetString(1), reader.GetInt32(2), decimal.Round(reader.GetDecimal(3), 3)));
        return samples.ToArray();
    }

    public IReadOnlyList<ProductionDraft> Drafts()
    {
        using var db = Open();
        using var command = Command(db, null, $"""
            SELECT p.Id, p.Code, v.Version, COALESCE(json_extract(v.EstimateJson,'$.NeedsConfirmation'),0)
            FROM ProductionProducts p JOIN ProductionAnalysisVersions v ON v.ProductId=p.Id
            LEFT JOIN ProductRecipes r ON r.Id=p.LegacyRecipeId
            WHERE v.Version=(SELECT MAX(latest.Version) FROM ProductionAnalysisVersions latest WHERE latest.ProductId=p.Id)
                AND {ProductionDraftFilter}
            ORDER BY p.Code
            """, ("$commercialType", ProductTypeCatalog.ToStorage(ProductType.Commercial)), ("$commercialValue", (int)ProductType.Commercial));
        using var reader = command.ExecuteReader();
        var rows = new List<ProductionDraft>();
        while (reader.Read())
        {
            rows.Add(new(reader.GetInt32(0), reader.GetString(1), reader.GetInt32(2), reader.GetBoolean(3)));
        }

        return rows;
    }

    public ProductionAnalysisInput? Load(int id, int? version = null)
    {
        using var db = Open();
        using var command = Command(db, null, $"""
            SELECT v.Version, v.InputJson, v.SavedAt FROM ProductionProducts p
            JOIN ProductionAnalysisVersions v ON v.ProductId=p.Id
            LEFT JOIN ProductRecipes r ON r.Id=p.LegacyRecipeId
            WHERE p.Id=$id AND v.Version=COALESCE($version,(SELECT MAX(latest.Version) FROM ProductionAnalysisVersions latest WHERE latest.ProductId=p.Id))
                AND {ProductionDraftFilter}
            """, ("$id", id), ("$version", version), ("$commercialType", ProductTypeCatalog.ToStorage(ProductType.Commercial)), ("$commercialValue", (int)ProductType.Commercial));
        using var reader = command.ExecuteReader();
        if (!reader.Read())
        {
            return null;
        }

        var input = JsonSerializer.Deserialize<ProductionAnalysisInput>(reader.GetString(1))!;
        if (DateTimeOffset.TryParse(reader.GetString(2), CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var savedAt))
            input.AnalysisDate = ProductionAnalysisDateBinder.RestoreLegacy(input.AnalysisDate, DateOnly.FromDateTime(
                TimeZoneInfo.ConvertTimeBySystemTimeZoneId(savedAt, "Asia/Tehran").DateTime));
        input.DraftProductId = id;
        input.BaseVersion = reader.GetInt32(0);
        return input;
    }

    public IReadOnlyDictionary<int, ProductionYarn> Yarns()
    {
        materials.EnsureInitialized();
        using var db = Open();
        using var command = Command(db, null, """
            SELECT y.Id, y.MaterialId, CASE WHEN d.MaterialId IS NULL THEN y.Name ELSE m.Name END,
                y.YarnType, y.CountSystem, y.CountValue, y.Plies, y.SinglePlyCount, y.SpecificationJson, d.Code,
                json_extract(d.DefinitionJson, '$.Kind')
            FROM ProductionYarns y JOIN Materials m ON m.Id=y.MaterialId
            LEFT JOIN CatalogYarnDefinitions d ON d.MaterialId=m.Id
            WHERE trim(m.Kind) = 'نخ' ORDER BY y.Name, y.Id
            """);
        using var reader = command.ExecuteReader();
        var yarns = new Dictionary<int, ProductionYarn>();
        while (reader.Read())
        {
            var id = reader.GetInt32(0);
            yarns.Add(id, new(id, reader.GetInt32(1), reader.GetString(2), reader.GetString(3),
                Enum.Parse<YarnCountSystem>(reader.GetString(4)), decimal.Parse(reader.GetString(5), CultureInfo.InvariantCulture),
                reader.GetInt32(6), reader.GetBoolean(7), reader.IsDBNull(8) ? null : JsonSerializer.Deserialize<ProductionYarnDetails>(reader.GetString(8)),
                reader.IsDBNull(9) ? null : reader.GetString(9),
                CatalogKind: reader.IsDBNull(10) ? ProductionYarnKind.Ordinary : (ProductionYarnKind)reader.GetInt32(10)));
        }

        var catalogNames = materials.GetByKind("نخ", take: -1).ToDictionary(material => material.Id, material => material.Name);
        var measurements = ReadLameMeasurements(db);
        foreach (var (id, definition) in materials.YarnDefinitions())
        {
            if (!catalogNames.TryGetValue(id, out var name)) continue;
            if (definition.UnratedLame)
            {
                yarns.Add(-id, new(-id, id, name, definition.ShortName, YarnCountSystem.Tex,
                    0, definition.Plies ?? 1, false, CatalogCode: definition.Code, UnratedLame: true,
                    VerifiedGramsPerYarnMeter: measurements.TryGetValue(-id, out var rate) ? rate : null));
                continue;
            }
            if (definition.EquivalentDenier is not decimal denier || definition.CountSystem is not { } system) continue;
            var geometry = system == YarnCountSystem.Micron;
            var details = definition.Estimated || geometry
                ? new ProductionYarnDetails(new() { Kind = definition.Kind }, geometry ? "geometry" : "catalog-estimate", true)
                : null;
            yarns.Add(-id, new(-id, id, name, definition.ShortName, geometry ? YarnCountSystem.Denier : system,
                geometry ? denier : definition.Count, definition.Plies ?? 1, !geometry && definition.SinglePlyCount, details, definition.Code,
                VerifiedGramsPerYarnMeter: measurements.TryGetValue(-id, out var measuredRate) ? measuredRate : null,
                CatalogKind: definition.Kind));
        }
        return yarns;
    }

    private static IReadOnlyDictionary<int, decimal> ReadLameMeasurements(SqliteConnection db)
    {
        using var command = Command(db, null, """
            SELECT json_extract(measurement.value,'$.YarnId'),
                   measurement.value -> '$.GramsPerYarnMeter'
            FROM ProductionAnalysisVersions v, json_each(v.EstimateJson,'$.LameMeasurements') measurement
            ORDER BY v.Id DESC
            """);
        using var reader = command.ExecuteReader();
        var measurements = new Dictionary<int, decimal>();
        while (reader.Read())
        {
            if (!reader.IsDBNull(0) && !reader.IsDBNull(1) &&
                decimal.TryParse(reader.GetString(1), NumberStyles.Float, CultureInfo.InvariantCulture, out var rate) && rate > 0)
                measurements.TryAdd(reader.GetInt32(0), rate);
        }
        return measurements;
    }

    public sealed record YarnChoice(int Id, int MaterialId, string Name, string Detail, string Code);

    public (IReadOnlyList<YarnChoice> Items, bool HasMore) FindYarnChoices(string? search, int offset, int? selectedId = null,
        int? materialId = null, LiningYarnRole? liningRole = null, string? liningColor = null)
    {
        const int pageSize = 30;
        var eligible = liningRole is { } role
            ? JsonSerializer.Serialize(Yarns().Values.Where(yarn => LiningYarnRules.Allows(yarn, role, liningColor)).Select(yarn => yarn.Id))
            : null;
        materials.EnsureInitialized();
        using var db = Open();
        db.CreateFunction<string, string, bool>("yarn_matches", (text, query) =>
            MaterialRepository.SearchMatches(text, query), isDeterministic: true);
        db.CreateFunction<string, string, string, int>("lookup_rank", LookupSearchText.Rank, isDeterministic: true);
        db.CreateFunction<string, string>("yarn_full_name",
            json => JsonSerializer.Deserialize<CatalogYarnDefinition>(json)!.FullName, isDeterministic: true);
        using var command = Command(db, null, """
            WITH choices AS (
                SELECT y.Id, m.Id AS MaterialId, m.Name, y.YarnType || ' · ' || y.CountValue || ' ' ||
                    y.CountSystem || ' · ' || y.Plies || ' لا' AS Detail, CAST(m.Id AS TEXT) AS Code, y.Name AS Aliases
                FROM ProductionYarns y JOIN Materials m ON m.Id=y.MaterialId
                WHERE trim(m.Kind) = 'نخ'
                    AND (y.Id=$selected OR NOT EXISTS (SELECT 1 FROM CatalogYarnDefinitions d WHERE d.MaterialId=m.Id))
                UNION ALL
                SELECT -m.Id, m.Id, m.Name, 'نیازمند تأیید مشخصات فنی', CAST(m.Id AS TEXT), ''
                FROM Materials m WHERE trim(m.Kind) = 'نخ'
                    AND NOT EXISTS (SELECT 1 FROM ProductionYarns y WHERE y.MaterialId=m.Id)
                    AND NOT EXISTS (SELECT 1 FROM CatalogYarnDefinitions d WHERE d.MaterialId=m.Id)
                UNION ALL
                SELECT -m.Id, m.Id, m.Name,
                    CASE WHEN json_extract(d.DefinitionJson,'$.Kind') = 2 AND json_extract(d.DefinitionJson,'$.Count') <= 0
                             THEN 'لمه بدون نمره · ثبت مصرف در آنالیز'
                        WHEN json_extract(d.DefinitionJson,'$.Count') <= 0 THEN 'نمره ثبت نشده'
                        WHEN json_extract(d.DefinitionJson,'$.CountSystem') = 5 THEN 'نوار متالیک · برآورد از میکرون و عرض برش'
                        WHEN json_extract(d.DefinitionJson,'$.Estimated') = 1 THEN 'نمره تخمینی'
                        ELSE 'مشخصات ثبت‌شده' END, d.Code, yarn_full_name(d.DefinitionJson)
                FROM CatalogYarnDefinitions d JOIN Materials m ON m.Id=d.MaterialId WHERE trim(m.Kind)='نخ'
            )
            SELECT Id, MaterialId, Name, Detail, Code FROM choices
            WHERE ($materialId IS NULL OR MaterialId=$materialId)
                AND ($eligible IS NULL OR Id IN (SELECT value FROM json_each($eligible)))
                AND ($search = '' OR yarn_matches(Code || ' ' || MaterialId || ' ' || Name || ' ' || Detail || ' ' || Aliases, $search))
            ORDER BY CASE WHEN Id=$selected THEN 0 ELSE 1 END,
                CASE WHEN $search = '' THEN 0 ELSE lookup_rank(Code, Name, $search) END, Name, MaterialId, Id
            LIMIT $limit OFFSET $offset
            """, ("$search", search?.Trim() ?? ""), ("$selected", string.IsNullOrWhiteSpace(search) ? selectedId ?? 0 : 0),
            ("$limit", pageSize + 1), ("$offset", offset), ("$materialId", materialId), ("$eligible", eligible));
        using var reader = command.ExecuteReader();
        var choices = new List<YarnChoice>();
        while (choices.Count < pageSize && reader.Read())
            choices.Add(new(reader.GetInt32(0), reader.GetInt32(1), reader.GetString(2), reader.GetString(3), reader.GetString(4)));
        return (choices, reader.Read());
    }

    public string CatalogYarnLabel(int id)
    {
        if (id < 0 && id != int.MinValue && materials.GetById(-id) is { } material && material.Kind.Trim() == "نخ")
        {
            var definition = materials.YarnDefinitions().GetValueOrDefault(material.Id);
            return definition is null ? $"{material.Id} — {material.Name}" : $"{definition.Code} — {material.Name}";
        }
        return "";
    }

    public IReadOnlyList<ProductionYarnRequest> PendingYarns()
    {
        using var db = Open();
        using var command = Command(db, null, """
            SELECT r.Id, r.Description FROM ProductionYarnRequests r
            WHERE NOT EXISTS (SELECT 1 FROM ProductionYarns y WHERE y.RequestId=r.Id)
            ORDER BY r.Id DESC
            """);
        using var reader = command.ExecuteReader();
        var rows = new List<ProductionYarnRequest>();
        while (reader.Read())
        {
            rows.Add(new(reader.GetInt32(0), reader.GetString(1)));
        }

        return rows;
    }

    public void RequestYarn(string description, int user)
    {
        if (string.IsNullOrWhiteSpace(description) || description.Trim().Length > 250)
        {
            throw new ArgumentException("شرح نخ باید بین ۱ تا ۲۵۰ نویسه باشد.");
        }

        using var db = Open();
        using var command = Command(db, null, """
            INSERT INTO ProductionYarnRequests (Description, RequestedBy, RequestedAt) VALUES ($description,$user,$at)
            """, ("$description", description.Trim()), ("$user", user), ("$at", Timestamp()));
        command.ExecuteNonQuery();
    }

    public bool ApproveYarn(ProductionYarnApproval input, int user)
    {
        var material = materials.GetById(input.MaterialId);
        if (material?.Kind.Trim() != "نخ" || string.IsNullOrWhiteSpace(input.YarnType) || input.YarnType.Trim().Length > 80)
        {
            throw new ArgumentException("نخ موجود در فهرست مواد و نوع فنی نخ را وارد کنید.");
        }

        var (tex, details) = ProductionYarnMass.Resolve(input);
        var normalized = details is not null && details.Basis != "finished-count";
        if (normalized) ProductionEstimator.Tex(YarnCountSystem.Tex, tex, 1, false);
        using var db = Open();
        using var command = Command(db, null, """
            INSERT INTO ProductionYarns
                (RequestId, MaterialId, Name, YarnType, CountSystem, CountValue, Plies, SinglePlyCount, ApprovedBy, ApprovedAt, SpecificationJson)
            SELECT r.Id,$material,$name,$type,$system,$count,$plies,$single,$user,$at,$spec
            FROM ProductionYarnRequests r WHERE r.Id=$request
              AND NOT EXISTS (SELECT 1 FROM ProductionYarns y WHERE y.RequestId=r.Id)
            """, ("$material", material.Id), ("$name", material.Name), ("$type", input.YarnType.Trim()),
            ("$system", (normalized ? YarnCountSystem.Tex : input.CountSystem).ToString()), ("$count", Number(normalized ? tex : input.Count)), ("$plies", input.Plies),
            ("$single", details is null && input.SinglePlyCount ? 1 : 0), ("$spec", details is null ? null : JsonSerializer.Serialize(details)), ("$user", user), ("$at", Timestamp()), ("$request", input.RequestId));
        return command.ExecuteNonQuery() == 1;
    }

    public (int Beams, int YarnTypes) GetLimits() => settings.GetProductionLimits();

    public Dictionary<string, string> ValidateLimits(ProductionAnalysisInput input, IReadOnlyDictionary<int, ProductionYarn> yarns)
    {
        var limits = GetLimits();
        var errors = new Dictionary<string, string>();
        if (input.KnittedGsm.HasValue && input.ProductType == ProductType.Lining)
        {
            var color = ProductionColor.Normalize(input.ProductType, input.DyeType);
            CheckLiningYarn(input.KnitUnderYarnId, LiningYarnRole.Under, nameof(input.KnitUnderYarnId));
            CheckLiningYarn(input.KnitFaceYarnId, LiningYarnRole.Face, nameof(input.KnitFaceYarnId));

            void CheckLiningYarn(int? id, LiningYarnRole role, string field)
            {
                if (id is int selected && (!yarns.TryGetValue(selected, out var yarn) || !LiningYarnRules.Allows(yarn, role, color)))
                    errors[$"Input.{field}"] = LiningYarnRules.Message(role, color);
            }
        }
        if (input.Beams.Count > limits.Beams)
            errors["Input.Beams"] = $"حداکثر تعداد چله‌ها {limits.Beams} است.";
        for (var i = 0; i < input.Beams.Count; i++)
        {
            var beam = input.Beams[i];
            if (beam.YarnTypes < 1 || beam.YarnTypes > limits.YarnTypes ||
                ProductionYarnMass.CountTypes(beam, yarns) > limits.YarnTypes)
                errors[$"Input.Beams[{i}].YarnTypes"] = $"تعداد نوع نخ هر چله باید بین ۱ و {limits.YarnTypes} باشد.";
        }
        return errors;
    }

    public const int MaximumPhotos = 5;
    public const int MaximumPhotoBytes = 5 * 1024 * 1024;

    private const string PhotosThroughVersion = """
        FROM ProductionAnalysisPhotos ph
        JOIN ProductionAnalysisVersions v ON v.Id=ph.VersionId
        WHERE v.ProductId=$product AND v.Version <= $version
        """;

    public IReadOnlyList<int> PhotoIds(int productId, int version)
    {
        using var db = Open();
        using var command = Command(db, null, $"SELECT ph.Id {PhotosThroughVersion} ORDER BY ph.Id",
            ("$product", productId), ("$version", version));
        using var reader = command.ExecuteReader();
        var ids = new List<int>();
        while (reader.Read()) ids.Add(reader.GetInt32(0));
        return ids;
    }

    public (byte[] Content, string ContentType)? ReadPhoto(int productId, int version, int photo)
    {
        using var db = Open();
        using var command = Command(db, null, $"SELECT ph.Content, ph.ContentType {PhotosThroughVersion} AND ph.Id=$photo",
            ("$product", productId), ("$version", version), ("$photo", photo));
        using var reader = command.ExecuteReader();
        return reader.Read() ? ((byte[])reader.GetValue(0), reader.GetString(1)) : null;
    }

    public int Save(ProductionAnalysisInput input, int user, IReadOnlyList<(byte[] Content, string ContentType)>? photos = null, string? unfinishedToken = null) =>
        SaveCore(input, user, photos, unfinishedToken, null);

    private int SaveCore(ProductionAnalysisInput input, int user, IReadOnlyList<(byte[] Content, string ContentType)>? photos,
        string? unfinishedToken, ProductionBomPlan? bom)
    {
        var selected = input.ExistingProductId.HasValue ? legacy.GetById(input.ExistingProductId.Value) : null;
        if (input.ExistingProductId.HasValue && selected is null)
        {
            throw new ArgumentException("کالای موجود پیدا نشد.");
        }

        if (input.ProductType == ProductType.Commercial || selected?.ProductType == ProductType.Commercial)
        {
            throw new ArgumentException(CommercialProductMessage);
        }

        var prior = input.DraftProductId is int draftId ? Load(draftId) : null;
        if (input.DraftProductId.HasValue && prior is null)
            throw new ArgumentException("پیش‌نویس در کارتابل تولید در دسترس نیست.");
        if (prior is not null && prior.TemporaryCode != input.TemporaryCode)
            throw new ArgumentException("نوع کد پیش‌نویس قابل تغییر نیست.");

        input.TemporaryDesigner = input.TemporaryCode ? input.TemporaryDesigner?.Trim() : null;
        input.TemporaryDescription = input.TemporaryCode ? input.TemporaryDescription?.Trim() : null;
        if (input.TemporaryCode &&
            (selected is not null || input.TemporaryDesigner is null or "" || input.TemporaryDesigner.Length > 120 ||
                input.TemporaryDescription is null or "" || input.TemporaryDescription.Length > 250))
            throw new ArgumentException("برای کد موقت، نام طراح و شرح پارچه را وارد کنید.");

        if (selected is not null)
        {
            input.Unit = selected.MeasurementUnit;
            input.Group = selected.ProductGroupName;
            input.ApplyCatalogColor(selected, prior);
        }
        if (input.TemporaryCode && input.KnittedGsm.HasValue)
        {
            if (input.KnittedGsm is not (> 0 and <= 2000) || input.KnitMetersPerKg is not (> 0 and <= 1000))
                throw new ArgumentException("وزن اسمی و متر در کیلوگرم گردباف موقت را وارد کنید.");
            input.ProductType = ProductType.Lining;
            input.Group = FabricCatalogView.CircularKnitGroup;
            input.ApplyCatalogConstruction(input.KnittedGsm, input.KnitMetersPerKg);
        }
        else
        {
            input.ApplyCatalogConstruction(selected?.KnittedGsm, selected?.KnitMetersPerKg);
        }
        input.DyeType = ProductionColor.Normalize(input.ProductType, input.DyeType);
        input.Code = (selected?.Code ?? input.Code ?? "").Trim();
        input.Description = (input.Description ?? "").Trim();
        input.Group = (input.Group ?? "").Trim();
        if (input.Code.Length is 0 or > 80 || input.Description.Length is 0 or > 250 || input.Group.Length > 150 ||
            selected is null && input.Group.Length == 0 ||
            !ProductTypeCatalog.SaveOptions.Any(option => option.Value == input.ProductType) ||
            input.Unit is not (MeasurementUnitCatalog.Meter or MeasurementUnitCatalog.Kilogram))
        {
            throw new ArgumentException("کد، شرح، نوع، واحد و برای کالای جدید گروه معتبر لازم است.");
        }

        if (input.Beams.Count > SettingsRepository.MaximumSupportedBeams || input.Beams.Select(beam => beam.Slot).Distinct().Count() != input.Beams.Count ||
            input.Beams.Any(beam => !Enum.IsDefined(beam.Slot) || beam.Steps.Count > 120) || input.Weft.Count > 12)
        {
            throw new ArgumentException("تعداد یا ترتیب ردیف‌های چله و پود معتبر نیست.");
        }

        if (input.KnittedGsm is null && ProductionEstimator.WeftPickCountError(input) is { } weftError)
            throw new ArgumentException(weftError);
        if (settings.GetRequireFixedPlanPicks() && !input.KnittedGsm.HasValue && input.WeftDesign?.Variable != true &&
            !input.WeftPlanPickCount.HasValue)
            throw new ArgumentException(input.ExistingProductId.HasValue ? FabricWeftDesign.MissingCatalogTotalPicks : "تعداد کل پود نقشه را وارد کنید.");
        if (ProductionEstimator.WeftPlanPickCountError(input) is { } planError)
            throw new ArgumentException(planError);
        if (ProductionEstimator.WidthConflict(input.ReedCm, input.RawWidthCm) is { } widthError)
            throw new ArgumentException(widthError);

        input.WeftWastePercent = ProductionEstimator.EffectiveWeftWastePercent(input);
        var yarns = Yarns();
        if (ValidateLimits(input, yarns).Values.FirstOrDefault() is { } limitError)
            throw new ArgumentException(limitError);

        var selectedLame = ProductionEstimator.SelectedLame(input, yarns).Select(yarn => yarn.Id).ToHashSet();
        input.LameUsages = input.LameUsages.Where(item => selectedLame.Contains(item.Key)).ToDictionary();
        var calculation = ProductionEstimator.Calculate(input, yarns);
        if (input.KnittedGsm.HasValue && calculation.Errors.Values.FirstOrDefault() is { } knitError)
            throw new ArgumentException(knitError);
        if (input.LameUsages.Values.Any(usage => usage.MeasuredGrams != 0) && calculation.Estimate is null)
            throw new ArgumentException("برای ثبت راستی‌آزمایی لمه، خطاهای آنالیز را برطرف کنید.");
        using var db = Open();
        using var transaction = db.BeginTransaction(deferred: false);
        RequireUnfinishedToken(db, transaction, user, unfinishedToken, input);
        if (bom is not null)
        {
            var assignment = CreateBomRecipe(db, transaction, bom, input);
            input.ExistingProductId = assignment.Id;
            input.Code = assignment.Code;
        }
        var identity = bom is null ? selected?.Id : input.ExistingProductId;
        var productId = IdentifyProduct(db, transaction, input, identity);
        using var version = Command(db, transaction, """
            SELECT COALESCE(MAX(Version),0) FROM ProductionAnalysisVersions WHERE ProductId=$id
            """, ("$id", productId));
        var current = Convert.ToInt32(version.ExecuteScalar(), CultureInfo.InvariantCulture);
        if (current != input.BaseVersion)
        {
            throw new InvalidOperationException("نسخهٔ دیگری ثبت شده است. آخرین پیش‌نویس را باز کنید.");
        }

        using var photoCount = Command(db, transaction, $"SELECT COUNT(*) {PhotosThroughVersion}",
            ("$product", productId), ("$version", current));
        var totalPhotos = Convert.ToInt32(photoCount.ExecuteScalar(), CultureInfo.InvariantCulture) + (photos?.Count ?? 0);
        if (totalPhotos > MaximumPhotos)
            throw new ArgumentException("حداکثر ۵ عکس برای هر آنالیز مجاز است.");
        if (input.TemporaryCode && totalPhotos == 0)
            throw new ArgumentException("برای کد موقت، دست‌کم یک عکس پارچه الزامی است.");

        using var insert = Command(db, transaction, """
            INSERT INTO ProductionAnalysisVersions (ProductId, Version, InputJson, EstimateJson, Source, SavedBy, SavedAt, WorkflowStatus)
            VALUES ($product,$version,$input,$estimate,'theoretical',$user,$at,'Estimated') RETURNING Id
            """, ("$product", productId), ("$version", current + 1), ("$input", JsonSerializer.Serialize(input)),
            ("$estimate", calculation.Estimate is null ? null : JsonSerializer.Serialize(calculation.Estimate)),
            ("$user", user), ("$at", Timestamp()));
        var versionId = Convert.ToInt32(insert.ExecuteScalar(), CultureInfo.InvariantCulture);
        SaveRows(db, transaction, versionId, input, yarns);
        if (photos is not null)
        {
            foreach (var photo in photos)
            {
                using var insertPhoto = Command(db, transaction, """
                    INSERT INTO ProductionAnalysisPhotos (VersionId, ContentType, Content) VALUES ($version,$type,$content)
                    """, ("$version", versionId), ("$type", photo.ContentType), ("$content", photo.Content));
                insertPhoto.ExecuteNonQuery();
            }
        }
        if (unfinishedToken is not null)
        {
            using var finish = Command(db, transaction, "DELETE FROM ProductionUnfinishedAnalysis WHERE UserId=$user", ("$user", user));
            finish.ExecuteNonQuery();
        }
        transaction.Commit();
        lock (_historyLock) _historyDate = default;
        return productId;
    }

    public string? LatestColorForPricing(int recipeId)
    {
        using var db = Open();
        using var query = Command(db, null, """
            SELECT json_extract(v.InputJson, '$.DyeType')
            FROM ProductionProducts p
            JOIN ProductionAnalysisVersions v ON v.ProductId=p.Id
            WHERE p.LegacyRecipeId=$recipe
            ORDER BY v.Version DESC LIMIT 1
            """, ("$recipe", recipeId));
        var color = query.ExecuteScalar() as string;
        return string.IsNullOrWhiteSpace(color) ? null : color;
    }

    private static int IdentifyProduct(SqliteConnection db, SqliteTransaction transaction, ProductionAnalysisInput input, int? existingId)
    {
        if (input.DraftProductId.HasValue)
        {
            using var find = Command(db, transaction, "SELECT LegacyRecipeId, Code FROM ProductionProducts WHERE Id=$id",
                ("$id", input.DraftProductId.Value));
            using var reader = find.ExecuteReader();
            if (!reader.Read() || (reader.IsDBNull(0) ? (int?)null : reader.GetInt32(0)) != existingId ||
                existingId is null && !string.Equals(reader.GetString(1), input.Code, StringComparison.OrdinalIgnoreCase))
            {
                throw new ArgumentException("هویت و کد پیش‌نویس را نمی‌توان از فرم تغییر داد.");
            }

            return input.DraftProductId.Value;
        }

        using var duplicate = Command(db, transaction, """
            SELECT EXISTS(SELECT 1 FROM ProductionProducts WHERE Code=$code OR LegacyRecipeId=$legacy)
                OR EXISTS(SELECT 1 FROM ProductRecipes WHERE Code=$code COLLATE NOCASE AND ($legacy IS NULL OR Id<>$legacy))
            """, ("$code", input.Code), ("$legacy", existingId));
        if (Convert.ToInt32(duplicate.ExecuteScalar(), CultureInfo.InvariantCulture) != 0)
        {
            throw new ArgumentException("کد تکراری است. کالای موجود یا پیش‌نویس قبلی را باز کنید.");
        }

        using var insert = Command(db, transaction, """
            INSERT INTO ProductionProducts (LegacyRecipeId, Code) VALUES ($legacy,$code) RETURNING Id
            """, ("$legacy", existingId), ("$code", input.Code));
        return Convert.ToInt32(insert.ExecuteScalar(), CultureInfo.InvariantCulture);
    }

    private static void SaveRows(SqliteConnection db, SqliteTransaction transaction, int version,
        ProductionAnalysisInput input, IReadOnlyDictionary<int, ProductionYarn> yarns)
    {
        object? ApprovedId(int? id) => id is int value && value > 0 && yarns.ContainsKey(value) ? value : null;

        foreach (var beam in input.Beams)
        {
            var slot = beam.Slot.ToString();
            using var insertBeam = Command(db, transaction,
                "INSERT INTO ProductionWarpBeams VALUES ($version,$slot,$ends)", ("$version", version), ("$slot", slot), ("$ends", beam.Ends));
            insertBeam.ExecuteNonQuery();
            for (var i = 0; i < beam.Steps.Count; i++)
            {
                var step = beam.Steps[i];
                using var insertStep = Command(db, transaction,
                    "INSERT INTO ProductionWarpSteps VALUES ($version,$slot,$position,$yarn,$repeat,$extra)",
                    ("$version", version), ("$slot", slot), ("$position", i), ("$yarn", ApprovedId(step.YarnId)),
                    ("$repeat", step.Repeat), ("$extra", Number(step.ExtraPercent)));
                insertStep.ExecuteNonQuery();
            }
        }

        // Zone repetitions are stored in the version JSON. This table describes fixed cycles.
        if (input.WeftDesign?.Variable == true) return;
        for (var i = 0; i < input.Weft.Count; i++)
        {
            var step = input.Weft[i];
            using var insert = Command(db, transaction, "INSERT INTO ProductionWeftSteps VALUES ($version,$position,$yarn,$repeat)",
                ("$version", version), ("$position", i), ("$yarn", ApprovedId(step.YarnId)), ("$repeat", step.Repeat));
            insert.ExecuteNonQuery();
        }
    }

    private SqliteConnection Open()
    {
        // The legacy material and recipe tables must also exist on a fresh database.
        legacy.GetAll(take: 1);
        var db = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = _database, ForeignKeys = true }.ToString());
        try
        {
            db.Open();
            EnsureSchema(db);
            return db;
        }
        catch
        {
            db.Dispose();
            throw;
        }
    }

    private static void EnsureSchema(SqliteConnection db)
    {
        using var transaction = db.BeginTransaction();
        using var ledger = Command(db, transaction, """
            CREATE TABLE IF NOT EXISTS ProductionSchemaMigrations (
                Version INTEGER PRIMARY KEY,
                AppliedAt TEXT NOT NULL
            )
            """);
        ledger.ExecuteNonQuery();
        foreach (var (version, file) in new[] { (1, "001_initial.sql"), (2, "002_yarn_specifications.sql"), (3, "003_consumption_trials.sql"), (4, "004_analysis_photos.sql"), (5, "005_unfinished_analysis.sql"), (6, "006_bom_families.sql"), (7, "007_temporary_pricing.sql") })
        {
            using var exists = Command(db, transaction, "SELECT EXISTS(SELECT 1 FROM ProductionSchemaMigrations WHERE Version=$version)",
                ("$version", version));
            if (Convert.ToInt32(exists.ExecuteScalar(), CultureInfo.InvariantCulture) != 0)
                continue;
            using var resource = typeof(ProductionAnalysisRepository).Assembly.GetManifestResourceStream("Production." + file)
                ?? throw new InvalidOperationException("Production SQLite migration is missing.");
            using var reader = new StreamReader(resource);
            using var schema = Command(db, transaction, reader.ReadToEnd());
            schema.ExecuteNonQuery();
            using var mark = Command(db, transaction, "INSERT INTO ProductionSchemaMigrations VALUES ($version,$at)",
                ("$version", version), ("$at", Timestamp()));
            mark.ExecuteNonQuery();
        }

        transaction.Commit();
    }

    private static SqliteCommand Command(SqliteConnection db, SqliteTransaction? transaction, string sql,
        params (string Name, object? Value)[] parameters)
    {
        var command = db.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = sql;
        foreach (var (name, value) in parameters)
        {
            command.Parameters.AddWithValue(name, value ?? DBNull.Value);
        }

        return command;
    }

    private static string Number(decimal value) => value.ToString(CultureInfo.InvariantCulture);
    private static string Timestamp() => DateTimeOffset.UtcNow.ToString("O", CultureInfo.InvariantCulture);
}
