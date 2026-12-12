using System.Text.Json.Nodes;

namespace Spar.Workplace.Data;

/// <summary>
/// Company phone directory for every employee (permission PHONE_DIRECTORY_VIEW). Built on the server because staff only
/// receive the records of their own stores, while the directory is company-wide. Business contact data only:
///   - company SIMs issued to active employees (name, designation, department, location, number, work e-mail)
///   - shared lines: SIMs not issued to a person but given a directory label (e.g. "Kollupitiya store phone")
///   - location telephone numbers (Configuration › Locations › Telephone)
/// Disconnected / lost / retired / suspended connections, data-only SIMs and SIMs marked "hidden" are not listed.
/// Personal numbers from employee profiles are never included (PDPA).
/// </summary>
public static class PhoneDirectory
{
    private static readonly HashSet<string> Dead = ["IST-DISCONNECTED", "IST-LOST", "IST-RETIRED"];
    private static readonly HashSet<string> VoiceCodes = ["VOICE", "VD"]; // other types (data, M2M, wingle) only when "show" is set

    public static List<Dictionary<string, string>> Build(RecordStore s)
    {
        string Name(string c, string id) => id.Length == 0 ? "" : Json.Str(s.Get(c, id)?["name"]);
        var activeStatus = s.List("employmentStatuses").Where(x => Json.Bool(x["isActive"])).Select(x => Json.Str(x["id"])).ToHashSet();
        var stageCode = s.List("assetLifecycleStages").ToDictionary(x => Json.Str(x["id"]), x => Json.Str(x["code"]));
        var voiceTypes = s.List("simConnectionTypes").Where(x => VoiceCodes.Contains(Json.Str(x["code"]))).Select(x => Json.Str(x["id"])).ToHashSet();
        var issued = new Dictionary<string, JsonObject>();
        foreach (var a in s.List("assignments"))
            if (Json.Str(a["state"]) == "ISSUED") issued.TryAdd(Json.Str(a["itemId"]), a);
        var m365Active = s.List("m365Statuses").Where(x => Json.Str(x["code"]) == "ACTIVE").Select(x => Json.Str(x["id"])).ToHashSet();
        var email = new Dictionary<string, string>();
        foreach (var m in s.List("m365Accounts"))
            if (m365Active.Contains(Json.Str(m["statusId"])) && Json.Str(m["email"]) is { Length: > 3 } em) email.TryAdd(Json.Str(m["employmentId"]), em);
        string Region(string locId) => Name("regions", Json.Str(s.Get("locations", locId)?["regionId"]));

        var list = new List<Dictionary<string, string>>();
        foreach (var i in s.List("items"))
        {
            if (Json.Str(i["categoryId"]) != "CAT-SIM" || Dead.Contains(Json.Str(i["itemStatusId"]))) continue;
            if (stageCode.TryGetValue(Json.Str(i["lifecycleStageId"]), out var st) && st is "SUSPENDED" or "DISCONNECTED") continue;
            var dir = i["directory"] as JsonObject;
            if (Json.Bool(dir?["hidden"])) continue;
            if (!voiceTypes.Contains(Json.Str(i["typeId"])) && !Json.Bool(dir?["show"])) continue;
            var number = Json.Str(i["msisdn"]).Trim();
            if (number.Length == 0) continue;
            var common = new Dictionary<string, string>
            {
                ["id"] = Json.Str(i["id"]), ["number"] = number, ["provider"] = Json.Str(i["provider"]) is { Length: > 0 } p ? p : Name("simProviders", Json.Str(i["providerId"])),
                ["type"] = Name("simConnectionTypes", Json.Str(i["typeId"])), ["extension"] = Json.Str(dir?["extension"]), ["note"] = Json.Str(dir?["note"]),
            };
            if (issued.TryGetValue(Json.Str(i["id"]), out var a) && s.Get("employments", Json.Str(a["employmentId"])) is { } er && activeStatus.Contains(Json.Str(er["employmentStatusId"])))
            {
                var master = s.Get("employeeMasters", Json.Str(er["employeeMasterId"]));
                var loc = Json.Str(er["locationId"]);
                list.Add(new(common)
                {
                    ["kind"] = "PERSON", ["name"] = Json.Str(master?["fullName"]), ["employeeId"] = Json.Str(er["employeeId"]),
                    ["designation"] = Name("designations", Json.Str(er["designationId"])), ["departmentId"] = Json.Str(er["departmentId"]),
                    ["department"] = Name("departments", Json.Str(er["departmentId"])), ["locationId"] = loc, ["location"] = Name("locations", loc),
                    ["region"] = Region(loc), ["email"] = email.TryGetValue(Json.Str(er["id"]), out var em) ? em : "", ["employmentId"] = Json.Str(er["id"]),
                });
            }
            else if (Json.Str(dir?["label"]) is { Length: > 0 } label)
            {
                var loc = Json.Str(i["locationId"]);
                list.Add(new(common)
                {
                    ["kind"] = "SHARED", ["name"] = label, ["employeeId"] = "", ["designation"] = "Shared line", ["departmentId"] = Json.Str(dir?["departmentId"]),
                    ["department"] = Name("departments", Json.Str(dir?["departmentId"])), ["locationId"] = loc, ["location"] = Name("locations", loc),
                    ["region"] = Region(loc), ["email"] = "", ["employmentId"] = "",
                });
            }
        }
        // office mobile number and office e-mail address recorded on the employment (People module): listed for people without a
        // listed company SIM, and the office e-mail is used where there is no active Microsoft 365 account
        var listed = list.Where(r => r["kind"] == "PERSON").Select(r => r["employmentId"]).ToHashSet();
        foreach (var r in list.Where(r => r["kind"] == "PERSON" && r["email"].Length == 0))
            if (s.Get("employments", r["employmentId"]) is { } e0 && Json.Str(e0["officeEmail"]) is { Length: > 3 } oe) r["email"] = oe;
        foreach (var er in s.List("employments"))
        {
            var num = Json.Str(er["officeMobile"]).Trim();
            if (num.Length == 0 || listed.Contains(Json.Str(er["id"])) || !activeStatus.Contains(Json.Str(er["employmentStatusId"]))) continue;
            var master = s.Get("employeeMasters", Json.Str(er["employeeMasterId"]));
            var loc = Json.Str(er["locationId"]);
            list.Add(new()
            {
                ["id"] = "EMP-" + Json.Str(er["id"]), ["number"] = num, ["provider"] = "", ["type"] = "Office mobile", ["extension"] = "", ["note"] = "",
                ["kind"] = "PERSON", ["name"] = Json.Str(master?["fullName"]), ["employeeId"] = Json.Str(er["employeeId"]),
                ["designation"] = Name("designations", Json.Str(er["designationId"])), ["departmentId"] = Json.Str(er["departmentId"]),
                ["department"] = Name("departments", Json.Str(er["departmentId"])), ["locationId"] = loc, ["location"] = Name("locations", loc),
                ["region"] = Region(loc), ["email"] = email.TryGetValue(Json.Str(er["id"]), out var em2) ? em2 : Json.Str(er["officeEmail"]), ["employmentId"] = Json.Str(er["id"]),
            });
        }
        foreach (var l in s.List("locations"))
        {
            if (Json.Str(l["status"]) is { Length: > 0 } ls && ls != "ACTIVE") continue;
            var phone = Json.Str(l["phone"]).Trim();
            if (phone.Length == 0) continue;
            var loc = Json.Str(l["id"]);
            list.Add(new()
            {
                ["id"] = "LOCPH-" + loc, ["kind"] = "LOCATION", ["name"] = Json.Str(l["name"]), ["employeeId"] = "", ["designation"] = "Location telephone",
                ["departmentId"] = "", ["department"] = "", ["locationId"] = loc, ["location"] = Json.Str(l["name"]), ["region"] = Region(loc),
                ["number"] = phone, ["provider"] = "", ["type"] = "Landline", ["extension"] = "", ["note"] = Json.Str(l["address"]), ["email"] = Json.Str(l["email"]), ["employmentId"] = "",
            });
        }
        return list.OrderBy(x => x["kind"] == "PERSON" ? 0 : 1).ThenBy(x => x["name"], StringComparer.OrdinalIgnoreCase).ToList();
    }
}
