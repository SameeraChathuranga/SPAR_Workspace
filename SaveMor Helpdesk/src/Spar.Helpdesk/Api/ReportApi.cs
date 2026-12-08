using System.Text.Json.Nodes;
using Dapper;
using Spar.Helpdesk.Data;

namespace Spar.Helpdesk.Api;

public static class ReportApi
{
    public static void Map(RouteGroupBuilder api)
    {
        // dashboard: IR owners / managers see their stores, vendors their tickets, SPAR everything – filters in the query string
        api.MapGet("/reports/dashboard", async (HttpContext ctx, Reports reports) =>
        {
            var a = TicketApi.Me(ctx);
            if (a.Role is Roles.IrStaff or Roles.VendorAgent) return U.Msg(403, "Reports are for owners, managers, coordinators and SPAR IT.");
            var f = new JsonObject(); foreach (var (k, v) in ctx.Request.Query) f[k] = v.ToString();
            var rows = await reports.LoadAsync(a, f);
            DateTime? from = DateTime.TryParse(U.Str(f["from"]), out var x) ? x.Date : null, to = DateTime.TryParse(U.Str(f["to"]), out var y) ? y.Date : null;
            return Results.Json(reports.Dashboard(rows, a, from, to));
        });

        api.MapGet("/reports/fields", (HttpContext ctx) => { var a = TicketApi.Me(ctx); return Results.Json(Reports.Fields.Where(f => !f.StaffOnly || !a.Ir).Select(f => new { f.Key, f.Label, f.Type })); });
        // reports leaving the system are written in the audit log
        api.MapPost("/reports/exported", async (HttpContext ctx, Db db) =>
        {
            var a = TicketApi.Me(ctx); var b = await U.Body(ctx) ?? new JsonObject();
            await using var c = await db.OpenAsync();
            await Notify.Audit(c, null, a.Id, a.Ip, "REPORT_EXPORTED", "Report", null, U.Clip(U.Str(b["title"]), 150) + " · " + U.Clip(U.Str(b["format"]), 10) + " · " + (U.Int(b["rows"]) ?? 0) + " rows");
            return Results.Json(new { ok = true });
        });

        api.MapPost("/reports/run", async (HttpContext ctx, Reports reports) =>
        {
            var a = TicketApi.Me(ctx);
            if (a.Role is Roles.IrStaff or Roles.VendorAgent) return U.Msg(403, "Reports are for owners, managers, coordinators and SPAR IT.");
            var def = await U.Body(ctx) ?? new JsonObject();
            var rows = await reports.LoadAsync(a, def["scope"] as JsonObject ?? new JsonObject());
            return Results.Json(Reports.Run(rows, def, a));
        });

        api.MapGet("/reports/saved", async (HttpContext ctx, Db db) =>
        {
            var a = TicketApi.Me(ctx);
            await using var c = await db.OpenAsync();
            // shared reports are visible inside the same organisation type (SPAR with SPAR, an IR organisation with itself)
            return Results.Json(await c.QueryAsync("""
                SELECT r.Id,r.Name,r.Shared,r.Definition,r.UpdatedAt,r.OwnerId,u.Name AS Owner FROM hd.SavedReports r JOIN hd.Users u ON u.Id=r.OwnerId
                WHERE r.OwnerId=@Id OR (r.Shared=1 AND u.OrgId=@OrgId) OR (r.Shared=1 AND @spar=1 AND u.OrgId IN (SELECT Id FROM hd.Organisations WHERE Type='SPAR')) ORDER BY r.Name
                """, new { a.Id, a.OrgId, spar = a.Spar ? 1 : 0 }));
        });
        api.MapPost("/reports/saved", async (HttpContext ctx, Db db) =>
        {
            var a = TicketApi.Me(ctx); var b = await U.Body(ctx); if (b == null) return U.Msg(400, "The request is not valid.");
            var name = U.Clip(U.Str(b["name"]), 100); if (name.Length < 2) return U.Msg(400, "Give the report a name.");
            var def = (b["definition"] as JsonObject)?.ToJsonString() ?? "{}"; if (def.Length > 20000) return U.Msg(400, "The report is too large.");
            await using var c = await db.OpenAsync();
            var id = U.Int(b["id"]);
            if (id is int existing)
            {
                if (await c.ExecuteAsync("UPDATE hd.SavedReports SET Name=@name,Shared=@shared,Definition=@def,UpdatedAt=SYSUTCDATETIME() WHERE Id=@existing AND (OwnerId=@me OR @admin=1)", new { name, shared = U.Bool(b["shared"]), def, existing, me = a.Id, admin = a.Admin ? 1 : 0 }) == 0) return U.Msg(403, "You can only change your own reports.");
            }
            else id = await c.ExecuteScalarAsync<int>("INSERT hd.SavedReports(OwnerId,Name,Shared,Definition,UpdatedAt) VALUES(@me,@name,@shared,@def,SYSUTCDATETIME()); SELECT CAST(SCOPE_IDENTITY() AS INT)", new { me = a.Id, name, shared = U.Bool(b["shared"]), def });
            return Results.Json(new { id });
        });
        api.MapDelete("/reports/saved/{id:int}", async (HttpContext ctx, int id, Db db) =>
        {
            var a = TicketApi.Me(ctx);
            await using var c = await db.OpenAsync();
            return await c.ExecuteAsync("DELETE hd.SavedReports WHERE Id=@id AND (OwnerId=@me OR @admin=1)", new { id, me = a.Id, admin = a.Admin ? 1 : 0 }) == 0 ? U.Msg(403, "You can only delete your own reports.") : Results.Json(new { ok = true });
        });
    }
}
