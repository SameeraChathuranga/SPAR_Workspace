using System.Collections.Concurrent;
using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json.Nodes;
using Spar.Workplace.Data;

namespace Spar.Workplace.Security;

/// <summary>Short-lived, single-use proofs that a user has just re-entered their password.</summary>
public sealed class ConfirmationService
{
    private static readonly TimeSpan Life = TimeSpan.FromMinutes(10);
    private readonly ConcurrentDictionary<string, (string UserId, DateTime Expires)> _tokens = new(StringComparer.Ordinal);

    public string Issue(string userId)
    {
        foreach (var kv in _tokens.Where(kv => kv.Value.Expires < DateTime.UtcNow)) _tokens.TryRemove(kv.Key, out _);
        var token = "CNF-" + Convert.ToHexString(RandomNumberGenerator.GetBytes(16));
        _tokens[token] = (userId, DateTime.UtcNow + Life);
        return token;
    }

    public bool IsValid(string token, string userId) =>
        token.Length > 0 && _tokens.TryGetValue(token, out var t) && t.UserId == userId && t.Expires > DateTime.UtcNow;

    public void Consume(IEnumerable<string> tokens) { foreach (var t in tokens) _tokens.TryRemove(t, out _); }
}

/// <summary>
/// Server-side identity rules for employee records:
///  • Sri Lankan NICs must be valid (old 9+V/X or new 12-digit format);
///  • a person registered with a passport instead of a NIC (foreign employee) needs a fresh password confirmation
///    and the EMP_ID_APPROVE permission; other users can only file an approval request (also password-confirmed);
///  • only approvers can approve or reject such requests.
/// </summary>
public static class IdentityRules
{
    public const string ApprovePermission = "EMP_ID_APPROVE";

    public static bool IsPassportPerson(JsonObject o) =>
        Json.Str(o["idType"]) == "PASSPORT" || (Json.Str(o["nicOriginal"]).Trim().Length == 0 && Json.Str(o["passportNo"]).Trim().Length > 0);

    /// <returns>null when allowed, otherwise the reason. May rewrite confirmation fields (sets <paramref name="changed"/>).</returns>
    public static string? Check(Actor actor, IReadOnlySet<string> perms, string c, JsonObject? before, JsonObject after,
        ConfirmationService confirmations, HashSet<string> usedTokens, bool bulkAdministration, ref bool changed)
    {
        // whole-data imports and restores by data administrators carry records that were confirmed when first created
        if (bulkAdministration && perms.Contains("DATA_ADMIN")) return null;
        bool admin = perms.Contains("DATA_ADMIN") || perms.Contains("LEGACY_IMPORT");

        if (c == "employeeMasters")
        {
            // PDPA retention: anonymising a former employee is irreversible – data protection officer + fresh password
            if (Json.Bool(after["anonymised"]) && (before == null || !Json.Bool(before["anonymised"])))
            {
                if (!perms.Contains(ScopeFilter.DataProtectionPermission) && !perms.Contains("DATA_ADMIN"))
                    return "Only a data protection officer can anonymise personal data.";
                return UseToken(actor, after, "anonymiseConfirmation", confirmations, usedTokens, ref changed);
            }
            if (before != null && Json.Bool(before["anonymised"]))
                return "This person's data has been anonymised and cannot be changed.";
            if (IsPassportPerson(after))
            {
                bool identityChanged = before == null || !IsPassportPerson(before)
                    || Json.Str(before["passportNo"]) != Json.Str(after["passportNo"]) || Json.Str(before["nationality"]) != Json.Str(after["nationality"]);
                if (!identityChanged) return null;
                if (!perms.Contains(ApprovePermission))
                    return "An employee registered with a passport (no NIC) must be approved by an administrator. Submit it for approval instead.";
                return UseToken(actor, after, "identityConfirmation", confirmations, usedTokens, ref changed);
            }
            var nic = Json.Str(after["nicOriginal"]);
            bool nicChanged = before == null || Json.Str(before["nicOriginal"]) != nic;
            if (nicChanged && !admin)
            {
                var r = SriLankaNic.Parse(nic);
                if (!r.Ok) return r.Error;
            }
            return null;
        }

        if (c == "employeeIdApprovals")
        {
            var status = Json.Str(after["status"]);
            if (before == null)
            {
                if (!perms.Contains("EMP_CREATE")) return "You cannot register employees.";
                if (status != "PENDING") return "A new approval request must start as pending.";
                return UseToken(actor, after, "requestConfirmation", confirmations, usedTokens, ref changed);
            }
            if (Json.Str(before["status"]) != status)
            {
                if (status == "CANCELLED" && Json.Str(before["requestedBy"]) == actor.Id) return null; // requester withdraws
                if (!perms.Contains(ApprovePermission)) return "Only an administrator can approve or reject foreign employee registrations.";
                if (status == "APPROVED") return UseToken(actor, after, "decisionConfirmation", confirmations, usedTokens, ref changed);
            }
            return null;
        }
        return null;
    }

    private static string? UseToken(Actor actor, JsonObject o, string field, ConfirmationService confirmations, HashSet<string> used, ref bool changed)
    {
        // always a fresh server-issued token: text copied from an earlier confirmation is never accepted
        var token = Json.Str(o[field]);
        if (!confirmations.IsValid(token, actor.Id))
            return "Your password confirmation is missing or has expired. Confirm with your password again.";
        used.Add(token);
        o[field] = $"Password confirmed by {actor.Code} at {DateTime.Now.ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture)} ({TimeZoneInfo.Local.StandardName})";
        changed = true;
        return null;
    }
}
