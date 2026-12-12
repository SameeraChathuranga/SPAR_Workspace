using Npgsql;

namespace Spar.Workplace.Data;

/// <summary>
/// PostgreSQL connection pool (Npgsql) and idempotent schema creation for SPAR Workplace.
/// Connection string: ConnectionStrings:Workplace, e.g.
///   Host=localhost;Port=5432;Database=SPARWorkplaceDB;Username=spar_workplace;Password=…
/// The same code runs on Windows, Linux and in Docker.
/// </summary>
public sealed class Db : IAsyncDisposable
{
    private readonly NpgsqlDataSource _ds;
    private readonly string _cs;
    private readonly ILogger<Db> _log;

    public Db(IConfiguration cfg, ILogger<Db> log)
    {
        _cs = cfg.GetConnectionString("Workplace") ?? throw new InvalidOperationException("ConnectionStrings:Workplace is not configured.");
        _log = log;
        _ds = new NpgsqlDataSourceBuilder(_cs) { Name = "SPAR Workplace" }.Build();
        Dapper.DefaultTypeMap.MatchNamesWithUnderscores = true;   // snake_case columns ↔ PascalCase properties
    }

    /// <summary>Name of the database (for messages and backups).</summary>
    public string DatabaseName => new NpgsqlConnectionStringBuilder(_cs).Database ?? "";

    public async Task<NpgsqlConnection> OpenAsync() => await _ds.OpenConnectionAsync();

    public ValueTask DisposeAsync() => _ds.DisposeAsync();

    /// <summary>Creates the database (when the login may) and all tables. Safe to run on every start.</summary>
    public async Task EnsureSchemaAsync()
    {
        var b = new NpgsqlConnectionStringBuilder(_cs);
        var dbName = b.Database;
        if (string.IsNullOrWhiteSpace(dbName)) throw new InvalidOperationException("The connection string must name a database (Database=...).");

        // create the database from the maintenance database "postgres" when it does not exist yet
        try
        {
            var admin = new NpgsqlConnectionStringBuilder(_cs) { Database = "postgres", Pooling = false };
            await using var c = new NpgsqlConnection(admin.ConnectionString);
            await c.OpenAsync();
            await using var check = new NpgsqlCommand("SELECT 1 FROM pg_database WHERE datname = @n", c);
            check.Parameters.AddWithValue("n", dbName);
            if (await check.ExecuteScalarAsync() is null)
            {
                // CREATE DATABASE takes no parameters: the name is quoted as an identifier
                await using var create = new NpgsqlCommand($"CREATE DATABASE {Quote(dbName)} ENCODING 'UTF8' TEMPLATE template0", c);
                await create.ExecuteNonQueryAsync();
                _log.LogInformation("Database {Db} created.", dbName);
            }
        }
        catch (PostgresException e) when (e.SqlState is PostgresErrorCodes.InsufficientPrivilege or PostgresErrorCodes.InvalidCatalogName)
        {
            _log.LogInformation("The login may not create databases; {Db} must already exist ({Why}).", dbName, e.MessageText);
        }

        await using var conn = await OpenAsync();
        await using (var cmd = new NpgsqlCommand(SchemaSql, conn) { CommandTimeout = 300 })
            await cmd.ExecuteNonQueryAsync();
        _log.LogInformation("Database {Db} schema is ready.", dbName);
    }

    private static string Quote(string identifier) => "\"" + identifier.Replace("\"", "\"\"") + "\"";

    // Records are JSON documents kept in a JSONB column: validated by PostgreSQL, compact, and queryable with the JSON
    // operators for reports (e.g. data->>'status'). The application holds every record in memory and only writes whole
    // documents, so no GIN index is created – it would slow every save without speeding anything the system does.
    // Times are timestamptz (stored as UTC). Files and backups are bytea (TOAST-compressed by PostgreSQL).
    private const string SchemaSql = """
CREATE TABLE IF NOT EXISTS records (
  collection   varchar(64)  NOT NULL,
  id           varchar(200) NOT NULL,
  data         jsonb        NULL,
  version      integer      NOT NULL,
  seq          bigint       NOT NULL,
  first_seq    bigint       NOT NULL,
  is_deleted   boolean      NOT NULL DEFAULT false,
  modified_at  timestamptz  NOT NULL,
  modified_by  varchar(200) NOT NULL,
  CONSTRAINT pk_records PRIMARY KEY (collection, id)
);
CREATE INDEX IF NOT EXISTS ix_records_seq ON records (seq);

CREATE TABLE IF NOT EXISTS record_history (
  history_id   bigint GENERATED ALWAYS AS IDENTITY CONSTRAINT pk_record_history PRIMARY KEY,
  seq          bigint       NOT NULL,
  collection   varchar(64)  NOT NULL,
  id           varchar(200) NOT NULL,
  version      integer      NOT NULL,
  data         jsonb        NULL,
  is_deleted   boolean      NOT NULL,
  modified_at  timestamptz  NOT NULL,
  modified_by  varchar(200) NOT NULL,
  client_ip    varchar(64)  NULL
);
CREATE INDEX IF NOT EXISTS ix_record_history_rec ON record_history (collection, id, version);

CREATE TABLE IF NOT EXISTS credentials (
  user_id      varchar(200) CONSTRAINT pk_credentials PRIMARY KEY,
  hash         varchar(200) NOT NULL,
  salt         varchar(200) NOT NULL,
  iterations   integer      NOT NULL,
  must_change  boolean      NOT NULL,
  set_at       timestamptz  NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash   char(64)     CONSTRAINT pk_sessions PRIMARY KEY,
  user_id      varchar(200) NOT NULL,
  created_at   timestamptz  NOT NULL,
  expires_at   timestamptz  NOT NULL,
  last_seen_at timestamptz  NOT NULL,
  client_ip    varchar(64)  NULL,
  user_agent   varchar(400) NULL
);
CREATE INDEX IF NOT EXISTS ix_sessions_user ON sessions (user_id);
CREATE INDEX IF NOT EXISTS ix_sessions_expires ON sessions (expires_at);

CREATE TABLE IF NOT EXISTS files (
  id           varchar(200) CONSTRAINT pk_files PRIMARY KEY,
  name         varchar(400) NOT NULL,
  mime         varchar(100) NOT NULL,
  size         bigint       NOT NULL CHECK (size >= 0),
  sha256       char(64)     NOT NULL,
  content      bytea        NOT NULL,
  uploaded_by  varchar(200) NOT NULL,
  uploaded_at  timestamptz  NOT NULL
);

CREATE TABLE IF NOT EXISTS backups (
  id           integer GENERATED ALWAYS AS IDENTITY CONSTRAINT pk_backups PRIMARY KEY,
  taken_at     timestamptz  NOT NULL DEFAULT now(),
  taken_by     varchar(200) NOT NULL,
  kind         varchar(20)  NOT NULL CHECK (kind IN ('AUTO', 'MANUAL', 'PRE_CHANGE')),
  label        varchar(400) NULL,
  size_bytes   bigint       NOT NULL,
  content      bytea        NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_backups_kind ON backups (kind, id);

CREATE TABLE IF NOT EXISTS outbound_messages (
  id              bigint GENERATED ALWAYS AS IDENTITY CONSTRAINT pk_outbound_messages PRIMARY KEY,
  notification_id varchar(200)  NULL,
  user_id         varchar(200)  NULL,
  event_code      varchar(100)  NULL,
  channel         varchar(20)   NOT NULL,
  recipient       varchar(320)  NOT NULL,
  subject         varchar(400)  NULL,
  body            text          NULL,
  status          varchar(20)   NOT NULL,
  attempts        integer       NOT NULL DEFAULT 0,
  last_error      varchar(1000) NULL,
  created_at      timestamptz   NOT NULL DEFAULT now(),
  next_try_at     timestamptz   NOT NULL DEFAULT now(),
  sent_at         timestamptz   NULL
);
-- the sender only looks at messages still to be sent
CREATE INDEX IF NOT EXISTS ix_outbound_pending ON outbound_messages (next_try_at) WHERE status = 'PENDING';

CREATE TABLE IF NOT EXISTS system_info (
  k varchar(64) CONSTRAINT pk_system_info PRIMARY KEY,
  v text NULL
);

-- phone / desktop notifications (Web Push): one row per device that allowed them; kept on the server only
CREATE TABLE IF NOT EXISTS push_devices (
  id            integer GENERATED ALWAYS AS IDENTITY CONSTRAINT pk_push_devices PRIMARY KEY,
  user_id       varchar(200)  NOT NULL,
  endpoint      varchar(1000) NOT NULL,
  endpoint_hash bytea         NOT NULL CONSTRAINT uq_push_devices_endpoint UNIQUE,
  p256dh        varchar(200)  NOT NULL,
  auth          varchar(100)  NOT NULL,
  device        varchar(200)  NULL,
  created_at    timestamptz   NOT NULL DEFAULT now(),
  last_ok_at    timestamptz   NULL,
  failures      integer       NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_push_devices_user ON push_devices (user_id);
""";
}
