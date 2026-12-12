using System.Globalization;
using System.Text.Json.Nodes;
using System.Threading.Channels;
using Dapper;
using Spar.Workplace.Data;
using Spar.Workplace.Security;

namespace Spar.Workplace.Notify;

/// <summary>
/// Delivers notifications outside the system and drives workflow reminders / escalations.
///  • every new in-app notification is checked against the event rules (Notification channels page) and the person's own
///    choices (notificationPreferences) and queued in outbound_messages for e-mail / SMS / WhatsApp;
///  • the queue is sent with retries (1, 5 and 30 minutes) and every attempt is logged;
///  • pending approval steps are checked every 5 minutes: reminders to the approvers and escalation to another role after the
///    hours set on the workflow step (Workflows module).
/// </summary>
public sealed class NotificationService : BackgroundService
{
    private readonly RecordStore _store;
    private readonly Db _db;
    private readonly ChannelSettingsStore _settings;
    private readonly Senders _senders;
    private readonly PushService _push;
    private readonly ILogger<NotificationService> _log;
    private readonly Channel<JsonObject> _incoming = System.Threading.Channels.Channel.CreateUnbounded<JsonObject>();
    private static readonly TimeSpan[] Backoff = [TimeSpan.FromMinutes(1), TimeSpan.FromMinutes(5), TimeSpan.FromMinutes(30)];

    private readonly bool _send;

    public NotificationService(RecordStore store, Db db, ChannelSettingsStore settings, Senders senders, PushService push, ILogger<NotificationService> log, IConfiguration cfg)
    {
        _store = store; _db = db; _settings = settings; _senders = senders; _push = push; _log = log;
        _send = Site.SendsMessages(cfg); // test site: no e-mail / SMS / WhatsApp to people (it may hold a copy of the live data)
        _store.Committed += changes =>
        {
            foreach (var ch in changes)
                if (ch.C == "notifications" && ch.IsNew && ch.Json != null && Json.Obj(ch.Json) is { } n) _incoming.Writer.TryWrite(n);
        };
    }

    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        var lastScan = DateTime.MinValue;
        while (!stop.IsCancellationRequested)
        {
            try
            {
                if (_store.IsEmpty) { await Task.Delay(TimeSpan.FromSeconds(10), stop); continue; } // database not connected / not set up yet
                while (_incoming.Reader.TryRead(out var n)) await QueueAsync(n);
                await SendDueAsync(stop);
                if (DateTime.UtcNow - lastScan > TimeSpan.FromMinutes(5) && !_store.IsEmpty) { lastScan = DateTime.UtcNow; await WorkflowScanAsync(); await SlaScanAsync(); await ContractScanAsync(); await InvoiceScanAsync(); await ComplianceScanAsync(); }
            }
            catch (Exception e) when (!stop.IsCancellationRequested) { _log.LogError(e, "Notification delivery cycle failed."); }
            try { await Task.WhenAny(_incoming.Reader.WaitToReadAsync(stop).AsTask(), Task.Delay(TimeSpan.FromSeconds(15), stop)); } catch (OperationCanceledException) { }
        }
    }

    // ------------------------------------------------------------------ queue

    /// <summary>Which channels and addresses a notification goes to.</summary>
    public async Task<List<(string Channel, string Recipient)>> RecipientsAsync(string userId, string code)
    {
        var s = await _settings.GetAsync();
        var channels = s.Rules.TryGetValue(code, out var c) ? c : s.Rules.TryGetValue("*", out var all) ? all : [];
        var pref = _store.List("notificationPreferences").FirstOrDefault(p => Json.Str(p["userId"]) == userId);
        var outList = new List<(string, string)>();
        if (pref == null)
        {
            // no personal settings yet: e-mail only (SMS / WhatsApp need the person's own opt-in), to the address on the employee profile
            if (channels.Contains("EMAIL") && s.Email.Enabled && s.UseProfileEmail && ProfileEmail(userId) is { Length: > 3 } pe) outList.Add(("EMAIL", pe));
            return outList;
        }
        bool On(string ch, bool dflt) => pref["channels"] is JsonObject o && o[ch] != null ? Json.Bool(o[ch]) : dflt;
        if (channels.Contains("EMAIL") && s.Email.Enabled && On("EMAIL", true) && Json.Str(pref["email"]) is { Length: > 3 } em) outList.Add(("EMAIL", em));
        if (channels.Contains("SMS") && s.Sms.Enabled && On("SMS", false) && Json.Str(pref["mobile"]) is { Length: > 6 } mo) outList.Add(("SMS", mo));
        var wa = Json.Str(pref["whatsapp"]) is { Length: > 6 } w ? w : Json.Str(pref["mobile"]);
        if (channels.Contains("WHATSAPP") && s.WhatsApp.Enabled && On("WHATSAPP", false) && wa.Length > 6) outList.Add(("WHATSAPP", wa));
        return outList;
    }

    private string ProfileEmail(string userId)
    {
        var user = _store.List("users").FirstOrDefault(u => Json.Str(u["id"]) == userId);
        var emId = user == null ? "" : Json.Str(user["employeeMasterId"]);
        var em = emId.Length == 0 ? null : _store.List("employeeMasters").FirstOrDefault(e => Json.Str(e["id"]) == emId);
        var addr = em == null ? "" : Json.Str(em["personalEmail"]).Trim();
        return addr.Contains('@') ? addr : "";
    }

    private async Task QueueAsync(JsonObject n)
    {
        var userId = Json.Str(n["userId"]);
        if (userId.Length == 0) return;
        var code = Json.Str(n["code"]) is { Length: > 0 } cd ? cd : "OTHER";
        // phone notification on every device the person turned it on for (their own choice, per device)
        await _push.SendToUserAsync(userId, Json.Str(n["subject"]) is { Length: > 0 } sj ? sj : "SPAR", Json.Str(n["body"]), n["link"], Json.Str(n["id"]));
        var targets = await RecipientsAsync(userId, code);
        if (targets.Count == 0) return;
        await using var c = await _db.OpenAsync();
        foreach (var (ch, to) in targets)
            await c.ExecuteAsync("""
                INSERT INTO outbound_messages (notification_id, user_id, event_code, channel, recipient, subject, body, status)
                VALUES (@nid, @uid, @code, @ch, @to, @subject, @body, 'PENDING')
                """, new { nid = Json.Str(n["id"]), uid = userId, code, ch, to, subject = Trim(Json.Str(n["subject"]), 400), body = Json.Str(n["body"]) });
    }

    public async Task<long> QueueTestAsync(string channel, string to, string userId)
    {
        await using var c = await _db.OpenAsync();
        var id = await c.ExecuteScalarAsync<long>("""
            INSERT INTO outbound_messages (user_id, event_code, channel, recipient, subject, body, status)
            VALUES (@userId, 'TEST', @channel, @to, 'SPAR Workplace test message', 'This is a test message from SPAR Workplace. If you received it, this channel works.', 'PENDING')
            RETURNING id
            """, new { userId, channel, to });
        _incoming.Writer.TryWrite(new JsonObject()); // wake the worker
        return id;
    }

    // ------------------------------------------------------------------ send

    private async Task SendDueAsync(CancellationToken ct)
    {
        await using var c = await _db.OpenAsync();
        var due = (await c.QueryAsync<(long Id, string Channel, string Recipient, string? Subject, string? Body, int Attempts, string? EventCode)>(
            "SELECT id, channel, recipient, subject, body, attempts, event_code FROM outbound_messages WHERE status = 'PENDING' AND next_try_at <= now() ORDER BY id LIMIT 25")).ToList();
        if (due.Count == 0) return;
        var s = await _settings.GetAsync();
        var link = s.PublicUrl.Trim().TrimEnd('/');
        foreach (var m in due)
        {
            if (!_send && m.EventCode != "TEST") // a channel test typed in by the administrator is still sent
            {
                await c.ExecuteAsync("UPDATE outbound_messages SET status = 'SKIPPED', last_error = 'Test site – messages to people are not sent' WHERE id = @Id", new { m.Id });
                continue;
            }
            try
            {
                await _senders.SendAsync(s, new OutMessage(m.Channel, m.Recipient, m.Subject ?? "SPAR", m.Body ?? "", link.Length > 0 ? link + "/" : ""), ct);
                await c.ExecuteAsync("UPDATE outbound_messages SET status = 'SENT', attempts = attempts + 1, sent_at = now(), last_error = NULL WHERE id = @Id", new { m.Id });
            }
            catch (Exception e) when (!ct.IsCancellationRequested)
            {
                var attempts = m.Attempts + 1;
                var final = attempts > Backoff.Length;
                await c.ExecuteAsync("UPDATE outbound_messages SET status = @st, attempts = @attempts, last_error = @err, next_try_at = @next WHERE id = @Id",
                    new { m.Id, st = final ? "FAILED" : "PENDING", attempts, err = Trim(e.Message, 1000), next = DateTime.UtcNow + (final ? TimeSpan.Zero : Backoff[attempts - 1]) });
                _log.LogWarning("{Channel} message {Id} to {To} failed (attempt {N}): {Error}", m.Channel, m.Id, m.Recipient, attempts, e.Message);
            }
        }
    }

    // ------------------------------------------------------------------ workflow reminders and escalation

    private async Task WorkflowScanAsync()
    {
        var steps = _store.List("workflowSteps").ToDictionary(s => Json.Str(s["id"]));
        var marks = _store.List("workflowEscalations").Select(m => Json.Str(m["id"])).ToHashSet();
        var writes = new List<ChangeIn>();
        // access-request / transfer approvals, and digital forms (whose steps may name a person and carry their own reminder settings)
        var pending = _store.List("workflowInstances").Where(w => Json.Str(w["state"]) == "PENDING").Select(w => (W: w, Form: false))
            .Concat(_store.List("formSubmissions").Where(f => Json.Str(f["status"]) == "PENDING").Select(f => (W: f, Form: true)));
        foreach (var (wi, isForm) in pending)
        {
            if (wi["steps"] is not JsonArray arr) continue;
            var idx = (int)(Json.Num(wi["currentIndex"]) ?? 0);
            if (idx < 0 || idx >= arr.Count || arr[idx] is not JsonObject cur) continue;
            if (!steps.TryGetValue(Json.Str(cur["stepId"]), out var def)) { if (!isForm) continue; def = cur; }
            var link = isForm ? new JsonObject { ["m"] = "eforms", ["p"] = new JsonObject { ["id"] = Json.Str(wi["id"]) } } : new JsonObject { ["m"] = "approvals", ["p"] = new JsonObject() };
            var where = isForm ? "SPAR Workplace › Digital Forms" : "SPAR Workplace › Approvals";
            var sinceText = idx > 0 && arr[idx - 1] is JsonObject prev ? Json.Str(prev["actedDate"]) : Json.Str(wi["submittedAt"]) is { Length: > 0 } sa ? sa : Json.Str(wi["createdDate"]);
            if (!DateTime.TryParse(sinceText, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out var since)) continue;
            var hours = (DateTime.UtcNow - since).TotalHours;
            var wid = Json.Str(wi["id"]);
            var loc = Json.Str(wi["locationId"]);
            var requester = Json.Str(wi["requesterId"]);
            var stepName = Json.Str(cur["name"]);
            void Notify(string roleId, string code, string subject, string body, string markId, string userId = "")
            {
                var perm = code == "WF_REMINDER" ? Json.Str(cur["perm"]) : "";
                var pos = code == "WF_REMINDER" && isForm ? Json.Str(cur["positionId"]) : "";   // a position: whoever holds it (or acts for it) today
                var users = (userId.Length > 0 ? [userId]
                    : pos.Length > 0 ? ApprovalPositions.Holders(c => _store.List(c), pos, ApprovalPositions.CtxOf(wi, c => _store.List(c)))
                    : perm.Length > 0 ? UsersWithPermission(perm).Where(u => loc.Length == 0 || _store.FilterFor(u).LocationInScope(loc))
                    : UsersWithRole(roleId, loc)).Where(u => u != requester || Json.Str(cur["type"]) == "TASK").ToList();
                foreach (var u in users)
                    writes.Add(new("notifications", AuthService.NewId("NTF"), 0, new JsonObject
                    {
                        ["id"] = "", ["userId"] = u, ["subject"] = subject, ["body"] = body, ["ts"] = AuthService.NowIso(), ["read"] = false, ["code"] = code,
                        ["link"] = link.DeepClone(),
                    }));
                writes.Add(new("workflowEscalations", markId, 0, new JsonObject { ["id"] = markId, ["workflowInstanceId"] = wid, ["stepIndex"] = idx, ["type"] = code, ["at"] = AuthService.NowIso(), ["notified"] = users.Count }));
                marks.Add(markId);
            }
            var remind = Json.Num(def["remindAfterHours"]) ?? 0;
            var escalate = Json.Num(def["escalateAfterHours"]) ?? 0;
            var escRole = Json.Str(def["escalateToRoleId"]);
            if (remind > 0 && hours >= remind && !marks.Contains($"{wid}-{idx}-R"))
                Notify(Json.Str(cur["roleId"]), "WF_REMINDER", "Reminder: approval waiting – " + stepName,
                    $"An approval step ({stepName}{(isForm ? ", " + Json.Str(wi["formNo"]) : "")}) has been waiting for {Math.Floor(hours)} hours. Please approve or reject it in {where}.", $"{wid}-{idx}-R", Json.Str(cur["userId"]));
            if (escalate > 0 && escRole.Length > 0 && hours >= escalate && !marks.Contains($"{wid}-{idx}-E"))
                Notify(escRole, "WF_ESCALATION", "Escalation: approval overdue – " + stepName,
                    $"The approval step “{stepName}”{(isForm ? " of " + Json.Str(wi["formNo"]) : "")} has not been acted on for {Math.Floor(hours)} hours and has been escalated to you. Please follow it up in {where}.", $"{wid}-{idx}-E");
        }
        // give each new notification its own id field
        foreach (var w in writes.Where(w => w.C == "notifications")) ((JsonObject)w.Data!)["id"] = w.Id;
        if (writes.Count > 0) await _store.ApplyAsync(Actor.System(), writes, new() { Trusted = true });
    }

    /// <summary>
    /// SLA escalation matrix (Helpdesk Configuration › SLA escalation levels): when an open ticket has used the set
    /// percentage of its response or resolution time, the technician, the support group and / or a role are notified.
    /// Each level fires once per ticket; if several levels are already passed (e.g. after downtime) only the highest is sent.
    /// </summary>
    private async Task SlaScanAsync()
    {
        var levels = _store.List("slaEscalationLevels").Where(l => Json.Str(l["status"]) == "ACTIVE").ToList();
        if (levels.Count == 0) return;
        var statuses = _store.List("ticketStatuses").ToDictionary(s => Json.Str(s["id"]));
        var marks = _store.List("slaEscalations").Select(m => Json.Str(m["id"])).ToHashSet();
        var groups = _store.List("technicianAssignments").Where(a => Json.Str(a["status"]) == "ACTIVE")
            .GroupBy(a => Json.Str(a["supportGroupId"])).ToDictionary(g => g.Key, g => g.Select(a => Json.Str(a["userId"])).ToList());
        var locations = _store.List("locations").ToDictionary(l => Json.Str(l["id"]), l => Json.Str(l["name"]));
        var priorities = _store.List("priorities").ToDictionary(p => Json.Str(p["id"]), p => Json.Str(p["name"]));
        static bool Iso(JsonNode? n, out DateTime d) => DateTime.TryParse(Json.Str(n), CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out d);
        var now = DateTime.UtcNow;
        var writes = new List<ChangeIn>();
        foreach (var t in _store.List("helpdeskTickets"))
        {
            if (t["sla"] is not JsonObject s || Json.Str(s["policyId"]).Length == 0 || Json.Str(s["pausedSince"]).Length > 0) continue;
            if (!statuses.TryGetValue(Json.Str(t["statusId"]), out var st) || !Json.Bool(st["isOpen"])) continue;
            if (!Iso(s["start"], out var start)) continue;
            var paused = TimeSpan.FromMilliseconds(Json.Num(s["pausedMs"]) ?? 0);
            var tid = Json.Str(t["id"]);
            foreach (var target in new[] { "RESPONSE", "RESOLUTION" })
            {
                if (Json.Str(s[target == "RESPONSE" ? "firstResponseAt" : "resolvedAt"]).Length > 0) continue;
                if (!Iso(s[target == "RESPONSE" ? "firstResponseDue" : "resolutionDue"], out var due)) continue;
                var reached = levels
                    .Where(l => (Json.Str(l["target"]) is { Length: > 0 } tg ? tg : "RESOLUTION") == target)
                    .Where(l => Json.Str(l["priorityId"]) is not { Length: > 0 } p || p == Json.Str(t["priorityId"]))
                    .Select(l => (L: l, Pct: Json.Num(l["percent"]) ?? 100))
                    .Where(x => now >= start + TimeSpan.FromTicks((long)((due - start).Ticks * x.Pct / 100)) + (target == "RESOLUTION" ? paused : TimeSpan.Zero))
                    .OrderBy(x => x.Pct).ToList();
                if (reached.Count == 0) continue;
                var top = reached[^1];
                var topMark = $"{tid}-{Json.Str(top.L["id"])}";
                if (marks.Contains(topMark)) continue;
                foreach (var (l, _) in reached.Take(reached.Count - 1))
                {
                    var m = $"{tid}-{Json.Str(l["id"])}";
                    if (marks.Add(m)) writes.Add(new("slaEscalations", m, 0, new JsonObject { ["id"] = m, ["ticketId"] = tid, ["levelId"] = Json.Str(l["id"]), ["target"] = target, ["at"] = AuthService.NowIso(), ["notified"] = 0, ["skipped"] = true }));
                }
                var users = new HashSet<string>();
                if (Json.Bool(top.L["notifyTechnician"]) && Json.Str(t["technicianUserId"]) is { Length: > 0 } tech) users.Add(tech);
                if (Json.Bool(top.L["notifyGroup"]) && groups.TryGetValue(Json.Str(t["supportGroupId"]), out var gu)) users.UnionWith(gu);
                users.UnionWith(UsersWithRole(Json.Str(top.L["notifyRoleId"]), ""));
                var level = Json.Num(top.L["level"]) ?? 1;
                var what = target == "RESPONSE" ? "first response" : "resolution";
                var subject = $"SLA escalation L{level}: {Json.Str(t["ticketNo"])}";
                var body = $"{Json.Str(t["ticketNo"])} – {Json.Str(t["title"])} ({priorities.GetValueOrDefault(Json.Str(t["priorityId"]), "")}, {locations.GetValueOrDefault(Json.Str(t["locationId"]), "")}) has used {top.Pct:0}% of its {what} time. Target: {due.ToLocalTime():dd MMM yyyy HH:mm}. Please act now.";
                foreach (var u in users)
                {
                    var nid = AuthService.NewId("NTF");
                    writes.Add(new("notifications", nid, 0, new JsonObject
                    {
                        ["id"] = nid, ["userId"] = u, ["subject"] = subject, ["body"] = body, ["ts"] = AuthService.NowIso(), ["read"] = false, ["code"] = "SLA_ESCALATION",
                        ["link"] = new JsonObject { ["m"] = "hd-ticket", ["p"] = new JsonObject { ["id"] = tid } },
                    }));
                }
                marks.Add(topMark);
                writes.Add(new("slaEscalations", topMark, 0, new JsonObject { ["id"] = topMark, ["ticketId"] = tid, ["levelId"] = Json.Str(top.L["id"]), ["level"] = level, ["target"] = target, ["percent"] = top.Pct, ["at"] = AuthService.NowIso(), ["notified"] = users.Count }));
            }
        }
        if (writes.Count > 0) await _store.ApplyAsync(Actor.System(), writes, new() { Trusted = true });
    }

    /// <summary>Contract renewal reminders: once when a contract enters its notice period, once more 14 days before it ends.</summary>
    private async Task ContractScanAsync()
    {
        var marks = _store.List("systemAlerts").Select(m => Json.Str(m["id"])).ToHashSet();
        var suppliers = _store.List("suppliers").ToDictionary(s => Json.Str(s["id"]), s => Json.Str(s["name"]));
        var writes = new List<ChangeIn>();
        var today = DateTime.Now.Date; // business date of the server PC (e.g. Sri Lanka time), not the UTC date
        List<string>? managers = null;
        foreach (var c in _store.List("serviceContracts"))
        {
            if (Json.Str(c["status"]) != "ACTIVE" || Json.Str(c["renewalStatus"]) is "RENEWED" or "NOT_RENEWING") continue;
            if (!DateTime.TryParse(Json.Str(c["end"]), CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out var end)) continue;
            var left = (end.Date - today).TotalDays;
            var notice = Json.Num(c["renewalNoticeDays"]) is > 0 and var n ? n : 60;
            var stage = left < 0 ? "" : left <= 14 ? "FINAL" : left <= notice ? "NOTICE" : "";
            if (stage.Length == 0) continue;
            var id = $"{Json.Str(c["id"])}-RENEW-{stage}";
            if (marks.Contains(id)) continue;
            managers ??= UsersWithPermission("WARRANTY_MANAGE").ToList();
            var subject = $"Contract renewal due: {Json.Str(c["contractNo"])}";
            var body = $"{Json.Str(c["name"])} with {suppliers.GetValueOrDefault(Json.Str(c["supplierId"]), "the supplier")} ends on {end:dd MMM yyyy} ({left:0} days). Renew it or record that it will not be renewed in AMC & Vendor Contracts › Renewals.";
            foreach (var u in managers)
            {
                var nid = AuthService.NewId("NTF");
                writes.Add(new("notifications", nid, 0, new JsonObject { ["id"] = nid, ["userId"] = u, ["subject"] = subject, ["body"] = body, ["ts"] = AuthService.NowIso(), ["read"] = false, ["code"] = "CONTRACT_RENEWAL", ["link"] = new JsonObject { ["m"] = "amc", ["p"] = new JsonObject { ["t"] = "renewals" } } }));
            }
            marks.Add(id);
            writes.Add(new("systemAlerts", id, 0, new JsonObject { ["id"] = id, ["type"] = "CONTRACT_RENEWAL", ["contractId"] = Json.Str(c["id"]), ["at"] = AuthService.NowIso(), ["notified"] = managers.Count }));
        }
        if (writes.Count > 0) await _store.ApplyAsync(Actor.System(), writes, new() { Trusted = true });
    }

    /// <summary>
    /// Regulated equipment (scales): licence expiry at the licence type's reminder days (default 90, 60, 30, 7) and weekly once
    /// expired; calibration due at 30 and 7 days and weekly once overdue; warranty end at 60 and 30 days. Sent to the asset team
    /// and the store's managers for that store only. Each reminder is sent once (systemAlerts mark).
    /// </summary>
    private async Task ComplianceScanAsync()
    {
        var assets = _store.List("items").Where(a => Json.Str(a["categoryId"]) == "CAT-ASSET").ToList();
        if (assets.Count == 0) return;
        var regulatedTypes = _store.List("assetTypes").Where(t => t["regulated"] is JsonValue v && v.TryGetValue<bool>(out var b) && b).Select(t => Json.Str(t["id"])).ToHashSet();
        if (regulatedTypes.Count == 0) return;
        var finalStages = _store.List("assetLifecycleStages").Where(s => s["isFinal"] is JsonValue v && v.TryGetValue<bool>(out var b) && b).Select(s => Json.Str(s["id"])).ToHashSet();
        var live = assets.Where(a => regulatedTypes.Contains(Json.Str(a["typeId"])) && !finalStages.Contains(Json.Str(a["lifecycleStageId"])))
                         .ToDictionary(a => Json.Str(a["id"]));
        if (live.Count == 0) return;
        var marks = _store.List("systemAlerts").Select(m => Json.Str(m["id"])).ToHashSet();
        var licTypes = _store.List("complianceLicenceTypes").ToDictionary(t => Json.Str(t["id"]));
        var writes = new List<ChangeIn>();
        var today = DateTime.Now.Date;
        var holders = new Dictionary<string, List<string>>();
        var filters = new Dictionary<string, ScopeFilter>();
        IEnumerable<string> For(string loc, params string[] permsNeeded)
        {
            var users = new HashSet<string>();
            foreach (var p in permsNeeded)
                foreach (var u in holders.TryGetValue(p, out var l) ? l : holders[p] = UsersWithPermission(p).ToList())
                {
                    var f = filters.TryGetValue(u, out var x) ? x : filters[u] = _store.FilterFor(u);
                    if (loc.Length == 0 || f.LocationInScope(loc)) users.Add(u);
                }
            return users;
        }
        static DateTime? D(JsonNode? n) => DateTime.TryParse(Json.Str(n), CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d.Date : null;
        void Alert(string markId, IEnumerable<string> users, string code, string subject, string body, JsonObject link)
        {
            if (marks.Contains(markId)) return;
            var list = users.ToList();
            foreach (var u in list)
            {
                var nid = AuthService.NewId("NTF");
                writes.Add(new("notifications", nid, 0, new JsonObject { ["id"] = nid, ["userId"] = u, ["subject"] = subject, ["body"] = body, ["ts"] = AuthService.NowIso(), ["read"] = false, ["code"] = code, ["link"] = link.DeepClone() }));
            }
            marks.Add(markId);
            writes.Add(new("systemAlerts", markId, 0, new JsonObject { ["id"] = markId, ["type"] = code, ["at"] = AuthService.NowIso(), ["notified"] = list.Count }));
        }
        JsonObject AssetLink(string id) => new() { ["m"] = "as-asset", ["p"] = new JsonObject { ["id"] = id, ["tab"] = "compliance" } };
        string Name(JsonObject a) => $"{Json.Str(a["tag"])} {Json.Str(a["name"])}".Trim();

        // licences: the active one per asset
        foreach (var l in _store.List("assetLicences"))
        {
            if (Json.Str(l["status"]) != "ACTIVE" || !live.TryGetValue(Json.Str(l["assetId"]), out var a) || D(l["expiryDate"]) is not { } exp) continue;
            var left = (int)(exp - today).TotalDays;
            var loc = Json.Str(a["locationId"]);
            var lid = Json.Str(l["id"]);
            if (left < 0)
            {
                var week = -left / 7;
                Alert($"ALR-LICX-{lid}-{week}", For(loc, "REG_LICENCE_MANAGE", "REG_ROUTINE_CHECK"), "REG_LIC_EXPIRED", $"Licence expired: {Name(a)}",
                    $"Licence {Json.Str(l["licNo"])} for {Name(a)} expired on {exp:dd MMM yyyy} ({-left} days ago). Renew it before the scale is used for trade.", AssetLink(Json.Str(a["id"])));
                continue;
            }
            var days = (licTypes.TryGetValue(Json.Str(l["licenceTypeId"]), out var lt) ? Json.Str(lt["reminderDays"]) : "")
                .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Select(s => int.TryParse(s, out var n) ? n : -1).Where(n => n > 0).ToList();
            if (days.Count == 0) days = [90, 60, 30, 7];
            var due = days.Where(n => left <= n).DefaultIfEmpty(-1).Min();
            if (due < 0) continue;
            Alert($"ALR-LIC-{lid}-{due}", For(loc, "REG_LICENCE_MANAGE", "REG_ROUTINE_CHECK"), "REG_LIC_EXPIRY", $"Licence expires in {left} days: {Name(a)}",
                $"Licence {Json.Str(l["licNo"])} for {Name(a)} expires on {exp:dd MMM yyyy}. Arrange the renewal now.", AssetLink(Json.Str(a["id"])));
        }

        // calibration: the latest recorded calibration of each asset decides the next due date
        var latest = _store.List("assetCalibrations").Where(x => Json.Str(x["status"]) != "CANCELLED")
            .GroupBy(x => Json.Str(x["assetId"])).ToDictionary(g => g.Key, g => g.OrderByDescending(x => Json.Str(x["calDate"])).First());
        foreach (var (id, a) in live)
        {
            if (!latest.TryGetValue(id, out var cal) || D(cal["nextDueDate"]) is not { } next) continue;
            var left = (int)(next - today).TotalDays;
            var loc = Json.Str(a["locationId"]);
            var cid = Json.Str(cal["id"]);
            if (left < 0)
                Alert($"ALR-CALX-{cid}-{-left / 7}", For(loc, "CALIBRATION_MANAGE", "REG_ROUTINE_CHECK"), "REG_CAL_OVERDUE", $"Calibration overdue: {Name(a)}",
                    $"{Name(a)} was due for calibration on {next:dd MMM yyyy} ({-left} days ago).", AssetLink(id));
            else if (left <= 30)
                Alert($"ALR-CAL-{cid}-{(left <= 7 ? 7 : 30)}", For(loc, "CALIBRATION_MANAGE", "REG_ROUTINE_CHECK"), "REG_CAL_DUE", $"Calibration due in {left} days: {Name(a)}",
                    $"{Name(a)} is due for calibration on {next:dd MMM yyyy}. Book the vendor visit.", AssetLink(id));
        }

        // warranty end of regulated assets
        foreach (var (id, a) in live)
        {
            if (D(a["warrantyEnd"]) is not { } end) continue;
            var left = (int)(end - today).TotalDays;
            if (left < 0 || left > 60) continue;
            Alert($"ALR-WAR-{id}-{(left <= 30 ? 30 : 60)}-{end:yyyyMMdd}", For(Json.Str(a["locationId"]), "REG_LICENCE_MANAGE"), "REG_WARRANTY_EXPIRY", $"Warranty ends in {left} days: {Name(a)}",
                $"The warranty of {Name(a)} ends on {end:dd MMM yyyy}. Raise any warranty repairs before then.", AssetLink(id));
        }
        if (writes.Count == 0) return;
        _log.LogInformation("Regulated equipment reminders: {Count} notification records written", writes.Count);
        await _store.ApplyAsync(Actor.System(), writes, new() { Trusted = true });
    }

    /// <summary>
    /// Invoices: a reminder to whoever holds an invoice when it has waited longer than the target for its stage
    /// (System settings › invoiceSla, days), and to Finance before / when the payment due date passes. Each alert is sent once.
    /// </summary>
    private async Task InvoiceScanAsync()
    {
        var invoices = _store.List("invoices");
        if (invoices.Count == 0) return;
        var sla = (_store.Get("__doc", "settings") as JsonObject)?["invoiceSla"] as JsonObject;
        double Days(string stage, double d) => Json.Num(sla?[stage]) ?? d;
        var marks = _store.List("systemAlerts").Select(m => Json.Str(m["id"])).ToHashSet();
        var writes = new List<ChangeIn>();
        var now = DateTime.UtcNow;
        var holders = new Dictionary<string, List<string>>();
        List<string> With(string perm) => holders.TryGetValue(perm, out var l) ? l : holders[perm] = UsersWithPermission(perm).ToList();
        void Alert(string markId, IEnumerable<string> users, string code, string subject, string body, string invId)
        {
            var list = users.Distinct().ToList();
            foreach (var u in list)
            {
                var nid = AuthService.NewId("NTF");
                writes.Add(new("notifications", nid, 0, new JsonObject { ["id"] = nid, ["userId"] = u, ["subject"] = subject, ["body"] = body, ["ts"] = AuthService.NowIso(), ["read"] = false, ["code"] = code, ["link"] = new JsonObject { ["m"] = "inv", ["p"] = new JsonObject { ["id"] = invId } } }));
            }
            marks.Add(markId);
            writes.Add(new("systemAlerts", markId, 0, new JsonObject { ["id"] = markId, ["type"] = code, ["invoiceId"] = invId, ["at"] = AuthService.NowIso(), ["notified"] = list.Count }));
        }
        static bool Iso(string s, out DateTime d) => DateTime.TryParse(s, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out d);
        foreach (var inv in invoices)
        {
            var id = Json.Str(inv["id"]); var stage = Json.Str(inv["stage"]); var reg = Json.Str(inv["registerNo"]);
            var who = stage switch
            {
                "DEPT_REVIEW" => Json.Str(inv["deptHeadUserId"]) is { Length: > 0 } h ? [h] : With("INV_DEPT_APPROVE"),
                "FIN_ACK" => With("INV_FIN_ACK"), "FIN_REVIEW" => With("INV_FIN_APPROVE"), "PAYMENT" => With("INV_PAY"), "BUDGET_APPROVAL" => With("INV_BUDGET_OVERRIDE"),
                "RETURNED" or "CLARIFICATION" or "DOCS_REQUESTED" or "INFO_REQUESTED" => [Json.Str(inv["requesterId"])],
                _ => null,
            };
            var target = stage switch { "BUDGET_APPROVAL" => Days("BUDGET_APPROVAL", 2), "DEPT_REVIEW" => Days("DEPT_REVIEW", 3), "FIN_ACK" => Days("FIN_ACK", 2), "FIN_REVIEW" => Days("FIN_REVIEW", 5), "PAYMENT" => Days("PAYMENT", 7), _ => Days("REQUESTER", 5) };
            if (who != null && Iso(Json.Str(inv["stageAt"]), out var since) && (now - since).TotalDays >= target)
            {
                var m = $"{id}-{stage}-{Json.Str(inv["stageAt"])}";
                if (!marks.Contains(m)) Alert(m, who, "INV_OVERDUE", $"Invoice waiting: {reg}", $"{reg} ({Json.Str(inv["supplierName"])}, invoice {Json.Str(inv["invoiceNo"])}) has been waiting {Math.Floor((now - since).TotalDays)} days at “{stage.Replace('_', ' ').ToLowerInvariant()}”. Please act on it.", id);
            }
            // payment due date: 3 days before and when passed, until paid
            if (stage is not ("PAID" or "ARCHIVED" or "CANCELLED" or "REJECTED" or "DRAFT") && Iso(Json.Str(inv["dueDate"]), out var due))
            {
                var localToday = DateTime.Now.Date; // due dates are local business dates
                var key = (due.Date - localToday).TotalDays < 0 ? "PASTDUE" : (due.Date - localToday).TotalDays <= 3 ? "DUE" : "";
                var m = $"{id}-{key}";
                if (key.Length > 0 && !marks.Contains(m))
                    Alert(m, With("INV_PAY").Concat(With("INV_FIN_APPROVE")), "INV_PAYMENT_DUE", key == "DUE" ? $"Payment due soon: {reg}" : $"Payment overdue: {reg}",
                        $"{reg} – {Json.Str(inv["supplierName"])} invoice {Json.Str(inv["invoiceNo"])}, LKR {Json.Num(inv["grandTotal"]) ?? 0:N2}, is due on {due:dd MMM yyyy}. Current stage: {stage.Replace('_', ' ').ToLowerInvariant()}.", id);
            }
        }
        // budgets: alert once when an active budget reaches its threshold and once when it is exceeded
        // (for monthly repair budgets: per month), counting committed and actual spend
        var bs = BudgetCalc.Read(_store.Get("__doc", "settings"));
        var commitments = _store.List("budgetCommitments");
        var depts = _store.List("departments").ToDictionary(d => Json.Str(d["id"]), d => Json.Str(d["headUserId"]));
        foreach (var b in _store.List("budgets").Where(b => Json.Str(b["status"]) == "ACTIVE"))
        {
            bool monthly = Json.Str(b["type"]) == "MONTHLY_REPAIR";
            var used = invoices.Where(x => BudgetCalc.Matches(b, x, bs) && (BudgetCalc.CommittedStages.Contains(Json.Str(x["stage"])) || BudgetCalc.ActualStages.Contains(Json.Str(x["stage"]))))
                .GroupBy(x => monthly ? BudgetCalc.MonthIndex(Json.Str(x["invoiceDate"]), bs.FyStart) : -1);
            foreach (var g in used)
            {
                double alloc = monthly ? (b["months"] is JsonArray ms && g.Key < ms.Count ? Json.Num(ms[g.Key]) ?? 0 : 0) : Json.Num(b["amount"]) ?? 0;
                var spent = g.Sum(x => BudgetCalc.Amount(x, bs.Net)) + BudgetCalc.RequestCommitted(b, commitments, g.Key, bs);
                var pct = alloc > 0 ? spent / alloc * 100 : spent > 0 ? 999 : 0;
                var thr = Json.Num(b["thresholdPct"]) is > 0 and var t ? t : bs.Threshold;
                var level = spent > alloc + 0.005 ? "RED" : pct >= thr ? "AMBER" : "";
                if (level.Length == 0) continue;
                var m = $"{Json.Str(b["id"])}-v{Json.Num(b["version"]) ?? 1}-{(monthly ? "M" + g.Key : "Y")}-{level}";
                if (marks.Contains(m)) continue;
                var who = With("INV_BUDGET_MANAGE").Concat(With("BUDGET_MGMT_APPROVE")).Concat(depts.TryGetValue(Json.Str(b["departmentId"]), out var h) && h.Length > 0 ? [h] : []);
                var period = monthly ? $" for month {g.Key + 1} of the financial year" : "";
                var bid = Json.Str(b["id"]);
                foreach (var u in who.Distinct())
                {
                    var nid = AuthService.NewId("NTF");
                    writes.Add(new("notifications", nid, 0, new JsonObject { ["id"] = nid, ["userId"] = u, ["subject"] = (level == "RED" ? "Budget exceeded: " : "Budget threshold reached: ") + Json.Str(b["name"]),
                        ["body"] = $"{Json.Str(b["name"])}{period}: LKR {spent:N2} committed and spent of LKR {alloc:N2} ({pct:0.#}%).", ["ts"] = AuthService.NowIso(), ["read"] = false,
                        ["code"] = level == "RED" ? "BUDGET_EXCEEDED" : "BUDGET_THRESHOLD", ["link"] = new JsonObject { ["m"] = "budgets", ["p"] = new JsonObject { ["id"] = bid } } }));
                }
                marks.Add(m);
                writes.Add(new("systemAlerts", m, 0, new JsonObject { ["id"] = m, ["type"] = level == "RED" ? "BUDGET_EXCEEDED" : "BUDGET_THRESHOLD", ["budgetId"] = bid, ["at"] = AuthService.NowIso(), ["pct"] = Math.Round(pct, 1) }));
            }
        }
        if (writes.Count > 0) await _store.ApplyAsync(Actor.System(), writes, new() { Trusted = true });
    }

    private IEnumerable<string> UsersWithPermission(string code)
    {
        var roles = _store.List("rolePermissions").Where(rp => Json.Str(rp["permissionId"]) == "PRM-" + code && Json.Str(rp["status"]) is "" or "ACTIVE").Select(rp => Json.Str(rp["roleId"])).ToHashSet();
        var holders = _store.List("userRoleAssignments").Where(a => roles.Contains(Json.Str(a["roleId"])) && Json.Str(a["status"]) == "ACTIVE").Select(a => Json.Str(a["userId"])).ToHashSet();
        return _store.List("users").Where(u => Json.Str(u["status"]) == "ACTIVE" && holders.Contains(Json.Str(u["id"]))).Select(u => Json.Str(u["id"]));
    }

    private IEnumerable<string> UsersWithRole(string roleId, string locationId)
    {
        if (roleId.Length == 0) return [];
        var holders = _store.List("userRoleAssignments").Where(a => Json.Str(a["roleId"]) == roleId && Json.Str(a["status"]) == "ACTIVE").Select(a => Json.Str(a["userId"])).ToHashSet();
        return _store.List("users").Where(u => Json.Str(u["status"]) == "ACTIVE" && holders.Contains(Json.Str(u["id"])))
            .Select(u => Json.Str(u["id"])).Where(uid => locationId.Length == 0 || _store.FilterFor(uid).LocationInScope(locationId)).ToList();
    }

    public async Task<IEnumerable<dynamic>> LogAsync(int top)
    {
        await using var c = await _db.OpenAsync();
        return await c.QueryAsync("""SELECT id AS "Id", event_code AS "EventCode", channel AS "Channel", recipient AS "Recipient", subject AS "Subject", status AS "Status", attempts AS "Attempts", last_error AS "LastError", created_at AS "CreatedAt", sent_at AS "SentAt", user_id AS "UserId" FROM outbound_messages ORDER BY id DESC LIMIT @top""", new { top });
    }
    public async Task RetryAsync(long id)
    {
        await using var c = await _db.OpenAsync();
        await c.ExecuteAsync("UPDATE outbound_messages SET status = 'PENDING', attempts = 0, next_try_at = now() WHERE id = @id AND status = 'FAILED'", new { id });
        _incoming.Writer.TryWrite(new JsonObject());
    }
    private static string Trim(string s, int n) => s.Length <= n ? s : s[..n];
}
