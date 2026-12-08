namespace Spar.Helpdesk.Data;

/// <summary>
/// Live events without a client library: each open app holds one Server-Sent Events connection (/api/live) and is told when
/// something changed for its person; it then fetches the change through the normal, permission-checked API. No ticket data
/// travels on this connection. Works through Cloudflare Tunnel and on iPhone; polling in the app remains the fallback.
/// </summary>
public static class LiveHub
{
    private const int MaxConnections = 1000;
    private static readonly Dictionary<int, HashSet<Conn>> People = [];
    private static int _count;
    public sealed class Conn(int? ticket) { public readonly SemaphoreSlim Gate = new(0, 1); public readonly int? Ticket = ticket; public volatile bool Mine; public volatile bool TicketChanged; }
    private static readonly HashSet<Conn> All = [];

    public static Conn? Join(int userId, int? ticket)
    {
        lock (All)
        {
            if (_count >= MaxConnections) return null;
            if (!People.TryGetValue(userId, out var set)) People[userId] = set = [];
            var c = new Conn(ticket); set.Add(c); All.Add(c); _count++;
            return c;
        }
    }
    public static void Leave(int userId, Conn c)
    {
        lock (All)
        {
            All.Remove(c);
            if (People.TryGetValue(userId, out var set) && set.Remove(c)) { _count--; if (set.Count == 0) People.Remove(userId); }
        }
    }
    private static void Later(Action act) => _ = Task.Delay(600).ContinueWith(_ => { lock (All) act(); }, TaskScheduler.Default);
    private static void Wake(Conn c) { if (c.Gate.CurrentCount == 0) c.Gate.Release(); }
    /// <summary>New notification or read change for these people. Called inside the transaction, so it goes out just after the commit.</summary>
    public static void Signal(IEnumerable<int> userIds)
    {
        var ids = userIds.ToArray();
        Later(() => { foreach (var id in ids) if (People.TryGetValue(id, out var set)) foreach (var c in set) { c.Mine = true; Wake(c); } });
    }
    /// <summary>The ticket changed: apps showing it reload it (the connection for a ticket is permission-checked when it is opened).</summary>
    public static void TicketChanged(int ticketId) => Later(() => { foreach (var c in All) if (c.Ticket == ticketId) { c.TicketChanged = true; Wake(c); } });
}
