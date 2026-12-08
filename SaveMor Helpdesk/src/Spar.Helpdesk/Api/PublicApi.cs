using System.Security.Cryptography;
using Dapper;
using Spar.Helpdesk.Data;

namespace Spar.Helpdesk.Api;

/// <summary>Endpoints used before sign-in.</summary>
public static class PublicApi
{
    public static CookieOptions SessionCookie(HttpContext ctx) => new() { HttpOnly = true, Secure = ctx.Request.IsHttps, SameSite = SameSiteMode.Strict, Path = "/", IsEssential = true };

    public static void Map(WebApplication app, AppState state, string setupKeyFile)
    {
        var db = app.Services.GetRequiredService<Db>();
        var auth = app.Services.GetRequiredService<Auth>();
        var settings = app.Services.GetRequiredService<Settings>();
        var notify = app.Services.GetRequiredService<Notify>();
        var cfg = app.Configuration;
        var pub = app.MapGroup("/api");

        pub.MapGet("/status", async (HttpContext ctx) =>
        {
            var a = state.Initialized ? await auth.ResolveAsync(ctx) : null;
            var b = settings.PublicBrand();
            var gen = settings.Get("general");
            // the manager's "Reset app caches" touches this file; open apps then clear their saved files
            var cacheResetFile = Path.Combine(Path.GetDirectoryName(setupKeyFile)!, "cache-reset.txt");
            var maintenance = new { on = U.Bool(gen["maintenance"]), message = U.Str(gen["maintenanceMessage"]) };
            return Results.Json(new { initialized = state.Initialized, signedIn = a != null, brand = b, site = cfg["Site:Mode"] ?? "Live", version = "1.0.0", maintenance, cacheEpoch = File.Exists(cacheResetFile) ? File.GetLastWriteTimeUtc(cacheResetFile).Ticks : 0 });
        });

        // logo: uploaded in Admin › Branding, otherwise the built-in SPAR SaveMor logo
        pub.MapGet("/brand/logo", (HttpContext ctx) =>
        {
            var logo = U.Str(settings.Get("branding")["logo"]);
            ctx.Response.Headers.CacheControl = "public, max-age=300";
            if (logo.StartsWith("data:image/", StringComparison.Ordinal) && logo.IndexOf(";base64,", StringComparison.Ordinal) is var i and > 0)
                try { return Results.Bytes(Convert.FromBase64String(logo[(i + 8)..]), logo[5..i]); } catch (FormatException) { }
            return Results.File(Path.Combine(app.Environment.WebRootPath, "brand", "savemor-logo.jpg"), "image/jpeg");
        });
        // small icon (browser tab) and sign-in picture from Admin › Branding; only PNG / JPEG / WebP are served
        pub.MapGet("/brand/icon", (HttpContext ctx) =>
        {
            ctx.Response.Headers.CacheControl = "public, max-age=86400";
            if (Settings.BrandImage(U.Str(settings.Get("branding")["icon"])) is { } img) { ctx.Response.Headers.XContentTypeOptions = "nosniff"; return Results.Bytes(img.Bytes, img.Type); }
            return Results.File(Path.Combine(app.Environment.WebRootPath, "icons", "favicon-64.png"), "image/png");
        });
        pub.MapGet("/brand/picture", (HttpContext ctx) =>
        {
            if (Settings.BrandImage(U.Str(settings.Get("branding")["picture"])) is not { } img) return Results.NotFound();
            ctx.Response.Headers.CacheControl = "public, max-age=86400";
            ctx.Response.Headers.XContentTypeOptions = "nosniff";
            return Results.Bytes(img.Bytes, img.Type);
        });

        pub.MapPost("/setup", async (HttpContext ctx) =>
        {
            if (state.Initialized) return U.Msg(409, "The helpdesk is already set up.");
            var b = await U.Body(ctx); if (b == null) return U.Msg(400, "The request is not valid.");
            if (state.SetupKey == null || !CryptographicOperations.FixedTimeEquals(System.Text.Encoding.UTF8.GetBytes(U.Str(b["setupKey"])), System.Text.Encoding.UTF8.GetBytes(state.SetupKey)))
                return U.Msg(403, "The setup key is not correct. It is shown in the service log and saved in App_Data\\setup-key.txt.");
            var name = U.Clip(U.Str(b["name"]), 150); var user = U.Clip(U.Str(b["userName"]), 60).ToLowerInvariant(); var email = U.Clip(U.Str(b["email"]), 200); var pw = U.Str(b["password"]);
            if (name.Length < 2 || user.Length < 3) return U.Msg(400, "Enter your name and a user name.");
            if (email.Length > 0 && !U.ValidEmail(email)) return U.Msg(400, "The e-mail address is not valid.");
            if (Auth.PasswordProblem(pw, user) is { } p) return U.Msg(400, p);
            var (hash, salt) = Auth.HashPw(pw);
            await using var c = await db.OpenAsync();
            var org = await c.ExecuteScalarAsync<int>("SELECT Id FROM hd.Organisations WHERE Type='SPAR'");
            var id = await c.ExecuteScalarAsync<int>("INSERT hd.Users(OrgId,UserName,Email,Name,Role,Status,PasswordHash,PasswordSalt,PasswordIter,PasswordSetAt) VALUES(@org,@user,@email,@name,'SPAR_ADMIN','ACTIVE',@hash,@salt,@Iter,SYSUTCDATETIME()); SELECT CAST(SCOPE_IDENTITY() AS INT)",
                new { org, user, email = email.Length > 0 ? email : null, name, hash, salt, Auth.Iter });
            await c.ExecuteAsync("INSERT hd.TeamMembers(TeamId,UserId) SELECT Id,@id FROM hd.Teams WHERE Code='SPAR-L1'", new { id });
            await Notify.Audit(c, null, id, U.Ip(ctx), "HELPDESK_INITIALISED", "User", id, "First administrator " + user);
            state.Initialized = true; state.SetupKey = null;
            try { File.Delete(setupKeyFile); } catch (IOException) { }
            ctx.Response.Cookies.Append(Auth.Cookie, await auth.CreateSessionAsync(id, U.Ip(ctx), ctx.Request.Headers.UserAgent), SessionCookie(ctx));
            return Results.Json(new { ok = true });
        }).RequireRateLimiting("login");

        pub.MapPost("/auth/login", async (HttpContext ctx) =>
        {
            var b = await U.Body(ctx); if (b == null) return U.Msg(400, "Enter your user name and password.");
            var r = await auth.LoginAsync(U.Str(b["login"]), U.Str(b["password"]), ctx);
            if (r.Status != 200) { await Task.Delay(Random.Shared.Next(200, 500)); return U.Msg(r.Status, r.Error!); }
            if (r.Mfa) return Results.Json(new { mfa = true, ticket = r.MfaTicket });
            ctx.Response.Cookies.Append(Auth.Cookie, await auth.CreateSessionAsync(r.UserId, U.Ip(ctx), ctx.Request.Headers.UserAgent), SessionCookie(ctx));
            return Results.Json(new { ok = true, mustChange = r.MustChange });
        }).RequireRateLimiting("login");

        pub.MapPost("/auth/mfa", async (HttpContext ctx) =>
        {
            var b = await U.Body(ctx); if (b == null) return U.Msg(400, "Enter the code.");
            var r = await auth.VerifyMfaAsync(U.Str(b["ticket"]), U.Str(b["code"]), U.Bool(b["trust"]), ctx);
            if (r.Status != 200) { await Task.Delay(Random.Shared.Next(200, 500)); return U.Msg(r.Status, r.Error!); }
            ctx.Response.Cookies.Append(Auth.Cookie, await auth.CreateSessionAsync(r.UserId, U.Ip(ctx), ctx.Request.Headers.UserAgent), SessionCookie(ctx));
            return Results.Json(new { ok = true, mustChange = r.MustChange });
        }).RequireRateLimiting("login");

        // Forgot password: a reset link by e-mail; people without e-mail are passed to the SPAR service desk. Same answer always.
        pub.MapPost("/auth/forgot", async (HttpContext ctx) =>
        {
            var b = await U.Body(ctx); var login = U.Clip(U.Str(b?["login"]), 200);
            const string answer = "If the user name or e-mail is known, we have sent a reset link to the e-mail address on the account, or told the SPAR IT service desk, who will contact you.";
            if (login.Length > 0)
            {
                await using var c = await db.OpenAsync();
                var u = await c.QuerySingleOrDefaultAsync<(int Id, string Name, string UserName, string? Email, string Status, string OrgName)>(
                    "SELECT u.Id,u.Name,u.UserName,u.Email,u.Status,o.Name FROM hd.Users u JOIN hd.Organisations o ON o.Id=u.OrgId WHERE u.UserName=@login OR (u.Email=@login AND @login LIKE '%@%')", new { login });
                if (u.Id > 0 && u.Status == "ACTIVE")
                {
                    var link = settings.PublicUrl(ctx);
                    if (!string.IsNullOrWhiteSpace(u.Email) && settings.MailReady)
                    {
                        var token = await Auth.IssueLinkAsync(c, null, u.Id, "RESET");
                        await notify.QueueMailAsync(c, null, u.Email!, "Reset your helpdesk password", $"Hello {u.Name},\nUse the link below within 60 minutes to choose a new password. If you did not ask for this, ignore this e-mail.", link + "/#/link/" + token);
                    }
                    else
                    {
                        var admins = await c.QueryAsync<int>("SELECT Id FROM hd.Users WHERE Role IN ('SPAR_ADMIN','SPAR_SUPERVISOR') AND Status='ACTIVE'");
                        await notify.ToUsersAsync(c, null, admins, $"Password reset requested: {u.Name}", $"{u.Name} ({u.UserName}, {u.OrgName}) cannot sign in. Check it is really them and send a new invitation link from Users.", null, link + "/#/admin/users");
                    }
                    await Notify.Audit(c, null, u.Id, U.Ip(ctx), "PASSWORD_RESET_REQUESTED", "User", u.Id, "Forgot password");
                }
            }
            await Task.Delay(Random.Shared.Next(200, 500));
            return Results.Json(new { ok = true, message = answer });
        }).RequireRateLimiting("login");

        // invitation and reset links: choose a password
        pub.MapPost("/auth/link", async (HttpContext ctx) =>
        {
            var b = await U.Body(ctx); if (b == null) return U.Msg(400, "The request is not valid.");
            var r = await auth.UseLinkAsync(U.Str(b["token"]), U.Str(b["password"]), ctx);
            if (r.Status != 200) return U.Msg(r.Status, r.Error!);
            ctx.Response.Cookies.Append(Auth.Cookie, await auth.CreateSessionAsync(r.UserId, U.Ip(ctx), ctx.Request.Headers.UserAgent), SessionCookie(ctx));
            return Results.Json(new { ok = true });
        }).RequireRateLimiting("login");

        pub.MapPost("/auth/logout", async (HttpContext ctx) =>
        {
            await auth.SignOutAsync(ctx);
            ctx.Response.Cookies.Delete(Auth.Cookie, SessionCookie(ctx));
            return Results.Json(new { ok = true });
        });

    }
}
