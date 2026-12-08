using System.Globalization;
using System.IO.Compression;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Xml;
using Dapper;
using Microsoft.Data.SqlClient;

namespace Spar.Helpdesk.Data;

/// <summary>
/// Master-file imports (SRS 3.9): suppliers, the product hierarchy, items and item barcodes from Excel (.xlsx) or CSV.
/// A file is read and fully checked before anything changes (preview with new / changed / unchanged / error rows);
/// a second person applies it, all-or-nothing; an applied import can be rolled back while nobody changed or used its
/// records since. Blank cells keep the current value; records missing from a file are never deleted.
/// </summary>
public static partial class MasterFiles
{
    public sealed record Kind(string Code, string Table, string Key, string[] Cols, string[] Required, string Template);

    public static readonly Dictionary<string, Kind> Kinds = new()
    {
        ["SUPPLIERS"] = new("SUPPLIERS", "hd.MdSuppliers", "Code", ["Code", "Name", "Status"], ["Code", "Name"], "SupplierCode,SupplierName,Status"),
        ["HIERARCHY"] = new("HIERARCHY", "hd.MdHierarchy", "Code", ["Code", "Level", "ParentCode", "Name", "TaxCode", "Status"], ["Code", "Level", "Name"], "Code,Level,ParentCode,Name,TaxCode,Status"),
        ["ITEMS"] = new("ITEMS", "hd.MdItems", "ItemCode", ["ItemCode", "Description", "SupplierCode", "SubcatCode", "Uom", "Cost", "Price", "Status"], ["ItemCode", "Description"], "ItemCode,Description,SupplierCode,SegmentCode,UOM,Cost,Price,Status"),
        ["BARCODES"] = new("BARCODES", "hd.MdBarcodes", "Barcode", ["Barcode", "ItemCode", "Status"], ["Barcode", "ItemCode"], "Barcode,ItemCode,Status"),
    };
    // column names people may use in their files -> our column
    private static readonly Dictionary<string, string> Aliases = new(StringComparer.OrdinalIgnoreCase)
    {
        ["suppliercode"] = "Code", ["suppliername"] = "Name", ["subcategorycode"] = "SubcatCode", ["subcategory"] = "SubcatCode", ["subcatcode"] = "SubcatCode", ["segmentcode"] = "SubcatCode", ["segment"] = "SubcatCode",
        ["uom"] = "Uom", ["unit"] = "Uom", ["parent"] = "ParentCode", ["parentcode"] = "ParentCode", ["tax"] = "TaxCode", ["taxcode"] = "TaxCode",
        ["itemcode"] = "ItemCode", ["item"] = "ItemCode", ["barcode"] = "Barcode", ["ean"] = "Barcode", ["code"] = "Code", ["name"] = "Name", ["level"] = "Level",
        ["description"] = "Description", ["cost"] = "Cost", ["price"] = "Price", ["sellingprice"] = "Price", ["status"] = "Status", ["suppliercode "] = "SupplierCode",
    };
    [GeneratedRegex("^[A-Za-z0-9][A-Za-z0-9._/-]{0,19}$")] private static partial Regex CodeRx();

    // ------------------------------------------------------------------ reading files
    /// <summary>Rows of the first sheet (xlsx) or of a CSV file; every value as text exactly as written (leading zeros kept).</summary>
    public static List<string[]> Read(string fileName, byte[] bytes)
    {
        if (fileName.EndsWith(".xlsx", StringComparison.OrdinalIgnoreCase)) return ReadXlsx(bytes);
        if (fileName.EndsWith(".csv", StringComparison.OrdinalIgnoreCase) || fileName.EndsWith(".txt", StringComparison.OrdinalIgnoreCase)) return ReadCsv(Encoding.UTF8.GetString(bytes).TrimStart('﻿'));
        throw new InvalidDataException("Use an Excel file (.xlsx) or a CSV file.");
    }

    private static List<string[]> ReadCsv(string text)
    {
        var rows = new List<string[]>(); var row = new List<string>(); var cell = new StringBuilder(); bool q = false;
        var sep = text.Split('\n')[0].Count(ch => ch == ';') > text.Split('\n')[0].Count(ch => ch == ',') ? ';' : ',';
        for (int i = 0; i < text.Length; i++)
        {
            var ch = text[i];
            if (q) { if (ch == '"') { if (i + 1 < text.Length && text[i + 1] == '"') { cell.Append('"'); i++; } else q = false; } else cell.Append(ch); continue; }
            if (ch == '"') q = true;
            else if (ch == sep) { row.Add(cell.ToString()); cell.Clear(); }
            else if (ch == '\n') { row.Add(cell.ToString().TrimEnd('\r')); cell.Clear(); rows.Add([.. row]); row.Clear(); }
            else cell.Append(ch);
        }
        if (cell.Length > 0 || row.Count > 0) { row.Add(cell.ToString().TrimEnd('\r')); rows.Add([.. row]); }
        return rows.Where(r => r.Any(x => x.Trim().Length > 0)).ToList();
    }

    private static List<string[]> ReadXlsx(byte[] bytes)
    {
        using var zip = new ZipArchive(new MemoryStream(bytes), ZipArchiveMode.Read);
        var settings = new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null };
        var shared = new List<string>();
        if (zip.GetEntry("xl/sharedStrings.xml") is { } ss)
        {
            using var r = XmlReader.Create(ss.Open(), settings);
            StringBuilder? cur = null;
            while (r.Read())
            {
                if (r.NodeType == XmlNodeType.Element && r.LocalName == "si") cur = new StringBuilder();
                else if (r.NodeType == XmlNodeType.Element && r.LocalName == "t" && cur != null) cur.Append(r.ReadElementContentAsString());
                else if (r.NodeType == XmlNodeType.EndElement && r.LocalName == "si" && cur != null) { shared.Add(cur.ToString()); cur = null; }
            }
        }
        // the first sheet in workbook order
        var sheetPath = "xl/worksheets/sheet1.xml";
        if (zip.GetEntry("xl/workbook.xml") is { } wb && zip.GetEntry("xl/_rels/workbook.xml.rels") is { } rels)
        {
            string? rid = null;
            using (var r = XmlReader.Create(wb.Open(), settings)) while (r.Read()) if (r.NodeType == XmlNodeType.Element && r.LocalName == "sheet") { rid = r.GetAttribute("id", "http://schemas.openxmlformats.org/officeDocument/2006/relationships"); break; }
            if (rid != null) using (var r = XmlReader.Create(rels.Open(), settings)) while (r.Read())
                if (r.NodeType == XmlNodeType.Element && r.LocalName == "Relationship" && r.GetAttribute("Id") == rid) { var t = r.GetAttribute("Target") ?? ""; sheetPath = t.StartsWith('/') ? t.TrimStart('/') : "xl/" + t; break; }
        }
        var sheet = zip.GetEntry(sheetPath) ?? throw new InvalidDataException("The Excel file has no sheet.");
        var rows = new List<string[]>();
        using (var r = XmlReader.Create(sheet.Open(), settings))
        {
            List<string>? row = null; string? type = null; int col = 0;
            while (r.Read())
            {
                if (r.NodeType == XmlNodeType.Element && r.LocalName == "row") row = [];
                else if (r.NodeType == XmlNodeType.EndElement && r.LocalName == "row" && row != null) { if (row.Any(x => x.Trim().Length > 0)) rows.Add([.. row]); row = null; }
                else if (r.NodeType == XmlNodeType.Element && r.LocalName == "c" && row != null)
                {
                    type = r.GetAttribute("t"); col = ColIndex(r.GetAttribute("r") ?? "");
                    while (row.Count < col) row.Add("");
                    if (r.IsEmptyElement) { row.Add(""); continue; }
                    string val = "";
                    var depth = r.Depth;
                    // ReadElementContentAsString already moves past the value, so the loop must not read again after it
                    // (otherwise the end of a number cell is skipped and the next cell is taken into this one)
                    r.Read();
                    while (!(r.NodeType == XmlNodeType.EndElement && r.LocalName == "c" && r.Depth == depth) && !r.EOF)
                    {
                        if (r.NodeType == XmlNodeType.Element && (r.LocalName == "v" || r.LocalName == "t")) { val += r.ReadElementContentAsString(); continue; }
                        r.Read();
                    }
                    if (type == "s" && int.TryParse(val, out var si) && si < shared.Count) val = shared[si];
                    row.Add(val);
                }
            }
        }
        return rows;
    }
    private static int ColIndex(string cellRef)
    {
        int n = 0; foreach (var ch in cellRef) { if (!char.IsLetter(ch)) break; n = n * 26 + (char.ToUpperInvariant(ch) - 'A' + 1); }
        return Math.Max(0, n - 1);
    }

    // ------------------------------------------------------------------ checking (nothing changes)
    public sealed record Problem(int Row, string Column, string Message);
    public sealed record CheckResult(List<JsonObject> Rows, List<Problem> Errors, int New, int Changed, int Same, int ErrorRows);

    public static async Task<CheckResult> CheckAsync(SqlConnection c, Kind k, List<string[]> raw, int maxRows, MdRules.BarcodeRules? rules = null)
    {
        var errors = new List<Problem>();
        if (raw.Count < 2) { errors.Add(new(1, "", "The file has no rows below the column names.")); return new([], errors, 0, 0, 0, 1); }
        if (raw.Count - 1 > maxRows) { errors.Add(new(1, "", $"The file has {raw.Count - 1} rows; at most {maxRows} are allowed.")); return new([], errors, 0, 0, 0, 1); }
        // columns by name (any order); unknown columns are ignored
        var map = new Dictionary<string, int>();
        for (int i = 0; i < raw[0].Length; i++)
        {
            var h = Regex.Replace(raw[0][i] ?? "", @"[\s_]", "");
            var col = Aliases.TryGetValue(h, out var x) ? x : k.Cols.FirstOrDefault(cname => cname.Equals(h, StringComparison.OrdinalIgnoreCase));
            if (k.Code == "SUPPLIERS" && col == "SupplierCode") col = "Code";
            if (k.Code == "ITEMS" && h.Equals("SupplierCode", StringComparison.OrdinalIgnoreCase)) col = "SupplierCode";
            if (col != null && k.Cols.Contains(col) && !map.ContainsKey(col)) map[col] = i;
        }
        var missing = k.Required.Where(r => !map.ContainsKey(r)).ToList();
        if (missing.Count > 0) { errors.Add(new(1, string.Join(", ", missing), $"Missing column(s). Use the template: {k.Template}")); return new([], errors, 0, 0, 0, 1); }

        // current records, to tell new / changed / unchanged and to check references
        var current = (await c.QueryAsync($"SELECT * FROM {k.Table}")).Cast<IDictionary<string, object?>>()
            .ToDictionary(r => Convert.ToString(r[k.Key])!, r => r, StringComparer.Ordinal);
        var suppliers = k.Code == "ITEMS" ? (await c.QueryAsync<string>("SELECT Code FROM hd.MdSuppliers")).ToHashSet(StringComparer.Ordinal) : [];
        var hier = k.Code is "ITEMS" or "HIERARCHY" ? (await c.QueryAsync<(string Code, byte Level)>("SELECT Code,Level FROM hd.MdHierarchy")).ToDictionary(x => x.Code, x => (int)x.Level, StringComparer.Ordinal) : [];
        var items = k.Code == "BARCODES" ? (await c.QueryAsync<string>("SELECT ItemCode FROM hd.MdItems")).ToHashSet(StringComparer.Ordinal) : [];
        if (k.Code == "HIERARCHY") foreach (var r in raw.Skip(1)) { var code = Cell(r, map, "Code"); if (int.TryParse(Cell(r, map, "Level"), out var lv) && code.Length > 0) hier[code] = lv; }

        var rows = new List<JsonObject>(); var seen = new HashSet<string>(StringComparer.Ordinal); int nNew = 0, nChanged = 0, nSame = 0; var badRows = new HashSet<int>();
        for (int i = 1; i < raw.Count; i++)
        {
            int rowNo = i + 1; var r = raw[i]; var o = new JsonObject(); bool bad = false;
            void Err(string col, string msg) { errors.Add(new(rowNo, col, msg)); bad = true; }
            foreach (var col in k.Cols)
            {
                if (!map.ContainsKey(col)) continue;
                var v = Cell(r, map, col);
                if (v.Length > 0 && "=+-@".Contains(v[0]) && !(col is "Cost" or "Price" && decimal.TryParse(v, NumberStyles.Number, CultureInfo.InvariantCulture, out _))) { Err(col, "Looks like a spreadsheet formula – not accepted."); continue; }
                if (v.Length > 0) o[col] = v;
            }
            var key = U.Str(o[k.Key]);
            if (key.Length == 0) { Err(k.Key, "Required."); }
            else if (!seen.Add(key)) Err(k.Key, $"{key} appears more than once in the file.");
            var exists = key.Length > 0 && current.ContainsKey(key);
            // a new record needs every required value; an existing one keeps what is blank
            if (!exists) foreach (var req in k.Required) if (U.Str(o[req]).Length == 0) Err(req, "Required for a new record.");
            foreach (var codeCol in new[] { "Code", "ItemCode", "SupplierCode", "SubcatCode", "ParentCode", "TaxCode" })
                if (o[codeCol] != null && !CodeRx().IsMatch(U.Str(o[codeCol]))) Err(codeCol, "Codes use letters, digits and . _ / - (up to 20).");
            if (o["Status"] != null) { var st = U.Str(o["Status"]).ToUpperInvariant(); if (st is "A" or "Y" or "YES") st = "ACTIVE"; if (st is "I" or "N" or "NO") st = "INACTIVE"; if (st is not ("ACTIVE" or "INACTIVE")) Err("Status", "ACTIVE or INACTIVE."); else o["Status"] = st; }
            foreach (var num in new[] { "Cost", "Price" })
                if (o[num] != null) { if (!decimal.TryParse(U.Str(o[num]), NumberStyles.Number, CultureInfo.InvariantCulture, out var d) || d < 0) Err(num, "A number of 0 or more (use . for decimals)."); else o[num] = d.ToString(CultureInfo.InvariantCulture); }
            if (U.Str(o["Description"]).Length > 200) Err("Description", "At most 200 letters.");
            if (U.Str(o["Name"]).Length > 200) Err("Name", "At most 200 letters.");
            if (U.Str(o["Uom"]).Length > 10) Err("Uom", "At most 10 letters.");
            switch (k.Code)
            {
                case "HIERARCHY":
                {
                    var lvText = U.Str(o["Level"]);
                    if (lvText.Length > 0 && !(int.TryParse(lvText, out var lv) && lv is >= 1 and <= 4)) Err("Level", "1 (department), 2 (sub department), 3 (product class) or 4 (segment).");
                    var level = int.TryParse(lvText, out var l2) ? l2 : exists ? Convert.ToInt32(current[key]["Level"]) : 0;
                    var parent = U.Str(o["ParentCode"]);
                    if (level == 1 && parent.Length > 0) Err("ParentCode", "A department has no parent.");
                    if (level > 1 && parent.Length == 0 && !exists) Err("ParentCode", "Required below the department level.");
                    if (level > 1 && parent.Length > 0 && (!hier.TryGetValue(parent, out var pl) || pl != level - 1)) Err("ParentCode", $"{parent} must be a level {level - 1} code.");
                    break;
                }
                case "ITEMS":
                    if (o["SupplierCode"] != null && !suppliers.Contains(U.Str(o["SupplierCode"]))) Err("SupplierCode", "Unknown supplier – import suppliers first.");
                    if (o["SubcatCode"] != null && (!hier.TryGetValue(U.Str(o["SubcatCode"]), out var sl) || sl != 4)) Err("SubcatCode", "Must be a segment (level 4) code.");
                    break;
                case "BARCODES":
                    if (MdRules.BarcodeProblem(key, rules) is { } bp) Err("Barcode", bp);
                    if (o["ItemCode"] != null && !items.Contains(U.Str(o["ItemCode"]))) Err("ItemCode", "Unknown item – import items first.");
                    break;
            }
            if (bad) { badRows.Add(rowNo); continue; }
            o["_row"] = rowNo;
            if (!exists) { o["_kind"] = "NEW"; nNew++; }
            else
            {
                var cur = current[key];
                var changed = k.Cols.Any(col => o[col] != null && !SameValue(cur.TryGetValue(col, out var cv) ? cv : null, U.Str(o[col])));
                o["_kind"] = changed ? "CHANGED" : "SAME"; if (changed) nChanged++; else nSame++;
            }
            rows.Add(o);
        }
        return new(rows, errors, nNew, nChanged, nSame, badRows.Count);
    }
    private static string Cell(string[] r, Dictionary<string, int> map, string col) => map.TryGetValue(col, out var i) && i < r.Length ? (r[i] ?? "").Trim() : "";
    private static bool SameValue(object? db, string file) => db switch
    {
        null => file.Length == 0,
        decimal d => decimal.TryParse(file, NumberStyles.Number, CultureInfo.InvariantCulture, out var f) && f == d,
        byte or int => file == Convert.ToString(db, CultureInfo.InvariantCulture),
        _ => string.Equals(Convert.ToString(db, CultureInfo.InvariantCulture), file, StringComparison.Ordinal),
    };

    // ------------------------------------------------------------------ apply (all-or-nothing) and rollback
    public static async Task ApplyAsync(SqlConnection c, SqlTransaction tx, Kind k, int importId, List<JsonObject> rows)
    {
        var before = new JsonArray();
        foreach (var o in rows.Where(r => U.Str(r["_kind"]) != "SAME"))
        {
            var key = U.Str(o[k.Key]);
            var cur = await c.QuerySingleOrDefaultAsync($"SELECT * FROM {k.Table} WITH (UPDLOCK) WHERE {k.Key}=@key", new { key }, tx) as IDictionary<string, object?>;
            before.Add(new JsonObject { ["key"] = key, ["old"] = cur == null ? null : JsonSerializer.SerializeToNode(cur.Where(kv => kv.Key is not ("UpdatedAt" or "LastImportId")).ToDictionary(kv => kv.Key, kv => kv.Value)) });
            var p = new DynamicParameters(); p.Add("key", key); p.Add("imp", importId);
            var cols = k.Cols.Where(col => col != k.Key && o[col] != null).ToList();
            foreach (var col in cols) p.Add(col, Param(col, U.Str(o[col])));
            if (cur == null)
            {
                var all = k.Cols.Where(col => col != k.Key).ToList();
                foreach (var col in all.Where(col => o[col] == null)) p.Add(col, col == "Status" ? "ACTIVE" : null);
                await c.ExecuteAsync($"INSERT {k.Table}({k.Key},{string.Join(",", all)},UpdatedAt,LastImportId) VALUES(@key,{string.Join(",", all.Select(x => "@" + x))},SYSUTCDATETIME(),@imp)", p, tx);
            }
            else await c.ExecuteAsync($"UPDATE {k.Table} SET {string.Join("", cols.Select(x => x + "=@" + x + ","))}UpdatedAt=SYSUTCDATETIME(),LastImportId=@imp WHERE {k.Key}=@key", p, tx);
        }
        await c.ExecuteAsync("UPDATE hd.MdImports SET BeforeJson=@b WHERE Id=@importId", new { b = before.ToJsonString(), importId }, tx);
    }
    private static object? Param(string col, string v) => col switch
    {
        "Cost" or "Price" => decimal.Parse(v, CultureInfo.InvariantCulture),
        "Level" => byte.Parse(v, CultureInfo.InvariantCulture),
        _ => v,
    };

    /// <summary>Puts back what the import changed. Returns a reason when that is no longer safe.</summary>
    public static async Task<string?> RollbackAsync(SqlConnection c, SqlTransaction tx, Kind k, int importId, string beforeJson)
    {
        var list = JsonNode.Parse(beforeJson) as JsonArray ?? [];
        foreach (var x in list)
        {
            var key = U.Str(x?["key"]);
            var last = await c.ExecuteScalarAsync<int?>($"SELECT LastImportId FROM {k.Table} WITH (UPDLOCK) WHERE {k.Key}=@key", new { key }, tx);
            if (last != importId) return $"{key} was changed again after this import – roll back the newer change first.";
            if (x?["old"] is not JsonObject old)
            {
                // a record the import created: only removed when nothing uses it
                var used = k.Code switch
                {
                    "SUPPLIERS" => await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.MdItems WHERE SupplierCode=@key", new { key }, tx) + await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.MdLines WHERE SupplierCode=@key", new { key }, tx),
                    "HIERARCHY" => await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.MdHierarchy WHERE ParentCode=@key", new { key }, tx) + await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.MdItems WHERE SubcatCode=@key", new { key }, tx),
                    "ITEMS" => await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.MdBarcodes WHERE ItemCode=@key", new { key }, tx) + await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.MdLines WHERE ItemCode=@key", new { key }, tx),
                    _ => 0,
                };
                if (used > 0) return $"{key} is already used (by other master data or an item request) – it cannot be taken out.";
                await c.ExecuteAsync($"DELETE {k.Table} WHERE {k.Key}=@key", new { key }, tx);
            }
            else
            {
                var p = new DynamicParameters(); p.Add("key", key);
                var cols = k.Cols.Where(col => col != k.Key).ToList();
                foreach (var col in cols) p.Add(col, old[col] is JsonValue v ? (col is "Cost" or "Price" ? v.GetValue<decimal>() : col == "Level" ? (object)(byte)v.GetValue<int>() : v.ToString()) : null);
                await c.ExecuteAsync($"UPDATE {k.Table} SET {string.Join(",", cols.Select(x => x + "=@" + x))},UpdatedAt=SYSUTCDATETIME(),LastImportId=NULL WHERE {k.Key}=@key", p, tx);
            }
        }
        return null;
    }
}

/// <summary>Checks shared by item requests and imports: GS1 barcodes and margins (SRS MD-06, MD-07).</summary>
public static class MdRules
{
    /// <summary>The barcode checks in use (Admin › Master Data › Barcode checks).</summary>
    public sealed record BarcodeRules(bool DigitsOnly, int[] Lengths, bool CheckDigit, bool MasterFile)
    {
        public static readonly BarcodeRules Standard = new(true, [8, 12, 13, 14], true, true);
    }
    public static BarcodeRules Rules(Settings settings)
    {
        var b = settings.Get("masterdata")["barcode"] as JsonObject;
        if (b == null) return BarcodeRules.Standard;
        bool On(string k) => b[k] is not JsonValue v || !v.TryGetValue<bool>(out var on) || on;
        var lengths = U.Str(b["lengths"]).Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Select(x => int.TryParse(x, out var n) ? n : 0).Where(n => n is > 0 and <= 20).Distinct().ToArray();
        return new(On("digitsOnly"), lengths, On("checkDigit"), On("masterFile"));
    }

    /// <summary>A barcode problem, or null when fine. Standard: digits only, 8 / 12 / 13 / 14 digits (EAN-8, UPC-A, EAN-13, GTIN-14) and a correct GS1 check digit.</summary>
    public static string? BarcodeProblem(string b, BarcodeRules? rules = null)
    {
        var r = rules ?? BarcodeRules.Standard;
        if (b.Length == 0) return "Required.";
        if (r.DigitsOnly && !b.All(char.IsAsciiDigit)) return "A barcode has digits only.";
        if (r.Lengths.Length > 0 && !r.Lengths.Contains(b.Length)) return $"A barcode has {string.Join(", ", r.Lengths.Take(r.Lengths.Length - 1))}{(r.Lengths.Length > 1 ? " or " : "")}{r.Lengths[^1]} digits.";
        if (!r.CheckDigit || !b.All(char.IsAsciiDigit) || b.Length < 2) return null;
        int sum = 0;
        for (int i = b.Length - 2, w = 3; i >= 0; i--, w = w == 3 ? 1 : 3) sum += (b[i] - '0') * w;
        var check = (10 - sum % 10) % 10;
        return check == b[^1] - '0' ? null : $"The check digit is wrong (it should be {check}).";
    }

    /// <summary>Margin in % on the price without VAT; null when the price or cost is missing.</summary>
    public static decimal? Margin(decimal? cost, decimal? price, decimal vatRate, bool priceIncludesVat)
    {
        if (cost is not decimal c || price is not decimal p || p <= 0) return null;
        var net = priceIncludesVat ? p / (1 + vatRate / 100m) : p;
        return net == 0 ? null : Math.Round((net - c) / net * 100m, 1);
    }

    public static readonly string[] Types = ["NEW_ITEM", "CHANGE_ITEM", "PRICE_CHANGE", "DELIST"];
    // rejection reasons (SRS D-09); "OTHER" needs a note
    public static readonly string[] RejectReasons = ["DUPLICATE", "MISSING_INFO", "NO_REPLY", "NOT_IN_RANGE", "PRICE_MARGIN", "SUPPLIER_NOT_APPROVED", "OTHER"];
}
