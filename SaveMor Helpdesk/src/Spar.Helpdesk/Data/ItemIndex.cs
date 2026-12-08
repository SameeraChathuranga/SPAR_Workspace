using Dapper;

namespace Spar.Helpdesk.Data;

/// <summary>
/// Finds items in the master file that look like what a store is typing on a new-item request – by description
/// (also with spelling mistakes: letter-triplet similarity) or by barcode (also one or two digits off). The items are
/// kept in memory and read again after five minutes or when an import changes the master file.
/// </summary>
public static class ItemIndex
{
    public sealed record Hit(string ItemCode, string Description, string[] Barcodes, string? SupplierCode, string? SupplierName, string? SubcatCode,
        string? Uom, decimal? Cost, decimal? Price, string Status, double Score, string MatchedBy);
    sealed record Entry(string ItemCode, string Description, string Norm, HashSet<string> Grams, string[] Barcodes, string? SupplierCode, string? SupplierName,
        string? SubcatCode, string? Uom, decimal? Cost, decimal? Price, string Status);

    static List<Entry>? _items; static DateTime _loaded; static readonly SemaphoreSlim _gate = new(1, 1);

    /// <summary>Read again on the next search (after an import or a rollback).</summary>
    public static void Invalidate() => _items = null;

    static async Task<List<Entry>> ItemsAsync(Db db)
    {
        if (_items != null && DateTime.UtcNow - _loaded < TimeSpan.FromMinutes(5)) return _items;
        await _gate.WaitAsync();
        try
        {
            if (_items != null && DateTime.UtcNow - _loaded < TimeSpan.FromMinutes(5)) return _items;
            await using var c = await db.OpenAsync();
            var rows = await c.QueryAsync<(string ItemCode, string Description, string? SupplierCode, string? SupplierName, string? SubcatCode, string? Uom, decimal? Cost, decimal? Price, string Status)>(
                "SELECT i.ItemCode,i.Description,i.SupplierCode,s.Name,i.SubcatCode,i.Uom,i.Cost,i.Price,i.Status FROM hd.MdItems i LEFT JOIN hd.MdSuppliers s ON s.Code=i.SupplierCode");
            var bcs = (await c.QueryAsync<(string Barcode, string ItemCode)>("SELECT Barcode,ItemCode FROM hd.MdBarcodes WHERE Status='ACTIVE'"))
                .GroupBy(x => x.ItemCode, StringComparer.OrdinalIgnoreCase).ToDictionary(g => g.Key, g => g.Select(x => x.Barcode).ToArray(), StringComparer.OrdinalIgnoreCase);
            _items = rows.Select(r => { var n = Norm(r.Description); return new Entry(r.ItemCode, r.Description, n, Grams(n), bcs.TryGetValue(r.ItemCode, out var b) ? b : [], r.SupplierCode, r.SupplierName, r.SubcatCode, r.Uom, r.Cost, r.Price, r.Status); }).ToList();
            _loaded = DateTime.UtcNow;
            return _items;
        }
        finally { _gate.Release(); }
    }

    static string Norm(string s) => string.Join(' ', new string(s.ToLowerInvariant().Select(ch => char.IsLetterOrDigit(ch) ? ch : ' ').ToArray()).Split(' ', StringSplitOptions.RemoveEmptyEntries));
    static HashSet<string> Grams(string n)
    {
        var g = new HashSet<string>(); var p = " " + n + " ";
        for (int i = 0; i + 3 <= p.Length; i++) g.Add(p.Substring(i, 3));
        return g;
    }

    public static async Task<List<Hit>> FindAsync(Db db, string? description, string? barcode, int max = 8)
    {
        var items = await ItemsAsync(db);
        var hits = new Dictionary<string, Hit>(StringComparer.OrdinalIgnoreCase);
        void Add(Entry e, double score, string by)
        {
            if (hits.TryGetValue(e.ItemCode, out var h) && h.Score >= score) return;
            hits[e.ItemCode] = new Hit(e.ItemCode, e.Description, e.Barcodes, e.SupplierCode, e.SupplierName, e.SubcatCode, e.Uom, e.Cost, e.Price, e.Status, Math.Round(score, 2), by);
        }
        var q = Norm(description ?? "");
        if (q.Length >= 3)
        {
            var qg = Grams(q); var words = q.Split(' ');
            foreach (var e in items)
            {
                // Dice similarity of letter triplets, plus a little for every typed word found as it is
                var common = qg.Count(e.Grams.Contains);
                var score = 2.0 * common / (qg.Count + e.Grams.Count) + 0.1 * words.Count(w => w.Length >= 3 && e.Norm.Contains(w));
                if (score >= 0.35) Add(e, Math.Min(score, 1), "description");
            }
        }
        var b = new string((barcode ?? "").Where(char.IsLetterOrDigit).ToArray());
        if (b.Length >= 6)
            foreach (var e in items)
                foreach (var x in e.Barcodes)
                {
                    double score = 0;
                    if (x == b) score = 1;
                    else if (x.Length == b.Length) { var diff = x.Zip(b).Count(p => p.First != p.Second); if (diff <= 2) score = 0.9 - diff * 0.1; }
                    else if (x.Contains(b) || b.Contains(x)) score = 0.6;
                    if (score > 0) Add(e, score + 0.5, "barcode"); // a barcode match is stronger than a similar description
                }
        return hits.Values.OrderByDescending(h => h.Score).ThenBy(h => h.Description).Take(max).ToList();
    }
}
