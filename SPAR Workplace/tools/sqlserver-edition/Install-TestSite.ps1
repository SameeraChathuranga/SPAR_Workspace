<#
.SYNOPSIS
  Installs or updates the SPAR TEST SITE next to the live system, optionally with a copy of the live data.

.DESCRIPTION
  Run as Administrator from the package folder (SPAR-Manager.exe has a button for it).
  The test site is completely separate from the live system:
    - its own Windows service  SparLifecycleTest   (folder C:\SPAR\LifecycleTest)
    - its own database         SPAR_Lifecycle_Test (the live database SPAR_Lifecycle is only read, to copy it)
    - its own web address      http://<this computer>:8080
  On the test site everything is allowed (reset to sample data, clear data, import), a red TEST SITE banner is shown,
  and no e-mail / SMS / WhatsApp is sent to people. The live site never allows reset, clear or import.

  -CopyLiveData replaces the test data with a fresh copy of the live database (same users and passwords).
  Sign-in sessions are not copied, so everyone signs in again on the test site.

.EXAMPLE
  .\Install-TestSite.ps1 -CopyLiveData
.EXAMPLE
  .\Install-TestSite.ps1 -HttpPort 8090
#>
param(
  [int]$HttpPort = 8080,
  [switch]$CopyLiveData,
  [string]$SqlInstance = '.\SQLEXPRESS',
  [string]$LiveDatabase = 'SPAR_Lifecycle',
  [string]$TestDatabase = 'SPAR_Lifecycle_Test',
  [string]$InstallDir = 'C:\SPAR\LifecycleTest',
  [string]$ServiceName = 'SparLifecycleTest',
  [string]$BackupFolder = 'C:\SPAR\BackupsTest'
)
$ErrorActionPreference = 'Stop'
function Step([string]$t) { Write-Host "`n== $t" -ForegroundColor Cyan }
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Run this script in PowerShell opened with "Run as administrator".'
}
if ($TestDatabase -eq $LiveDatabase) { throw 'The test database must not be the live database.' }
if ($ServiceName -eq 'SparLifecycle') { throw 'The test site must not use the live service name.' }
if ($TestDatabase -notmatch '^[A-Za-z0-9_]+$' -or $LiveDatabase -notmatch '^[A-Za-z0-9_]+$') { throw 'Database names may contain only letters, numbers and underscore.' }
$live = Get-CimInstance Win32_Service -Filter "Name='SparLifecycle'" -ErrorAction SilentlyContinue
if ($live) {
  $liveCfg = Join-Path (Split-Path ($live.PathName.Trim('"'))) 'appsettings.Production.json'
  $liveText = try { Get-Content $liveCfg -Raw -ErrorAction Stop } catch { '' }
  if ($liveText -match "`"http://\*:$HttpPort`"") { throw "Port $HttpPort is used by the live site. Choose another port with -HttpPort." }
}

if ($CopyLiveData) {
  Step "Copying the live database $LiveDatabase into $TestDatabase"
  $svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
  if ($svc -and $svc.Status -ne 'Stopped') { Stop-Service $ServiceName -Force; (Get-Service $ServiceName).WaitForStatus('Stopped', '00:01:00') }
  # the copy goes through a temporary .bak in the live backup folder, which SQL Server can already write to
  $bakDir = 'C:\SPAR\Backups'; New-Item -ItemType Directory -Force $bakDir | Out-Null
  $bak = Join-Path $bakDir ('copy_for_test_' + (Get-Date -Format 'yyyyMMdd_HHmmss') + '.bak')
  sqlcmd -S $SqlInstance -E -b -l 30 -Q "BACKUP DATABASE [$LiveDatabase] TO DISK = N'$bak' WITH COPY_ONLY, INIT"
  if ($LASTEXITCODE -ne 0) { throw "Could not read the live database (copy-only backup to $bak). Check that SQL Server can write to $bakDir." }
  $restore = @"
SET NOCOUNT ON;
DECLARE @data NVARCHAR(400) = CONVERT(NVARCHAR(400), SERVERPROPERTY('InstanceDefaultDataPath')), @log NVARCHAR(400) = CONVERT(NVARCHAR(400), SERVERPROPERTY('InstanceDefaultLogPath'));
DECLARE @files TABLE (LogicalName NVARCHAR(128), PhysicalName NVARCHAR(260), Type CHAR(1), FileGroupName NVARCHAR(128), Size NUMERIC(20,0), MaxSize NUMERIC(20,0), FileId BIGINT, CreateLSN NUMERIC(25,0), DropLSN NUMERIC(25,0), UniqueId UNIQUEIDENTIFIER, ReadOnlyLSN NUMERIC(25,0), ReadWriteLSN NUMERIC(25,0), BackupSizeInBytes BIGINT, SourceBlockSize INT, FileGroupId INT, LogGroupGUID UNIQUEIDENTIFIER, DifferentialBaseLSN NUMERIC(25,0), DifferentialBaseGUID UNIQUEIDENTIFIER, IsReadOnly BIT, IsPresent BIT, TDEThumbprint VARBINARY(32), SnapshotURL NVARCHAR(360));
INSERT @files EXEC('RESTORE FILELISTONLY FROM DISK = N''$bak''');
DECLARE @move NVARCHAR(MAX) = N'';
SELECT @move += N', MOVE N''' + LogicalName + N''' TO N''' + CASE WHEN Type = 'L' THEN @log ELSE @data END + N'$TestDatabase' + CASE WHEN Type = 'L' THEN N'_log.ldf' ELSE N'_' + CAST(FileId AS NVARCHAR(10)) + N'.mdf' END + N'''' FROM @files;
IF DB_ID(N'$TestDatabase') IS NOT NULL ALTER DATABASE [$TestDatabase] SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
DECLARE @sql NVARCHAR(MAX) = N'RESTORE DATABASE [$TestDatabase] FROM DISK = N''$bak'' WITH REPLACE, RECOVERY' + @move;
EXEC(@sql);
ALTER DATABASE [$TestDatabase] SET MULTI_USER;
"@
  $tmp = Join-Path $env:TEMP ('spar-test-restore-' + [Guid]::NewGuid().ToString('N') + '.sql')
  [IO.File]::WriteAllText($tmp, $restore, (New-Object Text.UTF8Encoding($false)))
  try {
    sqlcmd -S $SqlInstance -E -b -l 30 -i $tmp
    if ($LASTEXITCODE -ne 0) { throw 'Restoring the copy into the test database failed (see the message above).' }
  } finally { Remove-Item $tmp -ErrorAction SilentlyContinue; Remove-Item $bak -ErrorAction SilentlyContinue }
  # the copy must not keep the live service's access or anyone's live sign-in; queued messages are not sent from the test site
  sqlcmd -S $SqlInstance -E -b -l 30 -d $TestDatabase -Q "SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N'NT SERVICE\SparLifecycle') DROP USER [NT SERVICE\SparLifecycle]; DELETE dbo.Sessions; UPDATE dbo.OutboundMessages SET Status='SKIPPED', LastError='Copied to the test site' WHERE Status='PENDING';"
  if ($LASTEXITCODE -ne 0) { throw 'Could not prepare the copied test database.' }
  Write-Host "Live data copied into $TestDatabase (the live database was only read)."
}

Step 'Installing / updating the test site service'
& (Join-Path $PSScriptRoot 'Install-Server.ps1') -InstallDir $InstallDir -SqlInstance $SqlInstance -Database $TestDatabase -HttpPort $HttpPort `
  -ServiceName $ServiceName -BackupFolder $BackupFolder -SiteMode Test
Write-Host "`nTEST SITE ready: http://$($env:COMPUTERNAME):$HttpPort  (red TEST SITE banner; the live site is not affected)" -ForegroundColor Green
