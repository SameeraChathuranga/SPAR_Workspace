namespace Spar.Workplace;

/// <summary>
/// Live or test site (configuration <c>Site:Mode</c> = Live | Test; Live when missing).
/// A live site refuses mass deletion (reset to sample data, clear data, import) – only a backup restore started on the
/// server may replace data. A test site allows everything, shows a TEST banner and does not send e-mail / SMS / WhatsApp
/// to people (unless <c>Site:SendMessages</c> = true), because it often holds a copy of the live data.
/// </summary>
public static class Site
{
    public const int MaxLiveDeletes = 25;
    public static bool IsTest(IConfiguration c) => string.Equals(c["Site:Mode"]?.Trim(), "Test", StringComparison.OrdinalIgnoreCase);
    public static string Mode(IConfiguration c) => IsTest(c) ? "TEST" : "LIVE";
    public static bool SendsMessages(IConfiguration c) => !IsTest(c) || c.GetValue("Site:SendMessages", false);
}
