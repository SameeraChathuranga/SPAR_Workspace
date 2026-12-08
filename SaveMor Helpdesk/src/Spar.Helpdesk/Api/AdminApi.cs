using System.Text.Json;
using System.Text.Json.Nodes;
using Dapper;
using Spar.Helpdesk.Data;

namespace Spar.Helpdesk.Api;

/// <summary>Users (delegated administration) and the admin console: organisations, stores, devices, teams, catalogue, SLA, calendar, settings, audit.</summary>
public static class AdminApi
{
    private sealed record Col(string Name, string Type, bool Req = false, int Max = 200, string[]? Values = null);
    private sealed record Table(string Sql, string Order, bool SupervisorMay, Col[] Cols);

    // generic reference tables (no deletes: set Status = INACTIVE instead, so history stays intact)
    private static readonly Dictionary<string, Table> Tables = new()
    {
        ["orgs"] = new("hd.Organisations", "Type,Name", true, [new("Type", "enum", true, 10, ["IR", "VENDOR", "SPAR"]), new("Code", "code", true, 30), new("Name", "text", true, 200), new("SupportPlan", "enum", true, 20, ["STANDARD", "PREMIUM"]), new("Phone", "text", false, 40), new("Email", "email", false, 200), new("Address", "text", false, 400), new("Notes", "text", false, 1000), new("Status", "enum", true, 10, ["ACTIVE", "INACTIVE"])]),
        ["sites"] = new("hd.Sites", "Name", true, [new("OrgId", "int", true), new("Code", "code", true, 30), new("Name", "text", true, 200), new("Address", "text", false, 400), new("City", "text", false, 100), new("Region", "text", false, 100), new("Phone", "text", false, 40), new("OpeningHours", "text", false, 100), new("GoLive", "date"), new("Status", "enum", true, 10, ["ACTIVE", "INACTIVE"])]),
        ["items"] = new("hd.SiteItems", "SiteId,Kind,Name", true, [new("SiteId", "int", true), new("Kind", "enum", true, 20, ["TILL", "PINPAD", "PRINTER", "SCANNER", "SCALE", "BO_PC", "SERVER", "ROUTER", "SWITCH", "UPS", "OTHER"]), new("Name", "text", true, 100), new("Model", "text", false, 100), new("Serial", "text", false, 100), new("Version", "text", false, 60), new("IpAddress", "text", false, 45), new("Notes", "text", false, 400), new("Status", "enum", true, 10, ["ACTIVE", "INACTIVE"])]),
        ["teams"] = new("hd.Teams", "Name", false, [new("OrgId", "int", true), new("Code", "code", true, 30), new("Name", "text", true, 150), new("Email", "email", false, 200), new("Status", "enum", true, 10, ["ACTIVE", "INACTIVE"])]),
        ["services"] = new("hd.Services", "SortOrder,Name", true, [new("Code", "code", true, 30), new("Name", "text", true, 100), new("Description", "text", false, 400), new("Icon", "text", false, 30), new("SortOrder", "int"), new("DefaultTeamId", "int"), new("Provider", "enum", true, 10, ["SPAR", "MYPOS"]), new("VendorOrgId", "int"), new("VendorEligible", "bool"), new("Status", "enum", true, 10, ["ACTIVE", "INACTIVE"])]),
        ["types"] = new("hd.RequestTypes", "ServiceId,SortOrder,Name", true, [new("ServiceId", "int", true), new("Code", "code", true, 30), new("Name", "text", true, 150), new("Kind", "enum", true, 10, ["INCIDENT", "REQUEST"]), new("Keywords", "text", false, 400), new("DefaultSeverity", "enum", false, 10, ["STORE", "PART", "SLOW", "REQ"]), new("FormJson", "json", false, 8000), new("ApprovalRequired", "bool"), new("TargetHours", "int"), new("TeamId", "int"), new("SortOrder", "int"), new("Status", "enum", true, 10, ["ACTIVE", "INACTIVE"])]),
        ["sla"] = new("hd.SlaPolicies", "Party,SupportPlan,Priority", false, [new("Party", "enum", true, 10, ["CUSTOMER", "VENDOR"]), new("SupportPlan", "enum", true, 20, ["STANDARD", "PREMIUM"]), new("Priority", "int", true), new("RespondMin", "int", true), new("RestoreMin", "int", true), new("FixMin", "int"), new("AllHours", "bool")]),
    };

    public static void Map(RouteGroupBuilder api)
    {
        var adm = api.MapGroup("/admin");

        // ---------------------------------------------------------------- generic tables
        adm.MapGet("/{table}", async (HttpContext ctx, string table, Db db) =>
        {
            var a = TicketApi.Me(ctx);
            if (!Tables.TryGetValue(table, out var t)) return Results.NotFound();
            if (!a.Spar && !(a.Role == Roles.IrOwner && table is "sites" or "items")) return U.Msg(403, "Not allowed.");
            await using var c = await db.OpenAsync();
            var filter = a.Spar ? "" : table == "sites" ? " WHERE OrgId=@org" : " WHERE SiteId IN (SELECT Id FROM hd.Sites WHERE OrgId=@org)";
            return Results.Json(await c.QueryAsync($"SELECT * FROM {t.Sql}{filter} ORDER BY {t.Order}", new { org = a.OrgId }));
        });
        adm.MapPost("/{table}", async (HttpContext ctx, string table, Db db) =>
        {
            var a = TicketApi.Me(ctx);
            if (!Tables.TryGetValue(table, out var t)) return Results.NotFound();
            if (!(a.Admin || (a.Supervisor && t.SupervisorMay))) return U.Msg(403, "Only administrators can change this.");
            var b = await U.Body(ctx); if (b == null) return U.Msg(400, "The request is not valid.");
            var id = U.Int(b["Id"]); var p = new DynamicParameters(); var sets = new List<string>();
            foreach (var col in t.Cols)
            {
                if (col.Name == "Type" && table == "orgs" && id != null) continue; // the kind of organisation never changes
                var v = b[col.Name]; object? val;
                switch (col.Type)
                {
                    case "int": val = U.Int(v); break;
                    case "bool": val = U.Bool(v); break;
                    case "date": val = DateTime.TryParse(U.Str(v), out var d) ? d.Date : null; break;
                    case "enum": { var s = U.Str(v); if (s.Length > 0 && col.Values!.Contains(s) == false) return U.Msg(400, $"{col.Name}: choose one of {string.Join(", ", col.Values!)}."); val = s.Length > 0 ? s : null; break; }
                    case "code": { var s = U.Clip(U.Str(v), col.Max).ToUpperInvariant(); if (s.Length > 0 && !System.Text.RegularExpressions.Regex.IsMatch(s, "^[A-Z0-9][A-Z0-9_-]*$")) return U.Msg(400, "Codes use letters, digits, - and _."); val = s.Length > 0 ? s : null; break; }
                    case "email": { var s = U.Clip(U.Str(v), col.Max); if (s.Length > 0 && !U.ValidEmail(s)) return U.Msg(400, "The e-mail address is not valid."); val = s.Length > 0 ? s : null; break; }
                    case "json":
                    {
                        var s = U.Str(v); if (s.Length == 0) { val = null; break; }
                        try { if (JsonNode.Parse(s) is not JsonArray arr || arr.Any(x => x is not JsonObject o || U.Str(o["k"]).Length == 0 || U.Str(o["l"]).Length == 0)) throw new JsonException(); }
                        catch (JsonException) { return U.Msg(400, "Form fields must be a list like [{\"k\":\"till\",\"l\":\"Till number\",\"req\":true}]."); }
                        val = s.Length > col.Max ? s[..col.Max] : s; break;
                    }
                    default: { var s = U.Clip(U.Str(v), col.Max); val = s.Length > 0 ? s : null; break; }
                }
                if (col.Req && (val == null || (val is string str && str.Length == 0))) return U.Msg(400, $"{col.Name} is required.");
                p.Add(col.Name, val); sets.Add(col.Name);
            }
            if (table == "sla" && (U.Int(b["Priority"]) is not (>= 1 and <= 4))) return U.Msg(400, "Priority is 1 to 4.");
            await using var c = await db.OpenAsync();
            if (table == "sites" && await c.ExecuteScalarAsync<string?>("SELECT Type FROM hd.Organisations WHERE Id=@OrgId", p) != "IR") return U.Msg(400, "Stores belong to an IR organisation.");
            // required lists never run empty: the last active service, or the last active issue type of a service, cannot be switched off
            if (id is int cur && U.Str(b["Status"]) == "INACTIVE" && table is "services" or "types")
            {
                var others = table == "services"
                    ? await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.Services WHERE Status='ACTIVE' AND Id<>@cur", new { cur })
                    : await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.RequestTypes WHERE Status='ACTIVE' AND Id<>@cur AND ServiceId=(SELECT ServiceId FROM hd.RequestTypes WHERE Id=@cur)", new { cur });
                if (others == 0) return U.Msg(400, table == "services"
                    ? "This is the last active service – stores could not report anything. Add or switch on another service first."
                    : "This is the last active issue type of its service – stores could not choose anything there. Add or switch on another type first.");
            }
            try
            {
                if (id is int existing)
                {
                    p.Add("Id", existing);
                    if (await c.ExecuteAsync($"UPDATE {t.Sql} SET {string.Join(",", sets.Select(s => s + "=@" + s))} WHERE Id=@Id", p) == 0) return Results.NotFound();
                }
                else id = await c.ExecuteScalarAsync<int>($"INSERT {t.Sql}({string.Join(",", sets)}) VALUES({string.Join(",", sets.Select(s => "@" + s))}); SELECT CAST(SCOPE_IDENTITY() AS INT)", p);
            }
            catch (Microsoft.Data.SqlClient.SqlException e) when (e.Number is 2627 or 2601) { return U.Msg(400, "This code is already used."); }
            catch (Microsoft.Data.SqlClient.SqlException e) when (e.Number == 547) { return U.Msg(400, "A linked record was not found."); }
            await Notify.Audit(c, null, a.Id, a.Ip, "ADMIN_" + table.ToUpperInvariant() + "_SAVED", table, id, U.Clip(U.Str(b["Name"] ?? b["Code"]), 200));
            return Results.Json(new { id });
        });

        adm.MapGet("/teams/{id:int}/members", async (HttpContext ctx, int id, Db db) =>
        {
            if (!TicketApi.Me(ctx).Spar) return U.Msg(403, "Not allowed.");
            await using var c = await db.OpenAsync();
            return Results.Json(await c.QueryAsync<int>("SELECT UserId FROM hd.TeamMembers WHERE TeamId=@id", new { id }));
        });
        adm.MapPut("/teams/{id:int}/members", async (HttpContext ctx, int id, Db db) =>
        {
            var a = TicketApi.Me(ctx); if (!a.Supervisor) return U.Msg(403, "Only supervisors can change team members.");
            var b = await U.Body(ctx); var ids = (b?["userIds"] as JsonArray)?.Select(x => U.Int(x)).OfType<int>().Distinct().ToArray() ?? [];
            await using var c = await db.OpenAsync();
            var org = await c.ExecuteScalarAsync<int?>("SELECT OrgId FROM hd.Teams WHERE Id=@id", new { id }); if (org == null) return Results.NotFound();
            var ok = (await c.QueryAsync<int>("SELECT Id FROM hd.Users WHERE Id IN @ids AND OrgId=@org", new { ids, org })).ToArray();
            await using var tx = c.BeginTransaction();
            await c.ExecuteAsync("DELETE hd.TeamMembers WHERE TeamId=@id", new { id }, tx);
            foreach (var u in ok) await c.ExecuteAsync("INSERT hd.TeamMembers(TeamId,UserId) VALUES(@id,@u)", new { id, u }, tx);
            await Notify.Audit(c, tx, a.Id, a.Ip, "TEAM_MEMBERS", "Team", id, $"{ok.Length} members");
            await tx.CommitAsync();
            return Results.Json(new { ok = true });
        });

        // ---------------------------------------------------------------- calendar, holidays
        adm.MapGet("/calendar", async (HttpContext ctx, Db db) =>
        {
            if (!TicketApi.Me(ctx).Spar) return U.Msg(403, "Not allowed.");
            await using var c = await db.OpenAsync();
            return Results.Json(new { hours = JsonNode.Parse(await c.ExecuteScalarAsync<string>("SELECT HoursJson FROM hd.Calendars WHERE Code='SPAR'") ?? "{}"), holidays = await c.QueryAsync("SELECT CONVERT(CHAR(10),Day,23) AS Day,Name FROM hd.Holidays ORDER BY Day") });
        });
        adm.MapPut("/calendar", async (HttpContext ctx, Db db, BusinessClock clock) =>
        {
            var a = TicketApi.Me(ctx); if (!a.Admin) return U.Msg(403, "Only administrators can change working hours.");
            var b = await U.Body(ctx);
            if (b?["hours"] is JsonObject h)
            {
                var clean = new Dictionary<string, string[]>();
                foreach (var (k, v) in h) if (int.TryParse(k, out var d) && d is >= 0 and <= 6 && v is JsonArray arr && arr.Count == 2 && TimeSpan.TryParse(U.Str(arr[0]), out var f) && TimeSpan.TryParse(U.Str(arr[1]), out var t) && t > f) clean[k] = [U.Str(arr[0]), U.Str(arr[1])];
                await using var c = await db.OpenAsync();
                await c.ExecuteAsync("UPDATE hd.Calendars SET HoursJson=@j WHERE Code='SPAR'", new { j = JsonSerializer.Serialize(clean) });
                await Notify.Audit(c, null, a.Id, a.Ip, "CALENDAR_CHANGED", "Calendar", "SPAR", JsonSerializer.Serialize(clean));
            }
            await clock.RefreshAsync(true);
            return Results.Json(new { ok = true });
        });
        adm.MapPost("/holidays", async (HttpContext ctx, Db db, BusinessClock clock) =>
        {
            var a = TicketApi.Me(ctx); if (!a.Admin) return U.Msg(403, "Only administrators can change holidays.");
            var b = await U.Body(ctx); if (!DateTime.TryParse(U.Str(b?["day"]), out var day)) return U.Msg(400, "Choose the date.");
            var name = U.Clip(U.Str(b?["name"]), 150);
            await using var c = await db.OpenAsync();
            if (U.Bool(b?["remove"])) await c.ExecuteAsync("DELETE hd.Holidays WHERE Day=@day", new { day = day.Date });
            else { if (name.Length < 3) return U.Msg(400, "Enter the holiday name."); await c.ExecuteAsync("UPDATE hd.Holidays SET Name=@name WHERE Day=@day; IF @@ROWCOUNT=0 INSERT hd.Holidays(Day,Name) VALUES(@day,@name)", new { day = day.Date, name }); }
            await clock.RefreshAsync(true);
            return Results.Json(new { ok = true });
        });

        // ---------------------------------------------------------------- security summary (SRS AUD-03): the last 24 hours
        adm.MapGet("/security", async (HttpContext ctx, Db db) =>
        {
            var a = TicketApi.Me(ctx); if (!a.Admin) return U.Msg(403, "Not allowed.");
            await using var c = await db.OpenAsync();
            var events = await c.QueryAsync("SELECT Action AS action, COUNT(*) AS n FROM hd.Audit WHERE At >= DATEADD(HOUR,-24,SYSUTCDATETIME()) AND Action IN ('SIGN_IN','SIGN_IN_FAILED','ACCOUNT_LOCKED','PASSWORD_RESET','PASSWORD_CHANGED','MFA_FAILED','USER_UNLOCK') GROUP BY Action");
            var addresses = await c.QueryAsync("SELECT TOP 20 Ip AS ip, COUNT(*) AS failures, MAX(At) AS lastAt FROM hd.Audit WHERE At >= DATEADD(HOUR,-24,SYSUTCDATETIME()) AND Action='SIGN_IN_FAILED' AND Ip IS NOT NULL GROUP BY Ip HAVING COUNT(*) >= 3 ORDER BY COUNT(*) DESC");
            var locked = await c.QueryAsync("SELECT u.Id AS id, u.Name AS name, u.UserName AS userName, o.Name AS org, u.LockedUntil AS lockedUntil, u.FailedCount AS failed FROM hd.Users u JOIN hd.Organisations o ON o.Id=u.OrgId WHERE u.LockedUntil > SYSUTCDATETIME() ORDER BY u.LockedUntil DESC");
            var admin = await c.QueryAsync("""
                SELECT TOP 30 x.At AS at, u.Name AS userName, x.Action AS action, x.Entity AS entity, x.EntityId AS entityId, x.Details AS details, x.Ip AS ip
                FROM hd.Audit x LEFT JOIN hd.Users u ON u.Id=x.UserId
                WHERE x.At >= DATEADD(HOUR,-24,SYSUTCDATETIME()) AND (u.Role='SPAR_ADMIN' OR x.UserId IS NULL)
                  AND x.Action NOT IN ('SIGN_IN','SIGN_IN_FAILED','SIGN_OUT') ORDER BY x.At DESC
                """);
            await Notify.Audit(c, null, a.Id, a.Ip, "SECURITY_SUMMARY_VIEWED", "Audit", null, "Last 24 hours");
            return Results.Json(new { events, addresses, locked, admin });
        });

        // ---------------------------------------------------------------- settings
        adm.MapGet("/settings/{key}", (HttpContext ctx, string key, Settings settings) =>
        {
            var a = TicketApi.Me(ctx); if (!a.Admin || !Settings.Defaults.ContainsKey(key)) return U.Msg(403, "Not allowed.");
            return Results.Json(settings.Get(key, forClient: true));
        });
        adm.MapPut("/settings/{key}", async (HttpContext ctx, string key, Settings settings, Db db) =>
        {
            var a = TicketApi.Me(ctx); if (!a.Admin || !Settings.Defaults.ContainsKey(key)) return U.Msg(403, "Not allowed.");
            var b = await U.Body(ctx); if (b == null) return U.Msg(400, "The request is not valid.");
            if (key == "branding" && U.Str(b["logo"]) is { Length: > 0 } logo && (!logo.StartsWith("data:image/", StringComparison.Ordinal) || logo.Length > 400_000)) return U.Msg(400, "The logo must be a picture of at most 300 KB.");
            if (key == "branding" && U.Str(b["icon"]) is { Length: > 0 } icon && (Settings.BrandImage(icon) == null || icon.Length > 400_000)) return U.Msg(400, "The small icon must be a PNG, JPEG or WebP picture of at most 300 KB.");
            if (key == "branding" && U.Str(b["picture"]) is { Length: > 0 } pic && Settings.BrandImage(pic) == null) return U.Msg(400, "The sign-in picture must be a PNG, JPEG or WebP picture of at most 1.5 MB.");
            if (key == "branding") foreach (var k in new[] { "primary", "dark", "accent" }) if (b[k] != null && !System.Text.RegularExpressions.Regex.IsMatch(U.Str(b[k]), "^#[0-9A-Fa-f]{6}$")) return U.Msg(400, "Colours must look like #EC303F.");
            if (key == "theme")
            {
                var allowed = new Dictionary<string, string[]> { ["style"] = ["glass", "classic"], ["glass"] = ["light", "medium", "strong"], ["wallpaper"] = ["brand", "soft", "plain"], ["mode"] = ["auto", "light", "dark"], ["radius"] = ["standard", "round"], ["text"] = ["normal", "large"], ["topbar"] = ["compact", "icons", "full"] };
                foreach (var (k, v) in b) if (!allowed.TryGetValue(k, out var ok) || !ok.Contains(U.Str(v))) return U.Msg(400, "The request is not valid.");
            }
            if (key == "privacy")
            {
                var cur = settings.Get("privacy");
                foreach (var k in new[] { "notice", "noticeSi", "noticeTa" }) if (U.Str(b[k]).Length > 20000) return U.Msg(400, "The notice is too long.");
                if (U.Str(b["notice"]).Length < 50) return U.Msg(400, "Write the privacy notice (English).");
                if (U.Str(b["dpoEmail"]) is { Length: > 0 } de && !U.ValidEmail(de)) return U.Msg(400, "The e-mail address is not valid.");
                if (U.Int(b["retentionYears"]) is not (>= 1 and <= 30)) return U.Msg(400, "Keep ticket records for 1 to 30 years.");
                // a changed notice is a new version: everybody confirms it again at their next sign-in
                var changed = new[] { "notice", "noticeSi", "noticeTa" }.Any(k => b[k] != null && U.Str(b[k]) != U.Str(cur[k]));
                b["version"] = (U.Int(cur["version"]) ?? 1) + (changed ? 1 : 0);
            }
            if (key == "guides")
            {
                if (b["items"] is not JsonArray gi || gi.Count > 60) return U.Msg(400, "The request is not valid.");
                foreach (var g in gi)
                {
                    if (g is not JsonObject o || U.Str(o["title"]).Length is < 3 or > 150 || U.Str(o["text"]).Length > 500) return U.Msg(400, "Each guide needs a title (3–150 letters) and a short description.");
                    var url = U.Str(o["url"]); var file = U.Str(o["fileId"]);
                    if (url.Length > 0 && !(url.StartsWith("https://", StringComparison.OrdinalIgnoreCase) || url.StartsWith("#/") || url.StartsWith("/help/"))) return U.Msg(400, "A link must start with https://, #/ or /help/.");
                    if (file.Length > 0 && !System.Text.RegularExpressions.Regex.IsMatch(file, "^[a-f0-9]{32}$")) return U.Msg(400, "The request is not valid.");
                    if (url.Length == 0 && file.Length == 0) return U.Msg(400, "Each guide needs a link or a PDF file.");
                    if (!new[] { "ALL", "IR", "VENDOR", "SPAR" }.Contains(U.Str(o["audience"]))) return U.Msg(400, "Choose who sees the guide.");
                }
            }
            if (key == "texts")
            {
                if (b["items"] is not JsonArray ti || ti.Count > 400) return U.Msg(400, "The request is not valid.");
                foreach (var t in ti)
                    if (t is not JsonObject o || U.Str(o["from"]).Length is < 1 or > 500 || new[] { "en", "si", "ta" }.Any(k => U.Str(o[k]).Length > 500) || new[] { "en", "si", "ta" }.All(k => U.Str(o[k]).Length == 0))
                        return U.Msg(400, "Each change needs the original text and at least one new wording (up to 500 letters).");
            }
            if (key == "masterdata")
            {
                (string K, int Min, int Max)[] ranges = [("maxLines", 1, 500), ("vatRate", 0, 50), ("marginLow", 0, 100), ("marginHigh", 1, 1000), ("importMaxMb", 1, 50), ("importMaxRows", 100, 200000)];
                foreach (var (k, min, max) in ranges)
                {
                    if (b[k] == null) continue;
                    var v = U.Int(b[k]);
                    if (v == null || v < min || v > max) return U.Msg(400, $"{k}: a whole number from {min} to {max}.");
                }
                if ((U.Int(b["marginLow"]) ?? 0) >= (U.Int(b["marginHigh"]) ?? 60)) return U.Msg(400, "The low margin must be below the high margin.");
                if (b["barcode"] is JsonObject bc)
                {
                    var lens = U.Str(bc["lengths"]);
                    if (lens.Length > 0 && !System.Text.RegularExpressions.Regex.IsMatch(lens, @"^\s*([1-9]|1\d|20)\s*(,\s*([1-9]|1\d|20)\s*)*$")) return U.Msg(400, "Barcode lengths: numbers from 1 to 20 separated by commas, e.g. 8,12,13,14 (empty = any length).");
                    if (bc.Any(kv => kv.Key is not ("digitsOnly" or "lengths" or "checkDigit" or "masterFile"))) return U.Msg(400, "The request is not valid.");
                }
                // request types on / off, and per type each field required / optional / hidden
                if (b["types"] is JsonObject ty)
                {
                    if (ty.Any(kv => !MdRules.Types.Contains(kv.Key) || kv.Value is not JsonValue)) return U.Msg(400, "The request is not valid.");
                    if (!MdRules.Types.Any(t => ty[t] is not JsonValue v || !v.TryGetValue<bool>(out var on) || on)) return U.Msg(400, "Keep at least one kind of request switched on.");
                }
                if (b["fields"] is JsonObject fs)
                    foreach (var (type, node) in fs)
                    {
                        if (!MdRules.Types.Contains(type) || node is not JsonObject f || f.Any(kv => !MasterDataApi.FieldLabels.Any(x => x.Field == kv.Key) || U.Str(kv.Value) is not ("req" or "opt" or "off")))
                            return U.Msg(400, "Each field is Required, Optional or Hidden.");
                        if (type == "PRICE_CHANGE" && U.Str(f["price"]) == "off") return U.Msg(400, "A price change needs the selling price – it cannot be hidden.");
                        if (type == "NEW_ITEM" && U.Str(f["description"]) == "off") return U.Msg(400, "A new item needs its description – it cannot be hidden.");
                        if (type == "CHANGE_ITEM" && new[] { "description", "barcode", "supplierCode", "subcatCode", "uom" }.All(k => U.Str(f[k]) == "off")) return U.Msg(400, "An item change needs at least one field that can change.");
                        if (type == "DELIST" && U.Str(f["reason"]) == "off") return U.Msg(400, "Delisting needs the reason – it cannot be hidden.");
                    }
            }
            if (key == "general" && U.Str(b["maintenanceMessage"]).Length > 400) return U.Msg(400, "The maintenance message can have up to 400 letters.");
            if (key == "general" && U.Str(b["publicUrl"]) is { Length: > 0 } pu && !Uri.TryCreate(pu, UriKind.Absolute, out _)) return U.Msg(400, "The public address must be a full https:// address.");
            await settings.SaveAsync(key, b);
            await using var c = await db.OpenAsync();
            await Notify.Audit(c, null, a.Id, a.Ip, "SETTINGS_CHANGED", "Settings", key, key == "mail" ? "E-mail settings" : b.ToJsonString());
            return Results.Json(new { ok = true });
        });
        adm.MapPost("/mail/test", async (HttpContext ctx, Settings settings, Notify notify) =>
        {
            var a = TicketApi.Me(ctx); if (!a.Admin) return U.Msg(403, "Not allowed.");
            var b = await U.Body(ctx); var to = U.Str(b?["to"]); if (!U.ValidEmail(to)) return U.Msg(400, "Enter an e-mail address.");
            try { await notify.SendAsync(to, "Test message from the Partner Portal", "E-mail works. You can now switch on e-mail codes and notifications.", settings.PublicUrl(ctx), ctx.RequestAborted); return Results.Json(new { ok = true }); }
            catch (Exception e) when (e is System.Net.Mail.SmtpException or InvalidOperationException or FormatException or IOException) { return U.Msg(400, "Sending failed: " + e.Message); }
        });
        adm.MapGet("/audit", async (HttpContext ctx, Db db) =>
        {
            var a = TicketApi.Me(ctx); if (!a.Supervisor) return U.Msg(403, "Not allowed.");
            var q = ctx.Request.Query["q"].ToString().Trim();
            await using var c = await db.OpenAsync();
            return Results.Json(await c.QueryAsync("SELECT TOP 1000 a.Id,a.At,a.Action,a.Entity,a.EntityId,a.Details,a.Ip,u.Name AS UserName FROM hd.Audit a LEFT JOIN hd.Users u ON u.Id=a.UserId WHERE @q='' OR a.Action LIKE @like OR a.Details LIKE @like OR u.Name LIKE @like ORDER BY a.Id DESC",
                new { q, like = "%" + q.Replace("[", "[[]").Replace("%", "[%]") + "%" }));
        });
        adm.MapGet("/mail/queue", async (HttpContext ctx, Db db) =>
        {
            if (!TicketApi.Me(ctx).Admin) return U.Msg(403, "Not allowed.");
            await using var c = await db.OpenAsync();
            return Results.Json(await c.QueryAsync("SELECT TOP 200 Id,Recipient,Subject,Status,Attempts,LastError,CreatedAt,SentAt FROM hd.OutboundMail ORDER BY Id DESC"));
        });

        // ---------------------------------------------------------------- users (delegated: IR owners and vendor coordinators manage their own people)
        api.MapGet("/users", async (HttpContext ctx, Db db) =>
        {
            var a = TicketApi.Me(ctx);
            if (!a.Supervisor && a.Role is not (Roles.IrOwner or Roles.VendorCoord)) return U.Msg(403, "Not allowed.");
            await using var c = await db.OpenAsync();
            var rows = await c.QueryAsync("""
                SELECT u.Id,u.UserName,u.Name,u.Email,u.Mobile,u.JobTitle,u.Role,u.Status,u.LastSignIn,u.CreatedAt,u.OnCall,u.LinkedCorporateUser,u.OrgId,o.Name AS Org,o.Type AS OrgType,
                  STUFF((SELECT ','+CAST(SiteId AS VARCHAR(10)) FROM hd.UserSites x WHERE x.UserId=u.Id FOR XML PATH('')),1,1,'') AS Sites,
                  CASE WHEN u.TokenKind='INVITE' AND u.TokenExpires>SYSUTCDATETIME() THEN 1 ELSE 0 END AS InvitePending
                FROM hd.Users u JOIN hd.Organisations o ON o.Id=u.OrgId WHERE (@all=1 OR u.OrgId=@org) ORDER BY o.Type,o.Name,u.Name
                """, new { all = a.Supervisor ? 1 : 0, org = a.OrgId });
            return Results.Json(rows);
        });
        api.MapPost("/users", async (HttpContext ctx, Db db, Notify notify, Settings settings, Auth auth) =>
        {
            var a = TicketApi.Me(ctx); var b = await U.Body(ctx); if (b == null) return U.Msg(400, "The request is not valid.");
            var id = U.Int(b["id"]); var role = U.Str(b["role"]); var orgId = a.Supervisor ? U.Int(b["orgId"]) ?? a.OrgId : a.OrgId;
            if (!Roles.CanGrant(a.Role).Contains(role)) return U.Msg(403, "You cannot give this role.");
            await using var c = await db.OpenAsync();
            var orgType = await c.ExecuteScalarAsync<string?>("SELECT Type FROM hd.Organisations WHERE Id=@orgId AND Status='ACTIVE'", new { orgId });
            if (orgType == null || Roles.All[role].Org != orgType) return U.Msg(400, "This role does not belong to that organisation.");
            var name = U.Clip(U.Str(b["name"]), 150); var email = U.Clip(U.Str(b["email"]), 200); var mobile = U.Clip(U.Str(b["mobile"]), 30);
            if (name.Length < 2) return U.Msg(400, "Enter the person's name.");
            if (email.Length > 0 && !U.ValidEmail(email)) return U.Msg(400, "The e-mail address is not valid.");
            if ((Roles.NeedsMfa(role) || id == null) && email.Length == 0) return U.Msg(400, "An e-mail address is needed (invitation, password reset and sign-in codes are sent there).");
            var status = U.StrOrNull(b["status"]); if (status is not ("ACTIVE" or "SUSPENDED" or "INACTIVE")) status = null;
            var sites = (b["sites"] as JsonArray)?.Select(x => U.Int(x)).OfType<int>().Distinct().ToArray() ?? [];
            if (sites.Length > 0 && await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.Sites WHERE Id IN @sites AND OrgId=@orgId", new { sites, orgId }) != sites.Length) return U.Msg(400, "A store does not belong to this organisation.");
            if (email.Length > 0 && await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.Users WHERE Email=@email AND Id<>ISNULL(@id,-1)", new { email, id }) > 0) return U.Msg(400, "This e-mail address is used by another account.");
            await using var tx = c.BeginTransaction();
            string? link = null;
            if (id is int existing)
            {
                var cur = await c.QuerySingleOrDefaultAsync<(int OrgId, string Role, string Status)>("SELECT OrgId,Role,Status FROM hd.Users WHERE Id=@existing", new { existing }, tx);
                if (cur.OrgId == 0 || (!a.Supervisor && cur.OrgId != a.OrgId) || !Roles.CanGrant(a.Role).Contains(cur.Role)) return U.Msg(403, "You cannot change this person.");
                if (existing == a.Id && (status is "SUSPENDED" or "INACTIVE" || role != cur.Role)) return U.Msg(400, "You cannot change your own role or switch yourself off.");
                await c.ExecuteAsync("UPDATE hd.Users SET Name=@name,Email=@email,Mobile=@mobile,JobTitle=@job,Role=@role,Status=CASE WHEN Status='INVITED' AND @status='ACTIVE' THEN 'INVITED' ELSE ISNULL(@status,Status) END,OnCall=CASE WHEN @spar=1 THEN @oncall ELSE OnCall END,LinkedCorporateUser=CASE WHEN @admin=1 THEN @corp ELSE LinkedCorporateUser END WHERE Id=@existing",
                    new { name, email = email.Length > 0 ? email : null, mobile, job = U.Clip(U.Str(b["jobTitle"]), 100), role, status, spar = a.Supervisor ? 1 : 0, oncall = U.Bool(b["onCall"]), admin = a.Admin ? 1 : 0, corp = U.Clip(U.StrOrNull(b["linkedCorporateUser"]), 60), existing }, tx);
                if (status is "SUSPENDED" or "INACTIVE") await c.ExecuteAsync("DELETE hd.Sessions WHERE UserId=@existing", new { existing }, tx);
                id = existing;
            }
            else
            {
                var user = U.Clip(U.Str(b["userName"]), 60).ToLowerInvariant();
                if (!System.Text.RegularExpressions.Regex.IsMatch(user, "^[a-z0-9][a-z0-9._-]{2,59}$")) return U.Msg(400, "User name: 3–60 letters, digits, dot, dash or underscore.");
                if (await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.Users WHERE UserName=@user", new { user }, tx) > 0) return U.Msg(400, "This user name is already used.");
                id = await c.ExecuteScalarAsync<int>("INSERT hd.Users(OrgId,UserName,Email,Name,Mobile,JobTitle,Role,Status,CreatedBy) VALUES(@orgId,@user,@email,@name,@mobile,@job,@role,'INVITED',@by); SELECT CAST(SCOPE_IDENTITY() AS INT)",
                    new { orgId, user, email, name, mobile, job = U.Clip(U.Str(b["jobTitle"]), 100), role, by = a.Id }, tx);
                var token = await Auth.IssueLinkAsync(c, tx, id.Value, "INVITE");
                link = settings.PublicUrl(ctx) + "/#/link/" + token;
                var brand = settings.Get("branding");
                await notify.QueueMailAsync(c, tx, email, "You are invited to the " + U.Str(brand["portalTitle"]), $"Hello {name},\n{a.Name} has created your account (user name: {user}). Open the link within 72 hours and choose your password.", link);
            }
            await c.ExecuteAsync("DELETE hd.UserSites WHERE UserId=@id", new { id }, tx);
            foreach (var site in sites) await c.ExecuteAsync("INSERT hd.UserSites(UserId,SiteId) VALUES(@id,@site)", new { id, site }, tx);
            await Notify.Audit(c, tx, a.Id, a.Ip, b["id"] == null ? "USER_INVITED" : "USER_CHANGED", "User", id, $"{name} – {role}{(status != null ? " – " + status : "")}");
            await tx.CommitAsync();
            auth.Forget(id.Value);
            // without e-mail set up, the person who invited gets the link once, to pass on safely
            return Results.Json(new { id, inviteLink = link != null && !settings.MailReady ? link : null, mailed = link != null && settings.MailReady });
        });
        api.MapPost("/users/{id:int}/invite", async (HttpContext ctx, int id, Db db, Notify notify, Settings settings) =>
        {
            var a = TicketApi.Me(ctx);
            await using var c = await db.OpenAsync();
            var u = await c.QuerySingleOrDefaultAsync<(int OrgId, string Role, string Name, string UserName, string? Email, string Status)>("SELECT OrgId,Role,Name,UserName,Email,Status FROM hd.Users WHERE Id=@id", new { id });
            if (u.OrgId == 0 || (!a.Supervisor && u.OrgId != a.OrgId) || !Roles.CanGrant(a.Role).Contains(u.Role)) return U.Msg(403, "You cannot do this for this person.");
            if (u.Status is "INACTIVE" or "SUSPENDED") return U.Msg(400, "Activate the account first.");
            var kind = u.Status == "INVITED" ? "INVITE" : "RESET";
            var token = await Auth.IssueLinkAsync(c, null, id, kind);
            var link = settings.PublicUrl(ctx) + "/#/link/" + token;
            if (!string.IsNullOrEmpty(u.Email)) await notify.QueueMailAsync(c, null, u.Email!, kind == "INVITE" ? "Your helpdesk invitation" : "Set a new helpdesk password", $"Hello {u.Name},\nOpen the link to choose your password (user name: {u.UserName}).", link);
            await Notify.Audit(c, null, a.Id, a.Ip, kind == "INVITE" ? "INVITE_SENT" : "RESET_LINK_SENT", "User", id, u.Name);
            return Results.Json(new { ok = true, link = settings.MailReady && !string.IsNullOrEmpty(u.Email) ? null : link, mailed = settings.MailReady && !string.IsNullOrEmpty(u.Email) });
        });
    }
}
