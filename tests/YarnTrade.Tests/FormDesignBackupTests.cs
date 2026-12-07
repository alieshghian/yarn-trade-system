using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.FileProviders;
using YarnTrade.Api.Controllers;

namespace YarnTrade.Tests;

public sealed class FormDesignBackupTests
{
    [Fact]
    public async Task Versions_are_complete_immutable_and_isolated_by_authenticated_owner()
    {
        var root = Path.Combine(Path.GetTempPath(), "yarn-form-backup-test-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            var env = new TestEnvironment { ContentRootPath = root };
            var owner = Guid.NewGuid();
            var first = Controller(env, owner);
            var document = JsonSerializer.SerializeToElement(new { format="yarn-trade.form-design-backup", formId="form.one", reason="save", snapshot=new { fields=new[] { "name", "code" }, geometry=new { x=123.4 }, history=new[] { "old", "new" } }, browserData=new { component="library" } });
            var response = Assert.IsType<OkObjectResult>(await first.Create(document, default));
            var id = JsonSerializer.SerializeToElement(response.Value).GetProperty("id").GetString()!;
            await first.Create(document, default);
            var listing = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(first.List("form.one")).Value);
            Assert.Equal(2, listing.GetArrayLength());
            await using var file = Assert.IsType<FileStreamResult>(first.Read(id)).FileStream;
            using var saved = await JsonDocument.ParseAsync(file);
            Assert.Equal(document.GetRawText(), saved.RootElement.GetRawText());
            var another = Controller(env, Guid.NewGuid());
            Assert.Empty(JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(another.List("form.one")).Value).EnumerateArray());
            Assert.IsType<NotFoundResult>(another.Read(id));
            Assert.IsType<BadRequestResult>(first.Read("../other"));
            Assert.IsType<BadRequestResult>(await first.Create(JsonSerializer.SerializeToElement(new { formId="form.one" }), default));
            Assert.IsType<NotFoundResult>(first.Read(id, true));
            var handoff = JsonSerializer.SerializeToElement(new { formId="form.one", reason="integration-handoff", snapshot=new { artifact="yarn-trade.single-form-design-export", form=new { id="form.one", customization=new { colors=false } } } });
            var handoffResponse=Assert.IsType<OkObjectResult>(await first.Create(handoff, default));
            var handoffId=JsonSerializer.SerializeToElement(handoffResponse.Value).GetProperty("id").GetString()!;
            var exported=Assert.IsType<ContentResult>(first.Read(handoffId,true));
            var tag = first.Response.Headers.ETag.ToString();
            Assert.NotEmpty(tag);
            first.Request.Headers.IfNoneMatch = tag;
            Assert.Equal(304, Assert.IsType<StatusCodeResult>(first.Read(handoffId, true)).StatusCode);
            another.Request.Headers.IfNoneMatch = tag;
            Assert.Equal(handoff.GetProperty("snapshot").GetRawText(),exported.Content);
            Assert.IsType<NotFoundResult>(another.Read(handoffId,true));
        }
        finally { Directory.Delete(root, true); }
    }

    [Fact]
    public async Task Integration_requests_require_the_latest_registered_server_design()
    {
        var root = Path.Combine(Path.GetTempPath(), "yarn-design-registration-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            const string formId = "form.server-owned";
            const string confirmedAt = "2026-11-27T12:00:00Z";
            var digest = new string('a', 64);
            var owner = Controller(new TestEnvironment { ContentRootPath = root }, Guid.NewGuid());
            async Task<string> SaveHandoff(string releaseId)
            {
                var result = Assert.IsType<OkObjectResult>(await owner.Create(JsonSerializer.SerializeToElement(new
                {
                    formId, releaseId, digest, reason = "integration-handoff",
                    snapshot = new { artifact = "yarn-trade.single-form-design-export", form = new { id = formId },
                        integrationHandoff = new { releaseId, permissionsConfirmedAt = confirmedAt } }
                }), default));
                return JsonSerializer.SerializeToElement(result.Value).GetProperty("id").GetString()!;
            }

            JsonElement Registration(string releaseId, string backupId, string state = "registered") =>
                JsonSerializer.SerializeToElement(new
                {
                    formId, releaseId, digest, reason = "integration-registration",
                    snapshot = new { artifact = "yarn-trade.design-registration", version = 1, state, formId, releaseId,
                        handoff = new { backupId, digest, permissionsConfirmedAt = confirmedAt, jsonAddress = $"/api/form-design-backups/{backupId}?handoff=true" } }
                });

            JsonElement Request(string releaseId, string backupId) =>
                JsonSerializer.SerializeToElement(new { formId, releaseId, digest, reason = "integration-request",
                    snapshot = new { formId, releaseId, digest, jsonAddress = $"/api/form-design-backups/{backupId}?handoff=true" } });

            var first = await SaveHandoff("first");
            Assert.IsType<ConflictObjectResult>(await owner.Create(Request("first", first), default));
            Assert.IsType<OkObjectResult>(await owner.Create(Registration("first", first), default));
            Assert.IsType<OkObjectResult>(await owner.Create(Request("first", first), default));

            var next = await SaveHandoff("next");
            Assert.IsType<ConflictObjectResult>(await owner.Create(Registration("first", first), default));
            Assert.IsType<ConflictObjectResult>(await owner.Create(Request("first", first), default));
            Assert.IsType<OkObjectResult>(await owner.Create(Registration("next", next), default));
            Assert.IsType<ConflictObjectResult>(await owner.Create(Registration("first", first, "withdrawn"), default));
            Assert.IsType<OkObjectResult>(await owner.Create(Request("next", next), default));
            Assert.IsType<OkObjectResult>(await owner.Create(Registration("next", next, "withdrawn"), default));
            Assert.IsType<ConflictObjectResult>(await owner.Create(Request("next", next), default));

            var listing = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(owner.List(formId, "integration-registration")).Value);
            Assert.Equal(1, listing.GetArrayLength());
            Assert.All(listing.EnumerateArray(), entry => Assert.Equal("integration-registration", entry.GetProperty("reason").GetString()));
            Assert.IsType<ContentResult>(owner.Read(first, true));
            Assert.IsType<ContentResult>(owner.Read(next, true));
        }
        finally { Directory.Delete(root, true); }
    }

    [Fact]
    public async Task Legacy_history_moves_to_archive_and_only_three_recovery_versions_stay_active_per_form()
    {
        var root = Path.Combine(Path.GetTempPath(), "yarn-design-retention-" + Guid.NewGuid().ToString("N"));
        var ownerId = Guid.NewGuid();
        var directory = Path.Combine(root, "App_Data", "form-design-backups", ownerId.ToString("N"));
        Directory.CreateDirectory(directory);
        try
        {
            var env = new TestEnvironment { ContentRootPath = root };
            var owner = Controller(env, ownerId);
            var firstDate = new DateTime(2020, 1, 1, 0, 0, 0, DateTimeKind.Utc);
            var ids = Enumerable.Range(0, 5).Select(_ => Guid.NewGuid().ToString("N")).ToArray();
            for (var index = 0; index < ids.Length; index++)
            {
                var name = Path.Combine(directory, ids[index] + ".json");
                await File.WriteAllTextAsync(name, JsonSerializer.Serialize(new
                {
                    formId = "form.one", reason = index % 2 == 0 ? "save" : "autosave", snapshot = new { index }
                }));
                File.SetLastWriteTimeUtc(name, firstDate.AddDays(index));
            }

            static string[] Ids(IActionResult action) => JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(action).Value)
                .EnumerateArray().Select(entry => entry.GetProperty("id").GetString()!).ToArray();

            Assert.Equal(ids.Reverse().Take(3), Ids(owner.List("form.one", recoveryOnly: true)));
            Assert.Equal(ids.Take(2).Reverse(), Ids(owner.List("form.one", archived: true)));
            Assert.Equal(3, Directory.GetFiles(directory, "*.json").Length);
            var other = JsonSerializer.SerializeToElement(new { formId = "form.two", reason = "save", snapshot = new { } });
            Assert.IsType<OkObjectResult>(await owner.Create(other, default));
            Assert.Equal(4, Ids(owner.List(null, recoveryOnly: true)).Length);
            var latest = Assert.IsType<OkObjectResult>(await owner.Create(JsonSerializer.SerializeToElement(new
            {
                formId = "form.one", reason = "save", snapshot = new { index = 5 }
            }), default));
            var latestId = JsonSerializer.SerializeToElement(latest.Value).GetProperty("id").GetString();
            Assert.Equal(new[] { latestId, ids[4], ids[3] }, Ids(owner.List("form.one")));
            var archived = Assert.IsType<FileStreamResult>(owner.Read(ids[0]));
            await using (archived.FileStream)
            using (var json = await JsonDocument.ParseAsync(archived.FileStream))
                Assert.Equal(0, json.RootElement.GetProperty("snapshot").GetProperty("index").GetInt32());
            Assert.IsType<NotFoundResult>(Controller(env, Guid.NewGuid()).Read(ids[0]));
        }
        finally { Directory.Delete(root, true); }
    }

    private static FormDesignBackupsController Controller(IWebHostEnvironment env, Guid id) => new(env) { ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext { User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, id.ToString())], "test")) } } };

    private sealed class TestEnvironment : IWebHostEnvironment
    {
        public string ApplicationName { get; set; } = "test";
        public IFileProvider WebRootFileProvider { get; set; } = new NullFileProvider();
        public string WebRootPath { get; set; } = "";
        public string EnvironmentName { get; set; } = "Development";
        public string ContentRootPath { get; set; } = "";
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }
}
