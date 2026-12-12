using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Spar.Workplace.Data;

/// <summary>One stored record as held in the in-memory mirror of the records table.</summary>
public sealed class Rec
{
    public string? Json;      // null when deleted
    public int Version;
    public long Seq;          // sequence of the last change
    public long FirstSeq;     // sequence at creation – keeps list order stable
    public bool Deleted;
}

/// <summary>A change sent by the browser: data == null means delete.</summary>
public sealed record ChangeIn(string C, string Id, int V, JsonNode? Data);

/// <summary>The signed-in person (or the server itself) performing a change.</summary>
public sealed class Actor
{
    public required string Id { get; init; }
    public string Code { get; init; } = "";
    public string Name { get; init; } = "";
    public bool IsSystem { get; init; }
    public string? Ip { get; init; }
    public static Actor System(string? ip = null) => new() { Id = "SYSTEM", Code = "system", Name = "System", IsSystem = true, Ip = ip };
}

public sealed class ApplyOptions
{
    /// <summary>Skip permission rules (first-time setup and server-internal writes).</summary>
    public bool Trusted { get; init; }
    /// <summary>Accept PBKDF2 hashes carried in user records (setup / import of prototype data).</summary>
    public bool AllowCredentialImport { get; init; }
    /// <summary>A backup restore started on the server (one-time token): may replace many records on a live site.</summary>
    public bool BulkReplace { get; init; }
}

public sealed class ApplyResult
{
    public string Status { get; set; } = "ok";          // ok | conflict | denied | invalid
    public string? Message { get; set; }
    public long Seq { get; set; }
    public List<object[]> Applied { get; } = new();      // [c, id, v, canonicalData|null, flag]
    public List<object> Conflicts { get; } = new();
    public HashSet<long> OwnSeqs { get; } = new();
}

public static class Json
{
    public static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web)
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };
    public static readonly JsonWriterOptions WriterOptions = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };
    private static readonly JsonSerializerOptions NodeOut = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    public static string Str(JsonNode? n) => n is JsonValue v && v.TryGetValue<string>(out var s) ? s : "";
    public static bool Bool(JsonNode? n) => n is JsonValue v && v.TryGetValue<bool>(out var b) && b;
    /// <summary>Numeric value whether the node was parsed from text or built in code (int, long, double…).</summary>
    public static double? Num(JsonNode? n)
    {
        if (n is not JsonValue v) return null;
        if (v.TryGetValue<double>(out var d)) return d;
        if (v.TryGetValue<int>(out var i)) return i;
        if (v.TryGetValue<long>(out var l)) return l;
        if (v.TryGetValue<decimal>(out var m)) return (double)m;
        if (v.TryGetValue<JsonElement>(out var e) && e.ValueKind == JsonValueKind.Number) return e.GetDouble();
        return null;
    }
    public static string Serialize(JsonNode? n) => n is null ? "null" : n.ToJsonString(NodeOut);
    public static JsonObject? Obj(string? json) => json is null ? null : JsonNode.Parse(json) as JsonObject;
}
