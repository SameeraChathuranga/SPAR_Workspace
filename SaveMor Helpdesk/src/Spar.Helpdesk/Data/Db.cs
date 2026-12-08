using Microsoft.Data.SqlClient;

namespace Spar.Helpdesk.Data;

/// <summary>
/// SQL Server access for the Partner Portal. All tables live in schema <c>hd</c> of the shared database; the service's own
/// SQL login (hd_app) is given rights on that schema only, so it can never read the corporate data in dbo.
/// </summary>
public sealed class Db
{
    private readonly string _cs;
    private readonly ILogger<Db> _log;
    // Container hosting (e.g. Railway) starts from an empty SQL Server: Database:CreateIfMissing=true makes the database on
    // first start. Off by default, so Windows installs keep using the database made by Install-Helpdesk.ps1.
    private readonly bool _createIfMissing;

    public Db(IConfiguration cfg, ILogger<Db> log)
    {
        _createIfMissing = cfg.GetValue("Database:CreateIfMissing", false);
        _cs = cfg.GetConnectionString("Helpdesk") ?? throw new InvalidOperationException("ConnectionStrings:Helpdesk is not configured.");
        _log = log;
    }

    public async Task<SqlConnection> OpenAsync()
    {
        var c = new SqlConnection(_cs);
        await c.OpenAsync();
        return c;
    }

    /// <summary>Creates schema hd and its tables when missing. Safe on every start.</summary>
    public async Task EnsureSchemaAsync()
    {
        if (_createIfMissing)
        {
            var dbName = new SqlConnectionStringBuilder(_cs).InitialCatalog;
            if (string.IsNullOrWhiteSpace(dbName)) throw new InvalidOperationException("The connection string must name a database (Database=...).");
            var master = new SqlConnectionStringBuilder(_cs) { InitialCatalog = "master" };
            await using var mc = new SqlConnection(master.ConnectionString);
            await mc.OpenAsync();
            await using var mcmd = mc.CreateCommand();
            mcmd.CommandTimeout = 300;
            mcmd.CommandText = "IF DB_ID(@n) IS NULL BEGIN DECLARE @s NVARCHAR(400)=N'CREATE DATABASE '+QUOTENAME(@n); EXEC(@s) END";
            mcmd.Parameters.AddWithValue("@n", dbName);
            await mcmd.ExecuteNonQueryAsync();
        }
        await using var conn = await OpenAsync();
        foreach (var stmt in SchemaSql.Replace("\r\n", "\n").Split("\nGO\n", StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            await using var cmd = conn.CreateCommand();
            cmd.CommandText = stmt;
            cmd.CommandTimeout = 300;
            await cmd.ExecuteNonQueryAsync();
        }
        _log.LogInformation("Helpdesk schema hd is ready in {Db}.", conn.Database);
    }

    private const string SchemaSql = """
IF SCHEMA_ID('hd') IS NULL EXEC('CREATE SCHEMA hd')
GO
IF OBJECT_ID('hd.Settings') IS NULL
CREATE TABLE hd.Settings(K NVARCHAR(64) NOT NULL CONSTRAINT PK_hdSettings PRIMARY KEY, V NVARCHAR(MAX) NULL)
GO
IF OBJECT_ID('hd.Counters') IS NULL
CREATE TABLE hd.Counters(K NVARCHAR(32) NOT NULL CONSTRAINT PK_hdCounters PRIMARY KEY, V INT NOT NULL)
GO
IF OBJECT_ID('hd.Organisations') IS NULL
CREATE TABLE hd.Organisations(
  Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_hdOrg PRIMARY KEY,
  Type NVARCHAR(10) NOT NULL,              -- SPAR | IR | VENDOR
  Code NVARCHAR(30) NOT NULL CONSTRAINT UQ_hdOrg_Code UNIQUE,
  Name NVARCHAR(200) NOT NULL,
  SupportPlan NVARCHAR(20) NOT NULL CONSTRAINT DF_hdOrg_Plan DEFAULT 'STANDARD',
  Phone NVARCHAR(40) NULL, Email NVARCHAR(200) NULL, Address NVARCHAR(400) NULL, Notes NVARCHAR(1000) NULL,
  Status NVARCHAR(10) NOT NULL CONSTRAINT DF_hdOrg_Status DEFAULT 'ACTIVE',
  CreatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_hdOrg_Created DEFAULT SYSUTCDATETIME())
GO
IF OBJECT_ID('hd.Sites') IS NULL
CREATE TABLE hd.Sites(
  Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_hdSites PRIMARY KEY,
  OrgId INT NOT NULL CONSTRAINT FK_hdSites_Org REFERENCES hd.Organisations(Id),
  Code NVARCHAR(30) NOT NULL CONSTRAINT UQ_hdSites_Code UNIQUE,
  Name NVARCHAR(200) NOT NULL,
  Address NVARCHAR(400) NULL, City NVARCHAR(100) NULL, Region NVARCHAR(100) NULL, Phone NVARCHAR(40) NULL,
  OpeningHours NVARCHAR(100) NULL, GoLive DATE NULL,
  Status NVARCHAR(10) NOT NULL CONSTRAINT DF_hdSites_Status DEFAULT 'ACTIVE')
GO
IF OBJECT_ID('hd.SiteItems') IS NULL
CREATE TABLE hd.SiteItems(
  Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_hdSiteItems PRIMARY KEY,
  SiteId INT NOT NULL CONSTRAINT FK_hdSiteItems_Site REFERENCES hd.Sites(Id),
  Kind NVARCHAR(20) NOT NULL, Name NVARCHAR(100) NOT NULL, Model NVARCHAR(100) NULL, Serial NVARCHAR(100) NULL,
  Version NVARCHAR(60) NULL, IpAddress NVARCHAR(45) NULL, Notes NVARCHAR(400) NULL,
  Status NVARCHAR(10) NOT NULL CONSTRAINT DF_hdSiteItems_Status DEFAULT 'ACTIVE')
GO
IF OBJECT_ID('hd.Users') IS NULL
CREATE TABLE hd.Users(
  Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_hdUsers PRIMARY KEY,
  OrgId INT NOT NULL CONSTRAINT FK_hdUsers_Org REFERENCES hd.Organisations(Id),
  UserName NVARCHAR(60) NOT NULL CONSTRAINT UQ_hdUsers_Name UNIQUE,
  Email NVARCHAR(200) NULL, Name NVARCHAR(150) NOT NULL, Mobile NVARCHAR(30) NULL, JobTitle NVARCHAR(100) NULL,
  Role NVARCHAR(20) NOT NULL,
  Status NVARCHAR(10) NOT NULL,            -- INVITED | ACTIVE | SUSPENDED | INACTIVE
  PasswordHash NVARCHAR(200) NULL, PasswordSalt NVARCHAR(200) NULL, PasswordIter INT NULL, PasswordSetAt DATETIME2(0) NULL, MustChange BIT NOT NULL CONSTRAINT DF_hdUsers_Must DEFAULT 0,
  FailedCount INT NOT NULL CONSTRAINT DF_hdUsers_Failed DEFAULT 0, LockedUntil DATETIME2(0) NULL, LastSignIn DATETIME2(0) NULL,
  TokenHash CHAR(64) NULL, TokenKind NVARCHAR(10) NULL, TokenExpires DATETIME2(0) NULL,
  LinkedCorporateUser NVARCHAR(60) NULL, OnCall BIT NOT NULL CONSTRAINT DF_hdUsers_OnCall DEFAULT 0,
  NotifyEmail BIT NOT NULL CONSTRAINT DF_hdUsers_NotifyEmail DEFAULT 1,
  CreatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_hdUsers_Created DEFAULT SYSUTCDATETIME(), CreatedBy INT NULL)
GO
IF OBJECT_ID('hd.UserSites') IS NULL
CREATE TABLE hd.UserSites(UserId INT NOT NULL REFERENCES hd.Users(Id), SiteId INT NOT NULL REFERENCES hd.Sites(Id), CONSTRAINT PK_hdUserSites PRIMARY KEY(UserId, SiteId))
GO
IF OBJECT_ID('hd.Sessions') IS NULL
CREATE TABLE hd.Sessions(
  TokenHash CHAR(64) NOT NULL CONSTRAINT PK_hdSessions PRIMARY KEY,
  UserId INT NOT NULL, CreatedAt DATETIME2(0) NOT NULL, ExpiresAt DATETIME2(0) NOT NULL, LastSeenAt DATETIME2(0) NOT NULL,
  Ip NVARCHAR(64) NULL, UserAgent NVARCHAR(300) NULL)
GO
IF OBJECT_ID('hd.MfaCodes') IS NULL
CREATE TABLE hd.MfaCodes(
  Ticket CHAR(64) NOT NULL CONSTRAINT PK_hdMfa PRIMARY KEY, UserId INT NOT NULL, CodeHash CHAR(64) NOT NULL,
  ExpiresAt DATETIME2(0) NOT NULL, Attempts INT NOT NULL CONSTRAINT DF_hdMfa_Att DEFAULT 0)
GO
IF OBJECT_ID('hd.TrustedDevices') IS NULL
CREATE TABLE hd.TrustedDevices(TokenHash CHAR(64) NOT NULL CONSTRAINT PK_hdDev PRIMARY KEY, UserId INT NOT NULL, ExpiresAt DATETIME2(0) NOT NULL)
GO
IF OBJECT_ID('hd.Teams') IS NULL
CREATE TABLE hd.Teams(
  Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_hdTeams PRIMARY KEY,
  OrgId INT NOT NULL REFERENCES hd.Organisations(Id), Code NVARCHAR(30) NOT NULL CONSTRAINT UQ_hdTeams_Code UNIQUE,
  Name NVARCHAR(150) NOT NULL, Email NVARCHAR(200) NULL, Status NVARCHAR(10) NOT NULL CONSTRAINT DF_hdTeams_Status DEFAULT 'ACTIVE')
GO
IF OBJECT_ID('hd.TeamMembers') IS NULL
CREATE TABLE hd.TeamMembers(TeamId INT NOT NULL REFERENCES hd.Teams(Id), UserId INT NOT NULL REFERENCES hd.Users(Id), CONSTRAINT PK_hdTeamMembers PRIMARY KEY(TeamId, UserId))
GO
IF OBJECT_ID('hd.Services') IS NULL
CREATE TABLE hd.Services(
  Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_hdServices PRIMARY KEY,
  Code NVARCHAR(30) NOT NULL CONSTRAINT UQ_hdServices_Code UNIQUE, Name NVARCHAR(100) NOT NULL, Description NVARCHAR(400) NULL,
  Icon NVARCHAR(30) NULL, SortOrder INT NOT NULL CONSTRAINT DF_hdServices_Order DEFAULT 100,
  DefaultTeamId INT NULL REFERENCES hd.Teams(Id), VendorOrgId INT NULL REFERENCES hd.Organisations(Id),
  VendorEligible BIT NOT NULL CONSTRAINT DF_hdServices_Vendor DEFAULT 0,
  Status NVARCHAR(10) NOT NULL CONSTRAINT DF_hdServices_Status DEFAULT 'ACTIVE')
GO
IF OBJECT_ID('hd.RequestTypes') IS NULL
CREATE TABLE hd.RequestTypes(
  Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_hdReqTypes PRIMARY KEY,
  ServiceId INT NOT NULL REFERENCES hd.Services(Id), Code NVARCHAR(30) NOT NULL CONSTRAINT UQ_hdReqTypes_Code UNIQUE,
  Name NVARCHAR(150) NOT NULL, Kind NVARCHAR(10) NOT NULL,      -- INCIDENT | REQUEST
  Keywords NVARCHAR(400) NULL, DefaultSeverity NVARCHAR(10) NULL, FormJson NVARCHAR(MAX) NULL,
  ApprovalRequired BIT NOT NULL CONSTRAINT DF_hdReqTypes_Appr DEFAULT 0, TargetHours INT NULL, TeamId INT NULL REFERENCES hd.Teams(Id),
  SortOrder INT NOT NULL CONSTRAINT DF_hdReqTypes_Order DEFAULT 100, Status NVARCHAR(10) NOT NULL CONSTRAINT DF_hdReqTypes_Status DEFAULT 'ACTIVE')
GO
IF OBJECT_ID('hd.Calendars') IS NULL
CREATE TABLE hd.Calendars(
  Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_hdCal PRIMARY KEY, Code NVARCHAR(30) NOT NULL CONSTRAINT UQ_hdCal_Code UNIQUE,
  Name NVARCHAR(100) NOT NULL, HoursJson NVARCHAR(400) NOT NULL)   -- {"1":["08:00","18:00"],...} day 0 = Sunday
GO
IF OBJECT_ID('hd.Holidays') IS NULL
CREATE TABLE hd.Holidays(Day DATE NOT NULL CONSTRAINT PK_hdHolidays PRIMARY KEY, Name NVARCHAR(150) NOT NULL)
GO
IF OBJECT_ID('hd.SlaPolicies') IS NULL
CREATE TABLE hd.SlaPolicies(
  Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_hdSla PRIMARY KEY,
  Party NVARCHAR(10) NOT NULL,          -- CUSTOMER | VENDOR
  SupportPlan NVARCHAR(20) NOT NULL, Priority TINYINT NOT NULL,
  RespondMin INT NOT NULL, RestoreMin INT NOT NULL, FixMin INT NULL, AllHours BIT NOT NULL,
  CONSTRAINT UQ_hdSla UNIQUE(Party, SupportPlan, Priority))
GO
IF OBJECT_ID('hd.Tickets') IS NULL
CREATE TABLE hd.Tickets(
  Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_hdTickets PRIMARY KEY,
  Number NVARCHAR(20) NOT NULL CONSTRAINT UQ_hdTickets_No UNIQUE,
  Kind NVARCHAR(10) NOT NULL,
  OrgId INT NOT NULL REFERENCES hd.Organisations(Id), SiteId INT NULL REFERENCES hd.Sites(Id),
  ServiceId INT NOT NULL REFERENCES hd.Services(Id), RequestTypeId INT NULL REFERENCES hd.RequestTypes(Id),
  Title NVARCHAR(200) NOT NULL, Description NVARCHAR(MAX) NOT NULL, FormJson NVARCHAR(MAX) NULL,
  Severity NVARCHAR(10) NOT NULL, Priority TINYINT NOT NULL,
  Status NVARCHAR(20) NOT NULL,
  ReporterId INT NOT NULL REFERENCES hd.Users(Id), ContactPhone NVARCHAR(40) NULL, Source NVARCHAR(10) NOT NULL,
  TeamId INT NULL REFERENCES hd.Teams(Id), AssigneeId INT NULL REFERENCES hd.Users(Id),
  VendorOrgId INT NULL REFERENCES hd.Organisations(Id), VendorAssigneeId INT NULL REFERENCES hd.Users(Id), VendorStatus NVARCHAR(12) NULL,
  VendorRef NVARCHAR(60) NULL, VendorMayReply BIT NOT NULL CONSTRAINT DF_hdTickets_VMR DEFAULT 0, VendorAssignedAt DATETIME2(0) NULL,
  ParentId INT NULL, DuplicateOfId INT NULL, IsMajor BIT NOT NULL CONSTRAINT DF_hdTickets_Major DEFAULT 0,
  ApprovalStatus NVARCHAR(10) NULL, ApprovedBy INT NULL, ApprovedAt DATETIME2(0) NULL,
  Resolution NVARCHAR(MAX) NULL, ResolutionCode NVARCHAR(30) NULL, ResolvedBy INT NULL,
  CsatScore TINYINT NULL, CsatComment NVARCHAR(1000) NULL, ReopenCount INT NOT NULL CONSTRAINT DF_hdTickets_Reopen DEFAULT 0,
  CreatedAt DATETIME2(0) NOT NULL, UpdatedAt DATETIME2(0) NOT NULL, FirstResponseAt DATETIME2(0) NULL, ResolvedAt DATETIME2(0) NULL, ClosedAt DATETIME2(0) NULL,
  RowVer ROWVERSION)
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name='IX_hdTickets_Org' AND object_id=OBJECT_ID('hd.Tickets'))
CREATE INDEX IX_hdTickets_Org ON hd.Tickets(OrgId, Status) INCLUDE(SiteId, Priority, CreatedAt)
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name='IX_hdTickets_Status' AND object_id=OBJECT_ID('hd.Tickets'))
CREATE INDEX IX_hdTickets_Status ON hd.Tickets(Status, TeamId) INCLUDE(VendorOrgId, Priority, CreatedAt)
GO
IF OBJECT_ID('hd.TicketSla') IS NULL
CREATE TABLE hd.TicketSla(
  TicketId INT NOT NULL REFERENCES hd.Tickets(Id), Party NVARCHAR(10) NOT NULL,
  StartAt DATETIME2(0) NOT NULL, AllHours BIT NOT NULL,
  RespondMin INT NOT NULL, RestoreMin INT NOT NULL, FixMin INT NULL,
  RespondDue DATETIME2(0) NOT NULL, RestoreDue DATETIME2(0) NOT NULL, FixDue DATETIME2(0) NULL,
  RespondedAt DATETIME2(0) NULL, RestoredAt DATETIME2(0) NULL, FixedAt DATETIME2(0) NULL,
  PausedMin INT NOT NULL CONSTRAINT DF_hdSla_Paused DEFAULT 0, PausedSince DATETIME2(0) NULL,
  Warned TINYINT NOT NULL CONSTRAINT DF_hdSla_Warned DEFAULT 0, Breached TINYINT NOT NULL CONSTRAINT DF_hdSla_Breached DEFAULT 0,
  Stopped BIT NOT NULL CONSTRAINT DF_hdSla_Stopped DEFAULT 0,
  CONSTRAINT PK_hdTicketSla PRIMARY KEY(TicketId, Party))
GO
IF OBJECT_ID('hd.Messages') IS NULL
CREATE TABLE hd.Messages(
  Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_hdMessages PRIMARY KEY,
  TicketId INT NOT NULL REFERENCES hd.Tickets(Id), Channel NVARCHAR(10) NOT NULL,   -- PUBLIC | PARTNER | INTERNAL
  AuthorId INT NULL, Kind NVARCHAR(10) NOT NULL,                                      -- COMMENT | SYSTEM
  Body NVARCHAR(MAX) NOT NULL, CreatedAt DATETIME2(0) NOT NULL)
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name='IX_hdMessages_Ticket' AND object_id=OBJECT_ID('hd.Messages'))
CREATE INDEX IX_hdMessages_Ticket ON hd.Messages(TicketId, Id)
GO
IF OBJECT_ID('hd.Attachments') IS NULL
CREATE TABLE hd.Attachments(
  Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_hdAttach PRIMARY KEY,
  TicketId INT NOT NULL REFERENCES hd.Tickets(Id), MessageId INT NULL, Channel NVARCHAR(10) NOT NULL,
  Name NVARCHAR(260) NOT NULL, Mime NVARCHAR(100) NOT NULL, Size INT NOT NULL, Content VARBINARY(MAX) NOT NULL,
  UploadedBy INT NOT NULL, CreatedAt DATETIME2(0) NOT NULL)
GO
IF OBJECT_ID('hd.Knowledge') IS NULL
CREATE TABLE hd.Knowledge(
  Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_hdKb PRIMARY KEY,
  Number NVARCHAR(20) NOT NULL CONSTRAINT UQ_hdKb_No UNIQUE, Title NVARCHAR(200) NOT NULL,
  Audience NVARCHAR(10) NOT NULL, ServiceId INT NULL REFERENCES hd.Services(Id),
  Symptoms NVARCHAR(MAX) NULL, Cause NVARCHAR(MAX) NULL, Workaround NVARCHAR(MAX) NULL, Resolution NVARCHAR(MAX) NULL, Keywords NVARCHAR(400) NULL,
  Status NVARCHAR(10) NOT NULL, AuthorId INT NULL, ApprovedBy INT NULL, Version INT NOT NULL CONSTRAINT DF_hdKb_Ver DEFAULT 1,
  Views INT NOT NULL CONSTRAINT DF_hdKb_Views DEFAULT 0, Helpful INT NOT NULL CONSTRAINT DF_hdKb_Help DEFAULT 0, NotHelpful INT NOT NULL CONSTRAINT DF_hdKb_NotHelp DEFAULT 0,
  UpdatedAt DATETIME2(0) NOT NULL, ReviewDate DATE NULL)
GO
IF OBJECT_ID('hd.Announcements') IS NULL
CREATE TABLE hd.Announcements(
  Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_hdAnn PRIMARY KEY,
  Title NVARCHAR(200) NOT NULL, Body NVARCHAR(2000) NULL, Severity NVARCHAR(12) NOT NULL,   -- INFO | MAINTENANCE | DEGRADED | OUTAGE
  ServiceId INT NULL REFERENCES hd.Services(Id), StartsAt DATETIME2(0) NOT NULL, EndsAt DATETIME2(0) NULL,
  CreatedBy INT NOT NULL, CreatedAt DATETIME2(0) NOT NULL)
GO
IF OBJECT_ID('hd.Notifications') IS NULL
CREATE TABLE hd.Notifications(
  Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_hdNotif PRIMARY KEY,
  UserId INT NOT NULL, Title NVARCHAR(200) NOT NULL, Body NVARCHAR(1000) NULL, TicketId INT NULL,
  CreatedAt DATETIME2(0) NOT NULL, ReadAt DATETIME2(0) NULL)
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name='IX_hdNotif_User' AND object_id=OBJECT_ID('hd.Notifications'))
CREATE INDEX IX_hdNotif_User ON hd.Notifications(UserId, Id)
GO
IF OBJECT_ID('hd.OutboundMail') IS NULL
CREATE TABLE hd.OutboundMail(
  Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_hdMail PRIMARY KEY,
  Recipient NVARCHAR(200) NOT NULL, Subject NVARCHAR(300) NOT NULL, Body NVARCHAR(MAX) NOT NULL, Link NVARCHAR(400) NULL,
  Status NVARCHAR(10) NOT NULL, Attempts INT NOT NULL CONSTRAINT DF_hdMail_Att DEFAULT 0, LastError NVARCHAR(1000) NULL,
  CreatedAt DATETIME2(0) NOT NULL, NextTryAt DATETIME2(0) NOT NULL, SentAt DATETIME2(0) NULL)
GO
IF OBJECT_ID('hd.Audit') IS NULL
CREATE TABLE hd.Audit(
  Id BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_hdAudit PRIMARY KEY,
  At DATETIME2(0) NOT NULL, UserId INT NULL, Ip NVARCHAR(64) NULL, Action NVARCHAR(60) NOT NULL,
  Entity NVARCHAR(40) NULL, EntityId NVARCHAR(40) NULL, Details NVARCHAR(2000) NULL)
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name='IX_hdAudit_Entity' AND object_id=OBJECT_ID('hd.Audit'))
CREATE INDEX IX_hdAudit_Entity ON hd.Audit(Entity, EntityId)
GO
IF OBJECT_ID('hd.SavedReports') IS NULL
CREATE TABLE hd.SavedReports(
  Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_hdReports PRIMARY KEY,
  OwnerId INT NOT NULL, Name NVARCHAR(100) NOT NULL, Shared BIT NOT NULL, Definition NVARCHAR(MAX) NOT NULL, UpdatedAt DATETIME2(0) NOT NULL)
GO
IF COL_LENGTH('hd.Users','PrivacyVersion') IS NULL
ALTER TABLE hd.Users ADD PrivacyVersion INT NULL, PrivacyAcceptedAt DATETIME2(0) NULL
GO
IF OBJECT_ID('hd.PrivacyRequests') IS NULL
CREATE TABLE hd.PrivacyRequests(
  Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_hdPrivReq PRIMARY KEY,
  UserId INT NOT NULL, Kind NVARCHAR(20) NOT NULL,          -- COPY | CORRECT | DELETE | OBJECT | OTHER
  Details NVARCHAR(2000) NULL, Status NVARCHAR(10) NOT NULL, -- OPEN | DONE | REJECTED
  CreatedAt DATETIME2(0) NOT NULL, ClosedAt DATETIME2(0) NULL, ClosedBy INT NULL, Note NVARCHAR(2000) NULL)
GO
-- phone / desktop notifications (Web Push): one row per device that allowed notifications
IF OBJECT_ID('hd.PushDevices') IS NULL
CREATE TABLE hd.PushDevices(
  Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_hdPushDev PRIMARY KEY,
  UserId INT NOT NULL, Endpoint NVARCHAR(1000) NOT NULL, EndpointHash VARBINARY(32) NOT NULL, P256dh NVARCHAR(200) NOT NULL, Auth NVARCHAR(100) NOT NULL,
  Device NVARCHAR(200) NULL, CreatedAt DATETIME2(0) NOT NULL, LastOkAt DATETIME2(0) NULL, Failures INT NOT NULL CONSTRAINT DF_hdPushDev_F DEFAULT 0,
  CONSTRAINT UQ_hdPushDev_Endpoint UNIQUE (EndpointHash))
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name='IX_hdPushDev_User' AND object_id=OBJECT_ID('hd.PushDevices'))
CREATE INDEX IX_hdPushDev_User ON hd.PushDevices(UserId)
GO
-- written in the same transaction as the notification, sent by the background worker after it is committed
IF OBJECT_ID('hd.PushQueue') IS NULL
CREATE TABLE hd.PushQueue(
  Id BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_hdPushQ PRIMARY KEY,
  UserId INT NOT NULL, Title NVARCHAR(200) NOT NULL, Body NVARCHAR(400) NULL, Url NVARCHAR(400) NULL,
  CreatedAt DATETIME2(0) NOT NULL, SentAt DATETIME2(0) NULL)
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name='IX_hdPushQ_Open' AND object_id=OBJECT_ID('hd.PushQueue'))
CREATE INDEX IX_hdPushQ_Open ON hd.PushQueue(SentAt, Id)
GO
-- consent per purpose (SRS PRV-03): every change is a new row, so the history stays; the newest row is the current answer
IF OBJECT_ID('hd.Consents') IS NULL
CREATE TABLE hd.Consents(
  Id BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_hdConsents PRIMARY KEY,
  UserId INT NOT NULL, Purpose NVARCHAR(30) NOT NULL, Given BIT NOT NULL, At DATETIME2(0) NOT NULL, Ip NVARCHAR(64) NULL, Lang NVARCHAR(5) NULL)
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name='IX_hdConsents_User' AND object_id=OBJECT_ID('hd.Consents'))
CREATE INDEX IX_hdConsents_User ON hd.Consents(UserId, Purpose, Id)
GO
-- knowledge: pinned articles and publish / hide dates (SRS KC-02)
IF COL_LENGTH('hd.Knowledge','Pinned') IS NULL
ALTER TABLE hd.Knowledge ADD Pinned BIT NOT NULL CONSTRAINT DF_hdKb_Pinned DEFAULT 0, PublishFrom DATETIME2(0) NULL, HideAfter DATETIME2(0) NULL
GO
-- ===================================================================== Master Data (SRS 3.7 – 3.9)
-- master files, loaded by import; codes and barcodes are text so leading zeros stay; LastImportId allows a safe rollback
IF OBJECT_ID('hd.MdSuppliers') IS NULL
CREATE TABLE hd.MdSuppliers(
  Code NVARCHAR(20) NOT NULL CONSTRAINT PK_hdMdSup PRIMARY KEY, Name NVARCHAR(200) NOT NULL, Status NVARCHAR(10) NOT NULL,
  UpdatedAt DATETIME2(0) NOT NULL, LastImportId INT NULL)
GO
IF OBJECT_ID('hd.MdHierarchy') IS NULL
CREATE TABLE hd.MdHierarchy(
  Code NVARCHAR(20) NOT NULL CONSTRAINT PK_hdMdHier PRIMARY KEY, Level TINYINT NOT NULL,   -- 1 department · 2 sub department · 3 product class · 4 segment
  ParentCode NVARCHAR(20) NULL, Name NVARCHAR(200) NOT NULL, TaxCode NVARCHAR(10) NULL,       -- tax code: on any level, used by the levels below it
  Status NVARCHAR(10) NOT NULL, UpdatedAt DATETIME2(0) NOT NULL, LastImportId INT NULL)
GO
IF OBJECT_ID('hd.MdItems') IS NULL
CREATE TABLE hd.MdItems(
  ItemCode NVARCHAR(20) NOT NULL CONSTRAINT PK_hdMdItem PRIMARY KEY, Description NVARCHAR(200) NOT NULL,
  SupplierCode NVARCHAR(20) NULL, SubcatCode NVARCHAR(20) NULL, Uom NVARCHAR(10) NULL,
  Cost DECIMAL(18,4) NULL, Price DECIMAL(18,2) NULL, Status NVARCHAR(10) NOT NULL, UpdatedAt DATETIME2(0) NOT NULL, LastImportId INT NULL)
GO
IF OBJECT_ID('hd.MdBarcodes') IS NULL
CREATE TABLE hd.MdBarcodes(
  Barcode NVARCHAR(20) NOT NULL CONSTRAINT PK_hdMdBc PRIMARY KEY, ItemCode NVARCHAR(20) NOT NULL, Status NVARCHAR(10) NOT NULL,
  UpdatedAt DATETIME2(0) NOT NULL, LastImportId INT NULL)
GO
IF OBJECT_ID('hd.MdImports') IS NULL
CREATE TABLE hd.MdImports(
  Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_hdMdImp PRIMARY KEY, Kind NVARCHAR(12) NOT NULL,   -- SUPPLIERS | HIERARCHY | ITEMS | BARCODES
  FileName NVARCHAR(260) NOT NULL, Status NVARCHAR(12) NOT NULL,                                  -- CHECKED | APPLIED | ROLLED_BACK | CANCELLED
  RowsTotal INT NOT NULL, NewRows INT NOT NULL, ChangedRows INT NOT NULL, SameRows INT NOT NULL, ErrorRows INT NOT NULL,
  RowsJson NVARCHAR(MAX) NOT NULL, ErrorsJson NVARCHAR(MAX) NULL, BeforeJson NVARCHAR(MAX) NULL,
  UploadedBy INT NOT NULL, UploadedAt DATETIME2(0) NOT NULL, AppliedBy INT NULL, AppliedAt DATETIME2(0) NULL, RolledBackBy INT NULL, RolledBackAt DATETIME2(0) NULL)
GO
-- item requests from stores (MD-yyyy-nnnnnnn) with item lines; the request status follows its lines
IF OBJECT_ID('hd.MdRequests') IS NULL
CREATE TABLE hd.MdRequests(
  Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_hdMdReq PRIMARY KEY, Number NVARCHAR(20) NULL,
  Type NVARCHAR(14) NOT NULL,                       -- NEW_ITEM | CHANGE_ITEM | PRICE_CHANGE | DELIST
  OrgId INT NOT NULL, SiteId INT NOT NULL, Status NVARCHAR(18) NOT NULL,   -- DRAFT | SUBMITTED | IN_REVIEW | WAITING_PARTNER | COMPLETED | REJECTED | PARTLY_COMPLETED
  Title NVARCHAR(200) NULL, CreatedBy INT NOT NULL, CreatedAt DATETIME2(0) NOT NULL, SubmittedAt DATETIME2(0) NULL,
  AssigneeId INT NULL, UpdatedAt DATETIME2(0) NOT NULL, ClosedAt DATETIME2(0) NULL)
GO
-- request numbers are unique; drafts have no number yet (a plain UNIQUE constraint allows only one empty value)
IF OBJECT_ID('hd.UQ_hdMdReq_No','UQ') IS NOT NULL ALTER TABLE hd.MdRequests DROP CONSTRAINT UQ_hdMdReq_No
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name='UX_hdMdReq_No' AND object_id=OBJECT_ID('hd.MdRequests'))
CREATE UNIQUE INDEX UX_hdMdReq_No ON hd.MdRequests(Number) WHERE Number IS NOT NULL
GO
IF OBJECT_ID('hd.MdLines') IS NULL
CREATE TABLE hd.MdLines(
  Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_hdMdLine PRIMARY KEY, RequestId INT NOT NULL CONSTRAINT FK_hdMdLine_Req REFERENCES hd.MdRequests(Id),
  [LineNo] INT NOT NULL, Status NVARCHAR(12) NOT NULL,   -- DRAFT | IN_REVIEW | APPROVED | QUESTION | COMPLETED | REJECTED
  ItemCode NVARCHAR(20) NULL, Description NVARCHAR(200) NULL, Barcode NVARCHAR(20) NULL, SupplierCode NVARCHAR(20) NULL, SubcatCode NVARCHAR(20) NULL,
  Uom NVARCHAR(10) NULL, Cost DECIMAL(18,4) NULL, Price DECIMAL(18,2) NULL, Reason NVARCHAR(500) NULL,
  Question NVARCHAR(1000) NULL, Answer NVARCHAR(1000) NULL, RejectReason NVARCHAR(30) NULL, RejectNote NVARCHAR(500) NULL,
  NewItemCode NVARCHAR(20) NULL, DecidedBy INT NULL, DecidedAt DATETIME2(0) NULL)
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name='IX_hdMdLine_Req' AND object_id=OBJECT_ID('hd.MdLines'))
CREATE INDEX IX_hdMdLine_Req ON hd.MdLines(RequestId, [LineNo])
GO
IF OBJECT_ID('hd.MdEvents') IS NULL
CREATE TABLE hd.MdEvents(
  Id BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_hdMdEvt PRIMARY KEY, RequestId INT NOT NULL, LineId INT NULL, UserId INT NULL,
  At DATETIME2(0) NOT NULL, Text NVARCHAR(1500) NOT NULL, Internal BIT NOT NULL)
GO
-- items Master Data switched on for a store (a "new item" request that picked an item already in the master file)
IF OBJECT_ID('hd.MdStoreItems') IS NULL
CREATE TABLE hd.MdStoreItems(
  SiteId INT NOT NULL, ItemCode NVARCHAR(20) NOT NULL, RequestId INT NULL, ActivatedBy INT NULL, ActivatedAt DATETIME2(0) NOT NULL,
  CONSTRAINT PK_hdMdStoreItems PRIMARY KEY (SiteId, ItemCode))
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name='IX_hdMdEvt_Req' AND object_id=OBJECT_ID('hd.MdEvents'))
CREATE INDEX IX_hdMdEvt_Req ON hd.MdEvents(RequestId, Id)
GO
-- ===================================================================== SRS 3.5 / 3.6: SPAR or myPOS, Low–Critical, 24 x 7, TK numbers
-- who supports a service: SPAR (SPAR IT teams) or MYPOS (the retail-system vendor organisation); the ticket keeps its provider
IF COL_LENGTH('hd.Services','Provider') IS NULL
ALTER TABLE hd.Services ADD Provider NVARCHAR(10) NOT NULL CONSTRAINT DF_hdSvc_Provider DEFAULT 'SPAR'
GO
IF COL_LENGTH('hd.Tickets','Provider') IS NULL
ALTER TABLE hd.Tickets ADD Provider NVARCHAR(10) NOT NULL CONSTRAINT DF_hdTickets_Provider DEFAULT 'SPAR'
GO
-- once, on an installation that already has its catalogue: vendor services become myPOS, customer targets become the SRS ones (24 x 7)
IF NOT EXISTS (SELECT 1 FROM hd.Counters WHERE K='MIG_SRS_HD') AND EXISTS (SELECT 1 FROM hd.Services)
BEGIN
  UPDATE hd.Services SET Provider='MYPOS' WHERE VendorEligible=1 AND VendorOrgId IS NOT NULL;
  UPDATE p SET RespondMin=v.r, RestoreMin=v.s, AllHours=1
    FROM hd.SlaPolicies p JOIN (VALUES (1,15,240),(2,60,480),(3,240,1440),(4,480,4320)) v(pri,r,s) ON v.pri=p.Priority WHERE p.Party='CUSTOMER';
  INSERT hd.Counters(K,V) VALUES('MIG_SRS_HD',1);
END
GO
-- ===================================================================== installed app: work made offline is sent exactly once
IF COL_LENGTH('hd.Tickets','ClientRef') IS NULL
ALTER TABLE hd.Tickets ADD ClientRef NVARCHAR(40) NULL
GO
IF COL_LENGTH('hd.Messages','ClientRef') IS NULL
ALTER TABLE hd.Messages ADD ClientRef NVARCHAR(40) NULL
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name='UX_hdTickets_ClientRef' AND object_id=OBJECT_ID('hd.Tickets'))
CREATE UNIQUE INDEX UX_hdTickets_ClientRef ON hd.Tickets(ClientRef) WHERE ClientRef IS NOT NULL
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name='UX_hdMessages_ClientRef' AND object_id=OBJECT_ID('hd.Messages'))
CREATE UNIQUE INDEX UX_hdMessages_ClientRef ON hd.Messages(ClientRef) WHERE ClientRef IS NOT NULL
GO
-- ===================================================================== Partner Portal: myPOS intake, external number, collaboration, on-behalf logging (add-only)
IF COL_LENGTH('hd.Tickets','AcceptedAt') IS NULL
ALTER TABLE hd.Tickets ADD AcceptedAt DATETIME2(0) NULL, AcceptedBy INT NULL, RejectReasonCode NVARCHAR(40) NULL, RejectReason NVARCHAR(4000) NULL, RejectedBy INT NULL, RejectedAt DATETIME2(0) NULL,
  ExtCreatedAt DATETIME2(0) NULL, ExtRecordedBy INT NULL, ExtUpdatedAt DATETIME2(0) NULL, ExtStatus NVARCHAR(40) NULL, ExtNotes NVARCHAR(500) NULL, ExtNoReason NVARCHAR(40) NULL,
  LoggedBy INT NULL, RequesterName NVARCHAR(150) NULL, RequesterEmail NVARCHAR(200) NULL, ReceivedAt DATETIME2(0) NULL, SourceNote NVARCHAR(200) NULL, OriginalNotes NVARCHAR(MAX) NULL, EscalatedAt DATETIME2(0) NULL
GO
IF OBJECT_ID('hd.TicketDecisions') IS NULL
CREATE TABLE hd.TicketDecisions(
  Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_hdTicketDecisions PRIMARY KEY, TicketId INT NOT NULL REFERENCES hd.Tickets(Id), Kind NVARCHAR(20) NOT NULL, ByUser INT NOT NULL REFERENCES hd.Users(Id), FromOrgId INT NULL,
  At DATETIME2(0) NOT NULL, FromStatus NVARCHAR(20) NULL, ToStatus NVARCHAR(20) NULL, FromProvider NVARCHAR(10) NULL, ToProvider NVARCHAR(10) NULL, ReasonCode NVARCHAR(40) NULL, Reason NVARCHAR(4000) NULL, SlaNote NVARCHAR(200) NULL)
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name='IX_hdDecisions_Ticket' AND object_id=OBJECT_ID('hd.TicketDecisions'))
CREATE INDEX IX_hdDecisions_Ticket ON hd.TicketDecisions(TicketId, Id)
GO
IF OBJECT_ID('hd.TicketCollaborators') IS NULL
CREATE TABLE hd.TicketCollaborators(
  Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_hdTicketCollab PRIMARY KEY, TicketId INT NOT NULL REFERENCES hd.Tickets(Id), GroupCode NVARCHAR(30) NOT NULL, Kind NVARCHAR(30) NOT NULL, Reason NVARCHAR(4000) NULL,
  Status NVARCHAR(12) NOT NULL CONSTRAINT CK_hdCollab_Status CHECK (Status IN ('ACTIVE','COMPLETED','REMOVED')), AddedBy INT NOT NULL REFERENCES hd.Users(Id), AddedAt DATETIME2(0) NOT NULL,
  RespondedBy INT NULL, RespondedAt DATETIME2(0) NULL, Response NVARCHAR(4000) NULL, RemovedBy INT NULL, RemovedAt DATETIME2(0) NULL)
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name='IX_hdCollab_Ticket' AND object_id=OBJECT_ID('hd.TicketCollaborators'))
CREATE INDEX IX_hdCollab_Ticket ON hd.TicketCollaborators(TicketId, GroupCode, Status)
GO
IF OBJECT_ID('hd.TicketLinks') IS NULL
CREATE TABLE hd.TicketLinks(TicketId INT NOT NULL REFERENCES hd.Tickets(Id), OtherId INT NOT NULL REFERENCES hd.Tickets(Id), ByUser INT NOT NULL, At DATETIME2(0) NOT NULL, CONSTRAINT PK_hdTicketLinks PRIMARY KEY (TicketId, OtherId))
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name='IX_hdTickets_VendorRef' AND object_id=OBJECT_ID('hd.Tickets'))
CREATE INDEX IX_hdTickets_VendorRef ON hd.Tickets(VendorRef) WHERE VendorRef IS NOT NULL
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name='IX_hdTickets_Source' AND object_id=OBJECT_ID('hd.Tickets'))
CREATE INDEX IX_hdTickets_Source ON hd.Tickets(Source, CreatedAt)
GO
-- the product name in what is already saved (wording only, once)
IF NOT EXISTS (SELECT 1 FROM hd.Counters WHERE K='MIG_PORTAL_NAME')
BEGIN
  UPDATE hd.Settings SET V=REPLACE(REPLACE(REPLACE(V,'SPAR SaveMor Partner Help'+'desk','SaveMor Partner Portal'),'SaveMor Partner Help'+'desk','SaveMor Partner Portal'),'SaveMor Help'+'desk','SaveMor Partner Portal') WHERE V LIKE '%Help'+'desk%';
  INSERT hd.Counters(K,V) VALUES('MIG_PORTAL_NAME',1);
END
""";
}
