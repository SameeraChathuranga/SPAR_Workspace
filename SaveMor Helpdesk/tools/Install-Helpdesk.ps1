<#
.SYNOPSIS
  Installs or updates the SaveMor Partner Portal (separate Windows service, its OWN SQL Server database).

.DESCRIPTION
  Run as Administrator from the package folder (SaveMor-Helpdesk-Manager.exe does it with one click).
    - Windows service  SparHelpdesk       (folder C:\SPAR\Helpdesk, web port 8090)
    - its own database SaveMor_Helpdesk (created if missing; test instance: SaveMor_Helpdesk_Test), separate from the
      corporate system's database. An update keeps the database an existing installation uses
      (Move-HelpdeskDatabase.ps1 moves an older installation out of the corporate database).
    - its own SQL login NT SERVICE\SparHelpdesk with rights ONLY on schema [hd] of that database, plus backup rights
    - its own users, sign-in cookie and settings
    - nothing is shared with the corporate system: no shared sign-in, and the corporate settings are never changed
  Safe to re-run for updates: appsettings.Production.json and App_Data (keys, setup key) are kept.

  Internet access for SaveMor stores and the vendor: publish http://localhost:8090 with Cloudflare Tunnel
  (installation guide "SaveMor Partner Portal", part H2). Never open the port on the office router.

.EXAMPLE
  .\Install-Helpdesk.ps1
.EXAMPLE
  .\Install-Helpdesk.ps1 -Test              # test instance: SparHelpdeskTest, port 8091, database SaveMor_Helpdesk_Test
#>
param(
  [int]$HttpPort = 0,
  [string]$SqlInstance = '.\SQLEXPRESS',
  [string]$Database = '',
  [string]$InstallDir = '',
  [string]$ServiceName = '',
  [switch]$Test,
  [switch]$ResetConfig,
  [switch]$RestartCorporate,   # no longer used (the two systems are separate); kept so older managers still work
  [switch]$NoFirewall
)
$ErrorActionPreference = 'Stop'
function Step([string]$t) { Write-Host "`n== $t" -ForegroundColor Cyan }
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Run this script in PowerShell opened with "Run as administrator".'
}
if ($Test) {
  if (-not $HttpPort) { $HttpPort = 8091 }; if (-not $Database) { $Database = 'SaveMor_Helpdesk_Test' }; if (-not $InstallDir) { $InstallDir = 'C:\SPAR\HelpdeskTest' }; if (-not $ServiceName) { $ServiceName = 'SparHelpdeskTest' }
  $mode = 'Test'
} else {
  if (-not $HttpPort) { $HttpPort = 8090 }; if (-not $Database) { $Database = 'SaveMor_Helpdesk' }; if (-not $InstallDir) { $InstallDir = 'C:\SPAR\Helpdesk' }; if (-not $ServiceName) { $ServiceName = 'SparHelpdesk' }
  $mode = 'Live'
}
# the helpdesk has its OWN database (separate from the corporate system). An update keeps the database the installed
# helpdesk already uses - moving to SaveMor_Helpdesk is done on purpose with Move-HelpdeskDatabase.ps1, never by an update.
if (-not $PSBoundParameters.ContainsKey('Database') -and -not $ResetConfig -and (Test-Path (Join-Path $InstallDir 'appsettings.Production.json'))) {
  $found = $null
  try { $cs = [string](Get-Content (Join-Path $InstallDir 'appsettings.Production.json') -Raw | ConvertFrom-Json).ConnectionStrings.Helpdesk; if ($cs -match '(?i)(Database|Initial Catalog)\s*=\s*([^;]+)') { $found = $Matches[2].Trim() } } catch { }
  # never fall back to the default name for an existing installation: that would switch it to a new, empty database
  if (-not $found) { throw "The installed helpdesk's settings in $InstallDir could not be read, so its database is not known. Nothing was changed. Run the manager as administrator (or pass -Database)." }
  $Database = $found
}
if ($Database -notmatch '^[A-Za-z0-9_]+$') { throw 'The database name may contain only letters, numbers and underscore.' }
if ($ServiceName -notmatch '^[A-Za-z0-9_]+$') { throw 'The service name may contain only letters, numbers and underscore.' }
if (-not (Get-Command sqlcmd -ErrorAction SilentlyContinue)) { throw 'sqlcmd was not found. Install the SQL Server command line tools (or SQL Server Management Studio) first.' }
$src = Join-Path $PSScriptRoot 'helpdesk'
if (-not (Test-Path (Join-Path $src 'Spar.Helpdesk.exe'))) { throw "The helpdesk files were not found in $src. Run this script from the update package folder." }
$account = "NT SERVICE\$ServiceName"
$exe = Join-Path $InstallDir 'Spar.Helpdesk.exe'
$cfgFile = Join-Path $InstallDir 'appsettings.Production.json'

Step "Stopping $ServiceName (if running)"
$svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if ($svc -and $svc.Status -ne 'Stopped') { Stop-Service $ServiceName -Force; (Get-Service $ServiceName).WaitForStatus('Stopped', '00:01:30') }

Step "Copying the program to $InstallDir"
New-Item -ItemType Directory -Force $InstallDir | Out-Null
robocopy $src $InstallDir /E /NFL /NDL /NJH /NJS /NP /XF appsettings.Production.json /XD App_Data | Out-Null
if ($LASTEXITCODE -ge 8) { throw "Copying the files failed (robocopy exit code $LASTEXITCODE)." }
$appData = Join-Path $InstallDir 'App_Data'; New-Item -ItemType Directory -Force $appData | Out-Null

Step 'Windows service'
if (-not (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue)) {
  sc.exe create $ServiceName binPath= "`"$exe`"" start= delayed-auto obj= $account DisplayName= ("SaveMor Partner Portal" + $(if ($Test) { ' (TEST)' } else { '' })) | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Could not create the service $ServiceName." }
  sc.exe description $ServiceName 'SaveMor Partner Portal - IT service desk for independent retailers, SPAR IT and the retail-system vendor.' | Out-Null
  sc.exe failure $ServiceName reset= 86400 actions= restart/60000/restart/60000/restart/300000 | Out-Null
}
# the service account may write only to App_Data (keys, setup key); the program files stay read-only for it
icacls $InstallDir /grant "${account}:(OI)(CI)RX" /T /Q | Out-Null
icacls $appData /grant "${account}:(OI)(CI)M" /T /Q | Out-Null

Step "SQL Server: login $account with rights only on schema [hd] of $Database"
$sql = @"
SET NOCOUNT ON;
IF DB_ID(N'$Database') IS NULL BEGIN CREATE DATABASE [$Database]; ALTER DATABASE [$Database] SET RECOVERY SIMPLE; ALTER DATABASE [$Database] SET AUTO_CLOSE OFF; PRINT 'Created the helpdesk database $Database.'; END
IF NOT EXISTS (SELECT 1 FROM sys.server_principals WHERE name = N'$account') CREATE LOGIN [$account] FROM WINDOWS WITH DEFAULT_DATABASE = [$Database];
"@
# -C: trust the local SQL Server's self-signed certificate (ODBC Driver 18 encrypts by default and refuses it otherwise)
sqlcmd -S $SqlInstance -E -C -b -l 30 -Q $sql
if ($LASTEXITCODE -ne 0) { throw 'Could not create the SQL login. Run as a Windows user who is a SQL Server administrator.' }
$dbSql = @"
SET NOCOUNT ON;
IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N'$account') CREATE USER [$account] FOR LOGIN [$account] WITH DEFAULT_SCHEMA = hd;
IF SCHEMA_ID('hd') IS NULL EXEC('CREATE SCHEMA hd AUTHORIZATION [$account]');
ELSE ALTER AUTHORIZATION ON SCHEMA::hd TO [$account];
GRANT CREATE TABLE TO [$account];
ALTER ROLE db_backupoperator ADD MEMBER [$account];  -- the helpdesk backs up its own database every day
"@
$tmp = [IO.Path]::GetTempFileName(); [IO.File]::WriteAllText($tmp, $dbSql)
try { sqlcmd -S $SqlInstance -E -C -b -l 30 -d $Database -i $tmp; if ($LASTEXITCODE -ne 0) { throw 'Could not give the helpdesk its database rights.' } } finally { Remove-Item $tmp -ErrorAction SilentlyContinue }

Step 'Settings'
function ReadJson($p) { if (Test-Path $p) { try { return (Get-Content $p -Raw | ConvertFrom-Json) } catch { return $null } } return $null }
function SetProp($o, $name, $value) { if ($o.PSObject.Properties[$name]) { $o.$name = $value } else { $o | Add-Member -NotePropertyName $name -NotePropertyValue $value } }
$cfg = if ($ResetConfig) { $null } else { ReadJson $cfgFile }
$fresh = $null -eq $cfg
if ($fresh) { $cfg = [pscustomobject]@{} }
SetProp $cfg 'ConnectionStrings' ([pscustomobject]@{ Helpdesk = "Server=$SqlInstance;Database=$Database;Trusted_Connection=True;TrustServerCertificate=True;Encrypt=True" })
SetProp $cfg 'Kestrel' ([pscustomobject]@{ Endpoints = [pscustomobject]@{ Http = [pscustomobject]@{ Url = "http://*:$HttpPort" } } })
$site = if ($cfg.PSObject.Properties['Site']) { $cfg.Site } else { [pscustomobject]@{} }; SetProp $site 'Mode' $mode; SetProp $cfg 'Site' $site

# the helpdesk and the corporate system are separate: no shared sign-in (an old 'Switch' setting is removed)
if ($cfg.PSObject.Properties['Switch']) { $cfg.PSObject.Properties.Remove('Switch') }
$machine = $env:COMPUTERNAME.ToLower()
[IO.File]::WriteAllText($cfgFile, ($cfg | ConvertTo-Json -Depth 10))
icacls $cfgFile /inheritance:r /grant:r "Administrators:F" "SYSTEM:F" "${account}:R" /Q | Out-Null

if (-not $NoFirewall) {
  Step "Firewall: allow port $HttpPort on the office network (Domain / Private)"
  $fwName = "SPAR Partner Portal web ($ServiceName)"
  Get-NetFirewallRule -DisplayName $fwName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  New-NetFirewallRule -DisplayName $fwName -Direction Inbound -Protocol TCP -LocalPort $HttpPort -Action Allow -Profile Domain, Private | Out-Null
}

Step "Starting $ServiceName"
Start-Service $ServiceName
$ok = $false
for ($i = 0; $i -lt 30 -and -not $ok; $i++) { Start-Sleep 2; try { $s = Invoke-RestMethod "http://localhost:$HttpPort/api/status" -TimeoutSec 5; $ok = $true } catch { } }
if (-not $ok) { throw "The helpdesk did not answer on port $HttpPort. Open Event Viewer (Windows Logs > Application, source $ServiceName)." }
Write-Host "`nSaveMor Partner Portal is running: http://localhost:$HttpPort  (office network: http://${machine}:$HttpPort)" -ForegroundColor Green
if (-not $s.initialized) {
  $keyFile = Join-Path $appData 'setup-key.txt'
  for ($i = 0; $i -lt 10 -and -not (Test-Path $keyFile); $i++) { Start-Sleep 1 }
  if (Test-Path $keyFile) { Write-Host ("First-time setup key: " + (Get-Content $keyFile -Raw).Trim()) -ForegroundColor Yellow }
  Write-Host 'Open the address above and create the first SPAR IT administrator with this key.'
}
