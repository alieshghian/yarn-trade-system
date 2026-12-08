using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

public sealed partial class YarnPurchasePhaseOneController
{
    public sealed record EntryDraft(string Mode, Guid? RecordId, Dictionary<string, string> Values);
    public sealed record EntryDraftWrite(EntryDraft Draft, byte[]? Version);
    private sealed record StoredEntryDraft(string Payload, byte[] Version);

    [HttpGet("entry-draft"), RequirePermission("commerce.edit"), RequirePermission("purchases.edit")]
    public async Task<IActionResult> ReadEntryDraft(CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        if (ActorId is not Guid actor) return Unauthorized();
        var stored = await db.Database.SqlQuery<StoredEntryDraft>($"""
            SELECT Payload, Version FROM dbo.YarnPurchaseEntryDrafts WHERE UserId = {actor}
            """).SingleOrDefaultAsync(ct);
        return stored is null ? NoContent() :
            Ok(new { draft = JsonSerializer.Deserialize<EntryDraft>(stored.Payload), stored.Version });
    }

    [HttpPut("entry-draft"), RequirePermission("commerce.edit"), RequirePermission("purchases.edit")]
    [RequestSizeLimit(4_000_000)]
    public async Task<IActionResult> WriteEntryDraft(EntryDraftWrite input, CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        if (ActorId is not Guid actor) return Unauthorized();
        if (input.Draft is not { Values: { Count: <= 500 } } draft ||
            draft.Mode is not ("create" or "edit") ||
            draft.Mode == "edit" && draft.RecordId is null ||
            input.Version is { Length: not 8 })
            return BadRequest();
        var json = JsonSerializer.Serialize(draft);
        if (json.Length > 2_000_000) return BadRequest();
        return await InTransaction(async () =>
        {
            var stored = await db.Database.SqlQuery<StoredEntryDraft>($"""
                SELECT Payload, Version FROM dbo.YarnPurchaseEntryDrafts WITH (UPDLOCK, HOLDLOCK) WHERE UserId = {actor}
                """).SingleOrDefaultAsync(ct);
            if (stored?.Payload == json) return Ok(new { stored.Version });
            if (stored is null ? input.Version is not null : input.Version is null || !stored.Version.SequenceEqual(input.Version))
                return Conflict(new { error = "پیش‌نویس در نشست دیگری تغییر کرده است. فرم را دوباره باز کنید." });
            if (stored is null)
                await db.Database.ExecuteSqlInterpolatedAsync($"""
                    INSERT dbo.YarnPurchaseEntryDrafts (UserId, Payload, UpdatedUtc) VALUES ({actor}, {json}, SYSUTCDATETIME())
                    """, ct);
            else
                await db.Database.ExecuteSqlInterpolatedAsync($"""
                    UPDATE dbo.YarnPurchaseEntryDrafts SET Payload = {json}, UpdatedUtc = SYSUTCDATETIME() WHERE UserId = {actor}
                    """, ct);
            var version = await db.Database.SqlQuery<byte[]>($"""
                SELECT Version AS Value FROM dbo.YarnPurchaseEntryDrafts WHERE UserId = {actor}
                """).SingleAsync(ct);
            return Ok(new { version });
        }, ct);
    }

    [HttpDelete("entry-draft"), RequirePermission("commerce.edit"), RequirePermission("purchases.edit")]
    public async Task<IActionResult> DeleteEntryDraft([FromQuery] string version, CancellationToken ct)
    {
        if (!Enabled || !runtime.Restored) return NotFound();
        if (ActorId is not Guid actor) return Unauthorized();
        var expected = new byte[8];
        if (!Convert.TryFromBase64String(version, expected, out var length) || length != expected.Length) return BadRequest();
        var deleted = await db.Database.ExecuteSqlInterpolatedAsync($"""
            DELETE dbo.YarnPurchaseEntryDrafts WHERE UserId = {actor} AND Version = {expected}
            """, ct);
        return deleted == 1 || !await db.Database.SqlQuery<int>($"""
            SELECT 1 AS Value FROM dbo.YarnPurchaseEntryDrafts WHERE UserId = {actor}
            """).AnyAsync(ct)
            ? NoContent() : Conflict(new { error = "نسخهٔ جدیدتری از پیش‌نویس ذخیره شده است." });
    }

    private Task<bool> IsLoadingClosed(Guid containerId, CancellationToken ct) =>
        db.Database.SqlQuery<int>($"""
            SELECT 1 AS Value FROM dbo.YarnPurchaseContainerLoadingClosures WHERE ContainerId = {containerId}
            """).AnyAsync(ct);
}
