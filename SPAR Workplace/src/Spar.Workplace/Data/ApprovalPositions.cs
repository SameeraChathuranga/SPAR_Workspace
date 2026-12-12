using System.Text.Json.Nodes;

namespace Spar.Workplace.Data;

/// <summary>
/// Approval positions (Finance Manager, Regional Manager, CEO …) worked out live from the People module, so a workflow
/// follows the job, not the person: when a holder leaves, is transferred or becomes inactive, the next resolution uses the
/// new holder without any change to the workflow. The same rules run in the browser (js/spar-positions.js).
///   Holders     = active employees whose designation is one of the position's designations (and department, if set),
///                 within the requester's region / location / department when the position is scoped, who have an active
///                 user account. The requester is never their own approver.
///   Acting      = an ACTING appointment for the position, valid today, replaces the holders.
///   Delegates   = a DELEGATE / TEMPORARY delegation from the position or from one of its holders, valid today, adds the delegate.
///   Backups     = when nobody holds the position, its backups in order (other positions or named users).
/// </summary>
public static class ApprovalPositions
{
    public sealed record Ctx(string EmploymentId, string DepartmentId, string LocationId, string RequesterId);

    private static string S(JsonNode? n) => Json.Str(n);
    private static bool Active(JsonObject o) => S(o["status"]) == "ACTIVE";
    private static string Today() => DateTime.Now.ToString("yyyy-MM-dd");

    /// <summary>The context of a form: the employee it is about (else the requester's own employment), its department and location.</summary>
    public static Ctx CtxOf(JsonObject form, Func<string, List<JsonObject>> list)
    {
        var requester = S(form["requesterId"]);
        var emp = S(form["employmentId"]);
        if (emp.Length == 0)
        {
            var master = S(list("users").FirstOrDefault(u => S(u["id"]) == requester)?["employeeMasterId"]);
            emp = CurrentEmployment(list, master) is { } e ? S(e["id"]) : "";
        }
        return new Ctx(emp, S(form["departmentId"]), S(form["locationId"]), requester);
    }

    private static JsonObject? CurrentEmployment(Func<string, List<JsonObject>> list, string masterId)
    {
        if (masterId.Length == 0) return null;
        var active = ActiveStatuses(list);
        var mine = list("employments").Where(e => S(e["employeeMasterId"]) == masterId).OrderByDescending(e => Json.Num(e["sequence"]) ?? 0).ToList();
        return mine.FirstOrDefault(e => active.Contains(S(e["employmentStatusId"]))) ?? mine.FirstOrDefault();
    }

    private static HashSet<string> ActiveStatuses(Func<string, List<JsonObject>> list) =>
        list("employmentStatuses").Where(s => s["isActive"] is JsonValue v && v.TryGetValue<bool>(out var b) && b).Select(s => S(s["id"])).ToHashSet(StringComparer.Ordinal);

    private static bool Valid(JsonObject d, string today) =>
        Active(d) && (S(d["from"]).Length == 0 || string.CompareOrdinal(S(d["from"]), today) <= 0) && (S(d["to"]).Length == 0 || string.CompareOrdinal(S(d["to"]), today) >= 0);

    /// <summary>Every user who may act for the position in this context today.</summary>
    public static HashSet<string> Holders(Func<string, List<JsonObject>> list, string positionId, Ctx ctx, int depth = 0)
    {
        var res = new HashSet<string>(StringComparer.Ordinal);
        if (depth > 3) return res;
        var pos = list("approvalPositions").FirstOrDefault(p => S(p["id"]) == positionId && Active(p));
        if (pos == null) return res;
        var today = Today();
        var locs = list("locations").ToDictionary(l => S(l["id"]), l => l);
        var reqEmp = list("employments").FirstOrDefault(e => S(e["id"]) == ctx.EmploymentId);
        var loc = ctx.LocationId.Length > 0 ? ctx.LocationId : S(reqEmp?["locationId"]);
        var dept = ctx.DepartmentId.Length > 0 ? ctx.DepartmentId : S(reqEmp?["departmentId"]);
        var region = locs.TryGetValue(loc, out var lo) ? S(lo["regionId"]) : "";
        var desigs = (pos["designationIds"] as JsonArray ?? []).Select(S).Where(x => x.Length > 0).ToHashSet(StringComparer.Ordinal);
        var posDept = S(pos["departmentId"]); var scope = S(pos["scope"]);
        var active = ActiveStatuses(list);
        var users = list("users").Where(u => S(u["status"]) == "ACTIVE").ToList();

        var regionUsers = region.Length == 0 ? new HashSet<string>() : list("userScopeAssignments").Where(a => S(a["status"]) == "ACTIVE" && S(a["scopeType"]) == "REGION" && S(a["regionId"]) == region).Select(a => S(a["userId"])).ToHashSet(StringComparer.Ordinal);
        var holders = new HashSet<string>(StringComparer.Ordinal);
        foreach (var e in list("employments"))
        {
            if (!desigs.Contains(S(e["designationId"])) || !active.Contains(S(e["employmentStatusId"]))) continue;
            if (posDept.Length > 0 && S(e["departmentId"]) != posDept) continue;
            var el = S(e["locationId"]);
            var inRegion = locs.TryGetValue(el, out var l2) && region.Length > 0 && S(l2["regionId"]) == region;
            if (scope == "REGION" && !inRegion && !users.Any(u => S(u["employeeMasterId"]) == S(e["employeeMasterId"]) && regionUsers.Contains(S(u["id"])))) continue;
            if (scope == "LOCATION" && el != loc) continue;
            if (scope == "DEPARTMENT" && S(e["departmentId"]) != dept) continue;
            foreach (var u in users.Where(u => S(u["employeeMasterId"]) is { Length: > 0 } m && m == S(e["employeeMasterId"]))) holders.Add(S(u["id"]));
        }
        var dels = list("approverDelegations").Where(d => Valid(d, today)).ToList();
        var acting = dels.Where(d => S(d["kind"]) == "ACTING" && S(d["fromPositionId"]) == positionId).Select(d => S(d["toUserId"])).Where(x => x.Length > 0).ToList();
        if (acting.Count > 0) { holders.Clear(); foreach (var a in acting) holders.Add(a); }
        holders.Remove(ctx.RequesterId);
        if (holders.Count == 0 && pos["backups"] is JsonArray backups)
            foreach (var b in backups.OfType<JsonObject>())
            {
                if (S(b["positionId"]) is { Length: > 0 } bp) holders.UnionWith(Holders(list, bp, ctx, depth + 1));
                else if (S(b["userId"]) is { Length: > 0 } bu && users.Any(u => S(u["id"]) == bu)) holders.Add(bu);
                holders.Remove(ctx.RequesterId);
                if (holders.Count > 0) break;
            }
        res.UnionWith(holders);
        foreach (var d in dels.Where(d => S(d["kind"]) != "ACTING"))
            if (S(d["fromPositionId"]) == positionId || (S(d["fromUserId"]) is { Length: > 0 } fu && holders.Contains(fu)))
                if (S(d["toUserId"]) is { Length: > 0 } to && users.Any(u => S(u["id"]) == to)) res.Add(to);
        res.Remove(ctx.RequesterId);
        return res;
    }
}
