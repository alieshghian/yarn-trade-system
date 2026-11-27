using System.Globalization;
using Microsoft.AspNetCore.Mvc.ModelBinding;

namespace TextilePricingApp.Models;

// HTML number controls send an invariant decimal point, even on a localized page.
public sealed class ProductionDecimalBinder : IModelBinder
{
    public Task BindModelAsync(ModelBindingContext context)
    {
        var input = context.ValueProvider.GetValue(context.ModelName);
        if (input == ValueProviderResult.None)
        {
            return Task.CompletedTask;
        }

        context.ModelState.SetModelValue(context.ModelName, input);
        var text = input.FirstValue?.Trim() ?? "";
        if (text.Length == 0)
        {
            // Optional percentages display as blanks. Required dimensions still go through estimator validation.
            context.Result = ModelBindingResult.Success(0m);
            return Task.CompletedTask;
        }

        var normalized = string.Concat(text.Select(ch => ch switch
        {
            >= '۰' and <= '۹' => (char)('0' + ch - '۰'),
            >= '٠' and <= '٩' => (char)('0' + ch - '٠'),
            '٫' => '.',
            _ => ch
        }));
        if (decimal.TryParse(normalized, NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint,
                CultureInfo.InvariantCulture, out var value))
        {
            context.Result = ModelBindingResult.Success(value);
        }
        else
        {
            context.ModelState.TryAddModelError(context.ModelName, "عدد معتبر وارد کنید.");
        }

        return Task.CompletedTask;
    }
}
