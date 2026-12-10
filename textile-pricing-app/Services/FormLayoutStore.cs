using System.Text.Json;
using System.Text.RegularExpressions;
using TextilePricingApp.Models;

namespace TextilePricingApp.Services;

public sealed record OrganizationLayoutField(string Id, string Group, int Row, int Start, int Width, int Order,
    int? Enter = null, bool Skip = false, int? InlineGap = null, int? RowGap = null, bool Hidden = false, bool EqualizeInline = false);
public sealed record OrganizationLayout(int Version, OrganizationLayoutField[] Fields);

public sealed class FormLayoutStore(IWebHostEnvironment environment)
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private static readonly Regex FieldId = new("^[A-Za-z][A-Za-z0-9_-]{0,63}$", RegexOptions.CultureInvariant);
    private readonly string _path = Path.Combine(environment.ContentRootPath, "App_Data", "FormLayouts");
    private readonly object _gate = new();

    public OrganizationLayout? Read(string form)
    {
        lock (_gate)
        {
            var file = Path.Combine(_path, form + ".json");
            return File.Exists(file) ? JsonSerializer.Deserialize<OrganizationLayout>(File.ReadAllText(file), Json) : null;
        }
    }

    public void Write(string form, OrganizationLayout? layout)
    {
        lock (_gate)
        {
            var file = Path.Combine(_path, form + ".json");
            if (layout is null)
            {
                File.Delete(file);
                return;
            }

            Directory.CreateDirectory(_path);
            var temp = file + "." + Guid.NewGuid().ToString("N") + ".tmp";
            try
            {
                var published = layout with { Fields = layout.Fields.Select(field => field with { EqualizeInline = true }).ToArray() };
                File.WriteAllText(temp, JsonSerializer.Serialize(published, Json));
                File.Move(temp, file, overwrite: true);
            }
            finally
            {
                File.Delete(temp);
            }
        }
    }

    public static string? HiddenFieldConflict(string form, OrganizationLayout layout,
        Func<IReadOnlyDictionary<int, CatalogYarnDefinition>> readYarns)
    {
        foreach (var field in layout.Fields.Where(item => item.Hidden))
        {
            if (form == "production-analysis" && field.Id is "Input_Description" or "Input_WarpExtraPercent" or
                "Input_WarpWastePercent" or "Input_WeftWastePercent") continue;

            if (form == "yarn-catalog")
            {
                if (field.Id is "yarn-equivalent-denier" or "Input_Yarn_Description") continue;
                if (field.Id is "Input_Yarn_ThicknessMicrons" or "Input_Yarn_CutsPerInch")
                {
                    var thickness = field.Id == "Input_Yarn_ThicknessMicrons";
                    var recorded = readYarns().Values.Any(yarn => thickness ? yarn.ThicknessMicrons.HasValue : yarn.CutsPerInch.HasValue);
                    if (!recorded) continue;
                    return thickness
                        ? "ضخامت سیم برای نخ‌های موجود ثبت شده است. فیلد ضخامت سیم باید در فرم بماند."
                        : "تعداد برش برای نخ‌های موجود ثبت شده است. فیلد تعداد برش باید در فرم بماند.";
                }
            }
            return "یکی از فیلدهای انتخاب‌شده برای ثبت یا محاسبه لازم است و از چیدمان حذف نمی‌شود.";
        }
        return null;
    }

    public static bool IsValid(OrganizationLayout? layout)
    {
        if (layout is not { Version: 2, Fields.Length: > 0 and <= 64 }) return false;
        var ids = new HashSet<string>(StringComparer.Ordinal);
        var ranks = new HashSet<(string Group, int Rank)>();
        foreach (var field in layout.Fields)
        {
            if (field?.Id is null || !FieldId.IsMatch(field.Id) || !ids.Add(field.Id) ||
                field.Group is null || !FieldId.IsMatch(field.Group) || field.Row is < 1 or > 64 || field.Start is < 0 or >= 120 ||
                field.Width is < 1 or > 120 || field.Start + field.Width > 120 ||
                field.Order is < 1 or > 64 || field.InlineGap is < 0 or > 96 || field.RowGap is < 0 or > 160 ||
                (field.Enter is int enter && (enter is < 1 or > 64 || !ranks.Add((field.Group, enter)))))
                return false;
        }

        foreach (var row in layout.Fields.GroupBy(field => (field.Group, field.Row)))
        {
            if (row.Select(field => field.RowGap).Distinct().Count() != 1) return false;
            var end = 0;
            var order = 0;
            foreach (var field in row.OrderBy(field => field.Start))
            {
                if (field.Start < end || field.Order != ++order) return false;
                end = field.Start + field.Width;
            }
        }
        return true;
    }
}
