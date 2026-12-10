using System.Globalization;
using Microsoft.AspNetCore.Mvc.ModelBinding;

namespace TextilePricingApp.Models;

public sealed class ProductionAnalysisDateBinder : IModelBinder
{
    public Task BindModelAsync(ModelBindingContext context)
    {
        var input = context.ValueProvider.GetValue(context.ModelName);
        if (input == ValueProviderResult.None) return Task.CompletedTask;

        context.ModelState.SetModelValue(context.ModelName, input);
        var text = input.FirstValue?.Trim();
        if (string.IsNullOrEmpty(text))
            context.Result = ModelBindingResult.Success(null);
        else if (TryParseIso(text, out var date))
            context.Result = ModelBindingResult.Success(date);
        else
            context.ModelState.TryAddModelError(context.ModelName, "تاریخ آنالیز معتبر نیست.");
        return Task.CompletedTask;
    }

    public static bool TryParseIso(string text, out DateOnly date) =>
        DateOnly.TryParseExact(text, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out date);

    public static DateOnly? RestoreLegacy(DateOnly? date, DateOnly savedOn)
    {
        if (date is not { Year: >= 2500 } stored || stored.Year - savedOn.Year is < 600 or > 650)
            return date;

        // The old binder interpreted the ISO year as a Solar Hijri year.
        var calendar = new PersianCalendar();
        var value = stored.ToDateTime(TimeOnly.MinValue);
        if (!TryParseIso(FormattableString.Invariant(
            $"{calendar.GetYear(value):0000}-{calendar.GetMonth(value):00}-{calendar.GetDayOfMonth(value):00}"), out var original))
            return date;
        return original <= savedOn.AddDays(1) ? original : date;
    }
}
