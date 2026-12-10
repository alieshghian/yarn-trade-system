using System.Globalization;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using TextilePricingApp.Models;

namespace TextilePricingApp.Services;

public sealed partial class ProductionAnalysisRepository
{
    private static readonly Dictionary<string, string> WorkbenchColumns = new()
    {
        ["code"] = "Code", ["name"] = "Name", ["analysisNumber"] = "AnalysisNumber",
        ["version"] = "VersionLabel", ["status"] = "StatusLabel",
        ["estimatedWeight"] = "EstimatedWeight", ["actualWeight"] = "ActualWeight", ["difference"] = "Difference"
    };

    public CatalogGridPage<ProductionWorkbenchRow> QueryWorkbench(FabricGridRequest query, bool worklist = false)
    {
        using var db = Open();
        db.CreateFunction<string, string, string>("workbench_product_name", (code, name) =>
            CatalogGrid.NormalizeFabricText(code) == CatalogGrid.NormalizeFabricText(FabricCatalogView.FabricShortName(name))
                ? "" : name, isDeterministic: true);
        const string source = $"""
            (
                SELECT v.Id, p.Id AS DraftId, v.Version AS Version, p.LegacyRecipeId AS RecipeId,
                    p.Code, workbench_product_name(p.Code, COALESCE(NULLIF(r.Name,''), json_extract(v.InputJson,'$.Description'), p.Code)) AS Name,
                    CAST(v.Version AS TEXT) AS VersionLabel,
                    CASE WHEN t.Id IS NOT NULL THEN 'قطعی' WHEN v.WorkflowStatus='Estimated' THEN 'تخمینی · نیازمند بررسی' ELSE 'آنالیز قدیمی' END AS StatusLabel,
                    COALESCE(CAST(ROUND(COALESCE(ROUND(json_extract(v.EstimateJson,'$.GramsPerMeter'),1),
                        1000.0 / json_extract(v.InputJson,'$.KnitMetersPerKg'),
                        CASE WHEN json_extract(v.InputJson,'$.KnittedGsm') IS NOT NULL
                             AND r.CircularKnitMetersPerKg IS NOT NULL THEN CAST(r.GramPerMeter AS REAL) END),3) AS TEXT),'') AS EstimatedWeight,
                    COALESCE(CAST(ROUND(json_extract(t.ResultJson,'$.FabricGramsPerMeter'),1) AS TEXT),'') AS ActualWeight,
                    COALESCE(CAST(ROUND(json_extract(t.ResultJson,'$.FabricGramsPerMeter')-json_extract(v.EstimateJson,'$.GramsPerMeter'),1) AS TEXT),'') AS Difference,
                    v.Version=(SELECT MAX(latest.Version) FROM ProductionAnalysisVersions latest WHERE latest.ProductId=p.Id) AS IsLatest,
                    CAST(p.Id AS TEXT) AS AnalysisNumber, r.ProductionBomNumber AS BomNumber, r.ProductionBomStem AS BomStem
                FROM ProductionAnalysisVersions v
                JOIN ProductionProducts p ON p.Id=v.ProductId
                LEFT JOIN ProductRecipes r ON r.Id=p.LegacyRecipeId
                LEFT JOIN ProductionConsumptionTrials t ON t.Id=(
                    SELECT MAX(test.Id) FROM ProductionConsumptionTrials test WHERE test.VersionId=v.Id)
                WHERE COALESCE(trim(r.ProductType),'') <> 'بازرگانی'
                    AND COALESCE(json_extract(v.InputJson,'$.ProductType'),-1) <> 0
                UNION ALL
                SELECT -r.Id, NULL, NULL, r.Id, r.Code, workbench_product_name(r.Code, r.Name), '', 'آنالیز قدیمی', '',
                    CASE WHEN CAST(r.GramPerMeter AS REAL)>0 THEN r.GramPerMeter ELSE '' END, '', 0, '{ProductionWorkbenchRow.LegacyNumberPrefix}' || r.Id,
                    r.ProductionBomNumber, r.ProductionBomStem
                FROM ProductRecipes r
                WHERE trim(r.ProductType)<>'بازرگانی'
                    AND ((r.CircularKnitMetersPerKg IS NULL AND CAST(r.GramPerMeter AS REAL)>0) OR EXISTS(SELECT 1 FROM ProductComponents c WHERE c.ProductRecipeId=r.Id))
                    AND NOT EXISTS(SELECT 1 FROM ProductionProducts p
                        JOIN ProductionAnalysisVersions v ON p.Id=v.ProductId WHERE p.LegacyRecipeId=r.Id)
            )
            """;
        return CatalogGrid.Query(db, query, WorkbenchColumns, source, worklist ? "StatusLabel<>'قطعی'" : "1=1",
            "Id,DraftId,Version,RecipeId,Code,Name,StatusLabel,EstimatedWeight,ActualWeight,Difference,IsLatest,AnalysisNumber,BomNumber,BomStem",
            row =>
            {
                var code = row.GetString(4);
                var digitIndex = WorkbenchBomDigitIndex(code, OptionalInt(row, 12), row.IsDBNull(13) ? null : row.GetString(13));
                return new ProductionWorkbenchRow(row.GetInt32(0), OptionalInt(row, 1), OptionalInt(row, 2), OptionalInt(row, 3),
                    code, row.GetString(5), row.GetString(6), row.GetString(7), row.GetString(8), row.GetString(9), row.GetBoolean(10),
                    row.GetString(11), digitIndex, IsStandardBomCode(code, digitIndex));
            },
            new HashSet<string> { "version", "estimatedWeight", "actualWeight", "difference" });
    }

    internal static int? WorkbenchBomDigitIndex(string code, int? number, string? stem)
    {
        if (number is null)
            return stem is not null && IsStandardBomCode(code, 4) && BomStemFromManualZero(code) is { } zeroStem &&
                string.Equals(stem, zeroStem, StringComparison.OrdinalIgnoreCase) ? 4 : null;
        if (number is not (>= 1 and <= 9)) return null;
        var digit = number.Value.ToString(CultureInfo.InvariantCulture);
        if (string.IsNullOrEmpty(stem))
        {
            var index = BomNumberPosition(code) - 1;
            return index >= 0 && code[index] == digit[0] ? index : null;
        }

        var position = BomNumberPosition(stem);
        if (string.Equals(code, stem.Insert(position, digit), StringComparison.OrdinalIgnoreCase)) return position;
        return string.Equals(code, stem + digit, StringComparison.OrdinalIgnoreCase) ? stem.Length : null;
    }

    private static int? OptionalInt(SqliteDataReader row, int index) => row.IsDBNull(index) ? null : row.GetInt32(index);

    public (int Draft, int Version)? LatestWorkbenchVersion(int user, bool worklist)
    {
        using var db = Open();
        using var command = Command(db, null, $"""
            SELECT p.Id,v.Version
            FROM ProductionProducts p
            JOIN ProductionAnalysisVersions v ON v.ProductId=p.Id
            LEFT JOIN ProductRecipes r ON r.Id=p.LegacyRecipeId
            WHERE {ProductionDraftFilter}
                AND (NOT $worklist OR NOT EXISTS (SELECT 1 FROM ProductionConsumptionTrials t WHERE t.VersionId=v.Id))
            ORDER BY (v.SavedBy=$user) DESC,v.SavedAt DESC,v.Id DESC LIMIT 1
            """, ("$user", user), ("$worklist", worklist ? 1 : 0),
            ("$commercialType", ProductTypeCatalog.ToStorage(ProductType.Commercial)), ("$commercialValue", (int)ProductType.Commercial));
        using var row = command.ExecuteReader();
        return row.Read() ? (row.GetInt32(0), row.GetInt32(1)) : null;
    }

    public void DeleteWorkbenchVersion(int draft, int version)
    {
        using var db = Open();
        using var transaction = db.BeginTransaction();
        using var lookup = Command(db, transaction, $"""
            SELECT v.Id
            FROM ProductionProducts p
            JOIN ProductionAnalysisVersions v ON v.ProductId=p.Id
            LEFT JOIN ProductRecipes r ON r.Id=p.LegacyRecipeId
            WHERE p.Id=$draft AND v.Version=$version AND {ProductionDraftFilter}
                AND v.Version=(SELECT MAX(latest.Version) FROM ProductionAnalysisVersions latest WHERE latest.ProductId=p.Id)
                AND NOT EXISTS (SELECT 1 FROM ProductionConsumptionTrials t WHERE t.VersionId=v.Id)
            """, ("$draft", draft), ("$version", version),
            ("$commercialType", ProductTypeCatalog.ToStorage(ProductType.Commercial)), ("$commercialValue", (int)ProductType.Commercial));
        if (lookup.ExecuteScalar() is not long id)
            throw new ArgumentException("فقط آخرین نسخهٔ بدون آزمون این آنالیز قابل حذف است.");

        using var remove = Command(db, transaction, """
            DELETE FROM ProductionWarpSteps WHERE VersionId=$id;
            DELETE FROM ProductionWarpBeams WHERE VersionId=$id;
            DELETE FROM ProductionWeftSteps WHERE VersionId=$id;
            DELETE FROM ProductionAnalysisVersions WHERE Id=$id;
            DELETE FROM ProductionProducts WHERE Id=$draft
                AND NOT EXISTS(SELECT 1 FROM ProductionAnalysisVersions WHERE ProductId=$draft);
            """, ("$id", id), ("$draft", draft));
        remove.ExecuteNonQuery();
        transaction.Commit();
    }

    public bool CanStartLegacyAnalysis(int id)
    {
        using var db = Open();
        using var command = Command(db, null,
            "SELECT NOT EXISTS(SELECT 1 FROM ProductionProducts WHERE LegacyRecipeId=$id)", ("$id", id));
        return Convert.ToInt32(command.ExecuteScalar(), CultureInfo.InvariantCulture) == 1;
    }

    public int? WorkbenchRowId(int? draft, int? version)
    {
        if (!draft.HasValue) return null;
        using var db = Open();
        using var command = Command(db, null,
            "SELECT Id FROM ProductionAnalysisVersions WHERE ProductId=$draft AND ($version IS NULL OR Version=$version) ORDER BY Version DESC LIMIT 1",
            ("$draft", draft), ("$version", version));
        return command.ExecuteScalar() is long id ? checked((int)id) : null;
    }

    public ProductionTrialContext? ReadTrialContext(int draft, int? version, IReadOnlyDictionary<int, ProductionYarn> yarns, bool includeHistory = true)
    {
        using var db = Open();
        return ReadTrialContext(db, null, draft, version, yarns, includeHistory);
    }

    private static ProductionTrialContext? ReadTrialContext(SqliteConnection db, SqliteTransaction? transaction,
        int draft, int? version, IReadOnlyDictionary<int, ProductionYarn> yarns, bool includeHistory)
    {
        using var command = Command(db, transaction, $"""
            SELECT v.Id, v.Version, p.Code, v.InputJson, v.EstimateJson,
                CASE WHEN EXISTS(SELECT 1 FROM ProductionConsumptionTrials t WHERE t.VersionId=v.Id) THEN 'قطعی'
                    WHEN v.WorkflowStatus='Estimated' THEN 'تخمینی · نیازمند بررسی' ELSE 'آنالیز قدیمی' END
            FROM ProductionAnalysisVersions v
            JOIN ProductionProducts p ON p.Id=v.ProductId
            LEFT JOIN ProductRecipes r ON r.Id=p.LegacyRecipeId
            WHERE p.Id=$draft AND ($version IS NULL OR v.Version=$version) AND {ProductionDraftFilter}
            ORDER BY v.Version DESC LIMIT 1
            """, ("$draft", draft), ("$version", version),
            ("$commercialType", ProductTypeCatalog.ToStorage(ProductType.Commercial)), ("$commercialValue", (int)ProductType.Commercial));
        ProductionTrialContext context;
        using (var row = command.ExecuteReader())
        {
            if (!row.Read()) return null;
            var input = JsonSerializer.Deserialize<ProductionAnalysisInput>(row.GetString(3))!;
            var estimate = row.IsDBNull(4) ? null : JsonSerializer.Deserialize<ProductionEstimate>(row.GetString(4));
            var lines = estimate?.Lines.Where(line => line.Field == "Weft").ToArray() ?? [];
            var stages = new List<ProductionTrialStage>();
            if (lines.Length > 0 && lines.Length == input.Weft.Count &&
                lines.All(line => line.Meters > 0 && line.Grams > 0))
            {
                for (var index = 0; index < lines.Length; index++)
                {
                    var line = lines[index];
                    var yarn = yarns.GetValueOrDefault(line.YarnId);
                    stages.Add(new(index + 1, yarn?.MaterialId ?? Math.Abs(line.YarnId),
                        yarn is null ? $"نخ {line.YarnId}" : $"{yarn.CatalogCode ?? yarn.MaterialId.ToString()} — {yarn.Name}",
                        input.Weft[index].Repeat ?? 1, line.Grams + line.PlannedWasteGrams));
                }
            }
            context = new(draft, row.GetInt32(0), row.GetInt32(1), row.GetString(2), row.GetString(5), stages, [])
            {
                PlannedZones = input.WeftDesign is { Variable: true } design && design.ValidationError() is null
                    ? design.Zones : []
            };
        }

        if (!includeHistory) return context;
        using var authors = Command(db, transaction, "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE name='AppUsers' AND type='table')");
        var hasUsers = Convert.ToInt32(authors.ExecuteScalar(), CultureInfo.InvariantCulture) != 0;
        using var history = Command(db, transaction, $"""
            SELECT t.Id, v.Version, t.VerifiedAt, { (hasUsers ? "COALESCE(NULLIF(u.DisplayName,''),u.UserName,CAST(t.VerifiedBy AS TEXT))" : "CAST(t.VerifiedBy AS TEXT)") },
                t.InputJson, t.ResultJson
            FROM ProductionConsumptionTrials t
            JOIN ProductionAnalysisVersions v ON v.Id=t.VersionId
            { (hasUsers ? "LEFT JOIN AppUsers u ON u.Id=t.VerifiedBy" : "") }
            WHERE v.ProductId=$draft ORDER BY t.Id DESC
            """, ("$draft", draft));
        using var records = history.ExecuteReader();
        var previous = new List<ProductionTrialHistoryRow>();
        while (records.Read())
            previous.Add(new(records.GetInt32(0), records.GetInt32(1), records.GetString(2), records.GetString(3),
                JsonSerializer.Deserialize<ProductionTrialInput>(records.GetString(4))!,
                JsonSerializer.Deserialize<ProductionTrialResult>(records.GetString(5))!));
        return context with { History = previous };
    }

    public int SaveTrial(int draft, int version, ProductionTrialInput input, int user)
    {
        if (!Guid.TryParseExact(input.RequestKey, "N", out _))
            throw new ArgumentException("نشست ثبت آزمون منقضی شده است. پنل را دوباره باز کنید.");
        var yarns = Yarns();
        using var db = Open();
        using var transaction = db.BeginTransaction();
        var context = ReadTrialContext(db, transaction, draft, version, yarns, includeHistory: false);
        if (context is null || context.VersionId != input.VersionId)
            throw new ArgumentException("نسخهٔ انتخاب‌شده برای ثبت آزمون معتبر نیست.");
        using var existing = Command(db, transaction, "SELECT Id, VersionId FROM ProductionConsumptionTrials WHERE RequestKey=$key",
            ("$key", input.RequestKey));
        using (var reader = existing.ExecuteReader())
        {
            if (reader.Read())
            {
                if (reader.GetInt32(1) != input.VersionId)
                    throw new ArgumentException("شناسهٔ آزمون به نسخهٔ دیگری تعلق دارد.");
                return reader.GetInt32(0);
            }
        }
        var result = ProductionConsumptionTrial.Verify(context.Stages, input, context.PlannedZones);
        using var save = Command(db, transaction, """
            INSERT INTO ProductionConsumptionTrials (VersionId, RequestKey, InputJson, ResultJson, VerifiedBy, VerifiedAt)
            VALUES ($id,$key,$input,$result,$user,$at) RETURNING Id
            """, ("$id", input.VersionId), ("$key", input.RequestKey), ("$input", JsonSerializer.Serialize(input)),
            ("$result", JsonSerializer.Serialize(result)), ("$user", user), ("$at", Timestamp()));
        var id = Convert.ToInt32(save.ExecuteScalar(), CultureInfo.InvariantCulture);
        transaction.Commit();
        return id;
    }
}
