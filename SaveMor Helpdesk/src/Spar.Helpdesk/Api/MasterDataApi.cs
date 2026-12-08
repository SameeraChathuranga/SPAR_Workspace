using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using Dapper;
using Microsoft.Data.SqlClient;
using Spar.Helpdesk.Data;

namespace Spar.Helpdesk.Api;

/// <summary>
/// Master Data (SRS 3.7 – 3.9). Stores ask the SaveMor Master Data team to create items, change items, change prices or
/// delist items (requests MD-yyyy-nnnnnnn with item lines, checked as they are typed); the team reviews line by line;
/// master files (suppliers, hierarchy, items, barcodes) are loaded by import with a preview, a second person and rollback.
/// The Master Data team = users with the role Master Data processor / approver (and, as before, members of the team SPAR-MDM and SPAR IT administrators); approvers and
/// administrators in it assign requests and apply / roll back imports.
/// </summary>
public static class MasterDataApi
{
    public sealed record Access(bool Md, bool MdSup);
    public sealed record ReqRow(int Id, string? Number, string Type, int OrgId, int SiteId, string Status, string? Title, int CreatedBy, int? AssigneeId);
    public sealed record LineRow(int Id, int RequestId, int LineNo, string Status, string? ItemCode, string? Description, string? Barcode, string? SupplierCode, string? SubcatCode,
        string? Uom, decimal? Cost, decimal? Price, string? Reason, string? Question, string? Answer, string? RejectReason, string? RejectNote, string? NewItemCode);
    public sealed record Problem(int? LineId, int? LineNo, string Field, string Level, string Message);

    static readonly string[] OpenLine = ["IN_REVIEW", "APPROVED", "QUESTION"];
    static readonly string[] Final = ["COMPLETED", "REJECTED", "PARTLY_COMPLETED", "CANCELLED"];

    public static async Task<Access> AccessAsync(SqlConnection c, Actor a)
    {
        if (a.Admin) return new(true, true);
        // the Master Data roles; SPAR IT staff in the SPAR-MDM team keep working as before
        if (a.Md) return new(true, a.Role == Roles.MdApprover);
        if (!a.Spar) return new(false, false);
        var md = await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.TeamMembers m JOIN hd.Teams t ON t.Id=m.TeamId WHERE t.Code='SPAR-MDM' AND t.Status='ACTIVE' AND m.UserId=@Id", new { a.Id }) > 0;
        return new(md, md && a.Supervisor);
    }

    // which requests a person sees: stores like their tickets (owner: all; manager: own stores; staff: own); the team: all but drafts
    static (string Sql, object Args) Scope(Actor a, Access acc) => a.Role switch
    {
        _ when acc.Md => ("r.Status NOT IN ('DRAFT','CANCELLED')", new { }),
        Roles.IrOwner => ("r.OrgId=@scopeOrg", new { scopeOrg = a.OrgId }),
        Roles.IrManager => ("r.OrgId=@scopeOrg AND (r.CreatedBy=@scopeUser OR NOT EXISTS(SELECT 1 FROM hd.UserSites x WHERE x.UserId=@scopeUser) OR r.SiteId IN (SELECT SiteId FROM hd.UserSites WHERE UserId=@scopeUser))", new { scopeOrg = a.OrgId, scopeUser = a.Id }),
        Roles.IrStaff => ("r.OrgId=@scopeOrg AND r.CreatedBy=@scopeUser", new { scopeOrg = a.OrgId, scopeUser = a.Id }),
        _ => ("1=0", new { }),
    };

    static async Task<ReqRow?> LoadAsync(SqlConnection c, Actor a, Access acc, int id, SqlTransaction? tx = null)
    {
        var (sql, args) = Scope(a, acc);
        var p = new DynamicParameters(args); p.Add("id", id);
        return await c.QuerySingleOrDefaultAsync<ReqRow>($"SELECT r.Id,r.Number,r.Type,r.OrgId,r.SiteId,r.Status,r.Title,r.CreatedBy,r.AssigneeId FROM hd.MdRequests r WITH (UPDLOCK) WHERE r.Id=@id AND {sql}", p, tx);
    }
    static Task<IEnumerable<LineRow>> LinesAsync(SqlConnection c, int id, SqlTransaction? tx = null) =>
        c.QueryAsync<LineRow>("SELECT Id,RequestId,[LineNo],Status,ItemCode,Description,Barcode,SupplierCode,SubcatCode,Uom,Cost,Price,Reason,Question,Answer,RejectReason,RejectNote,NewItemCode FROM hd.MdLines WHERE RequestId=@id ORDER BY [LineNo]", new { id }, tx);
    static Task Event(SqlConnection c, SqlTransaction? tx, int req, int? line, int? user, string text, bool internalOnly = false) =>
        c.ExecuteAsync("INSERT hd.MdEvents(RequestId,LineId,UserId,At,Text,Internal) VALUES(@req,@line,@user,SYSUTCDATETIME(),@text,@internalOnly)", new { req, line, user, text = U.Clip(text, 1500), internalOnly }, tx);
    static async Task<List<int>> TeamAsync(SqlConnection c, SqlTransaction? tx) => (await c.QueryAsync<int>(
        "SELECT DISTINCT u.Id FROM hd.Users u LEFT JOIN hd.TeamMembers m ON m.UserId=u.Id LEFT JOIN hd.Teams t ON t.Id=m.TeamId WHERE u.Status='ACTIVE' AND (t.Code='SPAR-MDM' OR u.Role IN ('SPAR_ADMIN','MD_PROCESSOR','MD_APPROVER'))", transaction: tx)).ToList();
    static decimal? Dec(JsonNode? n) => decimal.TryParse(U.Str(n), NumberStyles.Number, CultureInfo.InvariantCulture, out var d) ? Math.Round(d, 4) : null;

    // ------------------------------------------------------------------ checks (SRS MD-03, MD-06, MD-07, MD-08)
    public static async Task<List<Problem>> CheckAsync(SqlConnection c, SqlTransaction? tx, Settings settings, ReqRow r, List<LineRow> lines, bool onlyLine = false)
    {
        var s = settings.Get("masterdata");
        decimal vat = Dec(s["vatRate"]) ?? 18, low = Dec(s["marginLow"]) ?? 5, high = Dec(s["marginHigh"]) ?? 60; bool incl = s["pricesIncludeVat"] is null || U.Bool(s["pricesIncludeVat"]);
        var block = U.Bool(s["blockDuplicateBarcode"]); var max = U.Int(s["maxLines"]) ?? 50; var cfg = Fields(settings, r.Type);
        var units = Units(settings).Where(u => u.Active).Select(u => u.Code).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var list = new List<Problem>();
        if (!onlyLine && lines.Count == 0) list.Add(new(null, null, "", "error", "Add at least one item line."));
        if (lines.Count > max) list.Add(new(null, null, "", "error", $"At most {max} item lines in one request."));
        var codes = lines.SelectMany(l => new[] { l.ItemCode }).Where(x => !string.IsNullOrEmpty(x)).Distinct().ToList();
        var items = (await c.QueryAsync<(string ItemCode, decimal? Cost, string Status)>("SELECT ItemCode,Cost,Status FROM hd.MdItems WHERE ItemCode IN @codes", new { codes }, tx)).ToDictionary(x => x.ItemCode, StringComparer.OrdinalIgnoreCase);
        var sup = lines.Select(l => l.SupplierCode).Where(x => !string.IsNullOrEmpty(x)).Distinct().ToList();
        var suppliers = (await c.QueryAsync<(string Code, string Status)>("SELECT Code,Status FROM hd.MdSuppliers WHERE Code IN @sup", new { sup }, tx)).ToDictionary(x => x.Code, x => x.Status, StringComparer.OrdinalIgnoreCase);
        var sub = lines.Select(l => l.SubcatCode).Where(x => !string.IsNullOrEmpty(x)).Distinct().ToList();
        var subcats = (await c.QueryAsync<(string Code, byte Level, string Status)>("SELECT Code,Level,Status FROM hd.MdHierarchy WHERE Code IN @sub", new { sub }, tx)).ToDictionary(x => x.Code, StringComparer.OrdinalIgnoreCase);
        var bcs = lines.Select(l => l.Barcode).Where(x => !string.IsNullOrEmpty(x)).Distinct().ToList();
        // barcode -> the item it belongs to in the master file
        var usedBc = (await c.QueryAsync<(string Barcode, string ItemCode)>("SELECT Barcode,ItemCode FROM hd.MdBarcodes WHERE Barcode IN @bcs", new { bcs }, tx)).GroupBy(x => x.Barcode).ToDictionary(g => g.Key, g => g.First().ItemCode, StringComparer.OrdinalIgnoreCase);
        var bcRules = MdRules.Rules(settings);
        var otherBc = (await c.QueryAsync<(string Barcode, string? Number)>("SELECT l.Barcode, q.Number FROM hd.MdLines l JOIN hd.MdRequests q ON q.Id=l.RequestId WHERE l.Barcode IN @bcs AND q.Id<>@Id AND q.Status IN ('SUBMITTED','IN_REVIEW','WAITING_PARTNER') AND l.Status IN ('IN_REVIEW','APPROVED','QUESTION')", new { bcs, r.Id }, tx))
            .GroupBy(x => x.Barcode).ToDictionary(g => g.Key, g => g.First().Number);
        foreach (var l in lines)
        {
            if (l.Status is "COMPLETED" or "REJECTED") continue;
            void P(string f, string m, bool warn = false) => list.Add(new(l.Id, l.LineNo, f, warn ? "warning" : "error", m));
            // a new-item line may point at an item that already exists (picked from the suggestions): Master Data then activates it for the store
            bool needItem = r.Type != "NEW_ITEM" || !string.IsNullOrEmpty(l.ItemCode);
            if (needItem)
            {
                if (string.IsNullOrEmpty(l.ItemCode)) P("itemCode", "Enter the SaveMor item code.");
                else if (!items.TryGetValue(l.ItemCode, out var it)) P("itemCode", $"Item {l.ItemCode} is not in the master file.");
                else if (it.Status != "ACTIVE" && r.Type != "DELIST") P("itemCode", $"Item {l.ItemCode} is not active.", true);
            }
            // required fields of this kind of request (Admin › Master Data); hidden fields are never asked or checked
            foreach (var (f, label) in FieldLabels)
                if (Field(cfg, f) == "req" && f switch { "description" => l.Description, "barcode" => l.Barcode, "supplierCode" => l.SupplierCode, "subcatCode" => l.SubcatCode, "uom" => l.Uom, "reason" => l.Reason, "cost" => l.Cost?.ToString(CultureInfo.InvariantCulture), _ => l.Price?.ToString(CultureInfo.InvariantCulture) } is null or "")
                    P(f, $"Enter the {label}.");
            if (r.Type == "CHANGE_ITEM")
            {
                var change = new[] { ("description", l.Description), ("barcode", l.Barcode), ("supplierCode", l.SupplierCode), ("subcatCode", l.SubcatCode), ("uom", l.Uom) }.Where(x => Field(cfg, x.Item1) != "off").ToList();
                if (change.Count > 0 && change.All(x => string.IsNullOrEmpty(x.Item2))) P(change[0].Item1, "Fill in what should change.");
            }            if (!string.IsNullOrEmpty(l.Barcode))
            {
                if (MdRules.BarcodeProblem(l.Barcode, bcRules) is { } bp) P("barcode", bp);
                else if (bcRules.MasterFile && usedBc.TryGetValue(l.Barcode, out var owner) && !string.Equals(owner, l.ItemCode, StringComparison.OrdinalIgnoreCase))
                    P("barcode", $"Barcode {l.Barcode} is already used in the master file (item {owner}). If it is the same product, choose it from the suggestions.");
                else if (lines.Count(x => x.Barcode == l.Barcode && x.Status is not ("COMPLETED" or "REJECTED")) > 1) P("barcode", $"Barcode {l.Barcode} is on more than one line.");
                else if (otherBc.TryGetValue(l.Barcode, out var other)) P("barcode", $"Barcode {l.Barcode} is also in open request {other}.", !block);
            }
            if (!string.IsNullOrEmpty(l.SupplierCode) && (!suppliers.TryGetValue(l.SupplierCode, out var st) || st != "ACTIVE")) P("supplierCode", $"Supplier {l.SupplierCode} is not an active supplier.");
            if (!string.IsNullOrEmpty(l.SubcatCode) && (!subcats.TryGetValue(l.SubcatCode, out var sc) || sc.Level != 4 || sc.Status != "ACTIVE")) P("subcatCode", "Choose an active segment.");
            if (!string.IsNullOrEmpty(l.Uom) && !units.Contains(l.Uom)) P("uom", $"Unit {l.Uom} is not in the list of units.");
            if (l.Cost is < 0) P("cost", "The cost cannot be negative.");
            if (l.Price is <= 0) P("price", "The selling price must be more than 0.");
            var cost = l.Cost ?? (l.ItemCode != null && items.TryGetValue(l.ItemCode, out var ic) ? ic.Cost : null);
            if (Field(cfg, "price") != "off" && MdRules.Margin(cost, l.Price, vat, incl) is decimal m)
            {
                if (m < 0) P("price", $"The selling price is below the cost (margin {m}%).");
                else if (m < low) P("price", $"Low margin: {m}% (below {low}%).", true);
                else if (m > high) P("price", $"High margin: {m}% (above {high}%).", true);
            }
        }
        return list;
    }

    /// <summary>The request status follows its lines (SRS MDR-06).</summary>
    static async Task<string> RecomputeAsync(SqlConnection c, SqlTransaction tx, int id)
    {
        var st = (await c.QueryAsync<string>("SELECT Status FROM hd.MdLines WHERE RequestId=@id", new { id }, tx)).ToList();
        var assigned = await c.ExecuteScalarAsync<int?>("SELECT AssigneeId FROM hd.MdRequests WHERE Id=@id", new { id }, tx) != null;
        var status = st.Contains("QUESTION") ? "WAITING_PARTNER"
            : st.Any(x => x is "IN_REVIEW" or "APPROVED") ? (assigned || st.Contains("APPROVED") || st.Any(x => x is "COMPLETED" or "REJECTED") ? "IN_REVIEW" : "SUBMITTED")
            : st.All(x => x == "COMPLETED") ? "COMPLETED" : st.All(x => x == "REJECTED") ? "REJECTED" : "PARTLY_COMPLETED";
        await c.ExecuteAsync("UPDATE hd.MdRequests SET Status=@status,UpdatedAt=SYSUTCDATETIME(),ClosedAt=CASE WHEN @final=1 THEN SYSUTCDATETIME() ELSE NULL END WHERE Id=@id", new { status, id, final = Final.Contains(status) ? 1 : 0 }, tx);
        return status;
    }

    /// <summary>Item-line fields that can be required, optional or hidden per kind of request (the item code of an existing item is always asked).</summary>
    public static readonly (string Field, string Label)[] FieldLabels =
        [("description", "description"), ("barcode", "barcode"), ("supplierCode", "supplier"), ("subcatCode", "segment"), ("uom", "unit"), ("cost", "cost price"), ("price", "selling price"), ("reason", "reason")];
    /// <summary>req | opt | off per field for a kind of request: the saved choice, else the standard one.</summary>
    public static Dictionary<string, string> Fields(Settings settings, string type)
    {
        var saved = settings.Get("masterdata")["fields"]?[type] as JsonObject;
        var standard = Settings.Defaults["masterdata"]["fields"]?[type] as JsonObject;
        return FieldLabels.ToDictionary(f => f.Field, f =>
        {
            var v = U.Str(saved?[f.Field]);
            return v is "req" or "opt" or "off" ? v : U.Str(standard?[f.Field]) is { Length: > 0 } d ? d : "off";
        });
    }
    /// <summary>Units of measure (Master files › Units and reasons); the standard list when none is saved.</summary>
    public static List<(string Code, string Name, bool Active)> Units(Settings settings) =>
        ((settings.Get("masterdata")["units"] as JsonArray) ?? (JsonArray)Settings.Defaults["masterdata"]["units"]!)
            .OfType<JsonObject>().Select(o => (U.Str(o["code"]).ToUpperInvariant(), U.Str(o["name"]), o["active"] is not JsonValue v || !v.TryGetValue<bool>(out var on) || on)).Where(x => x.Item1.Length > 0).ToList();
    /// <summary>Rejection reasons (SRS D-09, editable); "note" = the store must get a note with it.</summary>
    public static List<(string Code, string Name, bool Active, bool Note)> Reasons(Settings settings) =>
        ((settings.Get("masterdata")["rejectReasons"] as JsonArray) ?? (JsonArray)Settings.Defaults["masterdata"]["rejectReasons"]!)
            .OfType<JsonObject>().Select(o => (U.Str(o["code"]).ToUpperInvariant(), U.Str(o["name"]), o["active"] is not JsonValue v || !v.TryGetValue<bool>(out var on) || on, U.Bool(o["note"]))).Where(x => x.Item1.Length > 0).ToList();

    // as a JsonObject: the keys (NEW_ITEM, supplierCode …) reach the browser exactly as written, without the camel-case naming of dictionaries
    static JsonObject FieldsJson(Settings settings)
    {
        var o = new JsonObject();
        foreach (var t in MdRules.Types) { var f = new JsonObject(); foreach (var (k, v) in Fields(settings, t)) f[k] = v; o[t] = f; }
        return o;
    }
    static string Field(Dictionary<string, string> cfg, string f) => cfg.TryGetValue(f, out var v) ? v : "off";
    public static bool TypeActive(Settings settings, string type) => settings.Get("masterdata")["types"]?[type] is not JsonValue v || !v.TryGetValue<bool>(out var on) || on;

    /// <summary>
    /// Completes one line (the caller sets its status): an item that already exists is switched on for the store of the
    /// request; a new item gets its SaveMor item code, which must be unused. Returns an error, or the history text.
    /// </summary>
    static async Task<(string? Error, string Text)> CompleteLineAsync(SqlConnection c, SqlTransaction tx, Actor a, ReqRow r, LineRow l, string? newCode)
    {
        if (r.Type == "NEW_ITEM" && !string.IsNullOrEmpty(l.ItemCode))
        {
            if (await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.MdItems WHERE ItemCode=@ItemCode", new { l.ItemCode }, tx) == 0) return ($"Item {l.ItemCode} is no longer in the master file.", "");
            await c.ExecuteAsync("IF EXISTS(SELECT 1 FROM hd.MdStoreItems WHERE SiteId=@SiteId AND ItemCode=@ItemCode) UPDATE hd.MdStoreItems SET RequestId=@rid,ActivatedBy=@me,ActivatedAt=SYSUTCDATETIME() WHERE SiteId=@SiteId AND ItemCode=@ItemCode ELSE INSERT hd.MdStoreItems(SiteId,ItemCode,RequestId,ActivatedBy,ActivatedAt) VALUES(@SiteId,@ItemCode,@rid,@me,SYSUTCDATETIME())",
                new { r.SiteId, l.ItemCode, rid = r.Id, me = a.Id }, tx);
            return (null, $"Line {l.LineNo} completed – existing item {l.ItemCode} activated for the store.");
        }
        string? code = null;
        if (r.Type == "NEW_ITEM")
        {
            code = U.Clip(newCode, 20);
            if (!System.Text.RegularExpressions.Regex.IsMatch(code, "^[A-Za-z0-9][A-Za-z0-9._/-]{0,19}$")) return ("Enter the new SaveMor item code.", "");
            if (await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.MdItems WHERE ItemCode=@code", new { code }, tx) > 0) return ($"Item code {code} is already used in the master file.", "");
            if (await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.MdLines WHERE NewItemCode=@code AND Status='COMPLETED'", new { code }, tx) > 0) return ($"Item code {code} was already given to another request line.", "");
        }
        await c.ExecuteAsync("UPDATE hd.MdLines SET NewItemCode=@code WHERE Id=@Id", new { code, l.Id }, tx);
        return (null, $"Line {l.LineNo} completed" + (code != null ? $" – new item code {code}." : "."));
    }

    static void ReadLine(JsonObject b, string type, Dictionary<string, string> cfg, DynamicParameters p)
    {
        string? S(string k, int max) => Field(cfg, k) == "off" ? null : U.Clip(U.Str(b[k]), max) is { Length: > 0 } v ? v : null;
        p.Add("itemCode", U.Clip(U.Str(b["itemCode"]), 20) is { Length: > 0 } ic ? ic : null); // new items: an existing item picked from the suggestions
        p.Add("description", S("description", 200)); p.Add("barcode", S("barcode", 20)?.Replace(" ", ""));
        p.Add("supplierCode", S("supplierCode", 20)); p.Add("subcatCode", S("subcatCode", 20)); p.Add("uom", S("uom", 10)?.ToUpperInvariant());
        p.Add("cost", Field(cfg, "cost") == "off" ? null : Dec(b["cost"])); p.Add("price", Field(cfg, "price") == "off" ? null : Dec(b["price"])); p.Add("reason", S("reason", 500));
    }
    public static void Map(RouteGroupBuilder api)
    {
        var md = api.MapGroup("/md");

        md.MapGet("/access", async (HttpContext ctx, Db db) => { await using var c = await db.OpenAsync(); return Results.Json(await AccessAsync(c, TicketApi.Me(ctx))); });

        // lists for the forms: hierarchy (department > sub department > product class > segment; tax from the nearest level that has one), rules, the person's stores
        md.MapGet("/lookups", async (HttpContext ctx, Db db, Settings settings) =>
        {
            var a = TicketApi.Me(ctx); await using var c = await db.OpenAsync(); var acc = await AccessAsync(c, a);
            if (!a.Ir && !acc.Md) return U.Msg(403, "Not available.");
            var hierarchy = await c.QueryAsync("SELECT Code AS code,Level AS level,ParentCode AS parent,Name AS name,TaxCode AS tax FROM hd.MdHierarchy WHERE Status='ACTIVE' ORDER BY Level,Name");
            var sites = a.Ir ? await c.QueryAsync("SELECT s.Id AS id,s.Code AS code,s.Name AS name FROM hd.Sites s WHERE s.OrgId=@OrgId AND s.Status='ACTIVE' AND (@owner=1 OR NOT EXISTS(SELECT 1 FROM hd.UserSites x WHERE x.UserId=@Id) OR s.Id IN (SELECT SiteId FROM hd.UserSites WHERE UserId=@Id)) ORDER BY s.Name", new { a.OrgId, a.Id, owner = a.Role == Roles.IrOwner ? 1 : 0 }) : [];
            var team = acc.Md ? await c.QueryAsync("SELECT DISTINCT u.Id AS id,u.Name AS name FROM hd.Users u LEFT JOIN hd.TeamMembers m ON m.UserId=u.Id LEFT JOIN hd.Teams t ON t.Id=m.TeamId WHERE u.Status='ACTIVE' AND (t.Code='SPAR-MDM' OR u.Role IN ('MD_PROCESSOR','MD_APPROVER')) ORDER BY u.Name") : [];
            var s = settings.Get("masterdata");
            return Results.Json(new { access = acc, hierarchy, sites, team, types = MdRules.Types.Where(t => TypeActive(settings, t)), fields = FieldsJson(settings), rejectReasons = Reasons(settings).Select(x => new { code = x.Code, name = x.Name, active = x.Active, note = x.Note }), units = Units(settings).Select(x => new { code = x.Code, name = x.Name, active = x.Active }), rules = new { maxLines = U.Int(s["maxLines"]), vatRate = s["vatRate"]?.DeepClone(), pricesIncludeVat = s["pricesIncludeVat"]?.DeepClone(), marginLow = s["marginLow"]?.DeepClone(), marginHigh = s["marginHigh"]?.DeepClone() } });
        });
        md.MapGet("/suppliers", async (HttpContext ctx, Db db) =>
        {
            var q = ctx.Request.Query["q"].ToString().Trim(); await using var c = await db.OpenAsync();
            return Results.Json(await c.QueryAsync("SELECT TOP 20 Code AS code,Name AS name FROM hd.MdSuppliers WHERE Status='ACTIVE' AND (Code LIKE @like OR Name LIKE @like) ORDER BY CASE WHEN Code=@q THEN 0 ELSE 1 END,Name", new { q, like = "%" + q.Replace("[", "[[]").Replace("%", "[%]") + "%" }));
        });
        // similar items while a store types a new item (description, also misspelt; barcode, also a digit or two off)
        md.MapGet("/items/suggest", async (HttpContext ctx, Db db) =>
        {
            var a = TicketApi.Me(ctx); if (!a.Ir && !a.Md && !a.Spar) return U.Msg(403, "Not available.");
            var hits = await ItemIndex.FindAsync(db, ctx.Request.Query["q"], ctx.Request.Query["barcode"]);
            return Results.Json(hits.Select(h => new { itemCode = h.ItemCode, description = h.Description, barcodes = h.Barcodes, supplierCode = h.SupplierCode, supplierName = h.SupplierName, subcatCode = h.SubcatCode, uom = h.Uom, cost = h.Cost, price = h.Price, status = h.Status, matchedBy = h.MatchedBy }));
        });
        md.MapGet("/items/{code}", async (HttpContext ctx, string code, Db db) =>
        {
            await using var c = await db.OpenAsync();
            var it = await c.QuerySingleOrDefaultAsync("SELECT i.ItemCode AS itemCode,i.Description AS description,i.SupplierCode AS supplierCode,s.Name AS supplierName,i.SubcatCode AS subcatCode,i.Uom AS uom,i.Cost AS cost,i.Price AS price,i.Status AS status FROM hd.MdItems i LEFT JOIN hd.MdSuppliers s ON s.Code=i.SupplierCode WHERE i.ItemCode=@code", new { code });
            if (it == null) return U.Msg(404, $"Item {code} is not in the master file.");
            var barcodes = await c.QueryAsync<string>("SELECT Barcode FROM hd.MdBarcodes WHERE ItemCode=@code AND Status='ACTIVE'", new { code });
            return Results.Json(new { item = it, barcodes });
        });

        // ---------------------------------------------------------------- requests
        md.MapGet("/requests", async (HttpContext ctx, Db db) =>
        {
            var a = TicketApi.Me(ctx); await using var c = await db.OpenAsync(); var acc = await AccessAsync(c, a);
            var (sql, args) = Scope(a, acc); var p = new DynamicParameters(args);
            var status = ctx.Request.Query["status"].ToString(); p.Add("status", status); p.Add("me", a.Id);
            var filter = status switch { "OPEN" => " AND r.Status IN ('DRAFT','SUBMITTED','IN_REVIEW','WAITING_PARTNER')", "DONE" => " AND r.Status IN ('COMPLETED','REJECTED','PARTLY_COMPLETED')", "MINE" => " AND r.AssigneeId=@me", "UNASSIGNED" => " AND r.AssigneeId IS NULL AND r.Status IN ('SUBMITTED','IN_REVIEW','WAITING_PARTNER')", _ => "" };
            return Results.Json(await c.QueryAsync($"""
                SELECT TOP 500 r.Id AS id,r.Number AS number,r.Type AS type,r.Status AS status,r.Title AS title,r.CreatedAt AS createdAt,r.SubmittedAt AS submittedAt,r.UpdatedAt AS updatedAt,
                  s.Name AS site,o.Name AS org,u.Name AS createdBy,x.Name AS assignee,
                  (SELECT COUNT(*) FROM hd.MdLines l WHERE l.RequestId=r.Id) AS lines,
                  (SELECT COUNT(*) FROM hd.MdLines l WHERE l.RequestId=r.Id AND l.Status='QUESTION') AS questions
                FROM hd.MdRequests r JOIN hd.Sites s ON s.Id=r.SiteId JOIN hd.Organisations o ON o.Id=r.OrgId JOIN hd.Users u ON u.Id=r.CreatedBy LEFT JOIN hd.Users x ON x.Id=r.AssigneeId
                WHERE r.Status<>'CANCELLED' AND {sql}{filter} ORDER BY r.UpdatedAt DESC
                """, p));
        });
        md.MapPost("/requests", async (HttpContext ctx, Db db, Settings settings) =>
        {
            var a = TicketApi.Me(ctx); if (!a.Ir) return U.Msg(403, "Item requests are made by stores.");
            var b = await U.Body(ctx) ?? new JsonObject(); var type = U.Str(b["type"]); var site = U.Int(b["siteId"]);
            if (!MdRules.Types.Contains(type) || !TypeActive(settings, type)) return U.Msg(400, "Choose the kind of request.");
            await using var c = await db.OpenAsync();
            var ok = await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.Sites s WHERE s.Id=@site AND s.OrgId=@OrgId AND s.Status='ACTIVE' AND (@owner=1 OR NOT EXISTS(SELECT 1 FROM hd.UserSites x WHERE x.UserId=@Id) OR s.Id IN (SELECT SiteId FROM hd.UserSites WHERE UserId=@Id))", new { site, a.OrgId, a.Id, owner = a.Role == Roles.IrOwner ? 1 : 0 });
            if (ok == 0) return U.Msg(400, "Choose one of your stores.");
            var id = await c.ExecuteScalarAsync<int>("INSERT hd.MdRequests(Type,OrgId,SiteId,Status,Title,CreatedBy,CreatedAt,UpdatedAt) OUTPUT INSERTED.Id VALUES(@type,@OrgId,@site,'DRAFT',@title,@Id,SYSUTCDATETIME(),SYSUTCDATETIME())", new { type, a.OrgId, site, title = U.Clip(U.Str(b["title"]), 200), a.Id });
            await Event(c, null, id, null, a.Id, "Draft created.");
            return Results.Json(new { id });
        });
        md.MapGet("/requests/{id:int}", async (HttpContext ctx, int id, Db db, Settings settings) =>
        {
            var a = TicketApi.Me(ctx); await using var c = await db.OpenAsync(); var acc = await AccessAsync(c, a);
            var r = await LoadAsync(c, a, acc, id); if (r == null) return Results.NotFound();
            var head = await c.QuerySingleAsync("SELECT r.CreatedAt AS createdAt,r.SubmittedAt AS submittedAt,r.ClosedAt AS closedAt,s.Name AS site,s.Code AS siteCode,o.Name AS org,u.Name AS createdBy,x.Name AS assignee FROM hd.MdRequests r JOIN hd.Sites s ON s.Id=r.SiteId JOIN hd.Organisations o ON o.Id=r.OrgId JOIN hd.Users u ON u.Id=r.CreatedBy LEFT JOIN hd.Users x ON x.Id=r.AssigneeId WHERE r.Id=@id", new { id });
            var lines = (await LinesAsync(c, id)).ToList();
            var names = await c.QueryAsync<(string Code, string Name)>("SELECT Code,Name FROM hd.MdSuppliers WHERE Code IN @s", new { s = lines.Select(l => l.SupplierCode).Where(x => x != null).Distinct() });
            var events = await c.QueryAsync("SELECT e.At AS at,e.Text AS text,e.LineId AS lineId,e.Internal AS internalOnly,u.Name AS who FROM hd.MdEvents e LEFT JOIN hd.Users u ON u.Id=e.UserId WHERE e.RequestId=@id AND (e.Internal=0 OR @md=1) ORDER BY e.Id DESC", new { id, md = acc.Md ? 1 : 0 });
            var problems = r.Status is "DRAFT" || lines.Any(l => l.Status == "QUESTION") ? await CheckAsync(c, null, settings, r, lines) : [];
            var mine = r.CreatedBy == a.Id || (a.Ir && a.Role is Roles.IrOwner or Roles.IrManager);
            return Results.Json(new { request = r, head, lines, supplierNames = names.ToDictionary(x => x.Code, x => x.Name), events, problems, access = acc,
                canEdit = a.Ir && mine && r.Status == "DRAFT", canAnswer = a.Ir && mine, canDecide = acc.Md && (r.AssigneeId == a.Id || acc.MdSup) && !Final.Contains(r.Status) });
        });

        // drafts: lines are added, changed, copied (without the barcode) and removed before submission
        md.MapPost("/requests/{id:int}/lines", async (HttpContext ctx, int id, Db db, Settings settings) =>
        {
            var a = TicketApi.Me(ctx); var b = await U.Body(ctx) ?? new JsonObject();
            await using var c = await db.OpenAsync(); var acc = await AccessAsync(c, a);
            await using var tx = c.BeginTransaction();
            var r = await LoadAsync(c, a, acc, id, tx); if (r == null) return Results.NotFound();
            if (!a.Ir || r.Status != "DRAFT") return U.Msg(400, "Only a draft can be changed.");
            var p = new DynamicParameters(); ReadLine(b, r.Type, Fields(settings, r.Type), p); p.Add("id", id); p.Add("lineId", U.Int(b["id"]));
            var max = U.Int(settings.Get("masterdata")["maxLines"]) ?? 50;
            if (U.Int(b["id"]) is int lineId)
            {
                if (await c.ExecuteAsync("UPDATE hd.MdLines SET ItemCode=@itemCode,Description=@description,Barcode=@barcode,SupplierCode=@supplierCode,SubcatCode=@subcatCode,Uom=@uom,Cost=@cost,Price=@price,Reason=@reason WHERE Id=@lineId AND RequestId=@id", p, tx) == 0) return Results.NotFound();
            }
            else
            {
                if (await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.MdLines WHERE RequestId=@id", new { id }, tx) >= max) return U.Msg(400, $"At most {max} item lines in one request.");
                await c.ExecuteAsync("INSERT hd.MdLines(RequestId,[LineNo],Status,ItemCode,Description,Barcode,SupplierCode,SubcatCode,Uom,Cost,Price,Reason) VALUES(@id,ISNULL((SELECT MAX([LineNo]) FROM hd.MdLines WHERE RequestId=@id),0)+1,'DRAFT',@itemCode,@description,@barcode,@supplierCode,@subcatCode,@uom,@cost,@price,@reason)", p, tx);
            }
            await c.ExecuteAsync("UPDATE hd.MdRequests SET UpdatedAt=SYSUTCDATETIME() WHERE Id=@id", new { id }, tx);
            await tx.CommitAsync();
            return Results.Json(new { ok = true });
        });
        md.MapPost("/requests/{id:int}/lines/{lineId:int}/{op}", async (HttpContext ctx, int id, int lineId, string op, Db db, Settings settings) =>
        {
            var a = TicketApi.Me(ctx);
            await using var c = await db.OpenAsync(); var acc = await AccessAsync(c, a);
            await using var tx = c.BeginTransaction();
            var r = await LoadAsync(c, a, acc, id, tx); if (r == null) return Results.NotFound();
            if (!a.Ir || r.Status != "DRAFT") return U.Msg(400, "Only a draft can be changed.");
            if (op == "remove")
            {
                await c.ExecuteAsync("DELETE hd.MdLines WHERE Id=@lineId AND RequestId=@id", new { lineId, id }, tx);
                await c.ExecuteAsync("WITH n AS (SELECT [LineNo], ROW_NUMBER() OVER (ORDER BY [LineNo]) AS rn FROM hd.MdLines WHERE RequestId=@id) UPDATE n SET [LineNo]=rn", new { id }, tx);
            }
            else if (op == "copy")
            {
                var max = U.Int(settings.Get("masterdata")["maxLines"]) ?? 50;
                if (await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.MdLines WHERE RequestId=@id", new { id }, tx) >= max) return U.Msg(400, $"At most {max} item lines in one request.");
                await c.ExecuteAsync("INSERT hd.MdLines(RequestId,[LineNo],Status,ItemCode,Description,Barcode,SupplierCode,SubcatCode,Uom,Cost,Price,Reason) SELECT RequestId,(SELECT MAX([LineNo]) FROM hd.MdLines WHERE RequestId=@id)+1,'DRAFT',ItemCode,Description,NULL,SupplierCode,SubcatCode,Uom,Cost,Price,Reason FROM hd.MdLines WHERE Id=@lineId AND RequestId=@id", new { lineId, id }, tx);
            }
            else return Results.NotFound();
            await tx.CommitAsync();
            return Results.Json(new { ok = true });
        });
        md.MapPost("/requests/{id:int}/check", async (HttpContext ctx, int id, Db db, Settings settings) =>
        {
            var a = TicketApi.Me(ctx); await using var c = await db.OpenAsync(); var acc = await AccessAsync(c, a);
            var r = await LoadAsync(c, a, acc, id); if (r == null) return Results.NotFound();
            return Results.Json(await CheckAsync(c, null, settings, r, (await LinesAsync(c, id)).ToList()));
        });
        md.MapPost("/requests/{id:int}/discard", async (HttpContext ctx, int id, Db db) =>
        {
            var a = TicketApi.Me(ctx); await using var c = await db.OpenAsync(); var acc = await AccessAsync(c, a);
            var r = await LoadAsync(c, a, acc, id); if (r == null) return Results.NotFound();
            if (!a.Ir || r.Status != "DRAFT") return U.Msg(400, "Only a draft can be thrown away.");
            await c.ExecuteAsync("UPDATE hd.MdRequests SET Status='CANCELLED',UpdatedAt=SYSUTCDATETIME(),ClosedAt=SYSUTCDATETIME() WHERE Id=@id", new { id });
            return Results.Json(new { ok = true });
        });
        md.MapPost("/requests/{id:int}/submit", async (HttpContext ctx, int id, Db db, Settings settings, Notify notify) =>
        {
            var a = TicketApi.Me(ctx); await using var c = await db.OpenAsync(); var acc = await AccessAsync(c, a);
            await using var tx = c.BeginTransaction();
            var r = await LoadAsync(c, a, acc, id, tx); if (r == null) return Results.NotFound();
            if (!a.Ir || r.Status != "DRAFT") return U.Msg(400, "This request is already submitted.");
            var lines = (await LinesAsync(c, id, tx)).ToList();
            var problems = await CheckAsync(c, tx, settings, r, lines);
            if (problems.Any(x => x.Level == "error")) return Results.Json(new { message = "Fix the problems marked in red first.", problems }, statusCode: 400);
            var key = "MD" + U.Now.Year;
            await c.ExecuteAsync("IF NOT EXISTS(SELECT 1 FROM hd.Counters WITH (UPDLOCK,HOLDLOCK) WHERE K=@key) INSERT hd.Counters(K,V) VALUES(@key,0)", new { key }, tx);
            var n = await c.ExecuteScalarAsync<int>("UPDATE hd.Counters SET V=V+1 OUTPUT inserted.V WHERE K=@key", new { key }, tx);
            var number = $"MD-{U.Now.Year}-{n:0000000}";
            await c.ExecuteAsync("UPDATE hd.MdRequests SET Number=@number,Status='SUBMITTED',SubmittedAt=SYSUTCDATETIME(),UpdatedAt=SYSUTCDATETIME() WHERE Id=@id; UPDATE hd.MdLines SET Status='IN_REVIEW' WHERE RequestId=@id", new { number, id }, tx);
            var warnings = problems.Count(x => x.Level == "warning");
            await Event(c, tx, id, null, a.Id, $"Submitted with {lines.Count} line(s)" + (warnings > 0 ? $" and {warnings} warning(s) for Master Data to look at." : "."));
            await Notify.Audit(c, tx, a.Id, a.Ip, "MD_SUBMITTED", "MdRequest", id, number);
            await notify.ToUsersAsync(c, tx, await TeamAsync(c, tx), $"New item request {number}", $"{r.Type.Replace('_', ' ').ToLowerInvariant()} – {lines.Count} line(s)", null, settings.PublicUrl(ctx) + "/#/md/" + id);
            await tx.CommitAsync();
            return Results.Json(new { ok = true, number });
        });

        // ---------------------------------------------------------------- Master Data review (SRS 3.8)
        md.MapPost("/requests/{id:int}/take", async (HttpContext ctx, int id, Db db) =>
        {
            var a = TicketApi.Me(ctx); var b = await U.Body(ctx) ?? new JsonObject();
            await using var c = await db.OpenAsync(); var acc = await AccessAsync(c, a); if (!acc.Md) return U.Msg(403, "For the Master Data team.");
            await using var tx = c.BeginTransaction();
            var r = await LoadAsync(c, a, acc, id, tx); if (r == null) return Results.NotFound();
            if (Final.Contains(r.Status)) return U.Msg(400, "This request is finished.");
            var who = U.Int(b["userId"]) ?? a.Id;
            if (who != a.Id && !acc.MdSup) return U.Msg(403, "Only a Master Data approver assigns requests to others.");
            if (who != a.Id && !(await TeamAsync(c, tx)).Contains(who)) return U.Msg(400, "Choose a member of the Master Data team.");
            await c.ExecuteAsync("UPDATE hd.MdRequests SET AssigneeId=@who,Status=CASE WHEN Status='SUBMITTED' THEN 'IN_REVIEW' ELSE Status END,UpdatedAt=SYSUTCDATETIME() WHERE Id=@id", new { who, id }, tx);
            var name = await c.ExecuteScalarAsync<string>("SELECT Name FROM hd.Users WHERE Id=@who", new { who }, tx);
            await Event(c, tx, id, null, a.Id, who == a.Id ? $"{a.Name} took the request." : $"Assigned to {name} by {a.Name}.", true);
            await Notify.Audit(c, tx, a.Id, a.Ip, "MD_ASSIGNED", "MdRequest", id, name);
            await tx.CommitAsync();
            return Results.Json(new { ok = true });
        });
        md.MapPost("/requests/{id:int}/lines/{lineId:int}/decide", async (HttpContext ctx, int id, int lineId, Db db, Notify notify, Settings settings) =>
        {
            var a = TicketApi.Me(ctx); var b = await U.Body(ctx) ?? new JsonObject(); var action = U.Str(b["action"]);
            await using var c = await db.OpenAsync(); var acc = await AccessAsync(c, a); if (!acc.Md) return U.Msg(403, "For the Master Data team.");
            await using var tx = c.BeginTransaction();
            var r = await LoadAsync(c, a, acc, id, tx); if (r == null) return Results.NotFound();
            if (r.AssigneeId != a.Id && !acc.MdSup) return U.Msg(403, "Only the person working on this request, or a Master Data approver, decides.");
            var l = (await LinesAsync(c, id, tx)).FirstOrDefault(x => x.Id == lineId); if (l == null) return Results.NotFound();
            var url = settings.PublicUrl(ctx) + "/#/md/" + id;
            string status, text;
            switch (action)
            {
                case "approve" when l.Status is "IN_REVIEW": status = "APPROVED"; text = $"Line {l.LineNo} approved."; break;
                case "complete" when l.Status is "IN_REVIEW" or "APPROVED":
                {
                    var (err, done) = await CompleteLineAsync(c, tx, a, r, l, U.Str(b["itemCode"]));
                    if (err != null) return U.Msg(400, err);
                    status = "COMPLETED"; text = done;
                    break;
                }
                case "ask" when l.Status is "IN_REVIEW" or "APPROVED":
                {
                    var q = U.Clip(U.Str(b["question"]), 1000); if (q.Length < 5) return U.Msg(400, "Write the question for the store.");
                    status = "QUESTION"; text = $"Question on line {l.LineNo}: {q}";
                    await c.ExecuteAsync("UPDATE hd.MdLines SET Question=@q,Answer=NULL WHERE Id=@lineId", new { q, lineId }, tx);
                    await notify.ToUsersAsync(c, tx, [r.CreatedBy], $"{r.Number}: Master Data has a question", $"Line {l.LineNo}: {q}", null, url);
                    break;
                }
                case "reject" when l.Status is "IN_REVIEW" or "APPROVED" or "QUESTION":
                {
                    var reason = U.Str(b["reason"]); var note = U.Clip(U.Str(b["note"]), 500);
                    var rr = Reasons(settings).FirstOrDefault(x => x.Code == reason && x.Active);
                    if (rr.Code == null) return U.Msg(400, "Choose the reason.");
                    if (rr.Note && note.Length < 3) return U.Msg(400, $"Write a note for the reason \"{rr.Name}\".");
                    status = "REJECTED"; text = $"Line {l.LineNo} rejected: {rr.Name}" + (note.Length > 0 ? $" – {note}" : ".");
                    await c.ExecuteAsync("UPDATE hd.MdLines SET RejectReason=@reason,RejectNote=@note WHERE Id=@lineId", new { reason, note = note.Length > 0 ? note : null, lineId }, tx);
                    break;
                }
                case "review" when l.Status is "APPROVED" or "QUESTION": status = "IN_REVIEW"; text = $"Line {l.LineNo} back to review."; break;
                default: return U.Msg(400, "This is not possible for the line now.");
            }
            await c.ExecuteAsync("UPDATE hd.MdLines SET Status=@status,DecidedBy=@me,DecidedAt=SYSUTCDATETIME() WHERE Id=@lineId", new { status, me = a.Id, lineId }, tx);
            if (r.AssigneeId == null) await c.ExecuteAsync("UPDATE hd.MdRequests SET AssigneeId=@me WHERE Id=@id", new { me = a.Id, id }, tx);
            await Event(c, tx, id, lineId, a.Id, text);
            var now = await RecomputeAsync(c, tx, id);
            await Notify.Audit(c, tx, a.Id, a.Ip, "MD_LINE_" + action.ToUpperInvariant(), "MdRequest", id, $"{r.Number} line {l.LineNo}");
            if (Final.Contains(now) && now != r.Status)
                await notify.ToUsersAsync(c, tx, [r.CreatedBy], $"{r.Number}: {now.Replace('_', ' ').ToLowerInvariant()}", "Master Data finished your item request. Open it to see the result of each line.", null, url);
            await tx.CommitAsync();
            return Results.Json(new { ok = true, status = now });
        });
        // the store answers a question: only that line can be corrected; it goes back to review (SRS MD-09, MDR-05)
        md.MapPost("/requests/{id:int}/lines/{lineId:int}/answer", async (HttpContext ctx, int id, int lineId, Db db, Notify notify, Settings settings) =>
        {
            var a = TicketApi.Me(ctx); var b = await U.Body(ctx) ?? new JsonObject();
            await using var c = await db.OpenAsync(); var acc = await AccessAsync(c, a);
            await using var tx = c.BeginTransaction();
            var r = await LoadAsync(c, a, acc, id, tx); if (r == null || !a.Ir) return Results.NotFound();
            var l = (await LinesAsync(c, id, tx)).FirstOrDefault(x => x.Id == lineId);
            if (l == null || l.Status != "QUESTION") return U.Msg(400, "This line has no open question.");
            var answer = U.Clip(U.Str(b["answer"]), 1000); if (answer.Length < 2) return U.Msg(400, "Write your answer.");
            var p = new DynamicParameters(); ReadLine(b, r.Type, Fields(settings, r.Type), p); p.Add("lineId", lineId); p.Add("answer", answer);
            await c.ExecuteAsync("UPDATE hd.MdLines SET ItemCode=ISNULL(@itemCode,ItemCode),Description=@description,Barcode=@barcode,SupplierCode=@supplierCode,SubcatCode=@subcatCode,Uom=@uom,Cost=@cost,Price=@price,Reason=@reason,Answer=@answer,Status='IN_REVIEW' WHERE Id=@lineId", p, tx);
            var fixedLine = (await LinesAsync(c, id, tx)).Where(x => x.Id == lineId).ToList();
            var problems = await CheckAsync(c, tx, settings, r, fixedLine, onlyLine: true);
            if (problems.Any(x => x.Level == "error")) return Results.Json(new { message = "Fix the problems marked in red first.", problems }, statusCode: 400);
            await Event(c, tx, id, lineId, a.Id, $"Answer on line {l.LineNo}: {answer}");
            await RecomputeAsync(c, tx, id);
            var to = r.AssigneeId is int x ? [x] : await TeamAsync(c, tx);
            await notify.ToUsersAsync(c, tx, to, $"{r.Number}: the store answered", $"Line {l.LineNo}: {answer}", null, settings.PublicUrl(ctx) + "/#/md/" + id);
            await tx.CommitAsync();
            return Results.Json(new { ok = true });
        });

        // ---------------------------------------------------------------- export with every attribute (Excel is made in the browser)
        // ids = request ids; the store sees its own requests, Master Data all but drafts (the same rules as the list)
        md.MapGet("/export", async (HttpContext ctx, Db db, Settings settings) =>
        {
            var a = TicketApi.Me(ctx); await using var c = await db.OpenAsync(); var acc = await AccessAsync(c, a);
            var ids = ctx.Request.Query["ids"].ToString().Split(',', StringSplitOptions.RemoveEmptyEntries).Select(x => int.TryParse(x, out var n) ? n : 0).Where(n => n > 0).Distinct().Take(500).ToList();
            if (ids.Count == 0) return U.Msg(400, "Choose the requests to export.");
            var (sql, args) = Scope(a, acc); var p = new DynamicParameters(args); p.Add("ids", ids);
            var rows = (await c.QueryAsync($"""
                SELECT r.Number AS number,r.Type AS type,r.Status AS requestStatus,r.Title AS title,r.SubmittedAt AS submittedAt,r.ClosedAt AS closedAt,
                  s.Code AS storeCode,s.Name AS store,o.Name AS org,u.Name AS createdBy,x.Name AS assignee,
                  l.[LineNo] AS [lineNo],l.Status AS lineStatus,l.ItemCode AS itemCode,l.Description AS description,l.Barcode AS barcode,l.SupplierCode AS supplierCode,sp.Name AS supplierName,
                  l.SubcatCode AS segmentCode,l.Uom AS uom,l.Cost AS cost,l.Price AS price,l.Reason AS reason,l.Question AS question,l.Answer AS answer,
                  l.RejectReason AS rejectReason,l.RejectNote AS rejectNote,l.NewItemCode AS newItemCode,l.DecidedAt AS decidedAt,d.Name AS decidedBy
                FROM hd.MdRequests r JOIN hd.MdLines l ON l.RequestId=r.Id JOIN hd.Sites s ON s.Id=r.SiteId JOIN hd.Organisations o ON o.Id=r.OrgId JOIN hd.Users u ON u.Id=r.CreatedBy
                  LEFT JOIN hd.Users x ON x.Id=r.AssigneeId LEFT JOIN hd.Users d ON d.Id=l.DecidedBy LEFT JOIN hd.MdSuppliers sp ON sp.Code=l.SupplierCode
                WHERE r.Id IN @ids AND {sql} ORDER BY r.Id,l.[LineNo]
                """, p)).Cast<IDictionary<string, object?>>().ToList();
            // the four hierarchy levels and the tax (from the nearest level that has one)
            var hier = (await c.QueryAsync<(string Code, byte Level, string? ParentCode, string Name, string? TaxCode)>("SELECT Code,Level,ParentCode,Name,TaxCode FROM hd.MdHierarchy"))
                .ToDictionary(h => h.Code, StringComparer.OrdinalIgnoreCase);
            var reasons = Reasons(settings).ToDictionary(x => x.Code, x => x.Name);
            var s = settings.Get("masterdata"); decimal vat = Dec(s["vatRate"]) ?? 18; bool incl = s["pricesIncludeVat"] is null || U.Bool(s["pricesIncludeVat"]);
            foreach (var r in rows)
            {
                var levels = new string?[5]; string? tax = null;
                for (var code = r["segmentCode"] as string; code != null && hier.TryGetValue(code, out var h); code = h.ParentCode)
                { if (h.Level is >= 1 and <= 4) levels[h.Level] = $"{h.Name} ({h.Code})"; tax ??= h.TaxCode; }
                r["department"] = levels[1]; r["subDepartment"] = levels[2]; r["productClass"] = levels[3]; r["segment"] = levels[4]; r["tax"] = tax;
                r["margin"] = MdRules.Margin(r["cost"] as decimal?, r["price"] as decimal?, vat, incl);
                r["rejectReasonName"] = r["rejectReason"] is string rr && reasons.TryGetValue(rr, out var rn) ? rn : r["rejectReason"];
            }
            await Notify.Audit(c, null, a.Id, a.Ip, "MD_EXPORTED", "MdRequest", string.Join(",", ids.Take(20)), $"{rows.Count} line(s) of {ids.Count} request(s)");
            return Results.Json(rows);
        });

        // ---------------------------------------------------------------- new item codes for many lines at once: the export file, filled in and loaded back
        // all-or-nothing: if any row is wrong, nothing is completed and every problem is listed
        md.MapPost("/codes", async (HttpContext ctx, Db db, Notify notify, Settings settings) =>
        {
            var a = TicketApi.Me(ctx); await using var c = await db.OpenAsync(); var acc = await AccessAsync(c, a);
            if (!acc.Md) return U.Msg(403, "For the Master Data team.");
            var b = await U.Body(ctx) ?? new JsonObject();
            var name = U.Clip(Path.GetFileName(U.Str(b["fileName"])), 260); var data = U.Str(b["data"]); var comma = data.IndexOf(',');
            byte[] bytes; try { bytes = Convert.FromBase64String(comma >= 0 ? data[(comma + 1)..] : data); } catch (FormatException) { return U.Msg(400, "The file could not be read."); }
            if (bytes.Length > 10 * 1048576) return U.Msg(400, "The file is larger than 10 MB.");
            List<string[]> raw;
            try { raw = MasterFiles.Read(name, bytes); }
            catch (Exception e) when (e is InvalidDataException or System.Xml.XmlException or IOException) { return U.Msg(400, "The file could not be read: " + e.Message); }
            // the header row: the one with "Request" and "Line" (the export has a title above it)
            static string Key(string h) => new string(h.ToLowerInvariant().Where(char.IsLetterOrDigit).ToArray());
            var hi = raw.FindIndex(r => r.Select(Key).Contains("request") && r.Select(Key).Contains("line"));
            if (hi < 0) return U.Msg(400, "Use the exported file: it needs the columns Request, Line and New item code.");
            var head = raw[hi].Select(Key).ToList();
            int Col(params string[] names) => head.FindIndex(h => names.Contains(h));
            int cReq = Col("request"), cLine = Col("line"), cCode = Col("newitemcode"), cDone = Col("complete", "completey", "done");
            if (cCode < 0 && cDone < 0) return U.Msg(400, "The file needs the column New item code (or Complete).");
            string Cell(string[] r, int i) => i >= 0 && i < r.Length ? (r[i] ?? "").Trim() : "";

            var problems = new List<string>(); var work = new List<(ReqRow R, LineRow L, string? Code, int Row)>();
            var reqs = new Dictionary<string, ReqRow?>(StringComparer.OrdinalIgnoreCase); var lineCache = new Dictionary<int, List<LineRow>>();
            var codesInFile = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            for (int i = hi + 1; i < raw.Count; i++)
            {
                var row = raw[i]; int rowNo = i + 1;
                var number = Cell(row, cReq); var code = Cell(row, cCode); var done = Cell(row, cDone).ToUpperInvariant();
                if (number.Length == 0 || (code.Length == 0 && done is not ("Y" or "YES" or "1" or "TRUE"))) continue; // nothing to do on this row
                if (!int.TryParse(Cell(row, cLine), out var lineNo)) { problems.Add($"Row {rowNo}: the line number is missing."); continue; }
                if (!reqs.TryGetValue(number, out var r))
                {
                    var id = await c.ExecuteScalarAsync<int?>("SELECT Id FROM hd.MdRequests WHERE Number=@number", new { number });
                    r = reqs[number] = id is int x ? await LoadAsync(c, a, acc, x) : null;
                }
                if (r == null) { problems.Add($"Row {rowNo}: request {number} was not found."); continue; }
                if (r.AssigneeId != a.Id && r.AssigneeId != null && !acc.MdSup) { problems.Add($"Row {rowNo}: {number} is assigned to someone else."); continue; }
                if (!lineCache.TryGetValue(r.Id, out var lines)) lines = lineCache[r.Id] = (await LinesAsync(c, r.Id)).ToList();
                var l = lines.FirstOrDefault(x => x.LineNo == lineNo);
                if (l == null) { problems.Add($"Row {rowNo}: {number} has no line {lineNo}."); continue; }
                if (l.Status == "COMPLETED") continue; // already done – the file may be loaded twice
                if (l.Status is not ("IN_REVIEW" or "APPROVED")) { problems.Add($"Row {rowNo}: {number} line {lineNo} is {l.Status.ToLowerInvariant().Replace('_', ' ')} – it cannot be completed now."); continue; }
                var needsCode = r.Type == "NEW_ITEM" && string.IsNullOrEmpty(l.ItemCode);
                if (needsCode && code.Length == 0) { problems.Add($"Row {rowNo}: {number} line {lineNo} needs a new item code."); continue; }
                if (needsCode && !codesInFile.Add(code)) { problems.Add($"Row {rowNo}: item code {code} is in the file more than once."); continue; }
                work.Add((r, l, needsCode ? code : null, rowNo));
            }
            if (problems.Count == 0 && work.Count == 0) return U.Msg(400, "Nothing to complete: fill in New item code (or Complete = Y) on the lines that are done.");
            if (problems.Count > 0) return Results.Json(new { message = $"Nothing was changed – {problems.Count} problem(s) in the file.", problems }, statusCode: 400);

            await using var tx = c.BeginTransaction();
            foreach (var (r, l, code, rowNo) in work)
            {
                var (err, text) = await CompleteLineAsync(c, tx, a, r, l, code);
                if (err != null) problems.Add($"Row {rowNo}: {r.Number} line {l.LineNo}: {err}");
                else
                {
                    await c.ExecuteAsync("UPDATE hd.MdLines SET Status='COMPLETED',DecidedBy=@me,DecidedAt=SYSUTCDATETIME() WHERE Id=@Id", new { me = a.Id, l.Id }, tx);
                    await Event(c, tx, r.Id, l.Id, a.Id, text + " (from file " + name + ")");
                }
            }
            if (problems.Count > 0) { await tx.RollbackAsync(); return Results.Json(new { message = $"Nothing was changed – {problems.Count} problem(s) in the file.", problems }, statusCode: 400); }
            var finished = 0;
            foreach (var r in work.Select(w => w.R).DistinctBy(x => x.Id))
            {
                if (r.AssigneeId == null) await c.ExecuteAsync("UPDATE hd.MdRequests SET AssigneeId=@me WHERE Id=@Id", new { me = a.Id, r.Id }, tx);
                var now = await RecomputeAsync(c, tx, r.Id);
                if (Final.Contains(now)) { finished++; await notify.ToUsersAsync(c, tx, [r.CreatedBy], $"{r.Number}: {now.Replace('_', ' ').ToLowerInvariant()}", "Master Data finished your item request. Open it to see the result of each line, or export it to Excel.", null, settings.PublicUrl(ctx) + "/#/md/" + r.Id); }
            }
            await Notify.Audit(c, tx, a.Id, a.Ip, "MD_CODES_IMPORTED", "MdRequest", null, $"{work.Count} line(s) completed from {name}");
            await tx.CommitAsync();
            return Results.Json(new { ok = true, lines = work.Count, requests = work.Select(w => w.R.Id).Distinct().Count(), finished });
        });

        // ---------------------------------------------------------------- lists edited on screen (Master files): hierarchy, suppliers, units, reasons
        // the Master Data team sees them; approvers and administrators change them. Nothing is deleted – values are switched off.
        md.MapGet("/hierarchy", async (HttpContext ctx, Db db) =>
        {
            var a = TicketApi.Me(ctx); await using var c = await db.OpenAsync(); if (!(await AccessAsync(c, a)).Md) return U.Msg(403, "For the Master Data team.");
            return Results.Json(await c.QueryAsync("""
                SELECT h.Code AS code,h.Level AS level,h.ParentCode AS parent,h.Name AS name,h.TaxCode AS tax,h.Status AS status,h.UpdatedAt AS updatedAt,
                  (SELECT COUNT(*) FROM hd.MdHierarchy x WHERE x.ParentCode=h.Code AND x.Status='ACTIVE') AS activeChildren,
                  (SELECT COUNT(*) FROM hd.MdItems i WHERE i.SubcatCode=h.Code) AS items
                FROM hd.MdHierarchy h ORDER BY h.Level,h.Name
                """));
        });
        md.MapPost("/hierarchy", async (HttpContext ctx, Db db) =>
        {
            var a = TicketApi.Me(ctx); await using var c = await db.OpenAsync(); if (!(await AccessAsync(c, a)).MdSup) return U.Msg(403, "A Master Data approver changes the hierarchy.");
            var b = await U.Body(ctx) ?? new JsonObject();
            var code = U.Clip(U.Str(b["code"]), 20); var name = U.Clip(U.Str(b["name"]), 200); var level = U.Int(b["level"]) ?? 0;
            var parent = U.Clip(U.Str(b["parent"]), 20); var tax = U.Clip(U.Str(b["tax"]), 10); var status = U.Str(b["status"]) == "INACTIVE" ? "INACTIVE" : "ACTIVE";
            if (!System.Text.RegularExpressions.Regex.IsMatch(code, "^[A-Za-z0-9][A-Za-z0-9._/-]{0,19}$")) return U.Msg(400, "The code uses letters, digits and . _ / - (up to 20).");
            if (name.Length < 2) return U.Msg(400, "Enter the name.");
            if (level is < 1 or > 4) return U.Msg(400, "Choose department, sub department, product class or segment.");
            if (tax.Length > 0 && !System.Text.RegularExpressions.Regex.IsMatch(tax, "^[A-Za-z0-9._-]{1,10}$")) return U.Msg(400, "The tax code uses letters and digits (up to 10).");
            await using var tx = c.BeginTransaction();
            var cur = await c.QuerySingleOrDefaultAsync<(string Code, byte Level)>("SELECT Code,Level FROM hd.MdHierarchy WITH (UPDLOCK) WHERE Code=@code", new { code }, tx);
            var isNew = U.Bool(b["isNew"]);
            if (isNew && cur.Code != null) return U.Msg(400, $"Code {code} is already used.");
            if (!isNew && cur.Code == null) return Results.NotFound();
            if (!isNew && cur.Level != level) return U.Msg(400, "The level of an existing code cannot change.");
            if (level == 1) parent = "";
            else
            {
                var pl = await c.ExecuteScalarAsync<int?>("SELECT Level FROM hd.MdHierarchy WHERE Code=@parent AND Status='ACTIVE'", new { parent }, tx);
                if (pl != level - 1) return U.Msg(400, $"Choose the {(level switch { 2 => "department", 3 => "sub department", _ => "product class" })} it belongs to.");
            }
            // a value in use by active lower levels cannot be switched off (the lists would show orphans)
            if (status == "INACTIVE" && await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.MdHierarchy WHERE ParentCode=@code AND Status='ACTIVE'", new { code }, tx) > 0)
                return U.Msg(400, "Switch off the values under it first.");
            await c.ExecuteAsync(isNew
                ? "INSERT hd.MdHierarchy(Code,Level,ParentCode,Name,TaxCode,Status,UpdatedAt,LastImportId) VALUES(@code,@level,@p,@name,@t,@status,SYSUTCDATETIME(),NULL)"
                : "UPDATE hd.MdHierarchy SET ParentCode=@p,Name=@name,TaxCode=@t,Status=@status,UpdatedAt=SYSUTCDATETIME(),LastImportId=NULL WHERE Code=@code",
                new { code, level = (byte)level, p = parent.Length > 0 ? parent : null, name, t = tax.Length > 0 ? tax : null, status }, tx);
            await Notify.Audit(c, tx, a.Id, a.Ip, isNew ? "MD_HIERARCHY_ADDED" : "MD_HIERARCHY_CHANGED", "MdHierarchy", code, $"{name} (level {level}, {status})");
            await tx.CommitAsync();
            return Results.Json(new { ok = true });
        });
        md.MapGet("/suppliers/all", async (HttpContext ctx, Db db) =>
        {
            var a = TicketApi.Me(ctx); await using var c = await db.OpenAsync(); if (!(await AccessAsync(c, a)).Md) return U.Msg(403, "For the Master Data team.");
            var q = ctx.Request.Query["q"].ToString().Trim();
            return Results.Json(await c.QueryAsync("SELECT TOP 300 s.Code AS code,s.Name AS name,s.Status AS status,s.UpdatedAt AS updatedAt,(SELECT COUNT(*) FROM hd.MdItems i WHERE i.SupplierCode=s.Code) AS items FROM hd.MdSuppliers s WHERE @q='' OR s.Code LIKE @like OR s.Name LIKE @like ORDER BY s.Name", new { q, like = "%" + q.Replace("[", "[[]").Replace("%", "[%]") + "%" }));
        });
        md.MapPost("/suppliers", async (HttpContext ctx, Db db) =>
        {
            var a = TicketApi.Me(ctx); await using var c = await db.OpenAsync(); if (!(await AccessAsync(c, a)).MdSup) return U.Msg(403, "A Master Data approver changes suppliers.");
            var b = await U.Body(ctx) ?? new JsonObject();
            var code = U.Clip(U.Str(b["code"]), 20); var name = U.Clip(U.Str(b["name"]), 200); var status = U.Str(b["status"]) == "INACTIVE" ? "INACTIVE" : "ACTIVE"; var isNew = U.Bool(b["isNew"]);
            if (!System.Text.RegularExpressions.Regex.IsMatch(code, "^[A-Za-z0-9][A-Za-z0-9._/-]{0,19}$")) return U.Msg(400, "The code uses letters, digits and . _ / - (up to 20).");
            if (name.Length < 2) return U.Msg(400, "Enter the supplier name.");
            var exists = await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.MdSuppliers WHERE Code=@code", new { code }) > 0;
            if (isNew && exists) return U.Msg(400, $"Supplier code {code} is already used.");
            if (!isNew && !exists) return Results.NotFound();
            await c.ExecuteAsync(isNew
                ? "INSERT hd.MdSuppliers(Code,Name,Status,UpdatedAt,LastImportId) VALUES(@code,@name,@status,SYSUTCDATETIME(),NULL)"
                : "UPDATE hd.MdSuppliers SET Name=@name,Status=@status,UpdatedAt=SYSUTCDATETIME(),LastImportId=NULL WHERE Code=@code", new { code, name, status });
            await Notify.Audit(c, null, a.Id, a.Ip, isNew ? "MD_SUPPLIER_ADDED" : "MD_SUPPLIER_CHANGED", "MdSupplier", code, $"{name} ({status})");
            return Results.Json(new { ok = true });
        });
        md.MapPut("/lists", async (HttpContext ctx, Db db, Settings settings) =>
        {
            var a = TicketApi.Me(ctx); await using var c = await db.OpenAsync(); if (!(await AccessAsync(c, a)).MdSup) return U.Msg(403, "A Master Data approver changes these lists.");
            var b = await U.Body(ctx) ?? new JsonObject(); var changes = new JsonObject();
            JsonArray? Clean(string key, bool withNote)
            {
                if (b[key] is not JsonArray arr) return null;
                var outArr = new JsonArray(); var seen = new HashSet<string>();
                foreach (var x in arr.OfType<JsonObject>())
                {
                    var code = U.Clip(U.Str(x["code"]), 30).ToUpperInvariant(); var name = U.Clip(U.Str(x["name"]), 100);
                    if (!System.Text.RegularExpressions.Regex.IsMatch(code, "^[A-Z0-9][A-Z0-9_]{0,29}$") || name.Length == 0 || !seen.Add(code)) throw new ArgumentException($"Each line needs a code (letters, digits, _) and a name; codes appear once ({code}).");
                    var o = new JsonObject { ["code"] = code, ["name"] = name, ["active"] = U.Bool(x["active"]) };
                    if (withNote) o["note"] = U.Bool(x["note"]);
                    outArr.Add(o);
                }
                if (!outArr.OfType<JsonObject>().Any(o => U.Bool(o["active"]))) throw new ArgumentException("Keep at least one value switched on.");
                return outArr;
            }
            try
            {
                if (Clean("units", false) is { } u)
                {
                    // values already used keep existing: they are switched off, never removed
                    var old = Units(settings).Select(x => x.Code).Except(u.OfType<JsonObject>().Select(o => U.Str(o["code"]))).ToList();
                    if (old.Count > 0) return U.Msg(400, $"Units cannot be removed – switch them off instead ({string.Join(", ", old)}).");
                    changes["units"] = u;
                }
                if (Clean("rejectReasons", true) is { } r)
                {
                    var old = Reasons(settings).Select(x => x.Code).Except(r.OfType<JsonObject>().Select(o => U.Str(o["code"]))).ToList();
                    if (old.Count > 0) return U.Msg(400, $"Reasons cannot be removed – switch them off instead ({string.Join(", ", old)}).");
                    changes["rejectReasons"] = r;
                }
            }
            catch (ArgumentException e) { return U.Msg(400, e.Message); }
            await settings.SaveAsync("masterdata", changes);
            await Notify.Audit(c, null, a.Id, a.Ip, "MD_LISTS_CHANGED", "Settings", "masterdata", string.Join(", ", changes.Select(kv => kv.Key)));
            return Results.Json(new { ok = true });
        });

        // ---------------------------------------------------------------- master files and imports (SRS 3.9)
        md.MapGet("/files", async (HttpContext ctx, Db db) =>
        {
            var a = TicketApi.Me(ctx); await using var c = await db.OpenAsync(); var acc = await AccessAsync(c, a); if (!acc.Md) return U.Msg(403, "For the Master Data team.");
            var counts = await c.QuerySingleAsync("SELECT (SELECT COUNT(*) FROM hd.MdSuppliers) AS suppliers,(SELECT COUNT(*) FROM hd.MdHierarchy) AS hierarchy,(SELECT COUNT(*) FROM hd.MdItems) AS items,(SELECT COUNT(*) FROM hd.MdBarcodes) AS barcodes," +
                "(SELECT MAX(UpdatedAt) FROM hd.MdSuppliers) AS suppliersAt,(SELECT MAX(UpdatedAt) FROM hd.MdHierarchy) AS hierarchyAt,(SELECT MAX(UpdatedAt) FROM hd.MdItems) AS itemsAt,(SELECT MAX(UpdatedAt) FROM hd.MdBarcodes) AS barcodesAt");
            var imports = await c.QueryAsync("SELECT TOP 100 i.Id AS id,i.Kind AS kind,i.FileName AS fileName,i.Status AS status,i.RowsTotal AS rowsTotal,i.NewRows AS newRows,i.ChangedRows AS changedRows,i.SameRows AS sameRows,i.ErrorRows AS errorRows,i.UploadedAt AS uploadedAt,i.AppliedAt AS appliedAt,i.RolledBackAt AS rolledBackAt,i.UploadedBy AS uploadedById,u.Name AS uploadedBy,x.Name AS appliedBy FROM hd.MdImports i JOIN hd.Users u ON u.Id=i.UploadedBy LEFT JOIN hd.Users x ON x.Id=i.AppliedBy ORDER BY i.Id DESC");
            return Results.Json(new { counts, imports, kinds = MasterFiles.Kinds.Values.Select(k => new { code = k.Code, template = k.Template }), access = acc, me = a.Id });
        });
        md.MapPost("/imports", async (HttpContext ctx, Db db, Settings settings) =>
        {
            var a = TicketApi.Me(ctx); await using var c = await db.OpenAsync(); var acc = await AccessAsync(c, a); if (!acc.Md) return U.Msg(403, "For the Master Data team.");
            var b = await U.Body(ctx) ?? new JsonObject();
            if (!MasterFiles.Kinds.TryGetValue(U.Str(b["kind"]), out var kind)) return U.Msg(400, "Choose what the file holds.");
            var name = U.Clip(Path.GetFileName(U.Str(b["fileName"])), 260); var data = U.Str(b["data"]); var comma = data.IndexOf(',');
            var s = settings.Get("masterdata"); var maxMb = U.Int(s["importMaxMb"]) ?? 10; var maxRows = U.Int(s["importMaxRows"]) ?? 50000;
            byte[] bytes; try { bytes = Convert.FromBase64String(comma >= 0 ? data[(comma + 1)..] : data); } catch (FormatException) { return U.Msg(400, "The file could not be read."); }
            if (bytes.Length > maxMb * 1048576) return U.Msg(400, $"The file is larger than {maxMb} MB.");
            List<string[]> raw;
            try { raw = MasterFiles.Read(name, bytes); }
            catch (Exception e) when (e is InvalidDataException or System.Xml.XmlException or IOException) { return U.Msg(400, "The file could not be read: " + e.Message); }
            var res = await MasterFiles.CheckAsync(c, kind, raw, maxRows, MdRules.Rules(settings));
            var id = await c.ExecuteScalarAsync<int>("""
                INSERT hd.MdImports(Kind,FileName,Status,RowsTotal,NewRows,ChangedRows,SameRows,ErrorRows,RowsJson,ErrorsJson,UploadedBy,UploadedAt)
                OUTPUT INSERTED.Id VALUES(@Code,@name,'CHECKED',@total,@New,@Changed,@Same,@ErrorRows,@rows,@errors,@Id,SYSUTCDATETIME())
                """, new { kind.Code, name, total = Math.Max(0, raw.Count - 1), res.New, res.Changed, res.Same, res.ErrorRows, rows = JsonSerializer.Serialize(res.Rows), errors = JsonSerializer.Serialize(res.Errors), a.Id });
            await Notify.Audit(c, null, a.Id, a.Ip, "MD_IMPORT_CHECKED", "MdImport", id, $"{kind.Code} {name}: {res.New} new, {res.Changed} changed, {res.ErrorRows} with errors");
            return Results.Json(new { id, res.New, res.Changed, res.Same, res.ErrorRows, errors = res.Errors.Take(200) });
        });
        md.MapGet("/imports/{id:int}/errors", async (HttpContext ctx, int id, Db db) =>
        {
            var a = TicketApi.Me(ctx); await using var c = await db.OpenAsync(); if (!(await AccessAsync(c, a)).Md) return U.Msg(403, "For the Master Data team.");
            var json = await c.ExecuteScalarAsync<string?>("SELECT ErrorsJson FROM hd.MdImports WHERE Id=@id", new { id }); if (json == null) return Results.NotFound();
            var list = JsonSerializer.Deserialize<List<MasterFiles.Problem>>(json) ?? [];
            var csv = "Row,Column,Problem\r\n" + string.Join("\r\n", list.Select(p => $"{p.Row},\"{p.Column.Replace("\"", "\"\"")}\",\"{p.Message.Replace("\"", "\"\"")}\""));
            return Results.File(System.Text.Encoding.UTF8.GetPreamble().Concat(System.Text.Encoding.UTF8.GetBytes(csv)).ToArray(), "text/csv", $"import-{id}-errors.csv");
        });
        md.MapPost("/imports/{id:int}/{op}", async (HttpContext ctx, int id, string op, Db db, Settings settings) =>
        {
            var a = TicketApi.Me(ctx); await using var c = await db.OpenAsync(); var acc = await AccessAsync(c, a);
            if (!acc.Md) return U.Msg(403, "For the Master Data team.");
            await using var tx = c.BeginTransaction();
            var imp = await c.QuerySingleOrDefaultAsync<(int Id, string Kind, string Status, int ErrorRows, int UploadedBy, string RowsJson, string? BeforeJson, string FileName)>(
                "SELECT Id,Kind,Status,ErrorRows,UploadedBy,RowsJson,BeforeJson,FileName FROM hd.MdImports WITH (UPDLOCK) WHERE Id=@id", new { id }, tx);
            if (imp.Id == 0) return Results.NotFound();
            var kind = MasterFiles.Kinds[imp.Kind];
            switch (op)
            {
                case "cancel" when imp.Status == "CHECKED" && (imp.UploadedBy == a.Id || acc.MdSup):
                    await c.ExecuteAsync("UPDATE hd.MdImports SET Status='CANCELLED' WHERE Id=@id", new { id }, tx); break;
                case "apply" when imp.Status == "CHECKED":
                {
                    if (!acc.MdSup) return U.Msg(403, "A Master Data approver applies imports.");
                    if (imp.ErrorRows > 0) return U.Msg(400, "The file has rows with errors. Correct the file and upload it again.");
                    if (U.Bool(settings.Get("masterdata")["makerChecker"]) && imp.UploadedBy == a.Id) return U.Msg(400, "A second person must apply an import you uploaded yourself.");
                    // the preview is only valid while no other import changed the master files since it was made
                    if (await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.MdImports WHERE Id<>@id AND (AppliedAt > (SELECT UploadedAt FROM hd.MdImports WHERE Id=@id) OR RolledBackAt > (SELECT UploadedAt FROM hd.MdImports WHERE Id=@id))", new { id }, tx) > 0)
                        return U.Msg(400, "The master files changed after this file was checked. Upload the file again so it is checked against the current data.");
                    var rows = JsonSerializer.Deserialize<List<JsonObject>>(imp.RowsJson) ?? [];
                    await MasterFiles.ApplyAsync(c, tx, kind, id, rows);
                    ItemIndex.Invalidate();
                    await c.ExecuteAsync("UPDATE hd.MdImports SET Status='APPLIED',AppliedBy=@me,AppliedAt=SYSUTCDATETIME() WHERE Id=@id", new { me = a.Id, id }, tx);
                    break;
                }
                case "rollback" when imp.Status == "APPLIED":
                {
                    if (!acc.MdSup) return U.Msg(403, "A Master Data approver rolls back imports.");
                    // newer imports of the same file must be rolled back first
                    if (await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.MdImports WHERE Kind=@Kind AND Status='APPLIED' AND Id>@id", new { imp.Kind, id }, tx) > 0) return U.Msg(400, "A newer import of this kind is applied. Roll that back first.");
                    if (await MasterFiles.RollbackAsync(c, tx, kind, id, imp.BeforeJson ?? "[]") is { } why) return U.Msg(400, "Cannot roll back: " + why);
                    ItemIndex.Invalidate();
                    await c.ExecuteAsync("UPDATE hd.MdImports SET Status='ROLLED_BACK',RolledBackBy=@me,RolledBackAt=SYSUTCDATETIME() WHERE Id=@id", new { me = a.Id, id }, tx);
                    break;
                }
                default: return U.Msg(400, "This is not possible for the import now.");
            }
            await Notify.Audit(c, tx, a.Id, a.Ip, "MD_IMPORT_" + op.ToUpperInvariant(), "MdImport", id, $"{imp.Kind} {imp.FileName}");
            await tx.CommitAsync();
            return Results.Json(new { ok = true });
        });
    }
}
