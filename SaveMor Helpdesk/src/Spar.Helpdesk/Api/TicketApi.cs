using System.Text.Json.Nodes;
using Dapper;
using Spar.Helpdesk.Data;

namespace Spar.Helpdesk.Api;

public static class TicketApi
{
    public static Actor Me(HttpContext ctx) => (Actor)ctx.Items["actor"]!;

    public static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/me", async (HttpContext ctx, Db db, Settings settings, Auth auth) =>
        {
            var a = Me(ctx);
            await using var c = await db.OpenAsync();
            var u = await c.QuerySingleAsync("SELECT u.Id,u.UserName,u.Name,u.Email,u.Mobile,u.JobTitle,u.Role,u.MustChange,u.PrivacyVersion,u.PrivacyAcceptedAt,u.NotifyEmail,u.LinkedCorporateUser,u.OnCall,o.Id AS OrgId,o.Name AS OrgName,o.Type AS OrgType,o.SupportPlan FROM hd.Users u JOIN hd.Organisations o ON o.Id=u.OrgId WHERE u.Id=@Id", new { a.Id });
            var sites = await SitesFor(c, a);
            var unread = await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.Notifications WHERE UserId=@Id AND ReadAt IS NULL", new { a.Id });
            var vendors = a.Spar ? await c.QueryAsync("SELECT Id,Name FROM hd.Organisations WHERE Type='VENDOR' AND Status='ACTIVE' ORDER BY Name") : [];
            var teams = a.Spar ? await c.QueryAsync("SELECT Id,Name,OrgId FROM hd.Teams WHERE Status='ACTIVE' ORDER BY Name") : [];
            // myPOS (vendor) coordinators assign their own people (SRS HD-05)
            var agents = a.Spar ? await c.QueryAsync("SELECT u.Id,u.Name FROM hd.Users u JOIN hd.Organisations o ON o.Id=u.OrgId WHERE o.Type='SPAR' AND u.Status='ACTIVE' ORDER BY u.Name")
                : a.Vendor ? await c.QueryAsync("SELECT Id,Name FROM hd.Users WHERE OrgId=@OrgId AND Status='ACTIVE' ORDER BY Name", new { a.OrgId }) : [];
            var b = settings.PublicBrand();
            var privacyVersion = U.Int(settings.Get("privacy")["version"]) ?? 1;
            var md = await MasterDataApi.AccessAsync(c, a);
            return Results.Json(new { livePollSeconds = Math.Clamp(settings.GeneralInt("livePollSeconds", 30), 20, 300), user = u, roleLabel = Roles.All[a.Role].Label, privacyVersion, sites, unread, vendors, teams, agents, brand = b, canGrant = Roles.CanGrant(a.Role), md });
        });

        api.MapPut("/me", async (HttpContext ctx, Db db) =>
        {
            var a = Me(ctx); var b = await U.Body(ctx) ?? new JsonObject();
            var name = U.Clip(U.Str(b["name"]), 150); if (name.Length < 2) return U.Msg(400, "Enter your name.");
            var email = U.Clip(U.Str(b["email"]), 200); if (email.Length > 0 && !U.ValidEmail(email)) return U.Msg(400, "The e-mail address is not valid.");
            await using var c = await db.OpenAsync();
            if (email.Length > 0 && await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.Users WHERE Email=@email AND Id<>@Id", new { email, a.Id }) > 0) return U.Msg(400, "This e-mail address is used by another account.");
            await c.ExecuteAsync("UPDATE hd.Users SET Name=@name,Email=@email,Mobile=@mobile,JobTitle=@job,NotifyEmail=@ne WHERE Id=@Id",
                new { name, email = email.Length > 0 ? email : null, mobile = U.Clip(U.Str(b["mobile"]), 30), job = U.Clip(U.Str(b["jobTitle"]), 100), ne = U.Bool(b["notifyEmail"]), a.Id });
            await Notify.Audit(c, null, a.Id, a.Ip, "PROFILE_UPDATED", "User", a.Id, "Own profile");
            ctx.RequestServices.GetRequiredService<Auth>().Forget(a.Id);
            return Results.Json(new { ok = true });
        });

        api.MapPost("/me/password", async (HttpContext ctx, Auth auth) =>
        {
            var a = Me(ctx); var b = await U.Body(ctx) ?? new JsonObject();
            ctx.Request.Cookies.TryGetValue(Auth.Cookie, out var keep);
            var err = await auth.SetPasswordAsync(a.Id, U.Str(b["current"]), U.Str(b["password"]), keep);
            return err == null ? Results.Json(new { ok = true }) : U.Msg(400, err);
        });

        api.MapGet("/catalogue", async (HttpContext ctx, Db db, Settings settings) =>
        {
            var a = Me(ctx);
            await using var c = await db.OpenAsync();
            var services = await c.QueryAsync("SELECT Id,Code,Name,Description,Icon,VendorEligible,Provider FROM hd.Services WHERE Status='ACTIVE' ORDER BY SortOrder,Name");
            var types = await c.QueryAsync("SELECT Id,ServiceId,Code,Name,Kind,DefaultSeverity,FormJson,ApprovalRequired,TargetHours FROM hd.RequestTypes WHERE Status='ACTIVE' ORDER BY SortOrder,Name");
            var sites = await SitesFor(c, a);
            var orgUsers = a.Spar ? await c.QueryAsync("SELECT u.Id,u.Name,u.OrgId FROM hd.Users u JOIN hd.Organisations o ON o.Id=u.OrgId WHERE o.Type='IR' AND u.Status='ACTIVE' ORDER BY u.Name") : [];
            var announcements = await c.QueryAsync("SELECT a.Id,a.Title,a.Body,a.Severity,a.StartsAt,a.EndsAt,s.Name AS Service FROM hd.Announcements a LEFT JOIN hd.Services s ON s.Id=a.ServiceId WHERE a.StartsAt<=DATEADD(DAY,7,SYSUTCDATETIME()) AND (a.EndsAt IS NULL OR a.EndsAt>SYSUTCDATETIME()) ORDER BY a.StartsAt DESC");
            return Results.Json(new { services, types, sites, orgUsers, announcements, workflow = settings.Get("workflow") });
        });

        api.MapPost("/suggest", async (HttpContext ctx, Assist assist) =>
        {
            var b = await U.Body(ctx);
            return Results.Json(await assist.SuggestAsync(Me(ctx), U.Clip(U.Str(b?["text"]), 4000), U.Int(b?["siteId"])));
        });

        // ---------------------------------------------------------------- tickets
        api.MapGet("/tickets", async (HttpContext ctx, Db db) =>
        {
            var a = Me(ctx); var q = ctx.Request.Query;
            var (scope, args) = Tickets.Scope(a);
            var p = new DynamicParameters(args); var where = new List<string> { scope };
            string Qs(string k) => q[k].ToString().Trim();
            switch (Qs("view"))
            {
                case "open": where.Add("t.Status IN ('NEW','IN_PROGRESS','PENDING_CUSTOMER','PENDING_VENDOR','PENDING_APPROVAL','PENDING_REVIEW','ACCEPTED','PENDING_SPAR','PENDING_MD','ON_HOLD')"); break;
                case "closed": where.Add("t.Status IN ('RESOLVED','CLOSED','CANCELLED','REJECTED')"); break;
                case "waiting": where.Add(a.Ir ? "(t.Status IN ('PENDING_CUSTOMER','RESOLVED') OR (t.Status='PENDING_APPROVAL' AND @isApprover=1))" : "t.Status='PENDING_CUSTOMER'"); p.Add("isApprover", a.Role is Roles.IrOwner or Roles.IrManager ? 1 : 0); break;
                case "unassigned": where.Add("t.AssigneeId IS NULL AND t.Status IN ('NEW','IN_PROGRESS')"); break;
                case "mine": where.Add(a.Vendor ? "t.VendorAssigneeId=@me AND t.VendorStatus IN ('ASSIGNED','ACCEPTED','WORKAROUND')" : "t.AssigneeId=@me AND t.Status IN ('NEW','IN_PROGRESS','PENDING_CUSTOMER','PENDING_VENDOR')"); p.Add("me", a.Id); break;
                case "team": where.Add("t.TeamId IN (SELECT TeamId FROM hd.TeamMembers WHERE UserId=@me) AND t.Status IN ('NEW','IN_PROGRESS','PENDING_CUSTOMER','PENDING_VENDOR')"); p.Add("me", a.Id); break;
                case "vendor": where.Add(a.Vendor ? "t.VendorStatus IN ('ASSIGNED','ACCEPTED','WORKAROUND')" : "t.Status='PENDING_VENDOR'"); break;
                case "breaching": where.Add("EXISTS(SELECT 1 FROM hd.TicketSla s WHERE s.TicketId=t.Id AND s.Stopped=0 AND s.RestoredAt IS NULL AND s.PausedSince IS NULL AND (" + (a.Vendor ? "s.Party='VENDOR' AND " : "") + "(s.RespondedAt IS NULL AND s.RespondDue<DATEADD(HOUR,2,SYSUTCDATETIME()) OR s.RestoreDue<DATEADD(HOUR,4,SYSUTCDATETIME()))))"); where.Add("t.Status NOT IN ('RESOLVED','CLOSED','CANCELLED')"); break;
                case "major": where.Add("t.IsMajor=1"); break;
            }
            if (Qs("status") is { Length: > 0 } st) { where.Add("t.Status=@st"); p.Add("st", st); }
            if (int.TryParse(Qs("priority"), out var pr)) { where.Add("t.Priority=@pr"); p.Add("pr", pr); }
            if (int.TryParse(Qs("service"), out var sv)) { where.Add("t.ServiceId=@sv"); p.Add("sv", sv); }
            if (int.TryParse(Qs("site"), out var si)) { where.Add("t.SiteId=@si"); p.Add("si", si); }
            if (int.TryParse(Qs("org"), out var og)) { where.Add("t.OrgId=@og"); p.Add("og", og); }
            if (int.TryParse(Qs("team"), out var tm)) { where.Add("t.TeamId=@tm"); p.Add("tm", tm); }
            if (DateTime.TryParse(Qs("from"), out var from)) { where.Add("t.CreatedAt>=@from"); p.Add("from", U.Utc(from.Date)); }
            if (DateTime.TryParse(Qs("to"), out var to)) { where.Add("t.CreatedAt<@to"); p.Add("to", U.Utc(to.Date.AddDays(1))); }
            if (Qs("ext") == "missing" && !a.Ir) where.Add("t.Provider='MYPOS' AND t.AcceptedAt IS NOT NULL AND ISNULL(t.VendorRef,'')='' AND t.ExtNoReason IS NULL");
            if (Qs("q") is { Length: > 0 } text) { where.Add("(t.Number LIKE @like OR t.Title LIKE @like OR t.VendorRef LIKE @like)"); p.Add("like", "%" + text.Replace("[", "[[]").Replace("%", "[%]") + "%"); }
            var vendorSla = a.Ir ? "NULL" : "(SELECT CASE WHEN s.RespondedAt IS NULL THEN s.RespondDue ELSE s.RestoreDue END FROM hd.TicketSla s WHERE s.TicketId=t.Id AND s.Party='VENDOR' AND s.Stopped=0 AND s.RestoredAt IS NULL)";
            await using var c = await db.OpenAsync();
            var rows = await c.QueryAsync($"""
                SELECT TOP 500 t.Id,t.Number,t.Kind,t.Provider,t.Source,t.Title,t.Priority,t.Status,t.Severity,t.CreatedAt,t.UpdatedAt,t.VendorStatus,t.VendorRef,t.IsMajor,t.CsatScore,
                  s.Name AS Site, o.Name AS Org, sv.Name AS Service, rt.Name AS RequestType, tm.Name AS Team, ag.Name AS Assignee, r.Name AS Reporter,
                  (SELECT CASE WHEN x.RespondedAt IS NULL THEN x.RespondDue ELSE x.RestoreDue END FROM hd.TicketSla x WHERE x.TicketId=t.Id AND x.Party='CUSTOMER' AND x.Stopped=0 AND x.RestoredAt IS NULL AND x.PausedSince IS NULL) AS Due,
                  {vendorSla} AS VendorDue
                FROM hd.Tickets t LEFT JOIN hd.Sites s ON s.Id=t.SiteId JOIN hd.Organisations o ON o.Id=t.OrgId JOIN hd.Services sv ON sv.Id=t.ServiceId
                LEFT JOIN hd.RequestTypes rt ON rt.Id=t.RequestTypeId LEFT JOIN hd.Teams tm ON tm.Id=t.TeamId LEFT JOIN hd.Users ag ON ag.Id=t.AssigneeId JOIN hd.Users r ON r.Id=t.ReporterId
                WHERE {string.Join(" AND ", where)} ORDER BY CASE WHEN t.Status IN ('RESOLVED','CLOSED','CANCELLED','REJECTED') THEN 1 ELSE 0 END, t.Priority, t.Id DESC
                """, p);
            return Results.Json(rows);
        });

        api.MapPost("/tickets", async (HttpContext ctx, Tickets tickets, Settings settings) =>
        {
            var b = await U.Body(ctx); if (b == null) return U.Msg(400, "The request is not valid.");
            var r = await tickets.CreateAsync(Me(ctx), b, settings.PublicUrl(ctx));
            return r.Status == 200 ? Results.Json(new { id = r.Id, number = r.Number }) : U.Msg(r.Status, r.Error!);
        });

        api.MapGet("/tickets/{id:int}", async (HttpContext ctx, int id, Db db, Tickets tickets) =>
        {
            var a = Me(ctx);
            await using var c = await db.OpenAsync();
            var (t, err) = await tickets.LoadVisibleAsync(c, a, id); if (t == null) return err!;
            var ch = Tickets.Channels(a);
            var info = await c.QuerySingleAsync("""
                SELECT s.Name AS Site, s.Code AS SiteCode, s.Phone AS SitePhone, s.Address AS SiteAddress, o.Name AS Org, o.SupportPlan, sv.Name AS Service, rt.Name AS RequestType, rt.FormJson AS Form,
                  tm.Name AS Team, ag.Name AS Assignee, r.Name AS Reporter, r.Mobile AS ReporterMobile, r.Email AS ReporterEmail, vo.Name AS Vendor, va.Name AS VendorAssignee, ap.Name AS Approver, rs.Name AS ResolvedByName,
                  (SELECT Number FROM hd.Tickets WHERE Id=@ParentId) AS ParentNumber, (SELECT Number FROM hd.Tickets WHERE Id=@DuplicateOfId) AS DuplicateOfNumber
                FROM hd.Tickets t LEFT JOIN hd.Sites s ON s.Id=t.SiteId JOIN hd.Organisations o ON o.Id=t.OrgId JOIN hd.Services sv ON sv.Id=t.ServiceId LEFT JOIN hd.RequestTypes rt ON rt.Id=t.RequestTypeId
                LEFT JOIN hd.Teams tm ON tm.Id=t.TeamId LEFT JOIN hd.Users ag ON ag.Id=t.AssigneeId JOIN hd.Users r ON r.Id=t.ReporterId LEFT JOIN hd.Organisations vo ON vo.Id=t.VendorOrgId
                LEFT JOIN hd.Users va ON va.Id=t.VendorAssigneeId LEFT JOIN hd.Users ap ON ap.Id=t.ApprovedBy LEFT JOIN hd.Users rs ON rs.Id=t.ResolvedBy WHERE t.Id=@Id
                """, new { t.Id, t.ParentId, t.DuplicateOfId });
            var messages = await c.QueryAsync("""
                SELECT m.Id,m.Channel,m.Kind,m.Body,m.CreatedAt,u.Name AS Author,o.Type AS AuthorOrg FROM hd.Messages m LEFT JOIN hd.Users u ON u.Id=m.AuthorId LEFT JOIN hd.Organisations o ON o.Id=u.OrgId
                WHERE m.TicketId=@Id AND m.Channel IN @ch ORDER BY m.Id
                """, new { t.Id, ch });
            var files = await c.QueryAsync("SELECT Id,MessageId,Channel,Name,Mime,Size,CreatedAt FROM hd.Attachments WHERE TicketId=@Id AND Channel IN @ch ORDER BY Id", new { t.Id, ch });
            var sla = await c.QueryAsync("SELECT Party,StartAt,AllHours,RespondDue,RestoreDue,FixDue,RespondedAt,RestoredAt,FixedAt,PausedSince,Breached,Stopped FROM hd.TicketSla WHERE TicketId=@Id AND (Party='CUSTOMER' OR @canVendor=1)", new { t.Id, canVendor = a.Ir ? 0 : 1 });
            var items = a.Ir || t.SiteId == null ? [] : await c.QueryAsync("SELECT Kind,Name,Model,Serial,Version,IpAddress,Notes FROM hd.SiteItems WHERE SiteId=@SiteId AND Status='ACTIVE' ORDER BY Kind,Name", new { t.SiteId });
            var children = t.IsMajor ? await c.QueryAsync("SELECT t.Id,t.Number,t.Status,s.Name AS Site FROM hd.Tickets t LEFT JOIN hd.Sites s ON s.Id=t.SiteId WHERE t.ParentId=@Id", new { t.Id }) : [];
            var view = new JsonObject
            {
                ["id"] = t.Id, ["number"] = t.Number, ["kind"] = t.Kind, ["provider"] = t.Provider, ["canReview"] = t.Status == "PENDING_REVIEW" && Tickets.Staff(a, t), ["staffOnTicket"] = Tickets.Staff(a, t), ["leadOnTicket"] = Tickets.Lead(a, t), ["title"] = t.Title, ["description"] = t.Description, ["form"] = t.FormJson is { } fj ? JsonNode.Parse(fj) : null,
                ["severity"] = t.Severity, ["priority"] = t.Priority, ["status"] = t.Status, ["statusLabel"] = Tickets.StatusLabel.GetValueOrDefault(t.Status, t.Status),
                ["serviceId"] = t.ServiceId, ["requestTypeId"] = t.RequestTypeId, ["siteId"] = t.SiteId, ["orgId"] = t.OrgId, ["teamId"] = t.TeamId, ["assigneeId"] = t.AssigneeId, ["reporterId"] = t.ReporterId,
                ["contactPhone"] = t.ContactPhone, ["source"] = t.Source, ["vendorOrgId"] = a.Ir ? null : t.VendorOrgId, ["vendorStatus"] = a.Ir ? null : t.VendorStatus, ["vendorRef"] = a.Ir ? null : t.VendorRef,
                ["vendorMayReply"] = t.VendorMayReply, ["isMajor"] = t.IsMajor, ["approvalStatus"] = t.ApprovalStatus, ["resolution"] = t.Resolution, ["resolutionCode"] = t.ResolutionCode,
                ["csatScore"] = t.CsatScore, ["csatComment"] = t.CsatComment, ["reopenCount"] = t.ReopenCount,
                ["createdAt"] = t.CreatedAt, ["updatedAt"] = t.UpdatedAt, ["firstResponseAt"] = t.FirstResponseAt, ["resolvedAt"] = t.ResolvedAt, ["closedAt"] = t.ClosedAt,
            };
            if (a.Ir) { ((IDictionary<string, object>)info).Remove("Vendor"); ((IDictionary<string, object>)info).Remove("VendorAssignee"); }
            // how the ticket came in, its myPOS number, decisions and collaborating groups: staff see all of it, the store what concerns it
            var extra = await c.QuerySingleAsync("""
                SELECT t.Source,t.SourceNote,t.RequesterName,t.ReceivedAt,t.RejectReasonCode,t.RejectReason,t.RejectedAt,t.AcceptedAt,t.EscalatedAt,lg.Name AS LoggedByName,ab.Name AS AcceptedByName,
                  CASE WHEN @staff=1 THEN t.RequesterEmail END AS RequesterEmail,CASE WHEN @staff=1 THEN t.OriginalNotes END AS OriginalNotes,
                  CASE WHEN @staff=1 THEN t.VendorRef END AS ExtNumber,CASE WHEN @staff=1 THEN t.ExtNoReason END AS ExtNoReason,CASE WHEN @staff=1 THEN t.ExtStatus END AS ExtStatus,CASE WHEN @staff=1 THEN t.ExtNotes END AS ExtNotes,CASE WHEN @staff=1 THEN t.ExtUpdatedAt END AS ExtUpdatedAt,CASE WHEN @staff=1 THEN er.Name END AS ExtRecordedByName
                FROM hd.Tickets t LEFT JOIN hd.Users lg ON lg.Id=t.LoggedBy LEFT JOIN hd.Users ab ON ab.Id=t.AcceptedBy LEFT JOIN hd.Users er ON er.Id=t.ExtRecordedBy WHERE t.Id=@Id
                """, new { t.Id, staff = a.Ir ? 0 : 1 });
            var decisions = a.Ir ? [] : await c.QueryAsync("SELECT d.Id,d.Kind,d.At,d.FromStatus,d.ToStatus,d.FromProvider,d.ToProvider,d.ReasonCode,d.Reason,d.SlaNote,u.Name AS ByName FROM hd.TicketDecisions d JOIN hd.Users u ON u.Id=d.ByUser WHERE d.TicketId=@Id ORDER BY d.Id", new { t.Id });
            var collab = a.Ir ? [] : await c.QueryAsync("SELECT tc.Id,tc.GroupCode,tc.Kind,tc.Reason,tc.Status,tc.AddedAt,tc.RespondedAt,tc.Response,u.Name AS AddedByName FROM hd.TicketCollaborators tc JOIN hd.Users u ON u.Id=tc.AddedBy WHERE tc.TicketId=@Id AND tc.Status<>'REMOVED' ORDER BY tc.Id", new { t.Id });
            var links = a.Ir ? [] : await c.QueryAsync("SELECT o.Id,o.Number,o.Title,o.Status FROM hd.TicketLinks l JOIN hd.Tickets o ON o.Id=l.OtherId WHERE l.TicketId=@Id", new { t.Id });
            return Results.Json(new { ticket = view, info, extra, decisions, collab, links, messages, files, sla, items, children, channels = ch, canWrite = ch.Where(x => Tickets.CanWrite(a, t, x)).ToArray() });
        });

        // a light check used when the live connection is down: no ticket content
        api.MapGet("/tickets/{id:int}/version", async (HttpContext ctx, int id, Db db, Tickets tickets) =>
        {
            await using var c = await db.OpenAsync();
            var (t, err) = await tickets.LoadVisibleAsync(c, Me(ctx), id); if (t == null) return err!;
            return Results.Json(new { updatedAt = t.UpdatedAt, status = t.Status });
        });

        api.MapPost("/tickets/{id:int}/messages", async (HttpContext ctx, int id, Tickets tickets, Settings settings) =>
        {
            var b = await U.Body(ctx); if (b == null) return U.Msg(400, "The request is not valid.");
            var r = await tickets.AddMessageAsync(Me(ctx), id, b, settings.PublicUrl(ctx));
            return r.Status == 200 ? Results.Json(new { ok = true }) : U.Msg(r.Status, r.Error!);
        });

        api.MapPost("/tickets/{id:int}/actions/{action}", async (HttpContext ctx, int id, string action, Tickets tickets, Settings settings) =>
        {
            var b = await U.Body(ctx) ?? new JsonObject();
            var r = await tickets.ActionAsync(Me(ctx), id, action, b, settings.PublicUrl(ctx));
            return r.Status == 200 ? Results.Json(new { ok = true }) : U.Msg(r.Status, r.Error!);
        });

        api.MapGet("/attachments/{id:int}", async (HttpContext ctx, int id, Db db, Tickets tickets) =>
        {
            var a = Me(ctx);
            await using var c = await db.OpenAsync();
            var f = await c.QuerySingleOrDefaultAsync<(int TicketId, string Channel, string Name, string Mime, byte[] Content)>("SELECT TicketId,Channel,Name,Mime,Content FROM hd.Attachments WHERE Id=@id", new { id });
            if (f.Content == null || !Tickets.Channels(a).Contains(f.Channel)) return Results.NotFound();
            var (t, _) = await tickets.LoadVisibleAsync(c, a, f.TicketId); if (t == null) return Results.NotFound();
            var inline = f.Mime.StartsWith("image/", StringComparison.Ordinal) || f.Mime == "application/pdf";
            return Results.File(f.Content, f.Mime, inline ? null : f.Name);
        });

        // ---------------------------------------------------------------- notifications
        api.MapGet("/notifications", async (HttpContext ctx, Db db) =>
        {
            await using var c = await db.OpenAsync();
            return Results.Json(await c.QueryAsync("SELECT TOP 50 Id,Title,Body,TicketId,CreatedAt,ReadAt FROM hd.Notifications WHERE UserId=@Id ORDER BY Id DESC", new { Me(ctx).Id }));
        });
        // opening a ticket reads this person's notifications for it, and only theirs
        api.MapPost("/notifications/read-ticket", async (HttpContext ctx, Db db) =>
        {
            var b = await U.Body(ctx); var me = Me(ctx).Id; var ticket = U.Int(b?["ticketId"]); if (ticket == null) return U.Msg(400, "The request is not valid.");
            await using var c = await db.OpenAsync();
            var n = await c.ExecuteAsync("UPDATE hd.Notifications SET ReadAt=SYSUTCDATETIME() WHERE UserId=@me AND TicketId=@ticket AND ReadAt IS NULL", new { me, ticket });
            if (n > 0) LiveHub.Signal([me]); // the person's other tabs and devices update their bell
            return Results.Json(new { read = n });
        });
        api.MapPost("/notifications/unread", async (HttpContext ctx, Db db) =>
        {
            var b = await U.Body(ctx); var me = Me(ctx).Id; var id = U.Int(b?["id"]); if (id == null) return U.Msg(400, "The request is not valid.");
            await using var c = await db.OpenAsync();
            await c.ExecuteAsync("UPDATE hd.Notifications SET ReadAt=NULL WHERE UserId=@me AND Id=@id", new { me, id });
            LiveHub.Signal([me]);
            return Results.Json(new { ok = true });
        });
        api.MapPost("/notifications/read", async (HttpContext ctx, Db db) =>
        {
            var b = await U.Body(ctx); var id = U.Int(b?["id"]);
            await using var c = await db.OpenAsync();
            await c.ExecuteAsync("UPDATE hd.Notifications SET ReadAt=SYSUTCDATETIME() WHERE UserId=@u AND ReadAt IS NULL AND (@id IS NULL OR Id=@id)", new { u = Me(ctx).Id, id });
            return Results.Json(new { ok = true });
        });

        // ---------------------------------------------------------------- knowledge
        // shown to readers: published and inside its publish / hide dates (SRS KC-02); pinned articles come first
        const string Live = "(k.Status='PUBLISHED' AND (k.PublishFrom IS NULL OR k.PublishFrom<=SYSUTCDATETIME()) AND (k.HideAfter IS NULL OR k.HideAfter>SYSUTCDATETIME()))";
        api.MapGet("/kb", async (HttpContext ctx, Db db) =>
        {
            var a = Me(ctx); var q = ctx.Request.Query["q"].ToString().Trim(); var manage = a.Spar && ctx.Request.Query["manage"] == "1";
            var aud = Audience(a);
            await using var c = await db.OpenAsync();
            var rows = await c.QueryAsync($"""
                SELECT TOP 300 k.Id,k.Number,k.Title,k.Audience,k.Status,k.Symptoms,k.Workaround,k.Keywords,k.Views,k.Helpful,k.NotHelpful,k.UpdatedAt,k.ReviewDate,k.Pinned,k.PublishFrom,k.HideAfter,s.Name AS Service,u.Name AS Author
                FROM hd.Knowledge k LEFT JOIN hd.Services s ON s.Id=k.ServiceId LEFT JOIN hd.Users u ON u.Id=k.AuthorId
                WHERE k.Audience IN @aud AND ({(manage ? "1=1" : a.Vendor ? $"({Live}) OR k.AuthorId=@me" : Live)})
                  AND (@q='' OR k.Title LIKE @like OR k.Keywords LIKE @like OR k.Symptoms LIKE @like OR k.Number LIKE @like)
                ORDER BY k.Pinned DESC, k.Views DESC, k.Title
                """, new { aud, q, like = "%" + q.Replace("[", "[[]").Replace("%", "[%]") + "%", me = a.Id });
            return Results.Json(rows);
        });
        api.MapGet("/kb/{id:int}", async (HttpContext ctx, int id, Db db) =>
        {
            var a = Me(ctx);
            await using var c = await db.OpenAsync();
            var k = await c.QuerySingleOrDefaultAsync("SELECT k.*,s.Name AS Service,u.Name AS Author FROM hd.Knowledge k LEFT JOIN hd.Services s ON s.Id=k.ServiceId LEFT JOIN hd.Users u ON u.Id=k.AuthorId WHERE k.Id=@id AND k.Audience IN @aud AND (" + Live + " OR @staff=1 OR k.AuthorId=@me)",
                new { id, aud = Audience(a), staff = a.Spar ? 1 : 0, me = a.Id });
            if (k == null) return Results.NotFound();
            await c.ExecuteAsync("UPDATE hd.Knowledge SET Views=Views+1 WHERE Id=@id", new { id });
            return Results.Json(k);
        });
        api.MapPost("/kb/{id:int}/feedback", async (HttpContext ctx, int id, Db db) =>
        {
            var b = await U.Body(ctx); var helpful = U.Bool(b?["helpful"]);
            await using var c = await db.OpenAsync();
            await c.ExecuteAsync(helpful ? "UPDATE hd.Knowledge SET Helpful=Helpful+1 WHERE Id=@id AND Audience IN @aud" : "UPDATE hd.Knowledge SET NotHelpful=NotHelpful+1 WHERE Id=@id AND Audience IN @aud", new { id, aud = Audience(Me(ctx)) });
            return Results.Json(new { ok = true });
        });
        // authoring: SPAR agents and supervisors; vendor coordinators and agents write drafts (public / partner) that SPAR approves
        api.MapPost("/kb", async (HttpContext ctx, Db db) =>
        {
            var a = Me(ctx); if (!a.Spar && !a.Vendor) return U.Msg(403, "You cannot write articles.");
            var b = await U.Body(ctx) ?? new JsonObject();
            var id = U.Int(b["id"]); var title = U.Clip(U.Str(b["title"]), 200);
            var audience = U.Str(b["audience"]); if (audience is not ("PUBLIC" or "PARTNER" or "INTERNAL")) audience = "PUBLIC";
            if (a.Vendor && audience == "INTERNAL") audience = "PARTNER";
            if (title.Length < 5) return U.Msg(400, "Give the article a clear title.");
            var status = U.Str(b["status"]); if (status is not ("DRAFT" or "REVIEW" or "PUBLISHED" or "RETIRED")) status = "DRAFT"; if (!(a.Supervisor || a.Role == Roles.Agent)) status = "REVIEW";
            if (a.Role == Roles.Agent && status == "PUBLISHED" && audience == "PUBLIC") status = "REVIEW"; // public articles are approved by a supervisor
            await using var c = await db.OpenAsync();
            var args = new { id, title, audience, svc = U.Int(b["serviceId"]), sy = U.Clip(U.Str(b["symptoms"]), 8000), cause = U.Clip(U.Str(b["cause"]), 8000), wa = U.Clip(U.Str(b["workaround"]), 8000), res = U.Clip(U.Str(b["resolution"]), 20000), kw = U.Clip(U.Str(b["keywords"]), 400), status, me = a.Id, appr = status == "PUBLISHED" ? a.Id : (int?)null, review = DateTime.TryParse(U.Str(b["reviewDate"]), out var rd) ? rd : (DateTime?)null,
                pinned = a.Spar && U.Bool(b["pinned"]), from = DateTime.TryParse(U.Str(b["publishFrom"]), null, System.Globalization.DateTimeStyles.AdjustToUniversal | System.Globalization.DateTimeStyles.AssumeUniversal, out var pf) ? pf : (DateTime?)null,
                hide = DateTime.TryParse(U.Str(b["hideAfter"]), null, System.Globalization.DateTimeStyles.AdjustToUniversal | System.Globalization.DateTimeStyles.AssumeUniversal, out var ha) ? ha : (DateTime?)null };
            if (args.from != null && args.hide != null && args.hide <= args.from) return U.Msg(400, "The hide date must be after the publish date.");
            if (id is int existing)
            {
                var owner = await c.ExecuteScalarAsync<int?>("SELECT AuthorId FROM hd.Knowledge WHERE Id=@existing", new { existing });
                if (!a.Spar && owner != a.Id) return U.Msg(403, "You can only change your own drafts.");
                await c.ExecuteAsync("UPDATE hd.Knowledge SET Title=@title,Audience=@audience,ServiceId=@svc,Symptoms=@sy,Cause=@cause,Workaround=@wa,Resolution=@res,Keywords=@kw,Status=@status,ApprovedBy=ISNULL(@appr,ApprovedBy),Version=Version+1,UpdatedAt=SYSUTCDATETIME(),ReviewDate=@review,Pinned=@pinned,PublishFrom=@from,HideAfter=@hide WHERE Id=@id", args);
            }
            else
            {
                var n = await c.ExecuteScalarAsync<int>("UPDATE hd.Counters SET V=V+1 OUTPUT inserted.V WHERE K='KB'");
                id = await c.ExecuteScalarAsync<int>("INSERT hd.Knowledge(Number,Title,Audience,ServiceId,Symptoms,Cause,Workaround,Resolution,Keywords,Status,AuthorId,ApprovedBy,UpdatedAt,ReviewDate,Pinned,PublishFrom,HideAfter) VALUES(@no,@title,@audience,@svc,@sy,@cause,@wa,@res,@kw,@status,@me,@appr,SYSUTCDATETIME(),@review,@pinned,@from,@hide); SELECT CAST(SCOPE_IDENTITY() AS INT)",
                    new { no = $"KB-{n:00000}", args.title, args.audience, args.svc, args.sy, args.cause, args.wa, args.res, args.kw, args.status, args.me, args.appr, args.review, args.pinned, args.from, args.hide });
            }
            await Notify.Audit(c, null, a.Id, a.Ip, "KB_SAVED", "Knowledge", id, $"{title} ({status}, {audience})");
            return Results.Json(new { id });
        });

        // ---------------------------------------------------------------- announcements and service status
        api.MapPost("/announcements", async (HttpContext ctx, Db db) =>
        {
            var a = Me(ctx); if (!a.Spar) return U.Msg(403, "Only SPAR IT can post announcements.");
            var b = await U.Body(ctx) ?? new JsonObject();
            var title = U.Clip(U.Str(b["title"]), 200); if (title.Length < 3) return U.Msg(400, "Enter a title.");
            var sev = U.Str(b["severity"]); if (sev is not ("INFO" or "MAINTENANCE" or "DEGRADED" or "OUTAGE")) sev = "INFO";
            var starts = DateTime.TryParse(U.Str(b["startsAt"]), out var st) ? U.Utc(st) : U.Now; var ends = DateTime.TryParse(U.Str(b["endsAt"]), out var en) ? U.Utc(en) : (DateTime?)null;
            await using var c = await db.OpenAsync();
            var id = await c.ExecuteScalarAsync<int>("INSERT hd.Announcements(Title,Body,Severity,ServiceId,StartsAt,EndsAt,CreatedBy,CreatedAt) VALUES(@title,@body,@sev,@svc,@starts,@ends,@me,SYSUTCDATETIME()); SELECT CAST(SCOPE_IDENTITY() AS INT)",
                new { title, body = U.Clip(U.Str(b["body"]), 2000), sev, svc = U.Int(b["serviceId"]), starts, ends, me = a.Id });
            await Notify.Audit(c, null, a.Id, a.Ip, "ANNOUNCEMENT", "Announcement", id, $"{sev}: {title}");
            return Results.Json(new { id });
        });
        api.MapPost("/announcements/{id:int}/end", async (HttpContext ctx, int id, Db db) =>
        {
            var a = Me(ctx); if (!a.Spar) return U.Msg(403, "Only SPAR IT can end announcements.");
            await using var c = await db.OpenAsync();
            await c.ExecuteAsync("UPDATE hd.Announcements SET EndsAt=SYSUTCDATETIME() WHERE Id=@id", new { id });
            return Results.Json(new { ok = true });
        });
    }

    public static string[] Audience(Actor a) => a.Spar ? ["PUBLIC", "PARTNER", "INTERNAL"] : a.Vendor ? ["PUBLIC", "PARTNER"] : ["PUBLIC"];

    /// <summary>Stores a person may raise tickets for (IR) or work with (SPAR: all).</summary>
    public static async Task<IEnumerable<dynamic>> SitesFor(Microsoft.Data.SqlClient.SqlConnection c, Actor a)
    {
        if (a.Spar || a.Vendor) return await c.QueryAsync("SELECT s.Id,s.Code,s.Name,s.OrgId,o.Name AS Org FROM hd.Sites s JOIN hd.Organisations o ON o.Id=s.OrgId WHERE s.Status='ACTIVE' ORDER BY o.Name,s.Name");
        if (!a.Ir) return [];
        return await c.QueryAsync("""
            SELECT s.Id,s.Code,s.Name,s.OrgId,o.Name AS Org FROM hd.Sites s JOIN hd.Organisations o ON o.Id=s.OrgId
            WHERE s.OrgId=@OrgId AND s.Status='ACTIVE' AND (@owner=1 OR NOT EXISTS(SELECT 1 FROM hd.UserSites WHERE UserId=@Id) OR s.Id IN (SELECT SiteId FROM hd.UserSites WHERE UserId=@Id)) ORDER BY s.Name
            """, new { a.OrgId, a.Id, owner = a.Role == Roles.IrOwner ? 1 : 0 });
    }
}
