using System.Collections.Concurrent;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Dapper;
using Spar.Workplace.Data;

namespace Spar.Workplace.Security;

/// <summary>Server-side sign-in, sessions (HttpOnly cookie), lockout and password changes.</summary>
public sealed class AuthService
{
    /// <summary>Session cookie. A test site uses its own name: browsers share cookies between ports of the same host.</summary>
    public static string CookieName { get; set; } = "spar_sid";
    private readonly Db _db;
    private readonly RecordStore _store;
    private readonly CredentialStore _creds;
    private readonly ILogger<AuthService> _log;
    private readonly TimeSpan _idle, _max;
    private readonly int _maxFailures, _lockMinutes;
    private readonly ConcurrentDictionary<string, Session> _sessions = new();

    private sealed class Session
    {
        public required string UserId; public DateTime CreatedAt, ExpiresAt, LastSeenAt, LastPersistedAt;
    }

    public AuthService(Db db, RecordStore store, CredentialStore creds, IConfiguration cfg, ILogger<AuthService> log)
    {
        _db = db; _store = store; _creds = creds; _log = log;
        _idle = TimeSpan.FromMinutes(cfg.GetValue("Auth:IdleTimeoutMinutes", 480));
        _max = TimeSpan.FromHours(cfg.GetValue("Auth:MaxSessionHours", 12));
        _maxFailures = cfg.GetValue("Auth:MaxFailedAttempts", 5);
        _lockMinutes = cfg.GetValue("Auth:LockoutMinutes", 15);
    }

    public static string NowIso() => DateTime.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);
    public static string NewId(string prefix) => prefix + "-" + DateTimeOffset.UtcNow.ToUnixTimeMilliseconds().ToString("x").ToUpperInvariant() + Convert.ToHexString(RandomNumberGenerator.GetBytes(3));
    private static string HashToken(string t) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(t)));

    public static JsonObject AuditRecord(string userId, string action, string entityType, string entityId, string details) => new()
    {
        ["id"] = NewId("AUD"), ["ts"] = NowIso(), ["userId"] = userId, ["action"] = action, ["entityType"] = entityType,
        ["entityId"] = entityId, ["details"] = details, ["locationId"] = null,
    };

    // ------------------------------------------------------------------ sessions

    public async Task<string> CreateSessionAsync(string userId, string? ip, string? ua)
    {
        var token = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        var now = DateTime.UtcNow;
        var s = new Session { UserId = userId, CreatedAt = now, ExpiresAt = now + _max, LastSeenAt = now, LastPersistedAt = now };
        await using var c = await _db.OpenAsync();
        await c.ExecuteAsync("INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at, client_ip, user_agent) VALUES (@h, @u, @n, @e, @n, @ip, @ua)",
            new { h = HashToken(token), u = userId, n = now, e = s.ExpiresAt, ip, ua = ua?[..Math.Min(400, ua.Length)] });
        _sessions[HashToken(token)] = s;
        return token;
    }

    /// <summary>Returns the signed-in actor for this request, or null.</summary>
    public async Task<Actor?> ResolveAsync(HttpContext ctx)
    {
        if (!ctx.Request.Cookies.TryGetValue(CookieName, out var token) || string.IsNullOrEmpty(token)) return null;
        var h = HashToken(token);
        if (!_sessions.TryGetValue(h, out var s))
        {
            await using var c = await _db.OpenAsync();
            var row = await c.QuerySingleOrDefaultAsync<(string UserId, DateTime CreatedAt, DateTime ExpiresAt, DateTime LastSeenAt)>(
                "SELECT user_id, created_at, expires_at, last_seen_at FROM sessions WHERE token_hash = @h", new { h });
            if (row.UserId == null) return null;
            s = _sessions[h] = new Session { UserId = row.UserId, CreatedAt = row.CreatedAt, ExpiresAt = row.ExpiresAt, LastSeenAt = row.LastSeenAt, LastPersistedAt = row.LastSeenAt };
        }
        var now = DateTime.UtcNow;
        if (now > s.ExpiresAt || now - s.LastSeenAt > _idle) { await EndSessionAsync(h); return null; }
        var user = _store.Get("users", s.UserId);
        if (user == null || Json.Str(user["status"]) != "ACTIVE") { await EndSessionAsync(h); return null; }
        s.LastSeenAt = now;
        if (now - s.LastPersistedAt > TimeSpan.FromMinutes(5))
        {
            s.LastPersistedAt = now;
            await using var c = await _db.OpenAsync();
            await c.ExecuteAsync("UPDATE sessions SET last_seen_at = @now WHERE token_hash = @h", new { now, h });
        }
        return new Actor { Id = s.UserId, Code = Json.Str(user["code"]), Name = Json.Str(user["name"]), Ip = ctx.Connection.RemoteIpAddress?.ToString() };
    }

    /// <summary>People signed in and active within the window (Administration › About System). Sessions are kept in the sessions table.</summary>
    public async Task<int> ActiveUsersAsync(TimeSpan window)
    {
        var cutoff = DateTime.UtcNow - window;
        var inMemory = _sessions.Values.Where(s => s.LastSeenAt >= cutoff && s.ExpiresAt > DateTime.UtcNow).Select(s => s.UserId).ToHashSet();
        try
        {
            await using var c = await _db.OpenAsync();
            foreach (var u in await c.QueryAsync<string>("SELECT DISTINCT user_id FROM sessions WHERE last_seen_at >= @cutoff AND expires_at > now()", new { cutoff })) inMemory.Add(u);
        }
        catch { /* database not reachable: the sessions known to this server only */ }
        return inMemory.Count;
    }

    public async Task SignOutAsync(HttpContext ctx)
    {
        if (ctx.Request.Cookies.TryGetValue(CookieName, out var token)) await EndSessionAsync(HashToken(token));
    }

    private async Task EndSessionAsync(string h)
    {
        _sessions.TryRemove(h, out _);
        await using var c = await _db.OpenAsync();
        await c.ExecuteAsync("DELETE FROM sessions WHERE token_hash = @h OR expires_at < now()", new { h });
    }

    public async Task EndAllSessionsAsync(string userId, string? exceptToken = null)
    {
        var keep = exceptToken == null ? null : HashToken(exceptToken);
        foreach (var kv in _sessions.Where(kv => kv.Value.UserId == userId && kv.Key != keep)) _sessions.TryRemove(kv.Key, out _);
        await using var c = await _db.OpenAsync();
        await c.ExecuteAsync("DELETE FROM sessions WHERE user_id = @userId AND token_hash <> coalesce(@keep, '')", new { userId, keep });
    }

    // ------------------------------------------------------------------ sign-in

    public sealed record LoginOutcome(bool Ok, string? Error, JsonObject? User, bool MustChange, int Status = 200);

    public async Task<LoginOutcome> LoginAsync(string code, string password, string? ip)
    {
        var sys = Actor.System(ip);
        var user = string.IsNullOrWhiteSpace(code) ? null : _store.FindUserByCode(code);
        if (user == null)
        {
            await _store.ApplyAsync(sys, [new("audit", NewId("AUD"), 0, AuditRecord("SYSTEM", "SIGN_IN_FAILED", "User", code.Trim()[..Math.Min(60, code.Trim().Length)], "Unknown user name from " + ip))], new() { Trusted = true });
            return new(false, "The user name or password is not correct.", null, false, 401);
        }
        var uid = Json.Str(user["id"]);
        var st = _store.List("authState").FirstOrDefault(a => Json.Str(a["userId"]) == uid)
                 ?? new JsonObject { ["id"] = "AUS-" + uid, ["userId"] = uid, ["failures"] = 0, ["lockedUntil"] = "" };
        // a password reset in the SPAR Server Manager is written straight to the database: pick it up, and let it end a lockout
        var cred = await _creds.RefreshAsync(uid);
        if (DateTime.TryParse(Json.Str(st["lockedUntil"]), CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out var until) && until > DateTime.UtcNow
            && !(cred != null && cred.SetAt > until.AddMinutes(-_lockMinutes)))
            return new(false, $"Too many attempts. Try again after {until.ToLocalTime():HH:mm}.", null, false, 423);

        if (cred == null || !PasswordHasher.Verify(password ?? "", cred))
        {
            var failures = (int)(Json.Num(st["failures"]) ?? 0) + 1;
            st["failures"] = failures;
            var writes = new List<ChangeIn> { new("audit", NewId("AUD"), 0, AuditRecord(uid, "SIGN_IN_FAILED", "User", uid, cred == null ? "No password set" : $"Wrong password ({failures})")) };
            if (failures >= _maxFailures)
            {
                st["lockedUntil"] = DateTime.UtcNow.AddMinutes(_lockMinutes).ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);
                writes.Add(new("audit", NewId("AUD"), 0, AuditRecord(uid, "ACCOUNT_LOCKED", "User", uid, $"Locked for {_lockMinutes} minutes after {failures} failed sign-ins")));
            }
            writes.Add(new("authState", Json.Str(st["id"]), -1, st));
            await _store.ApplyAsync(sys, writes, new() { Trusted = true });
            return new(false, "The user name or password is not correct.", null, false, 401);
        }

        st["failures"] = 0; st["lockedUntil"] = ""; st["lastSignIn"] = NowIso();
        await _store.ApplyAsync(sys, [new("authState", Json.Str(st["id"]), -1, st), new("audit", NewId("AUD"), 0, AuditRecord(uid, "SIGN_IN", "User", uid, "Signed in from " + ip))], new() { Trusted = true });
        return new(true, null, user, cred.MustChange);
    }

    public bool MustChangePassword(string userId) => _creds.Get(userId)?.MustChange ?? false;

    /// <summary>Hashes on the server, then writes credential + user record + audit in one transaction.</summary>
    public async Task<string?> SetPasswordAsync(Actor by, string userId, string password, bool mustChange)
    {
        var user = _store.Get("users", userId);
        if (user == null) return "User not found.";
        if (!by.IsSystem && by.Id != userId && !_store.PermsOf(by.Id).Contains("USER_ACCOUNTS_MANAGE")) return "You cannot set passwords for other people.";
        var problem = PasswordHasher.Problem(password ?? "", Json.Str(user["code"]));
        if (problem != null) return problem;
        var cred = PasswordHasher.Create(userId, password!, mustChange);
        user["passwordHash"] = cred.Hash; user["passwordSalt"] = cred.Salt; user["passwordIterations"] = cred.Iterations;
        user["passwordSetDate"] = NowIso(); user["mustChangePassword"] = mustChange;
        user["modifiedBy"] = by.Id; user["modifiedDate"] = NowIso();
        var writes = new List<ChangeIn>
        {
            new("users", userId, -1, user),
            new("audit", NewId("AUD"), 0, AuditRecord(by.Id, "PASSWORD_SET", "User", userId, by.Id == userId ? "Changed own password" : "Password set by " + by.Name)),
        };
        var st = _store.List("authState").FirstOrDefault(a => Json.Str(a["userId"]) == userId);
        if (st != null) { st["failures"] = 0; st["lockedUntil"] = ""; writes.Add(new("authState", Json.Str(st["id"]), -1, st)); }
        // a new password answers any open "forgot password" request of this person
        foreach (var q in _store.List("passwordResetRequests").Where(q => Json.Str(q["userId"]) == userId && Json.Str(q["status"]) == "OPEN"))
        {
            var done = (JsonObject)q.DeepClone();
            done["status"] = "DONE"; done["closedBy"] = by.Id; done["closedAt"] = NowIso();
            done["outcome"] = by.Id == userId ? "The person changed their own password" : "New temporary password issued by " + by.Name;
            writes.Add(new("passwordResetRequests", Json.Str(q["id"]), -1, done));
        }
        var r = await _store.ApplyAsync(by, writes, new() { Trusted = true, AllowCredentialImport = true });
        return r.Status == "ok" ? null : r.Message;
    }

    // ------------------------------------------------------------------ forgotten password

    /// <summary>
    /// "Forgot password" on the sign-in page. Nothing is reset automatically: the request is recorded and every account
    /// manager (USER_ACCOUNTS_MANAGE) is notified; they check the person and issue a new temporary password.
    /// The caller always gets the same answer, so the page cannot be used to find out which user names exist.
    /// A person can have one open request; repeats within 15 minutes are ignored.
    /// </summary>
    public async Task RequestPasswordResetAsync(string code, string note, string? ip)
    {
        var sys = Actor.System(ip);
        code = (code ?? "").Trim(); note = (note ?? "").Trim();
        if (note.Length > 300) note = note[..300];
        var user = code.Length == 0 ? null : _store.FindUserByCode(code);
        if (user == null || Json.Str(user["status"]) != "ACTIVE")
        {
            if (code.Length > 0)
                await _store.ApplyAsync(sys, [new("audit", NewId("AUD"), 0, AuditRecord("SYSTEM", "PASSWORD_RESET_REQUEST_IGNORED", "User", code[..Math.Min(60, code.Length)], "Forgot password for an unknown or inactive user name from " + ip))], new() { Trusted = true });
            return;
        }
        var uid = Json.Str(user["id"]);
        var open = _store.List("passwordResetRequests").FirstOrDefault(q => Json.Str(q["userId"]) == uid && Json.Str(q["status"]) == "OPEN");
        if (open != null && DateTime.TryParse(Json.Str(open["lastAskedAt"] ?? open["requestedAt"]), CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out var last)
            && DateTime.UtcNow - last < TimeSpan.FromMinutes(15)) return;

        var writes = new List<ChangeIn>();
        string rid;
        if (open != null)
        {
            var again = (JsonObject)open.DeepClone();
            rid = Json.Str(open["id"]);
            again["lastAskedAt"] = NowIso(); again["times"] = (int)(Json.Num(open["times"]) ?? 1) + 1;
            if (note.Length > 0) again["note"] = note;
            writes.Add(new("passwordResetRequests", rid, -1, again));
        }
        else
        {
            rid = NewId("PRR");
            writes.Add(new("passwordResetRequests", rid, 0, new JsonObject
            {
                ["id"] = rid, ["userId"] = uid, ["userCode"] = Json.Str(user["code"]), ["userName"] = Json.Str(user["name"]),
                ["requestedAt"] = NowIso(), ["lastAskedAt"] = NowIso(), ["times"] = 1, ["ip"] = ip, ["note"] = note, ["status"] = "OPEN",
            }));
        }
        var subject = "Password reset requested: " + Json.Str(user["name"]);
        var body = $"{Json.Str(user["name"])} ({Json.Str(user["code"])}) cannot sign in and asked for a new password from {ip}." +
                   (note.Length > 0 ? " Note: " + note : "") + " Check it is really them, then issue a temporary password in Administration › Users.";
        var admins = _store.List("users").Where(u => Json.Str(u["status"]) == "ACTIVE" && Json.Str(u["id"]) != uid && _store.PermsOf(Json.Str(u["id"])).Contains("USER_ACCOUNTS_MANAGE"))
                           .Select(u => Json.Str(u["id"])).ToList();
        foreach (var a in admins)
        {
            var nid = NewId("NTF");
            writes.Add(new("notifications", nid, 0, new JsonObject { ["id"] = nid, ["userId"] = a, ["subject"] = subject, ["body"] = body, ["ts"] = NowIso(), ["read"] = false, ["code"] = "PASSWORD_RESET_REQUEST", ["link"] = new JsonObject { ["m"] = "pwrequests", ["p"] = new JsonObject { ["id"] = rid } } }));
        }
        writes.Add(new("audit", NewId("AUD"), 0, AuditRecord(uid, "PASSWORD_RESET_REQUESTED", "User", uid, $"Forgot password from {ip}; {admins.Count} account manager(s) notified")));
        await _store.ApplyAsync(sys, writes, new() { Trusted = true });
        _log.LogInformation("Password reset requested for {Code}", Json.Str(user["code"]));
    }
}
