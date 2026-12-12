using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.DataProtection;

namespace Spar.Workplace.Notify;

/// <summary>
/// Phone and desktop notifications (Web Push, RFC 8030/8291/8292) without outside packages: the message is encrypted for the
/// device (aes128gcm) and signed with this server's VAPID key, then handed to the browser's push service (Google, Apple,
/// Mozilla, Microsoft), which delivers it even when the app is closed. The private key is kept in App_Data, encrypted with
/// the data-protection keys. Shared by the SaveMor helpdesk and the corporate system – keep both copies identical apart from
/// the namespace.
/// </summary>
public sealed class WebPush
{
    private readonly ECDsa _vapid;
    private readonly string _subject;
    private readonly HttpClient _http;
    public string PublicKey { get; }

    public WebPush(string keyFile, IDataProtectionProvider dp, string subject)
    {
        _subject = subject;
        _http = new HttpClient { Timeout = TimeSpan.FromSeconds(20) };
        var protector = dp.CreateProtector("WebPush.Vapid.v1");
        _vapid = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var loaded = false;
        if (File.Exists(keyFile))
        {
            // a key file from another computer (or after the protection keys were lost) cannot be read: make a new key;
            // phones notice the new key the next time the app opens and sign up again by themselves
            try
            {
                var j = JsonSerializer.Deserialize<Dictionary<string, string>>(File.ReadAllText(keyFile))!;
                var d = protector.Unprotect(B64.Decode(j["private"])); var q = B64.Decode(j["public"]);
                _vapid.ImportParameters(new ECParameters { Curve = ECCurve.NamedCurves.nistP256, D = d, Q = new ECPoint { X = q[1..33], Y = q[33..65] } });
                loaded = true;
            }
            catch (Exception e) when (e is CryptographicException or JsonException or FormatException or KeyNotFoundException or ArgumentException or IndexOutOfRangeException) { }
        }
        if (!loaded)
        {
            var p = _vapid.ExportParameters(true);
            Directory.CreateDirectory(Path.GetDirectoryName(keyFile)!);
            File.WriteAllText(keyFile, JsonSerializer.Serialize(new Dictionary<string, string> { ["public"] = B64.Encode(Point(p.Q)), ["private"] = B64.Encode(protector.Protect(p.D!)) }));
        }
        PublicKey = B64.Encode(Point(_vapid.ExportParameters(false).Q));
    }

    private static byte[] Point(ECPoint q) { var b = new byte[65]; b[0] = 4; q.X!.CopyTo(b, 1); q.Y!.CopyTo(b, 33); return b; }

    /// <summary>Sends one message. Returns the push service's status: 201 delivered, 404/410 the device is gone (delete it).</summary>
    public async Task<HttpStatusCode> SendAsync(string endpoint, string p256dh, string auth, object payload, CancellationToken ct = default)
    {
        var body = Encrypt(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(payload)), B64.Decode(p256dh), B64.Decode(auth));
        using var req = new HttpRequestMessage(HttpMethod.Post, endpoint) { Content = new ByteArrayContent(body) };
        req.Content.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
        req.Content.Headers.ContentEncoding.Add("aes128gcm");
        req.Headers.Add("TTL", "345600"); // kept by the push service for 4 days while the phone is off or offline
        req.Headers.Add("Urgency", "high");
        req.Headers.TryAddWithoutValidation("Authorization", "vapid t=" + Jwt(new Uri(endpoint)) + ", k=" + PublicKey);
        using var res = await _http.SendAsync(req, ct);
        return res.StatusCode;
    }

    private string Jwt(Uri endpoint)
    {
        var head = B64.Encode(Encoding.UTF8.GetBytes("{\"typ\":\"JWT\",\"alg\":\"ES256\"}"));
        var claims = B64.Encode(JsonSerializer.SerializeToUtf8Bytes(new Dictionary<string, object> { ["aud"] = endpoint.GetLeftPart(UriPartial.Authority), ["exp"] = DateTimeOffset.UtcNow.AddHours(12).ToUnixTimeSeconds(), ["sub"] = _subject }));
        var sig = _vapid.SignData(Encoding.ASCII.GetBytes(head + "." + claims), HashAlgorithmName.SHA256, DSASignatureFormat.IeeeP1363FixedFieldConcatenation);
        return head + "." + claims + "." + B64.Encode(sig);
    }

    /// <summary>RFC 8291 message encryption with one aes128gcm record.</summary>
    /// <summary>The ephemeral key and salt are only passed in by the self-test (RFC 8291 appendix A).</summary>
    internal static byte[] Encrypt(byte[] plain, byte[] uaPublic, byte[] authSecret, ECDiffieHellman? fixedKey = null, byte[]? fixedSalt = null)
    {
        if (uaPublic.Length != 65 || authSecret.Length < 16) throw new ArgumentException("The device subscription keys are not valid.");
        using var eph = fixedKey ?? ECDiffieHellman.Create(ECCurve.NamedCurves.nistP256);
        using var ua = ECDiffieHellman.Create(new ECParameters { Curve = ECCurve.NamedCurves.nistP256, Q = new ECPoint { X = uaPublic[1..33], Y = uaPublic[33..65] } });
        var asPublic = Point(eph.ExportParameters(false).Q);
        var secret = eph.DeriveRawSecretAgreement(ua.PublicKey);
        var keyInfo = Concat(Encoding.ASCII.GetBytes("WebPush: info\0"), uaPublic, asPublic);
        var ikm = HKDF.Expand(HashAlgorithmName.SHA256, HKDF.Extract(HashAlgorithmName.SHA256, secret, authSecret), 32, keyInfo);
        var salt = fixedSalt ?? RandomNumberGenerator.GetBytes(16);
        var prk = HKDF.Extract(HashAlgorithmName.SHA256, ikm, salt);
        var cek = HKDF.Expand(HashAlgorithmName.SHA256, prk, 16, Encoding.ASCII.GetBytes("Content-Encoding: aes128gcm\0"));
        var nonce = HKDF.Expand(HashAlgorithmName.SHA256, prk, 12, Encoding.ASCII.GetBytes("Content-Encoding: nonce\0"));
        var record = Concat(plain, [2]); // last (only) record, no padding
        var cipher = new byte[record.Length]; var tag = new byte[16];
        using (var gcm = new AesGcm(cek, 16)) gcm.Encrypt(nonce, record, cipher, tag);
        var rs = new byte[4]; System.Buffers.Binary.BinaryPrimitives.WriteUInt32BigEndian(rs, 4096);
        return Concat(salt, rs, [65], asPublic, cipher, tag);
    }

    private static byte[] Concat(params byte[][] parts) { var o = new byte[parts.Sum(p => p.Length)]; var i = 0; foreach (var p in parts) { p.CopyTo(o, i); i += p.Length; } return o; }

    public static class B64
    {
        public static string Encode(byte[] b) => Convert.ToBase64String(b).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        public static byte[] Decode(string s) { s = s.Trim().Replace('-', '+').Replace('_', '/'); return Convert.FromBase64String(s.PadRight(s.Length + (4 - s.Length % 4) % 4, '=')); }
    }
}
