using System.Net;
using System.Security.Cryptography;
using System.Text;
using Dapper;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.Data.SqlClient;

namespace Spar.Helpdesk.Data;

/// <summary>Phone notifications: devices that allowed them, the send queue and delivery (see WebPush).</summary>
public sealed class PushService
{
    /// <summary>Released when something is queued so the worker sends at once instead of waiting for its next round.</summary>
    public static readonly SemaphoreSlim Wake = new(0);
    // the server only ever posts to the browsers' own push services (never to an address a client makes up)
    private static readonly string[] Hosts = ["fcm.googleapis.com", "android.googleapis.com", "push.apple.com", "push.services.mozilla.com", "notify.windows.com"];
    private readonly Db _db;
    private readonly ILogger<PushService> _log;
    public WebPush Push { get; }

    public PushService(Db db, IDataProtectionProvider dp, IWebHostEnvironment env, IConfiguration cfg, ILogger<PushService> log)
    {
        _db = db; _log = log;
        Push = new WebPush(Path.Combine(env.ContentRootPath, "App_Data", "webpush-keys.json"), dp, cfg["Push:Subject"] is { Length: > 0 } s ? s : "https://sparsl.com");
    }

    public static bool ValidEndpoint(string endpoint) =>
        Uri.TryCreate(endpoint, UriKind.Absolute, out var u) && u.Scheme == "https" && endpoint.Length <= 1000 && Hosts.Any(h => u.Host == h || u.Host.EndsWith("." + h, StringComparison.OrdinalIgnoreCase));
    private static byte[] Hash(string endpoint) => SHA256.HashData(Encoding.UTF8.GetBytes(endpoint));

    public async Task SaveDeviceAsync(int userId, string endpoint, string p256dh, string auth, string device)
    {
        await using var c = await _db.OpenAsync();
        // a phone used by another person before: it now belongs to whoever turned notifications on last
        await c.ExecuteAsync("""
            MERGE hd.PushDevices AS t USING (SELECT @h AS EndpointHash) AS s ON t.EndpointHash = s.EndpointHash
            WHEN MATCHED THEN UPDATE SET UserId=@userId, P256dh=@p256dh, Auth=@auth, Device=@device, Failures=0
            WHEN NOT MATCHED THEN INSERT(UserId,Endpoint,EndpointHash,P256dh,Auth,Device,CreatedAt) VALUES(@userId,@endpoint,@h,@p256dh,@auth,@device,SYSUTCDATETIME());
            """, new { h = Hash(endpoint), userId, endpoint, p256dh, auth, device = U.Clip(device, 200) });
    }
    public async Task RemoveDeviceAsync(int userId, string endpoint)
    {
        await using var c = await _db.OpenAsync();
        await c.ExecuteAsync("DELETE hd.PushDevices WHERE EndpointHash=@h AND UserId=@userId", new { h = Hash(endpoint), userId });
    }
    public async Task<int> DeviceCountAsync(int userId)
    {
        await using var c = await _db.OpenAsync();
        return await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.PushDevices WHERE UserId=@userId", new { userId });
    }

    /// <summary>Queues a phone notification inside the caller's transaction (sent after commit).</summary>
    public static Task QueueAsync(SqlConnection c, SqlTransaction? tx, int userId, string title, string? body, string? url) =>
        c.ExecuteAsync("IF EXISTS (SELECT 1 FROM hd.PushDevices WHERE UserId=@userId) INSERT hd.PushQueue(UserId,Title,Body,Url,CreatedAt) VALUES(@userId,@title,@body,@url,SYSUTCDATETIME())",
            new { userId, title = U.Clip(title, 200), body = U.Clip(body, 400), url = U.Clip(url, 400) }, tx);

    /// <summary>Background worker: sends what is queued; forgets devices the push service no longer knows.</summary>
    public async Task SendQueuedAsync(CancellationToken ct)
    {
        await using var c = await _db.OpenAsync();
        var rows = (await c.QueryAsync<(long Id, int UserId, string Title, string? Body, string? Url)>("SELECT TOP 50 Id,UserId,Title,Body,Url FROM hd.PushQueue WHERE SentAt IS NULL ORDER BY Id")).ToList();
        if (rows.Count == 0) return;
        foreach (var m in rows)
        {
            await c.ExecuteAsync("UPDATE hd.PushQueue SET SentAt=SYSUTCDATETIME() WHERE Id=@Id", new { m.Id });
            var unread = await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.Notifications WHERE UserId=@UserId AND ReadAt IS NULL", new { m.UserId });
            var devices = await c.QueryAsync<(int Id, string Endpoint, string P256dh, string Auth, int Failures)>("SELECT Id,Endpoint,P256dh,Auth,Failures FROM hd.PushDevices WHERE UserId=@UserId", new { m.UserId });
            foreach (var d in devices)
            {
                try
                {
                    var st = await Push.SendAsync(d.Endpoint, d.P256dh, d.Auth, new { title = m.Title, body = m.Body ?? "", url = m.Url ?? "/", tag = "hd-" + m.Id, badge = unread }, ct);
                    if (st is HttpStatusCode.NotFound or HttpStatusCode.Gone) await c.ExecuteAsync("DELETE hd.PushDevices WHERE Id=@Id", new { d.Id });
                    else if ((int)st is >= 200 and < 300) await c.ExecuteAsync("UPDATE hd.PushDevices SET LastOkAt=SYSUTCDATETIME(),Failures=0 WHERE Id=@Id", new { d.Id });
                    else await Fail(c, d.Id, d.Failures, "push service answered " + (int)st);
                }
                catch (Exception e) when (e is HttpRequestException or TaskCanceledException or CryptographicException or ArgumentException or FormatException) { await Fail(c, d.Id, d.Failures, e.Message); }
            }
        }
        await c.ExecuteAsync("DELETE hd.PushQueue WHERE SentAt < DATEADD(DAY,-7,SYSUTCDATETIME())");
    }
    private async Task Fail(SqlConnection c, int id, int failures, string why)
    {
        _log.LogWarning("Phone notification to device {Id} failed: {Why}", id, why);
        if (failures >= 9) await c.ExecuteAsync("DELETE hd.PushDevices WHERE Id=@id", new { id });
        else await c.ExecuteAsync("UPDATE hd.PushDevices SET Failures=Failures+1 WHERE Id=@id", new { id });
    }
}
