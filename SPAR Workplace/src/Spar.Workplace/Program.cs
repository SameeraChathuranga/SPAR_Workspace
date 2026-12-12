using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading.RateLimiting;
using Dapper;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.RateLimiting;
using Spar.Workplace;
using Spar.Workplace.Data;
using Spar.Workplace.Security;

var builder = WebApplication.CreateBuilder(new WebApplicationOptions { Args = args, ContentRootPath = Microsoft.Extensions.Hosting.WindowsServices.WindowsServiceHelpers.IsWindowsService() ? AppContext.BaseDirectory : null });
// Windows: runs as the Windows service SparWorkplace. Linux: systemd or Docker – both calls do nothing outside Windows.
builder.Host.UseWindowsService(o => o.ServiceName = "SparWorkplace");
#pragma warning disable CA1416 // only reached on Windows (checked on the line below)
if (OperatingSystem.IsWindows())
    builder.Services.Configure<Microsoft.Extensions.Logging.EventLog.EventLogSettings>(s => s.SourceName = "SparWorkplace");
#pragma warning restore CA1416
builder.WebHost.ConfigureKestrel(k => k.Limits.MaxRequestBodySize = builder.Configuration.GetValue("Api:MaxRequestMB", 200) * 1024L * 1024L);

// Behind a tunnel or reverse proxy on this computer (Cloudflare Tunnel, IIS/ARR, nginx): use the visitor's real
// address and the original https scheme. Only proxies on this computer (loopback) are trusted by default.
builder.Services.Configure<Microsoft.AspNetCore.Builder.ForwardedHeadersOptions>(o =>
{
    o.ForwardedHeaders = Microsoft.AspNetCore.HttpOverrides.ForwardedHeaders.XForwardedFor | Microsoft.AspNetCore.HttpOverrides.ForwardedHeaders.XForwardedProto;
    foreach (var ip in builder.Configuration.GetSection("Api:TrustedProxies").Get<string[]>() ?? [])
        if (System.Net.IPAddress.TryParse(ip, out var addr)) o.KnownProxies.Add(addr);
});
builder.Services.AddSingleton<Db>();
builder.Services.AddSingleton<CredentialStore>();
builder.Services.AddSingleton<ConfirmationService>();
builder.Services.AddSingleton<RecordStore>();
builder.Services.AddSingleton<FileStore>();
builder.Services.AddSingleton<AuthService>();
builder.Services.AddSingleton<BackupService>();
builder.Services.AddHostedService<AutoBackupWorker>();
// notifications by e-mail / SMS / WhatsApp: secrets encrypted with keys kept in App_Data/keys. On Windows the key ring is
// also protected by DPAPI; on Linux and in Docker keep App_Data on a private volume owned by the service account.
var keyDir = Path.Combine(builder.Environment.ContentRootPath, "App_Data", "keys");
Directory.CreateDirectory(keyDir);
var dpBuilder = builder.Services.AddDataProtection().SetApplicationName("SPAR.Workplace").PersistKeysToFileSystem(new DirectoryInfo(keyDir));
if (OperatingSystem.IsWindows()) dpBuilder.ProtectKeysWithDpapi(protectToLocalMachine: true);
builder.Services.AddHttpClient("notify", c => c.Timeout = TimeSpan.FromSeconds(30));
builder.Services.AddHttpClient("getconnectz", c => c.Timeout = TimeSpan.FromSeconds(90));
builder.Services.AddSingleton<GetConnectzLink>();
builder.Services.AddSingleton<Spar.Workplace.Notify.ChannelSettingsStore>();
builder.Services.AddSingleton<Spar.Workplace.Notify.Senders>();
builder.Services.AddSingleton<Spar.Workplace.Notify.PushService>();
builder.Services.AddSingleton<Spar.Workplace.Notify.NotificationService>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<Spar.Workplace.Notify.NotificationService>());
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = 429;
    o.AddPolicy("login", ctx => RateLimitPartition.GetFixedWindowLimiter(ctx.Connection.RemoteIpAddress?.ToString() ?? "?",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 10, Window = TimeSpan.FromMinutes(1) }));
    // the customer feedback QR form: a few submissions per phone / network address per 10 minutes
    o.AddPolicy("public-feedback", ctx => RateLimitPartition.GetFixedWindowLimiter(ctx.Connection.RemoteIpAddress?.ToString() ?? "?",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 6, Window = TimeSpan.FromMinutes(10) }));
});

var app = builder.Build();
var log = app.Logger;
var cfg = app.Configuration;

// ---------------------------------------------------------------- start-up: schema, data, setup key
log.LogInformation("{Result}", AccessRules.LoadConfigLists(Path.Combine(app.Environment.ContentRootPath, "access-rules.json")));
var db = app.Services.GetRequiredService<Db>();
var store = app.Services.GetRequiredService<RecordStore>();
AccessRules.Lists = c => store.List(c);   // approval positions are resolved from People data when a form stage is acted on
var dataDir = Path.Combine(app.Environment.ContentRootPath, "App_Data");
Directory.CreateDirectory(dataDir);
var setupKeyFile = Path.Combine(dataDir, "setup-key.txt");
string? setupKey = null;

// The database is connected in the background and retried until it answers, so the service starts on time
// even when PostgreSQL is still starting (or stopped) – the website reports "database not available" meanwhile.
string? startupProblem = "The system is starting. Please wait a moment.";
_ = Task.Run(async () =>
{
    var stopping = app.Lifetime.ApplicationStopping;
    for (var attempt = 1; !stopping.IsCancellationRequested; attempt++)
    {
        try
        {
            await db.EnsureSchemaAsync();
            await app.Services.GetRequiredService<CredentialStore>().LoadAsync();
            await store.LoadAsync();
            if (store.IsEmpty)
            {
                setupKey = cfg["Setup:Key"];
                if (string.IsNullOrWhiteSpace(setupKey))
                {
                    setupKey = File.Exists(setupKeyFile) ? File.ReadAllText(setupKeyFile).Trim() : Convert.ToHexString(RandomNumberGenerator.GetBytes(8));
                    File.WriteAllText(setupKeyFile, setupKey);
                }
                log.LogWarning("The system has not been set up yet. Open the site and enter the setup key: {Key}  (also saved in {File})", setupKey, setupKeyFile);
            }
            startupProblem = null;
            if (attempt > 1) log.LogWarning("Database connected after {Attempts} attempts.", attempt);
            return;
        }
        catch (Exception e)
        {
            startupProblem = "The database is not available. The system connects automatically as soon as PostgreSQL is running.";
            var wait = TimeSpan.FromSeconds(Math.Min(60, 10 * attempt));
            log.LogError("Cannot reach the database (attempt {Attempt}): {Error} Retrying in {Wait} seconds. Check that PostgreSQL is running and ConnectionStrings:Workplace is correct.", attempt, e.Message, wait.TotalSeconds);
            try { await Task.Delay(wait, stopping); } catch (TaskCanceledException) { return; }
        }
    }
});

// ---------------------------------------------------------------- pipeline
app.UseForwardedHeaders();
if (cfg.GetValue("Api:RequireHttps", false))
{
    app.UseHsts();
    // checks run on the server itself (installer, monitoring) may use plain http://localhost
    app.UseWhen(ctx => ctx.Connection.RemoteIpAddress is not { } ip || !System.Net.IPAddress.IsLoopback(ip), b => b.UseHttpsRedirection());
}
app.Use(async (ctx, next) =>
{
    var h = ctx.Response.Headers;
    h["X-Content-Type-Options"] = "nosniff";
    h["X-Frame-Options"] = "DENY";
    h["Referrer-Policy"] = "same-origin";
    h["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()";
    // Everything is served from this origin (no CDNs); inline handlers are still used by the screens, hence 'unsafe-inline'.
    if (!ctx.Request.Path.StartsWithSegments("/api"))
        h["Content-Security-Policy"] = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
            "img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self' blob: data:; worker-src 'self'; " +
            "manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
    if (ctx.Request.Path.StartsWithSegments("/api"))
    {
        h["Cache-Control"] = "no-store";
        if (startupProblem is { } problem)
        {
            ctx.Response.StatusCode = 503;
            h["Retry-After"] = "15";
            await ctx.Response.WriteAsJsonAsync(new { message = problem, starting = true });
            return;
        }
        // Writes must come from this application's own scripts (custom header => no cross-site form posts).
        if (!HttpMethods.IsGet(ctx.Request.Method) && !HttpMethods.IsHead(ctx.Request.Method) && ctx.Request.Headers["X-SPAR-Request"] != "1")
        {
            ctx.Response.StatusCode = 400;
            await ctx.Response.WriteAsJsonAsync(new { message = "Missing request header." });
            return;
        }
    }
    await next();
});
app.UseRateLimiter();
// blank form templates (wwwroot/forms/*.pdf) are for signed-in staff only; the download is recorded in the audit log by the browser
app.Use(async (ctx, next) =>
{
    if (ctx.Request.Path.StartsWithSegments("/forms") && (ctx.Request.Path.Value ?? "").EndsWith(".pdf", StringComparison.OrdinalIgnoreCase)
        && (store.IsEmpty || await ctx.RequestServices.GetRequiredService<AuthService>().ResolveAsync(ctx) == null))
    {
        ctx.Response.StatusCode = 401;
        await ctx.Response.WriteAsync("Please sign in to SPAR to download forms.");
        return;
    }
    await next();
});
app.UseDefaultFiles();
app.UseStaticFiles(new StaticFileOptions
{
    OnPrepareResponse = c => c.Context.Response.Headers.CacheControl = "no-cache",
});

var auth = app.Services.GetRequiredService<AuthService>();
var files = app.Services.GetRequiredService<FileStore>();
var backups = app.Services.GetRequiredService<BackupService>();
var restoreTokens = new System.Collections.Concurrent.ConcurrentDictionary<string, (string User, DateTime Until)>();
log.LogInformation("Site mode: {Mode}", Site.Mode(cfg));
if (Site.IsTest(cfg)) AuthService.CookieName = "spar_sid_test";

CookieOptions Cookie(HttpContext ctx) => new()
{
    HttpOnly = true, Secure = ctx.Request.IsHttps, SameSite = SameSiteMode.Strict, Path = "/", IsEssential = true,
};
static IResult Msg(int status, string message) => Results.Json(new { message }, statusCode: status);
static string? Ip(HttpContext ctx) => ctx.Connection.RemoteIpAddress?.ToString();
async Task<JsonObject?> Body(HttpContext ctx)
{
    try { return await JsonNode.ParseAsync(ctx.Request.Body) as JsonObject; } catch (JsonException) { return null; }
}

// ---------------------------------------------------------------- public endpoints
var pub = app.MapGroup("/api");

pub.MapGet("/status", async (HttpContext ctx) =>
{
    var a = store.IsEmpty ? null : await auth.ResolveAsync(ctx);
    return Results.Json(new
    {
        initialized = !store.IsEmpty,
        authenticated = a != null,
        user = a == null ? null : new { id = a.Id, code = a.Code, name = a.Name },
        mustChangePassword = a != null && auth.MustChangePassword(a.Id),
        organisation = Json.Str((store.Get("__doc", "settings") ?? new JsonObject())["orgName"]),
        maxUploadMB = cfg.GetValue("Files:MaxUploadMB", 10),
        site = Site.Mode(cfg),
        version = (typeof(RecordStore).Assembly.GetCustomAttributes(typeof(System.Reflection.AssemblyInformationalVersionAttribute), false).OfType<System.Reflection.AssemblyInformationalVersionAttribute>().FirstOrDefault()?.InformationalVersion ?? "").Split('+')[0],
    });
});

// Branding and wording (Administration › Branding and wording, kept in the settings document as "branding" and
// "uiTexts"). The sign-in page shows it before anyone signs in, so it is public. Pictures are served from here, only
// PNG / JPEG / WebP, so a page never carries them inline.
JsonObject Branding() => (store.Get("__doc", "settings")?["branding"] as JsonObject) ?? new JsonObject();
static (byte[] Bytes, string Type)? BrandImage(string v)
{
    foreach (var type in new[] { "image/png", "image/jpeg", "image/webp" })
    {
        var prefix = $"data:{type};base64,";
        if (!v.StartsWith(prefix, StringComparison.Ordinal)) continue;
        try { var bytes = Convert.FromBase64String(v[prefix.Length..]); return bytes.Length is > 0 and <= 2_000_000 ? (bytes, type) : null; }
        catch (FormatException) { return null; }
    }
    return null;
}
pub.MapGet("/brand", () =>
{
    var s = store.Get("__doc", "settings") ?? new JsonObject();
    var b = Branding();
    // a short fingerprint per picture: the address changes when the picture changes, so browsers fetch the new one
    string Pic(string k) => Json.Str(b[k]) is var v && BrandImage(v) != null ? Convert.ToHexString(SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(v)))[..12] : "";
    return Results.Json(new
    {
        organisation = Json.Str(s["orgName"]),
        pageTitle = Json.Str(b["pageTitle"]), signInTitle = Json.Str(b["signInTitle"]), signInText = Json.Str(b["signInText"]),
        formTitle = Json.Str(b["formTitle"]), formText = Json.Str(b["formText"]),
        logo = Pic("logo"), icon = Pic("icon"), picture = Pic("picture"),
        texts = s["uiTexts"]?.DeepClone() ?? new JsonArray(),
    });
});
pub.MapGet("/brand/img/{kind}", (HttpContext ctx, string kind) =>
{
    if (kind is not ("logo" or "icon" or "picture")) return Results.NotFound();
    if (BrandImage(Json.Str(Branding()[kind])) is not { } img) return Results.NotFound();
    ctx.Response.Headers.CacheControl = "public, max-age=86400";
    ctx.Response.Headers.XContentTypeOptions = "nosniff";
    ctx.Response.Headers.ContentSecurityPolicy = "default-src 'none'";
    return Results.Bytes(img.Bytes, img.Type);
});

pub.MapPost("/auth/login", async (HttpContext ctx) =>
{
    var b = await Body(ctx);
    if (b == null) return Msg(400, "Enter your user name and password.");
    var r = await auth.LoginAsync(Json.Str(b["username"]), Json.Str(b["password"]), Ip(ctx));
    if (!r.Ok) { await Task.Delay(Random.Shared.Next(200, 500)); return Msg(r.Status, r.Error!); }
    var uid = Json.Str(r.User!["id"]);
    var token = await auth.CreateSessionAsync(uid, Ip(ctx), ctx.Request.Headers.UserAgent);
    ctx.Response.Cookies.Append(AuthService.CookieName, token, Cookie(ctx));
    return Results.Json(new { user = new { id = uid, code = Json.Str(r.User["code"]), name = Json.Str(r.User["name"]) }, mustChangePassword = r.MustChange });
}).RequireRateLimiting("login");

// "Forgot password?" on the sign-in page: account managers are notified and issue a new temporary password.
// Always the same answer, so it cannot be used to discover user names.
pub.MapPost("/auth/forgot", async (HttpContext ctx) =>
{
    var b = await Body(ctx);
    if (store.IsEmpty || b == null) return Msg(400, "Enter your user name.");
    await auth.RequestPasswordResetAsync(Json.Str(b["username"]), Json.Str(b["note"]), Ip(ctx));
    await Task.Delay(Random.Shared.Next(200, 500));
    return Results.Json(new { ok = true, message = "If the user name is correct, the system administrators have been told. They will contact you with a new temporary password." });
}).RequireRateLimiting("login");

// ---------------------------------------------------------------- customer feedback QR form (feedback.html, no sign-in)
// GET gives only the store's name; POST stores the feedback as a customerFeedback record and tells the CRM users of that
// store. Short limits, a hidden "website" field that people never fill (robots do), and a rate limit keep it clean.
string[] FeedbackKinds = ["COMPLIMENT", "SUGGESTION", "COMPLAINT"];
string[] FeedbackCats = ["PRICE", "PRODUCT", "FOOD", "SERVICE", "STAFF", "AMBIENT", "CLEAN", "OTHER"];
JsonObject? FeedbackStore(string id) { var l = store.Get("locations", id); return l != null && Json.Str(l["status"]) is "" or "ACTIVE" ? l : null; }
pub.MapGet("/public/feedback/store/{id}", (string id) =>
{
    var l = store.IsEmpty ? null : FeedbackStore(id);
    return l == null ? Msg(404, "This QR code is not linked to a store.") : Results.Json(new { id, name = Json.Str(l["name"]) });
}).RequireRateLimiting("login");
pub.MapPost("/public/feedback", async (HttpContext ctx) =>
{
    if (store.IsEmpty) return Msg(503, "Please try again later.");
    var b = await Body(ctx);
    if (b == null) return Msg(400, "Please fill in the form.");
    if (Json.Str(b["website"]).Length > 0) return Results.Json(new { ok = true, refNo = "OK" }); // robot: pretend it worked
    string Clean(string s, int max) => new string(s.Where(ch => !char.IsControl(ch) || ch == '\n').ToArray()).Trim() is var v && v.Length > max ? v[..max] : v;
    var loc = FeedbackStore(Json.Str(b["storeId"]));
    if (loc == null) return Msg(400, "This QR code is not linked to a store.");
    var kind = Json.Str(b["kind"]).ToUpperInvariant();
    if (!FeedbackKinds.Contains(kind)) return Msg(400, "Choose compliment, suggestion or complaint.");
    var message = Clean(Json.Str(b["message"]), 1000);
    if (message.Length < 3) return Msg(400, "Please tell us a little more.");
    var rating = Json.Num(b["rating"]) is double r && r >= 1 && r <= 5 ? (int)r : 0;
    var cat = Json.Str(b["category"]).ToUpperInvariant(); if (!FeedbackCats.Contains(cat)) cat = kind == "COMPLAINT" ? "OTHER" : "";
    var name = Clean(Json.Str(b["name"]), 80); var contact = Clean(Json.Str(b["contact"]), 80);
    var consent = b["consent"] is JsonValue cv && cv.TryGetValue<bool>(out var cb) && cb;
    if (contact.Length > 0 && !consent) return Msg(400, "Tick the box to let us contact you, or leave the contact details empty.");
    var now = DateTime.Now; var id = AuthService.NewId("CFB");
    var refNo = $"CF-{now:yyMMdd}-{Random.Shared.Next(1000, 9999)}";
    var locId = Json.Str(loc["id"]);
    var rec = new JsonObject
    {
        ["id"] = id, ["refNo"] = refNo, ["locationId"] = locId, ["kind"] = kind, ["category"] = cat, ["rating"] = rating, ["message"] = message,
        ["customerName"] = name, ["contact"] = consent ? contact : "", ["consent"] = consent, ["source"] = "QR", ["status"] = "NEW",
        ["lang"] = Clean(Json.Str(b["lang"]), 5), ["createdAt"] = AuthService.NowIso(), ["createdBy"] = "PUBLIC", ["createdDate"] = AuthService.NowIso(),
        ["modifiedBy"] = "PUBLIC", ["modifiedDate"] = AuthService.NowIso(), ["log"] = new JsonArray(),
    };
    var writes = new List<ChangeIn> { new("customerFeedback", id, 0, rec) };
    // tell the CRM users of this store (complaints first in their mind: the subject says what it is)
    foreach (var u in store.List("users").Where(u => Json.Str(u["status"]) == "ACTIVE").Select(u => Json.Str(u["id"])))
    {
        var perms = store.PermsOf(u);
        if (!(perms.Contains("CRM_VIEW") || perms.Contains("CRM_MANAGE")) || !store.FilterFor(u).LocationInScope(locId)) continue;
        var nid = AuthService.NewId("NTF");
        writes.Add(new("notifications", nid, 0, new JsonObject { ["id"] = nid, ["userId"] = u, ["subject"] = $"Customer {kind.ToLowerInvariant()}: {Json.Str(loc["name"])}", ["body"] = message.Length > 140 ? message[..140] + "…" : message, ["ts"] = AuthService.NowIso(), ["read"] = false, ["code"] = "CRM_NEW", ["link"] = new JsonObject { ["m"] = "crm", ["p"] = new JsonObject { ["id"] = id } } }));
    }
    await store.ApplyAsync(Actor.System(), writes, new() { Trusted = true });
    return Results.Json(new { ok = true, refNo });
}).RequireRateLimiting("public-feedback");

pub.MapPost("/setup", async (HttpContext ctx) =>
{
    if (!store.IsEmpty) return Msg(409, "The system is already set up.");
    var b = await Body(ctx);
    if (b == null) return Msg(400, "The request is not valid.");
    if (setupKey == null || !CryptographicOperations.FixedTimeEquals(System.Text.Encoding.UTF8.GetBytes(Json.Str(b["setupKey"]).Trim()), System.Text.Encoding.UTF8.GetBytes(setupKey)))
        return Msg(403, "The setup key is not correct. It is shown in the server log and saved in App_Data\\setup-key.txt.");
    if (b["data"] is not JsonObject data || data["__schema"] == null || data["users"] is not JsonArray) return Msg(400, "The data is not a SPAR lifecycle data set.");
    var adminId = Json.Str(b["adminUserId"]);
    var pw = Json.Str(b["adminPassword"]);

    List<JsonObject> L(string c) => (data[c] as JsonArray)?.OfType<JsonObject>().ToList() ?? new();
    var admin = L("users").FirstOrDefault(u => Json.Str(u["id"]) == adminId && Json.Str(u["status"]) == "ACTIVE");
    if (admin == null) return Msg(400, "Choose an active user to be the first administrator.");
    if (!RecordStore.ComputePerms(adminId, L).Contains("USER_ACCOUNTS_MANAGE")) return Msg(400, "The administrator must have the right to manage user accounts.");
    var problem = PasswordHasher.Problem(pw, Json.Str(admin["code"]));
    if (problem != null) return Msg(400, problem);

    var changes = new List<ChangeIn>();
    foreach (var (k, v) in data)
    {
        if (v is JsonArray arr && arr.All(x => x is JsonObject o && Json.Str(o["id"]).Length > 0))
        {
            IEnumerable<JsonNode?> items = AccessRules.NewestFirst.Contains(k) ? arr.Reverse() : arr;
            foreach (var o in items) changes.Add(new(k, Json.Str(o!["id"]), 0, o));
        }
        else changes.Add(new("__doc", k, 0, v));
    }
    var sys = Actor.System(Ip(ctx));
    var res = await store.ApplyAsync(sys, changes, new ApplyOptions { Trusted = true, AllowCredentialImport = true });
    if (res.Status != "ok") return Msg(400, res.Message ?? "The data could not be stored.");
    var err = await auth.SetPasswordAsync(sys, adminId, pw, false);
    if (err != null) return Msg(400, err);
    await store.ApplyAsync(sys, [new("audit", AuthService.NewId("AUD"), 0, AuthService.AuditRecord("SYSTEM", "SYSTEM_INITIALISED", "System", "all",
        $"Server data set created ({changes.Count} records); first administrator {Json.Str(admin["code"])}"))], new() { Trusted = true });
    await using (var c = await db.OpenAsync())
        await c.ExecuteAsync("INSERT INTO system_info (k, v) VALUES ('InitializedAt', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS')) ON CONFLICT (k) DO NOTHING");
    try { File.Delete(setupKeyFile); } catch (IOException) { }
    setupKey = null;
    await backups.CreateAsync("MANUAL", "Initial data set", "SYSTEM");
    var token = await auth.CreateSessionAsync(adminId, Ip(ctx), ctx.Request.Headers.UserAgent);
    ctx.Response.Cookies.Append(AuthService.CookieName, token, Cookie(ctx));
    log.LogInformation("System initialised with {Count} records. Administrator: {Admin}", changes.Count, Json.Str(admin["code"]));
    return Results.Json(new { ok = true });
});

// ---------------------------------------------------------------- signed-in endpoints
var api = app.MapGroup("/api").AddEndpointFilter(async (ctx, next) =>
{
    var a = await auth.ResolveAsync(ctx.HttpContext);
    if (a == null) return Msg(401, "Your session has ended. Please sign in again.");
    ctx.HttpContext.Items["actor"] = a;
    return await next(ctx);
});
static Actor Me(HttpContext ctx) => (Actor)ctx.Items["actor"]!;
bool Can(HttpContext ctx, string perm) => store.PermsOf(Me(ctx).Id).Contains(perm);

api.MapPost("/auth/logout", async (HttpContext ctx) =>
{
    var a = Me(ctx);
    await store.ApplyAsync(Actor.System(Ip(ctx)), [new("audit", AuthService.NewId("AUD"), 0, AuthService.AuditRecord(a.Id, "SIGN_OUT", "User", a.Id, "Signed out"))], new() { Trusted = true });
    await auth.SignOutAsync(ctx);
    ctx.Response.Cookies.Delete(AuthService.CookieName, Cookie(ctx));
    return Results.Json(new { ok = true });
});

api.MapPost("/auth/password", async (HttpContext ctx) =>
{
    var a = Me(ctx);
    var b = await Body(ctx);
    if (b == null) return Msg(400, "The request is not valid.");
    var userId = Json.Str(b["userId"]) is { Length: > 0 } u ? u : a.Id;
    var mine = userId == a.Id;
    var err = await auth.SetPasswordAsync(a, userId, Json.Str(b["password"]), !mine && Json.Bool(b["mustChange"]));
    if (err != null) return Msg(400, err);
    if (!mine) await auth.EndAllSessionsAsync(userId);
    else if (ctx.Request.Cookies.TryGetValue(AuthService.CookieName, out var t)) await auth.EndAllSessionsAsync(userId, t);
    return Results.Json(new { ok = true });
});

// Re-enter your password to confirm a sensitive action (e.g. registering a foreign employee with a passport).
// Returns a single-use token valid for 10 minutes that the next save must carry.
api.MapPost("/auth/confirm", async (HttpContext ctx) =>
{
    var a = Me(ctx);
    var b = await Body(ctx);
    var cred = app.Services.GetRequiredService<CredentialStore>().Get(a.Id);
    if (cred == null || !PasswordHasher.Verify(Json.Str(b?["password"]), cred))
    {
        await store.ApplyAsync(Actor.System(Ip(ctx)), [new("audit", AuthService.NewId("AUD"), 0, AuthService.AuditRecord(a.Id, "PASSWORD_CONFIRM_FAILED", "User", a.Id, Json.Str(b?["purpose"]) is { Length: > 0 } pf ? "For: " + pf[..Math.Min(80, pf.Length)] : "Password confirmation failed"))], new() { Trusted = true });
        await Task.Delay(Random.Shared.Next(300, 700));
        return Msg(401, "The password is not correct.");
    }
    return Results.Json(new { token = app.Services.GetRequiredService<ConfirmationService>().Issue(a.Id), expiresInSeconds = 600 });
}).RequireRateLimiting("login");
api.MapGet("/data", (HttpContext ctx) =>
    Results.Bytes(store.SnapshotJson(cfg.GetValue("Api:AuditRowsToBrowser", 3000), cfg.GetValue("Api:NotificationRowsToBrowser", 2000), store.FilterFor(Me(ctx).Id)), "application/json; charset=utf-8"));

api.MapGet("/changes", (HttpContext ctx, long since) =>
{
    using var ms = new MemoryStream();
    using (var w = new Utf8JsonWriter(ms, Json.WriterOptions))
    {
        w.WriteStartObject();
        w.WriteNumber("seq", store.Seq);
        w.WritePropertyName("changes");
        store.WriteChanges(w, since, null, store.FilterFor(Me(ctx).Id));
        w.WriteEndObject();
    }
    return Results.Bytes(ms.ToArray(), "application/json; charset=utf-8");
});

api.MapPost("/sync", async (HttpContext ctx) =>
{
    var a = Me(ctx);
    var b = await Body(ctx);
    if (b == null || b["changes"] is not JsonArray arr) return Msg(400, "The request is not valid.");
    // with a temporary password only the person's own privacy acknowledgement (and its audit line) may be saved
    if (auth.MustChangePassword(a.Id) && !arr.All(n => n is JsonArray x && x.Count > 0 && Json.Str(x[0]) is "privacyAcknowledgements" or "audit"))
        return Msg(403, "Please change your temporary password before making changes.");
    var baseSeq = (long)(Json.Num(b["baseSeq"]) ?? 0);
    var changes = new List<ChangeIn>(arr.Count);
    foreach (var n in arr)
    {
        if (n is not JsonArray x || x.Count < 4) return Msg(400, "The request is not valid.");
        changes.Add(new(Json.Str(x[0]), Json.Str(x[1]), (int)(Json.Num(x[2]) ?? 0), x[3]?.DeepClone()));
    }
    // a backup restore started on the server (POST /api/backups/{id}/restore) may replace many records on a live site
    var restore = ctx.Request.Headers["X-SPAR-Restore"].ToString();
    var bulk = restore.Length > 0 && restoreTokens.TryGetValue(restore, out var rt) && rt.User == a.Id && rt.Until > DateTime.UtcNow;
    var r = await store.ApplyAsync(a, changes, new ApplyOptions { BulkReplace = bulk });
    using var ms = new MemoryStream();
    using (var w = new Utf8JsonWriter(ms, Json.WriterOptions))
    {
        w.WriteStartObject();
        w.WriteString("status", r.Status);
        if (r.Message != null) w.WriteString("message", r.Message);
        w.WriteNumber("seq", r.Status == "ok" ? r.Seq : store.Seq);
        w.WritePropertyName("applied"); JsonSerializer.Serialize(w, r.Applied, Json.Options);
        w.WritePropertyName("conflicts"); JsonSerializer.Serialize(w, r.Conflicts, Json.Options);
        if (r.Status == "ok") { w.WritePropertyName("changes"); store.WriteChanges(w, baseSeq, r.OwnSeqs, store.FilterFor(a.Id)); }
        w.WriteEndObject();
    }
    var code = r.Status switch { "ok" => 200, "conflict" => 409, "denied" => 403, _ => 400 };
    return Results.Text(System.Text.Encoding.UTF8.GetString(ms.ToArray()), "application/json; charset=utf-8", statusCode: code);
});

api.MapGet("/files/{id}", async (HttpContext ctx, string id) =>
{
    if (!store.FilterFor(Me(ctx).Id).FileVisible(id)) return Results.NotFound();
    var f = await files.GetAsync(id);
    if (f == null) return Results.NotFound();
    // images and PDF open in the browser; Word / Excel / PowerPoint are downloaded under their original name
    var inline = f.Mime.StartsWith("image/", StringComparison.Ordinal) || f.Mime == "application/pdf";
    return Results.File(f.Content, f.Mime, enableRangeProcessing: false, fileDownloadName: inline ? null : f.Name);
});

api.MapGet("/history/{c}/{id}", async (HttpContext ctx, string c, string id) =>
{
    if (!Can(ctx, "AUDIT_VIEW")) return Msg(403, "You are not authorised to view change history.");
    await using var conn = await db.OpenAsync();
    var flt = store.FilterFor(Me(ctx).Id);
    var cur = store.Get(c, id);
    if (cur != null && !flt.Visible(c, id, cur)) return Msg(403, "This record is outside your access.");
    var rows = (await conn.QueryAsync<(long Seq, int Version, bool IsDeleted, DateTime ModifiedAt, string ModifiedBy, string? ClientIp, string? Data)>(
        "SELECT seq, version, is_deleted, modified_at, modified_by, client_ip, data::text AS data FROM record_history WHERE collection = @c AND id = @id ORDER BY seq DESC LIMIT 200", new { c, id }))
        .Select(r => new { r.Seq, r.Version, r.IsDeleted, r.ModifiedAt, r.ModifiedBy, r.ClientIp, Data = r.Data != null && flt.MustMask(c) ? Json.Serialize(ScopeFilter.Mask(Json.Obj(r.Data)!)) : r.Data });
    return Results.Json(rows);
});

// Company-wide checks for screens that only hold the user's own stores (PDPA data minimisation):
// they answer "does this exist, and where" without sending other stores' records.
static string NicKey(string v) => SriLankaNic.Parse(v) is { Ok: true } r ? r.Canonical : SriLankaNic.Clean(v);
object PersonHit(HttpContext ctx, JsonObject m)
{
    var flt = store.FilterFor(Me(ctx).Id);
    var mid = Json.Str(m["id"]);
    var emps = store.List("employments").Where(e => Json.Str(e["employeeMasterId"]) == mid).OrderByDescending(e => Json.Num(e["sequence"]) ?? 0).ToList();
    var activeIds = store.List("employmentStatuses").Where(s => Json.Bool(s["isActive"])).Select(s => Json.Str(s["id"])).ToHashSet();
    var cur = emps.FirstOrDefault(e => activeIds.Contains(Json.Str(e["employmentStatusId"]))) ?? emps.FirstOrDefault();
    var loc = cur == null ? null : store.Get("locations", Json.Str(cur["locationId"]));
    return new
    {
        masterId = mid, fullName = Json.Str(m["fullName"]), visible = flt.Visible("employeeMasters", mid, m),
        employeeId = cur == null ? "" : Json.Str(cur["employeeId"]), location = loc == null ? "" : Json.Str(loc["name"]),
        active = cur != null && activeIds.Contains(Json.Str(cur["employmentStatusId"])),
    };
}
bool CanLookup(HttpContext ctx) => Can(ctx, "EMP_CREATE") || Can(ctx, "EMP_EDIT");

// Who can act for an approval position for a request (js/spar-positions.js). A store user's browser only holds their own store's
// people, so it cannot work this out for head-office positions; the server answers with names only (no other personal data).
api.MapGet("/lookup/position-holders", (HttpContext ctx, string positionId, string? locationId, string? departmentId, string? employmentId) =>
{
    if (string.IsNullOrWhiteSpace(positionId) || positionId.Length > 80) return Msg(400, "Choose the position.");
    var me = Me(ctx).Id;
    var ids = ApprovalPositions.Holders(c => store.List(c), positionId, new ApprovalPositions.Ctx(employmentId ?? "", departmentId ?? "", locationId ?? "", me));
    return Results.Json(ids.Select(id => new { id, name = Json.Str(store.Get("users", id)?["name"]) }).Where(x => x.name.Length > 0).OrderBy(x => x.name).ToList());
});

api.MapGet("/lookup/nic", (HttpContext ctx, string value) =>
{
    if (!CanLookup(ctx)) return Msg(403, "You cannot look up employees.");
    var key = NicKey(value);
    var hits = store.List("employeeMasters").Where(m => Json.Str(m["nicOriginal"]).Length > 0 && NicKey(Json.Str(m["nicOriginal"])) == key).Select(m => PersonHit(ctx, m)).ToList();
    return Results.Json(new { canonical = key, matches = hits });
});
api.MapGet("/lookup/passport", (HttpContext ctx, string value) =>
{
    if (!CanLookup(ctx)) return Msg(403, "You cannot look up employees.");
    static string N(string v) => new(v.ToUpperInvariant().Where(char.IsLetterOrDigit).ToArray());
    var key = N(value);
    var hits = store.List("employeeMasters").Where(m => key.Length > 0 && N(Json.Str(m["passportNo"])) == key).Select(m => PersonHit(ctx, m)).ToList();
    return Results.Json(new { matches = hits });
});
api.MapGet("/lookup/employee-id", (HttpContext ctx, string value, string? prefix) =>
{
    if (!CanLookup(ctx)) return Msg(403, "You cannot look up employees.");
    var ids = store.List("employments").Select(e => Json.Str(e["employeeId"]).Trim().ToUpperInvariant()).ToHashSet();
    var p = (prefix ?? "").Trim().ToUpperInvariant();
    var max = p.Length == 0 ? 0 : ids.Where(i => i.StartsWith(p)).Select(i => int.TryParse(i[p.Length..], out var n) ? n : 0).DefaultIfEmpty(0).Max();
    return Results.Json(new { taken = ids.Contains((value ?? "").Trim().ToUpperInvariant()), next = p.Length == 0 ? "" : p + (max + 1).ToString().PadLeft(4, '0') });
});
// Company phone directory: business numbers of everyone, for every employee (not limited to their own stores)
api.MapGet("/directory", (HttpContext ctx) =>
    Can(ctx, "PHONE_DIRECTORY_VIEW") ? Results.Json(PhoneDirectory.Build(store)) : Msg(403, "You are not authorised to see the phone directory."));

// Helpdesk smart assist: category / priority suggestion, possible duplicates and self-help articles while a ticket is typed
var assist = new HelpdeskAssist(store);
api.MapPost("/helpdesk/suggest", async (HttpContext ctx) =>
{
    var b = await Body(ctx);
    var text = Json.Str(b?["text"]); if (text.Length > 4000) text = text[..4000];
    return Results.Json(assist.Suggest(store.FilterFor(Me(ctx).Id), text, Json.Str(b?["locationId"])));
});

// ---------------------------------------------------------------- phone notifications (Web Push): each device is turned on by its user
var pushSvc = app.Services.GetRequiredService<Spar.Workplace.Notify.PushService>();
api.MapGet("/push/key", async (HttpContext ctx) =>
{
    var devices = await pushSvc.DeviceCountAsync(Me(ctx).Id);
    return Results.Json(new { publicKey = pushSvc.Push.PublicKey, devices });
});
api.MapPost("/push/subscribe", async (HttpContext ctx) =>
{
    var a = Me(ctx); var b = await Body(ctx);
    var endpoint = Json.Str(b?["endpoint"]); var p256dh = Json.Str(b?["p256dh"]); var authKey = Json.Str(b?["auth"]); var device = Json.Str(b?["device"]);
    if (!Spar.Workplace.Notify.PushService.ValidEndpoint(endpoint)) return Msg(400, "This browser's notification service is not supported.");
    try { if (Spar.Workplace.Notify.WebPush.B64.Decode(p256dh).Length != 65 || Spar.Workplace.Notify.WebPush.B64.Decode(authKey).Length < 16) return Msg(400, "The request is not valid."); }
    catch (FormatException) { return Msg(400, "The request is not valid."); }
    await pushSvc.SaveDeviceAsync(a.Id, endpoint, p256dh, authKey, device);
    await store.ApplyAsync(Actor.System(Ip(ctx)), [new("audit", AuthService.NewId("AUD"), 0, AuthService.AuditRecord(a.Id, "PUSH_ON", "User", a.Id, "Phone notifications turned on: " + (device.Length > 150 ? device[..150] : device)))], new() { Trusted = true });
    return Results.Json(new { ok = true });
});
api.MapPost("/push/unsubscribe", async (HttpContext ctx) =>
{
    var b = await Body(ctx);
    await pushSvc.RemoveDeviceAsync(Me(ctx).Id, Json.Str(b?["endpoint"]));
    return Results.Json(new { ok = true });
});
api.MapPost("/push/test", async (HttpContext ctx) =>
{
    await pushSvc.SendToUserAsync(Me(ctx).Id, "Test notification", "Notifications work on this device.", null, "test");
    return Results.Json(new { ok = true });
});

// ---------------------------------------------------------------- notification channels (e-mail / SMS / WhatsApp)
var channelStore = app.Services.GetRequiredService<Spar.Workplace.Notify.ChannelSettingsStore>();
var notifier = app.Services.GetRequiredService<Spar.Workplace.Notify.NotificationService>();
bool NotifyAdmin(HttpContext ctx) => Can(ctx, "NOTIFY_ADMIN") || Can(ctx, "DATA_ADMIN");

api.MapGet("/notify/channels", async () =>
{
    var s = await channelStore.GetAsync(); // which channels people can choose in their own settings
    return Results.Json(new { email = s.Email.Enabled, sms = s.Sms.Enabled, whatsapp = s.WhatsApp.Enabled });
});
api.MapGet("/notify/settings", async (HttpContext ctx) =>
    NotifyAdmin(ctx) ? Results.Json(Spar.Workplace.Notify.ChannelSettingsStore.ForBrowser(await channelStore.GetAsync())) : Msg(403, "Only notification administrators can see these settings."));
api.MapPut("/notify/settings", async (HttpContext ctx) =>
{
    if (!NotifyAdmin(ctx)) return Msg(403, "Only notification administrators can change these settings.");
    var b = await Body(ctx);
    if (b == null) return Msg(400, "The request is not valid.");
    var merged = Spar.Workplace.Notify.ChannelSettingsStore.Merge(await channelStore.GetAsync(), b);
    await channelStore.SaveAsync(merged);
    await store.ApplyAsync(Actor.System(Ip(ctx)), [new("audit", AuthService.NewId("AUD"), 0, AuthService.AuditRecord(Me(ctx).Id, "NOTIFY_SETTINGS_CHANGED", "System", "notify",
        $"E-mail {(merged.Email.Enabled ? "on" : "off")}, SMS {(merged.Sms.Enabled ? "on" : "off")}, WhatsApp {(merged.WhatsApp.Enabled ? "on" : "off")}"))], new() { Trusted = true });
    return Results.Json(Spar.Workplace.Notify.ChannelSettingsStore.ForBrowser(merged));
});
api.MapPost("/notify/test", async (HttpContext ctx) =>
{
    if (!NotifyAdmin(ctx)) return Msg(403, "Only notification administrators can send test messages.");
    var b = await Body(ctx);
    var ch = Json.Str(b?["channel"]).ToUpperInvariant(); var to = Json.Str(b?["to"]).Trim();
    if (ch is not ("EMAIL" or "SMS" or "WHATSAPP") || to.Length < 5) return Msg(400, "Choose the channel and enter where to send the test message.");
    return Results.Json(new { id = await notifier.QueueTestAsync(ch, to, Me(ctx).Id) });
});
api.MapGet("/notify/log", async (HttpContext ctx, int? top) =>
    NotifyAdmin(ctx) ? Results.Json(await notifier.LogAsync(Math.Clamp(top ?? 200, 1, 1000))) : Msg(403, "Only notification administrators can see the delivery log."));
api.MapPost("/notify/retry/{id:long}", async (HttpContext ctx, long id) =>
{
    if (!NotifyAdmin(ctx)) return Msg(403, "Only notification administrators can resend messages.");
    await notifier.RetryAsync(id);
    return Results.Json(new { ok = true });
});
// Administration › About System (js/spar-about.js): version and build of this server, environment, counts taken from the existing
// records (all of them, not only the reader's stores – counts carry no personal data) and health (database, backups, sessions).
api.MapGet("/about", async (HttpContext ctx) =>
{
    if (!Can(ctx, "ABOUT_VIEW") && !Can(ctx, "CONFIG_EDIT_ALL")) return Msg(403, "You cannot see the system information.");
    var asm = typeof(RecordStore).Assembly;
    var info = asm.GetCustomAttributes(typeof(System.Reflection.AssemblyInformationalVersionAttribute), false).OfType<System.Reflection.AssemblyInformationalVersionAttribute>().FirstOrDefault()?.InformationalVersion
        ?? asm.GetName().Version?.ToString() ?? "";
    var built = File.GetLastWriteTimeUtc(asm.Location);
    var activeSt = store.List("employmentStatuses").Where(x => Json.Bool(x["isActive"])).Select(x => Json.Str(x["id"])).ToHashSet();
    var openSt = store.List("ticketStatuses").Where(x => Json.Bool(x["isOpen"])).Select(x => Json.Str(x["id"])).ToHashSet();
    var critical = store.List("priorities").Where(x => Json.Str(x["code"]) == "P1" || Json.Str(x["name"]).Contains("critical", StringComparison.OrdinalIgnoreCase)).Select(x => Json.Str(x["id"])).ToHashSet();
    var tickets = store.List("helpdeskTickets");
    bool Live(JsonObject x) => Json.Str(x["status"]) is "" or "ACTIVE";
    var stats = new
    {
        employees = store.List("employeeMasters").Count,
        activeEmployees = store.List("employments").Where(e => activeSt.Contains(Json.Str(e["employmentStatusId"]))).Select(e => Json.Str(e["employeeMasterId"])).Distinct().Count(),
        assets = store.List("items").Count(i => Json.Str(i["categoryId"]) == "CAT-ASSET"),
        registerItems = store.List("items").Count,
        tickets = tickets.Count,
        openTickets = tickets.Count(t => openSt.Contains(Json.Str(t["statusId"]))),
        documents = store.List("libraryDocs").Count(d => Json.Str(d["status"]) != "ARCHIVED"),
        formDesigns = store.List("formDefinitions").Count(f => Json.Str(f["status"]) == "ACTIVE" && f["def"] is JsonObject),
        formSubmissions = store.List("formSubmissions").Count(f => Json.Str(f["status"]) != "DRAFT"),
        accessRequests = store.List("accessRequests").Count,
        locations = store.List("locations").Count(Live),
        users = store.List("users").Count(u => Json.Str(u["status"]) == "ACTIVE"),
        usersTotal = store.List("users").Count,
        auditEntries = store.List("audit").Count,
        registryApps = store.List("applications").Count(Live),
        registryProfiles = store.List("registryDetails").Count,
        repositories = store.List("codeRepositories").Count(r => Json.Str(r["status"]) != "ARCHIVED"),
    };
    var openCritical = tickets.Count(t => openSt.Contains(Json.Str(t["statusId"])) && critical.Contains(Json.Str(t["priorityId"])));
    string dbState = "OK", dbName = "", dbEngine = "PostgreSQL";
    DateTime? sqlBackup = backups.LastDump();   // newest pg_dump file (Backups:DumpFolder)
    try
    {
        await using var c = await db.OpenAsync();
        dbName = c.Database;
        dbEngine = "PostgreSQL " + c.PostgreSqlVersion;
    }
    catch { dbState = "UNAVAILABLE"; }
    DateTime? appBackup = null;
    try { var bl = await backups.ListAsync(); if (bl.Count > 0) appBackup = bl.Max(b => b.TakenAt); } catch { }
    return Results.Json(new
    {
        version = info.Split('+')[0], build = built.ToLocalTime().ToString("yyyyMMdd.HHmm"), builtAt = built,
        environment = app.Environment.IsDevelopment() ? "Development" : Site.IsTest(cfg) ? "Test" : "Production", site = Site.Mode(cfg),
        serverStarted = System.Diagnostics.Process.GetCurrentProcess().StartTime.ToUniversalTime(), runtime = ".NET " + Environment.Version,
        database = new { state = store.IsEmpty ? "EMPTY" : dbState, name = dbName, engine = dbEngine, lastSqlBackup = sqlBackup, lastAppBackup = appBackup },
        activeUsers = await auth.ActiveUsersAsync(TimeSpan.FromMinutes(15)), openCritical, stats,
    });
});

api.MapGet("/backups", async (HttpContext ctx) =>
    Can(ctx, "DATA_ADMIN") ? Results.Json(await backups.ListAsync()) : Msg(403, "Only data administrators can see backups."));

api.MapPost("/backups", async (HttpContext ctx) =>
{
    if (!Can(ctx, "DATA_ADMIN")) return Msg(403, "Only data administrators can take backups.");
    var b = await Body(ctx);
    var label = Json.Str(b?["label"]);
    var kind = Json.Str(b?["kind"]) == "PRE_CHANGE" ? "PRE_CHANGE" : "MANUAL";
    var info = await backups.CreateAsync(kind, label.Length > 0 ? label[..Math.Min(400, label.Length)] : null, Me(ctx).Id);
    await store.ApplyAsync(Actor.System(Ip(ctx)), [new("audit", AuthService.NewId("AUD"), 0, AuthService.AuditRecord(Me(ctx).Id, "BACKUP_CREATED", "System", "backup-" + info.Id, label.Length > 0 ? label : "Server backup created"))], new() { Trusted = true });
    return Results.Json(info);
});

// Restoring a backup replaces data for everyone. The server checks the backup, takes a copy of the current data and
// issues a one-time token (15 minutes, this user only) that lets the browser save the restored data – even on a live site.
api.MapPost("/backups/{id:int}/restore", async (HttpContext ctx, int id) =>
{
    if (!Can(ctx, "DATA_ADMIN")) return Msg(403, "Only data administrators can restore backups.");
    var me = Me(ctx);
    var json = await backups.GetJsonAsync(id);
    if (json == null) return Msg(404, "The backup was not found.");
    var users = (JsonNode.Parse(json) as JsonObject)?["users"] as JsonArray;
    if (users == null || !users.OfType<JsonObject>().Any(u => Json.Str(u["id"]) == me.Id && Json.Str(u["status"]) == "ACTIVE"))
        return Msg(400, "You are not an active user in this backup, so restoring it would lock you out. Choose another backup, or restore it on the test site.");
    var pre = await backups.CreateAsync("PRE_CHANGE", $"Automatic copy before restoring backup {id}", me.Id);
    await store.ApplyAsync(Actor.System(Ip(ctx)), [new("audit", AuthService.NewId("AUD"), 0, AuthService.AuditRecord(me.Id, "BACKUP_CREATED", "System", "backup-" + pre.Id, $"Automatic copy before restoring backup {id}"))], new() { Trusted = true });
    foreach (var old in restoreTokens.Where(kv => kv.Value.Until < DateTime.UtcNow).Select(kv => kv.Key).ToList()) restoreTokens.TryRemove(old, out _);
    var token = Convert.ToHexString(RandomNumberGenerator.GetBytes(24));
    restoreTokens[token] = (me.Id, DateTime.UtcNow.AddMinutes(15));
    return Results.Json(new { token });
});

api.MapGet("/backups/{id:int}", async (HttpContext ctx, int id) =>
{
    if (!Can(ctx, "DATA_ADMIN")) return Msg(403, "Only data administrators can download backups.");
    var json = await backups.GetJsonAsync(id);
    return json == null ? Results.NotFound() : Results.Bytes(json, "application/json; charset=utf-8", $"SPAR_backup_{id}.json");
});

// ---- old GetConnectz system: read its jobs for Administration › Import Jobs (data administrators only; read requests only)
var gcLink = app.Services.GetRequiredService<GetConnectzLink>();
bool CanImport(HttpContext ctx) => Can(ctx, "DATA_ADMIN") || Can(ctx, "LEGACY_IMPORT");
api.MapPost("/import/getconnectz/connect", async (HttpContext ctx) =>
{
    if (!CanImport(ctx)) return Msg(403, "Only data administrators can read jobs from GetConnectz.");
    var b = await JsonNode.ParseAsync(ctx.Request.Body) as JsonObject;
    var why = await gcLink.ConnectAsync(Me(ctx).Id, Json.Str(b?["address"]), Json.Str(b?["email"]), Json.Str(b?["password"]), ctx.RequestAborted);
    if (why != null) return Msg(400, why);
    await store.ApplyAsync(Actor.System(Ip(ctx)), [new("audit", AuthService.NewId("AUD"), 0, AuthService.AuditRecord(Me(ctx).Id, "GETCONNECTZ_CONNECTED", "Import", "getconnectz", "Connected to GetConnectz to read jobs as " + Json.Str(b?["email"])))], new() { Trusted = true });
    var job = gcLink.StartRead(Me(ctx).Id, b?["history"] is JsonValue hv && hv.TryGetValue<bool>(out var h) && h);
    return Results.Json(job.Progress());
});
// the read runs on the server; the screen only asks how far it is, then fetches the result
api.MapGet("/import/getconnectz/progress", (HttpContext ctx) =>
    !CanImport(ctx) ? Msg(403, "Only data administrators can read jobs from GetConnectz.")
    : gcLink.ReadOf(Me(ctx).Id) is { } j ? Results.Json(j.Progress()) : Results.Json(new { state = "none" }));
api.MapGet("/import/getconnectz/result", (HttpContext ctx) =>
    !CanImport(ctx) ? Msg(403, "Only data administrators can read jobs from GetConnectz.")
    : gcLink.ResultOf(Me(ctx).Id) is { } r ? Results.Content(r, "application/json; charset=utf-8") : Msg(409, "The jobs have not been read yet."));
api.MapPost("/import/getconnectz/cancel", (HttpContext ctx) => { if (CanImport(ctx)) gcLink.Cancel(Me(ctx).Id); return Results.Json(new { ok = true }); });

// the bare server address opens the application (the fallback below would otherwise answer "/" with 404,
// e.g. when someone types the address on a phone or an installed app starts)
app.MapGet("/", () => Results.Redirect("/index.html"));
app.MapFallback(ctx => { ctx.Response.StatusCode = 404; return Task.CompletedTask; });

app.Run();
