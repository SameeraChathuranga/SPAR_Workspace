using System.Security.Cryptography;
using System.Threading.RateLimiting;
using Dapper;
using Microsoft.AspNetCore.DataProtection;
using Spar.Helpdesk;
using Spar.Helpdesk.Api;
using Spar.Helpdesk.Data;

// SaveMor Partner Portal – separate service (Windows service SparHelpdesk), own users and API; data in schema hd.
var builder = WebApplication.CreateBuilder(new WebApplicationOptions { Args = args, ContentRootPath = Microsoft.Extensions.Hosting.WindowsServices.WindowsServiceHelpers.IsWindowsService() ? AppContext.BaseDirectory : null });
builder.Host.UseWindowsService(o => o.ServiceName = "SparHelpdesk");
builder.Services.Configure<Microsoft.Extensions.Logging.EventLog.EventLogSettings>(s => s.SourceName = "SparHelpdesk");
builder.WebHost.ConfigureKestrel(k => k.Limits.MaxRequestBodySize = 60L * 1024 * 1024);
builder.Services.Configure<Microsoft.AspNetCore.Builder.ForwardedHeadersOptions>(o =>
{
    // Cloudflare Tunnel (cloudflared) runs on this computer and connects over loopback
    o.ForwardedHeaders = Microsoft.AspNetCore.HttpOverrides.ForwardedHeaders.XForwardedFor | Microsoft.AspNetCore.HttpOverrides.ForwardedHeaders.XForwardedProto;
});
var keyDir = Path.Combine(builder.Environment.ContentRootPath, "App_Data", "keys");
Directory.CreateDirectory(keyDir);
var dp = builder.Services.AddDataProtection().SetApplicationName("SPAR.Helpdesk").PersistKeysToFileSystem(new DirectoryInfo(keyDir));
if (OperatingSystem.IsWindows()) dp.ProtectKeysWithDpapi(protectToLocalMachine: true);
// database rows (Dapper) are dictionaries: send their keys in camelCase like every other JSON answer
builder.Services.ConfigureHttpJsonOptions(o => o.SerializerOptions.DictionaryKeyPolicy = System.Text.Json.JsonNamingPolicy.CamelCase);
builder.Services.AddSingleton<Db>();
builder.Services.AddSingleton<Settings>();
builder.Services.AddSingleton<BusinessClock>();
builder.Services.AddSingleton<Notify>();
builder.Services.AddSingleton<Auth>();
builder.Services.AddSingleton<Tickets>();
builder.Services.AddSingleton<Assist>();
builder.Services.AddSingleton<Reports>();
builder.Services.AddSingleton<PushService>();
builder.Services.AddHostedService<Workers>();
builder.Services.AddHostedService<PushWorker>();
builder.Services.AddHostedService<BackupWorker>();
builder.Services.AddHealthChecks().AddCheck<DatabaseHealth>("database", tags: ["ready"]);
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = 429;
    o.AddPolicy("login", ctx => RateLimitPartition.GetFixedWindowLimiter(ctx.Connection.RemoteIpAddress?.ToString() ?? "?", _ => new FixedWindowRateLimiterOptions { PermitLimit = 10, Window = TimeSpan.FromMinutes(1) }));
    o.AddPolicy("api", ctx => RateLimitPartition.GetFixedWindowLimiter(ctx.Connection.RemoteIpAddress?.ToString() ?? "?", _ => new FixedWindowRateLimiterOptions { PermitLimit = 600, Window = TimeSpan.FromMinutes(1) }));
});

var app = builder.Build();
var log = app.Logger;
var cfg = app.Configuration;
var db = app.Services.GetRequiredService<Db>();
var settings = app.Services.GetRequiredService<Settings>();
var auth = app.Services.GetRequiredService<Auth>();
auth.UseNotify(app.Services.GetRequiredService<Notify>());
if (string.Equals(cfg["Site:Mode"], "Test", StringComparison.OrdinalIgnoreCase)) Auth.Cookie = "spar_hd_sid_test";

var state = new AppState();
var dataDir = Path.Combine(app.Environment.ContentRootPath, "App_Data");
Directory.CreateDirectory(dataDir);
var setupKeyFile = Path.Combine(dataDir, "setup-key.txt");
_ = Task.Run(async () =>
{
    var stopping = app.Lifetime.ApplicationStopping;
    for (var attempt = 1; !stopping.IsCancellationRequested; attempt++)
    {
        try
        {
            await db.EnsureSchemaAsync();
            await Seed.RunAsync(db, log);
            await Seed.UpgradeAsync(db, log);
            await settings.LoadAsync();
            await app.Services.GetRequiredService<BusinessClock>().RefreshAsync(true);
            await using (var c = await db.OpenAsync()) state.Initialized = await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.Users") > 0;
            if (!state.Initialized)
            {
                state.SetupKey = cfg["Setup:Key"] is { Length: > 0 } k ? k : File.Exists(setupKeyFile) ? File.ReadAllText(setupKeyFile).Trim() : Convert.ToHexString(RandomNumberGenerator.GetBytes(8));
                File.WriteAllText(setupKeyFile, state.SetupKey);
                log.LogWarning("Partner Portal not set up yet. Open the site and enter the setup key: {Key} (also in {File})", state.SetupKey, setupKeyFile);
            }
            state.Problem = null;
            return;
        }
        catch (Exception e)
        {
            state.Problem = "The database is not available. The helpdesk connects automatically when SQL Server is running.";
            log.LogError("Cannot reach the database (attempt {A}): {E}", attempt, e.Message);
            try { await Task.Delay(TimeSpan.FromSeconds(Math.Min(60, 10 * attempt)), stopping); } catch (TaskCanceledException) { return; }
        }
    }
});

app.UseForwardedHeaders();
if (cfg.GetValue("Api:RequireHttps", false)) { app.UseHsts(); app.UseWhen(ctx => ctx.Connection.RemoteIpAddress is not { } ip || !System.Net.IPAddress.IsLoopback(ip), b => b.UseHttpsRedirection()); }
app.Use(async (ctx, next) =>
{
    var h = ctx.Response.Headers;
    h["X-Content-Type-Options"] = "nosniff"; h["X-Frame-Options"] = "DENY"; h["Referrer-Policy"] = "same-origin";
    h["Permissions-Policy"] = "camera=(self), microphone=(), geolocation=()"; // the camera scans QR codes and barcodes
    h["Content-Security-Policy"] = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";
    if (ctx.Request.Path.StartsWithSegments("/api"))
    {
        h["Cache-Control"] = "no-store";
        if (state.Problem is { } p) { ctx.Response.StatusCode = 503; await ctx.Response.WriteAsJsonAsync(new { message = p, starting = true }); return; }
        if (!HttpMethods.IsGet(ctx.Request.Method) && !HttpMethods.IsHead(ctx.Request.Method) && ctx.Request.Headers["X-Helpdesk-Request"] != "1")
        { ctx.Response.StatusCode = 400; await ctx.Response.WriteAsJsonAsync(new { message = "Missing request header." }); return; }
    }
    await next();
});
app.UseRateLimiter();
app.UseDefaultFiles();
app.UseStaticFiles(new StaticFileOptions { OnPrepareResponse = c => c.Context.Response.Headers.CacheControl = "no-cache" });

// monitoring: /health/live = the service runs; /health/ready = it can also reach its database. Only a status word, no details.
app.MapHealthChecks("/health/live", new Microsoft.AspNetCore.Diagnostics.HealthChecks.HealthCheckOptions { Predicate = _ => false });
app.MapHealthChecks("/health/ready", new Microsoft.AspNetCore.Diagnostics.HealthChecks.HealthCheckOptions { Predicate = c => c.Tags.Contains("ready") });
PublicApi.Map(app, state, setupKeyFile);
ExtraApi.MapPublic(app, settings);
var api = app.MapGroup("/api").AddEndpointFilter(async (ctx, next) =>
{
    var a = await auth.ResolveAsync(ctx.HttpContext);
    if (a == null) return U.Msg(401, "Your session has ended. Please sign in again.");
    // maintenance mode: only SPAR IT administrators keep working (Admin › General)
    var gen = settings.Get("general");
    if (U.Bool(gen["maintenance"]) && !a.Admin)
        return Results.Json(new { message = U.Str(gen["maintenanceMessage"]), maintenance = true }, statusCode: 503);
    ctx.HttpContext.Items["actor"] = a;
    return await next(ctx);
}).RequireRateLimiting("api");
TicketApi.Map(api);
AdminApi.Map(api);
ReportApi.Map(api);
MasterDataApi.Map(api);
ExtraApi.Map(api, dataDir, cfg);
app.MapFallbackToFile("index.html");

log.LogInformation("SaveMor Partner Portal starting ({Mode}).", cfg["Site:Mode"] ?? "Live");
app.Run();

public sealed class DatabaseHealth(Db db) : Microsoft.Extensions.Diagnostics.HealthChecks.IHealthCheck
{
    public async Task<Microsoft.Extensions.Diagnostics.HealthChecks.HealthCheckResult> CheckHealthAsync(Microsoft.Extensions.Diagnostics.HealthChecks.HealthCheckContext context, CancellationToken ct = default)
    {
        try { await using var c = await db.OpenAsync(); await c.ExecuteScalarAsync<int>("SELECT 1"); return Microsoft.Extensions.Diagnostics.HealthChecks.HealthCheckResult.Healthy(); }
        catch (Exception e) { return Microsoft.Extensions.Diagnostics.HealthChecks.HealthCheckResult.Unhealthy(e.GetType().Name); }
    }
}

public sealed class AppState
{
    public volatile string? Problem = "The helpdesk is starting. Please wait a moment.";
    public volatile bool Initialized;
    public string? SetupKey;
}

/// <summary>
/// The helpdesk has its own database, so it backs it up itself: 5 minutes after start and then every 24 hours, into
/// Backups:Folder (default C:\SPAR\Backups, test site C:\SPAR\BackupsTest). SQL Server writes the file; the service
/// account only needs db_backupoperator in its database (given by Install-Helpdesk.ps1).
/// </summary>
public sealed class BackupWorker(Db db, IConfiguration cfg, ILogger<BackupWorker> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        var test = string.Equals(cfg["Site:Mode"], "Test", StringComparison.OrdinalIgnoreCase);
        var folder = cfg["Backups:Folder"] is { Length: > 0 } f ? f : test ? @"C:\SPAR\BackupsTest" : @"C:\SPAR\Backups";
        if (string.Equals(cfg["Backups:Enabled"], "false", StringComparison.OrdinalIgnoreCase)) return;
        try { await Task.Delay(TimeSpan.FromMinutes(5), ct); } catch (TaskCanceledException) { return; }
        while (!ct.IsCancellationRequested)
        {
            try
            {
                await using var c = await db.OpenAsync();
                var name = c.Database;
                var file = Path.Combine(folder, $"{name}_{DateTime.Now:yyyyMMdd_HHmmss}.bak");
                await using var cmd = c.CreateCommand();
                cmd.CommandTimeout = 1800;
                cmd.CommandText = "BACKUP DATABASE @db TO DISK=@file WITH INIT, CHECKSUM, NAME=N'SaveMor Partner Portal automatic backup'";
                cmd.Parameters.AddWithValue("@db", name); cmd.Parameters.AddWithValue("@file", file);
                await cmd.ExecuteNonQueryAsync(ct);
                log.LogInformation("Helpdesk database {Db} backed up to {File}.", name, file);
            }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                // e.g. no backup right yet (re-run Install-Helpdesk.ps1) or the folder is missing; tried again in an hour
                log.LogWarning("Automatic helpdesk backup failed: {E}", e.Message);
                try { await Task.Delay(TimeSpan.FromHours(1), ct); } catch (TaskCanceledException) { return; }
                continue;
            }
            try { await Task.Delay(TimeSpan.FromHours(24), ct); } catch (TaskCanceledException) { return; }
        }
    }
}

/// <summary>Phone notifications: sent within a second or two of being queued (and checked every 5 seconds).</summary>
public sealed class PushWorker(PushService push, ILogger<PushWorker> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        await Task.Delay(TimeSpan.FromSeconds(15), ct);
        while (!ct.IsCancellationRequested)
        {
            try { await push.SendQueuedAsync(ct); }
            catch (Exception e) when (e is not OperationCanceledException) { log.LogWarning("Phone notifications failed: {E}", e.Message); }
            try { await PushService.Wake.WaitAsync(TimeSpan.FromSeconds(5), ct); while (PushService.Wake.CurrentCount > 0) PushService.Wake.Wait(0); } catch (OperationCanceledException) { return; }
        }
    }
}

/// <summary>SLA warnings and breaches, auto-close (every minute) and the e-mail queue (every 20 seconds).</summary>
public sealed class Workers(Tickets tickets, Notify notify, ILogger<Workers> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        await Task.Delay(TimeSpan.FromSeconds(20), ct);
        var lastSla = DateTime.MinValue;
        while (!ct.IsCancellationRequested)
        {
            try
            {
                if (DateTime.UtcNow - lastSla > TimeSpan.FromMinutes(1)) { await tickets.MonitorAsync(); lastSla = DateTime.UtcNow; }
                await notify.SendQueuedAsync(ct);
            }
            catch (Exception e) when (e is not OperationCanceledException) { log.LogWarning("Background work failed: {E}", e.Message); }
            try { await Task.Delay(TimeSpan.FromSeconds(20), ct); } catch (TaskCanceledException) { return; }
        }
    }
}
