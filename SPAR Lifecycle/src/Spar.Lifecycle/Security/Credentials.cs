using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using Dapper;
using Microsoft.Data.SqlClient;
using Spar.Lifecycle.Data;

namespace Spar.Lifecycle.Security;

public sealed class Cred
{
    public required string UserId { get; init; }
    public required string Hash { get; init; }
    public required string Salt { get; init; }
    public int Iterations { get; init; }
    public bool MustChange { get; init; }
    public DateTime SetAt { get; init; }
}

/// <summary>PBKDF2-SHA256, 32-byte key, base64 – the same format the prototype used, so imported hashes still verify.</summary>
public static class PasswordHasher
{
    public const int Iterations = 310_000;

    public static Cred Create(string userId, string password, bool mustChange)
    {
        var salt = RandomNumberGenerator.GetBytes(16);
        var key = Rfc2898DeriveBytes.Pbkdf2(Encoding.UTF8.GetBytes(password), salt, Iterations, HashAlgorithmName.SHA256, 32);
        return new Cred { UserId = userId, Hash = Convert.ToBase64String(key), Salt = Convert.ToBase64String(salt), Iterations = Iterations, MustChange = mustChange, SetAt = DateTime.UtcNow };
    }

    public static bool Verify(string password, Cred c)
    {
        try
        {
            var salt = Convert.FromBase64String(c.Salt);
            var expected = Convert.FromBase64String(c.Hash);
            var key = Rfc2898DeriveBytes.Pbkdf2(Encoding.UTF8.GetBytes(password), salt, Math.Max(1, c.Iterations), HashAlgorithmName.SHA256, expected.Length);
            return CryptographicOperations.FixedTimeEquals(key, expected);
        }
        catch (FormatException) { return false; }
    }

    /// <summary>Same rules as the application's passwordProblem().</summary>
    public static string? Problem(string pw, string userCode)
    {
        if (pw.Length < 10) return "Use at least 10 characters.";
        if (!pw.Any(char.IsLetter) || !pw.Any(char.IsDigit)) return "Use letters and numbers.";
        var part = (userCode ?? "").Split('.')[0].ToLowerInvariant();
        if (part.Length > 0 && pw.ToLowerInvariant().Contains(part)) return "Do not include your user name.";
        if (pw.Length > 200) return "The password is too long.";
        return null;
    }
}

/// <summary>Password hashes live only in dbo.Credentials – never in the records sent to browsers.</summary>
public sealed class CredentialStore
{
    private readonly ConcurrentDictionary<string, Cred> _all = new(StringComparer.Ordinal);
    private readonly Db _db;
    public CredentialStore(Db db) => _db = db;

    public async Task LoadAsync()
    {
        await using var c = await _db.OpenAsync();
        foreach (var r in await c.QueryAsync<Cred>("SELECT UserId,Hash,Salt,Iterations,MustChange,SetAt FROM dbo.Credentials"))
            _all[r.UserId] = r;
    }

    public Cred? Get(string userId) => _all.TryGetValue(userId, out var c) ? c : null;

    /// <summary>Re-reads one person's password row (it may have been reset in the SPAR Server Manager). Falls back to the cached row.</summary>
    public async Task<Cred?> RefreshAsync(string userId)
    {
        try
        {
            await using var c = await _db.OpenAsync();
            var r = await c.QuerySingleOrDefaultAsync<Cred>("SELECT UserId,Hash,Salt,Iterations,MustChange,SetAt FROM dbo.Credentials WHERE UserId=@userId", new { userId });
            if (r != null && (Get(userId) is not { } old || r.SetAt > old.SetAt || r.Hash != old.Hash)) _all[userId] = r;
        }
        catch (SqlException) { /* database busy: use what is cached */ }
        return Get(userId);
    }
    public bool Has(string userId) => _all.ContainsKey(userId);

    public static Task WriteAsync(SqlConnection c, SqlTransaction? tx, Cred r) => c.ExecuteAsync("""
        UPDATE dbo.Credentials SET Hash=@Hash,Salt=@Salt,Iterations=@Iterations,MustChange=@MustChange,SetAt=@SetAt WHERE UserId=@UserId;
        IF @@ROWCOUNT=0 INSERT dbo.Credentials(UserId,Hash,Salt,Iterations,MustChange,SetAt) VALUES(@UserId,@Hash,@Salt,@Iterations,@MustChange,@SetAt);
        """, r, tx);

    /// <summary>Call only after the transaction that wrote the row has committed.</summary>
    public void Remember(Cred r) => _all[r.UserId] = r;
}
