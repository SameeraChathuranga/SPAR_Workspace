using System.Text.Json.Nodes;

namespace Spar.Workplace.Data;

/// <summary>
/// Budget control for invoices (the same rules as budgetChecks() in wwwroot/js/spar-invoice.js).
/// A budget applies to an invoice when it is ACTIVE, for the invoice's financial year, for its cost centre (if the
/// budget names one) or else its department, and for its category (if the budget lists categories).
/// Department-approved invoices are committed, Finance-approved ones are committed spend, paid ones are actual spend.
/// </summary>
public static class BudgetCalc
{
    public static readonly HashSet<string> CommittedStages = ["FIN_ACK", "DOCS_REQUESTED", "FIN_REVIEW", "INFO_REQUESTED", "ON_HOLD", "BUDGET_APPROVAL", "PAYMENT"];
    public static readonly HashSet<string> ActualStages = ["PAID", "ARCHIVED"];

    public sealed record Settings(int FyStart, bool Net, double Threshold, string Policy, string NoBudget);
    public sealed record Check(string BudgetId, string Name, double Allocated, double Committed, double Utilized, double This, double Pct, string Level, string Policy, bool Monthly);

    public static Settings Read(JsonNode? settings)
    {
        var b = settings?["budgetSettings"] as JsonObject;
        return new((int)(Json.Num(b?["fyStartMonth"]) ?? 4), Json.Str(b?["basis"]) == "NET", Json.Num(b?["thresholdPct"]) ?? 80,
            Json.Str(b?["overrunPolicy"]) is { Length: > 0 } p ? p : "HIGHER_APPROVAL", Json.Str(b?["noBudgetPolicy"]) is { Length: > 0 } n ? n : "ALLOW");
    }

    private static (int Y, int M) YM(string date) => date.Length >= 7 && int.TryParse(date[..4], out var y) && int.TryParse(date.Substring(5, 2), out var m) ? (y, m) : (0, 0);
    /// <summary>Financial year named by the year it ends (April 2026 – March 2027 = 2027, shown as FY27).</summary>
    public static int Fy(string date, int fyStart) { var (y, m) = YM(date); return y == 0 ? 0 : fyStart <= 1 ? y : m >= fyStart ? y + 1 : y; }
    public static int MonthIndex(string date, int fyStart) { var (_, m) = YM(date); return ((m - Math.Max(1, fyStart)) % 12 + 12) % 12; }

    /// <summary>Invoice value counted against budgets, in LKR: the total, or the total without VAT (recoverable input VAT).</summary>
    public static double Amount(JsonObject inv, bool net)
    {
        var rate = Json.Num(inv["exchangeRate"]) is > 0 and var r ? r : 1;
        var v = net ? (Json.Num(inv["grandTotal"]) ?? 0) - (Json.Num(inv["vatAmount"]) ?? 0) : Json.Num(inv["grandTotal"]) ?? 0;
        return Math.Round(v * rate, 2);
    }

    public static bool Matches(JsonObject b, JsonObject inv, Settings s)
    {
        if ((int)(Json.Num(b["fiscalYear"]) ?? 0) != Fy(Json.Str(inv["invoiceDate"]), s.FyStart)) return false;
        var cc = Json.Str(b["costCentreId"]);
        if (cc.Length > 0 ? Json.Str(inv["costCentreId"]) != cc : Json.Str(inv["departmentId"]) != Json.Str(b["departmentId"])) return false;
        return b["categoryIds"] is not JsonArray cats || cats.Count == 0 || cats.Any(c => Json.Str(c) == Json.Str(inv["categoryId"]));
    }

    public static List<Check> For(JsonObject inv, IEnumerable<JsonObject> budgets, IReadOnlyCollection<JsonObject> invoices, Settings s, IReadOnlyCollection<JsonObject>? commitments = null)
    {
        var res = new List<Check>();
        var id = Json.Str(inv["id"]);
        var idx = MonthIndex(Json.Str(inv["invoiceDate"]), s.FyStart);
        var amount = Amount(inv, s.Net);
        foreach (var b in budgets.Where(b => Json.Str(b["status"]) == "ACTIVE" && Matches(b, inv, s)))
        {
            bool monthly = Json.Str(b["type"]) == "MONTHLY_REPAIR";
            double alloc = monthly ? (b["months"] is JsonArray ms && idx < ms.Count ? Json.Num(ms[idx]) ?? 0 : 0) : Json.Num(b["amount"]) ?? 0;
            double committed = 0, utilized = 0;
            foreach (var x in invoices)
            {
                if (Json.Str(x["id"]) == id || !Matches(b, x, s)) continue;
                if (monthly && MonthIndex(Json.Str(x["invoiceDate"]), s.FyStart) != idx) continue;
                var st = Json.Str(x["stage"]);
                if (CommittedStages.Contains(st)) committed += Amount(x, s.Net);
                else if (ActualStages.Contains(st)) utilized += Amount(x, s.Net);
            }
            committed += RequestCommitted(b, commitments, monthly ? idx : -1, s);
            var pct = alloc > 0 ? (committed + utilized + amount) / alloc * 100 : amount > 0 ? 999 : 0;
            var thr = Json.Num(b["thresholdPct"]) is > 0 and var t ? t : s.Threshold;
            var level = committed + utilized + amount > alloc + 0.005 ? "RED" : pct >= thr ? "AMBER" : "GREEN";
            res.Add(new(Json.Str(b["id"]), Json.Str(b["name"]), alloc, Math.Round(committed, 2), Math.Round(utilized, 2), amount, Math.Round(pct, 1), level,
                Json.Str(b["overrunPolicy"]) is { Length: > 0 } p ? p : s.Policy, monthly));
        }
        return res;
    }

    /// <summary>Open budget commitments of approved requests (budgetCommitments, spar-reqtypes.js) on this budget line;
    /// for a monthly budget only those of the month (monthIdx), else all. Closed and released ones no longer count.</summary>
    public static double RequestCommitted(JsonObject b, IEnumerable<JsonObject>? commitments, int monthIdx, Settings s)
    {
        if (commitments == null) return 0;
        var id = Json.Str(b["id"]);
        return Math.Round(commitments.Where(x => Json.Str(x["budgetId"]) == id && Json.Str(x["status"]) == "OPEN"
            && (monthIdx < 0 || MonthIndex(Json.Str(x["date"]), s.FyStart) == monthIdx)).Sum(x => Json.Num(x["amount"]) ?? 0), 2);
    }

    /// <summary>Strictest policy among exceeded budgets: BLOCK &gt; HIGHER_APPROVAL &gt; ALLOW.</summary>
    public static string? StrictestRed(IEnumerable<Check> checks)
    {
        var red = checks.Where(c => c.Level == "RED").Select(c => c.Policy).ToList();
        return red.Count == 0 ? null : red.Contains("BLOCK") ? "BLOCK" : red.Contains("HIGHER_APPROVAL") ? "HIGHER_APPROVAL" : "ALLOW";
    }
}
