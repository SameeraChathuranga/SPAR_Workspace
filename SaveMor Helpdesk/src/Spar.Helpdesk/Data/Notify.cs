using System.Net;
using System.Net.Mail;
using System.Text;
using Dapper;
using Microsoft.Data.SqlClient;

namespace Spar.Helpdesk.Data;

/// <summary>In-app notifications, the e-mail queue and the audit trail.</summary>
public sealed class Notify
{
    private readonly Db _db;
    private readonly Settings _settings;
    private readonly ILogger<Notify> _log;
    private readonly bool _test;

    public Notify(Db db, Settings settings, ILogger<Notify> log, IConfiguration cfg)
    {
        _db = db; _settings = settings; _log = log;
        _test = string.Equals(cfg["Site:Mode"], "Test", StringComparison.OrdinalIgnoreCase);
    }

    public static Task Audit(SqlConnection c, SqlTransaction? tx, int? userId, string? ip, string action, string? entity, object? entityId, string? details) =>
        c.ExecuteAsync("INSERT hd.Audit(At,UserId,Ip,Action,Entity,EntityId,Details) VALUES(SYSUTCDATETIME(),@userId,@ip,@action,@entity,@id,@details)",
            new { userId, ip, action, entity, id = entityId?.ToString(), details = U.Clip(details, 2000) }, tx);

    /// <summary>Notify people in the app and (if they allow it and e-mail is set up) by e-mail. Runs inside the caller's transaction.</summary>
    public async Task ToUsersAsync(SqlConnection c, SqlTransaction? tx, IEnumerable<int> userIds, string title, string body, int? ticketId, string? link)
    {
        var ids = userIds.Distinct().ToArray(); if (ids.Length == 0) return;
        var people = await c.QueryAsync<(int Id, string? Email, bool NotifyEmail, string Status)>("SELECT Id,Email,NotifyEmail,Status FROM hd.Users WHERE Id IN @ids", new { ids }, tx);
        LiveHub.Signal(ids);
        var queuedPush = false;
        foreach (var p in people.Where(p => p.Status == "ACTIVE"))
        {
            await c.ExecuteAsync("IF NOT EXISTS(SELECT 1 FROM hd.Notifications WHERE UserId=@u AND Title=@t AND ISNULL(TicketId,0)=ISNULL(@tk,0) AND ReadAt IS NULL AND CreatedAt>DATEADD(SECOND,-60,SYSUTCDATETIME())) INSERT hd.Notifications(UserId,Title,Body,TicketId,CreatedAt) VALUES(@u,@t,@b,@tk,SYSUTCDATETIME())", new { u = p.Id, t = U.Clip(title, 200), b = U.Clip(body, 1000), tk = ticketId }, tx);
            // phone notification (only when the person turned them on for a device); sent after the transaction commits
            var url = ticketId is int tid ? "/#/ticket/" + tid : link is { } l && l.IndexOf('#') is var h and >= 0 ? "/" + l[h..] : "/";
            // a locked phone shows no ticket content: only the ticket number; the app opens it after checking permission
            var ticketNo = System.Text.RegularExpressions.Regex.Match(title, @"\b(TK|SM)-[\d-]+").Value;
            await PushService.QueueAsync(c, tx, p.Id, "SaveMor Partner Portal", (ticketNo.Length > 0 ? ticketNo + ": new" : "New") + " update. Open the app to view it.", url);
            queuedPush = true;
            if (p.NotifyEmail && !string.IsNullOrWhiteSpace(p.Email)) await QueueMailAsync(c, tx, p.Email!, title, body, link);
        }
        // the caller commits right after this; wake the sender shortly afterwards (it also checks every few seconds)
        if (queuedPush) _ = Task.Delay(700).ContinueWith(_ => PushService.Wake.Release(), TaskScheduler.Default);
    }

    public async Task QueueMailAsync(SqlConnection c, SqlTransaction? tx, string to, string subject, string body, string? link)
    {
        // test site: never write to real people (the message is kept as SKIPPED for checking)
        var status = _test ? "SKIPPED" : "QUEUED";
        await c.ExecuteAsync("INSERT hd.OutboundMail(Recipient,Subject,Body,Link,Status,CreatedAt,NextTryAt) VALUES(@to,@s,@b,@l,@st,SYSUTCDATETIME(),SYSUTCDATETIME())",
            new { to = U.Clip(to, 200), s = U.Clip(subject, 300), b = body, l = link, st = status }, tx);
    }

    /// <summary>Sends queued e-mails (background worker). Retries with back-off; gives up after 6 attempts.</summary>
    public async Task SendQueuedAsync(CancellationToken ct)
    {
        if (!_settings.MailReady) return;
        await using var c = await _db.OpenAsync();
        var rows = (await c.QueryAsync<(int Id, string Recipient, string Subject, string Body, string? Link, int Attempts)>(
            "SELECT TOP 20 Id,Recipient,Subject,Body,Link,Attempts FROM hd.OutboundMail WHERE Status='QUEUED' AND NextTryAt<=SYSUTCDATETIME() ORDER BY Id")).ToList();
        foreach (var m in rows)
        {
            try
            {
                await SendAsync(m.Recipient, m.Subject, m.Body, m.Link, ct);
                await c.ExecuteAsync("UPDATE hd.OutboundMail SET Status='SENT',SentAt=SYSUTCDATETIME(),Attempts=Attempts+1 WHERE Id=@Id", new { m.Id });
            }
            catch (Exception e) when (e is SmtpException or InvalidOperationException or IOException or FormatException)
            {
                var a = m.Attempts + 1;
                await c.ExecuteAsync("UPDATE hd.OutboundMail SET Status=@st,Attempts=@a,LastError=@err,NextTryAt=DATEADD(MINUTE,@wait,SYSUTCDATETIME()) WHERE Id=@Id",
                    new { m.Id, st = a >= 6 ? "FAILED" : "QUEUED", a, err = U.Clip(e.Message, 1000), wait = Math.Min(240, 5 * a * a) });
                _log.LogWarning("E-mail to {To} failed (attempt {A}): {E}", m.Recipient, a, e.Message);
            }
        }
    }

    public async Task SendAsync(string to, string subject, string body, string? link, CancellationToken ct)
    {
        var m = _settings.Get("mail"); var b = _settings.Get("branding");
        using var msg = new MailMessage { From = new MailAddress(U.Str(m["fromAddress"]), U.Str(m["fromName"])), Subject = subject, Body = body + (string.IsNullOrEmpty(link) ? "" : "\n\nOpen: " + link), BodyEncoding = Encoding.UTF8, SubjectEncoding = Encoding.UTF8 };
        msg.To.Add(to);
        var primary = WebUtility.HtmlEncode(U.Str(b["primary"])); var dark = WebUtility.HtmlEncode(U.Str(b["dark"]));
        var html = $"""
            <div style="font-family:Segoe UI,Arial,sans-serif;max-width:580px;border:1px solid #DDE2DF;border-radius:8px;overflow:hidden">
              <div style="background:{primary};color:#fff;padding:14px 18px;border-bottom:4px solid {dark};font-size:16px;font-weight:600">{WebUtility.HtmlEncode(U.Str(b["portalTitle"]))}</div>
              <div style="padding:16px 18px;color:#1E2421;font-size:14px;line-height:1.5"><p style="margin:0 0 8px;font-weight:600">{WebUtility.HtmlEncode(subject)}</p>
              <p style="margin:0 0 14px;white-space:pre-wrap">{WebUtility.HtmlEncode(body)}</p>
              {(string.IsNullOrEmpty(link) ? "" : $"<a href=\"{WebUtility.HtmlEncode(link)}\" style=\"display:inline-block;background:{primary};color:#fff;text-decoration:none;padding:8px 16px;border-radius:6px\">Open the helpdesk</a>")}</div>
              <div style="padding:10px 18px;background:#F7F9F8;color:#5A6560;font-size:11px">{WebUtility.HtmlEncode(U.Str(b["name"]))} · {WebUtility.HtmlEncode(U.Str(b["support"]))}. Automatic message – reply in the helpdesk, not to this e-mail.</div></div>
            """;
        msg.AlternateViews.Add(AlternateView.CreateAlternateViewFromString(html, Encoding.UTF8, "text/html"));
#pragma warning disable SYSLIB0014
        using var smtp = new SmtpClient(U.Str(m["host"]), U.Int(m["port"]) ?? 587) { EnableSsl = U.Bool(m["tls"]), DeliveryMethod = SmtpDeliveryMethod.Network, Timeout = 30000 };
#pragma warning restore SYSLIB0014
        var user = U.Str(m["user"]);
        if (user.Length > 0) smtp.Credentials = new NetworkCredential(user, _settings.MailPassword());
        await smtp.SendMailAsync(msg, ct);
    }
}
