using Microsoft.AspNetCore.Mvc;
using TextilePricingApp.Models;
using TextilePricingApp.Services;

namespace TextilePricingApp.Pages;

public sealed partial class ProductionAnalysisModel
{
    public ProductionBomPlan? Bom { get; private set; }
    public IReadOnlyList<ProductionBomSource> BomSources { get; private set; } = [];
    public decimal BomBaseDensity { get; private set; }
    public decimal BomRequestedDensity { get; private set; }
    public string BomProductName { get; private set; } = "";
    public ProductionBomIdentity? CurrentBomIdentity { get; private set; }

    private static DateOnly BomDate() => DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeBySystemTimeZoneId(
        DateTimeOffset.UtcNow, "Asia/Tehran").DateTime);

    private IActionResult OpenBom(int draft, int? version, bool publishedZero, IReadOnlyList<int?>? selections = null, decimal? density = null, string? name = null)
    {
        if (!CanEdit) return Forbid();
        try
        {
            Bom = production.BomPlan(draft, version, publishedZero);
            var original = production.PrepareBom(Bom, BomDate());
            var candidate = selections?.Count == original.Input.Weft.Count
                ? production.PrepareBom(Bom, BomDate(), selections, density) : original;
            var sourceCode = original.Input.Code;
            Input = candidate.Input;
            Input.Code = Bom.Code;
            BomBaseDensity = candidate.BaseDensity;
            BomRequestedDensity = candidate.Density;
            BomSources = production.BomSources(Bom.RootId);
            StartInEntry = true;
            LoadChoices();
            BomProductName = selections is null
                ? ProductionAnalysisRepository.BomSuggestedName(Bom, sourceCode,
                    CurrentProduct?.Name ?? Input.Description)
                : name ?? "";
            var calculation = ProductionEstimator.Calculate(Input, Yarns, preview: true);
            Estimate = calculation.Estimate ?? ProductionEstimator.CalculatePartial(Input, Yarns);
            Quality = production.Review(Input, calculation.Estimate, Yarns);
            return Page();
        }
        catch (Exception error) when (error is ArgumentException or InvalidOperationException)
        {
            TempData["ProductionNotice"] = error.Message;
            return RedirectToPage(new { draft, version });
        }
    }

    public IActionResult OnPostSaveBom(int bomDraft, int bomVersion, bool bomAlreadyZero, string? expectedCode,
        string? lowWeftConfirmation, string? bomName)
    {
        if (!Enabled) return NotFound();
        if (!CanEdit) return Forbid();
        var selections = Input.Weft.Select(step => step.YarnId).ToArray();
        var density = Input.WeftPerCm;
        try
        {
            var plan = production.BomPlan(bomDraft, bomVersion, bomAlreadyZero);
            if (!string.Equals(plan.Code, expectedCode, StringComparison.Ordinal))
                throw new InvalidOperationException("کد پیشنهادی BOM تغییر کرده است. کد تازه را بررسی کنید.");
            if (string.IsNullOrWhiteSpace(bomName) || bomName.Length > 250)
                throw new ArgumentException("نام کالای BOM را وارد کنید. نام حداکثر ۲۵۰ نویسه باشد.");
            var draft = production.SaveBom(plan, selections, BomDate(), access.UserId, lowWeftConfirmation, density, bomName);
            TempData["ProductionDataChanged"] = true;
            TempData["ProductionNotice"] = $"BOM جدید با کد {plan.Code} به‌صورت تخمینی ثبت شد.";
            return RedirectToPage(new { draft });
        }
        catch (ProductionBomReviewException review)
        {
            ModelState.AddModelError(string.Empty, review.Message);
        }
        catch (Exception error) when (error is ArgumentException or InvalidOperationException)
        {
            ModelState.AddModelError(string.Empty, error.Message);
        }
        return OpenBom(bomDraft, bomVersion, bomAlreadyZero, selections, density, bomName);
    }
}
