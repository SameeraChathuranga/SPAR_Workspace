using System.Text.Json;
using System.Text.Json.Nodes;
using Dapper;
using Microsoft.AspNetCore.DataProtection;

namespace Spar.Helpdesk.Data;

/// <summary>
/// Admin-console settings kept in hd.Settings (JSON per key): branding, e-mail (SMTP password encrypted with DPAPI-protected
/// keys), and behaviour (auto-close, MFA, major-incident detection, on-call contacts). Cached; saved through SaveAsync.
/// </summary>
public sealed class Settings
{
    private readonly Db _db;
    private readonly IDataProtector _protect;
    private readonly Dictionary<string, JsonObject> _cache = new();
    private readonly object _gate = new();

    public Settings(Db db, IDataProtectionProvider dp) { _db = db; _protect = dp.CreateProtector("Spar.Helpdesk.Settings"); }

    private static JsonArray Codes(params (string Code, string Label)[] rows) => new(rows.Select(r => (JsonNode)new JsonObject { ["code"] = r.Code, ["label"] = r.Label, ["active"] = true }).ToArray());
    public static readonly Dictionary<string, JsonObject> Defaults = new()
    {
        ["branding"] = new JsonObject
        {
            ["name"] = "SPAR SaveMor", ["portalTitle"] = "SaveMor Partner Portal", ["tagline"] = "IT and system support for SPAR SaveMor stores – POS, payments, back office, master data and store IT.",
            ["support"] = "SPAR IT Service Desk", ["primary"] = "#EC303F", ["dark"] = "#A3141F", ["accent"] = "#00843E", ["logo"] = "",
            // small icon (browser tab) and sign-in picture: PNG / JPEG / WebP data: URLs, empty = the standard ones
            ["icon"] = "", ["picture"] = "",
        },
        // privacy notice (Sri Lanka Personal Data Protection Act No. 9 of 2022) shown at first sign-in and after every change;
        // {retention} and {dpo} are filled in on screen. Admin › Privacy (PDPA). The version goes up when a notice text changes.
        ["privacy"] = new JsonObject
        {
            ["version"] = 1, ["controller"] = "SPAR Sri Lanka", ["dpoName"] = "Data Protection Officer, SPAR Sri Lanka", ["dpoEmail"] = "", ["dpoPhone"] = "", ["retentionYears"] = 7,
            ["notice"] = PrivacyEn, ["noticeSi"] = PrivacySi, ["noticeTa"] = PrivacyTa,
        },
        // extra guides and documents added by an administrator (Admin › Guides and documents)
        ["guides"] = new JsonObject { ["items"] = new JsonArray() },
        // wording changes (Admin › Wording and labels): [{ from, en, si, ta }] – any screen text can be renamed
        ["texts"] = new JsonObject { ["items"] = new JsonArray() },
        // look of the portal for everyone (Admin › Appearance and theme); values are checked in AdminApi
        ["theme"] = new JsonObject { ["style"] = "glass", ["glass"] = "medium", ["wallpaper"] = "brand", ["mode"] = "auto", ["radius"] = "round", ["text"] = "normal", ["topbar"] = "compact" },
        // Master Data item requests and master-file imports (SRS 3.7 – 3.9 and section 4); Admin › Master Data
        ["masterdata"] = new JsonObject
        {
            ["maxLines"] = 50, ["vatRate"] = 18, ["pricesIncludeVat"] = true, ["marginLow"] = 5, ["marginHigh"] = 60,
            ["blockDuplicateBarcode"] = false, ["makerChecker"] = true, ["importMaxMb"] = 10, ["importMaxRows"] = 50000,
            // barcode checks (Admin › Master Data): each can be switched off; lengths = allowed numbers of digits
            ["barcode"] = new JsonObject { ["digitsOnly"] = true, ["lengths"] = "8,12,13,14", ["checkDigit"] = true, ["masterFile"] = true },
            // lists edited on Master files › Units and reasons: values are switched off, never deleted (requests keep their codes)
            ["units"] = new JsonArray(
                new JsonObject { ["code"] = "EA", ["name"] = "Each", ["active"] = true }, new JsonObject { ["code"] = "PK", ["name"] = "Pack", ["active"] = true },
                new JsonObject { ["code"] = "BOX", ["name"] = "Box", ["active"] = true }, new JsonObject { ["code"] = "KG", ["name"] = "Kilogram", ["active"] = true },
                new JsonObject { ["code"] = "G", ["name"] = "Gram", ["active"] = true }, new JsonObject { ["code"] = "L", ["name"] = "Litre", ["active"] = true },
                new JsonObject { ["code"] = "ML", ["name"] = "Millilitre", ["active"] = true }, new JsonObject { ["code"] = "M", ["name"] = "Metre", ["active"] = true }),
            ["rejectReasons"] = new JsonArray(
                new JsonObject { ["code"] = "DUPLICATE", ["name"] = "Duplicate item", ["active"] = true, ["note"] = false },
                new JsonObject { ["code"] = "MISSING_INFO", ["name"] = "Information missing", ["active"] = true, ["note"] = false },
                new JsonObject { ["code"] = "NO_REPLY", ["name"] = "No reply from the store", ["active"] = true, ["note"] = false },
                new JsonObject { ["code"] = "NOT_IN_RANGE", ["name"] = "Not in the range", ["active"] = true, ["note"] = false },
                new JsonObject { ["code"] = "PRICE_MARGIN", ["name"] = "Price or margin not acceptable", ["active"] = true, ["note"] = false },
                new JsonObject { ["code"] = "SUPPLIER_NOT_APPROVED", ["name"] = "Supplier not approved", ["active"] = true, ["note"] = false },
                new JsonObject { ["code"] = "OTHER", ["name"] = "Other", ["active"] = true, ["note"] = true }),
            // request types stores may use, and per type each item-line field: req (required) | opt (optional) | off (hidden, not asked)
            ["types"] = new JsonObject { ["NEW_ITEM"] = true, ["CHANGE_ITEM"] = true, ["PRICE_CHANGE"] = true, ["DELIST"] = true },
            ["fields"] = new JsonObject
            {
                ["NEW_ITEM"] = new JsonObject { ["description"] = "req", ["barcode"] = "req", ["supplierCode"] = "req", ["subcatCode"] = "req", ["uom"] = "req", ["cost"] = "req", ["price"] = "req", ["reason"] = "off" },
                ["CHANGE_ITEM"] = new JsonObject { ["description"] = "opt", ["barcode"] = "opt", ["supplierCode"] = "opt", ["subcatCode"] = "opt", ["uom"] = "opt", ["cost"] = "off", ["price"] = "off", ["reason"] = "opt" },
                ["PRICE_CHANGE"] = new JsonObject { ["description"] = "off", ["barcode"] = "off", ["supplierCode"] = "off", ["subcatCode"] = "off", ["uom"] = "off", ["cost"] = "opt", ["price"] = "req", ["reason"] = "off" },
                ["DELIST"] = new JsonObject { ["description"] = "off", ["barcode"] = "off", ["supplierCode"] = "off", ["subcatCode"] = "off", ["uom"] = "off", ["cost"] = "off", ["price"] = "off", ["reason"] = "req" },
            },
        },
        ["mail"] = new JsonObject { ["enabled"] = false, ["host"] = "", ["port"] = 587, ["tls"] = true, ["user"] = "", ["password"] = "", ["fromAddress"] = "", ["fromName"] = "SPAR SaveMor Helpdesk" },
        // lists people choose from in the ticket workflow; Admin › Workflow lists. Codes stay, labels can change; switched off, never removed.
        ["workflow"] = new JsonObject
        {
            ["requestMethods"] = Codes(("PORTAL", "Partner Portal"), ("PHONE", "Phone Call"), ("WHATSAPP", "WhatsApp"), ("EMAIL", "Email"), ("IN_PERSON", "In Person"), ("OTHER", "Other")),
            ["rejectReasons"] = Codes(("NOT_MYPOS", "Not a myPOS system issue"), ("NOT_ENOUGH", "Not enough information"), ("OUT_SCOPE", "Outside the support agreement"), ("DUPLICATE", "Already reported"), ("OTHER", "Other")),
            ["transferReasons"] = Codes(("WRONG_TEAM", "Belongs to the other support team"), ("NETWORK", "Network or internet"), ("HARDWARE", "Hardware"), ("MASTER_DATA", "Master data"), ("PAYMENT", "Card or payment"), ("OTHER", "Other")),
            ["noExternalReasons"] = Codes(("SOLVED_DIRECT", "Solved without a myPOS system ticket"), ("ADVICE", "Advice only"), ("SYSTEM_DOWN", "myPOS ticket system not available"), ("OTHER", "Other")),
            ["collabTypes"] = Codes(("INPUT", "Input Requested"), ("CONSULT", "Consultation"), ("VERIFY", "Technical Verification"), ("MD_REVIEW", "Master Data Review"), ("INFO", "Information Only")),
            ["collabGroups"] = Codes(("MD", "Master Data")),
        },
        ["general"] = new JsonObject
        {
            ["publicUrl"] = "", ["autoCloseDays"] = 5, ["slaWarnPercent"] = 80, ["livePollSeconds"] = 30, ["pushDetail"] = false, ["mfa"] = true, ["majorThreshold"] = 3, ["majorWindowMin"] = 30, ["onCallEmails"] = "", ["reopenDays"] = 7,
            ["vendorAfterHours"] = true,
            // maintenance mode (SRS OPS-02): only SPAR IT administrators can use the helpdesk; everybody else sees the message
            ["maintenance"] = false, ["maintenanceMessage"] = "The SaveMor Partner Portal is being updated. Please try again shortly.",
        },
    };

    private const string PrivacyEn = """
## Who we are
{controller} runs this helpdesk for SPAR SaveMor stores, together with your store owner and the retail-system support vendor. {controller} decides how your personal data is used (the "controller").

## What we collect
- Your name, user name, job title, e-mail address and mobile number.
- The store(s) you work for and your role.
- Tickets you report or work on: descriptions, call-back numbers, photos and files, messages and ratings.
- Sign-in records (date, time, IP address, device) and a record of changes you make (audit log).

## Why we use it
- To receive, follow and solve IT and system problems for your store, and to call you back about them.
- To keep the helpdesk secure and to measure service quality (service-level reports).
We do not use your data for marketing and we never sell it.

## Who can see it
- SPAR IT staff, and your store owner and managers for your organisation's tickets.
- The retail-system vendor – only tickets SPAR IT passes to them, and only what is needed to fix the problem.

## How long we keep it
Ticket records are kept for {retention} years after they are closed, then reviewed for deletion or anonymisation. Accounts of people who leave are switched off by the store owner.

## Keeping it safe
Passwords are stored encrypted, sign-ins from new devices are confirmed, connections are encrypted and every change is recorded.

## Your rights
Under the Personal Data Protection Act No. 9 of 2022 you can ask for a copy of your data, ask us to correct or delete it, object to or limit its use, and withdraw consent. Use My profile › Privacy and my data, or contact {dpo}.

## Please do not include
Customer card numbers, PINs, passwords or customers' personal details in tickets, messages or photos.
""";
    private const string PrivacySi = """
## අපි කවුද
{controller} SPAR SaveMor වෙළඳසැල් සඳහා මෙම උපකාර සේවාව ඔබගේ වෙළඳසැල් හිමිකරු සහ මෘදුකාංග සහාය සැපයුම්කරු සමඟ පවත්වාගෙන යයි. ඔබගේ පුද්ගලික දත්ත භාවිත කරන ආකාරය තීරණය කරන්නේ {controller} ය ("පාලකයා").

## අප එකතු කරන දේ
- ඔබගේ නම, පරිශීලක නාමය, තනතුර, ඊ-තැපැල් ලිපිනය සහ ජංගම දුරකථන අංකය.
- ඔබ සේවය කරන වෙළඳසැල සහ ඔබගේ භූමිකාව.
- ඔබ වාර්තා කරන හෝ වැඩ කරන ටිකට්: විස්තර, ආපසු ඇමතුම් අංක, ඡායාරූප සහ ගොනු, පණිවිඩ සහ ඇගයීම්.
- පිවිසුම් වාර්තා (දිනය, වේලාව, IP ලිපිනය, උපාංගය) සහ ඔබ කරන වෙනස්කම් පිළිබඳ වාර්තාව.

## අප එය භාවිත කරන්නේ ඇයි
- ඔබගේ වෙළඳසැලේ IT සහ පද්ධති ගැටලු ලබා ගැනීමට, අනුගමනය කිරීමට සහ විසඳීමට, ඒ ගැන ඔබට ආපසු ඇමතීමට.
- උපකාර සේවාව ආරක්ෂිතව තබා ගැනීමට සහ සේවා ගුණාත්මකභාවය මැනීමට.
අපි ඔබගේ දත්ත අලෙවිකරණය සඳහා භාවිත නොකරන අතර කිසි විටෙක විකුණන්නේ නැත.

## එය දැකිය හැක්කේ කාටද
- SPAR IT කාර්ය මණ්ඩලය, සහ ඔබගේ සංවිධානයේ ටිකට් සඳහා ඔබගේ වෙළඳසැල් හිමිකරු සහ කළමනාකරුවන්.
- මෘදුකාංග සැපයුම්කරු – SPAR IT ඔවුන්ට යොමු කරන ටිකට් පමණක්, ගැටලුව විසඳීමට අවශ්‍ය දේ පමණක්.

## අප එය තබා ගන්නේ කොපමණ කලක්ද
ටිකට් වාර්තා වසා දැමීමෙන් පසු වසර {retention}ක් තබා ගෙන, ඉන්පසු මකා දැමීම හෝ නිර්නාමික කිරීම සඳහා සමාලෝචනය කරයි. ඉවත් වන අයගේ ගිණුම් වෙළඳසැල් හිමිකරු විසින් අක්‍රිය කරයි.

## එය ආරක්ෂිතව තබා ගැනීම
මුරපද සංකේතනය කර ගබඩා කරයි, නව උපාංගවලින් පිවිසීම තහවුරු කරයි, සම්බන්ධතා සංකේතනය කර ඇති අතර සෑම වෙනසක්ම සටහන් වේ.

## ඔබගේ අයිතිවාසිකම්
2022 අංක 9 දරන පුද්ගලික දත්ත ආරක්ෂණ පනත යටතේ ඔබගේ දත්තවල පිටපතක් ඉල්ලීමට, ඒවා නිවැරදි කිරීමට හෝ මකා දැමීමට, භාවිතයට විරුද්ධ වීමට හෝ සීමා කිරීමට සහ කැමැත්ත ඉල්ලා අස්කර ගැනීමට ඔබට හැකිය. මගේ පැතිකඩ › පෞද්ගලිකත්වය සහ මගේ දත්ත භාවිත කරන්න, නැතහොත් {dpo} අමතන්න.

## කරුණාකර ඇතුළත් නොකරන්න
පාරිභෝගිකයින්ගේ කාඩ්පත් අංක, PIN, මුරපද හෝ පාරිභෝගිකයින්ගේ පුද්ගලික විස්තර ටිකට්, පණිවිඩ හෝ ඡායාරූපවල ඇතුළත් නොකරන්න.
""";
    private const string PrivacyTa = """
## நாங்கள் யார்
{controller} SPAR SaveMor கடைகளுக்கான இந்த உதவி மையத்தை உங்கள் கடை உரிமையாளர் மற்றும் மென்பொருள் ஆதரவு வழங்குநருடன் இணைந்து நடத்துகிறது. உங்கள் தனிப்பட்ட தரவு எவ்வாறு பயன்படுத்தப்படுகிறது என்பதை {controller} தீர்மானிக்கிறது ("கட்டுப்பாட்டாளர்").

## நாங்கள் சேகரிப்பவை
- உங்கள் பெயர், பயனர் பெயர், பதவி, மின்னஞ்சல் முகவரி மற்றும் கைபேசி எண்.
- நீங்கள் பணிபுரியும் கடை மற்றும் உங்கள் பங்கு.
- நீங்கள் புகாரளிக்கும் அல்லது பணியாற்றும் டிக்கெட்டுகள்: விவரங்கள், திரும்ப அழைக்கும் எண்கள், புகைப்படங்கள், கோப்புகள், செய்திகள் மற்றும் மதிப்பீடுகள்.
- உள்நுழைவுப் பதிவுகள் (தேதி, நேரம், IP முகவரி, சாதனம்) மற்றும் நீங்கள் செய்யும் மாற்றங்களின் பதிவு.

## நாங்கள் ஏன் பயன்படுத்துகிறோம்
- உங்கள் கடையின் IT மற்றும் அமைப்புப் பிரச்சினைகளைப் பெற்று, பின்தொடர்ந்து தீர்க்கவும், அவை பற்றி உங்களைத் திரும்ப அழைக்கவும்.
- உதவி மையத்தைப் பாதுகாப்பாக வைத்திருக்கவும் சேவைத் தரத்தை அளவிடவும்.
உங்கள் தரவை சந்தைப்படுத்தலுக்குப் பயன்படுத்துவதில்லை, ஒருபோதும் விற்பதில்லை.

## யார் பார்க்க முடியும்
- SPAR IT ஊழியர்கள், உங்கள் நிறுவனத்தின் டிக்கெட்டுகளுக்கு உங்கள் கடை உரிமையாளர் மற்றும் மேலாளர்கள்.
- மென்பொருள் வழங்குநர் – SPAR IT அனுப்பும் டிக்கெட்டுகள் மட்டும், பிரச்சினையைத் தீர்க்கத் தேவையானவை மட்டும்.

## எவ்வளவு காலம் வைத்திருக்கிறோம்
டிக்கெட் பதிவுகள் மூடப்பட்ட பிறகு {retention} ஆண்டுகள் வைக்கப்பட்டு, பின்னர் நீக்குவதற்கு அல்லது அடையாளமற்றதாக்குவதற்கு மதிப்பாய்வு செய்யப்படும். விலகுபவர்களின் கணக்குகளை கடை உரிமையாளர் முடக்குவார்.

## பாதுகாப்பு
கடவுச்சொற்கள் குறியாக்கம் செய்யப்பட்டுச் சேமிக்கப்படுகின்றன, புதிய சாதனங்களிலிருந்து உள்நுழைவு உறுதிப்படுத்தப்படுகிறது, இணைப்புகள் குறியாக்கம் செய்யப்பட்டுள்ளன, ஒவ்வொரு மாற்றமும் பதிவு செய்யப்படுகிறது.

## உங்கள் உரிமைகள்
2022 ஆம் ஆண்டின் 9 ஆம் இலக்க தனிப்பட்ட தரவுப் பாதுகாப்புச் சட்டத்தின் கீழ், உங்கள் தரவின் நகலைக் கேட்கவும், திருத்தவோ நீக்கவோ கோரவும், பயன்பாட்டை எதிர்க்கவோ கட்டுப்படுத்தவோ, ஒப்புதலைத் திரும்பப் பெறவும் உங்களுக்கு உரிமை உண்டு. எனது சுயவிவரம் › தனியுரிமை மற்றும் எனது தரவு என்பதைப் பயன்படுத்தவும், அல்லது {dpo} ஐத் தொடர்புகொள்ளவும்.

## தயவுசெய்து சேர்க்க வேண்டாம்
வாடிக்கையாளர் அட்டை எண்கள், PIN, கடவுச்சொற்கள் அல்லது வாடிக்கையாளர்களின் தனிப்பட்ட விவரங்களை டிக்கெட்டுகள், செய்திகள் அல்லது புகைப்படங்களில் சேர்க்க வேண்டாம்.
""";

    public async Task LoadAsync()
    {
        await using var c = await _db.OpenAsync();
        var rows = await c.QueryAsync<(string K, string V)>("SELECT K,V FROM hd.Settings");
        lock (_gate)
        {
            _cache.Clear();
            foreach (var (k, v) in rows) if (JsonNode.Parse(v) is JsonObject o) _cache[k] = o;
        }
    }

    /// <summary>Settings merged over the defaults. The SMTP password is never returned (only whether one is set).</summary>
    public JsonObject Get(string key, bool forClient = false)
    {
        var o = (Defaults.TryGetValue(key, out var d) ? d.DeepClone().AsObject() : new JsonObject());
        lock (_gate) if (_cache.TryGetValue(key, out var s)) foreach (var (k, v) in s) o[k] = v?.DeepClone();
        if (key == "mail" && forClient) { o["passwordSet"] = U.Str(o["password"]).Length > 0; o["password"] = ""; }
        return o;
    }

    /// <summary>Branding for every page (also before sign-in): names, colours, theme and wording – without the pictures,
    /// which come from /api/brand/{logo|icon|picture}; "icon" and "picture" hold a short fingerprint (empty = none).</summary>
    public JsonObject PublicBrand()
    {
        var b = Get("branding");
        string Fp(string k) => BrandImage(U.Str(b[k])) != null ? Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(U.Str(b[k]))))[..12] : "";
        var icon = Fp("icon"); var picture = Fp("picture");
        b.Remove("logo"); b["icon"] = icon; b["picture"] = picture;
        b["theme"] = Get("theme"); b["texts"] = Get("texts")["items"]?.DeepClone();
        return b;
    }

    /// <summary>A PNG / JPEG / WebP data: URL as bytes, or null (other formats, e.g. SVG, are not served).</summary>
    public static (byte[] Bytes, string Type)? BrandImage(string v)
    {
        foreach (var type in new[] { "image/png", "image/jpeg", "image/webp" })
        {
            var prefix = $"data:{type};base64,";
            if (!v.StartsWith(prefix, StringComparison.Ordinal)) continue;
            try { var bytes = Convert.FromBase64String(v[prefix.Length..]); return bytes.Length is > 0 and <= 2_000_000 ? (bytes, type) : null; }
            catch (FormatException) { return null; }
        }
        return null;
    }

    public string MailPassword()
    {
        var p = U.Str(Get("mail")["password"]);
        if (p.Length == 0) return "";
        try { return _protect.Unprotect(p); } catch { return ""; }
    }

    public async Task SaveAsync(string key, JsonObject changes)
    {
        var o = Get(key);
        foreach (var (k, v) in changes)
        {
            if (!o.ContainsKey(k) && !Defaults[key].ContainsKey(k)) continue; // only known settings
            if (key == "mail" && k == "password") { var s = U.Str(v); if (s.Length > 0) o[k] = _protect.Protect(s); continue; }
            if (key == "mail" && k == "passwordSet") continue;
            o[k] = v?.DeepClone();
        }
        await using var c = await _db.OpenAsync();
        await c.ExecuteAsync("UPDATE hd.Settings SET V=@v WHERE K=@k; IF @@ROWCOUNT=0 INSERT hd.Settings(K,V) VALUES(@k,@v)", new { k = key, v = o.ToJsonString() });
        lock (_gate) _cache[key] = o;
    }

    public bool MailReady => Get("mail") is var m && U.Bool(m["enabled"]) && U.Str(m["host"]).Length > 0 && U.Str(m["fromAddress"]).Length > 0;
    public int GeneralInt(string k, int d) => U.Int(Get("general")[k]) ?? d;
    public bool GeneralBool(string k) => U.Bool(Get("general")[k]);
    public string PublicUrl(HttpContext? ctx = null)
    {
        var u = U.Str(Get("general")["publicUrl"]).TrimEnd('/');
        if (u.Length > 0 || ctx == null) return u;
        return $"{ctx.Request.Scheme}://{ctx.Request.Host}";
    }
}

/// <summary>
/// Business-time arithmetic for SLA clocks: working hours per weekday (calendar SPAR) and Sri Lanka holidays.
/// "All hours" targets (P1 / P2, vendor 24 x 7) count every minute.
/// </summary>
public sealed class BusinessClock
{
    private readonly Db _db;
    private Dictionary<int, (TimeSpan From, TimeSpan To)> _hours = new();
    private HashSet<DateTime> _holidays = new();
    private DateTime _loaded = DateTime.MinValue;

    public BusinessClock(Db db) => _db = db;

    public async Task RefreshAsync(bool force = false)
    {
        if (!force && DateTime.UtcNow - _loaded < TimeSpan.FromMinutes(10)) return;
        await using var c = await _db.OpenAsync();
        var json = await c.ExecuteScalarAsync<string?>("SELECT HoursJson FROM hd.Calendars WHERE Code='SPAR'") ?? "{}";
        var h = new Dictionary<int, (TimeSpan, TimeSpan)>();
        foreach (var (k, v) in JsonSerializer.Deserialize<Dictionary<string, string[]>>(json) ?? new())
            if (int.TryParse(k, out var day) && v.Length == 2 && TimeSpan.TryParse(v[0], out var f) && TimeSpan.TryParse(v[1], out var t) && t > f) h[day] = (f, t);
        _hours = h;
        _holidays = (await c.QueryAsync<DateTime>("SELECT Day FROM hd.Holidays")).Select(d => d.Date).ToHashSet();
        _loaded = DateTime.UtcNow;
    }

    private bool Window(DateTime localDay, out DateTime from, out DateTime to)
    {
        from = to = default;
        if (_holidays.Contains(localDay.Date) || !_hours.TryGetValue((int)localDay.DayOfWeek, out var w)) return false;
        from = localDay.Date + w.From; to = localDay.Date + w.To; return true;
    }

    /// <summary>Is the SPAR service desk open now?</summary>
    public bool IsOpen(DateTime utc)
    {
        var l = U.Local(utc);
        return Window(l, out var f, out var t) && l >= f && l < t;
    }

    public DateTime Add(DateTime startUtc, int minutes, bool allHours)
    {
        if (allHours || minutes <= 0) return startUtc.AddMinutes(Math.Max(0, minutes));
        var cur = U.Local(startUtc); var left = (double)minutes;
        for (var guard = 0; guard < 800; guard++)
        {
            if (Window(cur, out var f, out var t))
            {
                if (cur < f) cur = f;
                if (cur < t)
                {
                    var avail = (t - cur).TotalMinutes;
                    if (avail >= left) return U.Utc(cur.AddMinutes(left));
                    left -= avail;
                }
            }
            cur = cur.Date.AddDays(1);
        }
        return startUtc.AddMinutes(minutes); // calendar without working days: fall back to clock time
    }

    public int Between(DateTime fromUtc, DateTime toUtc, bool allHours)
    {
        if (toUtc <= fromUtc) return 0;
        if (allHours) return (int)Math.Round((toUtc - fromUtc).TotalMinutes);
        var a = U.Local(fromUtc); var b = U.Local(toUtc); double sum = 0;
        for (var d = a.Date; d <= b.Date; d = d.AddDays(1))
        {
            if (!Window(d, out var f, out var t)) continue;
            var s = a > f ? a : f; var e = b < t ? b : t;
            if (e > s) sum += (e - s).TotalMinutes;
        }
        return (int)Math.Round(sum);
    }
}
