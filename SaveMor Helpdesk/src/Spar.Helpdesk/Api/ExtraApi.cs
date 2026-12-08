using System.Text.Json.Nodes;
using Dapper;
using Spar.Helpdesk.Data;

namespace Spar.Helpdesk.Api;

/// <summary>
/// Privacy (Sri Lanka PDPA No. 9 of 2022): the notice, its acceptance, "my data" and data-subject requests;
/// administrator guides and documents (with PDF files); training data for the test site.
/// </summary>
public static class ExtraApi
{
    static readonly string[] RequestKinds = ["COPY", "CORRECT", "DELETE", "OBJECT", "OTHER"];
    // EMAIL: ticket updates by e-mail · PUSH: notifications on phones / computers · SURVEY: satisfaction questions after a ticket is solved
    static readonly string[] ConsentPurposes = ["EMAIL", "PUSH", "SURVEY"];

    /// <summary>Public: the privacy notice can be read before signing in.</summary>
    public static void MapPublic(WebApplication app, Settings settings) =>
        app.MapGet("/api/privacy", () => Results.Json(settings.Get("privacy")));

    public static void Map(RouteGroupBuilder api, string dataDir, IConfiguration cfg)
    {
        // live events: "something changed for you" only; the app then fetches it through the normal API. Ends when the session ends.
        api.MapGet("/live", async (HttpContext ctx, Auth auth, Db db, Tickets tickets) =>
        {
            var a = TicketApi.Me(ctx); var ct = ctx.RequestAborted;
            int? ticket = int.TryParse(ctx.Request.Query["ticket"], out var tid) ? tid : null;
            if (ticket != null) { await using var c = await db.OpenAsync(); var (t, _) = await tickets.LoadVisibleAsync(c, a, ticket.Value); if (t == null) ticket = null; } // no channel for a ticket the person may not see
            var conn = LiveHub.Join(a.Id, ticket); if (conn == null) return Results.StatusCode(503);
            try
            {
                ctx.Response.ContentType = "text/event-stream"; ctx.Response.Headers["X-Accel-Buffering"] = "no";
                await ctx.Response.WriteAsync("retry: 5000\n: connected\n\n", ct); await ctx.Response.Body.FlushAsync(ct);
                while (!ct.IsCancellationRequested)
                {
                    await conn.Gate.WaitAsync(TimeSpan.FromSeconds(25), ct);
                    if (await auth.ResolveAsync(ctx) == null) break;
                    var sb = new System.Text.StringBuilder();
                    if (conn.Mine) { conn.Mine = false; sb.Append("event: changed\ndata: 1\n\n"); }
                    if (conn.TicketChanged) { conn.TicketChanged = false; sb.Append("event: ticket\ndata: ").Append(conn.Ticket).Append("\n\n"); }
                    await ctx.Response.WriteAsync(sb.Length > 0 ? sb.ToString() : ": still here\n\n", ct); await ctx.Response.Body.FlushAsync(ct);
                }
            }
            catch (OperationCanceledException) { /* the app closed */ }
            finally { LiveHub.Leave(a.Id, conn); }
            return Results.Empty;
        });
        var guideDir = Path.Combine(dataDir, "guides");
        bool testSite() => string.Equals(cfg["Site:Mode"], "Test", StringComparison.OrdinalIgnoreCase);

        // ---------------------------------------------------------------- privacy notice: accept (first sign-in and after every change)
        api.MapPost("/me/privacy/accept", async (HttpContext ctx, Db db, Settings settings) =>
        {
            var a = TicketApi.Me(ctx); var b = await U.Body(ctx) ?? new JsonObject();
            var version = U.Int(settings.Get("privacy")["version"]) ?? 1;
            if (U.Int(b["version"]) != version) return U.Msg(400, "The privacy notice has changed. Please read it again.");
            await using var c = await db.OpenAsync();
            await c.ExecuteAsync("UPDATE hd.Users SET PrivacyVersion=@version,PrivacyAcceptedAt=SYSUTCDATETIME() WHERE Id=@Id", new { version, a.Id });
            await Notify.Audit(c, null, a.Id, a.Ip, "PRIVACY_ACCEPTED", "User", a.Id, "Privacy notice version " + version);
            ctx.RequestServices.GetRequiredService<Auth>().Forget(a.Id);
            return Results.Json(new { ok = true });
        });

        // ---------------------------------------------------------------- my data (right of access)
        api.MapGet("/me/data", async (HttpContext ctx, Db db) =>
        {
            var a = TicketApi.Me(ctx);
            await using var c = await db.OpenAsync();
            var profile = await c.QuerySingleAsync("SELECT u.UserName,u.Name,u.Email,u.Mobile,u.JobTitle,u.Role,u.Status,u.CreatedAt,u.LastSignIn,u.PrivacyVersion,u.PrivacyAcceptedAt,u.NotifyEmail,o.Name AS Organisation FROM hd.Users u JOIN hd.Organisations o ON o.Id=u.OrgId WHERE u.Id=@Id", new { a.Id });
            var stores = await c.QueryAsync<string>("SELECT s.Name FROM hd.UserSites us JOIN hd.Sites s ON s.Id=us.SiteId WHERE us.UserId=@Id", new { a.Id });
            var tickets = await c.QueryAsync("SELECT t.Number,t.Title,t.Status,t.ContactPhone,t.CreatedAt,t.ClosedAt,t.CsatScore,t.CsatComment FROM hd.Tickets t WHERE t.ReporterId=@Id ORDER BY t.CreatedAt DESC", new { a.Id });
            var messages = await c.QueryAsync("SELECT t.Number,m.Channel,m.Body,m.CreatedAt FROM hd.Messages m JOIN hd.Tickets t ON t.Id=m.TicketId WHERE m.AuthorId=@Id AND m.Kind<>'SYSTEM' ORDER BY m.CreatedAt DESC", new { a.Id });
            var activity = await c.QueryAsync("SELECT TOP 500 At,Action,Ip,Details FROM hd.Audit WHERE UserId=@Id ORDER BY Id DESC", new { a.Id });
            var requests = await c.QueryAsync("SELECT Kind,Details,Status,CreatedAt,ClosedAt,Note FROM hd.PrivacyRequests WHERE UserId=@Id ORDER BY Id DESC", new { a.Id });
            await Notify.Audit(c, null, a.Id, a.Ip, "MY_DATA_DOWNLOADED", "User", a.Id, "Own personal data");
            return Results.Json(new { exported = U.Now, note = "Personal data held about you in the SaveMor Partner Portal (Sri Lanka PDPA No. 9 of 2022).", profile, stores, tickets, messages, activity, requests });
        });

        // ---------------------------------------------------------------- data-subject requests
        api.MapPost("/me/privacy/request", async (HttpContext ctx, Db db, Notify notify, Settings settings) =>
        {
            var a = TicketApi.Me(ctx); var b = await U.Body(ctx) ?? new JsonObject();
            var kind = U.Str(b["kind"]); var details = U.Clip(U.Str(b["details"]), 2000);
            if (!RequestKinds.Contains(kind)) return U.Msg(400, "Choose what you are asking for.");
            if (details.Length < 5 && kind != "COPY") return U.Msg(400, "Tell us briefly what you need.");
            await using var c = await db.OpenAsync();
            if (await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.PrivacyRequests WHERE UserId=@Id AND Status='OPEN'", new { a.Id }) >= 5) return U.Msg(400, "You already have several open requests. SPAR IT will answer them first.");
            var id = await c.ExecuteScalarAsync<int>("INSERT hd.PrivacyRequests(UserId,Kind,Details,Status,CreatedAt) OUTPUT INSERTED.Id VALUES(@Id,@kind,@details,'OPEN',SYSUTCDATETIME())", new { a.Id, kind, details });
            var admins = (await c.QueryAsync<int>("SELECT u.Id FROM hd.Users u WHERE u.Role='SPAR_ADMIN' AND u.Status='ACTIVE'")).ToList();
            await notify.ToUsersAsync(c, null, admins, "Privacy request from " + a.Name, $"{kind}: {details}\nAnswer it in Admin › Privacy (PDPA).", null, settings.PublicUrl(ctx) + "/#/admin/privacy");
            await Notify.Audit(c, null, a.Id, a.Ip, "PRIVACY_REQUEST", "PrivacyRequest", id, kind + ": " + details);
            return Results.Json(new { ok = true, id });
        });
        api.MapGet("/me/privacy/requests", async (HttpContext ctx, Db db) =>
        {
            var a = TicketApi.Me(ctx);
            await using var c = await db.OpenAsync();
            return Results.Json(await c.QueryAsync("SELECT Id,Kind,Details,Status,CreatedAt,ClosedAt,Note FROM hd.PrivacyRequests WHERE UserId=@Id ORDER BY Id DESC", new { a.Id }));
        });
        // ---------------------------------------------------------------- consent per purpose (SRS PRV-03), with history
        api.MapGet("/me/consents", async (HttpContext ctx, Db db) =>
        {
            var a = TicketApi.Me(ctx);
            await using var c = await db.OpenAsync();
            var notifyEmail = await c.ExecuteScalarAsync<bool>("SELECT NotifyEmail FROM hd.Users WHERE Id=@Id", new { a.Id });
            var devices = await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.PushDevices WHERE UserId=@Id", new { a.Id });
            var history = (await c.QueryAsync<(long Id, string Purpose, bool Given, DateTime At)>("SELECT TOP 100 Id,Purpose,Given,At FROM hd.Consents WHERE UserId=@Id ORDER BY Id DESC", new { a.Id })).ToList();
            var current = ConsentPurposes.Select(p =>
            {
                var last = history.FirstOrDefault(h => h.Purpose == p);
                // no answer yet: what the person already uses
                bool given = last.Purpose != null ? last.Given : p switch { "EMAIL" => notifyEmail, "PUSH" => devices > 0, _ => true };
                return new { purpose = p, given, at = last.Purpose != null ? last.At : (DateTime?)null };
            });
            return Results.Json(new { current, history = history.Select(h => new { purpose = h.Purpose, given = h.Given, at = h.At }) });
        });
        api.MapPost("/me/consents", async (HttpContext ctx, Db db) =>
        {
            var a = TicketApi.Me(ctx); var b = await U.Body(ctx) ?? new JsonObject();
            var purpose = U.Str(b["purpose"]); var given = U.Bool(b["given"]);
            if (!ConsentPurposes.Contains(purpose)) return U.Msg(400, "Unknown purpose.");
            await using var c = await db.OpenAsync();
            await using var tx = c.BeginTransaction();
            await c.ExecuteAsync("INSERT hd.Consents(UserId,Purpose,Given,At,Ip,Lang) VALUES(@Id,@purpose,@given,SYSUTCDATETIME(),@Ip,@lang)", new { a.Id, purpose, given, a.Ip, lang = U.Clip(U.Str(b["lang"]), 5) }, tx);
            // the consent is acted on at once
            if (purpose == "EMAIL") await c.ExecuteAsync("UPDATE hd.Users SET NotifyEmail=@given WHERE Id=@Id", new { given, a.Id }, tx);
            if (purpose == "PUSH" && !given) await c.ExecuteAsync("DELETE hd.PushDevices WHERE UserId=@Id", new { a.Id }, tx);
            await Notify.Audit(c, tx, a.Id, a.Ip, given ? "CONSENT_GIVEN" : "CONSENT_WITHDRAWN", "User", a.Id, purpose);
            await tx.CommitAsync();
            ctx.RequestServices.GetRequiredService<Auth>().Forget(a.Id);
            return Results.Json(new { ok = true });
        });

        api.MapGet("/admin/privacy", async (HttpContext ctx, Db db, Settings settings) =>
        {
            var a = TicketApi.Me(ctx); if (!a.Admin) return U.Msg(403, "Not allowed.");
            var version = U.Int(settings.Get("privacy")["version"]) ?? 1;
            await using var c = await db.OpenAsync();
            var requests = await c.QueryAsync("SELECT r.Id,r.Kind,r.Details,r.Status,r.CreatedAt,r.ClosedAt,r.Note,u.Name,u.UserName,o.Name AS Org,cb.Name AS ClosedByName FROM hd.PrivacyRequests r JOIN hd.Users u ON u.Id=r.UserId JOIN hd.Organisations o ON o.Id=u.OrgId LEFT JOIN hd.Users cb ON cb.Id=r.ClosedBy ORDER BY CASE WHEN r.Status='OPEN' THEN 0 ELSE 1 END, r.Id DESC");
            var pending = await c.QueryAsync("SELECT u.Name,u.UserName,u.Role,o.Name AS Org,u.LastSignIn FROM hd.Users u JOIN hd.Organisations o ON o.Id=u.OrgId WHERE u.Status='ACTIVE' AND ISNULL(u.PrivacyVersion,0)<@version ORDER BY o.Name,u.Name", new { version });
            var active = await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.Users WHERE Status='ACTIVE'");
            return Results.Json(new { version, active, accepted = active - pending.Count(), pending, requests });
        });
        api.MapPost("/admin/privacy/requests/{id:int}/close", async (HttpContext ctx, int id, Db db, Notify notify, Settings settings) =>
        {
            var a = TicketApi.Me(ctx); if (!a.Admin) return U.Msg(403, "Not allowed.");
            var b = await U.Body(ctx) ?? new JsonObject();
            var status = U.Str(b["status"]) == "REJECTED" ? "REJECTED" : "DONE"; var note = U.Clip(U.Str(b["note"]), 2000);
            if (note.Length < 5) return U.Msg(400, "Write what was done (the person sees it).");
            await using var c = await db.OpenAsync();
            var userId = await c.ExecuteScalarAsync<int?>("UPDATE hd.PrivacyRequests SET Status=@status,Note=@note,ClosedAt=SYSUTCDATETIME(),ClosedBy=@by OUTPUT INSERTED.UserId WHERE Id=@id AND Status='OPEN'", new { status, note, by = a.Id, id });
            if (userId == null) return U.Msg(400, "This request is already answered.");
            await notify.ToUsersAsync(c, null, [userId.Value], "Your privacy request is answered", note, null, settings.PublicUrl(ctx) + "/#/profile");
            await Notify.Audit(c, null, a.Id, a.Ip, "PRIVACY_REQUEST_CLOSED", "PrivacyRequest", id, status + ": " + note);
            return Results.Json(new { ok = true });
        });

        // ---------------------------------------------------------------- guides and documents added by an administrator
        bool canSee(Actor a, JsonNode? g) => U.Str(g?["audience"]) switch { "IR" => a.Ir || a.Spar, "VENDOR" => a.Vendor || a.Spar, "SPAR" => a.Spar, _ => true };
        api.MapGet("/guides", (HttpContext ctx, Settings settings) =>
        {
            var a = TicketApi.Me(ctx);
            var items = (settings.Get("guides")["items"] as JsonArray ?? []).Where(g => canSee(a, g)).Select(g => g!.DeepClone()).ToArray();
            return Results.Json(items);
        });
        api.MapGet("/guides/file/{id}", (HttpContext ctx, string id, Settings settings) =>
        {
            var a = TicketApi.Me(ctx);
            if (!System.Text.RegularExpressions.Regex.IsMatch(id, "^[a-f0-9]{32}$")) return Results.NotFound();
            var g = (settings.Get("guides")["items"] as JsonArray ?? []).FirstOrDefault(x => U.Str(x?["fileId"]) == id);
            var path = Path.Combine(guideDir, id + ".pdf");
            if ((g == null && !a.Admin) || (g != null && !canSee(a, g)) || !File.Exists(path)) return Results.NotFound();
            var name = U.Str(g?["fileName"]) is { Length: > 0 } n ? n : "guide.pdf";
            ctx.Response.Headers.ContentDisposition = "inline; filename=\"" + new string(name.Where(ch => ch < 128 && ch != '"').ToArray()) + "\"";
            return Results.File(path, "application/pdf");
        });
        api.MapPost("/admin/guides/file", async (HttpContext ctx, Db db) =>
        {
            var a = TicketApi.Me(ctx); if (!a.Admin) return U.Msg(403, "Not allowed.");
            var b = await U.Body(ctx) ?? new JsonObject(); var data = U.Str(b["data"]);
            const string prefix = "data:application/pdf;base64,";
            if (!data.StartsWith(prefix, StringComparison.Ordinal)) return U.Msg(400, "Choose a PDF file.");
            byte[] bytes; try { bytes = Convert.FromBase64String(data[prefix.Length..]); } catch (FormatException) { return U.Msg(400, "The file could not be read."); }
            if (bytes.Length > 20 * 1024 * 1024) return U.Msg(400, "The PDF is larger than 20 MB.");
            if (bytes.Length < 5 || bytes[0] != '%' || bytes[1] != 'P' || bytes[2] != 'D' || bytes[3] != 'F') return U.Msg(400, "This is not a PDF file.");
            Directory.CreateDirectory(guideDir);
            var id = Convert.ToHexString(System.Security.Cryptography.RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();
            await File.WriteAllBytesAsync(Path.Combine(guideDir, id + ".pdf"), bytes);
            await using var c = await db.OpenAsync();
            await Notify.Audit(c, null, a.Id, a.Ip, "GUIDE_FILE_ADDED", "Guide", id, U.Clip(U.Str(b["name"]), 200));
            return Results.Json(new { fileId = id, size = bytes.Length });
        });

        // ---------------------------------------------------------------- phone notifications (Web Push)
        api.MapGet("/push/key", async (HttpContext ctx, PushService push) =>
            Results.Json(new { publicKey = push.Push.PublicKey, devices = await push.DeviceCountAsync(TicketApi.Me(ctx).Id) }));
        api.MapPost("/push/subscribe", async (HttpContext ctx, PushService push, Db db) =>
        {
            var a = TicketApi.Me(ctx); var b = await U.Body(ctx) ?? new JsonObject();
            var endpoint = U.Str(b["endpoint"]); var p256dh = U.Str(b["p256dh"]); var auth = U.Str(b["auth"]);
            if (!PushService.ValidEndpoint(endpoint)) return U.Msg(400, "This browser's notification service is not supported.");
            try { if (WebPush.B64.Decode(p256dh).Length != 65 || WebPush.B64.Decode(auth).Length < 16) return U.Msg(400, "The request is not valid."); } catch (FormatException) { return U.Msg(400, "The request is not valid."); }
            await push.SaveDeviceAsync(a.Id, endpoint, p256dh, auth, U.Str(b["device"]));
            await using var c = await db.OpenAsync();
            await Notify.Audit(c, null, a.Id, a.Ip, "PUSH_ON", "User", a.Id, "Phone notifications turned on: " + U.Clip(U.Str(b["device"]), 150));
            return Results.Json(new { ok = true });
        });
        api.MapPost("/push/unsubscribe", async (HttpContext ctx, PushService push) =>
        {
            var a = TicketApi.Me(ctx); var b = await U.Body(ctx) ?? new JsonObject();
            await push.RemoveDeviceAsync(a.Id, U.Str(b["endpoint"]));
            return Results.Json(new { ok = true });
        });
        api.MapPost("/push/test", async (HttpContext ctx, Db db) =>
        {
            var a = TicketApi.Me(ctx);
            await using var c = await db.OpenAsync();
            await PushService.QueueAsync(c, null, a.Id, "Test notification", "Notifications work on this device.", "/#/profile");
            PushService.Wake.Release();
            return Results.Json(new { ok = true });
        });

        // ---------------------------------------------------------------- training data (test site only)
        api.MapPost("/admin/testdata", async (HttpContext ctx, Db db, Tickets tickets, Settings settings) =>
        {
            var a = TicketApi.Me(ctx); if (!a.Admin) return U.Msg(403, "Not allowed.");
            if (!testSite()) return U.Msg(403, "Training data can only be loaded on the test site.");
            var r = await TestData.LoadAsync(db, tickets, a, settings.PublicUrl(ctx));
            await using var c = await db.OpenAsync();
            await Notify.Audit(c, null, a.Id, a.Ip, "TEST_DATA_LOADED", "Settings", "testdata", r.Message);
            return Results.Json(r);
        });
    }
}
