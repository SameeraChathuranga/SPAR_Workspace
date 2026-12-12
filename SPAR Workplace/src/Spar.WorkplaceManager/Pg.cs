using System.Diagnostics;
using System.Text;
using Npgsql;

namespace Spar.WorkplaceManager;

/// <summary>PostgreSQL helpers: connections with short time-outs, and the command line tools (pg_dump, pg_restore, psql).</summary>
internal static class Pg
{
    /// <summary>Connection string with a time-out, optionally to another database (e.g. "postgres" for server-wide queries).</summary>
    public static string Cs(string cs, int timeoutSeconds = 8, string? database = null)
    {
        var b = new NpgsqlConnectionStringBuilder(cs) { Timeout = timeoutSeconds, CommandTimeout = 60, Pooling = false };
        if (database != null) b.Database = database;
        return b.ConnectionString;
    }

    public static async Task<NpgsqlConnection> OpenAsync(string cs, int timeoutSeconds = 8, string? database = null)
    {
        var c = new NpgsqlConnection(Cs(cs, timeoutSeconds, database));
        await c.OpenAsync();
        return c;
    }

    public static async Task<object?> ScalarAsync(NpgsqlConnection c, string sql, params (string Name, object Value)[] ps)
    {
        await using var cmd = new NpgsqlCommand(sql, c) { CommandTimeout = 60 };
        foreach (var (n, v) in ps) cmd.Parameters.AddWithValue(n, v);
        return await cmd.ExecuteScalarAsync();
    }

    public static async Task ExecAsync(NpgsqlConnection c, string sql, int timeoutSeconds = 600, params (string Name, object Value)[] ps)
    {
        await using var cmd = new NpgsqlCommand(sql, c) { CommandTimeout = timeoutSeconds };
        foreach (var (n, v) in ps) cmd.Parameters.AddWithValue(n, v);
        await cmd.ExecuteNonQueryAsync();
    }

    /// <summary>Quotes a name for use as an SQL identifier (CREATE/DROP DATABASE take no parameters).</summary>
    public static string Ident(string name) => "\"" + name.Replace("\"", "\"\"") + "\"";

    /// <summary>
    /// Runs a PostgreSQL tool with the connection of <paramref name="cs"/> (host, port, user; the password goes through the
    /// PGPASSWORD environment variable of that process only). Output lines go to <paramref name="log"/>.
    /// </summary>
    public static async Task<(int Code, string Errors)> ToolAsync(string exe, string cs, IEnumerable<string> args, Action<string>? log = null, string? database = null)
    {
        if (!File.Exists(exe)) throw new InvalidOperationException($"{Path.GetFileName(exe)} was not found. Install PostgreSQL 17 (with its command line tools) on this computer.");
        var b = new NpgsqlConnectionStringBuilder(cs);
        var psi = new ProcessStartInfo(exe)
        {
            UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8,
        };
        foreach (var a in new[] { "--host", b.Host ?? "localhost", "--port", b.Port.ToString(), "--username", b.Username ?? "" }) psi.ArgumentList.Add(a);
        foreach (var a in args) psi.ArgumentList.Add(a);
        if (database != null) { psi.ArgumentList.Add("--dbname"); psi.ArgumentList.Add(database); }
        if (!string.IsNullOrEmpty(b.Password)) psi.Environment["PGPASSWORD"] = b.Password;
        psi.Environment["PGCONNECT_TIMEOUT"] = "15";
        var err = new StringBuilder();
        using var p = new Process { StartInfo = psi };
        p.OutputDataReceived += (_, e) => { if (!string.IsNullOrWhiteSpace(e.Data)) log?.Invoke(e.Data); };
        p.ErrorDataReceived += (_, e) => { if (!string.IsNullOrWhiteSpace(e.Data)) { err.AppendLine(e.Data); log?.Invoke(e.Data); } };
        p.Start(); p.BeginOutputReadLine(); p.BeginErrorReadLine();
        await p.WaitForExitAsync();
        return (p.ExitCode, err.ToString().Trim());
    }

    /// <summary>Full dump of one database in custom format (restore with pg_restore). Returns the file written.</summary>
    public static async Task<string> DumpAsync(Installation inst, string cs, string folder, string fileStem, Action<string>? log = null)
    {
        Directory.CreateDirectory(folder);
        var db = new NpgsqlConnectionStringBuilder(cs).Database ?? "database";
        var file = Path.Combine(folder, $"{fileStem}_{DateTime.Now:yyyyMMdd_HHmmss}.dump");
        var (code, errors) = await ToolAsync(inst.PgDump ?? "pg_dump.exe", cs, ["--format=custom", "--no-owner", "--file", file], log, db);
        if (code != 0) { try { File.Delete(file); } catch (IOException) { } throw new InvalidOperationException("pg_dump failed: " + errors); }
        return file;
    }

    /// <summary>Database name written in a dump file's header (null when the file is not a pg_dump custom-format file).</summary>
    public static async Task<string?> DumpDatabaseAsync(Installation inst, string file)
    {
        if (inst.PgRestore == null || !File.Exists(inst.PgRestore)) return null;
        var psi = new ProcessStartInfo(inst.PgRestore) { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
        psi.ArgumentList.Add("--list"); psi.ArgumentList.Add(file);
        using var p = Process.Start(psi)!;
        var text = await p.StandardOutput.ReadToEndAsync();
        await p.WaitForExitAsync();
        if (p.ExitCode != 0) return null;
        var line = text.Split('\n').FirstOrDefault(l => l.TrimStart(';', ' ').StartsWith("dbname:", StringComparison.OrdinalIgnoreCase));
        return line?.Split(':', 2)[1].Trim();
    }
}
