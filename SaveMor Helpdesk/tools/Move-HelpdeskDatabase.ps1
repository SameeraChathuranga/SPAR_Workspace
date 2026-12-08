<#
.SYNOPSIS
  Gives the SaveMor Partner Portal its OWN database (SaveMor_Helpdesk). The corporate system is not changed.

.DESCRIPTION
  Older installations kept the helpdesk tables (schema hd) inside the corporate system's database. This script:
    1. checks the database the helpdesk uses now
    2. takes a copy-only backup of it
    3. stops the helpdesk service (the corporate system keeps running)
    4. creates SaveMor_Helpdesk and gives the helpdesk its rights there (as Install-Helpdesk.ps1 does)
    5. lets the installed helpdesk create its tables there (so they match its version exactly), then copies every
       helpdesk table across in one transaction and checks the row counts
    6. points the helpdesk at SaveMor_Helpdesk and starts it
  The old helpdesk tables stay in the corporate database untouched until you remove them (SaveMor Partner Portal Manager >
  Database > Remove old helpdesk tables from the corporate database), so nothing is lost if you need to go back.
  Run -WhatIf first: it only checks and shows what would be done.

.EXAMPLE
  .\Move-HelpdeskDatabase.ps1 -WhatIf
.EXAMPLE
  .\Move-HelpdeskDatabase.ps1
#>
param(
  [string]$NewDatabase = 'SaveMor_Helpdesk',
  [string]$HelpdeskService = 'SparHelpdesk',
  [string]$BackupFolder = 'C:\SPAR\Backups',
  [switch]$WhatIf
)
$ErrorActionPreference = 'Stop'
function Step([string]$t) { Write-Host "`n== $t" -ForegroundColor Cyan }
function Info([string]$t) { Write-Host "   $t" }
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Run this in PowerShell opened with "Run as administrator" (or from SaveMor Partner Portal Manager).' }
if ($NewDatabase -notmatch '^[A-Za-z0-9_]{1,100}$') { throw 'The database name may contain only letters, numbers and underscore.' }

$svc = Get-CimInstance Win32_Service -Filter "Name='$HelpdeskService'" -ErrorAction SilentlyContinue
if (-not $svc) { throw "The service $HelpdeskService is not installed." }
$dir = Split-Path ($svc.PathName.Trim('"').Split('"')[0])
$cfgFile = Join-Path $dir 'appsettings.Production.json'
$cfg = Get-Content $cfgFile -Raw | ConvertFrom-Json
$csb = New-Object System.Data.SqlClient.SqlConnectionStringBuilder([string]$cfg.ConnectionStrings.Helpdesk)
$sqlInstance = $csb.DataSource; $oldDb = $csb.InitialCatalog
$port = if ([string]$cfg.Kestrel.Endpoints.Http.Url -match ':(\d+)$') { [int]$Matches[1] } else { 8090 }

function Sql([string]$db, [string]$text, [int]$timeout = 600) {
  $c = New-Object System.Data.SqlClient.SqlConnection "Server=$sqlInstance;Database=$db;Trusted_Connection=True;TrustServerCertificate=True;Connect Timeout=30"
  $c.Open()
  try { $cmd = $c.CreateCommand(); $cmd.CommandTimeout = $timeout; $cmd.CommandText = $text; $t = New-Object System.Data.DataTable; $t.Load($cmd.ExecuteReader()); return ,$t }
  finally { $c.Close() }
}
function Scalar([string]$db, [string]$text) { $t = Sql $db $text; if ($t.Rows.Count -eq 0) { return $null }; return $t.Rows[0][0] }
function WaitHttp([int]$seconds) { for ($i = 0; $i -lt $seconds / 3; $i++) { try { $r = Invoke-WebRequest -UseBasicParsing "http://localhost:$port/api/status" -TimeoutSec 5; if ($r.Content -notmatch '"starting"') { return $true } } catch { }; Start-Sleep 3 }; return $false }

# ------------------------------------------------------------------ 1 checks
Step 'Checking'
if ($oldDb -eq $NewDatabase) { Write-Host "The helpdesk already uses its own database $NewDatabase - nothing to do." -ForegroundColor Green; return }
$state = Scalar 'master' "SELECT state_desc FROM sys.databases WHERE name = N'$oldDb'"
if ($state -ne 'ONLINE') { throw "The current helpdesk database $oldDb is $state. Repair it first: SPAR Server Manager > Database health > Repair databases." }
if (Scalar 'master' "SELECT COUNT(*) FROM sys.databases WHERE name = N'$NewDatabase'") {
  $rows = Scalar $NewDatabase "SELECT ISNULL(SUM(p.rows),0) FROM sys.tables t JOIN sys.partitions p ON p.object_id=t.object_id AND p.index_id IN (0,1) WHERE SCHEMA_NAME(t.schema_id)='hd' AND t.name IN ('Users','Tickets')"
  if ($rows -gt 0) { throw "$NewDatabase already exists and holds helpdesk users or tickets. Stopped so nothing is overwritten." }
}
$hdTables = Sql $oldDb "SELECT t.name, SUM(p.rows) AS rows FROM sys.tables t JOIN sys.partitions p ON p.object_id=t.object_id AND p.index_id IN (0,1) WHERE SCHEMA_NAME(t.schema_id)='hd' GROUP BY t.name ORDER BY t.name"
if ($hdTables.Rows.Count -eq 0) { throw "No helpdesk tables (schema hd) were found in $oldDb." }
$users = Scalar $oldDb "SELECT COUNT(*) FROM hd.Users"; $tickets = Scalar $oldDb "SELECT COUNT(*) FROM hd.Tickets"
Info "The helpdesk uses $oldDb now: $($hdTables.Rows.Count) tables, $users user(s), $tickets ticket(s)."
Info "It moves to its own database $NewDatabase on $sqlInstance. The corporate system and its data are not touched."
if ($WhatIf) { Write-Host "`nChecks passed. Run without -WhatIf to move it (about 3 minutes; only the helpdesk website stops meanwhile)." -ForegroundColor Green; return }

# ------------------------------------------------------------------ 2 backup
Step 'Safety backup (copy-only)'
New-Item -ItemType Directory -Force $BackupFolder | Out-Null
# SQL Server itself writes the .bak file: its service account needs write access to the folder
$sqlSvc = if ($sqlInstance -match '\\(.+)$') { "NT SERVICE\MSSQL`$$($Matches[1])" } else { 'NT SERVICE\MSSQLSERVER' }
icacls $BackupFolder /grant "${sqlSvc}:(OI)(CI)M" /Q | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
$bak = Join-Path $BackupFolder "${oldDb}_before_helpdesk_move_$stamp.bak"
Sql 'master' "BACKUP DATABASE [$oldDb] TO DISK = N'$bak' WITH COPY_ONLY, INIT, CHECKSUM" 3600 | Out-Null
Info $bak

# ------------------------------------------------------------------ 3 stop the helpdesk
Step "Stopping $HelpdeskService (the corporate system keeps running)"
$s = Get-Service $HelpdeskService; if ($s.Status -ne 'Stopped') { Stop-Service $HelpdeskService -Force; $s.WaitForStatus('Stopped', '00:02:00') }

$cfgSaved = "$cfgFile.before-move-$stamp"; Copy-Item $cfgFile $cfgSaved -Force
try {
  # ---------------------------------------------------------------- 4 new database and rights
  Step "Creating $NewDatabase"
  $acct = "NT SERVICE\$HelpdeskService"
  Sql 'master' "IF DB_ID(N'$NewDatabase') IS NULL BEGIN CREATE DATABASE [$NewDatabase]; ALTER DATABASE [$NewDatabase] SET RECOVERY SIMPLE; ALTER DATABASE [$NewDatabase] SET AUTO_CLOSE OFF; END" | Out-Null
  Sql 'master' "IF NOT EXISTS (SELECT 1 FROM sys.server_principals WHERE name = N'$acct') CREATE LOGIN [$acct] FROM WINDOWS; ALTER LOGIN [$acct] WITH DEFAULT_DATABASE = [$NewDatabase];" | Out-Null
  Sql $NewDatabase @"
IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N'$acct') CREATE USER [$acct] FOR LOGIN [$acct] WITH DEFAULT_SCHEMA = hd;
IF SCHEMA_ID('hd') IS NULL EXEC('CREATE SCHEMA hd AUTHORIZATION [$acct]'); ELSE ALTER AUTHORIZATION ON SCHEMA::hd TO [$acct];
GRANT CREATE TABLE TO [$acct];
ALTER ROLE db_backupoperator ADD MEMBER [$acct];
"@ | Out-Null

  # ---------------------------------------------------------------- 5 point the helpdesk there and let it create its tables
  Step 'Letting the helpdesk create its tables'
  $csb['Initial Catalog'] = $NewDatabase; $cfg.ConnectionStrings.Helpdesk = $csb.ConnectionString
  [IO.File]::WriteAllText($cfgFile, ($cfg | ConvertTo-Json -Depth 20), (New-Object Text.UTF8Encoding($false)))
  Start-Service $HelpdeskService
  $ready = $false
  for ($i = 0; $i -lt 60 -and -not $ready; $i++) { Start-Sleep 3; $ready = [int](Scalar $NewDatabase "SELECT COUNT(*) FROM sys.tables WHERE SCHEMA_NAME(schema_id)='hd'") -ge [Math]::Min(20, $hdTables.Rows.Count) -and (WaitHttp 3) }
  Stop-Service $HelpdeskService -Force; (Get-Service $HelpdeskService).WaitForStatus('Stopped', '00:02:00')
  if (-not $ready) { throw "The helpdesk did not create its tables in $NewDatabase within 3 minutes." }

  Step 'Copying the helpdesk data'
  $meta = Sql $NewDatabase @"
SELECT t.name AS tbl, OBJECTPROPERTY(t.object_id,'TableHasIdentity') AS hasId,
  STUFF((SELECT ',' + QUOTENAME(c.name) FROM sys.columns c
         WHERE c.object_id = t.object_id AND c.is_computed = 0 AND TYPE_NAME(c.user_type_id) NOT IN ('timestamp','rowversion')
           AND EXISTS (SELECT 1 FROM [$oldDb].sys.columns oc JOIN [$oldDb].sys.tables ot ON ot.object_id = oc.object_id
                       WHERE SCHEMA_NAME(ot.schema_id) = 'hd' AND ot.name = t.name AND oc.name = c.name)
         ORDER BY c.column_id FOR XML PATH('')), 1, 1, '') AS cols
FROM sys.tables t WHERE SCHEMA_NAME(t.schema_id) = 'hd'
"@
  $old = @{}; foreach ($r in $hdTables.Rows) { $old[$r.name] = [long]$r.rows }
  $sb = New-Object Text.StringBuilder
  [void]$sb.AppendLine('SET XACT_ABORT ON; SET NOCOUNT ON; BEGIN TRAN;')
  foreach ($r in $meta.Rows) { [void]$sb.AppendLine("ALTER TABLE hd.[$($r.tbl)] NOCHECK CONSTRAINT ALL;") }
  foreach ($r in $meta.Rows) { [void]$sb.AppendLine("DELETE hd.[$($r.tbl)];") }   # rows the helpdesk seeded at its first start
  foreach ($r in $meta.Rows) {
    if (-not $old.ContainsKey($r.tbl) -or [string]::IsNullOrEmpty([string]$r.cols)) { continue }
    if ($r.hasId -eq 1) { [void]$sb.AppendLine("SET IDENTITY_INSERT hd.[$($r.tbl)] ON;") }
    [void]$sb.AppendLine("INSERT hd.[$($r.tbl)] ($($r.cols)) SELECT $($r.cols) FROM [$oldDb].hd.[$($r.tbl)];")
    if ($r.hasId -eq 1) { [void]$sb.AppendLine("SET IDENTITY_INSERT hd.[$($r.tbl)] OFF;") }
  }
  foreach ($r in $meta.Rows) { [void]$sb.AppendLine("ALTER TABLE hd.[$($r.tbl)] WITH CHECK CHECK CONSTRAINT ALL;") }
  [void]$sb.AppendLine('COMMIT;')
  Sql $NewDatabase $sb.ToString() 3600 | Out-Null
  $missing = $old.Keys | Where-Object { -not ($meta.Rows | Where-Object tbl -eq $_) }
  if ($missing) { Write-Warning ("These old tables do not exist in this helpdesk version and were not copied: " + ($missing -join ', ')) }
  $bad = @()
  foreach ($r in $meta.Rows) {
    if (-not $old.ContainsKey($r.tbl)) { continue }
    $n = [long](Scalar $NewDatabase "SELECT COUNT_BIG(*) FROM hd.[$($r.tbl)]")
    if ($n -ne $old[$r.tbl]) { $bad += "$($r.tbl): $n of $($old[$r.tbl])" }
  }
  if ($bad.Count) { throw ('Row counts differ after the copy: ' + ($bad -join '; ')) }
  Info "All helpdesk tables copied; row counts match ($users user(s), $tickets ticket(s))."
}
catch {
  Write-Host "`nSTOPPED: $($_.Exception.Message)" -ForegroundColor Red
  Copy-Item $cfgSaved $cfgFile -Force
  Write-Host "The helpdesk settings were put back - it uses $oldDb as before (nothing there was changed)." -ForegroundColor Yellow
  try { Start-Service $HelpdeskService } catch { }
  exit 1
}

# ------------------------------------------------------------------ 6 start
Step "Starting $HelpdeskService"
Start-Service $HelpdeskService
Info ("Helpdesk website: " + $(if (WaitHttp 120) { 'responding' } else { 'not responding yet - wait a minute' }))
Write-Host "`nDone. The SaveMor Partner Portal now has its own database: $NewDatabase." -ForegroundColor Green
Write-Host "The corporate system was not changed. The old helpdesk tables are still in $oldDb (unused); remove them later in SaveMor Partner Portal Manager > Database."
