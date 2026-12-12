using System.Diagnostics;
using System.IO.Compression;
using Dapper;
using Npgsql;

namespace Spar.Workplace.Data;

/// <summary>Point-in-time copies of all data (same format as the application's export), gzip-compressed in the backups
/// table. They complement – they do not replace – database dumps (pg_dump), which this service can also take.</summary>
public sealed class BackupService
{
    private readonly Db _db;
    private readonly RecordStore _store;
    private readonly IConfiguration _cfg;

    public BackupService(Db db, RecordStore store, IConfiguration cfg) { _db = db; _store = store; _cfg = cfg; }

    public sealed record BackupInfo(int Id, DateTime TakenAt, string TakenBy, string Kind, string? Label, long SizeBytes);

    private const string Cols = "id, taken_at AS takenat, taken_by AS takenby, kind, label, size_bytes AS sizebytes";

    public async Task<BackupInfo> CreateAsync(string kind, string? label, string by)
    {
        var json = _store.ExportJson();
        using var ms = new MemoryStream();
        await using (var gz = new GZipStream(ms, CompressionLevel.Optimal, leaveOpen: true)) await gz.WriteAsync(json);
        await using var c = await _db.OpenAsync();
        var id = await c.ExecuteScalarAsync<int>(
            "INSERT INTO backups (taken_by, kind, label, size_bytes, content) VALUES (@by, @kind, @label, @size, @content) RETURNING id",
            new { by, kind, label, size = (long)json.Length, content = ms.ToArray() });
        var keep = _cfg.GetValue("Backups:KeepAutomatic", 14);
        await c.ExecuteAsync("DELETE FROM backups WHERE kind = 'AUTO' AND id NOT IN (SELECT id FROM backups WHERE kind = 'AUTO' ORDER BY id DESC LIMIT @keep)", new { keep });
        return (await ListAsync()).First(b => b.Id == id);
    }

    public async Task<List<BackupInfo>> ListAsync()
    {
        await using var c = await _db.OpenAsync();
        return (await c.QueryAsync<BackupInfo>($"SELECT {Cols} FROM backups ORDER BY id DESC")).ToList();
    }

    public async Task<byte[]?> GetJsonAsync(int id)
    {
        await using var c = await _db.OpenAsync();
        var bytes = await c.QuerySingleOrDefaultAsync<byte[]>("SELECT content FROM backups WHERE id = @id", new { id });
        if (bytes == null) return null;
        await using var gz = new GZipStream(new MemoryStream(bytes), CompressionMode.Decompress);
        using var outp = new MemoryStream();
        await gz.CopyToAsync(outp);
        return outp.ToArray();
    }

    /// <summary>
    /// Full database dump with pg_dump (custom format, restore with pg_restore) into Backups:DumpFolder, keeping
    /// Backups:DumpKeepDays days. pg_dump is taken from Backups:PgDumpPath, else from the PATH (Linux packages, Docker
    /// image and the Windows installer all provide it). Nothing happens when no folder is configured.
    /// </summary>
    public async Task<string?> DumpIfDueAsync(ILogger log, bool force = false)
    {
        var folder = _cfg["Backups:DumpFolder"];
        if (string.IsNullOrWhiteSpace(folder)) return null;
        Directory.CreateDirectory(folder);
        var newest = Directory.GetFiles(folder, "*.dump").Select(File.GetLastWriteTimeUtc).DefaultIfEmpty(DateTime.MinValue).Max();
        if (!force && DateTime.UtcNow - newest < TimeSpan.FromHours(_cfg.GetValue("Backups:AutomaticEveryHours", 24))) return null;

        var cs = new NpgsqlConnectionStringBuilder(_cfg.GetConnectionString("Workplace"));
        var path = Path.Combine(folder, $"{cs.Database}_{DateTime.Now:yyyyMMdd_HHmmss}.dump");   // local time, as shown on the screen
        var exe = _cfg["Backups:PgDumpPath"] is { Length: > 0 } p ? p : "pg_dump";
        var psi = new ProcessStartInfo(exe) { RedirectStandardError = true, UseShellExecute = false, CreateNoWindow = true };
        foreach (var a in new[] { "--format=custom", "--no-owner", "--file", path, "--host", cs.Host ?? "localhost", "--port", cs.Port.ToString(), "--username", cs.Username ?? "", cs.Database ?? "" })
            psi.ArgumentList.Add(a);
        if (!string.IsNullOrEmpty(cs.Password)) psi.Environment["PGPASSWORD"] = cs.Password;   // never on the command line
        using var proc = Process.Start(psi) ?? throw new InvalidOperationException("pg_dump could not be started.");
        var err = await proc.StandardError.ReadToEndAsync();
        await proc.WaitForExitAsync();
        if (proc.ExitCode != 0) { try { File.Delete(path); } catch (IOException) { } throw new InvalidOperationException("pg_dump failed: " + err.Trim()); }
        log.LogInformation("Database dump written to {Path}.", path);

        var keep = TimeSpan.FromDays(_cfg.GetValue("Backups:DumpKeepDays", 30));
        foreach (var f in Directory.GetFiles(folder, cs.Database + "_*.dump").Where(f => DateTime.UtcNow - File.GetLastWriteTimeUtc(f) > keep))
            try { File.Delete(f); } catch (IOException e) { log.LogWarning(e, "Could not delete old dump {File}.", f); } catch (UnauthorizedAccessException e) { log.LogWarning(e, "Could not delete old dump {File}.", f); }
        return path;
    }

    /// <summary>When the newest database dump was written (null when dumps are not configured or none exists yet).</summary>
    public DateTime? LastDump()
    {
        var folder = _cfg["Backups:DumpFolder"];
        if (string.IsNullOrWhiteSpace(folder) || !Directory.Exists(folder)) return null;
        var files = Directory.GetFiles(folder, "*.dump");
        return files.Length == 0 ? null : files.Max(File.GetLastWriteTimeUtc);
    }

    public async Task<DateTime?> LastAutomaticAsync()
    {
        await using var c = await _db.OpenAsync();
        return await c.ExecuteScalarAsync<DateTime?>("SELECT max(taken_at) FROM backups WHERE kind = 'AUTO'");
    }
}

/// <summary>Takes an automatic backup once a day (configurable).</summary>
public sealed class AutoBackupWorker(BackupService backups, RecordStore store, IConfiguration cfg, ILogger<AutoBackupWorker> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        var every = TimeSpan.FromHours(cfg.GetValue("Backups:AutomaticEveryHours", 24));
        if (every <= TimeSpan.Zero) return;
        // the database is connected in the background at start-up: wait for it (up to 5 minutes) so the first check is
        // not skipped and then delayed by the 30-minute interval
        for (var i = 0; i < 30 && store.IsEmpty && !stop.IsCancellationRequested; i++)
            try { await Task.Delay(TimeSpan.FromSeconds(10), stop); } catch (TaskCanceledException) { return; }
        while (!stop.IsCancellationRequested)
        {
            try
            {
                // nothing to back up until the database is connected and set up
                var last = store.IsEmpty ? DateTime.UtcNow : await backups.LastAutomaticAsync();
                if (!store.IsEmpty && (last == null || DateTime.UtcNow - last.Value >= every))
                {
                    var b = await backups.CreateAsync("AUTO", "Automatic daily backup", "SYSTEM");
                    log.LogInformation("Automatic backup {Id} taken ({Size} bytes).", b.Id, b.SizeBytes);
                }
            }
            catch (Exception e) { log.LogError(e, "Automatic backup failed."); }
            try { if (!store.IsEmpty) await backups.DumpIfDueAsync(log); }
            catch (Exception e) { log.LogError(e, "Database dump failed. Check Backups:DumpFolder (writable by the service) and that pg_dump is installed."); }
            try { await Task.Delay(TimeSpan.FromMinutes(30), stop); } catch (TaskCanceledException) { }
        }
    }
}
