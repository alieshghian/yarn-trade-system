using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Razor.TagHelpers;

namespace TextilePricingApp.Services;

[HtmlTargetElement("compact-report-markup")]
public sealed partial class CompactReportMarkupTagHelper : TagHelper
{
    // The marked report fragments use normal HTML whitespace. Keep a space between
    // adjacent elements, including inline labels, while omitting Razor indentation.
    [GeneratedRegex(@"(?:\r?\n[ \t]*)+(?=<)")]
    private static partial Regex Indentation();

    public override async Task ProcessAsync(TagHelperContext context, TagHelperOutput output)
    {
        var report = await output.GetChildContentAsync();
        output.TagName = null;
        output.Content.SetHtmlContent(Indentation().Replace(report.GetContent(), " "));
    }
}
