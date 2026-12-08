using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using Dapper;

namespace Spar.Helpdesk.Data;

/// <summary>
/// Sign-in for the Partner Portal – completely separate from the corporate system: own users, own HttpOnly cookie,
/// PBKDF2-SHA256 passwords, lockout, e-mail code on new devices for privileged / partner roles, invitation and reset links.
/// </summary>
public sealed class Auth
{
    public static string Cookie = "spar_hd_sid";
    public const string DeviceCookie = "spar_hd_dev";
    private readonly Db _db;
    private readonly Settings _settings;
    private readonly IConfiguration _cfg;
    private readonly ConcurrentDictionary<string, (Actor A, DateTime Seen)> _cache = new();

    public Auth(Db db, Settings settings, IConfiguration cfg) { _db = db; _settings = settings; _cfg = cfg; }

    // ------------------------------------------------------------------ passwords
    public const int Iter = 310_000;
    public static (string Hash, string Salt) HashPw(string pw)
    {
        var salt = RandomNumberGenerator.GetBytes(16);
        return (Convert.ToBase64String(Rfc2898DeriveBytes.Pbkdf2(Encoding.UTF8.GetBytes(pw), salt, Iter, HashAlgorithmName.SHA256, 32)), Convert.ToBase64String(salt));
    }
    public static bool VerifyPw(string pw, string? hash, string? salt, int? iter)
    {
        if (string.IsNullOrEmpty(hash) || string.IsNullOrEmpty(salt)) return false;
        try
        {
            var exp = Convert.FromBase64String(hash);
            var key = Rfc2898DeriveBytes.Pbkdf2(Encoding.UTF8.GetBytes(pw), Convert.FromBase64String(salt), Math.Max(1, iter ?? Iter), HashAlgorithmName.SHA256, exp.Length);
            return CryptographicOperations.FixedTimeEquals(key, exp);
        }
        catch (FormatException) { return false; }
    }
    public static string? PasswordProblem(string pw, string userName)
    {
        if (pw.Length < 10) return "Use at least 10 characters.";
        if (pw.Length > 200) return "The password is too long.";
        if (!pw.Any(char.IsLetter) || !pw.Any(char.IsDigit)) return "Use letters and numbers.";
        var part = (userName ?? "").Split('.', '@')[0].ToLowerInvariant();
        if (part.Length > 2 && pw.ToLowerInvariant().Contains(part)) return "Do not include your user name.";
        if (Common.Contains(pw.ToLowerInvariant())) return "This password is too common. Choose another one.";
        return null;
    }
    private static readonly HashSet<string> Common = new() { "password123", "password1234", "qwerty12345", "1234567890a", "spar123456", "savemor123", "welcome123", "admin12345", "abcd123456", "letmein1234" };

    // ------------------------------------------------------------------ sessions
    public async Task<string> CreateSessionAsync(int userId, string? ip, string? ua)
    {
        var token = U.Token(); var now = U.Now;
        await using var c = await _db.OpenAsync();
        await c.ExecuteAsync("INSERT hd.Sessions(TokenHash,UserId,CreatedAt,ExpiresAt,LastSeenAt,Ip,UserAgent) VALUES(@h,@u,@n,@e,@n,@ip,@ua); UPDATE hd.Users SET LastSignIn=@n,FailedCount=0,LockedUntil=NULL WHERE Id=@u",
            new { h = U.Sha(token), u = userId, n = now, e = now.AddHours(_cfg.GetValue("Auth:MaxSessionHours", 12)), ip, ua = ua?[..Math.Min(300, ua.Length)] });
        return token;
    }

    public async Task<Actor?> ResolveAsync(HttpContext ctx)
    {
        if (!ctx.Request.Cookies.TryGetValue(Cookie, out var token) || string.IsNullOrEmpty(token)) return null;
        var h = U.Sha(token);
        if (_cache.TryGetValue(h, out var hit) && U.Now - hit.Seen < TimeSpan.FromSeconds(30)) return hit.A with { Ip = U.Ip(ctx) };
        await using var c = await _db.OpenAsync();
        var row = await c.QuerySingleOrDefaultAsync<(int UserId, DateTime ExpiresAt, DateTime LastSeenAt, int OrgId, string OrgType, string Role, string Name, string UserName, string? Email, string Status, string OrgStatus)>("""
            SELECT s.UserId,s.ExpiresAt,s.LastSeenAt,u.OrgId,o.Type,u.Role,u.Name,u.UserName,u.Email,u.Status,o.Status
            FROM hd.Sessions s JOIN hd.Users u ON u.Id=s.UserId JOIN hd.Organisations o ON o.Id=u.OrgId WHERE s.TokenHash=@h
            """, new { h });
        var now = U.Now;
        if (row.UserId == 0 || now > row.ExpiresAt || now - row.LastSeenAt > TimeSpan.FromMinutes(_cfg.GetValue("Auth:IdleTimeoutMinutes", 480)) || row.Status != "ACTIVE" || row.OrgStatus != "ACTIVE")
        {
            if (row.UserId != 0) await c.ExecuteAsync("DELETE hd.Sessions WHERE TokenHash=@h", new { h });
            _cache.TryRemove(h, out _);
            return null;
        }
        if (now - row.LastSeenAt > TimeSpan.FromMinutes(2)) await c.ExecuteAsync("UPDATE hd.Sessions SET LastSeenAt=@now WHERE TokenHash=@h", new { now, h });
        var a = new Actor(row.UserId, row.OrgId, row.OrgType, row.Role, row.Name, row.UserName, row.Email, U.Ip(ctx));
        _cache[h] = (a, now);
        return a;
    }

    public async Task SignOutAsync(HttpContext ctx)
    {
        if (!ctx.Request.Cookies.TryGetValue(Cookie, out var token)) return;
        var h = U.Sha(token); _cache.TryRemove(h, out _);
        await using var c = await _db.OpenAsync();
        await c.ExecuteAsync("DELETE hd.Sessions WHERE TokenHash=@h OR ExpiresAt<SYSUTCDATETIME()", new { h });
    }

    public async Task EndSessionsAsync(int userId, string? keepToken = null)
    {
        var keep = keepToken == null ? "" : U.Sha(keepToken);
        foreach (var kv in _cache.Where(kv => kv.Value.A.Id == userId && kv.Key != keep)) _cache.TryRemove(kv.Key, out _);
        await using var c = await _db.OpenAsync();
        await c.ExecuteAsync("DELETE hd.Sessions WHERE UserId=@userId AND TokenHash<>@keep", new { userId, keep });
    }
    public void Forget(int userId) { foreach (var kv in _cache.Where(kv => kv.Value.A.Id == userId)) _cache.TryRemove(kv.Key, out _); }

    // ------------------------------------------------------------------ sign-in
    public sealed record LoginResult(int Status, string? Error, int UserId = 0, bool MustChange = false, string? MfaTicket = null, bool Mfa = false);

    public async Task<LoginResult> LoginAsync(string login, string password, HttpContext ctx)
    {
        login = (login ?? "").Trim();
        await using var c = await _db.OpenAsync();
        var u = await c.QuerySingleOrDefaultAsync<(int Id, string UserName, string? Email, string Role, string Status, string? PasswordHash, string? PasswordSalt, int? PasswordIter, bool MustChange, int FailedCount, DateTime? LockedUntil, string OrgStatus)>("""
            SELECT u.Id,u.UserName,u.Email,u.Role,u.Status,u.PasswordHash,u.PasswordSalt,u.PasswordIter,u.MustChange,u.FailedCount,u.LockedUntil,o.Status
            FROM hd.Users u JOIN hd.Organisations o ON o.Id=u.OrgId WHERE u.UserName=@login OR (u.Email=@login AND @login LIKE '%@%')
            """, new { login });
        if (u.Id == 0)
        {
            await Notify.Audit(c, null, null, U.Ip(ctx), "SIGN_IN_FAILED", "User", U.Clip(login, 40), "Unknown user name");
            return new(401, "The user name or password is not correct.");
        }
        if (u.LockedUntil is { } until && until > U.Now) return new(423, $"Too many attempts. Try again after {U.Local(until):HH:mm}.");
        if (u.Status != "ACTIVE" || u.OrgStatus != "ACTIVE" || !VerifyPw(password ?? "", u.PasswordHash, u.PasswordSalt, u.PasswordIter))
        {
            var failed = u.FailedCount + 1; var max = _cfg.GetValue("Auth:MaxFailedAttempts", 5);
            await c.ExecuteAsync("UPDATE hd.Users SET FailedCount=@failed, LockedUntil=CASE WHEN @failed>=@max THEN DATEADD(MINUTE,@lock,SYSUTCDATETIME()) ELSE LockedUntil END WHERE Id=@Id",
                new { u.Id, failed, max, @lock = _cfg.GetValue("Auth:LockoutMinutes", 15) });
            await Notify.Audit(c, null, u.Id, U.Ip(ctx), failed >= max ? "ACCOUNT_LOCKED" : "SIGN_IN_FAILED", "User", u.Id, u.Status != "ACTIVE" ? "Account not active" : $"Wrong password ({failed})");
            return new(401, "The user name or password is not correct.");
        }
        // a new device of a privileged / partner user confirms with an e-mail code (when e-mail is set up)
        if (Roles.NeedsMfa(u.Role) && _settings.GeneralBool("mfa") && _settings.MailReady && !string.IsNullOrWhiteSpace(u.Email) && !await TrustedDeviceAsync(ctx, u.Id))
        {
            var ticket = U.Token(); var code = RandomNumberGenerator.GetInt32(100000, 1000000).ToString();
            await c.ExecuteAsync("DELETE hd.MfaCodes WHERE UserId=@Id OR ExpiresAt<SYSUTCDATETIME(); INSERT hd.MfaCodes(Ticket,UserId,CodeHash,ExpiresAt) VALUES(@t,@Id,@ch,DATEADD(MINUTE,10,SYSUTCDATETIME()))",
                new { u.Id, t = U.Sha(ticket), ch = U.Sha(ticket + code) });
            await _mailer!.QueueMailAsync(c, null, u.Email!, "Your sign-in code: " + code, $"Your code to sign in to the SaveMor Partner Portal is {code}. It is valid for 10 minutes.\nIf you did not try to sign in, tell SPAR IT at once.", null);
            return new(200, null, u.Id, u.MustChange, ticket, true);
        }
        await Notify.Audit(c, null, u.Id, U.Ip(ctx), "SIGN_IN", "User", u.Id, "Signed in");
        return new(200, null, u.Id, u.MustChange);
    }
    private Notify? _mailer;
    public void UseNotify(Notify n) => _mailer = n;

    public async Task<LoginResult> VerifyMfaAsync(string ticket, string code, bool trust, HttpContext ctx)
    {
        await using var c = await _db.OpenAsync();
        var t = U.Sha(ticket ?? "");
        var row = await c.QuerySingleOrDefaultAsync<(int UserId, string CodeHash, DateTime ExpiresAt, int Attempts)>("SELECT UserId,CodeHash,ExpiresAt,Attempts FROM hd.MfaCodes WHERE Ticket=@t", new { t });
        if (row.UserId == 0 || row.ExpiresAt < U.Now || row.Attempts >= 5) return new(401, "The code has expired. Sign in again.");
        if (!CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(row.CodeHash), Encoding.ASCII.GetBytes(U.Sha(ticket + (code ?? "").Trim()))))
        {
            await c.ExecuteAsync("UPDATE hd.MfaCodes SET Attempts=Attempts+1 WHERE Ticket=@t", new { t });
            return new(401, "The code is not correct.");
        }
        await c.ExecuteAsync("DELETE hd.MfaCodes WHERE Ticket=@t", new { t });
        if (trust)
        {
            var dev = U.Token();
            await c.ExecuteAsync("INSERT hd.TrustedDevices(TokenHash,UserId,ExpiresAt) VALUES(@h,@u,DATEADD(DAY,30,SYSUTCDATETIME()))", new { h = U.Sha(dev), u = row.UserId });
            ctx.Response.Cookies.Append(DeviceCookie, dev, new CookieOptions { HttpOnly = true, Secure = ctx.Request.IsHttps, SameSite = SameSiteMode.Strict, Expires = DateTimeOffset.UtcNow.AddDays(30), IsEssential = true });
        }
        var must = await c.ExecuteScalarAsync<bool>("SELECT MustChange FROM hd.Users WHERE Id=@u", new { u = row.UserId });
        await Notify.Audit(c, null, row.UserId, U.Ip(ctx), "SIGN_IN", "User", row.UserId, "Signed in with e-mail code" + (trust ? " (device remembered 30 days)" : ""));
        return new(200, null, row.UserId, must);
    }

    private async Task<bool> TrustedDeviceAsync(HttpContext ctx, int userId)
    {
        if (!ctx.Request.Cookies.TryGetValue(DeviceCookie, out var dev) || string.IsNullOrEmpty(dev)) return false;
        await using var c = await _db.OpenAsync();
        return await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.TrustedDevices WHERE TokenHash=@h AND UserId=@userId AND ExpiresAt>SYSUTCDATETIME()", new { h = U.Sha(dev), userId }) > 0;
    }

    // ------------------------------------------------------------------ invitation / reset links
    /// <summary>Creates a one-time link token (invite 72 h, reset 60 min). Returns the plain token for the link.</summary>
    public static async Task<string> IssueLinkAsync(Microsoft.Data.SqlClient.SqlConnection c, Microsoft.Data.SqlClient.SqlTransaction? tx, int userId, string kind)
    {
        var token = U.Token();
        await c.ExecuteAsync("UPDATE hd.Users SET TokenHash=@h,TokenKind=@kind,TokenExpires=@exp WHERE Id=@userId",
            new { h = U.Sha(token), kind, exp = U.Now.Add(kind == "INVITE" ? TimeSpan.FromHours(72) : TimeSpan.FromMinutes(60)), userId }, tx);
        return token;
    }

    public async Task<(int Status, string? Error, int UserId)> UseLinkAsync(string token, string password, HttpContext ctx)
    {
        await using var c = await _db.OpenAsync();
        var u = await c.QuerySingleOrDefaultAsync<(int Id, string UserName, string? TokenKind, DateTime? TokenExpires, string Status)>("SELECT Id,UserName,TokenKind,TokenExpires,Status FROM hd.Users WHERE TokenHash=@h", new { h = U.Sha(token ?? "") });
        if (u.Id == 0 || u.TokenExpires < U.Now || u.Status is "INACTIVE" or "SUSPENDED") return (400, "This link has expired or was already used. Ask for a new one.", 0);
        var problem = PasswordProblem(password ?? "", u.UserName); if (problem != null) return (400, problem, 0);
        var (hash, salt) = HashPw(password!);
        await c.ExecuteAsync("UPDATE hd.Users SET PasswordHash=@hash,PasswordSalt=@salt,PasswordIter=@Iter,PasswordSetAt=SYSUTCDATETIME(),MustChange=0,TokenHash=NULL,TokenKind=NULL,TokenExpires=NULL,Status='ACTIVE',FailedCount=0,LockedUntil=NULL WHERE Id=@Id",
            new { hash, salt, Iter, u.Id });
        await Notify.Audit(c, null, u.Id, U.Ip(ctx), u.TokenKind == "INVITE" ? "INVITE_ACCEPTED" : "PASSWORD_RESET", "User", u.Id, "Password set from e-mail link");
        await EndSessionsAsync(u.Id);
        return (200, null, u.Id);
    }

    public async Task<string?> SetPasswordAsync(int userId, string current, string password, string? keepToken)
    {
        await using var c = await _db.OpenAsync();
        var u = await c.QuerySingleAsync<(string UserName, string? PasswordHash, string? PasswordSalt, int? PasswordIter)>("SELECT UserName,PasswordHash,PasswordSalt,PasswordIter FROM hd.Users WHERE Id=@userId", new { userId });
        if (!VerifyPw(current ?? "", u.PasswordHash, u.PasswordSalt, u.PasswordIter)) return "The current password is not correct.";
        if (string.Equals(current, password, StringComparison.Ordinal)) return "Choose a password different from the current one.";
        var problem = PasswordProblem(password ?? "", u.UserName); if (problem != null) return problem;
        var (hash, salt) = HashPw(password!);
        await c.ExecuteAsync("UPDATE hd.Users SET PasswordHash=@hash,PasswordSalt=@salt,PasswordIter=@Iter,PasswordSetAt=SYSUTCDATETIME(),MustChange=0 WHERE Id=@userId", new { hash, salt, Iter, userId });
        await Notify.Audit(c, null, userId, null, "PASSWORD_CHANGED", "User", userId, "Changed own password");
        await EndSessionsAsync(userId, keepToken);
        return null;
    }
}
