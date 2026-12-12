using System.Text.Json.Nodes;
using Spar.Workplace.Data;

namespace Spar.Workplace.Security;

/// <summary>
/// Server-side write rules. The browser still runs the detailed business validation, but the server
/// refuses any change the signed-in user could not have made through the application:
/// security lists, configuration lists, settings and the audit trail are protected here.
/// </summary>
public static class AccessRules
{
    public const string PasswordPlaceholder = "(held by server)";

    /// <summary>Configuration lists and the extra permission that may edit them (CONFIG_EDIT_ALL always may).
    /// Taken from CONFIG_META in the application.</summary>
    /// <summary>Read access to the records, for rules that depend on other data (approval positions). Set at start-up.</summary>
    public static Func<string, List<JsonObject>>? Lists;

    public static readonly Dictionary<string, string> ConfigLists = new()
    {
        ["configStatuses"] = "", ["regions"] = "", ["locationTypes"] = "", ["locations"] = "", ["departments"] = "", ["designations"] = "",
        ["employmentTypes"] = "", ["employmentStatuses"] = "", ["separationTypes"] = "", ["separationReasons"] = "", ["rejoinReasons"] = "",
        ["applications"] = "CONFIG_EDIT_IT", ["accountTypes"] = "CONFIG_EDIT_IT", ["riskLevels"] = "CONFIG_EDIT_IT", ["accountRoles"] = "CONFIG_EDIT_IT",
        ["accountStatuses"] = "CONFIG_EDIT_IT", ["locationAccountLimits"] = "CONFIG_EDIT_IT",
        ["requestTypes"] = "", ["requestStatuses"] = "", ["approvalWorkflows"] = "", ["workflowSteps"] = "", ["transferStatuses"] = "",
        ["assignmentCategories"] = "", ["assignmentItemTypes"] = "", ["itemStatuses"] = "", ["exitActionTypes"] = "", ["assetCategories"] = "",
        ["assetTypes"] = "", ["accessoryTypes"] = "", ["simConnectionTypes"] = "", ["securityItemTypes"] = "", ["returnConditions"] = "",
        ["clearanceStatuses"] = "", ["clearanceItemStatuses"] = "", ["exceptionTypes"] = "", ["transferActionTypes"] = "", ["notificationTemplates"] = "",
        ["ticketTypes"] = "HELPDESK_MANAGE_CATALOGUE", ["ticketCategories"] = "HELPDESK_MANAGE_CATALOGUE", ["ticketSubcategories"] = "HELPDESK_MANAGE_CATALOGUE",
        ["impacts"] = "HELPDESK_MANAGE_SLA", ["urgencies"] = "HELPDESK_MANAGE_SLA", ["priorities"] = "HELPDESK_MANAGE_SLA", ["priorityMatrix"] = "HELPDESK_MANAGE_SLA",
        ["businessCalendars"] = "HELPDESK_MANAGE_SLA", ["slaPolicies"] = "HELPDESK_MANAGE_SLA", ["slaStatuses"] = "HELPDESK_MANAGE_SLA",
        ["supportGroups"] = "HELPDESK_MANAGE_CATALOGUE", ["technicianAssignments"] = "HELPDESK_MANAGE_CATALOGUE", ["ticketStatuses"] = "HELPDESK_MANAGE_CATALOGUE",
        ["allowedTicketTransitions"] = "HELPDESK_MANAGE_CATALOGUE", ["storeReporterRoleTypes"] = "HELPDESK_REPORTER_MANAGE", ["storeReporters"] = "HELPDESK_REPORTER_MANAGE",
        ["attachmentCategories"] = "HELPDESK_MANAGE_CATALOGUE", ["problemStatuses"] = "PROBLEM_MANAGE", ["knowledgeStatuses"] = "KNOWLEDGE_PUBLISH",
        ["majorIncidentStatuses"] = "MAJOR_INCIDENT_MANAGE", ["repairRouteTypes"] = "HELPDESK_MANAGE_CATALOGUE", ["repairRouteSteps"] = "HELPDESK_MANAGE_CATALOGUE",
        ["custodyEventTypes"] = "HELPDESK_MANAGE_CATALOGUE", ["repairOutcomes"] = "HELPDESK_MANAGE_CATALOGUE", ["supplierServiceModes"] = "HELPDESK_MANAGE_CATALOGUE",
        ["suppliers"] = "HELPDESK_MANAGE_CATALOGUE", ["supplierContacts"] = "HELPDESK_MANAGE_CATALOGUE", ["dispatchStatuses"] = "HELPDESK_MANAGE_CATALOGUE",
        ["supplierJobStatuses"] = "HELPDESK_MANAGE_CATALOGUE", ["jobCardStatuses"] = "HELPDESK_MANAGE_CATALOGUE",
        ["assetLifecycleStages"] = "ASSET_LIFECYCLE_MANAGE", ["assetModels"] = "ASSET_LIFECYCLE_MANAGE", ["assetRelationTypes"] = "ASSET_LIFECYCLE_MANAGE",
        ["assetCriticalities"] = "ASSET_LIFECYCLE_MANAGE", ["dataClassifications"] = "ASSET_LIFECYCLE_MANAGE", ["assetTransferTypes"] = "ASSET_LIFECYCLE_MANAGE",
        ["assetTransferStatuses"] = "ASSET_LIFECYCLE_MANAGE", ["maintenanceActivityTypes"] = "MAINTENANCE_MANAGE", ["workOrderStatuses"] = "MAINTENANCE_MANAGE",
        ["warrantyClaimStatuses"] = "WARRANTY_MANAGE", ["stocktakeExceptionTypes"] = "STOCKTAKE_MANAGE", ["lossDamageTypes"] = "ASSET_LIFECYCLE_MANAGE",
        ["disposalMethods"] = "DISPOSAL_APPROVE", ["dataDestructionMethods"] = "DISPOSAL_APPROVE", ["caseStatuses"] = "ASSET_LIFECYCLE_MANAGE",
        ["licenceTypes"] = "LICENCE_MANAGE", ["m365LicenceTypes"] = "M365_MANAGE", ["m365Statuses"] = "M365_MANAGE", ["twoFaMethods"] = "M365_MANAGE",
        ["mailGroups"] = "M365_MANAGE", ["simProviders"] = "SIM_MANAGE", ["simPackages"] = "SIM_MANAGE", ["workCategories"] = "TASK_ASSIGN",
        ["taskTypes"] = "TASK_ASSIGN", ["taskStatuses"] = "TASK_ASSIGN", ["doors"] = "DOOR_MANAGE", ["doorRequestStatuses"] = "DOOR_MANAGE",
        ["retailUserGroups"] = "RETAIL_LIC_MANAGE", ["retailCarders"] = "RETAIL_LIC_MANAGE", ["consumableTypes"] = "CONSUMABLE_MANAGE",
    };

    /// <summary>
    /// Replaces the built-in list above with access-rules.json, which Apply-ServerPatch.ps1 generates from the
    /// application's CONFIG_META every time a new version is applied – so new configuration lists are protected
    /// without code changes. Keeps the built-in list if the file is missing or unreadable.
    /// </summary>
    public static string LoadConfigLists(string path)
    {
        if (!File.Exists(path)) return $"{path} not found – using the built-in list of {ConfigLists.Count} configuration lists.";
        try
        {
            var lists = JsonNode.Parse(File.ReadAllText(path))?["configLists"] as JsonObject;
            if (lists == null || lists.Count < 10) return $"{path} looks incomplete – using the built-in list.";
            ConfigLists.Clear();
            foreach (var (k, v) in lists) if (!SecurityLists.Contains(k)) ConfigLists[k] = Json.Str(v);
            return $"Loaded {ConfigLists.Count} configuration lists from {Path.GetFileName(path)}.";
        }
        catch (Exception e) when (e is IOException or System.Text.Json.JsonException) { return $"{path} could not be read ({e.Message}) – using the built-in list."; }
    }

    /// <summary>Lists that decide who can do what. Only account managers may change them.</summary>
    public static readonly HashSet<string> SecurityLists = new() { "users", "userRoleAssignments", "userScopeAssignments", "rolePermissions", "systemRoles", "permissions", "userPermissions", "permissionReviews" };

    /// <summary>Lists the browser trims to a maximum length; the server keeps everything and ignores those deletions.</summary>
    public static readonly HashSet<string> KeepAll = new() { "audit", "notifications" };

    /// <summary>Lists shown newest first in the application.</summary>
    public static readonly HashSet<string> NewestFirst = new() { "audit", "notifications", "selfTestRuns" };

    /// <summary>Returns null when allowed, otherwise the reason.</summary>
    public static string? CheckWrite(IReadOnlySet<string> perms, string c, string id, JsonNode? before, JsonNode? after, string? actorId = null)
    {
        bool P(string p) => perms.Contains(p);
        if (P("DATA_ADMIN")) return null; // import, restore and reset run through the normal sync
        if (perms.Count == 0) return "Your account has no permissions.";

        if (c == "__doc")
        {
            if (id == "__collections") return null; // list of collection names kept by the browser adapter
            if (id == "settings")
            {
                if (P("CONFIG_EDIT_ALL")) return null;
                return OnlyCountersMoved(before, after) ? null : "Only configuration administrators can change system settings.";
            }
            return JsonNode.DeepEquals(before, after) ? null : $"Only data administrators can change '{id}'.";
        }
        if (c == "authState") return P("USER_ACCOUNTS_MANAGE") ? null : "Only account managers can unlock sign-ins.";
        if (c == "userPermissions")
        {
            // permissions given to or taken from one person: account managers only, never for themselves, never "data administrator"
            if (!P("USER_ACCOUNTS_MANAGE")) return "Only account managers can change a person's permissions.";
            var a = after as JsonObject;
            if (a != null && Json.Str(a["permissionCode"]) == "DATA_ADMIN" && Json.Str(a["effect"]) != "DENY") return "Only a data administrator can give the data administrator permission.";
            var who = Json.Str((a ?? before as JsonObject)?["userId"]);
            if (actorId != null && who == actorId) return "You cannot change your own permissions. Ask another account manager.";
            return null;
        }
        if (c == "rolePermissions" && after is JsonObject rpa && Json.Str(rpa["permissionId"]) == "PRM-DATA_ADMIN" && Json.Str(rpa["status"]) == "ACTIVE"
            && !(before is JsonObject rpb && Json.Str(rpb["status"]) == "ACTIVE" && Json.Str(rpb["permissionId"]) == "PRM-DATA_ADMIN"))
            return "Only a data administrator can put the data administrator permission in a permission group.";
        if (SecurityLists.Contains(c))
        {
            if (P("USER_ACCOUNTS_MANAGE") || P("CONFIG_EDIT_ALL")) return null;
            if (c == "users" && P("CLEARANCE_FINAL") && OnlyDeactivation(before, after)) return null;
            return $"Only account managers can change {c}.";
        }
        // a new designation can be added while registering an employee (js/spar-people.js): add only – changing or removing stays with configuration admins
        if (c == "designations" && before == null && after is JsonObject nd && P("DESIGNATION_CREATE") && !P("CONFIG_EDIT_ALL"))
            return Json.Str(nd["status"]) == "ACTIVE" && Json.Str(nd["name"]).Trim().Length >= 2 ? null : "A new designation needs a name and must be active.";
        // IT Systems Registry (js/spar-registry.js): registry managers keep the system profiles and may add or update applications,
        // never remove them (an application is retired by setting it inactive)
        if (c == "codeRepositories" && after == null && before != null) return "A repository record is kept – archive it instead of deleting.";
        if (c is "registryDetails" or "codeRepositories") return P("REGISTRY_MANAGE") || P("CONFIG_EDIT_ALL") ? null : "Only registry managers can change the IT Systems Registry.";
        if (c == "applications" && after != null && P("REGISTRY_MANAGE") && !P("CONFIG_EDIT_ALL") && !P("CONFIG_EDIT_IT"))
            return Json.Str(after["name"]).Trim().Length >= 2 ? null : "An application needs a name.";
        if (ConfigLists.TryGetValue(c, out var perm))
        {
            if (P("CONFIG_EDIT_ALL") || (perm.Length > 0 && P(perm)) || P("LEGACY_IMPORT")) return null;
            return $"You are not authorised to change the configuration list '{c}'.";
        }
        if (c == "customModules") return P("CUSTOM_MODULE_MANAGE") || P("CONFIG_EDIT_ALL") ? null : "Only module administrators can change custom modules.";

        // ---- SPAR extensions: compliance documents, cashier shifts, PDPA registers
        if (c == "complianceDocs") return P("COMPLIANCE_MANAGE") ? null : "You cannot record compliance documents.";
        if (c == "cashierShifts")
        {
            if (!P("CASH_SHIFT_MANAGE") && !P("CASH_SIGNOFF")) return "You cannot open or close cashier shifts.";
            var was = Json.Str((before as JsonObject)?["status"]);
            var now = Json.Str((after as JsonObject)?["status"]);
            if ((now == "SIGNED_OFF" && was != "SIGNED_OFF") || was == "SIGNED_OFF") return P("CASH_SIGNOFF") ? null : "Only a store manager can sign off a cashier shift.";
            return null;
        }
        if (c is "dataSubjectRequests" or "dataBreaches") return P(ScopeFilter.DataProtectionPermission) ? null : "Only data protection staff can change this register.";
        if (c == "notificationPreferences")
            return P("USER_ACCOUNTS_MANAGE") || (actorId != null && Json.Str((after as JsonObject)?["userId"] ?? (before as JsonObject)?["userId"]) == actorId) ? null : "You can only change your own notification settings.";
        if (c == "privacyAcknowledgements")
            return actorId != null && Json.Str((after as JsonObject)?["userId"]) == actorId && before == null ? null : "A privacy notice can only be acknowledged by the person themselves.";

        // ---- My profile and forgotten passwords (spar-profile.js)
        if (c == "passwordResetRequests") return P("USER_ACCOUNTS_MANAGE") ? null : "Only account managers can handle password reset requests.";
        if (c == "userProfiles") return ProfileRule(before as JsonObject, after as JsonObject, actorId, P("USER_ACCOUNTS_MANAGE"));
        if (c == "profileChangeRequests")
        {
            var who = Json.Str((after as JsonObject)?["userId"] ?? (before as JsonObject)?["userId"]);
            var was = Json.Str((before as JsonObject)?["status"]);
            var now = Json.Str((after as JsonObject)?["status"]);
            if (before == null) return who == actorId && now == "PENDING" ? null : "You can only request changes to your own details.";
            if (was != "PENDING") return "This request has already been decided.";
            if (now == "CANCELLED") return who == actorId ? null : "Only the person who asked can cancel the request.";
            if (now is "APPROVED" or "REJECTED")
                return !P("EMP_EDIT") ? "Only HR (employee editors) can approve changes to personal details."
                     : who == actorId ? "You cannot approve changes to your own details." : null;
            return now == "PENDING" && who == actorId ? null : "The request is not valid.";
        }

        // ---- service management, SLA, AMC, IAS 16, satisfaction and improvement (spar-itsm.js)
        if (c is "workflowEscalations" or "slaEscalations" or "systemAlerts") return "Reminders and escalations are recorded by the server only.";
        if (c == "changeRequests")
        {
            if (!P("CHANGE_REQUEST") && !P("CHANGE_MANAGE")) return "You cannot raise or update changes.";
            var was = Json.Str((before as JsonObject)?["state"]);
            var now = Json.Str((after as JsonObject)?["state"]);
            // a standard (pre-approved) change is authorised when raised – unless it was turned into one after being raised as normal / emergency
            var standard = Json.Str((after as JsonObject)?["changeType"]) == "STANDARD" && (before == null || Json.Str(before["changeType"]) == "STANDARD");
            if (standard && now == "AUTHORISED" && was is "" or "DRAFT" or "SUBMITTED") return null;
            string[] managerOnly = ["AUTHORISED", "SCHEDULED", "REJECTED", "CLOSED"];
            if (was != now && (managerOnly.Contains(now) || managerOnly.Contains(was) && now != "IMPLEMENTING" && now != "REVIEW") && !P("CHANGE_MANAGE"))
                return "Only the change manager can authorise, schedule, reject or close a change.";
            return null;
        }
        if (c == "cabVotes")
            return P("CAB_MEMBER") && actorId != null && Json.Str((after as JsonObject)?["userId"] ?? (before as JsonObject)?["userId"]) == actorId ? null : "Only CAB members can record their own vote.";
        if (c is "amcVisits") return P("WARRANTY_MANAGE") || P("MAINTENANCE_MANAGE") ? null : "You cannot record contract service visits.";
        if (c is "depreciationRuns" or "assetValueAdjustments")
        {
            if (!P("FA_POST")) return "Only finance users can post depreciation, impairments or revaluations.";
            var bs = Json.Str((before as JsonObject)?["status"]);
            if (bs is "POSTED" or "REVERSED" && !(bs == "POSTED" && Json.Str((after as JsonObject)?["status"]) == "REVERSED"))
                return "A posted entry cannot be changed or deleted – post a reversal instead.";
            return null;
        }
        if (c == "csatResponses")
            return before == null && actorId != null && Json.Str((after as JsonObject)?["userId"]) == actorId ? null : "A satisfaction rating can only be given once, by the person who reported the ticket.";
        if (c == "improvements")
            return P("IMPROVEMENT_MANAGE") || (before == null && Json.Str((after as JsonObject)?["status"]) == "IDENTIFIED") ? null : "Only improvement managers can update the improvement register.";
        // ---- document library and digital forms (spar-docs.js)
        if (c == "libraryDocs") return P("DOC_MANAGE") ? null : "Only document controllers can publish or change library documents.";
        if (c == "docAcknowledgements")
            return before == null && actorId != null && Json.Str((after as JsonObject)?["userId"]) == actorId ? null : "A document can only be acknowledged by the reader, once.";
        if (c == "formSubmissions") return FormRule(perms, before as JsonObject, after as JsonObject, actorId);
        if (c == "budgetCommitments") return CommitRule(perms, before as JsonObject, after as JsonObject, actorId);
        // request approval workflows (Administration › Request Approval Workflows, spar-reqwf.js)
        if (c == "requestWorkflows") return after == null ? "Workflows are kept – set them to Not used instead of deleting."
            : P("REQUEST_WORKFLOW_MANAGE") || P("CONFIG_EDIT_ALL") ? null : "Only administrators can change request approval workflows.";
        if (c == "formDefinitions") return P("FORM_DESIGN") ? null : "Only form designers can change digital forms.";

        // ---- invoice lifecycle (spar-invoice.js)
        if (c == "invoices") return InvoiceRule(perms, before as JsonObject, after as JsonObject, actorId);
        if (c == "budgets") return BudgetRule(perms, before as JsonObject, after as JsonObject, actorId);
        // network and power register (IP plan, VLANs, UPS) – network administrators only
        if (c is "vlans" or "ipAddresses" or "upsUnits" or "elvDiagrams") return P("NETWORK_MANAGE") ? null : "Only network administrators can change the network and power register.";
        if (c is "grvs" or "serviceRecords")
        {
            if (after == null) return "Goods received vouchers and service records are kept and cannot be deleted.";
            return P("INV_CREATE") || P("INV_FIN_ACK") || P("INV_ADMIN") || P("FORM_PROCESS") || P("ASSET_LIFECYCLE_MANAGE") ? null : "You cannot record goods received or service completion.";
        }

        // ---- customer complaints and feedback (spar-crm.js): the public QR form writes through the server only;
        //      staff log complaints taken by phone / in store and work on them with the CRM permission
        if (c == "customerFeedback")
        {
            if (after == null) return "Customer feedback is kept - close it instead of deleting.";
            if (!P("CRM_MANAGE")) return "Only customer care staff can record or update customer feedback.";
            if (before == null) return Json.Str(after["source"]) == "STAFF" ? null : "Feedback from the public form is created by the server only.";
            foreach (var k in new[] { "kind", "message", "source", "createdAt", "rating", "contact", "customerName" }) if (!JsonNode.DeepEquals(before[k], after[k])) return "What the customer wrote cannot be changed.";
            return null;
        }
        // ---- gate passes and asset purchase requests (spar-facility.js)
        if (c == "gatePasses") return FlowRule(perms, before as JsonObject, after as JsonObject, actorId, "GATEPASS_REQUEST", "GATEPASS_APPROVE",
            new() { ["PENDING>APPROVED"] = "GATEPASS_APPROVE*", ["PENDING>REJECTED"] = "GATEPASS_APPROVE*", ["APPROVED>OUT"] = "GATEPASS_SECURITY", ["APPROVED>CLOSED"] = "GATEPASS_SECURITY", ["OUT>RETURNED"] = "GATEPASS_SECURITY", ["PENDING>CANCELLED"] = "~", ["APPROVED>CANCELLED"] = "~" });
        // an approved request (e.g. CAPEX) raises its purchase request already approved – the approvals were done on the request
        if (c == "assetPurchaseRequests" && before == null && after is JsonObject apr && Json.Str(apr["fromFormId"]) is { Length: > 0 } ffid)
        {
            var src = Lists?.Invoke("formSubmissions").FirstOrDefault(x => Json.Str(x["id"]) == ffid);
            if (src == null || Json.Str(src["status"]) != "COMPLETED") return "The request this purchase comes from is not approved.";
            if (Json.Str(apr["requestedBy"]) != actorId || !(perms.Contains("ASSET_PR_CREATE") || perms.Contains("ASSET_PR_PROCESS") || perms.Contains("FORM_PROCESS"))) return "You cannot raise this purchase request.";
            if (Json.Str(src["requesterId"]) != actorId && !perms.Contains("ASSET_PR_PROCESS") && !perms.Contains("FORM_PROCESS")) return "Only the requester or procurement can raise the purchase for this request.";
            if (Lists!("assetPurchaseRequests").Any(x => Json.Str(x["fromFormId"]) == ffid && Json.Str(x["status"]) != "CANCELLED")) return "A purchase request already exists for this request.";
            return Json.Str(apr["status"]) == "APPROVED" ? null : "A purchase request from an approved request starts as approved.";
        }
        if (c == "assetPurchaseRequests") return FlowRule(perms, before as JsonObject, after as JsonObject, actorId, "ASSET_PR_CREATE", "ASSET_PR_APPROVE",
            new() { ["PENDING>APPROVED"] = "ASSET_PR_APPROVE*", ["PENDING>REJECTED"] = "ASSET_PR_APPROVE*", ["APPROVED>ORDERED"] = "ASSET_PR_PROCESS", ["ORDERED>RECEIVED"] = "ASSET_PR_PROCESS", ["PENDING>CANCELLED"] = "~", ["APPROVED>CANCELLED"] = "~" });
        // ---- on-site IT visits booked on tickets (spar-hdx.js)
        if (c == "siteVisits") return after == null ? "Visits are kept - cancel them instead of deleting." : P("HELPDESK_DIAGNOSE") || P("HELPDESK_RESOLVE") ? null : "Only IT technicians can book or update on-site visits.";
        // ---- POS (24x7 Retail) user requests and licence contracts (spar-posusers.js)
        if (c == "retailContracts") return P("RETAIL_LIC_MANAGE") ? null : "Only IT can change POS licence contracts.";
        if (c == "retailRequests") return RetailRequestRule(perms, before as JsonObject, after as JsonObject, actorId);
        // ---- regulated equipment: scale licences, calibrations, repairs with costs (spar-scales.js)
        if (c is "assetLicences" or "assetCalibrations" or "assetRepairs") return RegulatedRule(perms, c, before as JsonObject, after as JsonObject, actorId);
        // ---- store checklists and audits (spar-storeops.js): templates by managers; runs by store staff and auditors, never deleted,
        //      and a submitted run is final (only a reviewer note can be added)
        // ---- approval positions and delegations (spar-positions.js)
        if (c == "approvalPositions") return P("APPROVAL_POSITION_MANAGE") || P("CONFIG_EDIT_ALL") ? null : "Only position administrators can change approval positions.";
        if (c == "approverDelegations")
        {
            if (after == null) return "Delegations are kept – cancel them instead of deleting.";
            var d = (JsonObject)after;
            var to = Json.Str(d["toUserId"]); var fromUser = Json.Str(d["fromUserId"]);
            if (to.Length == 0) return "Choose who acts.";
            if (to == fromUser) return "A person cannot delegate to themselves.";
            if (Json.Str(d["from"]).Length == 0 || Json.Str(d["to"]).Length == 0 || string.CompareOrdinal(Json.Str(d["from"]), Json.Str(d["to"])) > 0) return "Give a valid start and end date.";
            if (P("DELEGATION_MANAGE")) return null;
            // everyone else: only their own approvals, never acting appointments, and only their own delegations
            var owner = Json.Str((before as JsonObject)?["fromUserId"] ?? d["fromUserId"]);
            if (Json.Str(d["kind"]) == "ACTING" || Json.Str(d["fromPositionId"]).Length > 0) return "Only HR can make acting appointments or delegate a position.";
            return owner == actorId && fromUser == actorId ? null : "You can only delegate your own approvals.";
        }
        if (c == "checklistTemplates") return P("STORE_CHECKLIST_MANAGE") ? null : "Only operations managers can change checklist templates.";
        if (c == "checklistRuns")
        {
            if (after == null) return "Checklists are kept – they cannot be deleted.";
            if (!P("STORE_CHECKLIST_DO") && !P("STORE_AUDIT")) return "You cannot fill in store checklists.";
            if (before is JsonObject bo && Json.Str(bo["status"]) == "SUBMITTED")
            {
                var a = (JsonObject)after.DeepClone(); var b = (JsonObject)bo.DeepClone();
                foreach (var k in new[] { "reviewNote", "reviewedBy", "reviewedDate", "ticketIds", "modifiedBy", "modifiedDate", "version" }) { a.Remove(k); b.Remove(k); }
                if (!JsonNode.DeepEquals(a, b)) return "A submitted checklist cannot be changed.";
                if (!JsonNode.DeepEquals(bo["reviewNote"], after["reviewNote"]) && !P("STORE_AUDIT")) return "Only auditors can review checklists.";
            }
            return null;
        }

        return null; // transactional records – the application's own rules apply
    }

    /// <summary>
    /// Licences, calibrations and repairs are never deleted (they are cancelled or superseded). Store managers may only
    /// record a routine (internal) check and report a fault; repair costs above the limit need a second person's approval,
    /// and a closed repair can only receive its invoice link afterwards.
    /// </summary>
    /// <summary>
    /// POS user requests: raised by store / HR / IT users, approved by a manager who did not raise it, completed by IT.
    /// What was asked for cannot be changed after submission, and finished requests are read-only.
    /// </summary>
    private static string? RetailRequestRule(IReadOnlySet<string> perms, JsonObject? before, JsonObject? after, string? actorId)
    {
        bool P(string p) => perms.Contains(p);
        if (after == null) return "Requests are kept – cancel them instead of deleting.";
        var now = Json.Str(after["status"]);
        if (before == null)
            return (P("RETAIL_REQ_CREATE") || P("RETAIL_LIC_MANAGE")) && now == "PENDING_MGR" && Json.Str(after["requestedBy"]) == actorId ? null : "You cannot raise POS user requests.";
        var was = Json.Str(before["status"]);
        if (!JsonNode.DeepEquals(before["payload"], after["payload"]) || Json.Str(before["type"]) != Json.Str(after["type"]) || Json.Str(before["requestedBy"]) != Json.Str(after["requestedBy"]))
            return "A submitted request cannot be changed – cancel it and raise a new one.";
        if (was == now) return was is "PENDING_MGR" or "PENDING_IT" && (P("RETAIL_REQ_APPROVE") || P("RETAIL_LIC_MANAGE")) ? null : "This request cannot be changed.";
        return (was, now) switch
        {
            ("PENDING_MGR", "PENDING_IT" or "REJECTED") => !P("RETAIL_REQ_APPROVE") ? "Only a store or operations manager can approve this stage."
                : Json.Str(before["requestedBy"]) == actorId ? "You raised this request, so another manager must approve it." : null,
            ("PENDING_MGR", "CANCELLED") => Json.Str(before["requestedBy"]) == actorId || P("RETAIL_LIC_MANAGE") ? null : "Only the person who raised it can cancel it.",
            ("PENDING_IT", "COMPLETED" or "REJECTED") => P("RETAIL_LIC_MANAGE") ? null : "Only IT can complete POS user requests.",
            _ => "This request is already closed.",
        };
    }

    /// <summary>
    /// A simple request flow: raised by someone with the create permission as PENDING by themselves; each status move
    /// needs the permission in the map ("*" = not by the person who raised it, "~" = the raiser or an approver);
    /// the lines (items) cannot change after submission; records are never deleted.
    /// </summary>
    private static string? FlowRule(IReadOnlySet<string> perms, JsonObject? before, JsonObject? after, string? actorId, string createPerm, string approvePerm, Dictionary<string, string> moves)
    {
        if (after == null) return "These records are kept - cancel instead of deleting.";
        var now = Json.Str(after["status"]);
        if (before == null) return perms.Contains(createPerm) && now == "PENDING" && Json.Str(after["requestedBy"]) == actorId ? null : "You cannot raise this request.";
        if (!JsonNode.DeepEquals(before["items"], after["items"]) || Json.Str(before["requestedBy"]) != Json.Str(after["requestedBy"])) return "A submitted request cannot be changed - cancel it and raise a new one.";
        var was = Json.Str(before["status"]);
        if (was == now) return perms.Contains(approvePerm) || Json.Str(before["requestedBy"]) == actorId ? null : "You cannot change this request.";
        if (!moves.TryGetValue(was + ">" + now, out var need)) return "This request cannot move from " + was + " to " + now + ".";
        if (need == "~") return Json.Str(before["requestedBy"]) == actorId || perms.Contains(approvePerm) ? null : "Only the person who raised it or an approver can cancel it.";
        var notSelf = need.EndsWith("*"); var p = need.TrimEnd('*');
        if (!perms.Contains(p)) return "You are not allowed to do this step.";
        if (notSelf && Json.Str(before["requestedBy"]) == actorId) return "You raised this request, so someone else must approve it.";
        return null;
    }

    private static bool IsTrue(JsonNode? n) => n is JsonValue v && v.TryGetValue<bool>(out var b) && b;
    private static bool IsFalse(JsonNode? n) => n is JsonValue v && v.TryGetValue<bool>(out var b) && !b;

    private static string? RegulatedRule(IReadOnlySet<string> perms, string c, JsonObject? before, JsonObject? after, string? actorId)
    {
        bool P(string p) => perms.Contains(p);
        if (after == null) return "Licence, calibration and repair records are kept – cancel them instead of deleting.";
        if (c == "assetLicences") return P("REG_LICENCE_MANAGE") ? null : "You cannot record or renew equipment licences.";
        if (c == "assetCalibrations")
        {
            if (P("CALIBRATION_MANAGE")) return null;
            return P("REG_ROUTINE_CHECK") && before == null && IsFalse(after["external"]) ? null
                : "You can only record a routine accuracy check; calibrations are recorded by the asset team.";
        }
        // assetRepairs
        var was = Json.Str(before?["status"]);
        var now = Json.Str(after["status"]);
        if (before == null && !P("ASSET_REPAIR_MANAGE"))
        {
            if (!P("REG_REPAIR_REPORT")) return "You cannot open repairs.";
            var costs = after["costs"] as JsonObject;
            return now == "OPEN" && (costs == null || costs.All(x => x.Value is null || Json.Num(x.Value) == 0 || x.Key is "otherNote" or "enteredBy")) ? null
                : "You can report the fault; the asset team records the repair and its costs.";
        }
        if (before != null && was is "COMPLETED" or "CANCELLED")
        {
            // only the invoice link may be added to a closed repair
            static JsonObject Core(JsonObject o) { var x = (JsonObject)o.DeepClone(); foreach (var k in new[] { "invoiceId", "modifiedBy", "modifiedDate", "version" }) x.Remove(k); return x; }
            return JsonNode.DeepEquals(Core(before), Core(after)) && (P("ASSET_REPAIR_MANAGE") || P("INV_CREATE")) ? null : "This repair is closed and cannot be changed.";
        }
        var apBefore = before?["costApproval"]; var apAfter = after["costApproval"];
        var approvalChanged = Json.Str(apBefore?["status"]) != Json.Str(apAfter?["status"]) || Json.Str(apBefore?["by"]) != Json.Str(apAfter?["by"]);
        if (approvalChanged && Json.Str(apAfter?["status"]) is "APPROVED" or "REJECTED")
        {
            if (!P("REPAIR_COST_APPROVE")) return "Only cost approvers can approve repair costs.";
            if (actorId != null && Json.Str(after["costs"]?["enteredBy"]) == actorId) return "You entered these costs, so someone else must approve them.";
            if (!JsonNode.DeepEquals(before?["costs"], after["costs"]) || !JsonNode.DeepEquals(before?["parts"], after["parts"])) return "Approving a repair cannot change its costs or parts at the same time.";
            return null;
        }
        if (!P("ASSET_REPAIR_MANAGE")) return "You cannot change repairs.";
        if (now == "COMPLETED" && IsTrue(apAfter?["required"]) && Json.Str(apAfter?["status"]) != "APPROVED")
            return "The repair cost needs approval before the repair can be completed.";
        return null;
    }

    /// <summary>Stages owned by the person who registered the invoice (they may edit it and send it on).</summary>
    private static readonly HashSet<string> RequesterStages = ["DRAFT", "RETURNED", "CLARIFICATION", "DOCS_REQUESTED", "INFO_REQUESTED"];

    /// <summary>
    /// Invoice lifecycle: who may move an invoice from one stage to the next.
    /// Requester → Department Head (review) → Finance acknowledgement → Finance review → Payment → Paid → Archived.
    /// Nobody approves an invoice they registered (segregation of duties); register number and requester never change;
    /// invoices are never deleted (cancelled instead).
    /// </summary>
    private static string? InvoiceRule(IReadOnlySet<string> perms, JsonObject? before, JsonObject? after, string? actorId)
    {
        bool P(string p) => perms.Contains(p);
        if (after == null) return "Invoices are kept in the register and cannot be deleted – cancel them instead.";
        var to = Json.Str(after["stage"]);
        var requester = Json.Str(after["requesterId"]);
        bool isRequester = requester == actorId;
        if (before == null)
            return (P("INV_CREATE") || P("INV_FIN_ACK")) && isRequester && to is "DRAFT" or "DEPT_REVIEW" ? null : "You cannot register invoices.";
        if (Json.Str(before["registerNo"]) != Json.Str(after["registerNo"]) || Json.Str(before["requesterId"]) != requester)
            return "The register number and the person who registered an invoice cannot be changed.";
        var from = Json.Str(before["stage"]);
        bool deptApprover = Json.Str(before["deptHeadUserId"]) is { Length: > 0 } h ? h == actorId || P("INV_ADMIN") : P("INV_DEPT_APPROVE");
        bool owner = isRequester || P("INV_CREATE");
        if (from == to)
        {
            // edits within a stage: by whoever holds the invoice at that stage
            if (RequesterStages.Contains(from)) return owner || P("INV_ADMIN") ? null : "Only the department that registered the invoice can change it now.";
            if (from == "DEPT_REVIEW") return deptApprover || owner ? null : "The invoice is with the Department Head.";
            if (from == "BUDGET_APPROVAL") return P("INV_BUDGET_OVERRIDE") || P("INV_ADMIN") ? null : "The invoice is waiting for budget approval.";
            if (from == "FIN_ACK") return P("INV_FIN_ACK") || P("INV_ADMIN") ? null : "The invoice is with Finance.";
            if (from is "FIN_REVIEW" or "ON_HOLD") return P("INV_FIN_APPROVE") || P("INV_ADMIN") ? null : "The invoice is with Finance for review.";
            if (from == "PAYMENT") return P("INV_PAY") || P("INV_ADMIN") ? null : "Only Finance can record payments.";
            if (from is "PAID" or "ARCHIVED") return P("INV_PAY") || P("INV_ADMIN") ? null : "A paid invoice cannot be changed.";
            return P("INV_ADMIN") ? null : "This invoice can no longer be changed.";
        }
        if (to == "CANCELLED")
            return P("INV_ADMIN") || (owner && from is "DRAFT" or "RETURNED") ? null : "Only an invoice administrator can cancel an invoice in progress.";
        string? need = (from, to) switch
        {
            ("DRAFT" or "RETURNED" or "CLARIFICATION", "DEPT_REVIEW") => owner ? null : "Only the requester can submit the invoice.",
            ("DOCS_REQUESTED", "FIN_ACK") or ("INFO_REQUESTED", "FIN_REVIEW") => owner ? null : "Only the requester can answer Finance.",
            ("DEPT_REVIEW", "FIN_ACK" or "BUDGET_APPROVAL" or "REJECTED" or "RETURNED" or "CLARIFICATION") => !deptApprover ? "Only the Department Head can review this invoice." : isRequester ? "You cannot approve an invoice you registered." : null,
            ("BUDGET_APPROVAL", "FIN_ACK" or "REJECTED" or "RETURNED") => !P("INV_BUDGET_OVERRIDE") ? "Only a Budget Controller can approve an invoice over budget." : isRequester ? "You cannot approve an invoice you registered." : null,
            ("FIN_ACK", "FIN_REVIEW" or "DOCS_REQUESTED" or "DEPT_REVIEW") => P("INV_FIN_ACK") ? null : "Only Finance can acknowledge invoices.",
            ("FIN_REVIEW", "PAYMENT" or "REJECTED" or "ON_HOLD" or "INFO_REQUESTED") or ("ON_HOLD", "FIN_REVIEW" or "PAYMENT" or "REJECTED") =>
                !P("INV_FIN_APPROVE") ? "Only a Finance Manager can approve invoices for payment." : isRequester ? "You cannot approve an invoice you registered." : null,
            ("PAYMENT", "PAID") => P("INV_PAY") ? null : "Only Finance can complete payments.",
            ("PAID", "ARCHIVED") => P("INV_PAY") || P("INV_ADMIN") ? null : "Only Finance can archive invoices.",
            _ => P("INV_ADMIN") ? null : $"An invoice cannot move from {from} to {to}.",
        };
        return need;
    }

    /// <summary>
    /// Budgets: Draft → Department review → Management approval → Finance approval → Active. Revisions are new versions
    /// (a new draft that replaces the active budget when it is approved). Active budgets do not change; whoever prepared
    /// a budget cannot give the management or finance approval; budgets are never deleted.
    /// </summary>
    private static string? BudgetRule(IReadOnlySet<string> perms, JsonObject? before, JsonObject? after, string? actorId)
    {
        bool P(string p) => perms.Contains(p);
        if (after == null) return "Budgets are kept – close or reject them instead of deleting.";
        bool preparer = P("INV_BUDGET_MANAGE") || P("INV_DEPT_APPROVE");
        var to = Json.Str(after["status"]);
        if (before == null) return preparer && to == "DRAFT" ? null : "You cannot prepare budgets.";
        var from = Json.Str(before["status"]);
        bool author = Json.Str(before["createdBy"]) == actorId;
        bool deptHead = Json.Str(before["deptHeadUserId"]) is { Length: > 0 } h ? h == actorId : P("INV_DEPT_APPROVE");
        if (from == to)
        {
            if (from is "DRAFT" or "RETURNED") return preparer || author ? null : "Only budget preparers can change a draft budget.";
            if (from == "ACTIVE")
            {
                // an active budget keeps its figures; only its replacement / closing is recorded
                var b = (JsonObject)before.DeepClone(); var a = (JsonObject)after.DeepClone();
                foreach (var k in new[] { "replacedById", "modifiedBy", "modifiedDate", "history" }) { b.Remove(k); a.Remove(k); }
                return JsonNode.DeepEquals(b, a) || P("INV_BUDGET_MANAGE") && Json.Num(before["amount"]) == Json.Num(after["amount"]) && JsonNode.DeepEquals(before["months"], after["months"])
                    ? null : "An active budget cannot be changed – revise it to create a new version.";
            }
            return P("INV_BUDGET_MANAGE") ? null : "The budget is in approval.";
        }
        return (from, to) switch
        {
            ("DRAFT" or "RETURNED", "DEPT_REVIEW") => preparer || author ? null : "Only budget preparers can submit a budget.",
            ("DRAFT" or "RETURNED", "CANCELLED") => preparer || author ? null : "Only budget preparers can cancel a draft.",
            ("DEPT_REVIEW", "MGMT_APPROVAL" or "RETURNED" or "REJECTED") => deptHead || P("INV_BUDGET_MANAGE") ? null : "Only the Department Head reviews this budget.",
            ("MGMT_APPROVAL", "FIN_APPROVAL" or "RETURNED" or "REJECTED") => !P("BUDGET_MGMT_APPROVE") ? "Only management approves budgets." : author ? "You cannot approve a budget you prepared." : null,
            ("FIN_APPROVAL", "ACTIVE" or "RETURNED" or "REJECTED") => !P("INV_FIN_APPROVE") ? "Only a Finance Manager gives the final budget approval." : author ? "You cannot approve a budget you prepared." : null,
            ("ACTIVE", "SUPERSEDED") => P("INV_FIN_APPROVE") || P("INV_BUDGET_MANAGE") ? null : "Only Finance can replace a budget.",
            ("ACTIVE", "CLOSED") => P("INV_BUDGET_MANAGE") || P("INV_FIN_APPROVE") ? null : "Only a Budget Controller can close a budget.",
            _ => $"A budget cannot move from {from} to {to}.",
        };
    }

    /// <summary>
    /// My profile: each person edits only their own profile (photo, preferred name, work phone, extension, about).
    /// The photo is a small picture kept in the record (JPEG / PNG, at most ~200 KB). Account managers may remove a photo.
    /// </summary>
    private static string? ProfileRule(JsonObject? before, JsonObject? after, string? actorId, bool accountsAdmin)
    {
        var who = Json.Str(after?["userId"] ?? before?["userId"]);
        if (who != actorId && !(accountsAdmin && (after == null || Json.Str(after["photo"]).Length == 0))) return "You can only change your own profile.";
        if (before != null && after != null && Json.Str(before["userId"]) != Json.Str(after["userId"])) return "The profile owner cannot be changed.";
        if (after == null) return null;
        var photo = Json.Str(after["photo"]);
        if (photo.Length > 0 && (!(photo.StartsWith("data:image/jpeg;base64,", StringComparison.Ordinal) || photo.StartsWith("data:image/png;base64,", StringComparison.Ordinal)) || photo.Length > 280_000))
            return "The profile picture must be a JPEG or PNG image of at most 200 KB.";
        foreach (var k in new[] { "preferredName", "workPhone", "extension", "about", "jobTitle" })
            if (Json.Str(after[k]).Length > 500) return "A profile field is too long.";
        return null;
    }

    /// <summary>
    /// Digital forms: the requester creates the form; approval steps can only be decided by an approver acting in their own
    /// name (never the requester – segregation of duties) and a decided step cannot be changed; receipt of equipment
    /// confirmed with the receiver's own account must be done by that receiver.
    /// </summary>
    private static string? FormRule(IReadOnlySet<string> perms, JsonObject? before, JsonObject? after, string? actorId)
    {
        bool P(string p) => perms.Contains(p);
        if (after == null) return P("FORM_PROCESS") && Json.Str(before?["status"]) is "DRAFT" or "CANCELLED" ? null : "Submitted forms are kept as records and cannot be deleted.";
        var requester = Json.Str(after["requesterId"]);
        if (before == null)
            return requester == actorId && (P("FORM_SUBMIT") || P("FORM_PROCESS")) ? null : "You cannot start this form.";
        if (Json.Str(before["requesterId"]) != requester) return "The requester of a form cannot be changed.";
        bool processor = P("FORM_PROCESS"), approver = P("FORM_APPROVE");
        var bs = before["steps"] as JsonArray ?? [];
        var asx = after["steps"] as JsonArray ?? [];
        // approval positions: whoever holds the position now (or acts for it / is its delegate) - worked out from People data
        var pctx = Lists != null ? ApprovalPositions.CtxOf(before, Lists) : null;
        bool Holds(JsonObject? x) => pctx != null && actorId != null && Json.Str(x?["positionId"]) is { Length: > 0 } pid && ApprovalPositions.Holders(Lists!, pid, pctx).Contains(actorId);
        bool named = bs.OfType<JsonObject>().Any(x => Json.Str(x["userId"]) == actorId || (Json.Str(x["perm"]) is { Length: > 0 } sp && P(sp)) || Holds(x));
        if (!processor && !approver && !named && requester != actorId && Json.Str(after["receiverUserId"]) != actorId && Json.Str(before["recommenderUserId"]) != actorId)
            return "You are not involved in this form.";
        for (int i = 0; i < Math.Max(bs.Count, asx.Count); i++)
        {
            var b = i < bs.Count ? bs[i] as JsonObject : null;
            var a = i < asx.Count ? asx[i] as JsonObject : null;
            var bState = Json.Str(b?["state"]);
            if (bState is "APPROVED" or "REJECTED" or "DONE")
            {
                if (a == null || Json.Str(a["state"]) != bState || Json.Str(a["actedBy"]) != Json.Str(b!["actedBy"])) return "A stage that has been completed cannot be changed.";
                continue;
            }
            if (b != null && a != null && !processor && (Json.Str(a["userId"]) != Json.Str(b["userId"]) || Json.Str(a["roleId"]) != Json.Str(b["roleId"]) || Json.Str(a["perm"]) != Json.Str(b["perm"]) || Json.Str(a["positionId"]) != Json.Str(b["positionId"])))
                return "Only IT staff can reassign a waiting stage.";
            var aState = Json.Str(a?["state"]);
            if (aState is "APPROVED" or "REJECTED" or "DONE")
            {
                if (Json.Str(a!["actedBy"]) != actorId) return "A stage can only be completed in your own name.";
                // who may act: the named person, or holders of the stage's permission, or approvers / IT staff
                var stepUser = Json.Str(b?["userId"]);
                if (stepUser.Length > 0 && stepUser != actorId) return "This stage is assigned to another person.";
                if (Json.Str(b?["type"]) != "TASK" && actorId == requester) return "You cannot approve your own form.";
                var stepPerm = Json.Str(b?["perm"]);
                if (stepUser.Length == 0 && Json.Str(b?["positionId"]).Length > 0)
                {
                    if (!Holds(b)) return "This stage is for the " + Json.Str(b!["positionName"]) + " position and you do not hold it or act for it.";
                }
                else if (stepUser.Length == 0 && !(stepPerm.Length > 0 && P(stepPerm)) && !approver && !processor) return "You are not an approver.";
            }
        }
        // CAPEX (js/spar-capex.js) ------------------------------------------------------------------------------------------------
        bool capex = Json.Str(after["formKey"]) == "REQ_CAPEX";
        // the recommendation if not the lowest quotation: written once, only by the recommendation authority named at submission
        if (!JsonNode.DeepEquals(before["recommendation"], after["recommendation"]))
        {
            if (before["recommendation"] is JsonObject) return "The recommendation has been signed and cannot be changed.";
            var recBy = Json.Str(before["recommenderUserId"]);
            if (recBy.Length == 0 || recBy != actorId) return "Only the recommendation authority of this CAPEX can write the recommendation.";
            if (Json.Str(after["recommendation"]?["userId"]) != actorId) return "A recommendation can only be signed in your own name.";
        }
        if (Json.Str(before["status"]) is not ("DRAFT" or "") && Json.Str(before["recommenderUserId"]) != Json.Str(after["recommenderUserId"]) && !processor)
            return "The recommendation authority of a submitted request cannot be changed.";
        // Finance stage: purchase order details, CAPEX category, depreciation rate and payment information – Finance only
        if (!JsonNode.DeepEquals(before["finance"], after["finance"]) && !P("REQUEST_CLOSE")) return "Only Finance can change the Finance stage.";
        if (capex)
        {
            bool finTask = false;
            for (int i = 0; i < asx.Count; i++)
            {
                var b2 = i < bs.Count ? bs[i] as JsonObject : null; var a2 = asx[i] as JsonObject;
                if (Json.Str(b2?["state"]) is not ("DONE" or "APPROVED" or "REJECTED") && Json.Str(a2?["state"]) == "DONE" && Json.Str(a2?["actedBy"]) == actorId && Json.Str(b2?["type"]) == "TASK") finTask = true;
            }
            var bd = before["data"] as JsonObject; var ad = after["data"] as JsonObject;
            foreach (var k in new[] { "financeRef", "funds", "capexCategory", "deprRate", "financeNote" })
                if (!JsonNode.DeepEquals(bd?[k], ad?[k]) && !P("REQUEST_CLOSE") && !finTask) return "Only Finance can fill in “Finance department use only”.";
        }
        // asset records created from the CAPEX: once, by the asset team
        if (!JsonNode.DeepEquals(before["assetIds"], after["assetIds"]))
        {
            if (!P("ASSET_LIFECYCLE_MANAGE")) return "Asset records are created by the asset team.";
            if (before["assetIds"] is JsonArray ba && ba.Count > 0) return "The asset records of this request were already created.";
        }
        var bRec = before["receipt"] as JsonObject; var aRec = after["receipt"] as JsonObject;
        if (Json.Str(aRec?["acceptedAt"]).Length > 0 && Json.Str(bRec?["acceptedAt"]).Length == 0
            && Json.Str(aRec!["method"]) == "ACCOUNT" && Json.Str(after["receiverUserId"]) != actorId)
            return "Receipt can only be confirmed by the person receiving the equipment.";
        if (Json.Str(bRec?["acceptedAt"]).Length > 0 && !JsonNode.DeepEquals(bRec, aRec)) return "A confirmed receipt cannot be changed.";
        // request types (spar-reqtypes.js): what was approved stays as approved; closure once, by the requester or Finance
        if (Json.Str(before["status"]) == "COMPLETED" && !processor && !JsonNode.DeepEquals(before["data"], after["data"])) return "An approved request cannot be changed.";
        if (!JsonNode.DeepEquals(before["closure"], after["closure"]))
        {
            if (Json.Str(before["closure"]?["status"]) == "CLOSED") return "A closed request cannot be changed.";
            if (Json.Str(after["status"]) != "COMPLETED") return "Only an approved request can be closed.";
            if (requester != actorId && !processor && !P("REQUEST_CLOSE")) return "Only the requester or Finance can close a request.";
        }
        // payment control (CAPEX payment stage): Finance only, after approval, never once closed; recorded payments are not changed or removed
        if (!JsonNode.DeepEquals(before["payments"], after["payments"]) || !JsonNode.DeepEquals(before["paymentDocs"], after["paymentDocs"]))
        {
            if (capex ? !P("REQUEST_CLOSE") : (!processor && !P("REQUEST_CLOSE"))) return "Only Finance can record payments and payment documents.";
            if (Json.Str(after["status"]) != "COMPLETED") return "Payments are recorded only for an approved request.";
            if (Json.Str(before["closure"]?["status"]) == "CLOSED" && !JsonNode.DeepEquals(before["payments"], after["payments"])) return "This request is closed.";
            var bp = before["payments"] as JsonArray ?? []; var ap = after["payments"] as JsonArray ?? [];
            if (ap.Count < bp.Count || bp.Select((p, i) => JsonNode.DeepEquals(p, ap[i])).Any(same => !same)) return "A recorded payment cannot be changed or removed.";
        }
        return null;
    }

    /// <summary>Budget commitment of an approved request: the amount and budget line must be the ones on the request;
    /// raised by someone who approves it (or Finance / IT staff); closed or released once, never deleted.</summary>
    private static string? CommitRule(IReadOnlySet<string> perms, JsonObject? before, JsonObject? after, string? actorId)
    {
        bool P(string p) => perms.Contains(p);
        if (after == null) return "Budget commitments are kept – close or release them instead.";
        bool finance = P("REQUEST_CLOSE") || P("FORM_PROCESS") || P("INV_BUDGET_MANAGE") || P("BUDGET_MANAGE");
        var form = Lists?.Invoke("formSubmissions").FirstOrDefault(x => Json.Str(x["id"]) == Json.Str(after["sourceId"]));
        if (form == null) return "The request of this budget commitment was not found.";
        if (before == null)
        {
            if (Json.Str(after["status"]) != "OPEN") return "A budget commitment starts open.";
            if (Json.Str(form["status"]) is not ("PENDING" or "COMPLETED")) return "Only an approved request commits budget.";
            if (Json.Str(after["requesterId"]) != Json.Str(form["requesterId"])) return "The commitment must name the requester of the request.";
            var data = form["data"] as JsonObject;
            if (Json.Str(after["budgetKey"]) is not { Length: > 0 } bk || Json.Str(data?[bk]) != Json.Str(after["budgetId"])) return "The budget line must be the one on the request.";
            if (Json.Str(after["amountKey"]) is not { Length: > 0 } ak || Math.Abs((Json.Num(data?[ak]) ?? -1) - (Json.Num(after["amount"]) ?? -2)) > 0.01) return "The committed amount must be the amount on the request.";
            if (Lists!("budgetCommitments").Any(x => Json.Str(x["sourceId"]) == Json.Str(after["sourceId"]))) return "This request has already committed its budget.";
            var steps = form["steps"] as JsonArray ?? [];
            var pctx = ApprovalPositions.CtxOf(form, Lists!);
            bool named = steps.OfType<JsonObject>().Any(x => Json.Str(x["userId"]) == actorId || (Json.Str(x["perm"]) is { Length: > 0 } sp && P(sp))
                || (actorId != null && Json.Str(x["positionId"]) is { Length: > 0 } pid && ApprovalPositions.Holders(Lists!, pid, pctx).Contains(actorId)));
            return named || finance || P("FORM_APPROVE") ? null : "Only an approver of the request can commit its budget.";
        }
        foreach (var k in new[] { "budgetId", "amount", "sourceId", "requesterId", "budgetKey", "amountKey" })
            if (!JsonNode.DeepEquals(before[k], after[k])) return "The budget line and amount of a commitment cannot be changed.";
        var was = Json.Str(before["status"]); var now = Json.Str(after["status"]);
        if (was != "OPEN") return JsonNode.DeepEquals(before, after) ? null : "This commitment is " + was.ToLowerInvariant() + " and cannot be changed.";
        if (now is not ("OPEN" or "CLOSED" or "RELEASED")) return "A commitment can only be closed or released.";
        return Json.Str(form["requesterId"]) == actorId || finance ? null : "Only the requester or Finance can close a commitment.";
    }

    private static bool OnlyCountersMoved(JsonNode? before, JsonNode? after)
    {
        if (before is not JsonObject b || after is not JsonObject a) return false;
        var bc = (JsonObject)b.DeepClone(); var ac = (JsonObject)a.DeepClone();
        var bCnt = bc["counters"] as JsonObject; var aCnt = ac["counters"] as JsonObject;
        bc.Remove("counters"); ac.Remove("counters");
        if (!JsonNode.DeepEquals(bc, ac)) return false;
        if (aCnt is null) return bCnt is null;
        foreach (var (k, v) in bCnt ?? new JsonObject())
            if ((Json.Num(aCnt[k]) ?? double.MinValue) < (Json.Num(v) ?? 0)) return false; // counters never go back
        return true;
    }

    private static bool OnlyDeactivation(JsonNode? before, JsonNode? after)
    {
        if (before is not JsonObject b || after is not JsonObject a) return false;
        if (Json.Str(a["status"]) != "INACTIVE") return false;
        var bc = (JsonObject)b.DeepClone(); var ac = (JsonObject)a.DeepClone();
        foreach (var k in new[] { "status", "modifiedBy", "modifiedDate" }) { bc.Remove(k); ac.Remove(k); }
        return JsonNode.DeepEquals(bc, ac);
    }
}
