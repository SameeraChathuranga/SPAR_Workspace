using System.Net;
using System.Net.Http.Headers;
using System.Net.Mail;
using System.Text;
using System.Text.Json.Nodes;

namespace Spar.Workplace.Notify;

public sealed record OutMessage(string Channel, string Recipient, string Subject, string Body, string Link);

/// <summary>Sends one message on one channel. Throws with a readable message when the provider refuses it.</summary>
public sealed class Senders(IHttpClientFactory http)
{
    public async Task SendAsync(ChannelSettings s, OutMessage m, CancellationToken ct)
    {
        switch (m.Channel)
        {
            case "EMAIL": await EmailAsync(s.Email, m, ct); break;
            case "SMS": await SmsAsync(s.Sms, m, ct); break;
            case "WHATSAPP": await WhatsAppAsync(s.WhatsApp, s.Sms.NumberFormat, m, ct); break;
            default: throw new InvalidOperationException("Unknown channel " + m.Channel);
        }
    }

    // ------------------------------------------------------------------ e-mail (SMTP, e.g. Microsoft 365 smtp.office365.com:587 STARTTLS)
    private static async Task EmailAsync(ChannelSettings.EmailSettings e, OutMessage m, CancellationToken ct)
    {
        if (!e.Enabled) throw new InvalidOperationException("E-mail is not switched on.");
        if (string.IsNullOrWhiteSpace(e.Host) || string.IsNullOrWhiteSpace(e.FromAddress)) throw new InvalidOperationException("E-mail server or sender address is missing.");
        using var msg = new MailMessage { From = new MailAddress(e.FromAddress, e.FromName is "SPAR Central" or "SPAR Lifecycle" or "" ? "SPAR Workplace" : e.FromName),   // product name since 3.15
            Subject = m.Subject, IsBodyHtml = false, Body = m.Body + (m.Link.Length > 0 ? "\n\nOpen SPAR: " + m.Link : ""), BodyEncoding = Encoding.UTF8, SubjectEncoding = Encoding.UTF8 };
        msg.To.Add(m.Recipient);
        msg.AlternateViews.Add(AlternateView.CreateAlternateViewFromString(EmailHtml(m), Encoding.UTF8, "text/html")); // mail apps show the last (richest) part
#pragma warning disable SYSLIB0014 // SmtpClient is fine for authenticated relay to Microsoft 365 / company SMTP
        using var smtp = new SmtpClient(e.Host, e.Port) { EnableSsl = e.UseTls, DeliveryMethod = SmtpDeliveryMethod.Network, Timeout = 30000 };
#pragma warning restore SYSLIB0014
        if (!string.IsNullOrEmpty(e.User)) smtp.Credentials = new NetworkCredential(e.User, e.Password);
        await smtp.SendMailAsync(msg, ct);
    }

    private static string EmailHtml(OutMessage m) => $"""
        <div style="font-family:Segoe UI,Arial,sans-serif;max-width:560px;border:1px solid #DDE2DF;border-radius:8px;overflow:hidden">
          <div style="background:#00843E;color:#fff;padding:14px 18px;border-bottom:4px solid #E4253A;font-size:16px;font-weight:600">SPAR Workplace</div>
          <div style="padding:16px 18px;color:#1E2421;font-size:14px;line-height:1.5"><p style="margin:0 0 8px;font-weight:600">{WebUtility.HtmlEncode(m.Subject)}</p>
          <p style="margin:0 0 14px;white-space:pre-wrap">{WebUtility.HtmlEncode(m.Body)}</p>
          {(m.Link.Length > 0 ? $"<a href=\"{WebUtility.HtmlEncode(m.Link)}\" style=\"display:inline-block;background:#00843E;color:#fff;text-decoration:none;padding:8px 16px;border-radius:6px\">Open SPAR</a>" : "")}</div>
          <div style="padding:10px 18px;background:#F7F9F8;color:#5A6560;font-size:11px">Automatic message from SPAR Workplace · SPAR Sri Lanka. Change which messages you receive in SPAR › your initials › Notification settings.</div></div>
        """;

    // ------------------------------------------------------------------ SMS (any HTTP gateway)
    private async Task SmsAsync(ChannelSettings.SmsSettings s, OutMessage m, CancellationToken ct)
    {
        if (!s.Enabled) throw new InvalidOperationException("SMS is not switched on.");
        if (string.IsNullOrWhiteSpace(s.Url)) throw new InvalidOperationException("SMS gateway address is missing.");
        var text = (m.Subject + ": " + m.Body).Replace("\r", " ").Replace("\n", " ");
        if (m.Link.Length > 0 && text.Length + m.Link.Length < 300) text += " " + m.Link;
        if (text.Length > 300) text = text[..297] + "...";
        var to = FormatNumber(m.Recipient, s.NumberFormat);
        await HttpAsync(s.Method, s.Url, s.Body, s.ContentType, s.Headers, s.SuccessContains, new() { ["to"] = to, ["message"] = text, ["from"] = s.SenderId, ["apiKey"] = s.ApiKey }, ct);
    }

    // ------------------------------------------------------------------ WhatsApp (Meta Cloud API template message, or provider HTTP API)
    private async Task WhatsAppAsync(ChannelSettings.WhatsAppSettings w, string numberFormat, OutMessage m, CancellationToken ct)
    {
        if (!w.Enabled) throw new InvalidOperationException("WhatsApp is not switched on.");
        var to = FormatNumber(m.Recipient, "94");
        var text = m.Body.Replace("\r", " ").Replace("\n", " ");
        if (text.Length > 900) text = text[..897] + "...";
        if (w.Mode == "Generic")
        {
            await HttpAsync("POST", w.Url, w.Body, "application/json", w.Headers, "", new() { ["to"] = to, ["message"] = m.Subject + ": " + text, ["subject"] = m.Subject, ["link"] = m.Link, ["apiKey"] = w.AccessToken }, ct);
            return;
        }
        if (string.IsNullOrWhiteSpace(w.PhoneNumberId) || string.IsNullOrWhiteSpace(w.AccessToken)) throw new InvalidOperationException("WhatsApp phone number ID or access token is missing.");
        // business-initiated messages must use a template approved by Meta: body {{1}} = subject, {{2}} = message, {{3}} = link
        var payload = new JsonObject
        {
            ["messaging_product"] = "whatsapp", ["to"] = to, ["type"] = "template",
            ["template"] = new JsonObject
            {
                ["name"] = w.TemplateName, ["language"] = new JsonObject { ["code"] = w.TemplateLanguage },
                ["components"] = new JsonArray(new JsonObject
                {
                    ["type"] = "body",
                    ["parameters"] = new JsonArray(
                        new JsonObject { ["type"] = "text", ["text"] = Short(m.Subject, 200) },
                        new JsonObject { ["type"] = "text", ["text"] = Short(text, 700) },
                        new JsonObject { ["type"] = "text", ["text"] = m.Link.Length > 0 ? m.Link : "-" }),
                }),
            },
        };
        using var req = new HttpRequestMessage(HttpMethod.Post, $"https://graph.facebook.com/{w.ApiVersion}/{w.PhoneNumberId}/messages") { Content = new StringContent(payload.ToJsonString(), Encoding.UTF8, "application/json") };
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", w.AccessToken);
        using var res = await http.CreateClient("notify").SendAsync(req, ct);
        var body = await res.Content.ReadAsStringAsync(ct);
        if (!res.IsSuccessStatusCode) throw new InvalidOperationException($"WhatsApp refused the message ({(int)res.StatusCode}): {Short(body, 300)}");
    }

    private async Task HttpAsync(string method, string url, string bodyTemplate, string contentType, string headers, string successContains, Dictionary<string, string> v, CancellationToken ct)
    {
        string Fill(string t, bool forUrl) => v.Aggregate(t ?? "", (acc, kv) => acc.Replace("{" + kv.Key + "}", forUrl ? Uri.EscapeDataString(kv.Value ?? "") : JsonEscape(kv.Value ?? "")));
        using var req = new HttpRequestMessage(method.Equals("POST", StringComparison.OrdinalIgnoreCase) ? HttpMethod.Post : HttpMethod.Get, Fill(url, true));
        if (req.Method == HttpMethod.Post) req.Content = new StringContent(Fill(bodyTemplate, false), Encoding.UTF8, string.IsNullOrWhiteSpace(contentType) ? "application/json" : contentType);
        foreach (var line in (headers ?? "").Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            var i = line.IndexOf(':'); if (i <= 0) continue;
            req.Headers.TryAddWithoutValidation(line[..i].Trim(), Fill(line[(i + 1)..].Trim(), false));
        }
        using var res = await http.CreateClient("notify").SendAsync(req, ct);
        var body = await res.Content.ReadAsStringAsync(ct);
        if (!res.IsSuccessStatusCode) throw new InvalidOperationException($"The gateway refused the message ({(int)res.StatusCode}): {Short(body, 300)}");
        if (!string.IsNullOrWhiteSpace(successContains) && !body.Contains(successContains, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("The gateway answered without the expected confirmation: " + Short(body, 300));
    }

    /// <summary>Sri Lankan numbers: 0771234567 / +94 77 123 4567 / 94771234567 → chosen format.</summary>
    public static string FormatNumber(string raw, string format)
    {
        var d = new string((raw ?? "").Where(char.IsDigit).ToArray());
        if (d.StartsWith("0") && d.Length == 10) d = "94" + d[1..];
        if (d.Length == 9 && d.StartsWith("7")) d = "94" + d;
        return format switch { "0" => d.StartsWith("94") ? "0" + d[2..] : d, "+94" => "+" + d, _ => d };
    }
    private static string JsonEscape(string s) => System.Text.Json.JsonSerializer.Serialize(s)[1..^1];
    private static string Short(string s, int n) => s.Length <= n ? s : s[..(n - 3)] + "...";
}
