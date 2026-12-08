using System.Globalization;
using System.Text.Json.Nodes;
using Dapper;

namespace Spar.Helpdesk.Data;

/// <summary>
/// Dashboard figures and the report maker. Always limited to the tickets the person may see (same scope as the ticket list).
/// </summary>
public sealed class Reports
{
    private readonly Db _db;
    public Reports(Db db) => _db = db;

    public sealed class Row
    {
        public int Id { get; set; } public string Number { get; set; } = ""; public string Kind { get; set; } = ""; public string Title { get; set; } = "";
        public string? VendorRef { get; set; } public string? ExtNoReason { get; set; } public DateTime? AcceptedAt { get; set; } public string? RejectReasonCode { get; set; } public string? LoggedByName { get; set; } public int Transfers { get; set; } public int ToMypos { get; set; } public int ToSpar { get; set; } public string? TransferCode { get; set; } public int Collabs { get; set; } public DateTime? CollabAddedAt { get; set; } public DateTime? CollabRespondedAt { get; set; }
        public int Priority { get; set; } public string Provider { get; set; } = "SPAR"; public string Status { get; set; } = ""; public string Severity { get; set; } = ""; public string Source { get; set; } = "";
        public DateTime CreatedAt { get; set; } public DateTime? FirstResponseAt { get; set; } public DateTime? ResolvedAt { get; set; } public DateTime? ClosedAt { get; set; }
        public int? CsatScore { get; set; } public int ReopenCount { get; set; } public bool IsMajor { get; set; } public string? VendorStatus { get; set; } public string? ResolutionCode { get; set; }
        public int OrgId { get; set; } public string Org { get; set; } = ""; public int? SiteId { get; set; } public string? Site { get; set; } public string? Region { get; set; }
        public int ServiceId { get; set; } public string Service { get; set; } = ""; public string? RequestType { get; set; } public string? Team { get; set; } public string? Assignee { get; set; } public string? Vendor { get; set; }
        public DateTime? CRespondDue { get; set; } public DateTime? CRestoreDue { get; set; } public DateTime? CRespondedAt { get; set; } public DateTime? CRestoredAt { get; set; } public int? CBreached { get; set; }
        public DateTime? VRespondDue { get; set; } public DateTime? VRestoreDue { get; set; } public DateTime? VFixDue { get; set; } public DateTime? VRespondedAt { get; set; } public DateTime? VRestoredAt { get; set; } public DateTime? VFixedAt { get; set; }
    }

    public async Task<List<Row>> LoadAsync(Actor a, JsonObject f)
    {
        var (scope, args) = Tickets.Scope(a);
        var p = new DynamicParameters(args); var where = new List<string> { scope };
        if (DateTime.TryParse(U.Str(f["from"]), out var from)) { where.Add("t.CreatedAt>=@from"); p.Add("from", U.Utc(from.Date)); }
        if (DateTime.TryParse(U.Str(f["to"]), out var to)) { where.Add("t.CreatedAt<@to"); p.Add("to", U.Utc(to.Date.AddDays(1))); }
        foreach (var (k, col) in new[] { ("org", "t.OrgId"), ("site", "t.SiteId"), ("service", "t.ServiceId"), ("priority", "t.Priority"), ("team", "t.TeamId"), ("vendor", "t.VendorOrgId") })
            if (U.Int(f[k]) is int v) { where.Add($"{col}=@{k}"); p.Add(k, v); }
        var kind = U.Str(f["kind"]); if (kind is "INCIDENT" or "REQUEST") { where.Add("t.Kind=@kind"); p.Add("kind", kind); }
        var prov = U.Str(f["provider"]); if (prov is "SPAR" or "MYPOS") { where.Add("t.Provider=@prov"); p.Add("prov", prov); }
        var chan = U.Clip(U.Str(f["channel"]), 10); if (chan.Length > 0) { where.Add("t.Source=@chan"); p.Add("chan", chan); }
        if (U.Str(f["ext"]) == "missing" && !a.Ir) where.Add("t.Provider='MYPOS' AND t.AcceptedAt IS NOT NULL AND ISNULL(t.VendorRef,'')='' AND t.ExtNoReason IS NULL");
        if (U.Str(f["state"]) == "OPEN") where.Add("t.Status IN ('NEW','IN_PROGRESS','PENDING_CUSTOMER','PENDING_VENDOR','PENDING_APPROVAL','PENDING_REVIEW','ACCEPTED','PENDING_SPAR','PENDING_MD','ON_HOLD')");
        if (U.Str(f["state"]) == "CLOSED") where.Add("t.Status IN ('RESOLVED','CLOSED','CANCELLED','REJECTED')");
        await using var c = await _db.OpenAsync();
        var rows = (await c.QueryAsync<Row>($"""
            SELECT TOP 50000 t.VendorRef,t.ExtNoReason,t.AcceptedAt,t.RejectReasonCode,lg.Name AS LoggedByName,
              t.Id,t.Number,t.Kind,t.Title,t.Priority,t.Provider,t.Status,t.Severity,t.Source,t.CreatedAt,t.FirstResponseAt,t.ResolvedAt,t.ClosedAt,t.CsatScore,t.ReopenCount,t.IsMajor,t.VendorStatus,t.ResolutionCode,
              t.OrgId,o.Name AS Org,t.SiteId,s.Name AS Site,s.Region,t.ServiceId,sv.Name AS Service,rt.Name AS RequestType,tm.Name AS Team,ag.Name AS Assignee,vo.Name AS Vendor,
              cs.RespondDue AS CRespondDue,cs.RestoreDue AS CRestoreDue,cs.RespondedAt AS CRespondedAt,cs.RestoredAt AS CRestoredAt,cs.Breached AS CBreached,
              vs.RespondDue AS VRespondDue,vs.RestoreDue AS VRestoreDue,vs.FixDue AS VFixDue,vs.RespondedAt AS VRespondedAt,vs.RestoredAt AS VRestoredAt,vs.FixedAt AS VFixedAt
            FROM hd.Tickets t JOIN hd.Organisations o ON o.Id=t.OrgId LEFT JOIN hd.Sites s ON s.Id=t.SiteId JOIN hd.Services sv ON sv.Id=t.ServiceId LEFT JOIN hd.RequestTypes rt ON rt.Id=t.RequestTypeId
            LEFT JOIN hd.Teams tm ON tm.Id=t.TeamId LEFT JOIN hd.Users ag ON ag.Id=t.AssigneeId LEFT JOIN hd.Organisations vo ON vo.Id=t.VendorOrgId
            LEFT JOIN hd.Users lg ON lg.Id=t.LoggedBy LEFT JOIN hd.TicketSla cs ON cs.TicketId=t.Id AND cs.Party='CUSTOMER' LEFT JOIN hd.TicketSla vs ON vs.TicketId=t.Id AND vs.Party='VENDOR'
            WHERE {string.Join(" AND ", where)} ORDER BY t.Id DESC OPTION (LOOP JOIN, MAXDOP 1) -- no memory grant: on a server short of memory a hash join waits 25 seconds for one
            """, p)).ToList();
        // decisions and collaborating groups: two small queries merged here, so the main query stays light on a server short of memory
        var byId = rows.ToDictionary(r => r.Id);
        foreach (var d in await c.QueryAsync<(int TicketId, string? FromProvider, string? ToProvider, string? ReasonCode)>("SELECT TicketId,FromProvider,ToProvider,ReasonCode FROM hd.TicketDecisions WHERE Kind='TRANSFER' ORDER BY Id"))
            if (byId.TryGetValue(d.TicketId, out var r))
            {
                r.TransferCode = d.ReasonCode ?? r.TransferCode;
                if (d.FromProvider != d.ToProvider) { r.Transfers++; if (d.ToProvider == "MYPOS") r.ToMypos++; else r.ToSpar++; }
            }
        foreach (var g in await c.QueryAsync<(int TicketId, int N, DateTime? Added, DateTime? Responded)>("SELECT TicketId,SUM(CASE WHEN Status<>'REMOVED' THEN 1 ELSE 0 END),MIN(AddedAt),MIN(RespondedAt) FROM hd.TicketCollaborators GROUP BY TicketId"))
            if (byId.TryGetValue(g.TicketId, out var r)) { r.Collabs = g.N; r.CollabAddedAt = g.Added; r.CollabRespondedAt = g.Responded; }
        return rows;
    }

    private static bool IsOpen(Row r) => Tickets.OpenStatuses.Contains(r.Status);
    private static double? Avg(IEnumerable<double> v) { var l = v.ToList(); return l.Count == 0 ? null : Math.Round(l.Average(), 1); }
    private static JsonArray Group(IEnumerable<Row> rows, Func<Row, string?> key, int top = 12) =>
        new(rows.GroupBy(r => key(r) ?? "(none)").Select(g => new { k = g.Key, n = g.Count(), open = g.Count(IsOpen) }).OrderByDescending(x => x.n).Take(top)
            .Select(x => (JsonNode)new JsonObject { ["label"] = x.k, ["count"] = x.n, ["open"] = x.open }).ToArray());

    public JsonObject Dashboard(List<Row> rows, Actor a, DateTime? from, DateTime? to)
    {
        var now = U.Now;
        var resolved = rows.Where(r => r.ResolvedAt != null).ToList();
        var withSla = rows.Where(r => r.CRestoreDue != null && r.ResolvedAt != null).ToList();
        var met = withSla.Count(r => r.CRestoredAt != null && r.CRestoredAt <= r.CRestoreDue && (r.CRespondedAt == null || r.CRespondDue == null || r.CRespondedAt <= r.CRespondDue));
        var vend = rows.Where(r => r.VRespondDue != null).ToList();
        var csat = rows.Where(r => r.CsatScore != null).Select(r => (double)r.CsatScore!.Value).ToList();
        var fcr = resolved.Count(r => r.VendorStatus == null && r.ReopenCount == 0 && r.Assignee != null);
        var open = rows.Where(IsOpen).ToList();
        var d0 = (from ?? (rows.Count > 0 ? U.Local(rows.Min(r => r.CreatedAt)).Date : U.Local(now).Date)); var d1 = to ?? U.Local(now).Date;
        var days = new JsonArray();
        for (var d = d0; d <= d1 && days.Count < 400; d = d.AddDays(1))
            days.Add(new JsonObject { ["day"] = d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), ["created"] = rows.Count(r => U.Local(r.CreatedAt).Date == d), ["resolved"] = rows.Count(r => r.ResolvedAt is DateTime x && U.Local(x).Date == d) });
        var age = new JsonArray(new[] { ("0–4 hours", 0d, 4d), ("4–24 hours", 4d, 24d), ("1–3 days", 24d, 72d), ("3–7 days", 72d, 168d), ("Over 7 days", 168d, 1e9) }
            .Select(b => (JsonNode)new JsonObject { ["label"] = b.Item1, ["count"] = open.Count(r => (now - r.CreatedAt).TotalHours is var h && h >= b.Item2 && h < b.Item3) }).ToArray());
        var o = new JsonObject
        {
            ["kpi"] = new JsonObject
            {
                ["tickets"] = rows.Count, ["open"] = open.Count, ["resolved"] = resolved.Count, ["major"] = rows.Count(r => r.IsMajor),
                ["overdue"] = open.Count(r => (r.CRespondedAt == null ? r.CRespondDue : r.CRestoreDue) is DateTime due && due < now),
                ["slaMet"] = withSla.Count == 0 ? null : Math.Round(100.0 * met / withSla.Count, 1), ["slaBase"] = withSla.Count,
                ["firstResponseMin"] = Avg(rows.Where(r => r.FirstResponseAt != null).Select(r => (r.FirstResponseAt!.Value - r.CreatedAt).TotalMinutes)),
                ["resolveHours"] = Avg(resolved.Select(r => (r.ResolvedAt!.Value - r.CreatedAt).TotalHours)),
                ["reopened"] = rows.Count(r => r.ReopenCount > 0), ["csat"] = csat.Count == 0 ? null : Math.Round(csat.Average(), 2), ["csatCount"] = csat.Count,
                ["fcr"] = resolved.Count == 0 ? null : Math.Round(100.0 * fcr / resolved.Count, 1),
                ["unassigned"] = open.Count(r => r.Assignee == null), ["pendingReview"] = rows.Count(r => r.Status == "PENDING_REVIEW"), ["accepted"] = rows.Count(r => r.AcceptedAt != null), ["rejected"] = rows.Count(r => r.Status == "REJECTED"), ["transferred"] = rows.Count(r => r.Transfers > 0),
                ["acceptMin"] = Avg(rows.Where(r => r.AcceptedAt != null).Select(r => (r.AcceptedAt!.Value - r.CreatedAt).TotalMinutes)),
                ["reopenRate"] = rows.Count == 0 ? null : Math.Round(100.0 * rows.Count(r => r.ReopenCount > 0) / rows.Count, 1), ["transferRate"] = rows.Count == 0 ? null : Math.Round(100.0 * rows.Count(r => r.Transfers > 0) / rows.Count, 1),
                ["extMissing"] = a.Ir ? 0 : rows.Count(r => r.Provider == "MYPOS" && r.AcceptedAt != null && string.IsNullOrEmpty(r.VendorRef) && r.ExtNoReason == null), ["waitingSpar"] = rows.Count(r => r.Status == "PENDING_SPAR"), ["waitingMd"] = rows.Count(r => r.Status == "PENDING_MD"), ["waitingPartner"] = rows.Count(r => r.Status == "PENDING_CUSTOMER"),
                ["activeStores"] = rows.Select(r => r.SiteId).Distinct().Count(),
            },
            ["trend"] = days, ["age"] = age, ["byChannel"] = Group(rows, r => ChannelName(r.Source)), ["byProvider"] = Group(rows, r => r.Provider == "MYPOS" ? "myPOS" : "SPAR"),
            ["byService"] = Group(rows, r => r.Service), ["byType"] = Group(rows, r => r.RequestType, 10), ["byPriority"] = Group(rows.OrderBy(r => r.Priority), r => Tickets.Prio(r.Priority)),
            ["bySite"] = Group(rows, r => r.Site, 10), ["byOrg"] = Group(rows, r => r.Org, 10), ["byTeam"] = Group(rows, r => r.Team), ["byStatus"] = Group(rows, r => Tickets.StatusLabel.GetValueOrDefault(r.Status, r.Status)),
        };
        if (!a.Ir)
            o["vendor"] = new JsonObject
            {
                ["tickets"] = vend.Count,
                ["respondMet"] = vend.Count(r => r.VRespondedAt != null) is var n1 && n1 > 0 ? Math.Round(100.0 * vend.Count(r => r.VRespondedAt != null && r.VRespondedAt <= r.VRespondDue) / n1, 1) : null,
                ["restoreMet"] = vend.Count(r => r.VRestoredAt != null) is var n2 && n2 > 0 ? Math.Round(100.0 * vend.Count(r => r.VRestoredAt != null && r.VRestoredAt <= r.VRestoreDue) / n2, 1) : null,
                ["fixMet"] = vend.Count(r => r.VFixedAt != null && r.VFixDue != null) is var n3 && n3 > 0 ? Math.Round(100.0 * vend.Count(r => r.VFixedAt != null && r.VFixDue != null && r.VFixedAt <= r.VFixDue) / n3, 1) : null,
                ["returned"] = vend.Count(r => r.VendorStatus == "RETURNED"), ["open"] = vend.Count(r => r.VendorStatus is "ASSIGNED" or "ACCEPTED" or "WORKAROUND"),
                ["awaitingAccept"] = vend.Count(r => r.VendorStatus == "ASSIGNED"),
            };
        return o;
    }

    // ---------------------------------------------------------------- report maker
    public sealed record Field(string Key, string Label, string Type, Func<Row, object?> Get, bool StaffOnly = false);
    public static string ChannelName(string s) => s switch { "PORTAL" => "Partner Portal", "PHONE" => "Phone Call", "WHATSAPP" => "WhatsApp", "EMAIL" => "Email", "IN_PERSON" or "WALKIN" => "In Person", "CHAT" => "Chat", "OTHER" => "Other", _ => s };
    private static string Loc(DateTime? d) => d is DateTime x ? U.Local(x).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) : "";
    private static double? Hours(DateTime a, DateTime? b) => b is DateTime x ? Math.Round((x - a).TotalHours, 1) : null;
    public static readonly Field[] Fields =
    [
        new("number", "Ticket no.", "text", r => r.Number), new("title", "Title", "text", r => r.Title), new("kind", "Type", "text", r => r.Kind == "REQUEST" ? "Request" : "Incident"),
        new("org", "IR organisation", "text", r => r.Org), new("site", "Store", "text", r => r.Site), new("region", "Region", "text", r => r.Region),
        new("service", "Service", "text", r => r.Service), new("requestType", "Issue type", "text", r => r.RequestType), new("priority", "Priority", "text", r => Tickets.Prio(r.Priority)), new("provider", "Support", "text", r => r.Provider == "MYPOS" ? "myPOS" : "SPAR"), new("ageDays", "Age (days)", "number", r => Math.Round(((r.ResolvedAt ?? DateTime.UtcNow) - r.CreatedAt).TotalDays, 1)),
        new("status", "Status", "text", r => Tickets.StatusLabel.GetValueOrDefault(r.Status, r.Status)), new("open", "Open?", "text", r => IsOpen(r) ? "Open" : "Closed"),
        new("team", "Team", "text", r => r.Team), new("assignee", "Assigned to", "text", r => r.Assignee), new("vendor", "Vendor", "text", r => r.Vendor), new("vendorStatus", "Vendor status", "text", r => r.VendorStatus),
        new("source", "Submission channel", "text", r => ChannelName(r.Source)),
        new("extNumber", "myPOS ticket no.", "text", r => r.VendorRef, true), new("extState", "myPOS ticket state", "text", r => r.Provider != "MYPOS" ? "" : !string.IsNullOrEmpty(r.VendorRef) ? "Recorded" : r.ExtNoReason != null ? "Exception: " + r.ExtNoReason : r.AcceptedAt != null ? "Missing" : "Not accepted yet", true),
        new("accepted", "Accepted", "date", r => Loc(r.AcceptedAt), true), new("acceptMin", "Time to accept (min)", "number", r => r.AcceptedAt is DateTime ac ? Math.Round((ac - r.CreatedAt).TotalMinutes) : null, true),
        new("rejectCode", "Reject reason", "text", r => r.RejectReasonCode, true), new("transfers", "Transfers", "number", r => (double)r.Transfers, true), new("toMypos", "SPAR to myPOS", "number", r => (double)r.ToMypos, true), new("toSpar", "myPOS to SPAR", "number", r => (double)r.ToSpar, true), new("transferCode", "Transfer reason", "text", r => r.TransferCode, true),
        new("collabs", "Collaborating groups", "number", r => (double)r.Collabs, true), new("collabHours", "Collaboration response (hours)", "number", r => r.CollabAddedAt is DateTime ca && r.CollabRespondedAt is DateTime cr ? Math.Round((cr - ca).TotalHours, 1) : null, true), new("loggedBy", "Logged by", "text", r => r.LoggedByName, true),
        new("hour", "Hour raised", "number", r => (double)U.Local(r.CreatedAt).Hour), new("closed", "Closed", "date", r => Loc(r.ClosedAt)), new("resolutionCode", "Resolution code", "text", r => r.ResolutionCode), new("created", "Created", "date", r => Loc(r.CreatedAt)), new("resolved", "Resolved", "date", r => Loc(r.ResolvedAt)),
        new("responseMin", "First response (min)", "number", r => r.FirstResponseAt is DateTime f ? Math.Round((f - r.CreatedAt).TotalMinutes) : null),
        new("resolveHours", "Resolution (hours)", "number", r => Hours(r.CreatedAt, r.ResolvedAt)),
        new("slaMet", "Customer SLA met", "text", r => r.ResolvedAt == null || r.CRestoreDue == null ? "" : r.CRestoredAt <= r.CRestoreDue ? "Yes" : "No"),
        new("vendorMet", "Vendor UC restore met", "text", r => r.VRestoreDue == null || r.VRestoredAt == null ? "" : r.VRestoredAt <= r.VRestoreDue ? "Yes" : "No"),
        new("csat", "Rating (1–5)", "number", r => (double?)r.CsatScore), new("reopened", "Reopened (times)", "number", r => (double)r.ReopenCount), new("major", "Major incident", "text", r => r.IsMajor ? "Yes" : "No"),
    ];

    public static JsonObject Run(List<Row> rows, JsonObject def, Actor a)
    {
        var map = Fields.Where(f => !f.StaffOnly || !a.Ir).ToDictionary(f => f.Key); // a field a person may not have cannot be asked for
        IEnumerable<Row> q = rows;
        foreach (var flt in (def["filters"] as JsonArray)?.OfType<JsonObject>() ?? [])
        {
            if (!map.TryGetValue(U.Str(flt["field"]), out var f)) continue;
            var op = U.Str(flt["op"]); var val = U.Str(flt["value"]);
            q = q.Where(r => Test(f.Get(r), op, val, f.Type)).ToList();
        }
        var list = q.ToList();
        if (map.TryGetValue(U.Str(def["groupBy"]), out var g))
        {
            map.TryGetValue(U.Str(def["aggField"]), out var af); var agg = U.Str(def["agg"]);
            var groups = list.GroupBy(r => Convert.ToString(g.Get(r), CultureInfo.InvariantCulture) is { Length: > 0 } s ? s : "(blank)").Select(x =>
            {
                var vals = af == null ? new List<double>() : x.Select(r => af.Get(r)).Where(v => v != null).Select(v => Convert.ToDouble(v, CultureInfo.InvariantCulture)).ToList();
                double value = agg switch { "sum" when af != null => vals.Sum(), "avg" when af != null => vals.Count == 0 ? 0 : vals.Average(), "max" when af != null => vals.Count == 0 ? 0 : vals.Max(), "min" when af != null => vals.Count == 0 ? 0 : vals.Min(), _ => x.Count() };
                return new { key = x.Key, value = Math.Round(value, 2), n = x.Count() };
            });
            groups = U.Str(def["dir"]) == "asc" ? groups.OrderBy(x => x.value) : groups.OrderByDescending(x => x.value);
            return new JsonObject { ["total"] = list.Count, ["groupLabel"] = g.Label, ["valueLabel"] = agg == "count" || af == null ? "Count" : $"{agg} of {af.Label}", ["groups"] = new JsonArray(groups.Select(x => (JsonNode)new JsonObject { ["key"] = x.key, ["value"] = x.value, ["n"] = x.n }).ToArray()) };
        }
        var cols = ((def["cols"] as JsonArray)?.Select(x => U.Str(x)).Where(map.ContainsKey).ToList() is { Count: > 0 } cl ? cl : ["number", "title", "site", "service", "priority", "status", "created"]).Select(k => map[k]).ToList();
        if (map.TryGetValue(U.Str(def["sort"]), out var sf))
        {
            Func<Row, object?> key = r => sf.Get(r);
            list = (U.Str(def["dir"]) == "asc" ? list.OrderBy(key, Comparer<object?>.Create(Cmp)) : list.OrderByDescending(key, Comparer<object?>.Create(Cmp))).ToList();
        }
        var limit = Math.Clamp(U.Int(def["limit"]) ?? 1000, 10, 20000);
        return new JsonObject
        {
            ["total"] = list.Count, ["columns"] = new JsonArray(cols.Select(cf => (JsonNode)new JsonObject { ["key"] = cf.Key, ["label"] = cf.Label, ["type"] = cf.Type }).ToArray()),
            ["rows"] = new JsonArray(list.Take(limit).Select(r => (JsonNode)new JsonArray(cols.Select(cf => JsonValue.Create(Convert.ToString(cf.Get(r), CultureInfo.InvariantCulture))).Cast<JsonNode?>().Append(JsonValue.Create(r.Id)).ToArray())).ToArray()),
        };
    }
    private static int Cmp(object? x, object? y) => x is double dx && y is double dy ? dx.CompareTo(dy) : string.Compare(Convert.ToString(x, CultureInfo.InvariantCulture), Convert.ToString(y, CultureInfo.InvariantCulture), StringComparison.OrdinalIgnoreCase);

    private static bool Test(object? v, string op, string x, string type)
    {
        var s = Convert.ToString(v, CultureInfo.InvariantCulture) ?? "";
        if (op == "empty") return s.Length == 0; if (op == "set") return s.Length > 0;
        if (type == "number")
        {
            if (!double.TryParse(s, NumberStyles.Any, CultureInfo.InvariantCulture, out var a) || !double.TryParse(x, NumberStyles.Any, CultureInfo.InvariantCulture, out var b)) return false;
            return op switch { "eq" => a == b, "ne" => a != b, "gt" => a > b, "ge" => a >= b, "lt" => a < b, "le" => a <= b, _ => true };
        }
        if (type == "date")
        {
            var today = U.Local(U.Now).Date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            if (op is "lastn" or "nextn" && int.TryParse(x, out var n))
                return s.Length > 0 && (op == "lastn" ? string.CompareOrdinal(s, U.Local(U.Now).Date.AddDays(-n).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)) >= 0 && string.CompareOrdinal(s, today) <= 0 : string.CompareOrdinal(s, today) >= 0);
            return s.Length > 0 && op switch { "eq" => s == x, "ge" => string.CompareOrdinal(s, x) >= 0, "le" => string.CompareOrdinal(s, x) <= 0, _ => true };
        }
        var l = s.ToLowerInvariant(); var r = x.ToLowerInvariant();
        return op switch { "eq" => l == r, "ne" => l != r, "has" => l.Contains(r), "nhas" => !l.Contains(r), _ => true };
    }
}
