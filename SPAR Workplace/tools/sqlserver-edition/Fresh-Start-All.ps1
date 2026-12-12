<#
.SYNOPSIS
  Fresh start for BOTH systems, each on its own new, empty database: SPAR_Lifecycle (corporate) and SaveMor_Helpdesk.

.DESCRIPTION
  Run as Administrator (SPAR Server Manager > Database health > Fresh start runs it for you).
    1. stops the corporate service and the Partner Portal
    2. takes the old databases out of SQL Server: an online one is backed up first; each is set offline and removed,
       and its data files are MOVED to an archive folder (C:\SPAR\Backups\old-databases_<date>) - nothing is destroyed,
       the files can be attached again in SQL Server Management Studio
    3. creates two new empty databases - SPAR_Lifecycle for the corporate system and SaveMor_Helpdesk for the Partner
       Helpdesk (both stay open: auto-close off) - and gives each service access to its own database only
    4. points each service at its database and starts them
    5. shows the two first-time setup keys

  After that: open the corporate site -> First-time setup -> key -> "Clean start"; open the helpdesk (port 8090) ->
  First-time setup -> key -> first SPAR IT administrator. The test site and the development database are not touched.
  Run -WhatIf first: it only shows what would be done.

.EXAMPLE
  .\Fresh-Start-All.ps1 -WhatIf
.EXAMPLE
  .\Fresh-Start-All.ps1
#>
param(
  [string]$NewDatabase = 'SPAR_Lifecycle',
  [string]$HelpdeskDatabase = 'SaveMor_Helpdesk',
  [string]$CorporateService = 'SparLifecycle',
  [string]$HelpdeskService = 'SparHelpdesk',
  [string]$BackupFolder = 'C:\SPAR\Backups',
  [switch]$WhatIf
)
$ErrorActionPreference = 'Stop'
function Step([string]$t) { Write-Host "`n== $t" -ForegroundColor Cyan }
function Info([string]$t) { Write-Host "   $t" }
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Run this in PowerShell opened with "Run as administrator" (or from SPAR Server Manager).' }
if ($NewDatabase -notmatch '^[A-Za-z0-9_]{1,100}$') { throw 'The database name may contain only letters, numbers and underscore.' }

function SvcDir([string]$name) { $s = Get-CimInstance Win32_Service -Filter "Name='$name'" -ErrorAction SilentlyContinue; if ($s) { return Split-Path ($s.PathName.Trim('"').Split('"')[0]) } return $null }
function PortOf($cfg, [int]$default) { if ([string]$cfg.Kestrel.Endpoints.Http.Url -match ':(\d+)$') { return [int]$Matches[1] } return $default }

# ------------------------------------------------------------------ what is installed
$corpDir = SvcDir $CorporateService; if (-not $corpDir) { throw "The service $CorporateService is not installed." }
$hdDir = SvcDir $HelpdeskService
$corpCfgFile = Join-Path $corpDir 'appsettings.Production.json'; $corpCfg = Get-Content $corpCfgFile -Raw | ConvertFrom-Json
$corpCsb = New-Object System.Data.SqlClient.SqlConnectionStringBuilder([string]$corpCfg.ConnectionStrings.Spar)
$sqlInstance = $corpCsb.DataSource; $sqlLogin = [string]$corpCsb.UserID
$hdCfgFile = $null; $hdCfg = $null; $hdCsb = $null
if ($hdDir) { $hdCfgFile = Join-Path $hdDir 'appsettings.Production.json'; $hdCfg = Get-Content $hdCfgFile -Raw | ConvertFrom-Json; $hdCsb = New-Object System.Data.SqlClient.SqlConnectionStringBuilder([string]$hdCfg.ConnectionStrings.Helpdesk) }

function Sql([string]$db, [string]$text, [int]$timeout = 600) {
  $c = New-Object System.Data.SqlClient.SqlConnection "Server=$sqlInstance;Database=$db;Trusted_Connection=True;TrustServerCertificate=True;Connect Timeout=30"
  $c.Open()
  try { $cmd = $c.CreateCommand(); $cmd.CommandTimeout = $timeout; $cmd.CommandText = $text; $t = New-Object System.Data.DataTable; $t.Load($cmd.ExecuteReader()); return ,$t }
  finally { $c.Close() }
}

$old = @($corpCsb.InitialCatalog)
if ($hdCsb) { $old += $hdCsb.InitialCatalog }
$old += $NewDatabase, $HelpdeskDatabase, 'SPAR_Lifecycle_OldHelpdesk'
$old = $old | Where-Object { $_ } | Select-Object -Unique
$existing = Sql 'master' ("SELECT d.name, d.state_desc, f.type_desc, f.physical_name FROM sys.databases d JOIN sys.master_files f ON f.database_id = d.database_id WHERE d.name IN (" + (($old | ForEach-Object { "N'$_'" }) -join ',') + ")")
$dbs = $existing.Rows | Group-Object name
$dataDir = [string](Sql 'master' "SELECT CAST(SERVERPROPERTY('InstanceDefaultDataPath') AS NVARCHAR(400))").Rows[0][0]
$stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
$archive = Join-Path $BackupFolder "old-databases_$stamp"

Step 'Plan'
foreach ($g in $dbs) { Info ("Remove {0} ({1}) - its files go to {2}" -f $g.Name, $g.Group[0].state_desc.Replace('_', ' '), $archive) }
Info "Create the new empty database $NewDatabase for the corporate system"
if ($hdDir) { Info "Create the new empty database $HelpdeskDatabase for the Partner Portal" }
Info "SQL Server: $sqlInstance (data folder $dataDir)"
if ($WhatIf) { Write-Host "`nNothing was changed. Run without -WhatIf to do it (about 3 minutes; the websites are stopped meanwhile)." -ForegroundColor Green; return }

# ------------------------------------------------------------------ 1 stop
Step 'Stopping the services'
foreach ($s in @($HelpdeskService, $CorporateService)) { $v = Get-Service $s -ErrorAction SilentlyContinue; if ($v -and $v.Status -ne 'Stopped') { Stop-Service $s -Force; $v.WaitForStatus('Stopped', '00:02:00') }; if ($v) { Info "$s stopped" } }

# ------------------------------------------------------------------ 2 old databases out (archived, not destroyed)
Step "Taking the old databases out (archive: $archive)"
New-Item -ItemType Directory -Force $archive | Out-Null
foreach ($g in $dbs) {
  $name = $g.Name; $state = $g.Group[0].state_desc
  if ($state -eq 'ONLINE') {
    $bak = Join-Path $archive "$name.bak"
    try { Sql 'master' "BACKUP DATABASE [$name] TO DISK = N'$bak' WITH COPY_ONLY, INIT, CHECKSUM" 3600 | Out-Null; Info "$name backed up to $bak" } catch { Write-Warning "Backup of $name failed: $($_.Exception.Message) - its files are still archived." }
  }
  Sql 'master' "ALTER DATABASE [$name] SET OFFLINE WITH ROLLBACK IMMEDIATE" | Out-Null
  Sql 'master' "DROP DATABASE [$name]" | Out-Null      # an offline database is removed from SQL Server but its files stay on disk
  foreach ($f in $g.Group) {
    $p = [string]$f.physical_name
    try { if (Test-Path $p) { Move-Item $p (Join-Path $archive (Split-Path $p -Leaf)) -Force } }
    catch { Write-Warning "Could not move $p (it stays where it is and is not used any more): $($_.Exception.Message)" }
  }
  Info "$name removed from SQL Server (files archived)"
}
"Old SPAR databases taken out on $(Get-Date) by $env:USERDOMAIN\$env:USERNAME. To look at one again: SQL Server Management Studio > Databases > Attach > choose the .mdf file here." |
  Set-Content (Join-Path $archive 'READ-ME.txt')

# ------------------------------------------------------------------ 3 new database
Step "Creating the new empty database $NewDatabase"
$mdf = Join-Path $dataDir "${NewDatabase}_$stamp.mdf"; $ldf = Join-Path $dataDir "${NewDatabase}_${stamp}_log.ldf"
Sql 'master' "CREATE DATABASE [$NewDatabase] ON (NAME = N'$NewDatabase', FILENAME = N'$mdf') LOG ON (NAME = N'${NewDatabase}_log', FILENAME = N'$ldf'); ALTER DATABASE [$NewDatabase] SET RECOVERY SIMPLE; ALTER DATABASE [$NewDatabase] SET AUTO_CLOSE OFF;" | Out-Null
$corpPrincipal = if ($sqlLogin) { $sqlLogin } else { "NT SERVICE\$CorporateService" }
Sql $NewDatabase "IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N'$corpPrincipal') CREATE USER [$corpPrincipal] FOR LOGIN [$corpPrincipal]; ALTER ROLE db_owner ADD MEMBER [$corpPrincipal];" | Out-Null
Info "Corporate access: $corpPrincipal"
if ($hdDir) {
  $acct = "NT SERVICE\$HelpdeskService"
  # the Partner Portal gets its OWN database, separate from the corporate one
  $hmdf = Join-Path $dataDir "${HelpdeskDatabase}_$stamp.mdf"; $hldf = Join-Path $dataDir "${HelpdeskDatabase}_${stamp}_log.ldf"
  Sql 'master' "CREATE DATABASE [$HelpdeskDatabase] ON (NAME = N'$HelpdeskDatabase', FILENAME = N'$hmdf') LOG ON (NAME = N'${HelpdeskDatabase}_log', FILENAME = N'$hldf'); ALTER DATABASE [$HelpdeskDatabase] SET RECOVERY SIMPLE; ALTER DATABASE [$HelpdeskDatabase] SET AUTO_CLOSE OFF;" | Out-Null
  Sql 'master' "IF NOT EXISTS (SELECT 1 FROM sys.server_principals WHERE name = N'$acct') CREATE LOGIN [$acct] FROM WINDOWS; ALTER LOGIN [$acct] WITH DEFAULT_DATABASE = [$HelpdeskDatabase];" | Out-Null
  Sql $HelpdeskDatabase @"
IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N'$acct') CREATE USER [$acct] FOR LOGIN [$acct] WITH DEFAULT_SCHEMA = hd;
IF SCHEMA_ID('hd') IS NULL EXEC('CREATE SCHEMA hd AUTHORIZATION [$acct]');
GRANT CREATE TABLE TO [$acct];
ALTER ROLE db_backupoperator ADD MEMBER [$acct];
"@ | Out-Null
  Info "Helpdesk database: $HelpdeskDatabase (access: $acct)"
}

# ------------------------------------------------------------------ 4 settings and start
Step 'Pointing each service at its database'
$corpCsb['Initial Catalog'] = $NewDatabase; $corpCfg.ConnectionStrings.Spar = $corpCsb.ConnectionString
[IO.File]::WriteAllText($corpCfgFile, ($corpCfg | ConvertTo-Json -Depth 20), (New-Object Text.UTF8Encoding($false)))
$corpKey = Join-Path $corpDir 'App_Data\setup-key.txt'; if (Test-Path $corpKey) { Remove-Item $corpKey -Force }
$hdKey = $null
if ($hdDir) {
  $hdCsb['Initial Catalog'] = $HelpdeskDatabase; $hdCfg.ConnectionStrings.Helpdesk = $hdCsb.ConnectionString
  [IO.File]::WriteAllText($hdCfgFile, ($hdCfg | ConvertTo-Json -Depth 20), (New-Object Text.UTF8Encoding($false)))
  $hdKey = Join-Path $hdDir 'App_Data\setup-key.txt'; if (Test-Path $hdKey) { Remove-Item $hdKey -Force }
}

Step 'Starting the services'
Start-Service $CorporateService
if ($hdDir) { Start-Service $HelpdeskService }
$corpPort = PortOf $corpCfg 80; $hdPort = if ($hdCfg) { PortOf $hdCfg 8090 } else { 0 }
foreach ($p in @($corpPort, $hdPort) | Where-Object { $_ }) {
  $ok = $false; for ($i = 0; $i -lt 60 -and -not $ok; $i++) { Start-Sleep 3; try { $r = Invoke-WebRequest -UseBasicParsing "http://localhost:$p/api/status" -TimeoutSec 5; $ok = $r.Content -notmatch '"starting"' } catch { } }
  Info ("Port {0}: {1}" -f $p, $(if ($ok) { 'responding' } else { 'not responding yet - wait a minute' }))
}
for ($i = 0; $i -lt 20 -and -not ((Test-Path $corpKey) -and (-not $hdKey -or (Test-Path $hdKey))); $i++) { Start-Sleep 2 }
Write-Host ("`nDone. The corporate system uses the new empty database $NewDatabase" + $(if ($hdDir) { " and the Partner Portal its own new database $HelpdeskDatabase." } else { '.' })) -ForegroundColor Green
if (Test-Path $corpKey) { Write-Host "Corporate first-time setup key: $((Get-Content $corpKey).Trim())   -> http://localhost$(if ($corpPort -ne 80) { ":$corpPort" })/  (choose 'Clean start')" -ForegroundColor Yellow }
if ($hdKey -and (Test-Path $hdKey)) { Write-Host "Partner Portal first-time setup key: $((Get-Content $hdKey).Trim())   -> http://localhost:$hdPort/" -ForegroundColor Yellow }
Write-Host "The old databases are archived in $archive (delete that folder when you are sure you do not need them)."
