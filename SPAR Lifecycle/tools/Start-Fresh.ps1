<#
.SYNOPSIS
  Starts the SPAR site fresh on a NEW, empty database. The current database is kept untouched as an archive.

.DESCRIPTION
  Run as Administrator on the server, in the package folder.
    1. takes a SQL Server copy-only backup of the current database (extra safety)
    2. stops the service
    3. creates a new empty database (default SPAR_Lifecycle_<date>) and gives the service access to it
    4. points the service to the new database (only the database name in the connection string changes)
    5. starts the service and shows the setup key
  Then open the website: First-time setup -> setup key -> "Clean start" -> administrator name, user name and password.

  Nothing is deleted. To go back, run this script again with -UseDatabase <old database name>.

.EXAMPLE
  .\Start-Fresh.ps1
.EXAMPLE
  .\Start-Fresh.ps1 -UseDatabase SPAR_Lifecycle      # switch back to the old database
#>
param(
  [string]$NewDatabase = ('SPAR_Lifecycle_' + (Get-Date -Format 'yyyyMMdd_HHmm')),
  [string]$UseDatabase = '',
  [string]$InstallDir = 'C:\SPAR\Lifecycle',
  [string]$ServiceName = 'SparLifecycle',
  [string]$BackupFolder = 'C:\SPAR\Backups'
)
$ErrorActionPreference = 'Stop'
function Step([string]$t) { Write-Host "`n== $t" -ForegroundColor Cyan }
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Run this script in PowerShell opened with "Run as administrator".'
}
$target = if ($UseDatabase) { $UseDatabase } else { $NewDatabase }
if ($target -notmatch '^[A-Za-z0-9_]{1,100}$') { throw 'The database name may contain only letters, numbers and underscore.' }
$cfgFile = Join-Path $InstallDir 'appsettings.Production.json'
if (-not (Test-Path $cfgFile)) { throw "Settings file not found: $cfgFile. Is the system installed in $InstallDir?" }
$cfg = Get-Content $cfgFile -Raw | ConvertFrom-Json
$csb = New-Object System.Data.SqlClient.SqlConnectionStringBuilder([string]$cfg.ConnectionStrings.Spar)
$sqlInstance = $csb.DataSource; $oldDb = $csb.InitialCatalog; $sqlLogin = [string]$csb.UserID
if ($oldDb -eq $target) { Write-Host "The site already uses $target - nothing to change." -ForegroundColor Yellow; return }
$exists = (sqlcmd -S $sqlInstance -E -b -l 30 -h -1 -W -Q "SET NOCOUNT ON; SELECT CASE WHEN DB_ID(N'$target') IS NULL THEN 0 ELSE 1 END") -join ''
if ($LASTEXITCODE -ne 0) { throw "Cannot reach SQL Server $sqlInstance with your Windows account (it must be a SQL Server administrator)." }
if ($UseDatabase -and $exists.Trim() -ne '1') { throw "Database $UseDatabase does not exist." }
if (-not $UseDatabase -and $exists.Trim() -eq '1') { throw "Database $NewDatabase already exists. Choose another name with -NewDatabase." }

Step "Safety backup of the current database $oldDb (it is kept, not deleted)"
New-Item -ItemType Directory -Force $BackupFolder | Out-Null
$bak = Join-Path $BackupFolder ("${oldDb}_before_fresh_start_" + (Get-Date -Format 'yyyyMMdd_HHmmss') + '.bak')
sqlcmd -S $sqlInstance -E -b -l 30 -Q "BACKUP DATABASE [$oldDb] TO DISK = N'$bak' WITH COPY_ONLY, INIT, CHECKSUM"
if ($LASTEXITCODE -ne 0) { throw "The safety backup failed - nothing was changed. Check that SQL Server can write to $BackupFolder." }
Write-Host "Backup: $bak"

Step "Stopping the service $ServiceName"
$svc = Get-Service -Name $ServiceName
if ($svc.Status -ne 'Stopped') { Stop-Service $ServiceName -Force; (Get-Service $ServiceName).WaitForStatus('Stopped', '00:01:00') }

try {
  if (-not $UseDatabase) {
    Step "Creating the empty database $NewDatabase"
    $principal = if ($sqlLogin) { $sqlLogin } else { "NT SERVICE\$ServiceName" }
    sqlcmd -S $sqlInstance -E -b -l 30 -Q "SET NOCOUNT ON; CREATE DATABASE [$NewDatabase];"
    if ($LASTEXITCODE -ne 0) { throw "Could not create $NewDatabase." }
    sqlcmd -S $sqlInstance -E -b -l 30 -d $NewDatabase -Q "SET NOCOUNT ON; IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N'$principal') CREATE USER [$principal] FOR LOGIN [$principal]; ALTER ROLE db_owner ADD MEMBER [$principal];"
    if ($LASTEXITCODE -ne 0) { throw "Could not give $principal access to $NewDatabase." }
  }
  Step "Pointing the site to $target"
  $csb['Initial Catalog'] = $target
  $cfg.ConnectionStrings.Spar = $csb.ConnectionString
  [IO.File]::WriteAllText($cfgFile, ($cfg | ConvertTo-Json -Depth 10), (New-Object Text.UTF8Encoding($false))) # keeps the file's protected permissions
  $keyFile = Join-Path $InstallDir 'App_Data\setup-key.txt'
  if (Test-Path $keyFile) { Remove-Item $keyFile -Force } # a new key is made for the new database
}
finally {
  Step "Starting the service $ServiceName"
  Start-Service $ServiceName
}
$port = if ([string]$cfg.Kestrel.Endpoints.Http.Url -match ':(\d+)$') { $Matches[1] } else { '80' }
$st = $null
for ($i = 0; $i -lt 45 -and -not $st; $i++) { Start-Sleep 2; try { $st = Invoke-RestMethod "http://localhost:$port/api/status" -TimeoutSec 5 } catch { } }
if (-not $st) { throw "The service did not answer on port $port. Check Event Viewer > Application (source SparLifecycle)." }
Write-Host "`nThe site now uses $target. The previous database $oldDb is kept unchanged." -ForegroundColor Green
if (-not $st.initialized) {
  for ($i = 0; $i -lt 15 -and -not (Test-Path $keyFile); $i++) { Start-Sleep 1 }
  if (Test-Path $keyFile) { Write-Host "First-time setup key: $((Get-Content $keyFile).Trim())" -ForegroundColor Yellow }
  Write-Host "Open http://localhost:$port/ -> First-time setup -> enter the key -> 'Clean start' -> choose the administrator name, user name and password."
}
Write-Host "To go back to the old data later: .\Start-Fresh.ps1 -UseDatabase $oldDb"
