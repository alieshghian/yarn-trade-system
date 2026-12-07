using System.Globalization;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

public sealed partial class YarnPurchasePhaseOneController
{
    private sealed record FrankfurterRate(string Base, DateOnly Date, Dictionary<string, decimal> Rates);

    [HttpGet("currency-quote"), RequirePermission("commerce.view"), RequirePermission("purchases.view")]
    public async Task<IActionResult> CurrencyQuote(DateOnly date, Guid? invoiceId, [FromServices] IHttpClientFactory clients,
        [FromServices] IMemoryCache cache, CancellationToken ct)
    {
        if (!Enabled) return NotFound();
        if (date == default || date > DateOnly.FromDateTime(DateTime.Today)) return BadRequest();
        if (invoiceId.HasValue && await ReadCurrencyAsync(invoiceId.Value, ct) is { } saved)
            return Ok(new { referenceRate = saved.BaseCnyPerUsd, vat = saved.VatPercent, effectiveRate = saved.AgreedCnyPerUsd,
                totalUsd = saved.RecordedUsdAmount, source = saved.RateSource, date = saved.PartnerInvoiceDate, finalized = true });

        var terms = await db.Database.SqlQuery<TaxTerms>($"""
            SELECT EffectiveFrom, VatPercent FROM dbo.YarnPurchaseTaxTerms WHERE EffectiveFrom <= {date}
            """).OrderByDescending(term => term.EffectiveFrom).FirstOrDefaultAsync(ct);
        var quote = await ReadFrankfurterRate(date, clients, cache, ct);
        if (quote is null) return StatusCode(503, new { code = "REFERENCE_RATE_UNAVAILABLE" });
        return Ok(new { referenceRate = quote.Rates["CNY"], vat = terms?.VatPercent, source = "Frankfurter", date = quote.Date, finalized = false });
    }

    private static async Task<FrankfurterRate?> ReadFrankfurterRate(DateOnly date, IHttpClientFactory clients, IMemoryCache cache, CancellationToken ct)
    {
        var key = "Frankfurter:USD:CNY:" + date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        if (!cache.TryGetValue(key, out FrankfurterRate? quote) || quote is null)
        {
            var path = date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) + "?base=USD&symbols=CNY";
            try
            {
                quote = await clients.CreateClient("frankfurter").GetFromJsonAsync<FrankfurterRate>(path, ct);
            }
            catch (Exception ex) when (ex is HttpRequestException or JsonException || ex is OperationCanceledException && !ct.IsCancellationRequested)
            {
                return null;
            }
            if (quote is not { Base: "USD", Rates: not null } || quote.Date == default || quote.Date > date ||
                !quote.Rates.TryGetValue("CNY", out var rate) || rate <= 0)
                return null;
            cache.Set(key, quote, TimeSpan.FromMinutes(15));
        }
        return quote;
    }
}
