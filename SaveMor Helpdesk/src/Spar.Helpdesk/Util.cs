using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Spar.Helpdesk;

public static class U
{
    public static readonly JsonSerializerOptions JsonOpts = new(JsonSerializerDefaults.Web);
    public static DateTime Now => DateTime.UtcNow;
    public static string Sha(string s) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(s)));
    public static string Token(int bytes = 32) => Convert.ToBase64String(RandomNumberGenerator.GetBytes(bytes)).TrimEnd('=').Replace('+', '-').Replace('/', '_');
    public static string Str(JsonNode? n) => n is JsonValue v && v.TryGetValue<string>(out var s) ? s.Trim() : n is JsonValue v2 ? v2.ToString().Trim() : "";
    public static string? StrOrNull(JsonNode? n) { var s = Str(n); return s.Length == 0 ? null : s; }
    public static int? Int(JsonNode? n) => n is JsonValue v ? (v.TryGetValue<int>(out var i) ? i : int.TryParse(v.ToString(), out var j) ? j : null) : null;
    public static bool Bool(JsonNode? n) => n is JsonValue v && (v.TryGetValue<bool>(out var b) ? b : string.Equals(v.ToString(), "true", StringComparison.OrdinalIgnoreCase));
    public static string Clip(string? s, int max) { s ??= ""; s = s.Trim(); return s.Length > max ? s[..max] : s; }
    public static IResult Msg(int status, string message) => Results.Json(new { message }, statusCode: status);
    public static string? Ip(HttpContext ctx) => ctx.Connection.RemoteIpAddress?.ToString();
    public static async Task<JsonObject?> Body(HttpContext ctx)
    {
        try { return await JsonNode.ParseAsync(ctx.Request.Body) as JsonObject; } catch (JsonException) { return null; }
    }
    /// <summary>Local business time of the server PC (Sri Lanka).</summary>
    public static DateTime Local(DateTime utc) => TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), TimeZoneInfo.Local);
    public static DateTime Utc(DateTime local) => TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(local, DateTimeKind.Unspecified), TimeZoneInfo.Local);
    public static bool ValidEmail(string s) => s.Length <= 200 && System.Text.RegularExpressions.Regex.IsMatch(s, @"^[^@\s]+@[^@\s]+\.[^@\s]+$");
}

/// <summary>Roles of the Partner Portal. IR = SaveMor independent retailer, VENDOR = retail-system vendor, SPAR = SPAR IT.</summary>
public static class Roles
{
    public const string IrOwner = "IR_OWNER", IrManager = "IR_MANAGER", IrStaff = "IR_STAFF";
    public const string VendorCoord = "VENDOR_COORD", VendorAgent = "VENDOR_AGENT";
    public const string Agent = "SPAR_AGENT", Supervisor = "SPAR_SUPERVISOR", Admin = "SPAR_ADMIN";
    // SaveMor Master Data team (SPAR organisation): item requests and master files only – no IT tickets
    public const string MdProcessor = "MD_PROCESSOR", MdApprover = "MD_APPROVER";
    public static readonly Dictionary<string, (string Org, string Label)> All = new()
    {
        [IrOwner] = ("IR", "Store owner"), [IrManager] = ("IR", "Store manager"), [IrStaff] = ("IR", "Store staff"),
        [VendorCoord] = ("VENDOR", "Vendor coordinator"), [VendorAgent] = ("VENDOR", "Vendor agent"),
        [Agent] = ("SPAR", "SPAR IT agent"), [Supervisor] = ("SPAR", "SPAR IT supervisor"), [Admin] = ("SPAR", "SPAR IT administrator"),
        [MdProcessor] = ("SPAR", "Master Data processor"), [MdApprover] = ("SPAR", "Master Data approver"),
    };
    public static bool IsSpar(string r) => r is Agent or Supervisor or Admin;
    public static bool IsVendor(string r) => r is VendorCoord or VendorAgent;
    public static bool IsIr(string r) => r is IrOwner or IrManager or IrStaff;
    public static bool IsMd(string r) => r is MdProcessor or MdApprover;
    /// <summary>Roles that must confirm a sign-in from a new device with an e-mail code (when e-mail is configured).</summary>
    public static bool NeedsMfa(string r) => IsSpar(r) || IsMd(r) || IsVendor(r) || r == IrOwner;
    /// <summary>Which roles a person may give when inviting users (delegated administration).</summary>
    public static IEnumerable<string> CanGrant(string r) => r switch
    {
        Admin => All.Keys,
        Supervisor => [IrOwner, IrManager, IrStaff, VendorCoord, VendorAgent, Agent],
        IrOwner => [IrOwner, IrManager, IrStaff],
        VendorCoord => [VendorCoord, VendorAgent],
        _ => [],
    };
}

/// <summary>The person signed in for this request.</summary>
public sealed record Actor(int Id, int OrgId, string OrgType, string Role, string Name, string UserName, string? Email, string? Ip)
{
    public bool Spar => Roles.IsSpar(Role);
    public bool Vendor => Roles.IsVendor(Role);
    public bool Ir => Roles.IsIr(Role);
    public bool Md => Roles.IsMd(Role);
    public bool Admin => Role == Roles.Admin;
    public bool Supervisor => Role is Roles.Supervisor or Roles.Admin;
}
