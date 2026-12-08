using System.Text;
using System.Text.Json.Nodes;
using Dapper;

namespace Spar.Helpdesk.Data;

/// <summary>
/// Smart assist while a ticket is typed: a multinomial naive Bayes classifier (request type from title + description) trained
/// on the request types' own words and on every past ticket's final type; urgency hint; duplicates at the same store; self-help
/// articles for the person's audience; for agents, the suggested resolver and similar resolved tickets. Runs on the server only.
/// </summary>
public sealed class Assist
{
    private readonly Db _db;
    private readonly object _gate = new();
    private Model? _model; private DateTime _built = DateTime.MinValue; private long _key = -1;

    public Assist(Db db) => _db = db;

    private sealed class Model
    {
        public readonly Dictionary<int, Dictionary<string, double>> Words = new();
        public readonly Dictionary<int, double> Totals = new(), Docs = new();
        public readonly HashSet<string> Vocab = new(); public double DocCount;
    }

    private static readonly HashSet<string> Stop = new(StringComparer.Ordinal)
    {
        "the", "and", "for", "with", "not", "are", "was", "has", "have", "had", "this", "that", "from", "our", "but", "can", "cant", "cannot", "all", "any",
        "please", "pls", "plz", "issue", "problem", "help", "need", "store", "shop", "today", "now", "also", "its", "when", "after", "there", "been",
        "will", "would", "could", "into", "your", "you", "they", "them", "what", "which", "some", "more", "very", "again", "still", "same", "just", "one",
    };

    public static List<string> Tokens(string text)
    {
        var outp = new List<string>(); var sb = new StringBuilder();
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
        foreach (var ch in (text ?? "").ToLowerInvariant().Normalize(NormalizationForm.FormKC)) { if (char.IsLetterOrDigit(ch)) sb.Append(ch); else Flush(); }
        Flush();
        return outp;
    }

    private async Task<Model> CurrentAsync()
    {
        await using var c = await _db.OpenAsync();
        var key = await c.ExecuteScalarAsync<long>("SELECT COUNT_BIG(*)*1000+(SELECT COUNT(*) FROM hd.RequestTypes) FROM hd.Tickets");
        lock (_gate) if (_model != null && (key == _key || DateTime.UtcNow - _built < TimeSpan.FromMinutes(2)) && DateTime.UtcNow - _built < TimeSpan.FromMinutes(30)) return _model;
        var m = new Model();
        void Add(int label, IEnumerable<string> words)
        {
            if (!m.Words.TryGetValue(label, out var wc)) m.Words[label] = wc = new();
            foreach (var w in words) { wc[w] = wc.GetValueOrDefault(w) + 1; m.Totals[label] = m.Totals.GetValueOrDefault(label) + 1; m.Vocab.Add(w); }
            m.Docs[label] = m.Docs.GetValueOrDefault(label) + 1; m.DocCount++;
        }
        foreach (var r in await c.QueryAsync<(int Id, string Name, string? Keywords, string Svc)>("SELECT r.Id,r.Name,r.Keywords,s.Name FROM hd.RequestTypes r JOIN hd.Services s ON s.Id=r.ServiceId WHERE r.Status='ACTIVE'"))
            Add(r.Id, Tokens($"{r.Name} {r.Name} {r.Keywords} {r.Keywords} {r.Svc}"));
        foreach (var t in await c.QueryAsync<(int RequestTypeId, string Title, string Description)>("SELECT TOP 20000 RequestTypeId,Title,Description FROM hd.Tickets WHERE RequestTypeId IS NOT NULL AND Status<>'CANCELLED' ORDER BY Id DESC"))
            Add(t.RequestTypeId, Tokens($"{t.Title} {t.Title} {t.Description}"));
        lock (_gate) { _model = m; _key = key; _built = DateTime.UtcNow; }
        return m;
    }

    private static readonly string[] Critical = ["cannot trade", "can't trade", "cant trade", "store closed", "no sales", "all tills", "all pos", "all the tills", "whole store", "all counters", "card payments down", "cannot sell", "billing stopped", "system down", "nothing works"];
    private static readonly string[] High = ["not working", "down", "stuck", "frozen", "hang", "offline", "no internet", "cannot print", "error", "failed", "urgent"];

    public async Task<JsonObject> SuggestAsync(Actor a, string text, int? siteId)
    {
        var words = Tokens(text); var mine = words.ToHashSet();
        var result = new JsonObject(); var sugg = new JsonArray();
        await using var c = await _db.OpenAsync();
        var types = (await c.QueryAsync<(int Id, string Name, int ServiceId, string Svc, string? DefaultSeverity, int? TeamId, int? DefTeam, bool VendorEligible)>(
            "SELECT r.Id,r.Name,r.ServiceId,s.Name,r.DefaultSeverity,r.TeamId,s.DefaultTeamId,s.VendorEligible FROM hd.RequestTypes r JOIN hd.Services s ON s.Id=r.ServiceId WHERE r.Status='ACTIVE' AND s.Status='ACTIVE'")).ToDictionary(x => x.Id);
        if (words.Count > 0)
        {
            var m = await CurrentAsync(); var v = Math.Max(1, m.Vocab.Count);
            var scores = new List<(int Label, double Log)>();
            foreach (var (label, wc) in m.Words)
            {
                if (!types.ContainsKey(label)) continue;
                double lp = Math.Log((m.Docs.GetValueOrDefault(label) + 1) / (m.DocCount + m.Words.Count)); var tot = m.Totals.GetValueOrDefault(label); var known = 0;
                foreach (var w in words) { var n = wc.GetValueOrDefault(w); if (n > 0) known++; lp += Math.Log((n + 0.5) / (tot + 0.5 * v)); }
                if (known > 0) scores.Add((label, lp));
            }
            if (scores.Count > 0)
            {
                var max = scores.Max(x => x.Log); var sum = scores.Sum(x => Math.Exp(x.Log - max));
                foreach (var (label, lp) in scores.OrderByDescending(x => x.Log).Take(3))
                {
                    var t = types[label];
                    sugg.Add(new JsonObject { ["requestTypeId"] = label, ["name"] = t.Name, ["serviceId"] = t.ServiceId, ["service"] = t.Svc, ["severity"] = t.DefaultSeverity, ["confidence"] = Math.Round(Math.Exp(lp - max) / sum, 2), ["vendorEligible"] = t.VendorEligible });
                }
            }
        }
        result["suggestions"] = sugg;
        var lower = (text ?? "").ToLowerInvariant();
        result["severity"] = Critical.Any(lower.Contains) ? "STORE" : High.Any(k => lower.Contains(k, StringComparison.Ordinal)) ? "PART" : "";

        // possible duplicates: open tickets at the same store (last 14 days) that this person may see
        var dup = new JsonArray();
        if (mine.Count > 0 && siteId != null)
        {
            var (scope, args) = Tickets.Scope(a);
            var p = new DynamicParameters(args); p.Add("siteId", siteId);
            var open = await c.QueryAsync<(int Id, string Number, string Title, string Description, DateTime CreatedAt, string Status)>(
                $"SELECT TOP 200 t.Id,t.Number,t.Title,t.Description,t.CreatedAt,t.Status FROM hd.Tickets t WHERE {scope} AND t.SiteId=@siteId AND t.Status IN ('NEW','IN_PROGRESS','PENDING_CUSTOMER','PENDING_VENDOR','PENDING_APPROVAL','PENDING_REVIEW','ACCEPTED','PENDING_SPAR','PENDING_MD','ON_HOLD') AND t.CreatedAt>=DATEADD(DAY,-14,SYSUTCDATETIME()) ORDER BY t.Id DESC", p);
            foreach (var (t, sim) in open.Select(t => (t, Jaccard(mine, Tokens(t.Title + " " + t.Description).ToHashSet()))).Where(x => x.Item2 >= 0.22).OrderByDescending(x => x.Item2).Take(3))
                dup.Add(new JsonObject { ["id"] = t.Id, ["number"] = t.Number, ["title"] = t.Title, ["createdAt"] = t.CreatedAt, ["status"] = Tickets.StatusLabel.GetValueOrDefault(t.Status, t.Status), ["similarity"] = Math.Round(sim, 2) });
        }
        result["duplicates"] = dup;

        // knowledge for this audience
        var aud = a.Spar ? new[] { "PUBLIC", "PARTNER", "INTERNAL" } : a.Vendor ? new[] { "PUBLIC", "PARTNER" } : new[] { "PUBLIC" };
        var kb = new JsonArray();
        if (mine.Count > 0)
            foreach (var (k, score) in (await c.QueryAsync<(int Id, string Number, string Title, string? Symptoms, string? Workaround, string? Resolution, string? Keywords)>(
                    "SELECT Id,Number,Title,Symptoms,Workaround,Resolution,Keywords FROM hd.Knowledge WHERE Status='PUBLISHED' AND Audience IN @aud", new { aud }))
                .Select(k => (k, Tokens($"{k.Title} {k.Title} {k.Keywords} {k.Keywords} {k.Symptoms}").Count(mine.Contains))).Where(x => x.Item2 >= 2).OrderByDescending(x => x.Item2).Take(3))
                kb.Add(new JsonObject { ["id"] = k.Id, ["number"] = k.Number, ["title"] = k.Title, ["workaround"] = k.Workaround, ["resolution"] = k.Resolution });
        result["articles"] = kb;

        // agents: similar resolved tickets and their fixes
        if (a.Spar && mine.Count > 0)
        {
            var solved = new JsonArray();
            foreach (var (t, sim) in (await c.QueryAsync<(int Id, string Number, string Title, string Description, string? Resolution)>("SELECT TOP 3000 Id,Number,Title,Description,Resolution FROM hd.Tickets WHERE Status IN ('RESOLVED','CLOSED') AND Resolution IS NOT NULL ORDER BY Id DESC"))
                .Select(t => (t, Jaccard(mine, Tokens(t.Title + " " + t.Description).ToHashSet()))).Where(x => x.Item2 >= 0.2).OrderByDescending(x => x.Item2).Take(3))
                solved.Add(new JsonObject { ["id"] = t.Id, ["number"] = t.Number, ["title"] = t.Title, ["resolution"] = t.Resolution });
            result["solved"] = solved;
        }
        return result;
    }

    private static double Jaccard(HashSet<string> a, HashSet<string> b) => a.Count == 0 || b.Count == 0 ? 0 : (double)a.Count(b.Contains) / a.Union(b).Count();
}
