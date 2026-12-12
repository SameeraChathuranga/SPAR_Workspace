// SPAR Workplace – one-time data move from the SQL Server edition (SPAR Lifecycle) to PostgreSQL.
//
//   Spar.Migrate --from "<SQL Server connection string>" --to "<PostgreSQL connection string>" [--replace] [--check-only]
//   (both values may also come from the environment variables SPAR_MIGRATE_FROM / SPAR_MIGRATE_TO, so no password
//    has to appear on a command line)
//
// The SQL Server database is only read. The PostgreSQL database must already have the SPAR Workplace tables (start the
// service once, or run Install-Server.ps1). Without --replace the target must be empty; with --replace its records,
// history, passwords, files, backups and sessions are replaced. Everything is written in ONE transaction: if anything
// fails nothing changes. Copied: records, record history, passwords (same PBKDF2 hashes – people keep their password),
// files, in-app backups and system information. Not copied: sessions (everyone signs in again) and the message queue.
// At the end the row counts on both sides are compared and printed.
using System.Data;
using Microsoft.Data.SqlClient;
using Npgsql;
using NpgsqlTypes;

string? Arg(string name) { var i = Array.IndexOf(args, name); return i >= 0 && i + 1 < args.Length ? args[i + 1] : null; }
var from = Arg("--from") ?? Environment.GetEnvironmentVariable("SPAR_MIGRATE_FROM");
var to = Arg("--to") ?? Environment.GetEnvironmentVariable("SPAR_MIGRATE_TO");
var replace = args.Contains("--replace");
var checkOnly = args.Contains("--check-only");
if (string.IsNullOrWhiteSpace(from) || string.IsNullOrWhiteSpace(to))
{
    Console.Error.WriteLine("Give --from <SQL Server connection> and --to <PostgreSQL connection> (or SPAR_MIGRATE_FROM / SPAR_MIGRATE_TO).");
    return 2;
}

static DateTime Utc(object v) => DateTime.SpecifyKind((DateTime)v, DateTimeKind.Utc);   // the SQL edition stored UTC (SYSUTCDATETIME)

await using var sql = new SqlConnection(from);
await sql.OpenAsync();
await using var pg = new NpgsqlConnection(to);
await pg.OpenAsync();
Console.WriteLine($"Source: {sql.DataSource} / {sql.Database}   Target: {pg.Host}:{pg.Port} / {pg.Database}");

async Task<long> SqlCount(string table) { await using var c = new SqlCommand($"SELECT COUNT_BIG(*) FROM dbo.{table}", sql) { CommandTimeout = 300 }; return (long)(await c.ExecuteScalarAsync())!; }
async Task<long> PgCount(string table, NpgsqlTransaction? tx = null) { await using var c = new NpgsqlCommand($"SELECT count(*) FROM {table}", pg, tx); return (long)(await c.ExecuteScalarAsync())!; }

var pairs = new (string Sql, string Pg)[] { ("Records", "records"), ("RecordHistory", "record_history"), ("Credentials", "credentials"), ("Files", "files"), ("Backups", "backups"), ("SystemInfo", "system_info") };
foreach (var (s, p) in pairs) Console.WriteLine($"  {s,-14} SQL Server {await SqlCount(s),8}   PostgreSQL now {await PgCount(p),8}");
if (checkOnly) return 0;

var targetRecords = await PgCount("records");
if (targetRecords > 0 && !replace) { Console.Error.WriteLine("The target already has records. Use --replace to overwrite them (only on a database you mean to replace)."); return 3; }

await using var tx = await pg.BeginTransactionAsync(IsolationLevel.Serializable);
if (replace)
{
    await using var t = new NpgsqlCommand("TRUNCATE records, record_history, credentials, sessions, files, backups, system_info, outbound_messages, push_devices RESTART IDENTITY", pg, tx);
    await t.ExecuteNonQueryAsync();
}

// a whole SQL Server table is streamed into PostgreSQL with binary COPY (fast, no size limits on JSON or files)
async Task<long> Copy(string selectSql, string copySql, Action<SqlDataReader, NpgsqlBinaryImporter> row)
{
    await using var cmd = new SqlCommand(selectSql, sql) { CommandTimeout = 0 };
    await using var rd = await cmd.ExecuteReaderAsync(CommandBehavior.SequentialAccess);
    await using var imp = await pg.BeginBinaryImportAsync(copySql);
    long n = 0;
    while (await rd.ReadAsync()) { await imp.StartRowAsync(); row(rd, imp); n++; }
    await imp.CompleteAsync();
    return n;
}
static void Json(NpgsqlBinaryImporter w, object v) { if (v is DBNull) w.WriteNull(); else w.Write((string)v, NpgsqlDbType.Jsonb); }
static void Text(NpgsqlBinaryImporter w, object v, NpgsqlDbType t = NpgsqlDbType.Varchar) { if (v is DBNull) w.WriteNull(); else w.Write(Convert.ToString(v)!, t); }

var n1 = await Copy("SELECT Collection, Id, Data, Version, Seq, FirstSeq, IsDeleted, ModifiedAt, ModifiedBy FROM dbo.Records",
    "COPY records (collection, id, data, version, seq, first_seq, is_deleted, modified_at, modified_by) FROM STDIN (FORMAT BINARY)",
    (r, w) => { Text(w, r[0]); Text(w, r[1]); Json(w, r[2]); w.Write((int)r[3], NpgsqlDbType.Integer); w.Write((long)r[4], NpgsqlDbType.Bigint); w.Write((long)r[5], NpgsqlDbType.Bigint);
                w.Write((bool)r[6], NpgsqlDbType.Boolean); w.Write(Utc(r[7]), NpgsqlDbType.TimestampTz); Text(w, r[8]); });
Console.WriteLine($"records        {n1}");
var n2 = await Copy("SELECT Seq, Collection, Id, Version, Data, IsDeleted, ModifiedAt, ModifiedBy, ClientIp FROM dbo.RecordHistory ORDER BY HistoryId",
    "COPY record_history (seq, collection, id, version, data, is_deleted, modified_at, modified_by, client_ip) FROM STDIN (FORMAT BINARY)",
    (r, w) => { w.Write((long)r[0], NpgsqlDbType.Bigint); Text(w, r[1]); Text(w, r[2]); w.Write((int)r[3], NpgsqlDbType.Integer); Json(w, r[4]);
                w.Write((bool)r[5], NpgsqlDbType.Boolean); w.Write(Utc(r[6]), NpgsqlDbType.TimestampTz); Text(w, r[7]);
                var ipv = r[8]; if (ipv is DBNull) w.WriteNull(); else { var ip = (string)ipv; w.Write(ip.Length > 64 ? ip[..64] : ip, NpgsqlDbType.Varchar); } });
Console.WriteLine($"record_history {n2}");
var n3 = await Copy("SELECT UserId, Hash, Salt, Iterations, MustChange, SetAt FROM dbo.Credentials",
    "COPY credentials (user_id, hash, salt, iterations, must_change, set_at) FROM STDIN (FORMAT BINARY)",
    (r, w) => { Text(w, r[0]); Text(w, r[1]); Text(w, r[2]); w.Write((int)r[3], NpgsqlDbType.Integer); w.Write((bool)r[4], NpgsqlDbType.Boolean); w.Write(Utc(r[5]), NpgsqlDbType.TimestampTz); });
Console.WriteLine($"credentials    {n3}");
var n4 = await Copy("SELECT Id, Name, Mime, Size, Sha256, Content, UploadedBy, UploadedAt FROM dbo.Files",
    "COPY files (id, name, mime, size, sha256, content, uploaded_by, uploaded_at) FROM STDIN (FORMAT BINARY)",
    (r, w) => { Text(w, r[0]); Text(w, r[1]); Text(w, r[2]); w.Write((long)r[3], NpgsqlDbType.Bigint); w.Write((string)r[4], NpgsqlDbType.Char);
                w.Write((byte[])r[5], NpgsqlDbType.Bytea); Text(w, r[6]); w.Write(Utc(r[7]), NpgsqlDbType.TimestampTz); });
Console.WriteLine($"files          {n4}");
var n5 = await Copy("SELECT TakenAt, TakenBy, Kind, Label, SizeBytes, Content FROM dbo.Backups WHERE Kind IN ('AUTO','MANUAL','PRE_CHANGE') ORDER BY Id",
    "COPY backups (taken_at, taken_by, kind, label, size_bytes, content) FROM STDIN (FORMAT BINARY)",
    (r, w) => { w.Write(Utc(r[0]), NpgsqlDbType.TimestampTz); Text(w, r[1]); Text(w, r[2]); Text(w, r[3]); w.Write((long)r[4], NpgsqlDbType.Bigint); w.Write((byte[])r[5], NpgsqlDbType.Bytea); });
Console.WriteLine($"backups        {n5}");
var n6 = await Copy("SELECT K, V FROM dbo.SystemInfo",
    "COPY system_info (k, v) FROM STDIN (FORMAT BINARY)",
    (r, w) => { Text(w, r[0]); Text(w, r[1], NpgsqlDbType.Text); });
Console.WriteLine($"system_info    {n6}");

// the same numbers on both sides, otherwise nothing is kept
var problems = new List<string>();
async Task Same(string s, string p, long copied, string where = "") { var a = await SqlCount(s + where); var b = await PgCount(p, tx); if (a != b || b != copied) problems.Add($"{s}: SQL Server {a}, PostgreSQL {b}"); }
await Same("Records", "records", n1); await Same("RecordHistory", "record_history", n2); await Same("Credentials", "credentials", n3);
await Same("Files", "files", n4); await Same("SystemInfo", "system_info", n6);
{ await using var c = new SqlCommand("SELECT COUNT_BIG(*) FROM dbo.Backups WHERE Kind IN ('AUTO','MANUAL','PRE_CHANGE')", sql); if ((long)(await c.ExecuteScalarAsync())! != n5) problems.Add("Backups differ"); }
// the per-collection totals must match too
{
    var a = new Dictionary<string, long>();
    await using (var c = new SqlCommand("SELECT Collection, COUNT_BIG(*) FROM dbo.Records WHERE IsDeleted = 0 GROUP BY Collection", sql))
    await using (var rd = await c.ExecuteReaderAsync()) while (await rd.ReadAsync()) a[rd.GetString(0)] = rd.GetInt64(1);
    await using var c2 = new NpgsqlCommand("SELECT collection, count(*) FROM records WHERE NOT is_deleted GROUP BY collection", pg, tx);
    await using var rd2 = await c2.ExecuteReaderAsync();
    var b = new Dictionary<string, long>(); while (await rd2.ReadAsync()) b[rd2.GetString(0)] = rd2.GetInt64(1);
    foreach (var k in a.Keys.Union(b.Keys)) if (a.GetValueOrDefault(k) != b.GetValueOrDefault(k)) problems.Add($"collection {k}: {a.GetValueOrDefault(k)} vs {b.GetValueOrDefault(k)}");
    Console.WriteLine($"collections    {a.Count} compared");
}
if (problems.Count > 0) { await tx.RollbackAsync(); Console.Error.WriteLine("NOT COPIED – the counts differ:\n  " + string.Join("\n  ", problems)); return 4; }
await tx.CommitAsync();
await using (var an = new NpgsqlCommand("ANALYZE", pg)) await an.ExecuteNonQueryAsync();
Console.WriteLine("Done – all counts match. Start the SPAR Workplace service; everyone signs in again with their usual password.");
return 0;
