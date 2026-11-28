using System.Globalization;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using TextilePricingApp.Models;

namespace TextilePricingApp.Services;

public sealed class ProductionAnalysisRepository(
    IWebHostEnvironment environment, AnalysisRepository legacy, MaterialRepository materials, SettingsRepository settings)
{
    public const string CommercialProductMessage = "پارچهٔ بازرگانی در مسیر فروش و بازرگانی ثبت و بررسی می‌شود.";
    private const string ProductionDraftFilter = """
        COALESCE(trim(r.ProductType), '') <> $commercialType
        AND COALESCE(json_extract(v.InputJson, '$.ProductType'), -1) <> $commercialValue
        """;
    private readonly string _database = Path.Combine(environment.ContentRootPath, "App_Data", "pricing.db");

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

    public ProductionAnalysisInput? Load(int id)
    {
        using var db = Open();
        using var command = Command(db, null, $"""
            SELECT v.Version, v.InputJson FROM ProductionProducts p
            JOIN ProductionAnalysisVersions v ON v.ProductId=p.Id
            LEFT JOIN ProductRecipes r ON r.Id=p.LegacyRecipeId
            WHERE p.Id=$id AND v.Version=(SELECT MAX(latest.Version) FROM ProductionAnalysisVersions latest WHERE latest.ProductId=p.Id)
                AND {ProductionDraftFilter}
            """, ("$id", id), ("$commercialType", ProductTypeCatalog.ToStorage(ProductType.Commercial)), ("$commercialValue", (int)ProductType.Commercial));
        using var reader = command.ExecuteReader();
        if (!reader.Read())
        {
            return null;
        }

        var input = JsonSerializer.Deserialize<ProductionAnalysisInput>(reader.GetString(1))!;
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
                y.YarnType, y.CountSystem, y.CountValue, y.Plies, y.SinglePlyCount, y.SpecificationJson, d.Code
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
                reader.IsDBNull(9) ? null : reader.GetString(9)));
        }

        var catalogNames = materials.GetByKind("نخ", take: -1).ToDictionary(material => material.Id, material => material.Name);
        foreach (var (id, definition) in materials.YarnDefinitions())
        {
            if (definition.EquivalentDenier is null || definition.CountSystem is not { } system || !catalogNames.TryGetValue(id, out var name)) continue;
            var details = definition.Estimated
                ? new ProductionYarnDetails(new() { Kind = definition.Kind }, "catalog-estimate", true)
                : null;
            yarns.Add(-id, new(-id, id, name, definition.ShortName, system,
                definition.Count, definition.Plies ?? 1, definition.SinglePlyCount, details, definition.Code));
        }
        return yarns;
    }

    public sealed record YarnChoice(int Id, int MaterialId, string Name, string Detail, string Code);

    public (IReadOnlyList<YarnChoice> Items, bool HasMore) FindYarnChoices(string? search, int offset)
    {
        const int pageSize = 30;
        materials.EnsureInitialized();
        using var db = Open();
        db.CreateFunction<string, string, bool>("yarn_matches", (text, query) =>
            MaterialRepository.SearchMatches(AsciiDigits(text), query), isDeterministic: true);
        db.CreateFunction<string, string>("yarn_full_name",
            json => JsonSerializer.Deserialize<CatalogYarnDefinition>(json)!.FullName, isDeterministic: true);
        using var command = Command(db, null, """
            WITH choices AS (
                SELECT y.Id, m.Id AS MaterialId, m.Name, y.YarnType || ' · ' || y.CountValue || ' ' ||
                    y.CountSystem || ' · ' || y.Plies || ' لا' AS Detail, CAST(m.Id AS TEXT) AS Code, y.Name AS Aliases
                FROM ProductionYarns y JOIN Materials m ON m.Id=y.MaterialId
                WHERE trim(m.Kind) = 'نخ'
                    AND NOT EXISTS (SELECT 1 FROM CatalogYarnDefinitions d WHERE d.MaterialId=m.Id)
                UNION ALL
                SELECT -m.Id, m.Id, m.Name, 'نیازمند تأیید مشخصات فنی', CAST(m.Id AS TEXT), ''
                FROM Materials m WHERE trim(m.Kind) = 'نخ'
                    AND NOT EXISTS (SELECT 1 FROM ProductionYarns y WHERE y.MaterialId=m.Id)
                    AND NOT EXISTS (SELECT 1 FROM CatalogYarnDefinitions d WHERE d.MaterialId=m.Id)
                UNION ALL
                SELECT -m.Id, m.Id, m.Name,
                    CASE WHEN json_extract(d.DefinitionJson,'$.Count') <= 0 THEN 'نمره ثبت نشده'
                        WHEN json_extract(d.DefinitionJson,'$.Estimated') = 1 THEN 'نمره تخمینی'
                        ELSE 'مشخصات ثبت‌شده' END, d.Code, yarn_full_name(d.DefinitionJson)
                FROM CatalogYarnDefinitions d JOIN Materials m ON m.Id=d.MaterialId WHERE trim(m.Kind)='نخ'
            )
            SELECT Id, MaterialId, Name, Detail, Code FROM choices
            WHERE $search = '' OR yarn_matches(Code || ' ' || MaterialId || ' ' || Name || ' ' || Detail || ' ' || Aliases, $search)
            ORDER BY Name, MaterialId, Id
            LIMIT $limit OFFSET $offset
            """, ("$search", AsciiDigits(search?.Trim() ?? "")), ("$limit", pageSize + 1), ("$offset", offset));
        using var reader = command.ExecuteReader();
        var choices = new List<YarnChoice>();
        while (choices.Count < pageSize && reader.Read())
            choices.Add(new(reader.GetInt32(0), reader.GetInt32(1), reader.GetString(2), reader.GetString(3), reader.GetString(4)));
        return (choices, reader.Read());
    }

    private static string AsciiDigits(string text) => string.Concat(text.Select(character => character switch
    {
        >= '۰' and <= '۹' => (char)('0' + character - '۰'),
        >= '٠' and <= '٩' => (char)('0' + character - '٠'),
        _ => character
    }));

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

    public int Save(ProductionAnalysisInput input, int user)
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

        if (input.DraftProductId is int draftId && Load(draftId) is null)
        {
            throw new ArgumentException("پیش‌نویس در کارتابل تولید در دسترس نیست.");
        }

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

        if (ProductionEstimator.WidthConflict(input.ReedCm, input.RawWidthCm) is { } widthError)
            throw new ArgumentException(widthError);

        input.WeftWastePercent = ProductionEstimator.EffectiveWeftWastePercent(input);
        var yarns = Yarns();
        if (ValidateLimits(input, yarns).Values.FirstOrDefault() is { } limitError)
            throw new ArgumentException(limitError);

        var calculation = ProductionEstimator.Calculate(input, yarns);
        using var db = Open();
        using var transaction = db.BeginTransaction();
        var productId = IdentifyProduct(db, transaction, input, selected);
        using var version = Command(db, transaction, """
            SELECT COALESCE(MAX(Version),0) FROM ProductionAnalysisVersions WHERE ProductId=$id
            """, ("$id", productId));
        var current = Convert.ToInt32(version.ExecuteScalar(), CultureInfo.InvariantCulture);
        if (current != input.BaseVersion)
        {
            throw new InvalidOperationException("نسخهٔ دیگری ثبت شده است. آخرین پیش‌نویس را باز کنید.");
        }

        using var insert = Command(db, transaction, """
            INSERT INTO ProductionAnalysisVersions (ProductId, Version, InputJson, EstimateJson, Source, SavedBy, SavedAt)
            VALUES ($product,$version,$input,$estimate,'theoretical',$user,$at) RETURNING Id
            """, ("$product", productId), ("$version", current + 1), ("$input", JsonSerializer.Serialize(input)),
            ("$estimate", calculation.Estimate is null ? null : JsonSerializer.Serialize(calculation.Estimate)),
            ("$user", user), ("$at", Timestamp()));
        var versionId = Convert.ToInt32(insert.ExecuteScalar(), CultureInfo.InvariantCulture);
        SaveRows(db, transaction, versionId, input, yarns);
        transaction.Commit();
        return productId;
    }

    private static int IdentifyProduct(SqliteConnection db, SqliteTransaction transaction, ProductionAnalysisInput input, ProductRecipe? existing)
    {
        if (input.DraftProductId.HasValue)
        {
            using var find = Command(db, transaction, "SELECT LegacyRecipeId, Code FROM ProductionProducts WHERE Id=$id",
                ("$id", input.DraftProductId.Value));
            using var reader = find.ExecuteReader();
            if (!reader.Read() || (reader.IsDBNull(0) ? (int?)null : reader.GetInt32(0)) != existing?.Id ||
                existing is null && !string.Equals(reader.GetString(1), input.Code, StringComparison.OrdinalIgnoreCase))
            {
                throw new ArgumentException("هویت و کد پیش‌نویس را نمی‌توان از فرم تغییر داد.");
            }

            return input.DraftProductId.Value;
        }

        using var duplicate = Command(db, transaction, """
            SELECT EXISTS(SELECT 1 FROM ProductionProducts WHERE Code=$code OR LegacyRecipeId=$legacy)
                OR EXISTS(SELECT 1 FROM ProductRecipes WHERE Code=$code COLLATE NOCASE AND ($legacy IS NULL OR Id<>$legacy))
            """, ("$code", input.Code), ("$legacy", existing?.Id));
        if (Convert.ToInt32(duplicate.ExecuteScalar(), CultureInfo.InvariantCulture) != 0)
        {
            throw new ArgumentException("کد تکراری است. کالای موجود یا پیش‌نویس قبلی را باز کنید.");
        }

        using var insert = Command(db, transaction, """
            INSERT INTO ProductionProducts (LegacyRecipeId, Code) VALUES ($legacy,$code) RETURNING Id
            """, ("$legacy", existing?.Id), ("$code", input.Code));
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
        foreach (var (version, file) in new[] { (1, "001_initial.sql"), (2, "002_yarn_specifications.sql") })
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
