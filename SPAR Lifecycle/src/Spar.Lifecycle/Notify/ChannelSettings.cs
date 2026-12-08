using System.Text.Json;
using System.Text.Json.Nodes;
using Dapper;
using Microsoft.AspNetCore.DataProtection;
using Spar.Lifecycle.Data;

namespace Spar.Lifecycle.Notify;

/// <summary>E-mail, SMS and WhatsApp settings. Kept only on the server (dbo.SystemInfo); passwords, API keys and tokens
/// are encrypted with ASP.NET Core Data Protection (keys protected by Windows DPAPI) and are never sent to browsers.</summary>
public sealed class ChannelSettings
{
    public EmailSettings Email { get; set; } = new();
    public SmsSettings Sms { get; set; } = new();
    public WhatsAppSettings WhatsApp { get; set; } = new();
    /// <summary>Address put in messages so people can open the system, e.g. https://elm.spar.lk</summary>
    public string PublicUrl { get; set; } = "";
    /// <summary>When a user has not set up personal notification settings, e-mail them at the address on their employee profile.</summary>
    public bool UseProfileEmail { get; set; } = true;
    /// <summary>Which channels each event uses: event code (or "*" for any other event) → EMAIL / SMS / WHATSAPP.</summary>
    public Dictionary<string, List<string>> Rules { get; set; } = new() { ["*"] = ["EMAIL"] };

    public sealed class EmailSettings
    {
        public bool Enabled { get; set; }
        public string Host { get; set; } = "smtp.office365.com";
        public int Port { get; set; } = 587;
        public bool UseTls { get; set; } = true;
        public string User { get; set; } = "";
        public string Password { get; set; } = "";       // secret
        public string FromAddress { get; set; } = "";
        public string FromName { get; set; } = "SPAR Central";
    }
    public sealed class SmsSettings
    {
        public bool Enabled { get; set; }
        public string Provider { get; set; } = "";
        public string Method { get; set; } = "GET";        // GET or POST
        /// <summary>URL with placeholders {to} {message} {from} {apiKey}</summary>
        public string Url { get; set; } = "";
        public string Body { get; set; } = "";             // POST body with the same placeholders
        public string ContentType { get; set; } = "application/json";
        public string Headers { get; set; } = "";          // one "Name: value" per line, placeholders allowed
        public string ApiKey { get; set; } = "";           // secret
        public string SenderId { get; set; } = "SPAR";
        public string NumberFormat { get; set; } = "94";   // "94" = 947XXXXXXXX, "0" = 07XXXXXXXX, "+94" = +947XXXXXXXX
        public string SuccessContains { get; set; } = "";
    }
    public sealed class WhatsAppSettings
    {
        public bool Enabled { get; set; }
        public string Mode { get; set; } = "Meta";         // Meta (WhatsApp Cloud API) or Generic (provider HTTP API)
        public string ApiVersion { get; set; } = "v21.0";
        public string PhoneNumberId { get; set; } = "";
        public string AccessToken { get; set; } = "";      // secret
        public string TemplateName { get; set; } = "spar_notification";
        public string TemplateLanguage { get; set; } = "en";
        public string Url { get; set; } = "";              // Generic mode, placeholders as SMS
        public string Body { get; set; } = "";
        public string Headers { get; set; } = "";
    }

    public static readonly string[] SecretPaths = ["Email.Password", "Sms.ApiKey", "WhatsApp.AccessToken"];
}

public sealed class ChannelSettingsStore
{
    private const string Key = "NotifyChannels";
    private readonly Db _db;
    private readonly IDataProtector _protector;
    private ChannelSettings? _cache;
    private static readonly JsonSerializerOptions J = new(JsonSerializerDefaults.Web) { WriteIndented = false };

    public ChannelSettingsStore(Db db, IDataProtectionProvider dp) { _db = db; _protector = dp.CreateProtector("SPAR.NotifyChannels.v1"); }

    public async Task<ChannelSettings> GetAsync()
    {
        if (_cache != null) return _cache;
        await using var c = await _db.OpenAsync();
        var raw = await c.ExecuteScalarAsync<string?>("SELECT V FROM dbo.SystemInfo WHERE K=@k", new { k = Key });
        var s = raw == null ? new ChannelSettings() : JsonSerializer.Deserialize<ChannelSettings>(raw, J) ?? new ChannelSettings();
        s.Email.Password = Unprotect(s.Email.Password); s.Sms.ApiKey = Unprotect(s.Sms.ApiKey); s.WhatsApp.AccessToken = Unprotect(s.WhatsApp.AccessToken);
        return _cache = s;
    }

    public async Task SaveAsync(ChannelSettings s)
    {
        var copy = JsonSerializer.Deserialize<ChannelSettings>(JsonSerializer.Serialize(s, J), J)!;
        copy.Email.Password = Protect(copy.Email.Password); copy.Sms.ApiKey = Protect(copy.Sms.ApiKey); copy.WhatsApp.AccessToken = Protect(copy.WhatsApp.AccessToken);
        await using var c = await _db.OpenAsync();
        await c.ExecuteAsync("UPDATE dbo.SystemInfo SET V=@v WHERE K=@k; IF @@ROWCOUNT=0 INSERT dbo.SystemInfo(K,V) VALUES(@k,@v)", new { k = Key, v = JsonSerializer.Serialize(copy, J) });
        _cache = s;
    }

    /// <summary>What the browser may see: secrets replaced by "set"/"not set".</summary>
    public static JsonObject ForBrowser(ChannelSettings s)
    {
        var o = JsonSerializer.SerializeToNode(s, J)!.AsObject();
        o["email"]!["password"] = s.Email.Password.Length > 0 ? "(saved)" : "";
        o["sms"]!["apiKey"] = s.Sms.ApiKey.Length > 0 ? "(saved)" : "";
        o["whatsApp"]!["accessToken"] = s.WhatsApp.AccessToken.Length > 0 ? "(saved)" : "";
        return o;
    }

    /// <summary>Applies an update from the browser; "(saved)" keeps the stored secret.</summary>
    public static ChannelSettings Merge(ChannelSettings current, JsonObject incoming)
    {
        var s = incoming.Deserialize<ChannelSettings>(J) ?? new ChannelSettings();
        if (s.Email.Password == "(saved)") s.Email.Password = current.Email.Password;
        if (s.Sms.ApiKey == "(saved)") s.Sms.ApiKey = current.Sms.ApiKey;
        if (s.WhatsApp.AccessToken == "(saved)") s.WhatsApp.AccessToken = current.WhatsApp.AccessToken;
        if (s.Rules.Count == 0) s.Rules["*"] = [];
        return s;
    }

    private string Protect(string v) => string.IsNullOrEmpty(v) ? "" : "enc:" + _protector.Protect(v);
    private string Unprotect(string v)
    {
        if (string.IsNullOrEmpty(v) || !v.StartsWith("enc:", StringComparison.Ordinal)) return v ?? "";
        try { return _protector.Unprotect(v[4..]); } catch { return ""; } // keys lost: the secret must be entered again
    }
}
