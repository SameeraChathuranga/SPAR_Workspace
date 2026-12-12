using System.Data;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Dapper;
using Npgsql;
using NpgsqlTypes;
using Spar.Workplace.Security;

namespace Spar.Workplace.Data;

/// <summary>
/// Authoritative store for every application record. The records table (JSONB documents) is the durable copy; an in-memory mirror
/// serves reads. All writes go through <see cref="ApplyAsync"/>, one at a time, inside a SQL transaction,
/// with optimistic version checks, permission rules and a full history row per change.
/// </summary>
public sealed partial class RecordStore
{
    private readonly Db _db;
    private readonly CredentialStore _creds;
    private readonly ConfirmationService _confirm;
    private readonly ILogger<RecordStore> _log;
    private readonly IConfiguration _cfg;
    private readonly SemaphoreSlim _write = new(1, 1);
    private readonly ReaderWriterLockSlim _rw = new();
    private readonly Dictionary<string, Dictionary<string, Rec>> _data = new(StringComparer.Ordinal);
    private readonly Dictionary<string, HashSet<string>> _permCache = new(StringComparer.Ordinal);
    private long _seq;

    public RecordStore(Db db, CredentialStore creds, ConfirmationService confirm, IConfiguration cfg, ILogger<RecordStore> log)
    { _db = db; _creds = creds; _confirm = confirm; _cfg = cfg; _log = log; }

    public long Seq => Interlocked.Read(ref _seq);

    /// <summary>Raised after each successful save (outside all locks): collection, id, new JSON (null when deleted), created.</summary>
    public event Action<List<(string C, string Id, string? Json, bool IsNew)>>? Committed;

    [GeneratedRegex("^[A-Za-z_][A-Za-z0-9_]{0,63}$")] private static partial Regex CollectionName();

    public async Task LoadAsync()
    {
        await using var c = await _db.OpenAsync();
        var rows = await c.QueryAsync<(string Collection, string Id, string? Data, int Version, long Seq, long FirstSeq, bool IsDeleted)>(
            "SELECT collection, id, data::text AS data, version, seq, first_seq, is_deleted FROM records", commandTimeout: 300);
        _rw.EnterWriteLock();
        try
        {
            _data.Clear(); _permCache.Clear(); long max = 0;
            foreach (var r in rows)
            {
                Col(r.Collection)[r.Id] = new Rec { Json = r.IsDeleted ? null : r.Data, Version = r.Version, Seq = r.Seq, FirstSeq = r.FirstSeq, Deleted = r.IsDeleted };
                if (r.Seq > max) max = r.Seq;
            }
            _seq = max;
        }
        finally { _rw.ExitWriteLock(); }
        _log.LogInformation("Loaded {Count} records (sequence {Seq}).", _data.Values.Sum(d => d.Count), _seq);
    }

    private Dictionary<string, Rec> Col(string c)
    {
        if (!_data.TryGetValue(c, out var d)) _data[c] = d = new Dictionary<string, Rec>(StringComparer.Ordinal);
        return d;
    }

    public bool IsEmpty
    {
        get { _rw.EnterReadLock(); try { return !_data.Values.Any(d => d.Values.Any(r => !r.Deleted)); } finally { _rw.ExitReadLock(); } }
    }

    /// <summary>Live records of one collection, parsed.</summary>
    public List<JsonObject> List(string c)
    {
        _rw.EnterReadLock();
        try
        {
            if (!_data.TryGetValue(c, out var d)) return new();
            return d.Values.Where(r => !r.Deleted && r.Json != null).OrderBy(r => r.FirstSeq).Select(r => Json.Obj(r.Json)!).ToList();
        }
        finally { _rw.ExitReadLock(); }
    }

    public JsonObject? Get(string c, string id)
    {
        _rw.EnterReadLock();
        try { return _data.TryGetValue(c, out var d) && d.TryGetValue(id, out var r) && !r.Deleted ? Json.Obj(r.Json) : null; }
        finally { _rw.ExitReadLock(); }
    }

    // ------------------------------------------------------------------ permissions (mirrors permsOf())

    public IReadOnlySet<string> PermsOf(string userId)
    {
        lock (_permCache) if (_permCache.TryGetValue(userId, out var hit)) return hit;
        var set = ComputePerms(userId, c => List(c));
        lock (_permCache) _permCache[userId] = set;
        return set;
    }

    public static HashSet<string> ComputePerms(string userId, Func<string, List<JsonObject>> list)
    {
        static bool Active(JsonObject o) => Json.Str(o["status"]) == "ACTIVE";
        var roles = list("systemRoles").Where(Active).Select(r => Json.Str(r["id"])).ToHashSet();
        var mine = list("userRoleAssignments").Where(a => Active(a) && Json.Str(a["userId"]) == userId)
            .Select(a => Json.Str(a["roleId"])).Where(roles.Contains).ToHashSet();
        var perms = list("permissions").Where(Active).ToDictionary(p => Json.Str(p["id"]), p => Json.Str(p["code"]));
        var set = new HashSet<string>(StringComparer.Ordinal);
        foreach (var rp in list("rolePermissions"))
            if (Active(rp) && mine.Contains(Json.Str(rp["roleId"])) && perms.TryGetValue(Json.Str(rp["permissionId"]), out var code))
                set.Add(code);
        // permissions given to or taken from one person on top of their roles (a removal wins over a role)
        var known = new HashSet<string>(perms.Values, StringComparer.Ordinal);
        var own = list("userPermissions").Where(x => Active(x) && Json.Str(x["userId"]) == userId && known.Contains(Json.Str(x["permissionCode"]))).ToList();
        foreach (var x in own) if (Json.Str(x["effect"]) != "DENY") set.Add(Json.Str(x["permissionCode"]));
        foreach (var x in own) if (Json.Str(x["effect"]) == "DENY") set.Remove(Json.Str(x["permissionCode"]));
        return set;
    }

    // ------------------------------------------------------------------ read scope (cached per user, rebuilt when scope inputs change)

    private readonly Dictionary<string, (long Version, string Day, ScopeFilter Filter)> _filters = new(StringComparer.Ordinal);
    private long _filterVersion;

    public ScopeFilter FilterFor(string userId)
    {
        var ver = Interlocked.Read(ref _filterVersion);
        var day = DateTime.Now.ToString("yyyy-MM-dd");   // delegations start and end on dates: rebuild at least once a day
        lock (_filters) if (_filters.TryGetValue(userId, out var hit) && hit.Version == ver && hit.Day == day) return hit.Filter;
        var f = ScopeFilter.Build(userId, PermsOf(userId), c => List(c));
        lock (_filters) _filters[userId] = (ver, day, f);
        return f;
    }

    private static string CanonicalNic(string nic) => SriLankaNic.Parse(nic) is { Ok: true } r ? r.Canonical : SriLankaNic.Clean(nic);

    public JsonObject? FindUserByCode(string code)
        => List("users").FirstOrDefault(u => string.Equals(Json.Str(u["code"]), code.Trim(), StringComparison.OrdinalIgnoreCase) && Json.Str(u["status"]) == "ACTIVE");

    // ------------------------------------------------------------------ reads for the browser

    /// <summary>Writes the whole data set: {"seq":n,"cols":{"name":[[id,version,data],...]}}.</summary>
    public byte[] SnapshotJson(int auditLimit, int notificationLimit, ScopeFilter? filter = null)
    {
        using var ms = new MemoryStream();
        _rw.EnterReadLock();
        try
        {
            using var w = new Utf8JsonWriter(ms, Json.WriterOptions);
            w.WriteStartObject();
            w.WriteNumber("seq", _seq);
            w.WriteStartObject("cols");
            foreach (var (c, d) in _data)
            {
                IEnumerable<KeyValuePair<string, Rec>> live = d.Where(kv => !kv.Value.Deleted);
                live = AccessRules.NewestFirst.Contains(c) ? live.OrderByDescending(kv => kv.Value.FirstSeq) : live.OrderBy(kv => kv.Value.FirstSeq);
                // only what this user may see (store scope, masking) – see ScopeFilter
                var shown = live.Select(kv => (Id: kv.Key, R: kv.Value, Json: filter == null ? kv.Value.Json : filter.Present(c, kv.Key, kv.Value.Json!))).Where(x => x.Json != null);
                if (c == "audit") shown = shown.Take(auditLimit);
                if (c == "notifications") shown = shown.Take(notificationLimit);
                w.WriteStartArray(c);
                foreach (var x in shown)
                {
                    w.WriteStartArray(); w.WriteStringValue(x.Id); w.WriteNumberValue(x.R.Version); w.WriteRawValue(x.Json!, skipInputValidation: true); w.WriteEndArray();
                }
                w.WriteEndArray();
            }
            w.WriteEndObject();
            w.WriteEndObject();
        }
        finally { _rw.ExitReadLock(); }
        return ms.ToArray();
    }

    /// <summary>Changes after <paramref name="since"/>: [[c,id,version,data|null],...] in sequence order.</summary>
    public void WriteChanges(Utf8JsonWriter w, long since, ISet<long>? exclude = null, ScopeFilter? filter = null)
    {
        _rw.EnterReadLock();
        try
        {
            var list = new List<(long seq, string c, string id, Rec r)>();
            foreach (var (c, d) in _data)
                foreach (var (id, r) in d)
                    if (r.Seq > since && (exclude == null || !exclude.Contains(r.Seq))) list.Add((r.Seq, c, id, r));
            w.WriteStartArray();
            foreach (var x in list.OrderBy(x => x.seq))
            {
                w.WriteStartArray(); w.WriteStringValue(x.c); w.WriteStringValue(x.id); w.WriteNumberValue(x.r.Version);
                // a record this user may not (or no longer) see is sent as a removal
                var json = x.r.Deleted || x.r.Json == null ? null : filter == null ? x.r.Json : filter.Present(x.c, x.id, x.r.Json);
                if (json == null) w.WriteNullValue(); else w.WriteRawValue(json, skipInputValidation: true);
                w.WriteEndArray();
            }
            w.WriteEndArray();
        }
        finally { _rw.ExitReadLock(); }
    }

    /// <summary>Full export in the application's own file format (used for backups).</summary>
    public byte[] ExportJson()
    {
        using var ms = new MemoryStream();
        _rw.EnterReadLock();
        try
        {
            using var w = new Utf8JsonWriter(ms, Json.WriterOptions);
            w.WriteStartObject();
            if (_data.TryGetValue("__doc", out var docs))
                foreach (var (id, r) in docs.Where(kv => !kv.Value.Deleted && kv.Key != "__collections")) { w.WritePropertyName(id); w.WriteRawValue(r.Json!, true); }
            // every known collection is written, including empty ones – the application expects all arrays to exist
            var names = new SortedSet<string>(_data.Keys.Where(k => k != "__doc"), StringComparer.Ordinal);
            if (docs != null && docs.TryGetValue("__collections", out var known) && !known.Deleted && JsonNode.Parse(known.Json!) is JsonArray list)
                foreach (var n in list) if (Json.Str(n) is { Length: > 0 } s) names.Add(s);
            foreach (var c in names)
            {
                IEnumerable<Rec> live = _data.TryGetValue(c, out var d) ? d.Values.Where(r => !r.Deleted) : [];
                live = AccessRules.NewestFirst.Contains(c) ? live.OrderByDescending(r => r.FirstSeq) : live.OrderBy(r => r.FirstSeq);
                w.WriteStartArray(c);
                foreach (var r in live) w.WriteRawValue(r.Json!, true);
                w.WriteEndArray();
            }
            w.WriteEndObject();
        }
        finally { _rw.ExitReadLock(); }
        return ms.ToArray();
    }

    // ------------------------------------------------------------------ writes

    private sealed class Planned
    {
        public required string C, Id;
        public string? Json;          // null = delete
        public string? PrevJson;
        public Rec? Cur;
        public bool ServerChanged;
        public long Seq; public int Version; public long FirstSeq;
    }

    public async Task<ApplyResult> ApplyAsync(Actor actor, IReadOnlyList<ChangeIn> changes, ApplyOptions? opt = null)
    {
        opt ??= new ApplyOptions();
        var res = new ApplyResult();
        await _write.WaitAsync();
        try
        {
            var perms = actor.IsSystem ? new HashSet<string>() : PermsOf(actor.Id);
            var plan = new List<Planned>();
            var newCreds = new List<Cred>();
            var newFiles = new List<FileStore.FileRow>();
            var usedTokens = new HashSet<string>(StringComparer.Ordinal);
            var seen = new HashSet<(string, string)>();
            var maxFile = _cfg.GetValue("Files:MaxUploadMB", 10) * 1024L * 1024L;
            // what this user may see and change (store scope, masked identifiers); none for server-internal writes
            var scope = actor.IsSystem || opt.Trusted ? null : FilterFor(actor.Id);
            bool bulkAdmin = perms.Contains("DATA_ADMIN") && changes.Count > 25; // import / restore / reset
            if (!actor.IsSystem && !opt.Trusted)
            {
                // nobody removes or switches off their own account – a reset or import that did so locked the administrator out
                if (changes.FirstOrDefault(ch => ch.C == "users" && ch.Id == actor.Id) is { } self
                    && (self.Data is null || self.Data is JsonObject so && Json.Str(so["status"]) is { Length: > 0 } sst && sst != "ACTIVE"))
                    return Fail(res, "denied", "This change would delete or deactivate your own user account, so it was not saved. Ask another administrator to do it, or use the test site for a reset or import.");
                // live site: no mass deletion (reset to sample data, clear data, import) – only a backup restore started on the server
                var deletes = changes.Count(ch => ch.Data is null && ch.C != "__doc" && !AccessRules.KeepAll.Contains(ch.C));
                if (deletes > Site.MaxLiveDeletes && !opt.BulkReplace && !Site.IsTest(_cfg))
                    return Fail(res, "denied", $"This change would remove {deletes} records at once. Resetting, clearing and importing data is switched off on the live site – use the test site for that. To go back to an earlier state, restore a backup in Data administration.");
            }
            JsonNode OutData(string c, string json) => JsonNode.Parse(scope != null && scope.MustMask(c) ? Json.Serialize(ScopeFilter.Mask(Json.Obj(json)!)) : json)!;

            foreach (var ch in changes)
            {
                if (!CollectionName().IsMatch(ch.C) || string.IsNullOrEmpty(ch.Id) || ch.Id.Length > 200 || ch.Id.Any(char.IsControl))
                    return Fail(res, "invalid", $"Invalid record reference '{ch.C}/{ch.Id}'.");
                if (!seen.Add((ch.C, ch.Id))) return Fail(res, "invalid", $"Record {ch.C}/{ch.Id} appears twice in one save.");

                _data.TryGetValue(ch.C, out var col);
                Rec? cur = null; col?.TryGetValue(ch.Id, out cur);
                bool live = cur is { Deleted: false };
                bool isDoc = ch.C == "__doc";

                // ---- lists the browser trims, and the append-only audit trail
                if (ch.Data is null && AccessRules.KeepAll.Contains(ch.C)) { res.Applied.Add([ch.C, ch.Id, cur?.Version ?? 0, null!, "kept"]); continue; }
                if (ch.C == "audit" && live) { res.Applied.Add([ch.C, ch.Id, cur!.Version, null!, "kept"]); continue; }

                // ---- optimistic concurrency (re-sending exactly what is stored is not a conflict)
                if (live && cur!.Version != ch.V && ch.Data != null && Json.Serialize(ch.Data) == cur.Json)
                { res.Applied.Add([ch.C, ch.Id, cur.Version, null!, "same"]); continue; }
                bool overwrite = ch.V < 0 && (opt.Trusted || actor.IsSystem); // server-internal writes
                if (!overwrite && (live && cur!.Version != ch.V || !live && cur != null && ch.V != 0 && ch.V != cur.Version))
                {
                    res.Conflicts.Add(new { c = ch.C, id = ch.Id, yours = ch.V, current = cur!.Version });
                    continue;
                }
                if (ch.Data is null && !live) { res.Applied.Add([ch.C, ch.Id, cur?.Version ?? 0, null!, "gone"]); continue; }
                if (scope != null && live && ScopeFilter.Filtered.Contains(ch.C) && !scope.Visible(ch.C, ch.Id, Json.Obj(cur!.Json)!))
                    return Fail(res, "denied", "This record belongs to a store or person outside your access.");

                JsonNode? after = ch.Data?.DeepClone();
                var p = new Planned { C = ch.C, Id = ch.Id, Cur = cur, PrevJson = live ? cur!.Json : null };

                if (after != null)
                {
                    if (!isDoc)
                    {
                        if (after is not JsonObject o) return Fail(res, "invalid", $"{ch.C}/{ch.Id} must be an object.");
                        if (Json.Str(o["id"]) != ch.Id) { o["id"] = ch.Id; p.ServerChanged = true; }
                        if (ch.C == "audit" && !actor.IsSystem && Json.Str(o["userId"]) != actor.Id) { o["userId"] = actor.Id; p.ServerChanged = true; }
                        if (ch.C == "users")
                        {
                            var err = CaptureCredential(o, ch.Id, perms, opt, newCreds, ref p.ServerChanged);
                            if (err != null) return Fail(res, "denied", err);
                        }
                        if (ch.C == "files")
                        {
                            if (live && cur!.Json != Json.Serialize(o)) return Fail(res, "denied", "Stored files cannot be changed.");
                            var err = CaptureFile(o, ch.Id, actor, maxFile, newFiles, ref p.ServerChanged);
                            if (err != null) return Fail(res, "denied", err);
                        }
                        if (scope != null && ch.C == "employeeMasters" && live && scope.MustMask(ch.C) && ScopeFilter.RestoreMasked(Json.Obj(cur!.Json)!, o))
                            p.ServerChanged = true; // masked values sent back by the browser keep the stored real ones
                        if (scope != null && ch.C == "employments" && !live && !scope.EmploymentInScope(o))
                            return Fail(res, "denied", "You can only register employees at the stores you are responsible for.");
                        if (scope != null && !bulkAdmin && UniquenessError(ch.C, ch.Id, live ? Json.Obj(cur!.Json) : null, o) is { } dupErr)
                            return Fail(res, "denied", dupErr);
                        // IT Systems Registry: final clearance waits until the leaver's systems and repositories have a new owner (js/spar-regreports.js)
                        if (scope != null && ch.C == "separations" && live && HandoverError(Json.Obj(cur!.Json)!, o) is { } hoErr)
                            return Fail(res, "denied", hoErr);
                        if (scope != null && !bulkAdmin && ch.C == "invoices" && live && BudgetError(Json.Obj(cur!.Json)!, o) is { } budErr)
                            return Fail(res, "denied", budErr);
                        if (!opt.Trusted && !actor.IsSystem && ch.C is "employeeMasters" or "employeeIdApprovals")
                        {
                            var err = IdentityRules.Check(actor, perms, ch.C, live ? Json.Obj(cur!.Json) : null, o, _confirm, usedTokens, changes.Count > 25, ref p.ServerChanged);
                            if (err != null)
                            {
                                _log.LogWarning("Identity rule refused {User} on {C}/{Id}: {Why}", actor.Code, ch.C, ch.Id, err);
                                return Fail(res, "denied", err);
                            }
                        }
                    }
                    p.Json = Json.Serialize(after);
                    if (live && p.Json == cur!.Json) { res.Applied.Add([ch.C, ch.Id, cur.Version, p.ServerChanged ? OutData(ch.C, p.Json) : null!, "same"]); continue; }
                }

                if (!opt.Trusted && !actor.IsSystem)
                {
                    var before = p.PrevJson is null ? null : JsonNode.Parse(p.PrevJson);
                    var why = AccessRules.CheckWrite(perms, ch.C, ch.Id, before, after, actor.Id);
                    if (why != null)
                    {
                        _log.LogWarning("Write refused for {User} on {C}/{Id}: {Why}", actor.Code, ch.C, ch.Id, why);
                        return Fail(res, "denied", why);
                    }
                }
                plan.Add(p);
            }

            if (res.Conflicts.Count > 0)
            {
                res.Status = "conflict";
                res.Message = "Another user changed the same records a moment ago. Nothing from this save was stored.";
                res.Applied.Clear();
                return res;
            }

            // ---- persist
            long seq = _seq;
            var now = DateTime.UtcNow;
            foreach (var p in plan)
            {
                p.Seq = ++seq;
                p.Version = (p.Cur?.Version ?? 0) + 1;
                p.FirstSeq = p.Cur is { Deleted: false } ? p.Cur.FirstSeq : p.Seq;
            }
            if (plan.Count > 0 || newCreds.Count > 0)
            {
                await using var conn = await _db.OpenAsync();
                await using var tx = conn.BeginTransaction();
                foreach (var f in newFiles) await FileStore.InsertAsync(conn, tx, f);
                foreach (var cr in newCreds) await CredentialStore.WriteAsync(conn, tx, cr);
                if (plan.Count > 40) await BulkWriteAsync(conn, tx, plan, now, actor);
                else
                {
                    const string sql = """
                        INSERT INTO records (collection, id, data, version, seq, first_seq, is_deleted, modified_at, modified_by)
                          VALUES (@C, @Id, CAST(@Data AS jsonb), @Version, @Seq, @FirstSeq, @IsDeleted, @At, @By)
                          ON CONFLICT (collection, id) DO UPDATE SET data = EXCLUDED.data, version = EXCLUDED.version, seq = EXCLUDED.seq,
                            first_seq = EXCLUDED.first_seq, is_deleted = EXCLUDED.is_deleted, modified_at = EXCLUDED.modified_at, modified_by = EXCLUDED.modified_by;
                        INSERT INTO record_history (seq, collection, id, version, data, is_deleted, modified_at, modified_by, client_ip)
                          VALUES (@Seq, @C, @Id, @Version, CAST(@Data AS jsonb), @IsDeleted, @At, @By, @Ip);
                        """;
                    await conn.ExecuteAsync(sql, plan.Select(p => new
                    {
                        p.C, p.Id, Data = p.Json ?? p.PrevJson, p.Version, p.Seq, p.FirstSeq, IsDeleted = p.Json == null, At = now, By = actor.Id, actor.Ip,
                    }), tx, commandTimeout: 600);
                }
                await tx.CommitAsync();
            }

            // ---- publish to the mirror (only after commit)
            bool securityTouched = false, scopeTouched = false;
            _rw.EnterWriteLock();
            try
            {
                foreach (var p in plan)
                {
                    Col(p.C)[p.Id] = new Rec { Json = p.Json, Version = p.Version, Seq = p.Seq, FirstSeq = p.FirstSeq, Deleted = p.Json == null };
                    if (p.C is "systemRoles" or "userRoleAssignments" or "rolePermissions" or "permissions" or "users" or "userPermissions") securityTouched = true;
                    if (ScopeFilter.Inputs.Contains(p.C)) scopeTouched = true;
                }
                _seq = seq;
            }
            finally { _rw.ExitWriteLock(); }
            if (securityTouched) lock (_permCache) _permCache.Clear();
            if (securityTouched || scopeTouched) Interlocked.Increment(ref _filterVersion); // who-sees-what changed: rebuild cached filters
            foreach (var cr in newCreds) _creds.Remember(cr);
            _confirm.Consume(usedTokens);
            if (plan.Count > 0 && Committed != null)
            {
                var done = plan.Select(p => (p.C, p.Id, p.Json, p.Cur == null || p.Cur.Deleted)).ToList();
                try { Committed(done); } catch (Exception e) { _log.LogError(e, "A listener failed after a save."); }
            }

            foreach (var p in plan)
            {
                res.OwnSeqs.Add(p.Seq);
                res.Applied.Add([p.C, p.Id, p.Version, p.ServerChanged && p.Json != null ? OutData(p.C, p.Json) : null!, p.Json == null ? "deleted" : "saved"]);
            }
            res.Seq = seq;
            return res;
        }
        finally { _write.Release(); }
    }

    /// <summary>Large saves (setup, import, restore, reset): one binary COPY into a temporary table, then set-based writes.</summary>
    private static async Task BulkWriteAsync(NpgsqlConnection conn, NpgsqlTransaction tx, List<Planned> plan, DateTime at, Actor actor)
    {
        await conn.ExecuteAsync("""
            CREATE TEMP TABLE chg (c varchar(64) NOT NULL, id varchar(200) NOT NULL, data jsonb NULL,
              version integer NOT NULL, seq bigint NOT NULL, first_seq bigint NOT NULL, is_deleted boolean NOT NULL) ON COMMIT DROP
            """, transaction: tx);
        await using (var w = await conn.BeginBinaryImportAsync("COPY chg (c, id, data, version, seq, first_seq, is_deleted) FROM STDIN (FORMAT BINARY)"))
        {
            foreach (var p in plan)
            {
                await w.StartRowAsync();
                await w.WriteAsync(p.C, NpgsqlDbType.Varchar);
                await w.WriteAsync(p.Id, NpgsqlDbType.Varchar);
                if ((p.Json ?? p.PrevJson) is { } json) await w.WriteAsync(json, NpgsqlDbType.Jsonb); else await w.WriteNullAsync();
                await w.WriteAsync(p.Version, NpgsqlDbType.Integer);
                await w.WriteAsync(p.Seq, NpgsqlDbType.Bigint);
                await w.WriteAsync(p.FirstSeq, NpgsqlDbType.Bigint);
                await w.WriteAsync(p.Json == null, NpgsqlDbType.Boolean);
            }
            await w.CompleteAsync();
        }
        await conn.ExecuteAsync("""
            INSERT INTO records (collection, id, data, version, seq, first_seq, is_deleted, modified_at, modified_by)
              SELECT c, id, data, version, seq, first_seq, is_deleted, @at, @by FROM chg
              ON CONFLICT (collection, id) DO UPDATE SET data = EXCLUDED.data, version = EXCLUDED.version, seq = EXCLUDED.seq,
                first_seq = EXCLUDED.first_seq, is_deleted = EXCLUDED.is_deleted, modified_at = EXCLUDED.modified_at, modified_by = EXCLUDED.modified_by;
            INSERT INTO record_history (seq, collection, id, version, data, is_deleted, modified_at, modified_by, client_ip)
              SELECT seq, c, id, version, data, is_deleted, @at, @by, @ip FROM chg;
            """, new { at, by = actor.Id, ip = actor.Ip }, tx, commandTimeout: 600);
    }

    /// <summary>Company-wide uniqueness that store-scoped browsers cannot check themselves.</summary>
    private string? UniquenessError(string c, string id, JsonObject? before, JsonObject after)
    {
        if (c == "employments")
        {
            var eid = Json.Str(after["employeeId"]).Trim();
            if (eid.Length == 0 || (before != null && string.Equals(Json.Str(before["employeeId"]).Trim(), eid, StringComparison.OrdinalIgnoreCase))) return null;
            return List("employments").Any(e => Json.Str(e["id"]) != id && string.Equals(Json.Str(e["employeeId"]).Trim(), eid, StringComparison.OrdinalIgnoreCase))
                ? $"Employee ID {eid} is already used. Choose another Employee ID." : null;
        }
        if (c == "employeeMasters")
        {
            var nic = Json.Str(after["nicOriginal"]);
            if (nic.Length > 0 && !ScopeFilter.IsMasked(nic) && (before == null || Json.Str(before["nicOriginal"]) != nic))
            {
                var can = CanonicalNic(nic);
                var dup = List("employeeMasters").FirstOrDefault(m => Json.Str(m["id"]) != id && Json.Str(m["nicOriginal"]).Length > 0 && CanonicalNic(Json.Str(m["nicOriginal"])) == can);
                if (dup != null) return $"NIC {nic} is already registered for another employee ({Json.Str(dup["fullName"])}).";
            }
            var pass = Json.Str(after["passportNo"]);
            if (pass.Length > 0 && !ScopeFilter.IsMasked(pass) && IdentityRules.IsPassportPerson(after) && (before == null || Json.Str(before["passportNo"]) != pass))
            {
                static string N(string v) => new(v.ToUpperInvariant().Where(char.IsLetterOrDigit).ToArray());
                var dup = List("employeeMasters").FirstOrDefault(m => Json.Str(m["id"]) != id && N(Json.Str(m["passportNo"])) == N(pass));
                if (dup != null) return $"Passport {pass} is already registered for another employee ({Json.Str(dup["fullName"])}).";
            }
        }
        if (c == "invoices")
        {
            // register numbers are unique, and the same supplier invoice cannot be registered twice
            var reg = Json.Str(after["registerNo"]).Trim();
            if (reg.Length > 0 && (before == null || Json.Str(before["registerNo"]) != reg)
                && List("invoices").Any(x => Json.Str(x["id"]) != id && string.Equals(Json.Str(x["registerNo"]).Trim(), reg, StringComparison.OrdinalIgnoreCase)))
                return $"Register number {reg} is already used – save again to get the next number.";
            static string Norm(string v) => new(v.ToUpperInvariant().Where(char.IsLetterOrDigit).ToArray());
            string Sup(JsonObject o) => Json.Str(o["supplierId"]) is { Length: > 0 } s ? s : "N:" + Norm(Json.Str(o["supplierName"]));
            var no = Norm(Json.Str(after["invoiceNo"]));
            if (no.Length > 0 && Json.Str(after["stage"]) != "CANCELLED")
            {
                var dup = List("invoices").FirstOrDefault(x => Json.Str(x["id"]) != id && Json.Str(x["stage"]) != "CANCELLED" && Norm(Json.Str(x["invoiceNo"])) == no && Sup(x) == Sup(after));
                if (dup != null) return $"Invoice {Json.Str(after["invoiceNo"])} from this supplier is already registered as {Json.Str(dup["registerNo"])}.";
            }
        }
        return null;
    }

    /// <summary>
    /// Budget overrun policy, checked by the server when the Department Head approves (DEPT_REVIEW → FIN_ACK / BUDGET_APPROVAL)
    /// and when Finance approves for payment (→ PAYMENT): an exceeded budget needs a justification (ALLOW), a budget approval
    /// by a Budget Controller (HIGHER_APPROVAL) or cannot be approved (BLOCK). Without any active budget the
    /// "no budget" policy applies.
    /// </summary>
    /// <summary>A separation may only reach final clearance (CLS-CLEARED / CLS-CLEARED_EXC) when the leaver's user accounts no longer own
    /// an application (business / technical owner in the IT Systems Registry) or an active source-code repository.</summary>
    private string? HandoverError(JsonObject before, JsonObject after)
    {
        static bool Final(string s) => s is "CLS-CLEARED" or "CLS-CLEARED_EXC";
        if (!Final(Json.Str(after["clearanceStatusId"])) || Final(Json.Str(before["clearanceStatusId"]))) return null;
        var master = Json.Str(after["employeeMasterId"]); var emp = Json.Str(after["employmentId"]);
        var users = List("users").Where(u => (master.Length > 0 && Json.Str(u["employeeMasterId"]) == master) || (emp.Length > 0 && Json.Str(u["employmentId"]) == emp))
            .Select(u => Json.Str(u["id"])).Where(x => x.Length > 0).ToHashSet(StringComparer.Ordinal);
        if (users.Count == 0) return null;
        var apps = List("registryDetails").Where(p => Json.Str(p["kind"]) == "APP" && Json.Str(p["status"]) != "INACTIVE" && Json.Str(p["lifecycle"]) != "RETIRED"
            && (users.Contains(Json.Str(p["businessOwnerUserId"])) || users.Contains(Json.Str(p["technicalOwnerUserId"])))).Count();
        var repos = List("codeRepositories").Where(r => Json.Str(r["status"]) != "ARCHIVED" && r["ownerUserIds"] is JsonArray a && a.Any(x => users.Contains(Json.Str(x)))).Count();
        if (apps + repos == 0) return null;
        return $"Final clearance is waiting for the IT systems hand-over: the leaver still owns {apps} application(s) and {repos} repository(ies) in the IT Systems Registry. Hand them over to a new owner first.";
    }

    private string? BudgetError(JsonObject before, JsonObject after)
    {
        var from = Json.Str(before["stage"]); var to = Json.Str(after["stage"]);
        bool deptStep = from == "DEPT_REVIEW" && to is "FIN_ACK" or "BUDGET_APPROVAL";
        bool payStep = from is "FIN_REVIEW" or "ON_HOLD" && to == "PAYMENT";
        if (!deptStep && !payStep) return null;
        var s = BudgetCalc.Read(Get("__doc", "settings"));
        var checks = BudgetCalc.For(after, List("budgets"), List("invoices"), s, List("budgetCommitments"));
        if (checks.Count == 0)
            return s.NoBudget == "BLOCK" ? "There is no active budget for this department / cost centre and category – a budget must be approved first." : null;
        var policy = BudgetCalc.StrictestRed(checks);
        if (policy == null) return null;
        var over = string.Join("; ", checks.Where(c => c.Level == "RED").Select(c => $"{c.Name}: {c.Pct:0.#}% after this invoice"));
        if (policy == "BLOCK") return $"The budget would be exceeded ({over}). The budget policy blocks this approval.";
        if (Json.Str(after["budgetJustification"]).Trim().Length < 5) return $"The budget would be exceeded ({over}). Enter a justification.";
        if (policy == "HIGHER_APPROVAL")
        {
            if (deptStep && to == "FIN_ACK") return $"The budget would be exceeded ({over}). The invoice needs budget approval by a Budget Controller.";
            if (payStep && Json.Str((after["budgetOverride"] as JsonObject)?["by"]).Length == 0) return $"The budget would be exceeded ({over}) and it has no budget approval.";
        }
        return null;
    }

    private static ApplyResult Fail(ApplyResult r, string status, string msg)
    {
        r.Status = status; r.Message = msg; r.Applied.Clear(); r.Conflicts.Clear();
        return r;
    }

    /// <summary>Moves password material out of a user record into the credentials table.</summary>
    private string? CaptureCredential(JsonObject o, string userId, IReadOnlySet<string> perms, ApplyOptions opt, List<Cred> newCreds, ref bool changed)
    {
        var hash = Json.Str(o["passwordHash"]);
        var salt = Json.Str(o["passwordSalt"]);
        bool had = o.ContainsKey("passwordSalt") || o.ContainsKey("passwordIterations");
        if (hash.Length > 0 && hash != AccessRules.PasswordPlaceholder && salt.Length > 0)
        {
            if (!(opt.AllowCredentialImport || opt.Trusted || perms.Contains("USER_ACCOUNTS_MANAGE") || perms.Contains("DATA_ADMIN")))
                return "Only account managers can set passwords for user accounts.";
            var iter = (int)(Json.Num(o["passwordIterations"]) ?? 150000);
            newCreds.Add(new Cred { UserId = userId, Hash = hash, Salt = salt, Iterations = iter, MustChange = Json.Bool(o["mustChangePassword"]), SetAt = DateTime.UtcNow });
            changed = true;
        }
        o.Remove("passwordSalt"); o.Remove("passwordIterations");
        bool exists = _creds.Has(userId) || newCreds.Any(c => c.UserId == userId);
        if (exists) { if (hash != AccessRules.PasswordPlaceholder) changed = true; o["passwordHash"] = AccessRules.PasswordPlaceholder; }
        else if (o.Remove("passwordHash")) changed = true;
        if (had) changed = true;
        return null;
    }

    private static readonly (string Mime, byte[] Magic)[] Magic =
    [
        ("image/png", [0x89, 0x50, 0x4E, 0x47]), ("image/jpeg", [0xFF, 0xD8, 0xFF]), ("image/gif", [0x47, 0x49, 0x46, 0x38]),
        ("application/pdf", [0x25, 0x50, 0x44, 0x46]), ("image/webp", [0x52, 0x49, 0x46, 0x46]),
    ];

    /// <summary>
    /// Office Open XML documents (Word / Excel / PowerPoint) for the document library: a ZIP package that must contain
    /// [Content_Types].xml and the main part of one of the three formats. Packages with VBA macros are refused ("macro").
    /// Old binary formats (.doc / .xls) are not accepted.
    /// </summary>
    private static string? OfficeMime(byte[] bytes)
    {
        if (bytes.Length < 30 || bytes[0] != 0x50 || bytes[1] != 0x4B || bytes[2] != 0x03 || bytes[3] != 0x04) return null;
        try
        {
            using var zip = new System.IO.Compression.ZipArchive(new MemoryStream(bytes), System.IO.Compression.ZipArchiveMode.Read);
            var names = zip.Entries.Select(e => e.FullName).ToList();
            if (!names.Contains("[Content_Types].xml")) return null;
            if (names.Any(n => n.EndsWith("vbaProject.bin", StringComparison.OrdinalIgnoreCase))) return "macro";
            if (names.Contains("word/document.xml")) return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
            if (names.Contains("xl/workbook.xml")) return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
            if (names.Contains("ppt/presentation.xml")) return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
            return null;
        }
        catch (InvalidDataException) { return null; }
    }

    /// <summary>Moves an uploaded data: URL into the files table after checking its real content type.</summary>
    private static string? CaptureFile(JsonObject o, string id, Actor actor, long maxBytes, List<FileStore.FileRow> files, ref bool changed)
    {
        var url = Json.Str(o["dataUrl"]);
        if (url.StartsWith("api/files/", StringComparison.Ordinal)) return null;
        if (!url.StartsWith("data:", StringComparison.Ordinal)) return "Files must be uploaded through the application.";
        var comma = url.IndexOf(',');
        if (comma < 0 || !url[..comma].EndsWith(";base64", StringComparison.Ordinal)) return "The uploaded file is not readable.";
        byte[] bytes;
        try { bytes = Convert.FromBase64String(url[(comma + 1)..]); } catch (FormatException) { return "The uploaded file is not readable."; }
        if (bytes.Length > maxBytes) return $"{Json.Str(o["name"])} is larger than the {maxBytes / 1024 / 1024} MB limit.";
        var mime = Magic.FirstOrDefault(m => bytes.AsSpan().StartsWith(m.Magic)).Mime ?? OfficeMime(bytes);
        if (mime == null) return $"{Json.Str(o["name"])} is not a recognised file. Images, PDF and Word / Excel / PowerPoint (.docx, .xlsx, .pptx) files are accepted.";
        if (mime == "macro") return $"{Json.Str(o["name"])} contains macros, which are not accepted. Save it without macros (.docx / .xlsx / .pptx) or as PDF.";
        files.Add(new FileStore.FileRow
        {
            Id = id, Name = Json.Str(o["name"]) is { Length: > 0 } n ? n[..Math.Min(400, n.Length)] : id, Mime = mime, Size = bytes.Length,
            Sha256 = Convert.ToHexString(SHA256.HashData(bytes)), Content = bytes, UploadedBy = actor.Id, UploadedAt = DateTime.UtcNow,
        });
        o["dataUrl"] = "api/files/" + Uri.EscapeDataString(id);
        o["mime"] = mime; o["size"] = bytes.Length;
        changed = true;
        return null;
    }
}
