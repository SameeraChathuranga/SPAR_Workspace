using System.Text.Json.Nodes;
using Dapper;

namespace Spar.Helpdesk.Data;

public sealed record TestDataResult(bool Loaded, string Message, string? Password, object[] Users, int Tickets);

/// <summary>
/// Training data for the TEST site only (Admin › Test site): an IR company with three stores and devices, one user per
/// role (all with the same training password) and tickets in different states, created through the normal ticket rules.
/// Loading twice does nothing. The live site refuses this (ExtraApi checks Site:Mode).
/// </summary>
public static class TestData
{
    public const string Password = "Training2026SaveMor";

    public static async Task<TestDataResult> LoadAsync(Db db, Tickets tickets, Actor admin, string link)
    {
        int orgId, vendorId, sparOrg; var users = new List<object>(); var ids = new Dictionary<string, (int Id, int Org, string Role, string Name)>();
        await using (var c = await db.OpenAsync())
        {
            if (await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.Organisations WHERE Code='TRN'") > 0)
                return new TestDataResult(false, "The training data is already loaded (organisation TRN). Sign in with the trn.* user names.", Password, [], 0);
            await using var tx = c.BeginTransaction();
            orgId = await c.ExecuteScalarAsync<int>("INSERT hd.Organisations(Type,Code,Name,SupportPlan,Phone,Email,Address,Notes) OUTPUT INSERTED.Id VALUES('IR','TRN','Training Traders (Pvt) Ltd','STANDARD','011 000 0000','training@example.lk','Training only','Test-site training data')", transaction: tx);
            vendorId = await c.ExecuteScalarAsync<int?>("SELECT TOP 1 Id FROM hd.Organisations WHERE Type='VENDOR' AND Status='ACTIVE' ORDER BY Id", transaction: tx)
                ?? await c.ExecuteScalarAsync<int>("INSERT hd.Organisations(Type,Code,Name,Notes) OUTPUT INSERTED.Id VALUES('VENDOR','TRNV','Training Retail Systems (vendor)','Test-site training data')", transaction: tx);
            sparOrg = await c.ExecuteScalarAsync<int>("SELECT TOP 1 Id FROM hd.Organisations WHERE Type='SPAR' ORDER BY Id", transaction: tx);
            var sites = new Dictionary<string, int>();
            foreach (var (code, name, city) in new[] { ("TRN-COL", "SaveMor Colombo 7 (training)", "Colombo"), ("TRN-KUR", "SaveMor Kurunegala (training)", "Kurunegala"), ("TRN-MAT", "SaveMor Matara (training)", "Matara") })
            {
                var sid = await c.ExecuteScalarAsync<int>("INSERT hd.Sites(OrgId,Code,Name,Address,City,Region,Phone,OpeningHours) OUTPUT INSERTED.Id VALUES(@orgId,@code,@name,@addr,@city,'Training','011 000 0000','08:00–22:00')",
                    new { orgId, code, name, addr = "No. 1, Main Street, " + city, city }, tx);
                sites[code] = sid;
                foreach (var (kind, item, model) in new[] { ("TILL", "Till 1", "POS-X 15\""), ("TILL", "Till 2", "POS-X 15\""), ("PRINTER", "Receipt printer 1", "TM-T88"), ("PINPAD", "Card terminal 1", "PIN pad"), ("ROUTER", "Router", "4G router") })
                    await c.ExecuteAsync("INSERT hd.SiteItems(SiteId,Kind,Name,Model,Serial,Version) VALUES(@sid,@kind,@item,@model,@serial,'1.0')", new { sid, kind, item, model, serial = code + "-" + item.Replace(" ", "") }, tx);
            }
            var (hash, salt) = Auth.HashPw(Password);
            foreach (var (user, name, role, org, site) in new[]
            {
                ("trn.owner", "Training Owner", Roles.IrOwner, orgId, (string?)null), ("trn.manager", "Training Manager (Colombo)", Roles.IrManager, orgId, "TRN-COL"),
                ("trn.staff", "Training Cashier (Kurunegala)", Roles.IrStaff, orgId, "TRN-KUR"), ("trn.agent", "Training SPAR IT Agent", Roles.Agent, sparOrg, null),
                ("trn.vendor", "Training Vendor Agent", Roles.VendorAgent, vendorId, null),
            })
            {
                if (await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM hd.Users WHERE UserName=@user", new { user }, tx) > 0) continue;
                var uid = await c.ExecuteScalarAsync<int>("INSERT hd.Users(OrgId,UserName,Name,Mobile,JobTitle,Role,Status,PasswordHash,PasswordSalt,PasswordIter,PasswordSetAt,MustChange,NotifyEmail,CreatedBy) OUTPUT INSERTED.Id VALUES(@org,@user,@name,'077 000 0000','Training',@role,'ACTIVE',@hash,@salt,@iter,SYSUTCDATETIME(),0,0,@by)",
                    new { org, user, name, role, hash, salt, iter = Auth.Iter, by = admin.Id }, tx);
                if (site != null) await c.ExecuteAsync("INSERT hd.UserSites(UserId,SiteId) VALUES(@uid,@s)", new { uid, s = sites[site] }, tx);
                ids[user] = (uid, org, role, name); users.Add(new { userName = user, name, role = Roles.All[role].Label });
            }
            await tx.CommitAsync();

            // tickets through the normal rules
            var types = (await c.QueryAsync<(string Code, int Id)>("SELECT Code,Id FROM hd.RequestTypes")).ToDictionary(x => x.Code, x => x.Id);
            Actor A(string u) { var x = ids[u]; return new Actor(x.Id, x.Org, Roles.All[x.Role].Org, x.Role, x.Name, u, null, "training"); }
            var made = new Dictionary<string, int>();
            async Task New(string key, string user, string type, string site, string title, string desc, string sev, JsonObject? form = null)
            {
                if (!ids.ContainsKey(user) || !types.TryGetValue(type, out var rt)) return;
                var b = new JsonObject { ["requestTypeId"] = rt, ["siteId"] = sites[site], ["title"] = title, ["description"] = desc, ["severity"] = sev, ["contactPhone"] = "077 123 4567", ["form"] = form ?? new JsonObject() };
                var (status, _, id, _) = await tickets.CreateAsync(A(user), b, link);
                if (status == 200 && id > 0) made[key] = id;
            }
            await New("t1", "trn.manager", "POS_TILL", "TRN-COL", "Till 2 frozen at checkout", "Till 2 stopped responding during a sale at 10:15. Restarted once, froze again.", "PART", new JsonObject { ["till"] = "2" });
            await New("t2", "trn.manager", "POS_PRINTER", "TRN-COL", "Receipt printer shows a red light", "Printer on till 1 has a red light; no receipts are printed.", "PART", new JsonObject { ["till"] = "1" });
            await New("t3", "trn.manager", "MDM_PRICE", "TRN-COL", "Price change – Anchor milk powder 400 g", "New supplier price from Monday.", "REQ", new JsonObject { ["itemCode"] = "4790000000017", ["newPrice"] = "1150", ["effective"] = DateTime.Today.AddDays(3).ToString("yyyy-MM-dd") });
            await New("t4", "trn.staff", "NET_DOWN", "TRN-KUR", "No internet since morning", "Router lights are red. POS works offline only.", "STORE", new JsonObject { ["isp"] = "SLT 011 000 0000" });
            await New("t5", "trn.staff", "PAY_TERMINAL", "TRN-KUR", "Card terminal declines all cards", "Every card payment is declined since 9 am. Customers pay cash.", "PART", new JsonObject { ["till"] = "1" });
            await New("t6", "trn.owner", "BO_GRN", "TRN-MAT", "GRN for Cargills delivery will not post", "Error when posting GRN 4521.", "SLOW", new JsonObject { ["grn"] = "4521", ["supplier"] = "Cargills" });
            await New("t7", "trn.staff", "ACC_PASSWORD", "TRN-KUR", "Cashier locked out of POS", "Cashier user CASH03 is locked after wrong passwords.", "PART", new JsonObject { ["user"] = "CASH03" });
            await New("t8", "trn.owner", "HW_UPS", "TRN-MAT", "UPS beeping continuously", "UPS behind the back-office PC beeps every few seconds.", "PART");
            await New("t9", "trn.staff", "OTH_HOWTO", "TRN-KUR", "How do I print the day-end report?", "New cashier needs the steps.", "REQ");
            await New("t10", "trn.owner", "POS_SCANNER", "TRN-MAT", "Barcode scanner not reading", "Scanner on till 2 beeps but nothing appears.", "SLOW", new JsonObject { ["till"] = "2" });
            var agent = ids.ContainsKey("trn.agent") ? A("trn.agent") : null;
            async Task Act(Actor? who, string key, string action, JsonObject b) { if (who != null && made.TryGetValue(key, out var id)) await tickets.ActionAsync(who, id, action, b, link); }
            foreach (var k in new[] { "t1", "t2", "t4", "t5", "t7", "t8" }) await Act(agent, k, "take", new JsonObject());
            await Act(agent, "t2", "wait", new JsonObject { ["reason"] = "Please send a photo of the printer light and the paper roll." });
            await Act(agent, "t1", "handoff", new JsonObject { ["vendorOrgId"] = vendorId, ["reason"] = "Till 2 freezes during card sales after the last update; restart does not help. POS version 1.0.", ["vendorMayReply"] = false });
            await Act(agent, "t4", "resolve", new JsonObject { ["code"] = "FIXED", ["reason"] = "The provider fixed a line fault. Internet is back; please check the POS is online." });
            await Act(ids.ContainsKey("trn.staff") ? A("trn.staff") : null, "t4", "confirm", new JsonObject { ["score"] = 4, ["reason"] = "Working again, thank you." });
            await Act(agent, "t7", "resolve", new JsonObject { ["code"] = "CONFIG", ["reason"] = "CASH03 is unlocked. The cashier can sign in with the temporary password given by phone." });
            await Act(agent, "t8", "resolve", new JsonObject { ["code"] = "HARDWARE", ["reason"] = "UPS battery replaced by the field engineer." });
            return new TestDataResult(true, $"Training data loaded: 1 organisation, 3 stores, {users.Count} users, {made.Count} tickets.", Password, users.ToArray(), made.Count);
        }
    }
}
