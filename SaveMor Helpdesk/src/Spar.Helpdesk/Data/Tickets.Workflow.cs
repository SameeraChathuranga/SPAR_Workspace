using System.Text.Json.Nodes;
using Dapper;
using Microsoft.Data.SqlClient;

namespace Spar.Helpdesk.Data;

/// <summary>
/// Partner Portal workflow: myPOS intake (accept / reject / transfer), external ticket number, moves between SPAR and myPOS,
/// collaborating groups (Master Data), hold, escalate, link. Every decision is kept in hd.TicketDecisions and the audit log;
/// nothing is deleted. Reasons come from the admin-editable lists in settings "workflow".
/// </summary>
public sealed partial class Tickets
{
    public const string OpenSql = "'NEW','IN_PROGRESS','PENDING_CUSTOMER','PENDING_VENDOR','PENDING_APPROVAL','PENDING_REVIEW','ACCEPTED','PENDING_SPAR','PENDING_MD','ON_HOLD'";
    private static readonly string[] AllowedInReview = ["mp-accept", "mp-reject", "mp-transfer", "cancel", "collab-add", "collab-remove", "collab-done", "link", "confirm", "rate"];

    private string ReasonLabel(string list, string code)
    {
        if (_settings.Get("workflow")[list] is JsonArray a)
            foreach (var x in a.OfType<JsonObject>()) if (U.Str(x["code"]) == code) return U.Str(x["label"]);
        return code;
    }
    private bool ReasonValid(string list, string code) => _settings.Get("workflow")[list] is JsonArray a && a.OfType<JsonObject>().Any(x => U.Str(x["code"]) == code && !(x["active"] is JsonValue v && v.TryGetValue<bool>(out var on) && !on));

    private static Task Decision(SqlConnection c, SqlTransaction tx, int ticketId, string kind, Actor a, string fromStatus, string toStatus, string? fromProvider, string? toProvider, string? code, string? reason, string? slaNote = null) =>
        c.ExecuteAsync("INSERT hd.TicketDecisions(TicketId,Kind,ByUser,FromOrgId,At,FromStatus,ToStatus,FromProvider,ToProvider,ReasonCode,Reason,SlaNote) VALUES(@ticketId,@kind,@by,@org,SYSUTCDATETIME(),@fromStatus,@toStatus,@fromProvider,@toProvider,@code,@reason,@slaNote)",
            new { ticketId, kind, by = a.Id, org = a.OrgId, fromStatus, toStatus, fromProvider, toProvider, code, reason, slaNote }, tx);
    private static async Task<IEnumerable<int>> GroupUsers(SqlConnection c, SqlTransaction tx, string group) =>
        group == "MD" ? await c.QueryAsync<int>("SELECT Id FROM hd.Users WHERE Role IN ('MD_PROCESSOR','MD_APPROVER') AND Status='ACTIVE'", transaction: tx) : [];
    private static Task<IEnumerable<int>> Supervisors(SqlConnection c, SqlTransaction tx) => c.QueryAsync<int>("SELECT Id FROM hd.Users WHERE Role IN ('SPAR_SUPERVISOR','SPAR_ADMIN') AND Status='ACTIVE'", transaction: tx);

    /// <summary>A move to another topic; to the other team it is a transfer: same number, same SLA clock, and myPOS must review what it receives.</summary>
    private async Task<(int, string?)> MoveAsync(SqlConnection c, SqlTransaction tx, Actor a, TicketRow t, int? rt, string code, string reason, string partnerNote, string url)
    {
        var row = await c.QuerySingleOrDefaultAsync<(int Id, int ServiceId, string Name, int? TeamId)>("SELECT Id,ServiceId,Name,TeamId FROM hd.RequestTypes WHERE Id=@rt AND Status='ACTIVE'", new { rt }, tx);
        if (row.Id == 0) return (400, "Choose the issue type.");
        var transfer = row.ServiceId != t.ServiceId;
        var full = (code.Length > 0 ? ReasonLabel("transferReasons", code) + (reason.Length > 0 ? ": " : "") : "") + reason;
        if (transfer && full.Length < 3) return (400, "Give the reason for moving the ticket to another service.");
        var to = await c.QuerySingleAsync<(string Provider, int? VendorOrgId, int? DefaultTeamId, string Name)>("SELECT Provider,VendorOrgId,DefaultTeamId,Name FROM hd.Services WHERE Id=@ServiceId", new { row.ServiceId }, tx);
        var side = to.Provider != t.Provider;
        if (side && to.Provider == "MYPOS" && to.VendorOrgId == null) return (400, "myPOS support is not set up for that topic (Admin › Services: vendor).");
        var team = to.Provider == "MYPOS" ? null : row.TeamId ?? to.DefaultTeamId;
        var status = !side && t.Status != "REJECTED" ? t.Status : to.Provider == "MYPOS" ? "PENDING_REVIEW" : t.Status is "PENDING_REVIEW" or "ACCEPTED" or "REJECTED" or "PENDING_VENDOR" or "PENDING_SPAR" ? "NEW" : t.Status;
        await c.ExecuteAsync("""
            UPDATE hd.Tickets SET RequestTypeId=@rt,ServiceId=@ServiceId,TeamId=CASE WHEN @side=1 THEN @team ELSE ISNULL(@team,TeamId) END,AssigneeId=CASE WHEN @transfer=1 THEN NULL ELSE AssigneeId END,
              Provider=@provider,VendorOrgId=CASE WHEN @side=1 THEN @vendorOrg ELSE VendorOrgId END,VendorAssigneeId=CASE WHEN @side=1 THEN NULL ELSE VendorAssigneeId END,
              VendorStatus=CASE WHEN @side=1 THEN NULL ELSE VendorStatus END,Status=@status,ClosedAt=CASE WHEN @status<>'REJECTED' THEN NULL ELSE ClosedAt END,
              AcceptedAt=CASE WHEN @side=1 THEN NULL ELSE AcceptedAt END,AcceptedBy=CASE WHEN @side=1 THEN NULL ELSE AcceptedBy END WHERE Id=@Id
            """, new { rt, row.ServiceId, team, t.Id, transfer, side, provider = to.Provider, vendorOrg = to.Provider == "MYPOS" ? to.VendorOrgId : null, status }, tx);
        if (t.Status == "REJECTED") await c.ExecuteAsync("UPDATE hd.TicketSla SET Stopped=0 WHERE TicketId=@Id AND Party='CUSTOMER'", new { t.Id }, tx);
        if (!transfer) { await Event(c, tx, t.Id, a.Id, "INTERNAL", $"Category changed to {row.Name} by {a.Name}."); await Notify.Audit(c, tx, a.Id, a.Ip, "TICKET_RECATEGORISED", "Ticket", t.Id, $"{t.Number}: {row.Name}"); return (200, null); }
        await Decision(c, tx, t.Id, "TRANSFER", a, t.Status, status, t.Provider, to.Provider, code.Length > 0 ? code : null, full, "The SLA clock continues from the original start.");
        var team2 = to.Provider == "MYPOS" ? "myPOS" : "SPAR";
        // the reason stays with the staff; the store sees a neutral line, plus the note written for it
        await Event(c, tx, t.Id, a.Id, "PUBLIC", (side ? $"Your ticket was passed to {team2} support – {to.Name}." : $"Moved to {to.Name} ({row.Name}).") + (partnerNote.Length > 0 ? " " + partnerNote : ""));
        await Event(c, tx, t.Id, a.Id, "PARTNER", $"Transfer {(side ? t.Provider + " → " + to.Provider : "to " + to.Name)} by {a.Name}: {full}");
        var moved = (await LoadAsync(c, tx, t.Id))!;
        await _notify.ToUsersAsync(c, tx, await WatchersAsync(c, tx, moved), $"Transferred to you: {t.Number} {Prio(t.Priority)}", $"{t.Title}\n\n{full}", t.Id, url);
        await _notify.ToUsersAsync(c, tx, [t.ReporterId], $"{t.Number}: passed to {team2} support", partnerNote, t.Id, url);
        await Notify.Audit(c, tx, a.Id, a.Ip, "TICKET_TRANSFERRED", "Ticket", t.Id, $"{t.Number} {t.Provider} -> {to.Provider}: {full}");
        return (200, null);
    }

    /// <summary>Returns null when the action is not one of these. Commits its own work.</summary>
    private async Task<(int, string?)?> WorkflowAsync(SqlConnection c, SqlTransaction tx, Actor a, TicketRow t, string action, JsonObject b, string reason, string url)
    {
        async Task<(int, string?)?> Done(string audit, string details) { await Notify.Audit(c, tx, a.Id, a.Ip, audit, "Ticket", t.Id, $"{t.Number}: {details}"); await c.ExecuteAsync("UPDATE hd.Tickets SET UpdatedAt=SYSUTCDATETIME() WHERE Id=@Id", new { t.Id }, tx); await tx.CommitAsync(); LiveHub.TicketChanged(t.Id); return (200, null); }
        bool Open() => OpenStatuses.Contains(t.Status);
        var code = U.Clip(U.Str(b["reasonCode"]), 40);
        // a myPOS ticket under review is decided first: nobody works on it before it is accepted
        if (t.Status == "PENDING_REVIEW" && Staff(a, t) && !AllowedInReview.Contains(action) && action is "take" or "assign" or "start" or "wait" or "wait-spar" or "resolve" or "priority" or "hold" or "extref" or "recategorise" or "duplicate" or "escalate")
            return (400, "Accept, reject or transfer this ticket first.");
        switch (action)
        {
            case "mp-accept" when Staff(a, t) && t.Provider == "MYPOS":
            {
                if (t.Status != "PENDING_REVIEW") return (400, "This ticket is not waiting for myPOS review.");
                await c.ExecuteAsync("UPDATE hd.Tickets SET Status='ACCEPTED',AcceptedAt=SYSUTCDATETIME(),AcceptedBy=@aid,FirstResponseAt=ISNULL(FirstResponseAt,SYSUTCDATETIME()) WHERE Id=@Id", new { aid = a.Id, t.Id }, tx);
                await Mark(c, tx, t.Id, "CUSTOMER", "RespondedAt");
                await Decision(c, tx, t.Id, "ACCEPT", a, t.Status, "ACCEPTED", t.Provider, t.Provider, null, null);
                await Event(c, tx, t.Id, a.Id, "PUBLIC", $"Accepted by myPOS support ({a.Name}).");
                await _notify.ToUsersAsync(c, tx, [t.ReporterId], $"{t.Number} accepted by myPOS", t.Title, t.Id, url);
                return await Done("MYPOS_ACCEPTED", a.Name);
            }
            case "mp-reject" when Staff(a, t) && t.Provider == "MYPOS":
            {
                if (t.Status != "PENDING_REVIEW") return (400, "This ticket is not waiting for myPOS review.");
                if (!ReasonValid("rejectReasons", code)) return (400, "Choose the reject reason.");
                var label = ReasonLabel("rejectReasons", code) + (reason.Length > 0 ? ": " + reason : "");
                await c.ExecuteAsync("UPDATE hd.Tickets SET Status='REJECTED',RejectReasonCode=@code,RejectReason=@reason,RejectedBy=@aid,RejectedAt=SYSUTCDATETIME(),ClosedAt=SYSUTCDATETIME() WHERE Id=@Id; UPDATE hd.TicketSla SET Stopped=1 WHERE TicketId=@Id", new { code, reason, aid = a.Id, t.Id }, tx);
                await Decision(c, tx, t.Id, "REJECT", a, t.Status, "REJECTED", t.Provider, t.Provider, code, reason);
                await Event(c, tx, t.Id, a.Id, "PUBLIC", $"Not accepted by myPOS support: {label}");
                await _notify.ToUsersAsync(c, tx, new[] { t.ReporterId }.Concat(await Supervisors(c, tx)), $"{t.Number} rejected by myPOS", label, t.Id, url);
                return await Done("MYPOS_REJECTED", label);
            }
            case "mp-transfer" when Staff(a, t) && t.Provider == "MYPOS":
            {
                if (!Open()) return (400, "The ticket is not open.");
                if (!ReasonValid("transferReasons", code)) return (400, "Choose the transfer reason.");
                var rt = U.Int(b["requestTypeId"]) ?? await c.ExecuteScalarAsync<int?>("SELECT TOP 1 r.Id FROM hd.RequestTypes r JOIN hd.Services s ON s.Id=r.ServiceId WHERE s.Provider='SPAR' AND s.Status='ACTIVE' AND r.Status='ACTIVE' ORDER BY CASE WHEN s.Code='OTH' THEN 0 ELSE 1 END,s.SortOrder,r.SortOrder", transaction: tx);
                var m = await MoveAsync(c, tx, a, t, rt, code, reason, U.Clip(U.Str(b["partnerNote"]), 1000), url);
                return m.Item1 != 200 ? m : await Done("MYPOS_TRANSFERRED", code);
            }
            // SPAR IT and myPOS move their own tickets; SPAR IT also picks up a ticket myPOS rejected
            case "recategorise" when Staff(a, t) || (a.Spar && t.Status == "REJECTED"):
            {
                var m = await MoveAsync(c, tx, a, t, U.Int(b["requestTypeId"]), code, reason, U.Clip(U.Str(b["partnerNote"]), 1000), url);
                return m.Item1 != 200 ? m : await Done("TICKET_MOVED", reason);
            }
            case "route-review" when a.Supervisor || a.Admin:
            {
                if (t.Status != "REJECTED") return (400, "Only a rejected ticket goes back to review.");
                if (reason.Length < 3) return (400, "Give the reason.");
                await c.ExecuteAsync("UPDATE hd.Tickets SET Status='PENDING_REVIEW',ClosedAt=NULL WHERE Id=@Id; UPDATE hd.TicketSla SET Stopped=0 WHERE TicketId=@Id AND Party='CUSTOMER'", new { t.Id }, tx);
                await Decision(c, tx, t.Id, "REVIEW_AGAIN", a, t.Status, "PENDING_REVIEW", t.Provider, t.Provider, null, reason);
                await Event(c, tx, t.Id, a.Id, "PARTNER", $"{a.Name} sent the rejection back for myPOS review: {reason}");
                await _notify.ToUsersAsync(c, tx, await WatchersAsync(c, tx, t), $"Review again: {t.Number}", reason, t.Id, url);
                return await Done("ROUTING_REVIEW", reason);
            }
            case "extref" when Staff(a, t) && t.Provider == "MYPOS":
            {
                var no = U.Clip(U.Str(b["number"]), 60); var noReason = code;
                var extSt = U.Clip(U.Str(b["extStatus"]), 40); var notes = U.Clip(U.Str(b["notes"]), 500);
                if (no.Length == 0 && !ReasonValid("noExternalReasons", noReason)) return (400, "Enter the myPOS ticket number, or choose why there is none.");
                // an existing number is never replaced silently
                if (no.Length > 0 && t.VendorRef is { Length: > 0 } old && old != no)
                {
                    if (!Lead(a, t)) return (403, "Only the myPOS coordinator can correct a recorded number.");
                    if (reason.Length < 3) return (400, "Give the reason for correcting the number.");
                }
                await c.ExecuteAsync("""
                    UPDATE hd.Tickets SET VendorRef=CASE WHEN @no='' THEN VendorRef ELSE @no END,ExtNoReason=CASE WHEN @no='' THEN @noReason ELSE NULL END,ExtCreatedAt=ISNULL(ExtCreatedAt,SYSUTCDATETIME()),ExtRecordedBy=ISNULL(ExtRecordedBy,@aid),
                      ExtUpdatedAt=SYSUTCDATETIME(),ExtStatus=@extSt,ExtNotes=@notes WHERE Id=@Id
                    """, new { no, noReason, aid = a.Id, extSt = extSt.Length > 0 ? extSt : null, notes = notes.Length > 0 ? notes : null, t.Id }, tx);
                var text = no.Length > 0 ? $"myPOS ticket number {(t.VendorRef is { Length: > 0 } was && was != no ? $"corrected from {was} to {no}: {reason}" : "recorded: " + no)}" : "No myPOS ticket: " + ReasonLabel("noExternalReasons", noReason) + (reason.Length > 0 ? " – " + reason : "");
                await Event(c, tx, t.Id, a.Id, "PARTNER", text + $" ({a.Name})");
                return await Done("EXTERNAL_REF", text);
            }
            case "start" when Staff(a, t):
            {
                if (!Open()) return (400, "The ticket is not open.");
                await c.ExecuteAsync("UPDATE hd.Tickets SET Status='IN_PROGRESS' WHERE Id=@Id", new { t.Id }, tx);
                await Event(c, tx, t.Id, a.Id, "PUBLIC", "Work has started.");
                return await Done("WORK_STARTED", a.Name);
            }
            case "wait-spar" when Staff(a, t) && t.Provider == "MYPOS":
            {
                if (!Open()) return (400, "The ticket is not open.");
                if (reason.Length < 3) return (400, "Write what you need from SPAR IT.");
                await c.ExecuteAsync("INSERT hd.Messages(TicketId,Channel,AuthorId,Kind,Body,CreatedAt) VALUES(@Id,'PARTNER',@aid,'COMMENT',@reason,SYSUTCDATETIME()); UPDATE hd.Tickets SET Status='PENDING_SPAR' WHERE Id=@Id", new { t.Id, aid = a.Id, reason }, tx);
                await _notify.ToUsersAsync(c, tx, await Supervisors(c, tx), $"{t.Number}: myPOS needs SPAR IT input", reason, t.Id, url);
                return await Done("WAITING_FOR_SPAR", reason);
            }
            case "hold" when Staff(a, t):
            {
                if (!Open() || t.Status == "ON_HOLD") return (400, "The ticket cannot be put on hold now.");
                if (reason.Length < 3) return (400, "Give the reason.");
                await c.ExecuteAsync("UPDATE hd.Tickets SET Status='ON_HOLD' WHERE Id=@Id", new { t.Id }, tx); await PauseAsync(c, tx, t.Id, true);
                await Event(c, tx, t.Id, a.Id, "PUBLIC", $"Put on hold: {reason}");
                return await Done("TICKET_HOLD", reason);
            }
            case "resume" when Staff(a, t):
            {
                if (t.Status != "ON_HOLD") return (400, "The ticket is not on hold.");
                await c.ExecuteAsync("UPDATE hd.Tickets SET Status='IN_PROGRESS' WHERE Id=@Id", new { t.Id }, tx); await PauseAsync(c, tx, t.Id, false);
                await Event(c, tx, t.Id, a.Id, "PUBLIC", "Work resumed.");
                return await Done("TICKET_RESUMED", a.Name);
            }
            case "escalate" when Staff(a, t):
            {
                if (!Open()) return (400, "The ticket is not open.");
                if (reason.Length < 3) return (400, "Give the reason for escalating.");
                await c.ExecuteAsync("UPDATE hd.Tickets SET EscalatedAt=SYSUTCDATETIME() WHERE Id=@Id", new { t.Id }, tx);
                await Event(c, tx, t.Id, a.Id, "PARTNER", $"Escalated by {a.Name}: {reason}");
                var who = (await Supervisors(c, tx)).ToList();
                if (t.Provider == "MYPOS" && t.VendorOrgId is int vo) who.AddRange(await c.QueryAsync<int>("SELECT Id FROM hd.Users WHERE OrgId=@vo AND Role='VENDOR_COORD' AND Status='ACTIVE'", new { vo }, tx));
                await _notify.ToUsersAsync(c, tx, who, $"Escalated: {t.Number} {Prio(t.Priority)}", reason, t.Id, url);
                return await Done("TICKET_ESCALATED", reason);
            }
            case "link" when Staff(a, t) || a.Spar:
            {
                var of = await c.QuerySingleOrDefaultAsync<(int Id, string Number)>("SELECT Id,Number FROM hd.Tickets WHERE Number=@n", new { n = U.Str(b["other"]) }, tx);
                if (of.Id == 0 || of.Id == t.Id) return (400, "Enter the number of the related ticket.");
                await c.ExecuteAsync("IF NOT EXISTS(SELECT 1 FROM hd.TicketLinks WHERE TicketId=@Id AND OtherId=@oid) INSERT hd.TicketLinks(TicketId,OtherId,ByUser,At) VALUES(@Id,@oid,@aid,SYSUTCDATETIME())", new { t.Id, oid = of.Id, aid = a.Id }, tx);
                await Event(c, tx, t.Id, a.Id, "PARTNER", $"Linked to {of.Number} by {a.Name}.");
                return await Done("TICKET_LINKED", of.Number);
            }
            case "close" when Lead(a, t):
            {
                if (t.Status is "CLOSED" or "CANCELLED") return (400, "The ticket is already closed.");
                if (t.Status != "RESOLVED" && reason.Length < 3) return (400, "Give the reason for closing a ticket that is not resolved.");
                await c.ExecuteAsync("UPDATE hd.Tickets SET Status='CLOSED',ClosedAt=SYSUTCDATETIME() WHERE Id=@Id; UPDATE hd.TicketSla SET Stopped=1 WHERE TicketId=@Id", new { t.Id }, tx);
                await Event(c, tx, t.Id, a.Id, "PUBLIC", "Closed." + (reason.Length > 0 ? " " + reason : ""));
                return await Done("TICKET_CLOSED", reason);
            }
            // ---------------- collaborating groups: they see and answer this ticket, and nothing else
            case "collab-add" when a.Spar || Staff(a, t):
            {
                var group = U.Clip(U.Str(b["group"]), 30); if (group.Length == 0) group = "MD";
                if (!ReasonValid("collabGroups", group)) return (400, "Choose the group.");
                var kind = U.Clip(U.Str(b["kind"]), 30); if (!ReasonValid("collabTypes", kind)) return (400, "Choose what is needed from the group.");
                if (reason.Length < 3) return (400, "Say what you need from the group.");
                if (await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.TicketCollaborators WHERE TicketId=@Id AND GroupCode=@group AND Status='ACTIVE'", new { t.Id, group }, tx) > 0) return (400, "This group is already on the ticket.");
                await c.ExecuteAsync("INSERT hd.TicketCollaborators(TicketId,GroupCode,Kind,Reason,Status,AddedBy,AddedAt) VALUES(@Id,@group,@kind,@reason,'ACTIVE',@aid,SYSUTCDATETIME())", new { t.Id, group, kind, reason, aid = a.Id }, tx);
                var wait = U.Bool(b["waiting"]) && Open() && t.Status != "PENDING_REVIEW";
                if (wait) await c.ExecuteAsync("UPDATE hd.Tickets SET Status='PENDING_MD' WHERE Id=@Id", new { t.Id }, tx);
                var gname = ReasonLabel("collabGroups", group);
                await Event(c, tx, t.Id, a.Id, "PARTNER", $"{gname} added by {a.Name} ({ReasonLabel("collabTypes", kind)}): {reason}");
                await _notify.ToUsersAsync(c, tx, await GroupUsers(c, tx, group), $"Your input is needed: {t.Number}", reason, t.Id, url);
                return await Done("COLLAB_ADDED", $"{group} {kind}: {reason}");
            }
            case "collab-remove" when a.Spar || Staff(a, t):
            {
                var cid = U.Int(b["id"]);
                if (await c.ExecuteAsync("UPDATE hd.TicketCollaborators SET Status='REMOVED',RemovedBy=@aid,RemovedAt=SYSUTCDATETIME() WHERE Id=@cid AND TicketId=@Id AND Status<>'REMOVED'", new { cid, aid = a.Id, t.Id }, tx) == 0) return (400, "This group is not on the ticket.");
                await c.ExecuteAsync("UPDATE hd.Tickets SET Status='IN_PROGRESS' WHERE Id=@Id AND Status='PENDING_MD'", new { t.Id }, tx);
                await Event(c, tx, t.Id, a.Id, "PARTNER", $"Collaborating group removed by {a.Name}.");
                return await Done("COLLAB_REMOVED", cid?.ToString() ?? "");
            }
            case "collab-done" when a.Md:
            {
                if (reason.Length < 3) return (400, "Write your answer.");
                if (await c.ExecuteAsync("UPDATE hd.TicketCollaborators SET Status='COMPLETED',Response=@reason,RespondedAt=SYSUTCDATETIME(),RespondedBy=@aid WHERE TicketId=@Id AND GroupCode='MD' AND Status='ACTIVE'", new { reason, aid = a.Id, t.Id }, tx) == 0) return (400, "No request is open for your group on this ticket.");
                await c.ExecuteAsync("UPDATE hd.Tickets SET Status='IN_PROGRESS' WHERE Id=@Id AND Status='PENDING_MD'", new { t.Id }, tx);
                await c.ExecuteAsync("INSERT hd.Messages(TicketId,Channel,AuthorId,Kind,Body,CreatedAt) VALUES(@Id,'PARTNER',@aid,'COMMENT',@body,SYSUTCDATETIME())", new { t.Id, aid = a.Id, body = "Master Data answer: " + reason }, tx);
                await _notify.ToUsersAsync(c, tx, await WatchersAsync(c, tx, t), $"{t.Number}: Master Data answered", reason, t.Id, url);
                return await Done("COLLAB_DONE", reason);
            }
        }
        return null;
    }
}
