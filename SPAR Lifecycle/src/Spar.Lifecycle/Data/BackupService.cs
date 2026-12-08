using System.IO.Compression;
using Dapper;

namespace Spar.Lifecycle.Data;

/// <summary>Point-in-time copies of all data (same format as the application's export), gzip-compressed in dbo.Backups.
/// These complement – they do not replace – regular SQL Server database backups.</summary>
public sealed class BackupService
{
    private readonly Db _db;
    private readonly RecordStore _store;
    private readonly IConfiguration _cfg;

    public BackupService(Db db, RecordStore store, IConfiguration cfg) { _db = db; _store = store; _cfg = cfg; }

    public sealed record BackupInfo(int Id, DateTime TakenAt, string TakenBy, string Kind, string? Label, long SizeBytes);

    public async Task<BackupInfo> CreateAsync(string kind, string? label, string by)
    {
        var json = _store.ExportJson();
        using var ms = new MemoryStream();
        await using (var gz = new GZipStream(ms, CompressionLevel.Optimal, leaveOpen: true)) await gz.WriteAsync(json);
        await using var c = await _db.OpenAsync();
        var id = await c.ExecuteScalarAsync<int>("""
            INSERT dbo.Backups(TakenAt,TakenBy,Kind,Label,SizeBytes,Content) OUTPUT INSERTED.Id VALUES(SYSUTCDATETIME(),@by,@kind,@label,@size,@content)
            """, new { by, kind, label, size = (long)json.Length, content = ms.ToArray() });
        var keep = _cfg.GetValue("Backups:KeepAutomatic", 14);
        await c.ExecuteAsync("DELETE dbo.Backups WHERE Kind='AUTO' AND Id NOT IN (SELECT TOP (@keep) Id FROM dbo.Backups WHERE Kind='AUTO' ORDER BY Id DESC)", new { keep });
        return (await ListAsync()).First(b => b.Id == id);
    }

    public async Task<List<BackupInfo>> ListAsync()
    {
        await using var c = await _db.OpenAsync();
        return (await c.QueryAsync<BackupInfo>("SELECT Id,TakenAt,TakenBy,Kind,Label,SizeBytes FROM dbo.Backups ORDER BY Id DESC")).ToList();
    }

    public async Task<byte[]?> GetJsonAsync(int id)
    {
        await using var c = await _db.OpenAsync();
        var bytes = await c.QuerySingleOrDefaultAsync<byte[]>("SELECT Content FROM dbo.Backups WHERE Id=@id", new { id });
        if (bytes == null) return null;
        await using var gz = new GZipStream(new MemoryStream(bytes), CompressionMode.Decompress);
        using var outp = new MemoryStream();
        await gz.CopyToAsync(outp);
        return outp.ToArray();
    }

    /// <summary>Native SQL Server full backup (.bak) into Backups:SqlBackupFolder, keeping Backups:SqlBackupKeepDays days.
    /// The SQL Server service account writes the file, so it needs write access to that folder.</summary>
    public async Task<string?> SqlBackupIfDueAsync(ILogger log, bool force = false)
    {
        var folder = _cfg["Backups:SqlBackupFolder"];
        if (string.IsNullOrWhiteSpace(folder)) return null;
        Directory.CreateDirectory(folder);
        var newest = Directory.GetFiles(folder, "*.bak").Select(File.GetLastWriteTimeUtc).DefaultIfEmpty(DateTime.MinValue).Max();
        if (!force && DateTime.UtcNow - newest < TimeSpan.FromHours(_cfg.GetValue("Backups:AutomaticEveryHours", 24))) return null;

        await using var c = await _db.OpenAsync();
        var dbName = c.Database;
        var path = Path.Combine(folder, $"{dbName}_{DateTime.Now:yyyyMMdd_HHmmss}.bak");
        await c.ExecuteAsync("BACKUP DATABASE @db TO DISK=@path WITH INIT, CHECKSUM, NAME=@name", new { db = dbName, path, name = "SPAR Lifecycle automatic backup" }, commandTimeout: 3600);
        log.LogInformation("SQL Server backup written to {Path}.", path);

        var keep = TimeSpan.FromDays(_cfg.GetValue("Backups:SqlBackupKeepDays", 30));
        foreach (var f in Directory.GetFiles(folder, dbName + "_*.bak").Where(f => DateTime.UtcNow - File.GetLastWriteTimeUtc(f) > keep))
            try { File.Delete(f); } catch (IOException e) { log.LogWarning(e, "Could not delete old backup {File}.", f); } catch (UnauthorizedAccessException e) { log.LogWarning(e, "Could not delete old backup {File}.", f); }
        return path;
    }

    public async Task<DateTime?> LastAutomaticAsync()
    {
        await using var c = await _db.OpenAsync();
        return await c.ExecuteScalarAsync<DateTime?>("SELECT MAX(TakenAt) FROM dbo.Backups WHERE Kind='AUTO'");
    }
}

/// <summary>Takes an automatic backup once a day (configurable).</summary>
public sealed class AutoBackupWorker(BackupService backups, RecordStore store, IConfiguration cfg, ILogger<AutoBackupWorker> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        var every = TimeSpan.FromHours(cfg.GetValue("Backups:AutomaticEveryHours", 24));
        if (every <= TimeSpan.Zero) return;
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
            try { if (!store.IsEmpty) await backups.SqlBackupIfDueAsync(log); }
            catch (Exception e) { log.LogError(e, "SQL Server backup failed. Check that the SQL Server service account can write to Backups:SqlBackupFolder."); }
            try { await Task.Delay(TimeSpan.FromMinutes(30), stop); } catch (TaskCanceledException) { }
        }
    }
}
