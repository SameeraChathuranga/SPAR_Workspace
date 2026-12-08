using Microsoft.Data.SqlClient;

namespace Spar.Lifecycle.Data;

/// <summary>SQL Server connection factory and idempotent schema creation.</summary>
public sealed class Db
{
    private readonly string _cs;
    private readonly ILogger<Db> _log;

    public Db(IConfiguration cfg, ILogger<Db> log)
    {
        _cs = cfg.GetConnectionString("Spar") ?? throw new InvalidOperationException("ConnectionStrings:Spar is not configured.");
        _log = log;
    }

    public async Task<SqlConnection> OpenAsync()
    {
        var c = new SqlConnection(_cs);
        await c.OpenAsync();
        return c;
    }

    /// <summary>Creates the database (if the login may) and all tables. Safe to run on every start.</summary>
    public async Task EnsureSchemaAsync()
    {
        var b = new SqlConnectionStringBuilder(_cs);
        var dbName = b.InitialCatalog;
        if (string.IsNullOrWhiteSpace(dbName)) throw new InvalidOperationException("The connection string must name a database (Database=...).");

        var master = new SqlConnectionStringBuilder(_cs) { InitialCatalog = "master" };
        await using (var c = new SqlConnection(master.ConnectionString))
        {
            await c.OpenAsync();
            await using var cmd = c.CreateCommand();
            cmd.CommandTimeout = 300;
            cmd.CommandText = "IF DB_ID(@n) IS NULL BEGIN DECLARE @s NVARCHAR(400)=N'CREATE DATABASE '+QUOTENAME(@n); EXEC(@s) END";
            cmd.Parameters.AddWithValue("@n", dbName);
            await cmd.ExecuteNonQueryAsync();
        }

        await using var conn = await OpenAsync();
        foreach (var stmt in SchemaSql.Replace("\r\n", "\n").Split("\nGO\n", StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            await using var cmd = conn.CreateCommand();
            cmd.CommandText = stmt;
            cmd.CommandTimeout = 300;
            await cmd.ExecuteNonQueryAsync();
        }
        _log.LogInformation("Database {Db} schema is ready.", dbName);
    }

    private const string SchemaSql = """
IF OBJECT_ID('dbo.Records') IS NULL
CREATE TABLE dbo.Records(
  Collection NVARCHAR(64)  NOT NULL,
  Id         NVARCHAR(200) NOT NULL,
  Data       NVARCHAR(MAX) NULL,
  Version    INT           NOT NULL,
  Seq        BIGINT        NOT NULL,
  FirstSeq   BIGINT        NOT NULL,
  IsDeleted  BIT           NOT NULL CONSTRAINT DF_Records_IsDeleted DEFAULT 0,
  ModifiedAt DATETIME2(3)  NOT NULL,
  ModifiedBy NVARCHAR(200) NOT NULL,
  CONSTRAINT PK_Records PRIMARY KEY (Collection, Id))
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name='IX_Records_Seq' AND object_id=OBJECT_ID('dbo.Records'))
CREATE INDEX IX_Records_Seq ON dbo.Records(Seq)
GO
IF OBJECT_ID('dbo.RecordHistory') IS NULL
CREATE TABLE dbo.RecordHistory(
  HistoryId  BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_RecordHistory PRIMARY KEY,
  Seq        BIGINT        NOT NULL,
  Collection NVARCHAR(64)  NOT NULL,
  Id         NVARCHAR(200) NOT NULL,
  Version    INT           NOT NULL,
  Data       NVARCHAR(MAX) NULL,
  IsDeleted  BIT           NOT NULL,
  ModifiedAt DATETIME2(3)  NOT NULL,
  ModifiedBy NVARCHAR(200) NOT NULL,
  ClientIp   NVARCHAR(64)  NULL)
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name='IX_RecordHistory_Rec' AND object_id=OBJECT_ID('dbo.RecordHistory'))
CREATE INDEX IX_RecordHistory_Rec ON dbo.RecordHistory(Collection, Id, Version)
GO
IF OBJECT_ID('dbo.Credentials') IS NULL
CREATE TABLE dbo.Credentials(
  UserId     NVARCHAR(200) NOT NULL CONSTRAINT PK_Credentials PRIMARY KEY,
  Hash       NVARCHAR(200) NOT NULL,
  Salt       NVARCHAR(200) NOT NULL,
  Iterations INT           NOT NULL,
  MustChange BIT           NOT NULL,
  SetAt      DATETIME2(3)  NOT NULL)
GO
IF OBJECT_ID('dbo.Sessions') IS NULL
CREATE TABLE dbo.Sessions(
  TokenHash  CHAR(64)      NOT NULL CONSTRAINT PK_Sessions PRIMARY KEY,
  UserId     NVARCHAR(200) NOT NULL,
  CreatedAt  DATETIME2(3)  NOT NULL,
  ExpiresAt  DATETIME2(3)  NOT NULL,
  LastSeenAt DATETIME2(3)  NOT NULL,
  ClientIp   NVARCHAR(64)  NULL,
  UserAgent  NVARCHAR(400) NULL)
GO
IF OBJECT_ID('dbo.Files') IS NULL
CREATE TABLE dbo.Files(
  Id         NVARCHAR(200) NOT NULL CONSTRAINT PK_Files PRIMARY KEY,
  Name       NVARCHAR(400) NOT NULL,
  Mime       NVARCHAR(100) NOT NULL,
  Size       BIGINT        NOT NULL,
  Sha256     CHAR(64)      NOT NULL,
  Content    VARBINARY(MAX) NOT NULL,
  UploadedBy NVARCHAR(200) NOT NULL,
  UploadedAt DATETIME2(3)  NOT NULL)
GO
IF OBJECT_ID('dbo.Backups') IS NULL
CREATE TABLE dbo.Backups(
  Id        INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Backups PRIMARY KEY,
  TakenAt   DATETIME2(3)  NOT NULL,
  TakenBy   NVARCHAR(200) NOT NULL,
  Kind      NVARCHAR(20)  NOT NULL,
  Label     NVARCHAR(400) NULL,
  SizeBytes BIGINT        NOT NULL,
  Content   VARBINARY(MAX) NOT NULL)
GO
IF OBJECT_ID('dbo.OutboundMessages') IS NULL
CREATE TABLE dbo.OutboundMessages(
  Id          BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_OutboundMessages PRIMARY KEY,
  NotificationId NVARCHAR(200) NULL,
  UserId      NVARCHAR(200) NULL,
  EventCode   NVARCHAR(100) NULL,
  Channel     NVARCHAR(20)  NOT NULL,
  Recipient   NVARCHAR(320) NOT NULL,
  Subject     NVARCHAR(400) NULL,
  Body        NVARCHAR(MAX) NULL,
  Status      NVARCHAR(20)  NOT NULL,
  Attempts    INT           NOT NULL CONSTRAINT DF_Outbound_Attempts DEFAULT 0,
  LastError   NVARCHAR(1000) NULL,
  CreatedAt   DATETIME2(3)  NOT NULL,
  NextTryAt   DATETIME2(3)  NOT NULL,
  SentAt      DATETIME2(3)  NULL)
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name='IX_Outbound_Status' AND object_id=OBJECT_ID('dbo.OutboundMessages'))
CREATE INDEX IX_Outbound_Status ON dbo.OutboundMessages(Status, NextTryAt)
GO
IF OBJECT_ID('dbo.SystemInfo') IS NULL
CREATE TABLE dbo.SystemInfo(
  K NVARCHAR(64) NOT NULL CONSTRAINT PK_SystemInfo PRIMARY KEY,
  V NVARCHAR(MAX) NULL)
GO
-- phone / desktop notifications (Web Push): one row per device that allowed them; kept on the server only
IF OBJECT_ID('dbo.PushDevices') IS NULL
CREATE TABLE dbo.PushDevices(
  Id           INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_PushDevices PRIMARY KEY,
  UserId       NVARCHAR(200) NOT NULL,
  Endpoint     NVARCHAR(1000) NOT NULL,
  EndpointHash VARBINARY(32) NOT NULL CONSTRAINT UQ_PushDevices_Endpoint UNIQUE,
  P256dh       NVARCHAR(200) NOT NULL,
  Auth         NVARCHAR(100) NOT NULL,
  Device       NVARCHAR(200) NULL,
  CreatedAt    DATETIME2(0) NOT NULL,
  LastOkAt     DATETIME2(0) NULL,
  Failures     INT NOT NULL CONSTRAINT DF_PushDevices_Failures DEFAULT 0)
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name='IX_PushDevices_User' AND object_id=OBJECT_ID('dbo.PushDevices'))
CREATE INDEX IX_PushDevices_User ON dbo.PushDevices(UserId)
""";
}
