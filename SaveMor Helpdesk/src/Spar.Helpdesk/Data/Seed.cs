using System.Text.Json;
using Dapper;

namespace Spar.Helpdesk.Data;

/// <summary>
/// Starting data on an empty schema: SPAR IT organisation and teams, a placeholder vendor organisation (rename it to the real
/// retail-system vendor), business calendars with Sri Lanka holidays, the service catalogue with request types and forms,
/// customer SLA and vendor UC targets, and a few self-help articles. Everything can be changed in the admin console.
/// </summary>
public static class Seed
{
    private sealed record F(string k, string l, bool req = false, string type = "text");
    private static string Form(params F[] f) => JsonSerializer.Serialize(f);

    public static async Task RunAsync(Db db, ILogger log)
    {
        await using var c = await db.OpenAsync();
        if (await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.Organisations") > 0) return;
        await using var tx = await c.BeginTransactionAsync();
        async Task<int> Id(string sql, object p) => await c.ExecuteScalarAsync<int>(sql + "; SELECT CAST(SCOPE_IDENTITY() AS INT)", p, tx);

        var spar = await Id("INSERT hd.Organisations(Type,Code,Name,SupportPlan,Email) VALUES('SPAR','SPAR','SPAR Sri Lanka – IT','STANDARD',NULL)", new { });
        var vendor = await Id("INSERT hd.Organisations(Type,Code,Name,SupportPlan,Notes) VALUES('VENDOR','VENDOR','Retail system vendor (rename)','STANDARD','24 x 7 POS and back-office software support. Rename to the vendor company and add its coordinator.')", new { });
        var teams = new Dictionary<string, int>();
        foreach (var (code, name, org) in new[] { ("SPAR-L1", "Service desk (Level 1)", spar), ("SPAR-MDM", "Master data team", spar), ("SPAR-NET", "Network team", spar), ("SPAR-FIELD", "Field and hardware support", spar), ("VENDOR-247", "Vendor 24 x 7 support", vendor) })
            teams[code] = await Id("INSERT hd.Teams(OrgId,Code,Name) VALUES(@org,@code,@name)", new { org, code, name });

        // calendars: day 0 = Sunday. SPAR service desk Mon–Sat 08:00–18:00; vendor support around the clock
        var spHours = JsonSerializer.Serialize(new Dictionary<string, string[]> { ["1"] = ["08:00", "18:00"], ["2"] = ["08:00", "18:00"], ["3"] = ["08:00", "18:00"], ["4"] = ["08:00", "18:00"], ["5"] = ["08:00", "18:00"], ["6"] = ["08:00", "18:00"] });
        await c.ExecuteAsync("INSERT hd.Calendars(Code,Name,HoursJson) VALUES('SPAR','SPAR IT service desk hours',@h)", new { h = spHours }, tx);
        foreach (var (hd, hn) in Holidays) await c.ExecuteAsync("INSERT hd.Holidays(Day,Name) VALUES(@d,@n)", new { d = DateTime.Parse(hd), n = hn }, tx);

        // services
        var svc = new Dictionary<string, int>();
        foreach (var (code, name, desc, icon, ord, team, vend) in new[]
        {
            ("POS", "POS – point of sale", "Tills, POS software, receipt printers, scanners, scales, prices at the till, day-end", "pos", 10, "SPAR-L1", true),
            ("PAY", "Card payments", "Card terminal (PIN pad), settlement, QR and wallet payments", "card", 20, "SPAR-L1", false),
            ("BO", "Back office", "Receiving / GRN, orders, stock counts, reports, sales upload and end of day", "server", 30, "SPAR-L1", true),
            ("MDM", "Master data", "New items, price changes, promotions, barcodes, suppliers, POS users", "file", 40, "SPAR-MDM", false),
            ("NET", "Network and internet", "Internet down or slow, POS cannot reach the server, Wi-Fi", "plug", 50, "SPAR-NET", false),
            ("HW", "Hardware", "PCs, printers, UPS, scales – repair, replacement, maintenance", "tool", 60, "SPAR-FIELD", false),
            ("ACC", "Accounts and e-mail", "New users, passwords, mailboxes, access changes", "user", 70, "SPAR-L1", false),
            ("OTH", "Other / questions", "How-to questions, training, feedback and complaints", "help", 80, "SPAR-L1", false),
        })
            svc[code] = await Id("INSERT hd.Services(Code,Name,Description,Icon,SortOrder,DefaultTeamId,VendorOrgId,VendorEligible,Provider) VALUES(@code,@name,@desc,@icon,@order,@team,@vo,@ve,@provider)",
                new { code, name, desc, icon, order = ord, team = teams[team], vo = vend ? vendor : (int?)null, ve = vend, provider = vend ? "MYPOS" : "SPAR" }); // SRS: tills / POS system = myPOS

        var till = new F("till", "Till / POS number", true);
        var item = new[] { new F("itemCode", "Item code (if known)"), new F("barcode", "Barcode(s)", true), new F("description", "Item description", true), new F("supplier", "Supplier", true), new F("packSize", "Unit / pack size", true), new F("cost", "Cost price"), new F("price", "Selling price", true), new F("vat", "VAT applicable (yes / no)"), new F("effective", "Effective date", true, "date") };
        // (code, service, name, kind, keywords, severity, form, approval, target hours, team)
        var types = new (string, string, string, string, string, string, string?, bool, int?, string?)[]
        {
            ("POS_TILL", "POS", "Till not working or frozen", "INCIDENT", "till pos counter frozen hang stuck restart blank screen not starting billing machine down", "STORE", Form(till, new F("error", "Error message shown")), false, null, null),
            ("POS_SW", "POS", "POS software error or slow", "INCIDENT", "error message software slow login cashier user invoice void return refund discount crash", "PART", Form(new F("till", "Till / POS number"), new F("error", "Error message (if one is shown)")), false, null, null),
            ("POS_PRICE", "POS", "Wrong price or item not found at the till", "INCIDENT", "price wrong item not found plu barcode not found mismatch shelf price", "PART", Form(new F("itemCode", "Item code / barcode", true), new F("shelfPrice", "Shelf price"), new F("posPrice", "Price shown at the till")), false, null, null),
            ("POS_DAYEND", "POS", "Day-end / Z-report problem", "INCIDENT", "day end z report shift close end of day cashier declaration", "PART", Form(new F("date", "Business date", true, "date")), false, null, null),
            ("POS_PRINTER", "POS", "Receipt printer", "INCIDENT", "receipt printer bill print paper jam not printing faded thermal red light", "PART", Form(till), false, null, null),
            ("POS_SCANNER", "POS", "Barcode scanner", "INCIDENT", "scanner barcode scan not reading beep scanning gun", "PART", Form(till), false, null, null),
            ("POS_SCALE", "POS", "Weighing scale / label printer", "INCIDENT", "scale weighing weight label sticker printer fresh produce kg", "SLOW", Form(new F("scale", "Scale and where in the store")), false, null, null),
            ("POS_DRAWER", "POS", "Cash drawer", "INCIDENT", "cash drawer open not opening key locked", "SLOW", Form(till), false, null, null),
            ("PAY_TERMINAL", "PAY", "Card terminal (PIN pad) not working", "INCIDENT", "card payment terminal pin pad visa master bank declined transaction ecr swipe tap", "PART", Form(till, new F("bank", "Bank / terminal ID")), false, null, null),
            ("PAY_SETTLE", "PAY", "Card settlement / batch problem", "INCIDENT", "settlement batch card sales missing bank report reconciliation", "SLOW", Form(new F("date", "Business date", true, "date"), new F("bank", "Bank")), false, null, null),
            ("PAY_QR", "PAY", "QR / wallet payment problem", "INCIDENT", "qr lanka qr wallet frimi ezcash payment app", "SLOW", null, false, null, null),
            ("BO_GRN", "BO", "Stock receiving / GRN posting", "INCIDENT", "grn goods received note receiving posting delivery invoice stock in", "SLOW", Form(new F("grn", "GRN / delivery note number"), new F("supplier", "Supplier")), false, null, null),
            ("BO_ORDER", "BO", "Purchase orders / ordering", "INCIDENT", "purchase order po ordering replenishment auto order supplier order", "SLOW", Form(new F("po", "PO number"), new F("supplier", "Supplier")), false, null, null),
            ("BO_STOCK", "BO", "Stock count / inventory", "INCIDENT", "stock count inventory variance adjustment stock take negative stock", "SLOW", Form(new F("ref", "Count / document reference")), false, null, null),
            ("BO_REPORT", "BO", "Back-office report", "INCIDENT", "report sales report back office cannot open report wrong figures", "REQ", Form(new F("report", "Report name", true)), false, null, null),
            ("BO_UPLOAD", "BO", "Sales upload / end of day not received", "INCIDENT", "sales upload sync not updated day end server transfer missing sales eod", "PART", Form(new F("date", "Business date", true, "date")), false, null, null),
            ("BO_LOGIN", "BO", "Back-office PC or login", "INCIDENT", "back office pc computer login password locked user account system access", "SLOW", Form(new F("user", "User name affected")), false, null, null),
            ("MDM_NEWITEM", "MDM", "New item (article) creation", "REQUEST", "new item article create add product listing barcode new product", "REQ", Form(item), true, 16, null),
            ("MDM_PRICE", "MDM", "Price change", "REQUEST", "price change new price increase reduce selling price update", "REQ", Form(new F("itemCode", "Item code / barcode", true), new F("description", "Item description"), new F("oldPrice", "Current price"), new F("newPrice", "New price", true), new F("effective", "Effective date", true, "date"), new F("reason", "Reason")), true, 8, null),
            ("MDM_PROMO", "MDM", "Promotion set-up", "REQUEST", "promotion promo offer discount deal buy one get one bundle campaign", "REQ", Form(new F("promo", "Promotion name", true), new F("items", "Items / barcodes", true), new F("offer", "Offer (price, % or mechanic)", true), new F("start", "Start date", true, "date"), new F("end", "End date", true, "date")), true, 16, null),
            ("MDM_BARCODE", "MDM", "Add or change a barcode", "REQUEST", "barcode add change ean extra barcode multipack", "REQ", Form(new F("itemCode", "Item code", true), new F("barcode", "Barcode", true), new F("unit", "Unit / pack")), false, 8, null),
            ("MDM_DELIST", "MDM", "Block / delist an item", "REQUEST", "delist block discontinue stop selling remove item", "REQ", Form(new F("itemCode", "Item code / barcode", true), new F("effective", "Effective date", true, "date"), new F("reason", "Reason", true)), true, 8, null),
            ("MDM_SUPPLIER", "MDM", "Supplier master change", "REQUEST", "supplier vendor master bank details new supplier address", "REQ", Form(new F("supplier", "Supplier name / code", true), new F("change", "What to change", true)), true, 16, null),
            ("MDM_POSUSER", "MDM", "POS user (new, change, remove)", "REQUEST", "new user cashier user access create user remove user password reset pos user", "REQ", Form(new F("person", "Person name", true), new F("role", "Role (cashier, supervisor…)", true), new F("action", "New / change / remove", true)), false, 8, null),
            ("NET_DOWN", "NET", "Internet / network down", "INCIDENT", "internet down no connection network offline router modem link down", "STORE", Form(new F("isp", "Internet provider / line number")), false, null, null),
            ("NET_SLOW", "NET", "Internet slow", "INCIDENT", "internet slow speed lag network slow", "SLOW", null, false, null, null),
            ("NET_POS", "NET", "POS cannot connect to the server", "INCIDENT", "pos cannot connect server offline mode connection failed sync", "PART", Form(till), false, null, null),
            ("NET_WIFI", "NET", "Wi-Fi problem", "INCIDENT", "wifi wireless access point signal handheld", "SLOW", null, false, null, null),
            ("HW_PC", "HW", "PC or laptop fault", "INCIDENT", "pc computer laptop not starting blue screen monitor keyboard mouse", "PART", Form(new F("device", "Which PC")), false, null, null),
            ("HW_UPS", "HW", "UPS / power problem", "INCIDENT", "ups battery power backup beeping power cut", "PART", null, false, null, null),
            ("HW_REPLACE", "HW", "Hardware replacement or new device", "REQUEST", "replacement new device buy request hardware", "REQ", Form(new F("device", "Device needed", true), new F("reason", "Reason", true)), true, 40, null),
            ("HW_PM", "HW", "Preventive maintenance visit", "REQUEST", "maintenance visit cleaning service check", "REQ", Form(new F("date", "Preferred date", false, "date")), false, 40, null),
            ("ACC_NEWUSER", "ACC", "New user / access", "REQUEST", "new user account access email login create", "REQ", Form(new F("person", "Person name", true), new F("access", "Systems needed", true)), true, 16, null),
            ("ACC_PASSWORD", "ACC", "Password or locked account", "INCIDENT", "password locked forgot reset account login", "PART", Form(new F("user", "User name / system", true)), false, null, null),
            ("ACC_EMAIL", "ACC", "E-mail problem", "INCIDENT", "email outlook mailbox send receive", "SLOW", null, false, null, null),
            ("OTH_HOWTO", "OTH", "How-to question", "REQUEST", "how to question help guide", "REQ", null, false, 16, null),
            ("OTH_TRAINING", "OTH", "Training request", "REQUEST", "training learn new staff course", "REQ", Form(new F("topic", "Topic", true), new F("people", "How many people")), false, 40, null),
            ("OTH_COMPLAINT", "OTH", "Complaint or feedback", "REQUEST", "complaint feedback unhappy service suggestion", "REQ", null, false, 16, null),
            ("OTH_OTHER", "OTH", "Something else", "INCIDENT", "other problem issue", "SLOW", null, false, null, null),
        };
        var order = 0;
        foreach (var t in types)
            await c.ExecuteAsync("INSERT hd.RequestTypes(ServiceId,Code,Name,Kind,Keywords,DefaultSeverity,FormJson,ApprovalRequired,TargetHours,TeamId,SortOrder) VALUES(@s,@code,@name,@kind,@kw,@sev,@form,@appr,@target,@team,@order)",
                new { s = svc[t.Item2], code = t.Item1, name = t.Item3, kind = t.Item4, kw = t.Item5, sev = t.Item6, form = t.Item7, appr = t.Item8, target = t.Item9, team = t.Item10 == null ? (int?)null : teams[t.Item10], order = order += 10 }, tx);

        // targets in minutes (business minutes unless AllHours). Business day = 10 h on the SPAR calendar.
        foreach (var (party, plan, p, resp, rest, fix, all) in new[]
        {
            // SRS SLA-01 (24 x 7, SRS D-03): Critical 15 min / 4 h · High 1 h / 8 h · Medium 4 h / 1 day · Low 8 h / 3 days
            ("CUSTOMER", "STANDARD", 1, 15, 240, (int?)null, true), ("CUSTOMER", "STANDARD", 2, 60, 480, null, true), ("CUSTOMER", "STANDARD", 3, 240, 1440, null, true), ("CUSTOMER", "STANDARD", 4, 480, 4320, null, true),
            ("CUSTOMER", "PREMIUM", 1, 15, 240, null, true), ("CUSTOMER", "PREMIUM", 2, 60, 480, null, true), ("CUSTOMER", "PREMIUM", 3, 240, 1440, null, true), ("CUSTOMER", "PREMIUM", 4, 480, 4320, null, true),
            ("VENDOR", "STANDARD", 1, 15, 120, 2880, true), ("VENDOR", "STANDARD", 2, 30, 240, 7200, true), ("VENDOR", "STANDARD", 3, 240, 1200, null, false), ("VENDOR", "STANDARD", 4, 600, 3000, null, false),
        })
            await c.ExecuteAsync("INSERT hd.SlaPolicies(Party,SupportPlan,Priority,RespondMin,RestoreMin,FixMin,AllHours) VALUES(@party,@plan,@p,@resp,@rest,@fix,@all)", new { party, plan, p, resp, rest, fix, all }, tx);

        var now = DateTime.UtcNow;
        var kb = new (string Title, string Svc, string Symptoms, string Workaround, string Resolution, string Keywords)[]
        {
            ("Receipt printer shows a red light and does not print", "POS", "Red or blinking light on the receipt printer; bills are not printed.", "Open the cover, check the paper roll (shiny side down, towards the cutter), close firmly. Switch the printer off and on.", "Red light usually means cover open, paper out or cutter jam. 1. Open the cover and remove torn paper near the cutter. 2. Insert the roll correctly. 3. Close the cover until it clicks. 4. Switch off for 10 seconds and on again. If the light stays red, report it with a photo of the printer and the till number.", "receipt printer red light not printing paper jam cutter"),
            ("Barcode scanner beeps but the item is not found", "POS", "Scanner reads the barcode but the till says item not found.", "Key in the item code manually and continue the sale.", "The scanner works; the barcode is missing in master data. Raise a Master data › Add or change a barcode request with the item code and barcode (photo of the label helps).", "scanner barcode item not found plu"),
            ("Till is slow or frozen", "POS", "Till screen does not respond or is very slow.", "Finish or suspend the current sale if possible, then restart the till (Start › Restart). Do not switch off during a sale.", "If the till freezes again after restart, report it with the till number, the time and any error message. Do not reinstall or change settings.", "till frozen slow hang restart pos"),
            ("Card terminal declines all cards", "PAY", "Every card payment is declined or the terminal shows connection error.", "Ask customers to pay cash or by QR while the terminal is checked. Restart the terminal (hold the power key).", "Check the terminal's network or SIM signal and that the batch was settled last night. If all cards are still declined after restart, report it as 'store affected' – the bank may need to be contacted by SPAR IT.", "card terminal declined pin pad connection bank"),
            ("Internet down at the store", "NET", "No internet; POS works offline only or not at all.", "Restart the router: switch off, wait 30 seconds, switch on, wait 5 minutes.", "If the internet does not return, report it with the provider name and line number. SPAR IT contacts the provider.", "internet down router modem offline"),
        };
        var n = 0;
        foreach (var k in kb)
            await c.ExecuteAsync("INSERT hd.Knowledge(Number,Title,Audience,ServiceId,Symptoms,Workaround,Resolution,Keywords,Status,UpdatedAt) VALUES(@no,@t,'PUBLIC',@s,@sy,@w,@r,@kw,'PUBLISHED',@now)",
                new { no = $"KB-{++n:00000}", t = k.Title, s = svc[k.Svc], sy = k.Symptoms, w = k.Workaround, r = k.Resolution, kw = k.Keywords, now }, tx);
        await c.ExecuteAsync("INSERT hd.Counters(K,V) VALUES('KB',@n),('TICKET',0)", new { n }, tx);
        await tx.CommitAsync();
        log.LogInformation("Helpdesk starting data created: catalogue of {Types} request types, SLA policies, holidays and {Kb} articles.", types.Length, n);
    }

    /// <summary>Changes to the starting data for helpdesks that were set up with an earlier version (safe to run on every start).</summary>
    public static async Task UpgradeAsync(Db db, ILogger log)
    {
        await using var c = await db.OpenAsync();
        // v1.0.1: the exact error message is optional (stores often cannot read it)
        var n = await c.ExecuteAsync("UPDATE hd.RequestTypes SET FormJson=REPLACE(REPLACE(FormJson,'\"l\":\"Exact error message\",\"req\":true','\"l\":\"Error message (if one is shown)\",\"req\":false'),'\"l\":\"Exact error message\"','\"l\":\"Error message (if one is shown)\"') WHERE FormJson LIKE '%Exact error message%'");
        if (n > 0) log.LogInformation("Upgrade: error message made optional on {N} issue type(s).", n);
    }

    private static readonly (string, string)[] Holidays =
    [
        ("2026-01-03", "Duruthu Full Moon Poya Day"), ("2026-01-15", "Tamil Thai Pongal Day"), ("2026-02-01", "Navam Full Moon Poya Day"), ("2026-02-04", "National Day"),
        ("2026-02-15", "Mahasivarathri Day"), ("2026-03-02", "Medin Full Moon Poya Day"), ("2026-03-21", "Id-Ul-Fitr (Ramazan Festival Day)"), ("2026-04-01", "Bak Full Moon Poya Day"),
        ("2026-04-03", "Good Friday"), ("2026-04-13", "Day prior to Sinhala and Tamil New Year Day"), ("2026-04-14", "Sinhala and Tamil New Year Day"), ("2026-05-01", "May Day"),
        ("2026-05-28", "Id-Ul-Alha (Hadji Festival Day)"), ("2026-05-30", "Vesak Full Moon Poya Day"), ("2026-05-31", "Day following Vesak Full Moon Poya Day"), ("2026-06-29", "Poson Full Moon Poya Day"),
        ("2026-07-29", "Esala Full Moon Poya Day"), ("2026-08-26", "Milad-Un-Nabi (Holy Prophet's Birthday)"), ("2026-08-27", "Nikini Full Moon Poya Day"), ("2026-09-26", "Binara Full Moon Poya Day"),
        ("2026-10-25", "Vap Full Moon Poya Day"), ("2026-11-08", "Deepavali Festival Day"), ("2026-11-24", "Il Full Moon Poya Day"), ("2026-12-23", "Unduvap Full Moon Poya Day"),
        ("2026-12-25", "Christmas Day"), ("2027-02-04", "National Day"), ("2027-05-01", "May Day"), ("2027-12-25", "Christmas Day"),
    ];
}
