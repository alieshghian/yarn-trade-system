using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Localization;
using Microsoft.EntityFrameworkCore;
using Microsoft.OpenApi.Models;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Services;
using YarnTrade.Api.Security;

// Always load appsettings.json from the published/build output directory.
// Visual Studio, the generated .exe and `dotnet run` may use different working
// directories; configuration must not depend on that external process setting.
var builder = WebApplication.CreateBuilder(new WebApplicationOptions
{
    Args = args,
    ContentRootPath = AppContext.BaseDirectory
});
var isolated = args.Contains("--YarnPurchaseIsolated=true", StringComparer.Ordinal);
var localPurchase = builder.Configuration.GetValue<bool>("YarnPurchase:Local");
var restoredPurchase = builder.Configuration.GetValue<bool>("YarnPurchase:RestoredLocal");
var performance = builder.Configuration.GetValue<bool>("Testing:Performance");
var preparePerformance = builder.Configuration.GetValue<bool>("Testing:PreparePerformance");
if (preparePerformance && !performance)
    throw new InvalidOperationException("Performance preparation requires the enrolled test profile.");
var performanceId = Guid.Empty;
if (performance)
{
    if (!builder.Environment.IsDevelopment() || isolated || localPurchase || restoredPurchase ||
        builder.Configuration.GetValue<bool>("Database:AutoMigrate") || builder.Configuration.GetValue<bool>("Seed:Enabled"))
        throw new InvalidOperationException("Performance requires a dedicated local Development profile.");
    var dataRoot = builder.Configuration["Testing:ContentRoot"];
    if (string.IsNullOrEmpty(dataRoot) || !Directory.Exists(Path.Combine(dataRoot, "App_Data")) ||
        !Guid.TryParseExact(builder.Configuration["Testing:PerformanceGuid"], "D", out performanceId))
        throw new InvalidOperationException("The enrolled Performance identity and dedicated content root are required.");
    var enrolledRoot = Path.GetFullPath("C:/project/global-trade-testing");
    if (!string.Equals(Path.GetFullPath(dataRoot), enrolledRoot, StringComparison.OrdinalIgnoreCase) ||
        !File.Exists(Path.Combine(enrolledRoot, "registration.json")))
        throw new InvalidOperationException("The enrolled separate Performance content root is required.");
    builder.Environment.ContentRootPath = enrolledRoot;
    builder.WebHost.ConfigureKestrel(options => options.Listen(System.Net.IPAddress.Loopback, PerformanceCatalog.ApiPort));
}
if ((localPurchase || restoredPurchase) && (!builder.Environment.IsDevelopment() || isolated || (localPurchase && restoredPurchase)))
    throw new InvalidOperationException("Local yarn purchase requires a single Development database target.");
var connectionString = isolated
    ? Environment.GetEnvironmentVariable("YARN_PHASE1B_SQL_CONNECTION")
        : performance
        ? PerformanceCatalog.Connection(performanceId, builder.Configuration.GetConnectionString("DefaultConnection"))
        : builder.Configuration.GetConnectionString("DefaultConnection");
YarnPurchaseIsolation? isolation = null;
if (isolated)
{
    if (!builder.Environment.IsDevelopment())
        throw new InvalidOperationException("Phase 1B isolation is available only in Development.");
    isolation = await YarnPurchaseIsolation.VerifyAsync(connectionString);
}
var purchaseDatabase = localPurchase || restoredPurchase
    ? await YarnPurchaseIsolation.VerifyLocalAsync(connectionString, restoredPurchase)
    : isolation;
var performanceDatabase = performance
    ? await PerformanceCatalog.VerifyAsync(connectionString!, performanceId, !preparePerformance)
    : null;
JsonElement? purchaseEvidence = null;
if (localPurchase)
{
    var dataRoot = builder.Configuration["YarnPurchase:ExistingContentRoot"];
    if (string.IsNullOrWhiteSpace(dataRoot) || !Directory.Exists(Path.Combine(dataRoot, "App_Data")))
        throw new InvalidOperationException("The existing Development App_Data location is required.");
    builder.Environment.ContentRootPath = Path.GetFullPath(dataRoot);
    var evidencePath = builder.Configuration["YarnPurchase:AcceptanceEvidence"];
    if (string.IsNullOrWhiteSpace(evidencePath) || !File.Exists(evidencePath))
        throw new InvalidOperationException("Release-bound yarn purchase acceptance evidence is required.");
    using var evidence = JsonDocument.Parse(await File.ReadAllTextAsync(evidencePath));
    purchaseEvidence = evidence.RootElement.Clone();
}
builder.Services.AddSingleton(new YarnPurchaseRuntime(purchaseDatabase is not null || performance, restoredPurchase || performance, purchaseEvidence));
var autoMigrate = !isolated && !localPurchase && !restoredPurchase && builder.Configuration.GetValue<bool>("Database:AutoMigrate");
var seedEnabled = !isolated && builder.Configuration.GetValue<bool>("Seed:Enabled");
builder.AddInternetSecurity().AddEntityFrameworkStores<AppDbContext>();
builder.Services.AddLocalization(options => options.ResourcesPath = "Resources");
builder.Services.AddControllers(options => options.Filters.Add<ConcurrencyExceptionFilter>()).AddJsonOptions(options => options.JsonSerializerOptions.Converters.Add(new JsonStringEnumConverter()));
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(options =>
{
    options.SwaggerDoc("v1", new OpenApiInfo { Title = "Yarn Trade API", Version = "v1", Description = "Focused bilingual yarn partnership trading API" });
    options.AddSecurityDefinition("Bearer", new OpenApiSecurityScheme { Type = SecuritySchemeType.Http, Scheme = "bearer", BearerFormat = "opaque", In = ParameterLocation.Header });
});
if (performance)
{
    builder.Services.AddHttpContextAccessor();
    builder.Services.AddSingleton<PerformanceRequestTiming>();
    builder.Services.AddSingleton<PerformanceRequestTiming.Connections>();
    builder.Services.AddSingleton<PerformanceRequestTiming.Transactions>();
}
builder.Services.AddDbContext<AppDbContext>((services, options) =>
{
    options.UseSqlServer(connectionString, sql => sql.EnableRetryOnFailure());
    if (performance)
        options.AddInterceptors(services.GetRequiredService<PerformanceRequestTiming>(),
            services.GetRequiredService<PerformanceRequestTiming.Connections>(),
            services.GetRequiredService<PerformanceRequestTiming.Transactions>());
});
builder.Services.AddPermissionAuthorization();
builder.Services.AddScoped<PostingService>();
builder.Services.AddScoped<XlsxPurchaseImporter>();
builder.Services.AddAttachmentSecurity();
builder.Services.AddScoped<DemoDataSeeder>();
builder.Services.AddScoped<PersonAccountService>();
builder.Services.AddScoped<BusinessContractService>();
builder.Services.AddScoped<UserPresenceService>();
builder.Services.AddHttpClient("label-translation", client => client.Timeout = TimeSpan.FromSeconds(8));
builder.Services.AddMemoryCache();
builder.Services.AddHttpClient("frankfurter", client => {
    client.BaseAddress = new Uri("https://api.frankfurter.dev/v1/");
    client.Timeout = TimeSpan.FromSeconds(8);
});
builder.Services.AddSingleton<LabelTranslationService>();
builder.Services.AddSingleton<YarnTrade.Api.Services.WarehouseZoneEditSessions>();
builder.Services.AddRateLimiter(options => options.AddPolicy("label-translations", context =>
    System.Threading.RateLimiting.RateLimitPartition.GetFixedWindowLimiter(context.User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value ?? context.Connection.RemoteIpAddress?.ToString() ?? "anonymous",
        _ => new System.Threading.RateLimiting.FixedWindowRateLimiterOptions { PermitLimit = 20, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 })));

builder.Services.AddResponseCompression(options => options.EnableForHttps = true);
var app = builder.Build();
if (performance) app.Use(PerformanceRequestTiming.Measure);
app.UseInternetSecurity();
if (app.Environment.IsDevelopment()) { app.UseSwagger(); app.UseSwaggerUI(); }
app.UseRequestLocalization(new RequestLocalizationOptions
{
    DefaultRequestCulture = new RequestCulture("fa-IR"),
    SupportedCultures = [new CultureInfo("fa-IR"), new CultureInfo("en-US"), new CultureInfo("zh-CN")],
    SupportedUICultures = [new CultureInfo("fa-IR"), new CultureInfo("en-US"), new CultureInfo("zh-CN")]
});
app.UseRouting();
app.UseCors("frontend");
app.UseWhen(context => HttpMethods.IsGet(context.Request.Method)
    && context.Request.Path.StartsWithSegments("/api/form-design-backups")
    && context.Request.Query["handoff"] == "true",
    branch => branch.UseResponseCompression());
if (performance) app.Use((HttpContext context, Func<Task> next) =>
{
    PerformanceRequestTiming.BeginAccess(context);
    return next();
});
app.UseAuthentication();
if (performance) app.Use((HttpContext context, Func<Task> next) =>
{
    PerformanceRequestTiming.MarkAuthenticated(context);
    return next();
});
app.UseRateLimiter();
app.UseWhen(context => HttpMethods.IsGet(context.Request.Method) &&
    context.User.Identity?.IsAuthenticated == true &&
    context.Request.Path.Equals("/api/system-lookups/yarns/by-code", StringComparison.OrdinalIgnoreCase),
    branch => branch.Use(async (context, next) =>
    {
        var db = context.RequestServices.GetRequiredService<AppDbContext>();
        using (var model = PerformanceRequestTiming.Stage(context, "ef-model"))
            if (model is not null) _ = db.Model;
        using (PerformanceRequestTiming.Stage(context, "lookup-open"))
            await db.Database.CreateExecutionStrategy().ExecuteAsync(() => db.Database.OpenConnectionAsync(context.RequestAborted));
        try { await next(context); }
        finally { await db.Database.CloseConnectionAsync(); }
    }));
app.UseMiddleware<AuthenticationSessionMiddleware>();
app.UseMiddleware<UserPresenceMiddleware>();
if (performance) app.Use((HttpContext context, Func<Task> next) =>
{
    PerformanceRequestTiming.BeginPolicy(context);
    return next();
});
app.UseAuthorization();
if (performance) app.Use((HttpContext context, Func<Task> next) =>
{
    PerformanceRequestTiming.EndAccess(context);
    return next();
});
var authentication = app.MapGroup("/api/auth").RequireRateLimiting(InternetSecurity.Authentication);
authentication.MapAuthenticationSecurity();
app.MapControllers();
if (isolation is { } identity)
    app.MapGet("/health/yarn-phase1b", () => Results.Ok(identity)).AllowAnonymous();
if (performanceDatabase is { } performanceIdentity)
{
    app.MapGet("/health/performance-db", () => Results.Ok(performanceIdentity.DatabaseGuid)).AllowAnonymous();
    authentication.MapGet("/performance-session/{index:int}", (HttpContext context, int index, PrivateAuthentication auth) =>
        auth.PerformanceSessionAsync(context, index)).AllowAnonymous();
}
if (restoredPurchase && purchaseDatabase is { } restoreIdentity)
    app.MapGet("/health/yarn-purchase-restore", () => Results.Ok(restoreIdentity)).AllowAnonymous();
if (app.Environment.IsDevelopment() && Environment.GetEnvironmentVariable("YARN_TRADE_SOURCE_ID") is { } sourceId &&
    System.Text.RegularExpressions.Regex.IsMatch(sourceId, @"\A[0-9a-f]{40}\.[0-9a-f]{64}\.[0-9a-f]{64}\z"))
    app.MapGet("/health/source", () => Results.Text(sourceId)).AllowAnonymous();
app.MapGet("/health", () => Results.Ok(new { status = "healthy", utc = DateTime.UtcNow })).AllowAnonymous();

PermissionAuthorization.ValidateEndpointDecisions(((Microsoft.AspNetCore.Routing.IEndpointRouteBuilder)app).DataSources.SelectMany(x => x.Endpoints));

if (preparePerformance)
{
    await using var scope = app.Services.CreateAsyncScope();
    var scripts = builder.Configuration["Testing:LogisticsScripts"]
        ?? throw new InvalidOperationException("Set the canonical logistics migration directory.");
    await PerformanceCatalog.PrepareAsync(scope.ServiceProvider.GetRequiredService<AppDbContext>(), performanceDatabase!, scripts);
    await scope.ServiceProvider.GetRequiredService<DemoDataSeeder>().SeedAsync();
    await PerformanceCatalog.PreparePurchaseExamplesAsync(scope.ServiceProvider.GetRequiredService<AppDbContext>());
    await PerformanceCatalog.PrepareAccountsAsync(
        scope.ServiceProvider.GetRequiredService<Microsoft.AspNetCore.Identity.UserManager<AppUser>>(),
        scope.ServiceProvider.GetRequiredService<AppDbContext>());
    await PerformanceCatalog.VerifyAsync(connectionString!, performanceId, requireSchema:true);
    return;
}

if (autoMigrate)
{
    await using var scope = app.Services.CreateAsyncScope();
    var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
    await db.Database.MigrateAsync();
    if (seedEnabled) await scope.ServiceProvider.GetRequiredService<DemoDataSeeder>().SeedAsync();
}

if (!autoMigrate && (performance || app.Environment.IsProduction()))
{
    // Initialize only EF metadata before readiness. User/session/permission data remain request-scoped.
    var started = System.Diagnostics.Stopwatch.GetTimestamp();
    var jitStarted = System.Runtime.JitInfo.GetCompilationTime();
    await using var modelScope = app.Services.CreateAsyncScope();
    _ = modelScope.ServiceProvider.GetRequiredService<AppDbContext>().Model;
    app.Logger.LogInformation("EF metadata ready in {ElapsedMs:F1} ms. Process JIT time during initialization: {JitMs:F1} ms.",
        System.Diagnostics.Stopwatch.GetElapsedTime(started).TotalMilliseconds,
        (System.Runtime.JitInfo.GetCompilationTime() - jitStarted).TotalMilliseconds);
}

await app.RunAsync();

public partial class Program;
