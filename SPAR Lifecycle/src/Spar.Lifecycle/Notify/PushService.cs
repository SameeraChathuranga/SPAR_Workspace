using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Dapper;
using Microsoft.AspNetCore.DataProtection;
using Spar.Lifecycle.Data;

namespace Spar.Lifecycle.Notify;

/// <summary>
/// Phone notifications (Web Push) for the corporate system: the devices people turned them on for (dbo.PushDevices, never
/// sent to browsers) and delivery of every new in-app notification to those devices (called by NotificationService once the
/// notification is saved).
/// </summary>
public sealed class PushService
{
    // the server only posts to the browsers' own push services, never to an address a client makes up
    private static readonly string[] Hosts = ["fcm.googleapis.com", "android.googleapis.com", "push.apple.com", "push.services.mozilla.com", "notify.windows.com"];
    private readonly Db _db;
    private readonly RecordStore _store;
    private readonly ILogger<PushService> _log;
    public WebPush Push { get; }

    public PushService(Db db, RecordStore store, IDataProtectionProvider dp, IWebHostEnvironment env, IConfiguration cfg, ILogger<PushService> log)
    {
        _db = db; _store = store; _log = log;
        Push = new WebPush(Path.Combine(env.ContentRootPath, "App_Data", "webpush-keys.json"), dp, cfg["Push:Subject"] is { Length: > 0 } s ? s : "https://sparsl.com");
    }

    public static bool ValidEndpoint(string endpoint) =>
        Uri.TryCreate(endpoint, UriKind.Absolute, out var u) && u.Scheme == "https" && endpoint.Length <= 1000 && Hosts.Any(h => u.Host == h || u.Host.EndsWith("." + h, StringComparison.OrdinalIgnoreCase));
    private static byte[] Hash(string endpoint) => SHA256.HashData(Encoding.UTF8.GetBytes(endpoint));

    public async Task SaveDeviceAsync(string userId, string endpoint, string p256dh, string auth, string device)
    {
        await using var c = await _db.OpenAsync();
        await c.ExecuteAsync("""
            MERGE dbo.PushDevices AS t USING (SELECT @h AS EndpointHash) AS s ON t.EndpointHash = s.EndpointHash
            WHEN MATCHED THEN UPDATE SET UserId=@userId, P256dh=@p256dh, Auth=@auth, Device=@device, Failures=0
            WHEN NOT MATCHED THEN INSERT(UserId,Endpoint,EndpointHash,P256dh,Auth,Device,CreatedAt) VALUES(@userId,@endpoint,@h,@p256dh,@auth,@device,SYSUTCDATETIME());
            """, new { h = Hash(endpoint), userId, endpoint, p256dh, auth, device = device.Length > 200 ? device[..200] : device });
    }
    public async Task RemoveDeviceAsync(string userId, string endpoint)
    {
        await using var c = await _db.OpenAsync();
        await c.ExecuteAsync("DELETE dbo.PushDevices WHERE EndpointHash=@h AND UserId=@userId", new { h = Hash(endpoint), userId });
    }
    public async Task<int> DeviceCountAsync(string userId)
    {
        await using var c = await _db.OpenAsync();
        return await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM dbo.PushDevices WHERE UserId=@userId", new { userId });
    }

    /// <summary>Sends one notification to every device of the person. Never throws: phone notifications are best effort.</summary>
    public async Task SendToUserAsync(string userId, string title, string body, JsonNode? link, string tag, CancellationToken ct = default)
    {
        try
        {
            await using var c = await _db.OpenAsync();
            var devices = (await c.QueryAsync<(int Id, string Endpoint, string P256dh, string Auth, int Failures)>("SELECT Id,Endpoint,P256dh,Auth,Failures FROM dbo.PushDevices WHERE UserId=@userId", new { userId })).ToList();
            if (devices.Count == 0) return;
            var unread = _store.List("notifications").Count(n => Json.Str(n["userId"]) == userId && !Json.Bool(n["read"]));
            // the app opens the screen named in the notification (module and parameters) when the message is tapped
            var url = link is JsonObject l && Json.Str(l["m"]) is { Length: > 0 } ? "index.html#go=" + Uri.EscapeDataString(l.ToJsonString()) : "index.html#go=" + Uri.EscapeDataString("{\"m\":\"notifications\"}");
            var payload = new { title = Clip(title, 120), body = Clip(body, 180), url, tag, badge = unread };
            foreach (var d in devices)
            {
                try
                {
                    var st = await Push.SendAsync(d.Endpoint, d.P256dh, d.Auth, payload, ct);
                    if (st is HttpStatusCode.NotFound or HttpStatusCode.Gone) await c.ExecuteAsync("DELETE dbo.PushDevices WHERE Id=@Id", new { d.Id });
                    else if ((int)st is >= 200 and < 300) await c.ExecuteAsync("UPDATE dbo.PushDevices SET LastOkAt=SYSUTCDATETIME(),Failures=0 WHERE Id=@Id", new { d.Id });
                    else await Fail(c, d.Id, d.Failures, "push service answered " + (int)st);
                }
                catch (Exception e) when (e is HttpRequestException or TaskCanceledException or CryptographicException or ArgumentException or FormatException) { await Fail(c, d.Id, d.Failures, e.Message); }
            }
        }
        catch (Exception e) when (e is not OperationCanceledException) { _log.LogWarning("Phone notification for {User} failed: {E}", userId, e.Message); }
    }
    private async Task Fail(Microsoft.Data.SqlClient.SqlConnection c, int id, int failures, string why)
    {
        _log.LogWarning("Phone notification to device {Id} failed: {Why}", id, why);
        if (failures >= 9) await c.ExecuteAsync("DELETE dbo.PushDevices WHERE Id=@id", new { id });
        else await c.ExecuteAsync("UPDATE dbo.PushDevices SET Failures=Failures+1 WHERE Id=@id", new { id });
    }
    private static string Clip(string s, int n) { s = (s ?? "").Trim(); return s.Length > n ? s[..(n - 1)] + "…" : s; }
}
