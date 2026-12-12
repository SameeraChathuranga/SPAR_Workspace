using System.Globalization;
using System.Text;
using System.Text.Json.Nodes;
using Spar.Workplace.Security;

namespace Spar.Workplace.Data;

/// <summary>
/// Smart assist while a ticket is typed (POST /api/helpdesk/suggest):
///  • category / subcategory suggestion – a multinomial naive Bayes classifier trained on every past ticket (title +
///    description → subcategory), started with the words of the catalogue itself so it works before there is history;
///  • priority hint – the subcategory's default impact / urgency, raised when the text says the store cannot trade;
///  • possible duplicates – open tickets of the same store with similar wording (only tickets the person may see);
///  • self-help – the best matching published knowledge articles.
/// Runs on the server because store users only hold their own store's tickets. The model is rebuilt when tickets change.
/// </summary>
public sealed class HelpdeskAssist
{
    private readonly RecordStore _store;
    private readonly object _gate = new();
    private Model? _model;
    private long _modelSeq = -1;

    public HelpdeskAssist(RecordStore store) { _store = store; }

    private sealed class Model
    {
        public readonly Dictionary<string, Dictionary<string, double>> Words = new();
        public readonly Dictionary<string, double> Totals = new(), Docs = new();
        public readonly HashSet<string> Vocab = new();
        public double DocCount;
    }

    private static readonly HashSet<string> Stop = new(StringComparer.Ordinal)
    {
        "the", "and", "for", "with", "not", "are", "was", "has", "have", "had", "this", "that", "from", "our", "but", "can", "cant", "cannot", "all", "any",
        "please", "pls", "plz", "issue", "problem", "help", "need", "store", "shop", "today", "now", "also", "its", "it's", "when", "after", "there", "been",
        "will", "would", "could", "into", "your", "you", "they", "them", "what", "which", "some", "more", "very", "again", "still", "same", "just", "one",
    };

    public static List<string> Tokens(string text)
    {
        var outp = new List<string>();
        var sb = new StringBuilder();
        void Flush()
        {
            if (sb.Length == 0) return;
            var w = sb.ToString(); sb.Clear();
            if (w.Length < 3 || Stop.Contains(w) || w.All(char.IsDigit)) return;
            if (w.Length > 5 && w.EndsWith("ing", StringComparison.Ordinal)) w = w[..^3];
            else if (w.Length > 4 && w.EndsWith("ed", StringComparison.Ordinal)) w = w[..^2];
            else if (w.Length > 3 && w.EndsWith('s') && !w.EndsWith("ss", StringComparison.Ordinal)) w = w[..^1];
            outp.Add(w);
        }
        foreach (var ch in (text ?? "").ToLowerInvariant().Normalize(NormalizationForm.FormKC))
        {
            if (char.IsLetterOrDigit(ch)) sb.Append(ch); else Flush();
        }
        Flush();
        return outp;
    }

    private static string S(JsonObject o, string k) => Json.Str(o[k]);

    private Model Build()
    {
        var m = new Model();
        void Add(string label, IEnumerable<string> words, double weight)
        {
            if (!m.Words.TryGetValue(label, out var wc)) m.Words[label] = wc = new();
            foreach (var w in words) { wc[w] = wc.GetValueOrDefault(w) + weight; m.Totals[label] = m.Totals.GetValueOrDefault(label) + weight; m.Vocab.Add(w); }
            m.Docs[label] = m.Docs.GetValueOrDefault(label) + 1; m.DocCount++;
        }
        var subs = _store.List("ticketSubcategories").Where(s => S(s, "status") != "INACTIVE").ToList();
        var cats = _store.List("ticketCategories").ToDictionary(c => S(c, "id"), c => S(c, "name"));
        // catalogue words: a small, even start for every subcategory
        foreach (var s in subs)
            Add(S(s, "id"), Tokens($"{S(s, "name")} {S(s, "name")} {S(s, "description")} {S(s, "keywords")} {S(s, "keywords")} {cats.GetValueOrDefault(S(s, "categoryId"), "")}"), 1.0);
        // history: every ticket teaches the subcategory it was finally filed under
        foreach (var t in _store.List("helpdeskTickets"))
        {
            var sub = S(t, "subcategoryId");
            if (sub.Length == 0) continue;
            Add(sub, Tokens($"{S(t, "title")} {S(t, "title")} {S(t, "description")}"), 1.0);
        }
        return m;
    }

    private Model Current()
    {
        lock (_gate)
        {
            // rebuild when tickets or the catalogue changed, at most every two minutes
            var key = _store.List("helpdeskTickets").Count * 100_000L + _store.List("ticketSubcategories").Count;
            if (_model == null || (key != _modelSeq && DateTime.UtcNow - _builtAt > TimeSpan.FromMinutes(2)) || DateTime.UtcNow - _builtAt > TimeSpan.FromMinutes(30))
            { _model = Build(); _modelSeq = key; _builtAt = DateTime.UtcNow; }
            return _model;
        }
    }
    private DateTime _builtAt = DateTime.MinValue;

    private static readonly string[] Critical = ["cannot trade", "can't trade", "cant trade", "store closed", "no sales", "all tills", "all pos", "all the tills", "whole store", "all counters", "card payments down", "cannot sell", "billing stopped", "system down"];
    private static readonly string[] High = ["not working", "down", "stuck", "frozen", "hang", "offline", "no internet", "cannot print", "error", "failed", "urgent"];

    public JsonObject Suggest(ScopeFilter filter, string text, string locationId)
    {
        var words = Tokens(text);
        var result = new JsonObject();
        var subs = _store.List("ticketSubcategories").ToDictionary(s => S(s, "id"), s => s);
        var cats = _store.List("ticketCategories").ToDictionary(c => S(c, "id"), c => c);
        var sugg = new JsonArray();
        if (words.Count > 0)
        {
            var m = Current();
            var v = Math.Max(1, m.Vocab.Count);
            var scores = new List<(string Label, double Log)>();
            foreach (var (label, wc) in m.Words)
            {
                if (!subs.ContainsKey(label)) continue;
                double lp = Math.Log((m.Docs.GetValueOrDefault(label) + 1) / (m.DocCount + m.Words.Count));
                var tot = m.Totals.GetValueOrDefault(label);
                int known = 0;
                foreach (var w in words) { var c = wc.GetValueOrDefault(w); if (c > 0) known++; lp += Math.Log((c + 0.5) / (tot + 0.5 * v)); }
                if (known > 0) scores.Add((label, lp));
            }
            if (scores.Count > 0)
            {
                var max = scores.Max(x => x.Log);
                var sum = scores.Sum(x => Math.Exp(x.Log - max));
                foreach (var (label, lp) in scores.OrderByDescending(x => x.Log).Take(3))
                {
                    var s = subs[label]; var c = cats.GetValueOrDefault(S(s, "categoryId"));
                    sugg.Add(new JsonObject
                    {
                        ["subcategoryId"] = label, ["subcategory"] = S(s, "name"), ["categoryId"] = S(s, "categoryId"), ["category"] = c == null ? "" : S(c, "name"),
                        ["confidence"] = Math.Round(Math.Exp(lp - max) / sum, 2), ["impactId"] = S(s, "defaultImpactId"), ["urgencyId"] = S(s, "defaultUrgencyId"),
                    });
                }
            }
        }
        result["suggestions"] = sugg;
        var lower = (text ?? "").ToLowerInvariant();
        result["severity"] = Critical.Any(lower.Contains) ? "CRITICAL" : High.Any(k => lower.Contains(k, StringComparison.Ordinal)) ? "HIGH" : "";

        // possible duplicates: open tickets of the same store, last 14 days, similar words
        var closed = _store.List("ticketStatuses").Where(s => s["isOpen"] is JsonValue v && v.TryGetValue<bool>(out var open) && !open).Select(s => S(s, "id")).ToHashSet();
        var mine = words.ToHashSet();
        var dup = new JsonArray();
        if (mine.Count > 0 && locationId.Length > 0)
        {
            var since = DateTime.UtcNow.AddDays(-14);
            foreach (var (t, sim) in _store.List("helpdeskTickets")
                .Where(t => S(t, "locationId") == locationId && !closed.Contains(S(t, "statusId")) && filter.Visible("helpdeskTickets", S(t, "id"), t)
                            && (!DateTime.TryParse(S(t, "createdDate"), CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out var cd) || cd >= since))
                .Select(t => (t, Jaccard(mine, Tokens(S(t, "title") + " " + S(t, "description")).ToHashSet())))
                .Where(x => x.Item2 >= 0.25).OrderByDescending(x => x.Item2).Take(3))
                dup.Add(new JsonObject { ["id"] = S(t, "id"), ["ticketNo"] = S(t, "ticketNo"), ["title"] = S(t, "title"), ["createdDate"] = S(t, "createdDate"), ["similarity"] = Math.Round(sim, 2) });
        }
        result["duplicates"] = dup;

        // self-help articles
        var kb = new JsonArray();
        if (mine.Count > 0)
        {
            foreach (var (a, score) in _store.List("knowledgeArticles")
                .Where(a => filter.Present("knowledgeArticles", S(a, "id"), a.ToJsonString()) != null)
                .Select(a => (a, Score(mine, Tokens($"{S(a, "title")} {S(a, "title")} {S(a, "keywords")} {S(a, "keywords")} {S(a, "symptoms")}"))))
                .Where(x => x.Item2 >= 2).OrderByDescending(x => x.Item2).Take(3))
                kb.Add(new JsonObject { ["id"] = S(a, "id"), ["articleNo"] = S(a, "articleNo"), ["title"] = S(a, "title"), ["resolution"] = S(a, "resolution"), ["workaround"] = S(a, "workaround") });
        }
        result["articles"] = kb;
        return result;
    }

    private static double Jaccard(HashSet<string> a, HashSet<string> b) => a.Count == 0 || b.Count == 0 ? 0 : (double)a.Count(b.Contains) / a.Union(b).Count();
    private static int Score(HashSet<string> q, List<string> doc) => doc.Count(q.Contains);
}
