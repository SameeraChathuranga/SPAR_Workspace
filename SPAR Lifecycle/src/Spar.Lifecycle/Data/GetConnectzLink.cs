using System.Collections.Concurrent;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Spar.Lifecycle.Data;

/// <summary>
/// Reads jobs from the old GetConnectz system so they can be imported (Administration › Import Jobs).
/// A data administrator types their own GetConnectz e-mail and password; the server signs in to GetConnectz once and keeps
/// only the session token in memory (per SPAR user, for one hour). The password is never stored or logged.
/// Only GetConnectz addresses are accepted, and only read requests are passed on.
/// </summary>
public sealed class GetConnectzLink
{
    public const string DefaultApi = "https://getconnectzapi.azurewebsites.net";
    private readonly HttpClient _http;
    private readonly ConcurrentDictionary<string, (string Api, string Token, DateTime Expires)> _sessions = new();

    public GetConnectzLink(IHttpClientFactory f) { _http = f.CreateClient("getconnectz"); }

    /// <summary>The address typed by the user (the web site or its API) mapped to the API address; null when not a GetConnectz address.</summary>
    public static string? ApiFor(string? address)
    {
        if (string.IsNullOrWhiteSpace(address)) return DefaultApi;
        if (!Uri.TryCreate(address.Trim(), UriKind.Absolute, out var u) || u.Scheme != Uri.UriSchemeHttps) return null;
        var host = u.Host.ToLowerInvariant();
        if (!host.Contains("getconnectz")) return null;
        return host.StartsWith("getconnectzapi.") ? $"https://{u.Host}" : DefaultApi;   // the web site (e.g. live.getconnectz.com) uses the shared API
    }

    public async Task<string?> ConnectAsync(string userId, string? address, string email, string password, CancellationToken ct)
    {
        var api = ApiFor(address);
        if (api == null) return "Enter the GetConnectz web address, for example https://live.getconnectz.com";
        if (string.IsNullOrWhiteSpace(email) || string.IsNullOrEmpty(password)) return "Enter your GetConnectz e-mail and password.";
        var body = new JsonObject { ["email"] = email.Trim(), ["password"] = password, ["ip"] = "", ["device"] = "desktop" };
        using var req = new HttpRequestMessage(HttpMethod.Post, api + "/api/Auth") { Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json") };
        HttpResponseMessage res;
        try { res = await _http.SendAsync(req, ct); }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException) { return "GetConnectz could not be reached: " + e.Message; }
        using (res)
        {
            if (!res.IsSuccessStatusCode) return res.StatusCode is System.Net.HttpStatusCode.Unauthorized or System.Net.HttpStatusCode.BadRequest
                ? "GetConnectz did not accept the e-mail or password." : $"GetConnectz answered {(int)res.StatusCode}.";
            var json = JsonNode.Parse(await res.Content.ReadAsStringAsync(ct));
            var token = Json.Str(json?["data"]?["accessToken"]) is { Length: > 0 } t ? t : Json.Str(json?["accessToken"]);
            if (string.IsNullOrEmpty(token)) return "GetConnectz did not accept the e-mail or password.";
            _sessions[userId] = (api, token, DateTime.UtcNow.AddHours(1));
            return null;
        }
    }

    public void Disconnect(string userId) => _sessions.TryRemove(userId, out _);

    /// <summary>Passes one read request to GetConnectz with the stored session; returns (status, json text).</summary>
    public async Task<(int Status, string Body)> GetAsync(string userId, string pathAndQuery, CancellationToken ct)
    {
        if (!_sessions.TryGetValue(userId, out var s) || s.Expires < DateTime.UtcNow) return (401, "{\"message\":\"Connect to GetConnectz first.\"}");
        using var req = new HttpRequestMessage(HttpMethod.Get, s.Api + pathAndQuery);
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", s.Token);
        try
        {
            using var res = await _http.SendAsync(req, ct);
            var text = await res.Content.ReadAsStringAsync(ct);
            return ((int)res.StatusCode, text.Length == 0 ? "null" : text);
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException)
        {
            return (502, JsonSerializer.Serialize(new { message = "GetConnectz could not be reached: " + e.Message }));
        }
    }

    /// <summary>One background read of all jobs (and their history) for one SPAR user; the browser only watches its progress.</summary>
    public sealed class ReadJob
    {
        public string State { get; set; } = "running";
        public int Pages { get; set; }
        public int Jobs { get; set; }
        public int Total { get; set; }
        public bool History { get; init; }
        public int HistoryDone { get; set; }
        public string Message { get; set; } = "";
        public DateTime Started { get; } = DateTime.UtcNow;
        public DateTime? Finished { get; set; }
        internal JsonArray? Result { get; set; }
        internal CancellationTokenSource Cts { get; } = new();
        public object Progress() => new { state = State, pages = Pages, jobs = Jobs, total = Total, history = History, historyDone = HistoryDone, message = Message, started = Started, finished = Finished };
    }
    private readonly ConcurrentDictionary<string, ReadJob> _reads = new();
    public ReadJob? ReadOf(string userId) => _reads.TryGetValue(userId, out var j) ? j : null;
    public string? ResultOf(string userId) => ReadOf(userId) is { State: "done", Result: { } r } ? r.ToJsonString() : null;
    public void Cancel(string userId) { if (ReadOf(userId) is { State: "running" } j) j.Cts.Cancel(); }

    /// <summary>Starts reading every job (one run per user at a time); the session made by <see cref="ConnectAsync"/> is used and closed at the end.</summary>
    public ReadJob StartRead(string userId, bool history)
    {
        if (ReadOf(userId) is { State: "running" } cur) return cur;
        var job = new ReadJob { History = history };
        _reads[userId] = job;
        if (_sessions.TryGetValue(userId, out var s)) _sessions[userId] = (s.Api, s.Token, DateTime.UtcNow.AddHours(8));   // long reads
        _ = Task.Run(() => RunAsync(userId, job));
        return job;
    }

    private async Task RunAsync(string userId, ReadJob job)
    {
        var ct = job.Cts.Token;
        var all = new JsonArray();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        try
        {
            for (int page = 1; page <= 1000; page++)
            {
                var (st, body) = await GetAsync(userId, JobsQuery(page, 100), ct);
                if (st != 200) throw new InvalidOperationException(Json.Str(JsonNode.Parse(body)?["message"]) is { Length: > 0 } m ? m : $"GetConnectz answered {st}.");
                if (JsonNode.Parse(body)?["data"] is not JsonArray data || data.Count == 0) break;
                int added = 0;
                foreach (var x in data.OfType<JsonObject>())
                {
                    // the job id is a number in GetConnectz: compare its text form (a page may repeat jobs already read)
                    var id = x["id"]?.ToJsonString() ?? x["refNumber"]?.ToJsonString() ?? "";
                    if (id.Length == 0 || !seen.Add(id)) continue;
                    all.Add(x.DeepClone()); added++;
                    if (x["rowNumber"] is JsonValue rn && rn.TryGetValue<int>(out var n) && n > job.Total) job.Total = n;
                }
                job.Pages = page; job.Jobs = all.Count;
                if (added == 0 || data.Count < 100) break;                 // nothing new: every job has been read
                if (job.Total > 0 && all.Count >= job.Total) break;        // as many as GetConnectz has
                if (all.Count > 100_000) throw new InvalidOperationException("GetConnectz kept sending jobs; reading was stopped to protect the server.");
            }
            if (job.Total < all.Count) job.Total = all.Count;
            if (job.History)
            {
                using var gate = new SemaphoreSlim(6);
                var tasks = all.OfType<JsonObject>().Select(async x =>
                {
                    await gate.WaitAsync(ct);
                    try
                    {
                        var (st, body) = await GetAsync(userId, HistoryQuery(Txt(x["id"]), Txt(x["deparmentId"]), Txt(x["issueTypeID"])), ct);
                        if (st == 200 && JsonNode.Parse(body) is { } h) x["gcHistory"] = (h is JsonObject ho && ho["data"] is { } d ? d : h).DeepClone();
                    }
                    catch (Exception e) when (e is JsonException or InvalidOperationException) { /* job kept without its history */ }
                    finally { gate.Release(); lock (job) job.HistoryDone++; }
                }).ToList();
                await Task.WhenAll(tasks);
            }
            job.Result = all;
            job.State = "done";
        }
        catch (OperationCanceledException) { job.State = "cancelled"; job.Message = "Stopped."; }
        catch (Exception e) { job.State = "error"; job.Message = e.Message; }
        finally { job.Finished = DateTime.UtcNow; Disconnect(userId); }
    }

    /// <summary>A JSON value as text: strings as they are, numbers as digits (GetConnectz ids are numbers).</summary>
    private static string Txt(JsonNode? n) => n is JsonValue v ? (v.TryGetValue<string>(out var s) ? s : v.ToJsonString()) : "";

    public static string JobsQuery(int page, int limit) =>
        $"/api/IssueComplain/Allissuecomplain?limit={Math.Clamp(limit, 1, 100)}&page={Math.Max(1, page)}&sort=complainDateTime&Order=1&departmentId=-1&status=0&status=1&status=2";

    public static string HistoryQuery(string issueId, string dept, string type) =>
        $"/api/History/GetByIssueId?&issueId={Uri.EscapeDataString(issueId)}&depatmentid={Uri.EscapeDataString(dept)}&issuueid={Uri.EscapeDataString(type)}&taskmanagmentid=0";
}
