using System.Text.Json.Nodes;
using Spar.Workplace.Data;

namespace Spar.Workplace.Security;

/// <summary>
/// What one signed-in user may read (PDPA: data minimisation, need to know).
///  • Store / region / department scope – same rules as the application's scopeOf() and canAccessEmployment():
///    personal and store-operational records of other stores are not sent to the browser at all.
///  • Sensitive identifiers (NIC, passport, mobile, e-mail, date of birth, visa) are masked for users
///    without EMP_SENSITIVE_VIEW (HR) or DATA_ADMIN.
///  • Notifications only to their owner; sign-in state only to account managers; PDPA registers only to data protection staff.
/// Configuration and reference lists are visible to every signed-in user.
/// </summary>
public sealed class ScopeFilter
{
    public const string SensitivePermission = "EMP_SENSITIVE_VIEW";
    public const string DataProtectionPermission = "DATA_PROTECTION_MANAGE";

    /// <summary>Collections holding personal data or store operations; everything else is reference data.</summary>
    public static readonly HashSet<string> Filtered = new(StringComparer.Ordinal)
    {
        "employeeMasters", "employments", "employmentEvents", "accessRequests", "accounts", "assignments", "transfers", "separations",
        "workflowInstances", "doorAccess", "doorRequests", "m365Accounts", "retailUsers", "employeeIdApprovals", "tasks",
        "helpdeskTickets", "ticketActivities", "ticketAttachments", "remoteDiagnosisSessions", "supplierServiceJobs", "custodyEvents",
        "dispatchRequests", "repairTransfers", "supplierVisits", "audit", "notifications", "authState", "files",
        "complianceDocs", "cashierShifts", "dataSubjectRequests", "dataBreaches", "privacyAcknowledgements", "notificationPreferences",
        "csatResponses", "slaEscalations", "libraryDocs", "docAcknowledgements", "formSubmissions",
        "invoices", "grvs", "serviceRecords", "budgets", "budgetCommitments",
        "vlans", "ipAddresses", "upsUnits", "elvDiagrams", "passwordResetRequests", "profileChangeRequests", "registryDetails", "codeRepositories",
        "assetLicences", "assetCalibrations", "assetRepairs", "retailRequests", "siteVisits", "gatePasses", "assetPurchaseRequests", "customerFeedback", "checklistRuns",
        // assets and what hangs off them: only the locations a person is tagged to (plus items linked to records they can see)
        "items", "assetLifecycleEvents", "assetRelationships", "assetValueAdjustments", "contractAssets", "maintenancePlans", "maintenanceWorkOrders",
        "warrantyClaims", "amcVisits", "consumables", "assetTransfers",
    };
    /// <summary>Network and power register: sent only to people with the network permission (IP plans are security-sensitive).</summary>
    public static readonly HashSet<string> NetworkCollections = new(StringComparer.Ordinal) { "vlans", "ipAddresses", "upsUnits", "elvDiagrams" };

    /// <summary>Collections whose change affects who can see what (the cached filters are rebuilt).</summary>
    public static readonly HashSet<string> Inputs = new(StringComparer.Ordinal)
    {
        "employments", "employeeMasters", "userScopeAssignments", "userRoleAssignments", "rolePermissions", "permissions", "systemRoles", "userPermissions",
        "locations", "helpdeskTickets", "ticketAttachments", "complianceDocs", "files", "users", "libraryDocs", "formSubmissions",
        "invoices", "grvs", "serviceRecords", "departments", "assetLicences", "assetCalibrations", "assetRepairs", "ticketTypes",
        "items", "assignments", "dispatchRequests", "repairTransfers", "custodyEvents", "gatePasses", "assetTransfers", "approvalPositions", "approverDelegations", "budgets",
    };

    public static readonly string[] MaskedFields = ["nicOriginal", "nicNormalized", "passportNo", "mobile", "personalEmail", "dateOfBirth", "visaNo"];

    public required string UserId { get; init; }
    public bool All { get; private set; }
    public bool Sensitive { get; private set; }
    public bool AccountsAdmin { get; private set; }
    /// <summary>HR: may approve changes people request to their personal details (EMP_EDIT).</summary>
    public bool EmpEditor { get; private set; }
    /// <summary>The person's own employee profile: always visible to them and not masked (PDPA right of access).</summary>
    public string OwnMasterId { get; private set; } = "";
    public bool DataProtection { get; private set; }
    /// <summary>May see draft and archived library documents and every acknowledgement.</summary>
    public bool DocManager { get; private set; }
    /// <summary>Has the document library permission (supplier-portal users do not).</summary>
    public bool LibraryReader { get; private set; }
    private readonly HashSet<string> _roles = new(StringComparer.Ordinal);
    /// <summary>Sees every invoice (Finance, auditors, administrators).</summary>
    public bool InvoiceAll { get; private set; }
    /// <summary>Sees every budget (Finance, Budget Controllers, management).</summary>
    public bool BudgetAll { get; private set; }
    /// <summary>May see the network and power register (NETWORK_VIEW / NETWORK_MANAGE / data administrator).</summary>
    public bool NetworkView { get; private set; }
    /// <summary>Customer complaints and feedback hold customers' names and phone numbers: only CRM users see them.</summary>
    public bool CrmView { get; private set; }
    /// <summary>IT Systems Registry details (management addresses, versions, support contacts): registry users only.</summary>
    public bool RegistryView { get; private set; }
    /// <summary>Departments whose invoices this person sees: their own (with the department-invoice permission) and those they head.</summary>
    private readonly HashSet<string> _invDepts = new(StringComparer.Ordinal), _invoices = new(StringComparer.Ordinal);
    private readonly HashSet<string> _locations = new(StringComparer.Ordinal), _departments = new(StringComparer.Ordinal),
        _employments = new(StringComparer.Ordinal), _masters = new(StringComparer.Ordinal), _tickets = new(StringComparer.Ordinal), _files = new(StringComparer.Ordinal),
        _otherDivTickets = new(StringComparer.Ordinal), _items = new(StringComparer.Ordinal), _posForms = new(StringComparer.Ordinal), _budgets = new(StringComparer.Ordinal);

    /// <summary>True when nothing has to be filtered or masked except the per-user lists (fast path).</summary>
    public bool Unrestricted => All && Sensitive && _otherDivTickets.Count == 0;

    public static ScopeFilter Build(string userId, IReadOnlySet<string> perms, Func<string, List<JsonObject>> list)
    {
        var f = new ScopeFilter
        {
            UserId = userId,
            Sensitive = perms.Contains(SensitivePermission) || perms.Contains("DATA_ADMIN"),
            AccountsAdmin = perms.Contains("USER_ACCOUNTS_MANAGE") || perms.Contains("DATA_ADMIN"),
            EmpEditor = perms.Contains("EMP_EDIT") || perms.Contains("DATA_ADMIN"),
            DataProtection = perms.Contains(DataProtectionPermission) || perms.Contains("DATA_ADMIN"),
            DocManager = perms.Contains("DOC_MANAGE") || perms.Contains("DATA_ADMIN"),
            LibraryReader = perms.Contains("DOC_LIBRARY_VIEW"),
        };
        static string S(JsonObject o, string k) => Json.Str(o[k]);
        foreach (var r in list("userRoleAssignments").Where(r => S(r, "userId") == userId && S(r, "status") == "ACTIVE")) f._roles.Add(S(r, "roleId"));
        f.InvoiceAll = perms.Contains("INV_VIEW_ALL") || perms.Contains("DATA_ADMIN");
        f.BudgetAll = f.InvoiceAll || perms.Contains("INV_BUDGET_MANAGE") || perms.Contains("BUDGET_MGMT_APPROVE") || perms.Contains("INV_FIN_APPROVE");
        f.OwnMasterId = S(list("users").FirstOrDefault(u => S(u, "id") == userId) ?? new JsonObject(), "employeeMasterId");
        f.NetworkView = perms.Contains("NETWORK_VIEW") || perms.Contains("NETWORK_MANAGE") || perms.Contains("DATA_ADMIN");
        f.RegistryView = perms.Contains("REGISTRY_VIEW") || perms.Contains("REGISTRY_MANAGE") || perms.Contains("DATA_ADMIN");
        f.CrmView = perms.Contains("CRM_VIEW") || perms.Contains("CRM_MANAGE") || perms.Contains("DATA_ADMIN");
        foreach (var d in list("departments")) if (S(d, "headUserId") == userId) f._invDepts.Add(S(d, "id"));
        if (perms.Contains("INV_VIEW_DEPT"))
        {
            var master = S(list("users").FirstOrDefault(u => S(u, "id") == userId) ?? new JsonObject(), "employeeMasterId");
            foreach (var e in list("employments").Where(e => master.Length > 0 && S(e, "employeeMasterId") == master && S(e, "lastWorkingDate").Length == 0)) f._invDepts.Add(S(e, "departmentId"));
        }
        var locations = list("locations");
        foreach (var s in list("userScopeAssignments").Where(s => S(s, "userId") == userId && S(s, "status") == "ACTIVE"))
        {
            switch (S(s, "scopeType"))
            {
                case "ALL": f.All = true; break;
                case "OPERATIONAL": foreach (var l in locations.Where(l => Json.Bool(l["isOperational"]))) f._locations.Add(S(l, "id")); break;
                case "REGION": foreach (var l in locations.Where(l => S(l, "regionId") == S(s, "regionId"))) f._locations.Add(S(l, "id")); break;
                case "LOCATION": f._locations.Add(S(s, "locationId")); break;
                case "DEPARTMENT": f._departments.Add(S(s, "departmentId")); break;
            }
        }
        // Helpdesk divisions: someone who works in only one of IT (HD_DIV_IT) and Maintenance (HD_DIV_FM) does not receive
        // the other division's tickets, except tickets they reported or are assigned to. The division comes from the ticket type.
        bool divIt = perms.Contains("HD_DIV_IT"), divFm = perms.Contains("HD_DIV_FM");
        if (divIt != divFm && !perms.Contains("DATA_ADMIN") && !perms.Contains("HD_DIV_ALL"))
        {
            var fmTypes = new HashSet<string>(list("ticketTypes")
                .Where(t => S(t, "division") == "FM" || (S(t, "division").Length == 0 && S(t, "code") == "FM")).Select(t => S(t, "id")), StringComparer.Ordinal);
            foreach (var t in list("helpdeskTickets"))
            {
                bool fm = fmTypes.Contains(S(t, "ticketTypeId"));
                if (fm != divFm && S(t, "reporterUserId") != userId && S(t, "technicianUserId") != userId) f._otherDivTickets.Add(S(t, "id"));
            }
        }
        if (f.All) return f; // everything visible; only masking and per-user lists apply

        // requests waiting at an approval position this person holds, acts for or is the delegate of (wherever the request comes from)
        foreach (var x in list("formSubmissions"))
            if (S(x, "status") == "PENDING" && x["steps"] is JsonArray sts && sts.OfType<JsonObject>().Any(st => S(st, "positionId").Length > 0))
            {
                var pctx = ApprovalPositions.CtxOf(x, list);
                if (sts.OfType<JsonObject>().Any(st => S(st, "positionId") is { Length: > 0 } pid && ApprovalPositions.Holders(list, pid, pctx).Contains(userId))) f._posForms.Add(S(x, "id"));
            }

        // budget commitments of approved requests: whoever can see the budget line
        foreach (var b in list("budgets")) if (f.Visible("budgets", S(b, "id"), b)) f._budgets.Add(S(b, "id"));
        if (f.OwnMasterId.Length > 0) f._masters.Add(f.OwnMasterId);
        foreach (var e in list("employments"))
            if (f.EmploymentInScope(e) || (f.OwnMasterId.Length > 0 && S(e, "employeeMasterId") == f.OwnMasterId)) { f._employments.Add(S(e, "id")); f._masters.Add(S(e, "employeeMasterId")); }
        foreach (var t in list("helpdeskTickets"))
            if (f._locations.Contains(S(t, "locationId")) || S(t, "reporterUserId") == userId) f._tickets.Add(S(t, "id"));
        foreach (var a in list("ticketAttachments"))
            if (f._tickets.Contains(S(a, "ticketId")) && S(a, "fileId").Length > 0) f._files.Add(S(a, "fileId"));
        foreach (var d in list("complianceDocs"))
            if ((f._employments.Contains(S(d, "employmentId")) || f._masters.Contains(S(d, "employeeMasterId"))) && S(d, "fileId").Length > 0) f._files.Add(S(d, "fileId"));
        foreach (var x in list("files"))
            if (S(x, "uploadedBy") == userId) f._files.Add(S(x, "id"));
        // documents this person may read, and the attachments / signatures of forms they may see
        foreach (var d in list("libraryDocs"))
            if (f.DocVisible(d))
            {
                if (S(d, "fileId").Length > 0) f._files.Add(S(d, "fileId"));
                if (f.DocManager && d["history"] is JsonArray h) foreach (var v in h.OfType<JsonObject>()) if (S(v, "fileId").Length > 0) f._files.Add(S(v, "fileId"));
            }
        foreach (var x in list("formSubmissions"))
            if (f.Visible("formSubmissions", S(x, "id"), x) && x["fileIds"] is JsonArray ids)
                foreach (var id in ids) if (Json.Str(id) is { Length: > 0 } fid) f._files.Add(fid);
        f.AddInvoiceFiles(list);
        // certificates, calibration reports and repair job cards of the stores this person can see
        foreach (var c in new[] { "assetLicences", "assetCalibrations", "assetRepairs" })
            foreach (var x in list(c))
                if (f.Visible(c, S(x, "id"), x) && x["fileIds"] is JsonArray rids)
                    foreach (var id in rids) if (Json.Str(id) is { Length: > 0 } fid) f._files.Add(fid);
        // assets: those at (or owned by) the person's locations, and any item linked to a record they can see
        // (their store's tickets, dispatches, repairs, gate passes, items issued to their employees ...)
        foreach (var i in list("items"))
            if (f._locations.Contains(S(i, "locationId")) || f._locations.Contains(S(i, "owningLocationId"))) f._items.Add(S(i, "id"));
        void Link(JsonObject x)
        {
            foreach (var k in new[] { "assetId", "itemId" }) if (S(x, k) is { Length: > 0 } v) f._items.Add(v);
            if (x["assetIds"] is JsonArray ids) foreach (var v in ids) if (Json.Str(v) is { Length: > 0 } s) f._items.Add(s);
            if (x["items"] is JsonArray its) foreach (var o in its.OfType<JsonObject>()) foreach (var k in new[] { "assetId", "itemId", "id" }) if (S(o, k) is { Length: > 0 } v) f._items.Add(v);
        }
        foreach (var c in new[] { "helpdeskTickets", "assignments", "dispatchRequests", "repairTransfers", "custodyEvents", "gatePasses", "assetRepairs", "assetCalibrations", "assetLicences", "assetPurchaseRequests" })
            foreach (var x in list(c))
                if (f.Visible(c, S(x, "id"), x)) Link(x);
        return f;
    }

    private void AddInvoiceFiles(Func<string, List<JsonObject>> list)
    {
        static string S(JsonObject o, string k) => Json.Str(o[k]);
        void Files(JsonObject o) { if (o["attachments"] is JsonArray a) foreach (var x in a.OfType<JsonObject>()) if (S(x, "fileId").Length > 0) _files.Add(S(x, "fileId")); }
        foreach (var x in list("invoices")) if (InvoiceVisible(x)) { _invoices.Add(S(x, "id")); Files(x); }
        foreach (var c in new[] { "grvs", "serviceRecords" }) foreach (var x in list(c)) if (LinkedVisible(x)) Files(x);
    }

    /// <summary>An invoice is seen by Finance / auditors, the person who registered it, its department head, its department and its store.</summary>
    public bool InvoiceVisible(JsonObject o) => InvoiceAll || All || Json.Str(o["requesterId"]) == UserId || Json.Str(o["deptHeadUserId"]) == UserId
        || _invDepts.Contains(Json.Str(o["departmentId"])) || _locations.Contains(Json.Str(o["locationId"]));

    private bool LinkedVisible(JsonObject o) => InvoiceAll || All || Json.Str(o["createdBy"]) == UserId || _invoices.Contains(Json.Str(o["invoiceId"]))
        || _locations.Contains(Json.Str(o["locationId"])) || _invDepts.Contains(Json.Str(o["departmentId"]));

    /// <summary>Published documents whose audience includes one of the person's roles (no audience = all staff).</summary>
    public bool DocVisible(JsonObject d)
    {
        if (DocManager) return true;
        if (!LibraryReader || Json.Str(d["status"]) != "PUBLISHED") return false;
        if (d["audienceRoleIds"] is not JsonArray a || a.Count == 0) return true;
        return a.Any(r => _roles.Contains(Json.Str(r)));
    }

    private bool FormApprover(JsonObject o) =>
        o["steps"] is JsonArray s && s.OfType<JsonObject>().Any(x => Json.Str(x["userId"]) == UserId || Json.Str(x["actedBy"]) == UserId || (Json.Str(x["roleId"]) is { Length: > 0 } r && _roles.Contains(r)));

    public bool EmploymentInScope(JsonObject e) =>
        All || _departments.Contains(Json.Str(e["departmentId"])) || _locations.Contains(Json.Str(e["locationId"]));

    public bool LocationInScope(string locationId) => All || _locations.Contains(locationId);
    public bool FileVisible(string fileId) => All || _files.Contains(fileId);

    public bool Visible(string c, string id, JsonObject o)
    {
        if (!Filtered.Contains(c)) return true;
        string S(string k) => Json.Str(o[k]);
        bool Mine(string k) => S(k) == UserId;
        if (_otherDivTickets.Count > 0 && (c == "helpdeskTickets" ? _otherDivTickets.Contains(id) : S("ticketId") is { Length: > 0 } dt && _otherDivTickets.Contains(dt)))
            return false;
        switch (c)
        {
            case "notifications": return Mine("userId");
            case "authState": return AccountsAdmin || Mine("userId");
            case "dataSubjectRequests": case "dataBreaches": return DataProtection;
            case "privacyAcknowledgements": return DataProtection || Mine("userId");
            case "notificationPreferences": return AccountsAdmin || Mine("userId");
            case "passwordResetRequests": return AccountsAdmin;
            case "profileChangeRequests": return Mine("userId") || (EmpEditor && (All || S("employeeMasterId") is { Length: > 0 } pm && _masters.Contains(pm)));
            case "libraryDocs": return DocVisible(o);
            case "docAcknowledgements": return DocManager || Mine("userId");
            case "formSubmissions": if (Mine("requesterId") || Mine("receiverUserId") || Mine("recommenderUserId") || FormApprover(o) || _posForms.Contains(id)) return true; break;
            case "invoices": return InvoiceVisible(o);
            case "grvs": case "serviceRecords": return LinkedVisible(o);
            case "budgets": return BudgetAll || All || Mine("createdBy") || Mine("deptHeadUserId") || _invDepts.Contains(S("departmentId"));
            case "budgetCommitments": return BudgetAll || All || Mine("createdBy") || Mine("requesterId") || _budgets.Contains(S("budgetId"));
            case "registryDetails": case "codeRepositories": return RegistryView;
            case "customerFeedback": return CrmView && (All || _locations.Contains(S("locationId")));
            case "vlans": case "ipAddresses": case "upsUnits": case "elvDiagrams": return NetworkView && (All || _locations.Contains(S("locationId")));
        }
        if (All) return true;
        bool Loc(string k) => S(k) is { Length: > 0 } l && _locations.Contains(l);
        bool Emp() => S("employmentId") is { Length: > 0 } e && _employments.Contains(e);
        bool Ticket() => S("ticketId") is { Length: > 0 } t && _tickets.Contains(t);
        return c switch
        {
            "employments" => _employments.Contains(id),
            "employeeMasters" => _masters.Contains(id),
            "helpdeskTickets" => _tickets.Contains(id),
            "files" => _files.Contains(id),
            "items" => _items.Contains(id),
            "assetLifecycleEvents" or "assetRelationships" or "assetValueAdjustments" or "contractAssets" or "maintenancePlans" or "maintenanceWorkOrders" or "warrantyClaims"
                => (S("assetId") is { Length: > 0 } ai && _items.Contains(ai)) || (S("itemId") is { Length: > 0 } ii && _items.Contains(ii)) || Loc("locationId"),
            "amcVisits" => (o["assetIds"] is JsonArray av && av.Any(v => _items.Contains(Json.Str(v)))) || Loc("locationId"),
            "assetTransfers" => (S("assetId") is { Length: > 0 } ta && _items.Contains(ta)) || Loc("fromLocationId") || Loc("toLocationId") || Loc("locationId"),
            "audit" => Mine("userId") || Loc("locationId"),
            "employmentEvents" => Emp(),
            "ticketActivities" or "ticketAttachments" or "remoteDiagnosisSessions" or "supplierServiceJobs" or "slaEscalations" => Ticket(),
            "csatResponses" => Ticket() || Mine("userId"),
            "custodyEvents" or "dispatchRequests" or "repairTransfers" or "supplierVisits" => Ticket() || Loc("fromLocationId") || Loc("toLocationId") || Loc("locationId"),
            _ => Loc("locationId") || Loc("requestedLocationId") || Loc("fromLocationId") || Loc("toLocationId") || Emp()
                 || (S("employeeMasterId") is { Length: > 0 } m && _masters.Contains(m)) || Mine("requestedBy") || Mine("requesterId"),
        };
    }

    // ------------------------------------------------------------------ masking

    public bool MustMask(string c) => c == "employeeMasters" && !Sensitive;

    public static string MaskValue(string field, string v)
    {
        if (string.IsNullOrEmpty(v)) return v;
        if (field == "dateOfBirth") return v.Length >= 4 ? v[..4] + "-••-••" : "••••";
        if (field == "personalEmail")
        {
            var at = v.IndexOf('@');
            return at > 0 ? v[0] + new string('•', Math.Max(1, at - 1)) + v[at..] : new string('•', v.Length);
        }
        int keep = field is "mobile" ? 2 : field is "passportNo" or "visaNo" ? 3 : 4;
        return v.Length <= keep ? new string('•', v.Length) : new string('•', v.Length - keep) + v[^keep..];
    }

    public static bool IsMasked(string v) => v.Contains('•');

    public static JsonObject Mask(JsonObject o)
    {
        var c = (JsonObject)o.DeepClone();
        foreach (var f in MaskedFields)
            if (c[f] is JsonValue v && v.TryGetValue<string>(out var s) && s.Length > 0) c[f] = MaskValue(f, s);
        c["masked"] = true;
        return c;
    }

    /// <summary>A masked user's save carries masked values – keep the real ones that are stored.</summary>
    public static bool RestoreMasked(JsonObject before, JsonObject after)
    {
        bool changed = false;
        foreach (var f in MaskedFields)
        {
            var a = Json.Str(after[f]);
            if (a.Length > 0 && IsMasked(a)) { after[f] = before[f]?.DeepClone(); changed = true; }
        }
        if (after.Remove("masked")) changed = true;
        return changed;
    }

    /// <summary>The JSON a user receives for a record: null when it must not be sent at all.</summary>
    public string? Present(string c, string id, string json)
    {
        if (Unrestricted && c is not ("notifications" or "authState" or "dataSubjectRequests" or "dataBreaches" or "privacyAcknowledgements" or "notificationPreferences" or "libraryDocs" or "docAcknowledgements" or "passwordResetRequests" or "profileChangeRequests") && !NetworkCollections.Contains(c)) return json;
        if (!Filtered.Contains(c)) return json;
        var o = Json.Obj(json);
        if (o == null || !Visible(c, id, o)) return null;
        return MustMask(c) && id != OwnMasterId ? Json.Serialize(Mask(o)) : json;
    }
}
