using System.Text.Json;
using System.Text.Json.Nodes;
using Dapper;
using Microsoft.Data.SqlClient;

namespace Spar.Helpdesk.Data;

public sealed class TicketRow
{
    public int Id { get; set; } public string Number { get; set; } = ""; public string Kind { get; set; } = ""; public string Provider { get; set; } = "SPAR";
    public int OrgId { get; set; } public int? SiteId { get; set; } public int ServiceId { get; set; } public int? RequestTypeId { get; set; }
    public string Title { get; set; } = ""; public string Description { get; set; } = ""; public string? FormJson { get; set; }
    public string Severity { get; set; } = ""; public int Priority { get; set; } public string Status { get; set; } = "";
    public int ReporterId { get; set; } public string? ContactPhone { get; set; } public string Source { get; set; } = "";
    public int? TeamId { get; set; } public int? AssigneeId { get; set; }
    public int? VendorOrgId { get; set; } public int? VendorAssigneeId { get; set; } public string? VendorStatus { get; set; } public string? VendorRef { get; set; }
    public bool VendorMayReply { get; set; } public DateTime? VendorAssignedAt { get; set; }
    public int? ParentId { get; set; } public int? DuplicateOfId { get; set; } public bool IsMajor { get; set; }
    public string? ApprovalStatus { get; set; } public int? ApprovedBy { get; set; } public DateTime? ApprovedAt { get; set; }
    public string? Resolution { get; set; } public string? ResolutionCode { get; set; } public int? ResolvedBy { get; set; }
    public int? CsatScore { get; set; } public string? CsatComment { get; set; } public int ReopenCount { get; set; }
    public DateTime CreatedAt { get; set; } public DateTime UpdatedAt { get; set; } public DateTime? FirstResponseAt { get; set; } public DateTime? ResolvedAt { get; set; } public DateTime? ClosedAt { get; set; }
}

public sealed class SlaRow
{
    public int TicketId { get; set; } public string Party { get; set; } = ""; public DateTime StartAt { get; set; } public bool AllHours { get; set; }
    public int RespondMin { get; set; } public int RestoreMin { get; set; } public int? FixMin { get; set; }
    public DateTime RespondDue { get; set; } public DateTime RestoreDue { get; set; } public DateTime? FixDue { get; set; }
    public DateTime? RespondedAt { get; set; } public DateTime? RestoredAt { get; set; } public DateTime? FixedAt { get; set; }
    public int PausedMin { get; set; } public DateTime? PausedSince { get; set; } public int Warned { get; set; } public int Breached { get; set; } public bool Stopped { get; set; }
}

/// <summary>
/// Ticket lifecycle of the Partner Portal (ITIL 4 incident and service request practices) with three parties:
/// IR customer, SPAR IT (service integrator) and the retail-system vendor. Every read and write is checked here.
/// </summary>
public sealed partial class Tickets
{
    public static readonly string[] OpenStatuses = ["NEW", "IN_PROGRESS", "PENDING_CUSTOMER", "PENDING_VENDOR", "PENDING_APPROVAL", "PENDING_REVIEW", "ACCEPTED", "PENDING_SPAR", "PENDING_MD", "ON_HOLD"];
    public static readonly Dictionary<string, string> StatusLabel = new()
    {
        ["NEW"] = "New", ["IN_PROGRESS"] = "In progress", ["PENDING_CUSTOMER"] = "Waiting for your reply", ["PENDING_VENDOR"] = "With the vendor",
        ["PENDING_APPROVAL"] = "Waiting for approval", ["RESOLVED"] = "Resolved – please confirm", ["CLOSED"] = "Closed", ["CANCELLED"] = "Cancelled",
        ["PENDING_REVIEW"] = "Pending myPOS review", ["ACCEPTED"] = "Accepted by myPOS", ["REJECTED"] = "Rejected by myPOS", ["PENDING_SPAR"] = "Waiting for SPAR input", ["PENDING_MD"] = "Waiting for Master Data input", ["ON_HOLD"] = "On hold",
    };
    public static readonly Dictionary<string, int> SeverityPriority = new() { ["STORE"] = 1, ["PART"] = 2, ["SLOW"] = 3, ["REQ"] = 4 };
    /// <summary>SRS SLA-01 priority names: 1 Critical · 2 High · 3 Medium · 4 Low.</summary>
    public static string Prio(int p) => p switch { 1 => "Critical", 2 => "High", 3 => "Medium", _ => "Low" };
    /// <summary>Works on the ticket (SRS HD-04): the team of its provider – SPAR IT for SPAR, the myPOS organisation for myPOS. SPAR IT administrators always.</summary>
    public static bool Staff(Actor a, TicketRow t) => a.Admin || (a.Spar && t.Provider == "SPAR") || (a.Vendor && t.Provider == "MYPOS" && t.VendorOrgId == a.OrgId);
    /// <summary>Leads that team (assigns others, changes priority): SPAR IT supervisor, or the myPOS coordinator.</summary>
    public static bool Lead(Actor a, TicketRow t) => a.Admin || (a.Supervisor && t.Provider == "SPAR") || (a.Role == Roles.VendorCoord && t.Provider == "MYPOS" && t.VendorOrgId == a.OrgId);

    private readonly Db _db;
    private readonly BusinessClock _clock;
    private readonly Notify _notify;
    private readonly Settings _settings;
    private readonly IConfiguration _cfg;

    public Tickets(Db db, BusinessClock clock, Notify notify, Settings settings, IConfiguration cfg) { _db = db; _clock = clock; _notify = notify; _settings = settings; _cfg = cfg; }

    // ------------------------------------------------------------------ visibility
    /// <summary>SQL condition on alias t limiting tickets to what the person may see (tenant isolation).</summary>
    public static (string Sql, object Args) Scope(Actor a) => a.Role switch
    {
        _ when a.Admin => ("1=1", new { }),
        _ when a.Spar => ("1=1", new { }), // SPAR oversees everything, myPOS tickets included (the myPOS team works those)
        _ when a.Md => ("EXISTS(SELECT 1 FROM hd.TicketCollaborators tc WHERE tc.TicketId=t.Id AND tc.GroupCode='MD' AND tc.Status<>'REMOVED')", new { }), // Master Data: only tickets its group was added to
        Roles.IrOwner => ("t.OrgId=@scopeOrg", new { scopeOrg = a.OrgId }),
        Roles.IrManager => ("t.OrgId=@scopeOrg AND (t.ReporterId=@scopeUser OR NOT EXISTS(SELECT 1 FROM hd.UserSites x WHERE x.UserId=@scopeUser) OR t.SiteId IN (SELECT SiteId FROM hd.UserSites WHERE UserId=@scopeUser))", new { scopeOrg = a.OrgId, scopeUser = a.Id }),
        Roles.IrStaff => ("t.OrgId=@scopeOrg AND t.ReporterId=@scopeUser", new { scopeOrg = a.OrgId, scopeUser = a.Id }),
        Roles.VendorCoord => ("(t.VendorOrgId=@scopeOrg OR EXISTS(SELECT 1 FROM hd.TicketDecisions d WHERE d.TicketId=t.Id AND d.FromOrgId=@scopeOrg))", new { scopeOrg = a.OrgId }), // also what it transferred on: read only
        Roles.VendorAgent => ("((t.VendorOrgId=@scopeOrg AND (t.VendorAssigneeId IS NULL OR t.VendorAssigneeId=@scopeUser)) OR EXISTS(SELECT 1 FROM hd.TicketDecisions d WHERE d.TicketId=t.Id AND d.ByUser=@scopeUser))", new { scopeOrg = a.OrgId, scopeUser = a.Id }),
        _ => ("1=0", new { }),
    };

    public static bool CanSee(Actor a, TicketRow t, IReadOnlySet<int>? mySites = null) => a.Role switch
    {
        _ when a.Admin => true,
        _ when a.Spar => true,
        Roles.IrOwner => t.OrgId == a.OrgId,
        Roles.IrManager => t.OrgId == a.OrgId && (t.ReporterId == a.Id || mySites == null || mySites.Count == 0 || (t.SiteId is int s && mySites.Contains(s))),
        Roles.IrStaff => t.OrgId == a.OrgId && t.ReporterId == a.Id,
        Roles.VendorCoord => t.VendorOrgId == a.OrgId,
        Roles.VendorAgent => t.VendorOrgId == a.OrgId && (t.VendorAssigneeId == null || t.VendorAssigneeId == a.Id),
        _ => false,
    };

    /// <summary>Message channels a person may read (and, for writing, see CanWrite).</summary>
    public static string[] Channels(Actor a) => a.Spar ? ["PUBLIC", "PARTNER", "INTERNAL"] : a.Vendor ? ["PUBLIC", "PARTNER"] : a.Md ? ["PUBLIC", "PARTNER"] : ["PUBLIC"];
    public static bool CanWrite(Actor a, TicketRow t, string ch) => ch switch
    {
        "PUBLIC" => a.Spar || a.Ir || a.Md || (a.Vendor && (t.VendorMayReply || t.Provider == "MYPOS") && t.VendorOrgId == a.OrgId),
        "PARTNER" => a.Spar || a.Md || (a.Vendor && t.VendorOrgId == a.OrgId),
        "INTERNAL" => a.Spar,
        _ => false,
    };

    public async Task<HashSet<int>> MySitesAsync(SqlConnection c, int userId) => (await c.QueryAsync<int>("SELECT SiteId FROM hd.UserSites WHERE UserId=@userId", new { userId })).ToHashSet();

    public async Task<TicketRow?> LoadAsync(SqlConnection c, SqlTransaction? tx, int id) => await c.QuerySingleOrDefaultAsync<TicketRow>("SELECT * FROM hd.Tickets WHERE Id=@id", new { id }, tx);

    public async Task<(TicketRow? T, IResult? Err)> LoadVisibleAsync(SqlConnection c, Actor a, int id)
    {
        var t = await LoadAsync(c, null, id);
        if (t == null) return (null, U.Msg(404, "Ticket not found."));
        // the group or team must really be on this ticket: checked in the database on every request
        if (a.Md && await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.TicketCollaborators WHERE TicketId=@id AND GroupCode='MD' AND Status<>'REMOVED'", new { id }) > 0) return (t, null);
        if (a.Vendor && !CanSee(a, t) && await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.TicketDecisions WHERE TicketId=@tid AND (FromOrgId=@OrgId AND @coord=1 OR ByUser=@me)", new { tid = id, a.OrgId, me = a.Id, coord = a.Role == Roles.VendorCoord ? 1 : 0 }) > 0) return (t, null);
        if (!CanSee(a, t, a.Role == Roles.IrManager ? await MySitesAsync(c, a.Id) : null)) return (null, U.Msg(404, "Ticket not found."));
        return (t, null);
    }

    // ------------------------------------------------------------------ create
    public async Task<(int Status, string? Error, int Id, string Number)> CreateAsync(Actor a, JsonObject b, string link)
    {
        await _clock.RefreshAsync();
        await using var c = await _db.OpenAsync();
        // sent again from the app after a lost connection: the ticket already exists
        var clientRef = U.Clip(U.Str(b["clientRef"]), 40) is { Length: > 0 } cr ? cr : null;
        if (clientRef != null && await c.QuerySingleOrDefaultAsync<(int Id, string Number)>("SELECT Id,Number FROM hd.Tickets WHERE ClientRef=@clientRef", new { clientRef }) is { Id: > 0 } same) return (200, null, same.Id, same.Number);
        var rtId = U.Int(b["requestTypeId"]);
        var rt = await c.QuerySingleOrDefaultAsync<(int Id, int ServiceId, string Name, string Kind, string? DefaultSeverity, string? FormJson, bool ApprovalRequired, int? TargetHours, int? TeamId, string Status)>(
            "SELECT Id,ServiceId,Name,Kind,DefaultSeverity,FormJson,ApprovalRequired,TargetHours,TeamId,Status FROM hd.RequestTypes WHERE Id=@rtId", new { rtId = rtId ?? -1 });
        if (rt.Id == 0 || rt.Status != "ACTIVE") return (400, "Choose what the issue is about.", 0, "");
        var svc = await c.QuerySingleAsync<(int Id, string Name, int? DefaultTeamId, int? VendorOrgId, bool VendorEligible, string Provider)>("SELECT Id,Name,DefaultTeamId,VendorOrgId,VendorEligible,Provider FROM hd.Services WHERE Id=@ServiceId", new { rt.ServiceId });
        var mypos = svc.Provider == "MYPOS";
        if (mypos && svc.VendorOrgId == null) return (400, "myPOS support is not set up for this topic yet. Choose SPAR support or call SPAR IT.", 0, "");

        // organisation and store: IR users raise for their own stores; SPAR agents raise on behalf of a store (phone / walk-in)
        var siteId = U.Int(b["siteId"]);
        int orgId; int reporterId = a.Id;
        if (a.Ir)
        {
            orgId = a.OrgId;
            var sites = (await c.QueryAsync<int>("SELECT Id FROM hd.Sites WHERE OrgId=@orgId AND Status='ACTIVE'", new { orgId })).ToList();
            var mine = await MySitesAsync(c, a.Id);
            if (a.Role != Roles.IrOwner && mine.Count > 0) sites = sites.Where(mine.Contains).ToList();
            siteId ??= sites.Count == 1 ? sites[0] : null;
            if (siteId == null || !sites.Contains(siteId.Value)) return (400, "Choose your store.", 0, "");
        }
        else if (a.Spar || a.Vendor)
        {
            if (a.Vendor && (!mypos || svc.VendorOrgId != a.OrgId)) return (403, "myPOS users log tickets for myPOS topics.", 0, "");
            if (siteId == null) return (400, "Choose the store.", 0, "");
            var site = await c.QuerySingleOrDefaultAsync<(int Id, int OrgId)>("SELECT Id,OrgId FROM hd.Sites WHERE Id=@siteId AND Status='ACTIVE'", new { siteId });
            if (site.Id == 0) return (400, "Choose the store.", 0, "");
            orgId = site.OrgId;
            if (U.Int(b["onBehalfOf"]) is int ob && await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.Users WHERE Id=@ob AND OrgId=@orgId AND Status='ACTIVE'", new { ob, orgId }) > 0) reporterId = ob;
        }
        else return (403, "You cannot raise tickets for stores.", 0, "");
        // logged by staff for a partner who called, sent a message or came in
        var logged = !a.Ir; var source = "PORTAL"; var sourceNote = ""; var requester = ""; var requesterEmail = ""; var original = ""; DateTime? receivedAt = null;
        if (logged)
        {
            source = U.Clip(U.StrOrNull(b["source"]) ?? "PHONE", 10).ToUpperInvariant();
            if (!ReasonValid("requestMethods", source) || source == "PORTAL") return (400, "Choose how the request was received.", 0, "");
            sourceNote = U.Clip(U.Str(b["sourceNote"]), 200); if (source == "OTHER" && sourceNote.Length < 3) return (400, "Say how the request was received.", 0, "");
            requester = U.Clip(U.Str(b["requesterName"]), 150); if (reporterId == a.Id && requester.Length < 2) return (400, "Enter the name of the person who asked.", 0, "");
            requesterEmail = U.Clip(U.Str(b["requesterEmail"]), 200); if (requesterEmail.Length > 0 && !U.ValidEmail(requesterEmail)) return (400, "The e-mail address is not valid.", 0, "");
            original = U.Clip(U.Str(b["originalNotes"]), 8000);
            receivedAt = DateTime.TryParse(U.Str(b["receivedAt"]), System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.AssumeLocal, out var ra) ? U.Utc(ra) : U.Now;
        }

        var title = U.Clip(U.Str(b["title"]), 200); var desc = U.Clip(U.Str(b["description"]), 20000);
        if (title.Length < 3) return (400, "Enter a short title.", 0, "");
        if (desc.Length < 3) return (400, "Describe what happened.", 0, "");
        // request form answers (validated against the request type's form)
        var form = new JsonObject();
        if (!string.IsNullOrEmpty(rt.FormJson) && JsonNode.Parse(rt.FormJson) is JsonArray fields)
        {
            var given = b["form"] as JsonObject; var missing = new List<string>();
            foreach (var f in fields.OfType<JsonObject>())
            {
                var k = U.Str(f["k"]); var v = U.Clip(U.Str(given?[k]), 500);
                if (v.Length > 0) form[k] = v; else if (U.Bool(f["req"])) missing.Add(U.Str(f["l"]));
            }
            if (missing.Count > 0) return (400, "Please fill in: " + string.Join(", ", missing) + ".", 0, "");
        }
        var severity = U.Str(b["severity"]); if (!SeverityPriority.ContainsKey(severity)) severity = rt.DefaultSeverity ?? "SLOW";
        if (rt.Kind == "REQUEST" && severity == "STORE") severity = "PART";
        var priority = SeverityPriority[severity];
        if (U.Int(b["priority"]) is int chosen && chosen is >= 1 and <= 4) priority = chosen; // SRS HD-01: the store chooses Low / Medium / High / Critical
        var phone = U.Clip(U.Str(b["contactPhone"]), 40);
        if (phone.Count(char.IsDigit) < 7) return (400, priority == 1 ? "For an urgent problem, enter a phone number SPAR IT can call back on." : "Enter a call-back number (at least 7 digits) so SPAR IT can reach you.", 0, "");
        var needsApproval = rt.ApprovalRequired && a.Role is Roles.IrStaff or Roles.IrManager;
        var now = U.Now;

        await using var tx = c.BeginTransaction();
        // SRS HD-03: TK-yyyy-nnnnnnn, counted per year; the number never changes, also not after a transfer
        var counter = "TICKET" + now.Year;
        await c.ExecuteAsync("IF NOT EXISTS(SELECT 1 FROM hd.Counters WITH (UPDLOCK,HOLDLOCK) WHERE K=@counter) INSERT hd.Counters(K,V) VALUES(@counter,0)", new { counter }, tx);
        var seq = await c.ExecuteScalarAsync<int>("UPDATE hd.Counters SET V=V+1 OUTPUT inserted.V WHERE K=@counter", new { counter }, tx);
        var number = $"TK-{now.Year}-{seq:0000000}";
        var teamId = mypos ? null : rt.TeamId ?? svc.DefaultTeamId;
        var id = await c.ExecuteScalarAsync<int>("""
            INSERT hd.Tickets(Number,Kind,OrgId,SiteId,ServiceId,RequestTypeId,Title,Description,FormJson,Severity,Priority,Status,ReporterId,ContactPhone,Source,TeamId,ApprovalStatus,CreatedAt,UpdatedAt,Provider,VendorOrgId,ClientRef)
            VALUES(@number,@kind,@orgId,@siteId,@svcId,@rtId,@title,@desc,@form,@severity,@priority,@status,@reporterId,@phone,@source,@teamId,@appr,@now,@now,@provider,@vendorOrg,@clientRef);
            UPDATE hd.Tickets SET LoggedBy=@loggedBy,RequesterName=@reqName,RequesterEmail=@reqMail,ReceivedAt=@receivedAt,SourceNote=@srcNote,OriginalNotes=@original WHERE Id=SCOPE_IDENTITY();
            SELECT CAST(SCOPE_IDENTITY() AS INT)
            """, new { clientRef, loggedBy = logged ? a.Id : (int?)null, reqName = requester.Length > 0 ? requester : null, reqMail = requesterEmail.Length > 0 ? requesterEmail : null, receivedAt, srcNote = sourceNote.Length > 0 ? sourceNote : null, original = original.Length > 0 ? original : null, number, kind = rt.Kind, orgId, siteId, svcId = svc.Id, rtId, title, desc, form = form.Count > 0 ? form.ToJsonString() : null, severity, priority,
                status = needsApproval ? "PENDING_APPROVAL" : mypos ? "PENDING_REVIEW" : "NEW", reporterId, phone, source, teamId, appr = needsApproval ? "PENDING" : null, now, provider = svc.Provider, vendorOrg = mypos ? svc.VendorOrgId : null }, tx);
        await Event(c, tx, id, a.Id, "PUBLIC", $"Ticket {number} raised for {(mypos ? "myPOS" : "SPAR")} support: {rt.Name}, priority {Prio(priority)}" + (logged ? $" (logged on behalf of the partner by {a.Name}; received by {ReasonLabel("requestMethods", source)})" : "") + ".");
        await Notify.Audit(c, tx, a.Id, a.Ip, "TICKET_CREATED", "Ticket", id, $"{number} {title}");
        var t = (await LoadAsync(c, tx, id))!;
        if (mypos && !needsApproval) await Decision(c, tx, id, "SUBMITTED", a, "", "PENDING_REVIEW", null, "MYPOS", null, null);
        await SaveFilesAsync(c, tx, a, t, null, "PUBLIC", b["files"] as JsonArray);

        if (needsApproval)
        {
            var owners = await c.QueryAsync<int>("SELECT Id FROM hd.Users WHERE OrgId=@orgId AND Role='IR_OWNER' AND Status='ACTIVE'", new { orgId }, tx);
            await _notify.ToUsersAsync(c, tx, owners, $"Approval needed: {number}", $"{a.Name} asks for '{rt.Name}': {title}. Approve or reject it in the helpdesk.", id, link + "/#/ticket/" + id);
        }
        else await StartAsync(c, tx, t, a, link);
        await tx.CommitAsync();
        return (200, null, id, number);
    }

    /// <summary>After creation (or approval): customer SLA, routing (out-of-hours P1/P2 to the vendor), notifications, major-incident check.</summary>
    private async Task StartAsync(SqlConnection c, SqlTransaction tx, TicketRow t, Actor a, string link)
    {
        var now = U.Now;
        var plan = await c.ExecuteScalarAsync<string>("SELECT SupportPlan FROM hd.Organisations WHERE Id=@OrgId", new { t.OrgId }, tx) ?? "STANDARD";
        var pol = await Policy(c, tx, "CUSTOMER", plan, t.Priority);
        int? target = null;
        if (t.Kind == "REQUEST" && t.RequestTypeId != null) target = await c.ExecuteScalarAsync<int?>("SELECT TargetHours FROM hd.RequestTypes WHERE Id=@RequestTypeId", new { t.RequestTypeId }, tx);
        await StartSlaAsync(c, tx, t.Id, "CUSTOMER", now, pol.RespondMin, target is int h ? h * 60 : pol.RestoreMin, null, t.Kind == "REQUEST" ? false : pol.AllHours);

        var svc = await c.QuerySingleAsync<(string Name, int? VendorOrgId, bool VendorEligible)>("SELECT Name,VendorOrgId,VendorEligible FROM hd.Services WHERE Id=@ServiceId", new { t.ServiceId }, tx);
        var site = t.SiteId == null ? "" : await c.ExecuteScalarAsync<string>("SELECT Name FROM hd.Sites WHERE Id=@SiteId", new { t.SiteId }, tx) ?? "";
        var label = $"{t.Number} {Prio(t.Priority)} – {site}: {t.Title}";
        var url = link + "/#/ticket/" + t.Id;
        // reporter confirmation
        await _notify.ToUsersAsync(c, tx, [t.ReporterId], $"We received your ticket {t.Number}", $"{t.Title}\nPriority {Prio(t.Priority)}. We will respond by {U.Local((await Sla(c, tx, t.Id, "CUSTOMER"))!.RespondDue):dd MMM HH:mm}.", t.Id, url);
        // the provider's people: myPOS staff for myPOS tickets, otherwise the SPAR IT team
        var team = await WatchersAsync(c, tx, t);
        // a team without members (e.g. just after setup) must not leave a new ticket unnoticed: tell all SPAR IT staff
        if (!team.Any() && t.Provider == "SPAR") team = await c.QueryAsync<int>("SELECT Id FROM hd.Users WHERE Role IN ('SPAR_AGENT','SPAR_SUPERVISOR','SPAR_ADMIN') AND Status='ACTIVE'", transaction: tx);
        await _notify.ToUsersAsync(c, tx, team, "New ticket " + label, t.Description.Length > 400 ? t.Description[..400] + "…" : t.Description, t.Id, url);
        if (t.Priority == 1) await OnCallAsync(c, tx, "URGENT " + label, "The store reports it cannot trade. Call back: " + (t.ContactPhone ?? "-"), t.Id, url);

        // out of hours: P1/P2 POS / back-office incidents go straight to the vendor's 24 x 7 queue; SPAR on-call stays informed
        if (t.Provider == "SPAR" && t.Kind == "INCIDENT" && t.Priority <= 2 && svc.VendorEligible && svc.VendorOrgId is int vendorOrg && _settings.GeneralBool("vendorAfterHours") && !_clock.IsOpen(now))
        {
            await HandOffAsync(c, tx, t, null, vendorOrg, "Raised outside SPAR IT service desk hours – routed directly to the vendor's 24 x 7 support (priority " + Prio(t.Priority) + ").", url);
            await OnCallAsync(c, tx, "After-hours ticket sent to the vendor: " + label, "SPAR IT stays accountable. Follow it in the helpdesk.", t.Id, url);
        }
        // major incident: the same service at several stores in a short time
        var window = _settings.GeneralInt("majorWindowMin", 30); var threshold = _settings.GeneralInt("majorThreshold", 3);
        var sites = await c.ExecuteScalarAsync<int>("SELECT COUNT(DISTINCT SiteId) FROM hd.Tickets WHERE ServiceId=@ServiceId AND Kind='INCIDENT' AND Status IN ('NEW','IN_PROGRESS','PENDING_VENDOR','PENDING_CUSTOMER') AND CreatedAt>=DATEADD(MINUTE,-@window,SYSUTCDATETIME())", new { t.ServiceId, window }, tx);
        if (t.Kind == "INCIDENT" && sites >= threshold && sites == threshold)
        {
            var sups = await c.QueryAsync<int>("SELECT Id FROM hd.Users WHERE Role IN ('SPAR_SUPERVISOR','SPAR_ADMIN') AND Status='ACTIVE'", transaction: tx);
            await _notify.ToUsersAsync(c, tx, sups, $"Possible major incident: {svc.Name}", $"{sites} stores reported {svc.Name} problems within {window} minutes. Check the queue and open a major incident if they share one cause.", t.Id, url);
            await Notify.Audit(c, tx, null, null, "MAJOR_INCIDENT_SUSPECTED", "Service", t.ServiceId, $"{sites} stores within {window} min");
        }
    }

    private async Task OnCallAsync(SqlConnection c, SqlTransaction tx, string title, string body, int ticketId, string url)
    {
        var oncall = await c.QueryAsync<int>("SELECT Id FROM hd.Users WHERE OnCall=1 AND Status='ACTIVE'", transaction: tx);
        await _notify.ToUsersAsync(c, tx, oncall, title, body, ticketId, url);
        foreach (var mail in U.Str(_settings.Get("general")["onCallEmails"]).Split([',', ';', ' '], StringSplitOptions.RemoveEmptyEntries).Where(U.ValidEmail))
            await _notify.QueueMailAsync(c, tx, mail, title, body, url);
    }

    // ------------------------------------------------------------------ SLA
    public static async Task<(int RespondMin, int RestoreMin, int? FixMin, bool AllHours)> Policy(SqlConnection c, SqlTransaction? tx, string party, string plan, int priority)
    {
        var p = await c.QuerySingleOrDefaultAsync<(int RespondMin, int RestoreMin, int? FixMin, bool AllHours)>(
            "SELECT TOP 1 RespondMin,RestoreMin,FixMin,AllHours FROM hd.SlaPolicies WHERE Party=@party AND Priority=@priority ORDER BY CASE WHEN SupportPlan=@plan THEN 0 ELSE 1 END", new { party, plan, priority }, tx);
        return p.RespondMin == 0 ? (240, 1800, null, false) : p;
    }

    private async Task StartSlaAsync(SqlConnection c, SqlTransaction tx, int ticketId, string party, DateTime start, int resp, int rest, int? fix, bool all)
    {
        await c.ExecuteAsync("DELETE hd.TicketSla WHERE TicketId=@ticketId AND Party=@party", new { ticketId, party }, tx);
        await c.ExecuteAsync("""
            INSERT hd.TicketSla(TicketId,Party,StartAt,AllHours,RespondMin,RestoreMin,FixMin,RespondDue,RestoreDue,FixDue) VALUES(@ticketId,@party,@start,@all,@resp,@rest,@fix,@rd,@sd,@fd)
            """, new { ticketId, party, start, all, resp, rest, fix, rd = _clock.Add(start, resp, all), sd = _clock.Add(start, rest, all), fd = fix is int f ? _clock.Add(start, f, all) : (DateTime?)null }, tx);
    }

    public static Task<SlaRow?> Sla(SqlConnection c, SqlTransaction? tx, int ticketId, string party) =>
        c.QuerySingleOrDefaultAsync<SlaRow>("SELECT * FROM hd.TicketSla WHERE TicketId=@ticketId AND Party=@party", new { ticketId, party }, tx)!;

    private static Task Mark(SqlConnection c, SqlTransaction tx, int ticketId, string party, string field) =>
        c.ExecuteAsync($"UPDATE hd.TicketSla SET {field}=ISNULL({field},SYSUTCDATETIME()) WHERE TicketId=@ticketId AND Party=@party AND Stopped=0", new { ticketId, party }, tx);

    private async Task PauseAsync(SqlConnection c, SqlTransaction tx, int ticketId, bool pause)
    {
        var s = await Sla(c, tx, ticketId, "CUSTOMER"); if (s == null || s.Stopped) return;
        if (pause && s.PausedSince == null) { await c.ExecuteAsync("UPDATE hd.TicketSla SET PausedSince=SYSUTCDATETIME() WHERE TicketId=@ticketId AND Party='CUSTOMER'", new { ticketId }, tx); return; }
        if (!pause && s.PausedSince is DateTime since)
        {
            var paused = s.PausedMin + _clock.Between(since, U.Now, s.AllHours);
            await c.ExecuteAsync("UPDATE hd.TicketSla SET PausedSince=NULL,PausedMin=@paused,RespondDue=@rd,RestoreDue=@sd WHERE TicketId=@ticketId AND Party='CUSTOMER'",
                new { ticketId, paused, rd = _clock.Add(s.StartAt, s.RespondMin + paused, s.AllHours), sd = _clock.Add(s.StartAt, s.RestoreMin + paused, s.AllHours) }, tx);
        }
    }

    // ------------------------------------------------------------------ messages and files
    public static Task Event(SqlConnection c, SqlTransaction? tx, int ticketId, int? authorId, string channel, string text) =>
        c.ExecuteAsync("INSERT hd.Messages(TicketId,Channel,AuthorId,Kind,Body,CreatedAt) VALUES(@ticketId,@channel,@authorId,'SYSTEM',@text,SYSUTCDATETIME())", new { ticketId, channel, authorId, text }, tx);

    private static readonly Dictionary<string, string> Allowed = new(StringComparer.OrdinalIgnoreCase)
    {
        [".png"] = "image/png", [".jpg"] = "image/jpeg", [".jpeg"] = "image/jpeg", [".gif"] = "image/gif", [".webp"] = "image/webp", [".pdf"] = "application/pdf",
        [".txt"] = "text/plain", [".log"] = "text/plain", [".csv"] = "text/csv",
        [".docx"] = "application/vnd.openxmlformats-officedocument.wordprocessingml.document", [".xlsx"] = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        [".pptx"] = "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    };
    private static bool Sniff(string ext, byte[] d)
    {
        bool S(params byte[] m) => d.Length >= m.Length && d.AsSpan(0, m.Length).SequenceEqual(m);
        return ext.ToLowerInvariant() switch
        {
            ".png" => S(0x89, 0x50, 0x4E, 0x47), ".jpg" or ".jpeg" => S(0xFF, 0xD8, 0xFF), ".gif" => S(0x47, 0x49, 0x46), ".webp" => S(0x52, 0x49, 0x46, 0x46),
            ".pdf" => S(0x25, 0x50, 0x44, 0x46), ".docx" or ".xlsx" or ".pptx" => S(0x50, 0x4B, 0x03, 0x04),
            ".txt" or ".log" or ".csv" => !d.Take(4096).Any(x => x == 0),
            _ => false,
        };
    }

    private async Task SaveFilesAsync(SqlConnection c, SqlTransaction tx, Actor a, TicketRow t, int? messageId, string channel, JsonArray? files)
    {
        if (files == null) return;
        var max = _cfg.GetValue("Files:MaxUploadMB", 10) * 1024 * 1024;
        foreach (var f in files.OfType<JsonObject>().Take(10))
        {
            var name = Path.GetFileName(U.Clip(U.Str(f["name"]), 200)); var ext = Path.GetExtension(name);
            if (!Allowed.TryGetValue(ext, out var mime)) throw new InvalidOperationException($"{name}: only pictures, PDF, text and Office files (without macros) can be attached.");
            var data = U.Str(f["data"]); var comma = data.IndexOf(','); if (comma >= 0) data = data[(comma + 1)..];
            byte[] bytes; try { bytes = Convert.FromBase64String(data); } catch (FormatException) { throw new InvalidOperationException(name + " could not be read."); }
            if (bytes.Length > max) throw new InvalidOperationException($"{name} is larger than {max / 1024 / 1024} MB.");
            if (!Sniff(ext, bytes)) throw new InvalidOperationException(name + " is not a valid " + ext + " file.");
            await c.ExecuteAsync("INSERT hd.Attachments(TicketId,MessageId,Channel,Name,Mime,Size,Content,UploadedBy,CreatedAt) VALUES(@Id,@messageId,@channel,@name,@mime,@size,@bytes,@by,SYSUTCDATETIME())",
                new { t.Id, messageId, channel, name, mime, size = bytes.Length, bytes, by = a.Id }, tx);
        }
    }

    public async Task<(int Status, string? Error)> AddMessageAsync(Actor a, int id, JsonObject b, string link)
    {
        await using var c = await _db.OpenAsync();
        var (t, err) = await LoadVisibleAsync(c, a, id); if (t == null) return (404, "Ticket not found.");
        var ch = U.Str(b["channel"]).ToUpperInvariant(); if (ch.Length == 0) ch = "PUBLIC";
        if (!CanWrite(a, t, ch)) return (403, ch == "PUBLIC" && a.Vendor ? "Write to SPAR IT on the partner channel; SPAR has not allowed direct replies to the store on this ticket." : "You cannot write on this channel.");
        var clientRef = U.Clip(U.Str(b["clientRef"]), 40) is { Length: > 0 } cr ? cr : null;
        if (clientRef != null && await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.Messages WHERE ClientRef=@clientRef", new { clientRef }) > 0) return (200, null); // sent again after a lost connection
        var body = U.Clip(U.Str(b["body"]), 20000);
        if (body.Length == 0 && (b["files"] as JsonArray)?.Count is null or 0) return (400, "Write a message or attach a file.");
        if (t.Status is "CLOSED" or "CANCELLED" && !Staff(a, t)) return (400, "This ticket is closed. Raise a new ticket if the problem came back.");
        await using var tx = c.BeginTransaction();
        try
        {
            var mid = await c.ExecuteScalarAsync<int>("INSERT hd.Messages(TicketId,Channel,AuthorId,Kind,Body,CreatedAt,ClientRef) VALUES(@Id,@ch,@aid,'COMMENT',@body,SYSUTCDATETIME(),@clientRef); SELECT CAST(SCOPE_IDENTITY() AS INT)",
                new { t.Id, ch, aid = a.Id, body = body.Length == 0 ? "(attachment)" : body, clientRef }, tx);
            await SaveFilesAsync(c, tx, a, t, mid, ch, b["files"] as JsonArray);
            var newStatus = t.Status;
            if (ch == "PUBLIC" && (a.Spar || a.Vendor))
            {
                if (t.FirstResponseAt == null) await c.ExecuteAsync("UPDATE hd.Tickets SET FirstResponseAt=SYSUTCDATETIME() WHERE Id=@Id", new { t.Id }, tx);
                await Mark(c, tx, t.Id, "CUSTOMER", "RespondedAt");
                if (t.Status == "NEW") newStatus = "IN_PROGRESS";
                if (U.Bool(b["waitForCustomer"]) && Staff(a, t)) { newStatus = "PENDING_CUSTOMER"; await PauseAsync(c, tx, t.Id, true); }
            }
            if (ch == "PARTNER" && a.Spar && t.Status == "PENDING_SPAR") newStatus = "IN_PROGRESS";
            if (a.Md && t.Status == "PENDING_MD") newStatus = "IN_PROGRESS";
            if (ch == "PUBLIC" && a.Ir && t.Status == "PENDING_CUSTOMER") { newStatus = t.VendorStatus is "ASSIGNED" or "ACCEPTED" ? "PENDING_VENDOR" : "IN_PROGRESS"; await PauseAsync(c, tx, t.Id, false); }
            await c.ExecuteAsync("UPDATE hd.Tickets SET Status=@newStatus,UpdatedAt=SYSUTCDATETIME() WHERE Id=@Id", new { newStatus, t.Id }, tx);
            // who hears about it
            var url = link + "/#/ticket/" + t.Id; var snippet = body.Length > 300 ? body[..300] + "…" : body;
            var recipients = new List<int>();
            if (ch == "PUBLIC" && !a.Ir) recipients.AddRange(await c.QueryAsync<int>("SELECT ReporterId FROM hd.Tickets WHERE Id=@Id", new { t.Id }, tx));
            if (a.Ir || a.Vendor || a.Md || (a.Spar && t.Provider == "MYPOS")) recipients.AddRange(await WatchersAsync(c, tx, t));
            if (!a.Md && !a.Ir) recipients.AddRange(await c.QueryAsync<int>("SELECT u.Id FROM hd.Users u WHERE u.Role IN ('MD_PROCESSOR','MD_APPROVER') AND u.Status='ACTIVE' AND EXISTS(SELECT 1 FROM hd.TicketCollaborators tc WHERE tc.TicketId=@Id AND tc.GroupCode='MD' AND tc.Status='ACTIVE')", new { t.Id }, tx));
            if (ch is "PARTNER" or "PUBLIC" && !a.Vendor && t.VendorOrgId is int vo && t.VendorStatus is not null and not "RETURNED") recipients.AddRange(await VendorWatchersAsync(c, tx, t, vo));
            recipients.Remove(a.Id);
            await _notify.ToUsersAsync(c, tx, recipients, $"{t.Number}: new message from {a.Name}", snippet, t.Id, url);
            await tx.CommitAsync();
            LiveHub.TicketChanged(t.Id);
            return (200, null);
        }
        catch (InvalidOperationException e) { await tx.RollbackAsync(); return (400, e.Message); }
    }

    /// <summary>Who follows a ticket on the support side: its assignee, else the myPOS staff (myPOS tickets) or the SPAR IT team.</summary>
    private static async Task<IEnumerable<int>> WatchersAsync(SqlConnection c, SqlTransaction tx, TicketRow t) =>
        t.AssigneeId is int x ? [x] : t.Provider == "MYPOS" && t.VendorOrgId is int vo ? await c.QueryAsync<int>("SELECT Id FROM hd.Users WHERE OrgId=@vo AND Status='ACTIVE' AND Role IN ('VENDOR_COORD','VENDOR_AGENT')", new { vo }, tx) : await SparWatchersAsync(c, tx, t);
    private static async Task<IEnumerable<int>> SparWatchersAsync(SqlConnection c, SqlTransaction tx, TicketRow t)
    {
        if (t.AssigneeId is int x) return [x];
        var team = t.TeamId is int tm ? (await c.QueryAsync<int>("SELECT m.UserId FROM hd.TeamMembers m JOIN hd.Users u ON u.Id=m.UserId WHERE m.TeamId=@tm AND u.Status='ACTIVE'", new { tm }, tx)).ToList() : [];
        // a team without active members must not swallow the ticket: SPAR supervisors pick it up
        return team.Count > 0 ? team : await c.QueryAsync<int>("SELECT Id FROM hd.Users WHERE Role='SPAR_SUPERVISOR' AND Status='ACTIVE'", transaction: tx);
    }
    private static async Task<IEnumerable<int>> VendorWatchersAsync(SqlConnection c, SqlTransaction tx, TicketRow t, int vendorOrg) =>
        t.VendorAssigneeId is int x ? [x] : await c.QueryAsync<int>("SELECT Id FROM hd.Users WHERE OrgId=@vendorOrg AND Status='ACTIVE' AND Role IN ('VENDOR_COORD','VENDOR_AGENT')", new { vendorOrg }, tx);

    // ------------------------------------------------------------------ hand-off to the vendor
    private async Task HandOffAsync(SqlConnection c, SqlTransaction tx, TicketRow t, Actor? by, int vendorOrg, string summary, string url)
    {
        var pol = await Policy(c, tx, "VENDOR", "STANDARD", t.Priority);
        await c.ExecuteAsync("UPDATE hd.Tickets SET VendorOrgId=@vendorOrg,VendorStatus='ASSIGNED',VendorAssigneeId=NULL,VendorAssignedAt=SYSUTCDATETIME(),Status='PENDING_VENDOR',UpdatedAt=SYSUTCDATETIME() WHERE Id=@Id", new { vendorOrg, t.Id }, tx);
        await StartSlaAsync(c, tx, t.Id, "VENDOR", U.Now, pol.RespondMin, pol.RestoreMin, pol.FixMin, pol.AllHours);
        await c.ExecuteAsync("INSERT hd.Messages(TicketId,Channel,AuthorId,Kind,Body,CreatedAt) VALUES(@Id,'PARTNER',@by,'COMMENT',@summary,SYSUTCDATETIME())", new { t.Id, by = by?.Id, summary = "Hand-off to vendor: " + summary }, tx);
        await Event(c, tx, t.Id, by?.Id, "PUBLIC", "Passed to our software support partner. SPAR IT keeps following your ticket.");
        var vname = await c.ExecuteScalarAsync<string>("SELECT Name FROM hd.Organisations WHERE Id=@vendorOrg", new { vendorOrg }, tx);
        await Notify.Audit(c, tx, by?.Id, by?.Ip, "HANDOFF_VENDOR", "Ticket", t.Id, $"{t.Number} to {vname}");
        var vendorUsers = await c.QueryAsync<int>("SELECT Id FROM hd.Users WHERE OrgId=@vendorOrg AND Status='ACTIVE' AND Role IN ('VENDOR_COORD','VENDOR_AGENT')", new { vendorOrg }, tx);
        await _notify.ToUsersAsync(c, tx, vendorUsers, $"New ticket for you: {t.Number} {Prio(t.Priority)}", $"{t.Title}\n\n{summary}\n\nAccept it within {pol.RespondMin} minutes.", t.Id, url);
    }

    // ------------------------------------------------------------------ actions
    public async Task<(int Status, string? Error)> ActionAsync(Actor a, int id, string action, JsonObject b, string link)
    {
        await _clock.RefreshAsync();
        await using var c = await _db.OpenAsync();
        var (t, _) = await LoadVisibleAsync(c, a, id); if (t == null) return (404, "Ticket not found.");
        var url = link + "/#/ticket/" + t.Id;
        var reason = U.Clip(U.Str(b["reason"] ?? b["text"]), 4000);
        await using var tx = c.BeginTransaction();
        async Task<(int, string?)> Done(string audit, string details) { await Notify.Audit(c, tx, a.Id, a.Ip, audit, "Ticket", t.Id, $"{t.Number}: {details}"); await c.ExecuteAsync("UPDATE hd.Tickets SET UpdatedAt=SYSUTCDATETIME() WHERE Id=@Id", new { t.Id }, tx); await tx.CommitAsync(); LiveHub.TicketChanged(t.Id); return (200, null); }
        bool Open() => OpenStatuses.Contains(t.Status);
        try
        {
            if (await WorkflowAsync(c, tx, a, t, action, b, reason, url) is { } handled) return handled;
            switch (action)
            {
                // ---------------- SPAR IT
                // SRS HD-05: agents take tickets; the team lead (supervisor / myPOS coordinator) assigns them to people of the same side
                case "take" when Staff(a, t):
                case "assign" when Staff(a, t):
                {
                    if (!Open()) return (400, "The ticket is not open.");
                    var team = action == "take" ? t.TeamId : U.Int(b["teamId"]) ?? t.TeamId; var who = action == "take" ? a.Id : U.Int(b["assigneeId"]);
                    if (action == "assign" && who != a.Id && !Lead(a, t)) return (403, "Only the team supervisor assigns tickets to others.");
                    if (t.Provider == "MYPOS") team = null;
                    if (who is int w && (t.Provider == "MYPOS"
                            ? await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.Users WHERE Id=@w AND OrgId=@VendorOrgId AND Status='ACTIVE'", new { w, t.VendorOrgId }, tx)
                            : await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.Users u JOIN hd.Organisations o ON o.Id=u.OrgId WHERE u.Id=@w AND o.Type='SPAR' AND u.Status='ACTIVE'", new { w }, tx)) == 0)
                        return (400, t.Provider == "MYPOS" ? "Choose a myPOS person." : "Choose a SPAR IT person.");
                    await c.ExecuteAsync("UPDATE hd.Tickets SET TeamId=@team,AssigneeId=@who,VendorAssigneeId=CASE WHEN Provider='MYPOS' THEN @who ELSE VendorAssigneeId END,Status=CASE WHEN Status IN ('NEW','ACCEPTED') THEN 'IN_PROGRESS' ELSE Status END,FirstResponseAt=ISNULL(FirstResponseAt,SYSUTCDATETIME()) WHERE Id=@Id", new { team, who, t.Id }, tx);
                    await Mark(c, tx, t.Id, "CUSTOMER", "RespondedAt");
                    var names = await c.QuerySingleAsync<(string? Team, string? Person)>("SELECT (SELECT Name FROM hd.Teams WHERE Id=@team),(SELECT Name FROM hd.Users WHERE Id=@who)", new { team, who }, tx);
                    await Event(c, tx, t.Id, a.Id, "INTERNAL", $"Assigned to {names.Team ?? "-"} / {names.Person ?? "unassigned"} by {a.Name}.");
                    if (who is int w2 && w2 != a.Id) await _notify.ToUsersAsync(c, tx, [w2], $"Assigned to you: {t.Number} {Prio(t.Priority)}", t.Title, t.Id, url);
                    return await Done("TICKET_ASSIGNED", $"{names.Team} / {names.Person}");
                }
                case "priority" when Lead(a, t): // SRS HD-08: supervisors change the priority, with a reason
                {
                    var p = U.Int(b["priority"]) ?? 0; if (p is < 1 or > 4) return (400, "Choose Critical, High, Medium or Low.");
                    if (reason.Length < 3) return (400, "Give the reason for changing the priority.");
                    if (p == t.Priority) return (400, "That is already the priority.");
                    var plan = await c.ExecuteScalarAsync<string>("SELECT SupportPlan FROM hd.Organisations WHERE Id=@OrgId", new { t.OrgId }, tx) ?? "STANDARD";
                    var pol = await Policy(c, tx, "CUSTOMER", plan, p); var s = await Sla(c, tx, t.Id, "CUSTOMER");
                    await c.ExecuteAsync("UPDATE hd.Tickets SET Priority=@p WHERE Id=@Id", new { p, t.Id }, tx);
                    if (s != null && !s.Stopped && t.Kind == "INCIDENT")
                        await c.ExecuteAsync("UPDATE hd.TicketSla SET RespondMin=@r,RestoreMin=@s,AllHours=@all,RespondDue=@rd,RestoreDue=@sd,Warned=0,Breached=0 WHERE TicketId=@Id AND Party='CUSTOMER'",
                            new { r = pol.RespondMin, s = pol.RestoreMin, all = pol.AllHours, rd = _clock.Add(s.StartAt, pol.RespondMin + s.PausedMin, pol.AllHours), sd = _clock.Add(s.StartAt, pol.RestoreMin + s.PausedMin, pol.AllHours), t.Id }, tx);
                    await Event(c, tx, t.Id, a.Id, "PUBLIC", $"Priority changed from {Prio(t.Priority)} to {Prio(p)}: {reason}");
                    return await Done("PRIORITY_CHANGED", $"{Prio(t.Priority)} -> {Prio(p)} ({reason})");
                }
                case "wait" when Staff(a, t):
                {
                    if (!Open()) return (400, "The ticket is not open.");
                    if (reason.Length < 3) return (400, "Write what you need from the store.");
                    await c.ExecuteAsync("INSERT hd.Messages(TicketId,Channel,AuthorId,Kind,Body,CreatedAt) VALUES(@Id,'PUBLIC',@aid,'COMMENT',@reason,SYSUTCDATETIME()); UPDATE hd.Tickets SET Status='PENDING_CUSTOMER',FirstResponseAt=ISNULL(FirstResponseAt,SYSUTCDATETIME()) WHERE Id=@Id", new { t.Id, aid = a.Id, reason }, tx);
                    await Mark(c, tx, t.Id, "CUSTOMER", "RespondedAt"); await PauseAsync(c, tx, t.Id, true);
                    await _notify.ToUsersAsync(c, tx, [t.ReporterId], $"{t.Number}: we need your reply", reason, t.Id, url);
                    return await Done("WAITING_FOR_CUSTOMER", reason);
                }
                case "handoff" when a.Spar && t.Provider == "SPAR":
                {
                    if (!Open()) return (400, "The ticket is not open.");
                    var vo = U.Int(b["vendorOrgId"]) ?? await c.ExecuteScalarAsync<int?>("SELECT VendorOrgId FROM hd.Services WHERE Id=@ServiceId", new { t.ServiceId }, tx);
                    if (vo == null || await c.ExecuteScalarAsync<string>("SELECT Type FROM hd.Organisations WHERE Id=@vo AND Status='ACTIVE'", new { vo }, tx) != "VENDOR") return (400, "Choose the vendor.");
                    if (reason.Length < 20) return (400, "Write a hand-off summary (what happened, what was tried, till / version) – at least a sentence.");
                    await Mark(c, tx, t.Id, "CUSTOMER", "RespondedAt");
                    await c.ExecuteAsync("UPDATE hd.Tickets SET FirstResponseAt=ISNULL(FirstResponseAt,SYSUTCDATETIME()),VendorMayReply=@vmr WHERE Id=@Id", new { t.Id, vmr = U.Bool(b["vendorMayReply"]) }, tx);
                    await HandOffAsync(c, tx, t, a, vo.Value, reason, url);
                    return await Done("HANDOFF_VENDOR", reason);
                }
                case "vendorReply" when a.Spar && t.Provider == "SPAR":
                {
                    var on = U.Bool(b["on"]);
                    await c.ExecuteAsync("UPDATE hd.Tickets SET VendorMayReply=@on WHERE Id=@Id", new { on, t.Id }, tx);
                    await Event(c, tx, t.Id, a.Id, "PARTNER", on ? $"{a.Name} allowed the vendor to reply to the store directly on this ticket." : $"{a.Name} withdrew direct vendor replies to the store.");
                    return await Done("VENDOR_REPLY_" + (on ? "ALLOWED" : "WITHDRAWN"), "");
                }
                case "resolve" when Staff(a, t):
                {
                    if (!Open()) return (400, "The ticket is not open.");
                    if (reason.Length < 5) return (400, "Write the resolution for the store.");
                    // myPOS: the number in its own system, or a recorded reason why there is none
                    if (t.Provider == "MYPOS" && string.IsNullOrWhiteSpace(t.VendorRef) && string.IsNullOrWhiteSpace(await c.ExecuteScalarAsync<string>("SELECT ExtNoReason FROM hd.Tickets WHERE Id=@Id", new { t.Id }, tx))) return (400, "Enter the myPOS ticket number, or the reason there is none, before resolving.");
                    var code = U.Clip(U.StrOrNull(b["code"]) ?? "FIXED", 30);
                    await c.ExecuteAsync("UPDATE hd.Tickets SET Status='RESOLVED',Resolution=@reason,ResolutionCode=@code,ResolvedBy=@aid,ResolvedAt=SYSUTCDATETIME(),FirstResponseAt=ISNULL(FirstResponseAt,SYSUTCDATETIME()) WHERE Id=@Id", new { reason, code, aid = a.Id, t.Id }, tx);
                    await PauseAsync(c, tx, t.Id, false);
                    await Mark(c, tx, t.Id, "CUSTOMER", "RespondedAt"); await Mark(c, tx, t.Id, "CUSTOMER", "RestoredAt");
                    await c.ExecuteAsync("UPDATE hd.TicketSla SET Stopped=1 WHERE TicketId=@Id", new { t.Id }, tx);
                    await c.ExecuteAsync("INSERT hd.Messages(TicketId,Channel,AuthorId,Kind,Body,CreatedAt) VALUES(@Id,'PUBLIC',@aid,'COMMENT',@body,SYSUTCDATETIME())", new { t.Id, aid = a.Id, body = "Resolved: " + reason }, tx);
                    var days = _settings.GeneralInt("autoCloseDays", 5);
                    await _notify.ToUsersAsync(c, tx, [t.ReporterId], $"{t.Number} is resolved – please confirm", $"{reason}\n\nIf it works, confirm and rate us. If not, reopen the ticket. It closes automatically after {days} days.", t.Id, url);
                    return await Done("TICKET_RESOLVED", code);
                }
                case "cancel" when Staff(a, t) || (a.Ir && t.ReporterId == a.Id && t.Status is "NEW" or "PENDING_APPROVAL"):
                {
                    if (!Open()) return (400, "The ticket is not open.");
                    if (Staff(a, t) && reason.Length < 3) return (400, "Give the reason for cancelling.");
                    await c.ExecuteAsync("UPDATE hd.Tickets SET Status='CANCELLED',ClosedAt=SYSUTCDATETIME() WHERE Id=@Id; UPDATE hd.TicketSla SET Stopped=1 WHERE TicketId=@Id", new { t.Id }, tx);
                    await Event(c, tx, t.Id, a.Id, "PUBLIC", $"Cancelled by {a.Name}" + (reason.Length > 0 ? ": " + reason : "."));
                    return await Done("TICKET_CANCELLED", reason);
                }
                case "duplicate" when Staff(a, t):
                {
                    var of = await c.QuerySingleOrDefaultAsync<(int Id, string Number)>("SELECT Id,Number FROM hd.Tickets WHERE Number=@n OR Id=@i", new { n = U.Str(b["of"]), i = U.Int(b["of"]) ?? -1 }, tx);
                    if (of.Id == 0 || of.Id == t.Id) return (400, "Enter the ticket number it duplicates.");
                    if (reason.Length < 3) return (400, "Give the reason it is a duplicate.");
                    await c.ExecuteAsync("UPDATE hd.Tickets SET Status='CANCELLED',DuplicateOfId=@oid,ClosedAt=SYSUTCDATETIME() WHERE Id=@Id; UPDATE hd.TicketSla SET Stopped=1 WHERE TicketId=@Id", new { oid = of.Id, t.Id }, tx);
                    await Event(c, tx, t.Id, a.Id, "PUBLIC", $"This is the same problem as {of.Number}; we follow it there.");
                    return await Done("TICKET_DUPLICATE", of.Number);
                }
                case "major" when a.Supervisor:
                {
                    var children = (b["children"] as JsonArray)?.Select(x => U.Str(x)).Where(x => x.Length > 0).ToArray() ?? [];
                    await c.ExecuteAsync("UPDATE hd.Tickets SET IsMajor=1,Priority=1 WHERE Id=@Id", new { t.Id }, tx);
                    var linked = await c.ExecuteAsync("UPDATE hd.Tickets SET ParentId=@Id WHERE Number IN @children AND Id<>@Id AND Status NOT IN ('CLOSED','CANCELLED')", new { t.Id, children }, tx);
                    await Event(c, tx, t.Id, a.Id, "INTERNAL", $"Declared a major incident by {a.Name}; {linked} store ticket(s) linked.");
                    return await Done("MAJOR_INCIDENT", $"{linked} linked");
                }
                case "majorUpdate" when a.Spar:
                {
                    if (!t.IsMajor) return (400, "This is not a major incident.");
                    if (reason.Length < 3) return (400, "Write the update.");
                    var kids = (await c.QueryAsync<TicketRow>("SELECT * FROM hd.Tickets WHERE ParentId=@Id AND Status NOT IN ('CLOSED','CANCELLED')", new { t.Id }, tx)).ToList();
                    foreach (var k in kids.Append(t)) await c.ExecuteAsync("INSERT hd.Messages(TicketId,Channel,AuthorId,Kind,Body,CreatedAt) VALUES(@Id,'PUBLIC',@aid,'COMMENT',@body,SYSUTCDATETIME())", new { k.Id, aid = a.Id, body = "Update: " + reason }, tx);
                    await _notify.ToUsersAsync(c, tx, kids.Select(k => k.ReporterId), $"Update on {t.Title}", reason, t.Id, url);
                    return await Done("MAJOR_INCIDENT_UPDATE", $"{kids.Count} stores updated");
                }
                case "reopen" when Staff(a, t) || (a.Ir && t.Status == "RESOLVED"):
                {
                    if (t.Status is not ("RESOLVED" or "CLOSED")) return (400, "Only a resolved ticket can be reopened.");
                    if (!Staff(a, t) && t.ResolvedAt is DateTime r && r < U.Now.AddDays(-_settings.GeneralInt("reopenDays", 7))) return (400, "This ticket was resolved too long ago – raise a new ticket.");
                    if (reason.Length < 3) return (400, "Tell us what is still wrong.");
                    var back = t.VendorStatus is "WORKAROUND" or "FIXED" ? "PENDING_VENDOR" : "IN_PROGRESS";
                    await c.ExecuteAsync("UPDATE hd.Tickets SET Status=@back,ReopenCount=ReopenCount+1,ResolvedAt=NULL,ClosedAt=NULL,VendorStatus=CASE WHEN VendorStatus IN ('WORKAROUND','FIXED') THEN 'ACCEPTED' ELSE VendorStatus END WHERE Id=@Id; UPDATE hd.TicketSla SET Stopped=0,RestoredAt=NULL WHERE TicketId=@Id AND Party='CUSTOMER'", new { back, t.Id }, tx);
                    await c.ExecuteAsync("INSERT hd.Messages(TicketId,Channel,AuthorId,Kind,Body,CreatedAt) VALUES(@Id,'PUBLIC',@aid,'COMMENT',@body,SYSUTCDATETIME())", new { t.Id, aid = a.Id, body = "Reopened: " + reason }, tx);
                    var who = (await WatchersAsync(c, tx, t)).ToList(); if (back == "PENDING_VENDOR" && t.VendorOrgId is int vo) who.AddRange(await VendorWatchersAsync(c, tx, t, vo));
                    await _notify.ToUsersAsync(c, tx, who, $"{t.Number} reopened by {a.Name}", reason, t.Id, url);
                    return await Done("TICKET_REOPENED", reason);
                }
                // ---------------- IR customer
                case "approve" when (a.Role == Roles.IrOwner || (a.Role == Roles.IrManager && t.ReporterId != a.Id)) && t.OrgId == a.OrgId:
                case "reject" when (a.Role == Roles.IrOwner || (a.Role == Roles.IrManager && t.ReporterId != a.Id)) && t.OrgId == a.OrgId:
                {
                    if (t.Status != "PENDING_APPROVAL") return (400, "This request does not wait for approval.");
                    if (t.ReporterId == a.Id) return (400, "You cannot approve your own request.");
                    if (action == "reject")
                    {
                        if (reason.Length < 3) return (400, "Give the reason.");
                        await c.ExecuteAsync("UPDATE hd.Tickets SET Status='CANCELLED',ApprovalStatus='REJECTED',ApprovedBy=@aid,ApprovedAt=SYSUTCDATETIME(),ClosedAt=SYSUTCDATETIME() WHERE Id=@Id", new { aid = a.Id, t.Id }, tx);
                        await Event(c, tx, t.Id, a.Id, "PUBLIC", $"Not approved by {a.Name}: {reason}");
                        await _notify.ToUsersAsync(c, tx, [t.ReporterId], $"{t.Number} was not approved", reason, t.Id, url);
                        return await Done("REQUEST_REJECTED", reason);
                    }
                    await c.ExecuteAsync("UPDATE hd.Tickets SET Status=CASE WHEN Provider='MYPOS' THEN 'PENDING_REVIEW' ELSE 'NEW' END,ApprovalStatus='APPROVED',ApprovedBy=@aid,ApprovedAt=SYSUTCDATETIME() WHERE Id=@Id", new { aid = a.Id, t.Id }, tx);
                    await Event(c, tx, t.Id, a.Id, "PUBLIC", $"Approved by {a.Name}.");
                    await StartAsync(c, tx, (await LoadAsync(c, tx, t.Id))!, a, link);
                    return await Done("REQUEST_APPROVED", "");
                }
                case "confirm" when a.Ir:
                {
                    if (t.Status != "RESOLVED") return (400, "Only a resolved ticket can be confirmed.");
                    var score = U.Int(b["score"]); if (score is < 1 or > 5) score = null;
                    await c.ExecuteAsync("UPDATE hd.Tickets SET Status='CLOSED',ClosedAt=SYSUTCDATETIME(),CsatScore=@score,CsatComment=@comment WHERE Id=@Id", new { score, comment = reason.Length > 0 ? reason : null, t.Id }, tx);
                    await Event(c, tx, t.Id, a.Id, "PUBLIC", $"Confirmed as solved by {a.Name}" + (score is int s ? $" – rating {s}/5." : "."));
                    if (score is <= 2) await _notify.ToUsersAsync(c, tx, await c.QueryAsync<int>("SELECT Id FROM hd.Users WHERE Role IN ('SPAR_SUPERVISOR','SPAR_ADMIN') AND Status='ACTIVE'", transaction: tx), $"Low rating {score}/5 on {t.Number}", reason, t.Id, url);
                    return await Done("TICKET_CONFIRMED", score?.ToString() ?? "");
                }
                case "rate" when a.Ir:
                {
                    var score = U.Int(b["score"]); if (score is < 1 or > 5) return (400, "Choose 1 to 5 stars.");
                    if (t.Status is not ("RESOLVED" or "CLOSED")) return (400, "Rate the ticket after it is resolved.");
                    await c.ExecuteAsync("UPDATE hd.Tickets SET CsatScore=@score,CsatComment=@comment WHERE Id=@Id", new { score, comment = reason.Length > 0 ? reason : null, t.Id }, tx);
                    return await Done("TICKET_RATED", score.ToString()!);
                }
                // ---------------- vendor
                case "accept" when a.Vendor && t.VendorOrgId == a.OrgId:
                {
                    if (t.VendorStatus != "ASSIGNED") return (400, "The ticket is not waiting for acceptance.");
                    var vref = U.Clip(U.StrOrNull(b["vendorRef"]), 60);
                    await c.ExecuteAsync("UPDATE hd.Tickets SET VendorStatus='ACCEPTED',VendorAssigneeId=ISNULL(VendorAssigneeId,@aid),VendorRef=ISNULL(@vref,VendorRef),FirstResponseAt=ISNULL(FirstResponseAt,SYSUTCDATETIME()) WHERE Id=@Id", new { aid = a.Id, vref, t.Id }, tx);
                    await Mark(c, tx, t.Id, "VENDOR", "RespondedAt"); await Mark(c, tx, t.Id, "CUSTOMER", "RespondedAt");
                    await Event(c, tx, t.Id, a.Id, "PARTNER", $"Accepted by {a.Name} (vendor)" + (vref is { Length: > 0 } ? $", vendor reference {vref}." : "."));
                    await _notify.ToUsersAsync(c, tx, await SparWatchersAsync(c, tx, t), $"{t.Number} accepted by the vendor", vref ?? "", t.Id, url);
                    return await Done("VENDOR_ACCEPTED", vref ?? "");
                }
                case "vtake" when a.Vendor && t.VendorOrgId == a.OrgId:
                {
                    await c.ExecuteAsync("UPDATE hd.Tickets SET VendorAssigneeId=@aid WHERE Id=@Id", new { aid = a.Id, t.Id }, tx);
                    await Event(c, tx, t.Id, a.Id, "PARTNER", $"{a.Name} (vendor) is working on it.");
                    return await Done("VENDOR_TAKEN", "");
                }
                case "workaround" when a.Vendor && t.VendorOrgId == a.OrgId:
                case "fix" when a.Vendor && t.VendorOrgId == a.OrgId:
                {
                    if (t.VendorStatus is not ("ACCEPTED" or "WORKAROUND")) return (400, "Accept the ticket first.");
                    if (reason.Length < 5) return (400, action == "fix" ? "Describe the permanent fix." : "Describe the workaround.");
                    var st = action == "fix" ? "FIXED" : "WORKAROUND";
                    await c.ExecuteAsync("UPDATE hd.Tickets SET VendorStatus=@st,Status='IN_PROGRESS' WHERE Id=@Id", new { st, t.Id }, tx);
                    await Mark(c, tx, t.Id, "VENDOR", "RestoredAt"); if (action == "fix") { await Mark(c, tx, t.Id, "VENDOR", "FixedAt"); await c.ExecuteAsync("UPDATE hd.TicketSla SET Stopped=1 WHERE TicketId=@Id AND Party='VENDOR'", new { t.Id }, tx); }
                    await c.ExecuteAsync("INSERT hd.Messages(TicketId,Channel,AuthorId,Kind,Body,CreatedAt) VALUES(@Id,'PARTNER',@aid,'COMMENT',@body,SYSUTCDATETIME())", new { t.Id, aid = a.Id, body = (action == "fix" ? "Permanent fix: " : "Workaround: ") + reason }, tx);
                    await _notify.ToUsersAsync(c, tx, await SparWatchersAsync(c, tx, t), $"{t.Number}: vendor {(action == "fix" ? "fixed it" : "gave a workaround")} – please verify and resolve", reason, t.Id, url);
                    return await Done(action == "fix" ? "VENDOR_FIXED" : "VENDOR_WORKAROUND", reason);
                }
                case "return" when a.Vendor && t.VendorOrgId == a.OrgId:
                {
                    if (reason.Length < 5) return (400, "Say why the ticket goes back to SPAR IT (e.g. network, master data, hardware).");
                    await c.ExecuteAsync("UPDATE hd.Tickets SET VendorStatus='RETURNED',Status='IN_PROGRESS',VendorMayReply=0 WHERE Id=@Id; UPDATE hd.TicketSla SET Stopped=1 WHERE TicketId=@Id AND Party='VENDOR'", new { t.Id }, tx);
                    await c.ExecuteAsync("INSERT hd.Messages(TicketId,Channel,AuthorId,Kind,Body,CreatedAt) VALUES(@Id,'PARTNER',@aid,'COMMENT',@body,SYSUTCDATETIME())", new { t.Id, aid = a.Id, body = "Returned to SPAR IT: " + reason }, tx);
                    await _notify.ToUsersAsync(c, tx, await SparWatchersAsync(c, tx, t), $"{t.Number} returned by the vendor", reason, t.Id, url);
                    return await Done("VENDOR_RETURNED", reason);
                }
            }
            return (403, "You cannot do this on this ticket.");
        }
        catch (InvalidOperationException e) { return (400, e.Message); }
    }

    // ------------------------------------------------------------------ background: SLA warnings, breaches, auto-close
    public async Task MonitorAsync()
    {
        await _clock.RefreshAsync();
        await using var c = await _db.OpenAsync();
        var link = _settings.PublicUrl();
        var now = U.Now;
        var warnAt = Math.Clamp(_settings.GeneralInt("slaWarnPercent", 80), 50, 99) / 100.0;
        var rows = (await c.QueryAsync<(int TicketId, string Party, string Number, string Title, int Priority, int? TeamId, int? AssigneeId, int? VendorOrgId, int? VendorAssigneeId, string Provider, DateTime StartAt, DateTime RespondDue, DateTime RestoreDue, DateTime? RespondedAt, DateTime? RestoredAt, int Warned, int Breached, DateTime? PausedSince)>("""
            SELECT s.TicketId,s.Party,t.Number,t.Title,t.Priority,t.TeamId,t.AssigneeId,t.VendorOrgId,t.VendorAssigneeId,t.Provider,s.StartAt,s.RespondDue,s.RestoreDue,s.RespondedAt,s.RestoredAt,s.Warned,s.Breached,s.PausedSince
            FROM hd.TicketSla s JOIN hd.Tickets t ON t.Id=s.TicketId WHERE s.Stopped=0 AND s.PausedSince IS NULL AND t.Status NOT IN ('RESOLVED','CLOSED','CANCELLED')
            """)).ToList();
        foreach (var r in rows)
        {
            var due = r.RespondedAt == null ? r.RespondDue : r.RestoreDue; var what = r.RespondedAt == null ? "response" : "resolution";
            if (r.RestoredAt != null) continue;
            var total = (due - r.StartAt).TotalMinutes; var used = (now - r.StartAt).TotalMinutes;
            var level = used >= total * 1.5 ? 3 : used >= total ? 2 : used >= total * warnAt ? 1 : 0;
            var key = (r.RespondedAt == null ? 0 : 10) + level; // separate escalation for response and resolution
            if (level == 0 || key <= Math.Max(r.Warned, r.Breached)) continue;
            await using var tx = c.BeginTransaction();
            await c.ExecuteAsync(level >= 2 ? "UPDATE hd.TicketSla SET Breached=@key,Warned=@key WHERE TicketId=@TicketId AND Party=@Party" : "UPDATE hd.TicketSla SET Warned=@key WHERE TicketId=@TicketId AND Party=@Party", new { key, r.TicketId, r.Party }, tx);
            var people = new List<int>();
            if (r.Party == "VENDOR" && r.VendorOrgId is int vo)
                people.AddRange(r.VendorAssigneeId is int va ? [va] : await c.QueryAsync<int>("SELECT Id FROM hd.Users WHERE OrgId=@vo AND Role='VENDOR_COORD' AND Status='ACTIVE'", new { vo }, tx));
            var myposTicket = r.Provider == "MYPOS" && r.VendorOrgId is int;
            people.AddRange(r.AssigneeId is int x ? [x] : myposTicket ? await c.QueryAsync<int>("SELECT Id FROM hd.Users WHERE OrgId=@VendorOrgId AND Status='ACTIVE' AND Role IN ('VENDOR_COORD','VENDOR_AGENT')", new { r.VendorOrgId }, tx) : r.TeamId is int team ? await c.QueryAsync<int>("SELECT UserId FROM hd.TeamMembers WHERE TeamId=@team", new { team }, tx) : []);
            if (level >= 2) people.AddRange(myposTicket
                ? await c.QueryAsync<int>("SELECT Id FROM hd.Users WHERE OrgId=@VendorOrgId AND Role='VENDOR_COORD' AND Status='ACTIVE'", new { r.VendorOrgId }, tx)
                : await c.QueryAsync<int>("SELECT Id FROM hd.Users WHERE Role IN ('SPAR_SUPERVISOR','SPAR_ADMIN') AND Status='ACTIVE'", transaction: tx));
            if (level >= 3 && r.Party == "VENDOR" && r.VendorOrgId is int vo2) people.AddRange(await c.QueryAsync<int>("SELECT Id FROM hd.Users WHERE OrgId=@vo2 AND Role='VENDOR_COORD' AND Status='ACTIVE'", new { vo2 }, tx));
            var party = r.Party == "VENDOR" ? "Vendor UC" : "Customer SLA";
            var title = level switch { 1 => $"{party} {what} due soon: {r.Number}", 2 => $"{party} {what} BREACHED: {r.Number}", _ => $"ESCALATION – {party} {what} far past due: {r.Number}" };
            await _notify.ToUsersAsync(c, tx, people, title, $"{Prio(r.Priority)} {r.Title}\nDue {U.Local(due):dd MMM HH:mm}.", r.TicketId, link + "/#/ticket/" + r.TicketId);
            if (level >= 2) await Event(c, tx, r.TicketId, null, "INTERNAL", $"{party} {what} target missed (due {U.Local(due):dd MMM HH:mm}).");
            await tx.CommitAsync();
        }
        // resolved tickets close automatically after N days
        var closed = await c.ExecuteAsync("UPDATE hd.Tickets SET Status='CLOSED',ClosedAt=SYSUTCDATETIME() WHERE Status='RESOLVED' AND ResolvedAt<DATEADD(DAY,-@d,SYSUTCDATETIME())", new { d = _settings.GeneralInt("autoCloseDays", 5) });
        if (closed > 0) await Notify.Audit(c, null, null, null, "AUTO_CLOSED", "Ticket", null, $"{closed} resolved ticket(s) closed automatically");
    }
}
