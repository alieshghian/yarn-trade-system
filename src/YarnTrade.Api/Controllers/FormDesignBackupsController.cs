using System.Collections.Concurrent;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

// Each completed write is a separate JSON file. Never replace an older version.
[ApiController, Route("api/form-design-backups"), Authorize(Roles = "Administrator")]
public sealed class FormDesignBackupsController(IWebHostEnvironment environment) : ControllerBase
{
    private const string RegistrationReason = "integration-registration";
    private const int ActiveRecoveryVersions = 3;
    internal const string ArchiveFolder = "archive";
    private static readonly ConcurrentDictionary<string, SemaphoreSlim> OwnerGates = new();
    internal static SemaphoreSlim BackupGate(string directory) => OwnerGates.GetOrAdd(directory, _ => new(1));

    private string? OwnDirectory()
    {
        if (!Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var id)) return null;
        return Path.Combine(environment.ContentRootPath, "App_Data", "form-design-backups", id.ToString("N"));
    }

    [HttpPost, RequirePermission("formLaboratory.view"), RequestSizeLimit(32 * 1024 * 1024)]
    public async Task<IActionResult> Create([FromBody] JsonElement document, CancellationToken ct)
    {
        var directory = OwnDirectory();
        if (directory is null) return Unauthorized();
        if (document.ValueKind != JsonValueKind.Object || !document.TryGetProperty("snapshot", out var snapshot) || snapshot.ValueKind != JsonValueKind.Object || !document.TryGetProperty("formId", out var formId) || formId.ValueKind != JsonValueKind.String || string.IsNullOrWhiteSpace(formId.GetString()) || formId.GetString()!.Length > 200) return BadRequest();
        var gate = BackupGate(directory);
        await gate.WaitAsync(ct);
        try
        {
            RefreshActiveVersions(directory);
            return await CreateVersion(directory, document, formId.GetString()!, snapshot, ct);
        }
        finally { gate.Release(); }
    }

    private async Task<IActionResult> CreateVersion(string directory, JsonElement document, string formId, JsonElement snapshot, CancellationToken ct)
    {
        if (StringProperty(document, "reason") == RegistrationReason && !ValidRegistration(directory, document, formId, snapshot))
            return Conflict(new { error = "The selected design is not the latest verified server version." });
        if (StringProperty(document, "reason") == "integration-request" && !ValidIntegrationRequest(directory, document, formId, snapshot))
            return Conflict(new { error = "The selected design is not currently registered on the server." });
        Directory.CreateDirectory(directory);
        var id = Guid.NewGuid().ToString("N");
        var temporary = Path.Combine(directory, id + ".tmp");
        var destination = Path.Combine(directory, id + ".json");
        try
        {
            await using (var file = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None, 65536, FileOptions.Asynchronous | FileOptions.WriteThrough))
            {
                await JsonSerializer.SerializeAsync(file, document, cancellationToken: ct);
                await file.FlushAsync(ct);
                file.Flush(true);
            }
            System.IO.File.Move(temporary, destination);
            RefreshActiveVersions(directory);
            return Ok(new { id });
        }
        finally { if (System.IO.File.Exists(temporary)) System.IO.File.Delete(temporary); }
    }

    [HttpGet, RequirePermission("formLaboratory.view")]
    public IActionResult List([FromQuery] string? formId, [FromQuery] string? reason = null,
        [FromQuery] bool archived = false, [FromQuery] bool recoveryOnly = false)
    {
        var directory = OwnDirectory();
        if (directory is null) return Unauthorized();
        var gate = BackupGate(directory);
        gate.Wait();
        try
        {
            var active = RefreshActiveVersions(directory);
            var entries = archived ? ReadVersions(Path.Combine(directory, ArchiveFolder)) : active;
            return Ok(entries.Where(entry => (formId is null || entry.FormId == formId) &&
                (reason is null || entry.Reason == reason) && (!recoveryOnly || !IsIntegrationRecord(entry.Reason)))
                .Select(entry => new { id = entry.Id, formId = entry.FormId, createdAt = entry.CreatedAt, reason = entry.Reason }).ToArray());
        }
        finally { gate.Release(); }
    }

    private static string? StringProperty(JsonElement value, string name) =>
        value.ValueKind == JsonValueKind.Object && value.TryGetProperty(name, out var item) && item.ValueKind == JsonValueKind.String ? item.GetString() : null;

    private static IEnumerable<string> VersionFiles(string directory) => Directory.Exists(directory)
        ? Directory.EnumerateFiles(directory, "*.json").Where(path => Guid.TryParseExact(Path.GetFileNameWithoutExtension(path), "N", out _))
        : Enumerable.Empty<string>();

    private sealed record VersionEntry(string Path, string Id, string FormId, string Reason, DateTime CreatedAt);

    private static bool IsIntegrationRecord(string reason) =>
        reason is RegistrationReason or "integration-handoff" or "integration-request";

    private static VersionEntry[] ReadVersions(string directory)
    {
        var entries = new List<VersionEntry>();
        foreach (var path in VersionFiles(directory))
        {
            try
            {
                var (formId, reason) = ReadVersionMetadata(path);
                if (formId is not null)
                    entries.Add(new(path, Path.GetFileNameWithoutExtension(path), formId, reason ?? "", System.IO.File.GetLastWriteTimeUtc(path)));
            }
            catch (JsonException) { /* Preserve unreadable files for manual recovery. */ }
        }
        return entries.OrderByDescending(entry => entry.CreatedAt).ThenByDescending(entry => entry.Id, StringComparer.Ordinal).ToArray();
    }

    private static VersionEntry[] RefreshActiveVersions(string directory)
    {
        var archive = Path.Combine(directory, ArchiveFolder);
        var counts = new Dictionary<(string FormId, string Stream), int>();
        var active = new List<VersionEntry>();
        var versions = ReadVersions(directory);
        var pinned = versions.Where(entry => entry.Reason == RegistrationReason)
            .DistinctBy(entry => entry.FormId).Select(RegisteredHandoffId).OfType<string>().ToHashSet(StringComparer.Ordinal);
        foreach (var entry in versions)
        {
            var integration = IsIntegrationRecord(entry.Reason);
            var key = (entry.FormId, integration ? entry.Reason : "");
            var count = counts.GetValueOrDefault(key);
            if (count < (integration ? 1 : ActiveRecoveryVersions))
            {
                active.Add(entry);
                counts[key] = count + 1;
            }
            else if (entry.Reason == "integration-handoff" && pinned.Contains(entry.Id))
            {
                active.Add(entry);
            }
            else
            {
                Directory.CreateDirectory(archive);
                System.IO.File.Move(entry.Path, Path.Combine(archive, entry.Id + ".json"));
            }
        }
        return active.ToArray();
    }

    private static string? RegisteredHandoffId(VersionEntry entry)
    {
        try
        {
            using var file = System.IO.File.OpenRead(entry.Path);
            using var json = JsonDocument.Parse(file);
            return json.RootElement.TryGetProperty("snapshot", out var registration) &&
                StringProperty(registration, "state") == "registered" && registration.TryGetProperty("handoff", out var handoff)
                ? StringProperty(handoff, "backupId") : null;
        }
        catch (JsonException) { return null; }
    }

    private static (string? FormId, string? Reason) ReadVersionMetadata(string path)
    {
        // Normal backups put these properties before the potentially large design and journal.
        using var file = System.IO.File.OpenRead(path);
        Span<byte> header = stackalloc byte[4096];
        var bytes = file.ReadAtLeast(header, header.Length, false);
        var reader = new Utf8JsonReader(header[..bytes], bytes < header.Length, default);
        string? formId = null, reason = null;
        while (reader.Read())
        {
            if (reader.CurrentDepth != 1 || reader.TokenType != JsonTokenType.PropertyName) continue;
            if (reader.ValueTextEquals("formId"u8) && reader.Read() && reader.TokenType == JsonTokenType.String) formId = reader.GetString();
            else if (reader.TokenType == JsonTokenType.PropertyName && reader.ValueTextEquals("reason"u8) && reader.Read() && reader.TokenType == JsonTokenType.String) reason = reader.GetString();
            if (formId is not null && reason is not null) return (formId, reason);
        }
        // Older imports may order their properties differently.
        file.Position = 0;
        using var json = JsonDocument.Parse(file);
        return (StringProperty(json.RootElement, "formId"), StringProperty(json.RootElement, "reason"));
    }

    private static (string? Id, JsonElement Document) LatestVersion(string directory, string formId, string reason)
    {
        var latest = ReadVersions(directory).FirstOrDefault(entry => entry.FormId == formId && entry.Reason == reason);
        if (latest is null) return default;
        try
        {
            using var json = JsonDocument.Parse(System.IO.File.ReadAllBytes(latest.Path));
            return (latest.Id, json.RootElement.Clone());
        }
        catch (JsonException) { return default; }
    }

    private static bool MatchesLatestHandoff(string directory, string formId, string? releaseId, string? digest, string? backupId)
    {
        if (string.IsNullOrEmpty(releaseId) || digest?.Length != 64 || !Guid.TryParseExact(backupId, "N", out _)) return false;
        var (id, document) = LatestVersion(directory, formId, "integration-handoff");
        return id == backupId && StringProperty(document, "releaseId") == releaseId && StringProperty(document, "digest") == digest &&
            document.TryGetProperty("snapshot", out var design) && StringProperty(design, "artifact") == "yarn-trade.single-form-design-export" &&
            design.TryGetProperty("form", out var form) && StringProperty(form, "id") == formId &&
            design.TryGetProperty("integrationHandoff", out var approval) && StringProperty(approval, "releaseId") == releaseId &&
            !string.IsNullOrEmpty(StringProperty(approval, "permissionsConfirmedAt"));
    }

    private static bool ValidRegistration(string directory, JsonElement document, string formId, JsonElement snapshot)
    {
        if (StringProperty(snapshot, "artifact") != "yarn-trade.design-registration" || StringProperty(snapshot, "formId") != formId ||
            !snapshot.TryGetProperty("handoff", out var handoff)) return false;
        var releaseId = StringProperty(document, "releaseId");
        var digest = StringProperty(document, "digest");
        var backupId = StringProperty(handoff, "backupId");
        if (releaseId != StringProperty(snapshot, "releaseId") || digest != StringProperty(handoff, "digest") ||
            !Guid.TryParseExact(backupId, "N", out _) || StringProperty(handoff, "jsonAddress") != $"/api/form-design-backups/{backupId}?handoff=true") return false;
        return StringProperty(snapshot, "state") switch
        {
            "registered" => MatchesLatestHandoff(directory, formId, releaseId, digest, backupId),
            "withdrawn" => MatchesCurrentRegistration(directory, formId, releaseId, digest, backupId),
            _ => false
        };
    }

    private static bool MatchesCurrentRegistration(string directory, string formId, string? releaseId, string? digest, string? backupId)
    {
        var (id, registration) = LatestVersion(directory, formId, RegistrationReason);
        return id is not null && StringProperty(registration, "releaseId") == releaseId && StringProperty(registration, "digest") == digest &&
            registration.TryGetProperty("snapshot", out var snapshot) && StringProperty(snapshot, "state") == "registered" &&
            snapshot.TryGetProperty("handoff", out var handoff) && StringProperty(handoff, "backupId") == backupId;
    }

    private static bool ValidIntegrationRequest(string directory, JsonElement document, string formId, JsonElement snapshot)
    {
        var releaseId = StringProperty(document, "releaseId");
        var digest = StringProperty(document, "digest");
        var address = StringProperty(snapshot, "jsonAddress");
        var backupId = address?.Split('/').LastOrDefault()?.Split('?')[0];
        return StringProperty(snapshot, "formId") == formId && StringProperty(snapshot, "releaseId") == releaseId &&
            StringProperty(snapshot, "digest") == digest && address == $"/api/form-design-backups/{backupId}?handoff=true" &&
            MatchesLatestHandoff(directory, formId, releaseId, digest, backupId) && MatchesCurrentRegistration(directory, formId, releaseId, digest, backupId);
    }

    [HttpGet("{id}"), RequirePermission("formLaboratory.view")]
    public IActionResult Read(string id, [FromQuery] bool handoff = false)
    {
        var directory = OwnDirectory();
        if (directory is null) return Unauthorized();
        if (!Guid.TryParseExact(id, "N", out _)) return BadRequest();
        var fileName = id + ".json";
        var gate = BackupGate(directory);
        gate.Wait();
        try
        {
            var path = Path.Combine(directory, fileName);
            if (!System.IO.File.Exists(path)) path = Path.Combine(directory, ArchiveFolder, fileName);
            if (!System.IO.File.Exists(path)) return NotFound();
            var stream = System.IO.File.Open(path, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
            if (!handoff) return File(stream, "application/json", fileName);
            using (stream)
            {
                try
                {
                    using var json = JsonDocument.Parse(stream);
                    if (json.RootElement.TryGetProperty("snapshot", out var snapshot) && snapshot.ValueKind == JsonValueKind.Object && snapshot.TryGetProperty("artifact", out var artifact) && artifact.ValueKind == JsonValueKind.String && artifact.GetString() == "yarn-trade.single-form-design-export")
                    {
                        // IDs identify immutable revisions. Recheck ownership and permission on every revalidation.
                        var tag = $"W/\"{id}-handoff\"";
                        Response.Headers.ETag = tag;
                        Response.Headers.CacheControl = "private, no-cache";
                        Response.Headers.Append("Vary", "Authorization");
                        if (Request.GetTypedHeaders().IfNoneMatch?.Any(value => value.ToString() == tag) == true)
                            return StatusCode(StatusCodes.Status304NotModified);
                        return Content(snapshot.GetRawText(), "application/json", System.Text.Encoding.UTF8);
                    }
                    return NotFound();
                }
                catch (JsonException) { return NotFound(); }
            }
        }
        finally { gate.Release(); }
    }
}
