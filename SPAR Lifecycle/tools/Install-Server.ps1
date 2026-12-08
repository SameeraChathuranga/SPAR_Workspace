<#
.SYNOPSIS
  Installs or updates the SPAR Lifecycle server as a Windows service.

.DESCRIPTION
  Run as Administrator on the server, from the package folder made by Publish.ps1
  (SPAR-Manager.exe runs this script for you).
  Safe to re-run for updates: configuration (appsettings.Production.json), App_Data and certs are kept.

  What it does:
    1. copies the application to -InstallDir
    2. writes appsettings.Production.json (first install, or with -ResetConfig)
    3. creates the Windows service "SparLifecycle" running as the virtual account NT SERVICE\SparLifecycle
    4. creates the SQL Server database and gives the application access to that database only:
         - SQL Server on this computer: Windows sign-in as NT SERVICE\SparLifecycle (default)
         - SQL Server on another computer: a SQL login (-SqlUser / -SqlPassword)
    5. prepares the backup folder for nightly SQL Server backups (SQL Server on this computer)
    6. opens the firewall port(s) and starts the service
    7. shows the setup key for the first sign-in

.EXAMPLE
  # SQL Server on this computer, HTTPS (recommended)
  .\Install-Server.ps1 -HostName elm.spar.lk -PfxPath C:\certs\elm.pfx -PfxPassword (Read-Host -AsSecureString 'PFX password')

.EXAMPLE
  # SQL Server on another computer, with a SQL login created by this script (using your Windows account's SQL rights)
  .\Install-Server.ps1 -SqlInstance SQLSRV01\SQLEXPRESS -SqlUser spar_app -SqlPassword (Read-Host -AsSecureString 'Password for spar_app')

.EXAMPLE
  # ...or using the SQL administrator login (e.g. sa) to create it
  .\Install-Server.ps1 -SqlInstance SQLSRV01 -SqlUser spar_app -SqlPassword (Read-Host -AsSecureString 'spar_app') -SqlAdminUser sa -SqlAdminPassword (Read-Host -AsSecureString 'sa')

.EXAMPLE
  # HTTP only, inside the company network (testing / pilot)
  .\Install-Server.ps1 -HttpPort 8080
#>
param(
  [string]$InstallDir = 'C:\SPAR\Lifecycle',
  [string]$SqlInstance = '.\SQLEXPRESS',
  [string]$Database = 'SPAR_Lifecycle',
  [string]$SqlUser = '',
  [SecureString]$SqlPassword,
  [string]$SqlAdminUser = '',
  [SecureString]$SqlAdminPassword,
  [string]$HostName = $env:COMPUTERNAME,
  [int]$HttpPort = 80,
  [int]$HttpsPort = 443,
  [string]$PfxPath = '',
  [SecureString]$PfxPassword,
  [string]$BackupFolder = 'C:\SPAR\Backups',
  [string]$ServiceName = 'SparLifecycle',
  [ValidateSet('Live', 'Test')][string]$SiteMode = 'Live',
  [switch]$ResetConfig
)
$ErrorActionPreference = 'Stop'
function Step([string]$t) { Write-Host "`n== $t" -ForegroundColor Cyan }
function Plain([SecureString]$s) { if (-not $s) { return '' }; [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)) }
function IsLocalSql([string]$inst) {
  $h = ($inst -replace '^tcp:', '').Split(',')[0].Split('\')[0]
  return $h -in @('.', '(local)', 'localhost', '127.0.0.1') -or $h -ieq $env:COMPUTERNAME
}
function Csb([string]$cs = '') { New-Object System.Data.SqlClient.SqlConnectionStringBuilder($cs) }

if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Run this script in PowerShell opened with "Run as administrator".'
}
$src = Join-Path $PSScriptRoot 'app'
if (-not (Test-Path (Join-Path $src 'Spar.Lifecycle.exe'))) { throw "Application files not found in $src. Run this script from the package made by Publish.ps1." }
if (-not (Get-Command sqlcmd -ErrorAction SilentlyContinue)) { throw 'sqlcmd was not found. Install SQL Server command line tools (or SQL Server Management Studio) first.' }
$account = "NT SERVICE\$ServiceName"
$useHttps = $PfxPath -ne ''
$useSqlLogin = $SqlUser -ne ''
if ($useSqlLogin -and $SqlUser -notmatch '^[A-Za-z][A-Za-z0-9_.\-]{0,127}$') { throw 'The SQL login name may contain only letters, numbers, dot, dash and underscore, and must start with a letter.' }
if ($useSqlLogin -and (Plain $SqlPassword).Length -lt 8) { throw 'Give the SQL login a password of at least 8 characters (-SqlPassword).' }
$cfgFile = Join-Path $InstallDir 'appsettings.Production.json'
$writeConfig = -not (Test-Path $cfgFile) -or $ResetConfig
if ($writeConfig -and -not $useSqlLogin -and -not (IsLocalSql $SqlInstance)) {
  throw "SQL Server $SqlInstance is on another computer. Use a SQL login: -SqlUser <name> -SqlPassword <password> (see the guide, 'SQL Server on another computer')."
}

Step 'Stopping the existing service (if any)'
$svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if ($svc -and $svc.Status -ne 'Stopped') { Stop-Service $ServiceName -Force; (Get-Service $ServiceName).WaitForStatus('Stopped', '00:01:00') }

Step "Copying the application to $InstallDir"
New-Item -ItemType Directory -Force $InstallDir, (Join-Path $InstallDir 'App_Data'), (Join-Path $InstallDir 'certs') | Out-Null
robocopy $src $InstallDir /E /NFL /NDL /NJH /NJS /NP /XF appsettings.Production.json /XD App_Data certs | Out-Null
if ($LASTEXITCODE -ge 8) { throw "Copy failed (robocopy code $LASTEXITCODE)." }

Step 'Writing configuration'
if ($writeConfig) {
  $endpoints = [ordered]@{ Http = @{ Url = "http://*:$HttpPort" } }
  if ($useHttps) {
    Copy-Item $PfxPath (Join-Path $InstallDir 'certs\server.pfx') -Force
    $endpoints.Https = @{ Url = "https://*:$HttpsPort"; Certificate = @{ Path = 'certs\server.pfx'; Password = (Plain $PfxPassword) } }
  }
  $b = Csb; $b['Data Source'] = $SqlInstance; $b['Initial Catalog'] = $Database
  if ($useSqlLogin) { $b['User ID'] = $SqlUser; $b['Password'] = (Plain $SqlPassword) } else { $b['Integrated Security'] = $true }
  $b['Encrypt'] = $true; $b['TrustServerCertificate'] = $true
  $cs = $b.ConnectionString
  $sqlBackupFolder = if (IsLocalSql $SqlInstance) { $BackupFolder } else { '' }
  $cfg = [ordered]@{
    ConnectionStrings = @{ Spar = $cs }
    Kestrel = @{ Endpoints = $endpoints }
    Api = @{ RequireHttps = $useHttps }
    Backups = @{ SqlBackupFolder = $sqlBackupFolder; SqlBackupKeepDays = 30 }
    Site = @{ Mode = $SiteMode }
    Logging = @{ EventLog = @{ LogLevel = @{ Default = 'Warning'; Spar = 'Information' } } }
  }
  [IO.File]::WriteAllText($cfgFile, ($cfg | ConvertTo-Json -Depth 10), (New-Object Text.UTF8Encoding($false)))
  Write-Host "Written $cfgFile"
} else {
  Write-Host "Keeping existing $cfgFile (use -ResetConfig to rewrite it)"
  # take ports, HTTPS and database from the kept configuration, so an update never changes them
  $kept = Get-Content $cfgFile -Raw | ConvertFrom-Json
  $ep = $kept.Kestrel.Endpoints
  if ($ep.Http.Url -match ':(\d+)$') { $HttpPort = [int]$Matches[1] }
  if ($ep.Https) { $useHttps = $true; if ($ep.Https.Url -match ':(\d+)$') { $HttpsPort = [int]$Matches[1] } }
  $kb = Csb ([string]$kept.ConnectionStrings.Spar)
  if ($kb.DataSource) { $SqlInstance = $kb.DataSource }
  if ($kb.InitialCatalog) { $Database = $kb.InitialCatalog }
  $useSqlLogin = [string]$kb.UserID -ne ''
  if ($kept.Backups.SqlBackupFolder -ne $null) { $BackupFolder = [string]$kept.Backups.SqlBackupFolder }
  # live / test: a kept configuration stays as it is, unless -SiteMode is given (no setting = live)
  if ($PSBoundParameters.ContainsKey('SiteMode')) {
    if ($kept.PSObject.Properties.Name -contains 'Site') { $kept.Site = [pscustomobject]@{ Mode = $SiteMode } } else { $kept | Add-Member -NotePropertyName Site -NotePropertyValue ([pscustomobject]@{ Mode = $SiteMode }) }
    [IO.File]::WriteAllText($cfgFile, ($kept | ConvertTo-Json -Depth 10), (New-Object Text.UTF8Encoding($false)))
  }
  $SiteMode = if ($kept.Site -and [string]$kept.Site.Mode -eq 'Test') { 'Test' } else { 'Live' }
}
Write-Host "Site mode: $SiteMode$(if ($SiteMode -eq 'Live') { ' (reset, clear and import of data are switched off)' } else { ' (everything allowed; no e-mail / SMS / WhatsApp to people)' })"
$sqlLocal = IsLocalSql $SqlInstance

Step "Registering the Windows service ($ServiceName)"
$exe = Join-Path $InstallDir 'Spar.Lifecycle.exe'
if (-not (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue)) {
  $display = if ($SiteMode -eq 'Test') { 'SPAR Lifecycle, Asset and Helpdesk (TEST SITE)' } else { 'SPAR Lifecycle, Asset and Helpdesk' }
  sc.exe create $ServiceName binPath= "`"$exe`"" start= delayed-auto obj= $account DisplayName= $display | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Could not create the service.' }
  sc.exe description $ServiceName 'SPAR employee lifecycle, IT asset and helpdesk management (web server).' | Out-Null
}
sc.exe failure $ServiceName reset= 86400 actions= restart/60000/restart/60000/restart/300000 | Out-Null

Step 'Registering the event log source'
if (-not [Diagnostics.EventLog]::SourceExists('SparLifecycle')) { New-EventLog -LogName Application -Source 'SparLifecycle' }

Step 'Setting folder permissions'
icacls $InstallDir /grant "${account}:(OI)(CI)RX" /T /Q | Out-Null
icacls (Join-Path $InstallDir 'App_Data') /grant "${account}:(OI)(CI)M" /T /Q | Out-Null
icacls (Join-Path $InstallDir 'certs') /inheritance:r /grant "Administrators:(OI)(CI)F" "SYSTEM:(OI)(CI)F" "${account}:(OI)(CI)R" /T /Q | Out-Null
icacls $cfgFile /inheritance:r /grant "Administrators:F" "SYSTEM:F" "${account}:R" /Q | Out-Null

Step "Preparing the SQL Server database [$Database] on $SqlInstance"
# administrator connection used only here: your Windows account (default) or -SqlAdminUser (e.g. sa)
$adminArgs = @('-E'); $env:SQLCMDPASSWORD = $null
if ($SqlAdminUser) { $adminArgs = @('-U', $SqlAdminUser); $env:SQLCMDPASSWORD = (Plain $SqlAdminPassword) }
$dbaHelp = "Ask the database administrator to run, on ${SqlInstance}:`n  CREATE DATABASE [$Database];`n  CREATE LOGIN [$SqlUser] WITH PASSWORD = '<the password you chose>';`n  USE [$Database]; CREATE USER [$SqlUser] FOR LOGIN [$SqlUser]; ALTER ROLE db_owner ADD MEMBER [$SqlUser];`nthen run this installer again."
try {
  if (-not $useSqlLogin) {
    $sql = "SET NOCOUNT ON; IF DB_ID(N'$Database') IS NULL CREATE DATABASE [$Database]; IF NOT EXISTS (SELECT 1 FROM sys.server_principals WHERE name = N'$account') CREATE LOGIN [$account] FROM WINDOWS;"
    sqlcmd -S $SqlInstance @adminArgs -b -l 30 -Q $sql
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the database or login. Run this installer as a Windows user who is a SQL Server administrator.' }
    sqlcmd -S $SqlInstance @adminArgs -b -l 30 -d $Database -Q "SET NOCOUNT ON; IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N'$account') CREATE USER [$account] FOR LOGIN [$account]; ALTER ROLE db_owner ADD MEMBER [$account];"
    if ($LASTEXITCODE -ne 0) { throw 'Could not give the service account access to the database.' }
  }
  elseif ($writeConfig) {
    # SQL login: create the database, the login and its access. The password goes through a private temp file, not the command line.
    $pw = (Plain $SqlPassword).Replace("'", "''")
    $tmp = Join-Path $env:TEMP ('spar-sql-' + [Guid]::NewGuid().ToString('N') + '.sql')
    $script = @"
SET NOCOUNT ON;
IF DB_ID(N'$Database') IS NULL CREATE DATABASE [$Database];
GO
IF NOT EXISTS (SELECT 1 FROM sys.server_principals WHERE name = N'$SqlUser')
  CREATE LOGIN [$SqlUser] WITH PASSWORD = N'$pw', CHECK_POLICY = ON, DEFAULT_DATABASE = [$Database];
ELSE
  ALTER LOGIN [$SqlUser] WITH PASSWORD = N'$pw';
GO
USE [$Database];
IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N'$SqlUser') CREATE USER [$SqlUser] FOR LOGIN [$SqlUser];
ALTER ROLE db_owner ADD MEMBER [$SqlUser];
GO
"@
    try {
      [IO.File]::WriteAllText($tmp, $script, (New-Object Text.UTF8Encoding($false)))
      sqlcmd -S $SqlInstance @adminArgs -b -l 30 -i $tmp
      $code = $LASTEXITCODE
    } finally { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue }
    if ($code -ne 0) { throw "Could not create the database or the SQL login with your SQL Server rights.`n$dbaHelp" }
    Write-Host "SQL login $SqlUser can use database $Database (owner of that database only)."
  }
  else { Write-Host 'Keeping the existing SQL login settings.' }
}
finally { $env:SQLCMDPASSWORD = $null }

# check that the application's own sign-in works before starting the service
if ($useSqlLogin) {
  $cfgNow = Get-Content $cfgFile -Raw | ConvertFrom-Json
  $nb = Csb ([string]$cfgNow.ConnectionStrings.Spar)
  $env:SQLCMDPASSWORD = $nb.Password
  try { sqlcmd -S $SqlInstance -U $nb.UserID -d $Database -b -l 30 -Q 'SET NOCOUNT ON; SELECT 1' | Out-Null; $code = $LASTEXITCODE }
  finally { $env:SQLCMDPASSWORD = $null }
  if ($code -ne 0) { throw "The SQL login cannot sign in to $SqlInstance. Check that SQL Server allows 'SQL Server and Windows Authentication mode', that TCP/IP is enabled and the firewall allows it, and that the password is right.`n$dbaHelp" }
  Write-Host 'The application can sign in to SQL Server.'
}

if ($sqlLocal -and $BackupFolder) {
  Step "Preparing the backup folder $BackupFolder"
  New-Item -ItemType Directory -Force $BackupFolder | Out-Null
  $instName = if ($SqlInstance -match '\\(.+)$') { 'MSSQL$' + $Matches[1] } else { 'MSSQLSERVER' }
  $sqlSvc = Get-CimInstance Win32_Service -Filter "Name='$instName'" -ErrorAction SilentlyContinue
  if ($sqlSvc) { icacls $BackupFolder /grant "$($sqlSvc.StartName):(OI)(CI)M" /Q | Out-Null; Write-Host "SQL Server service account $($sqlSvc.StartName) can write backups." }
  else { Write-Warning "SQL Server service $instName not found on this machine - give its service account write access to $BackupFolder yourself." }
  icacls $BackupFolder /grant "${account}:(OI)(CI)M" /Q | Out-Null
} elseif (-not $sqlLocal) {
  Write-Warning "The database is on $SqlInstance. Nightly .bak backups of it must be set up on that SQL Server (SQL Agent maintenance plan or the DBA's backup job). The daily in-app backups still run."
}

Step 'Opening the firewall'
$ports = @($HttpPort); if ($useHttps) { $ports += $HttpsPort }
$fwName = if ($ServiceName -eq 'SparLifecycle') { 'SPAR Lifecycle web' } else { "SPAR Lifecycle web ($ServiceName)" } # the test site keeps its own rule
Get-NetFirewallRule -DisplayName $fwName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName $fwName -Direction Inbound -Protocol TCP -LocalPort $ports -Action Allow -Profile Domain, Private | Out-Null
Write-Host "Inbound TCP $($ports -join ', ') allowed (Domain and Private networks)."

Step 'Starting the service'
Start-Service $ServiceName
$url = if ($useHttps) { "https://${HostName}:$HttpsPort" } else { "http://${HostName}:$HttpPort" }
$local = "http://localhost:$HttpPort/api/status"
$ok = $false; $dbWaiting = $false
for ($i = 0; $i -lt 45 -and -not $ok; $i++) {
  Start-Sleep 2
  try { $st = Invoke-RestMethod $local -TimeoutSec 5; $ok = $true }
  catch { if ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq 503) { $dbWaiting = $true } }
}
if (-not $ok -and $dbWaiting) { throw "The service is running but cannot reach the database on $SqlInstance. Check that SQL Server is running. The service keeps retrying and connects by itself once SQL Server answers." }
if (-not $ok) { throw "The service did not answer on $local. Check Event Viewer > Windows Logs > Application (source SparLifecycle)." }

Write-Host "`nInstalled. Open: $url" -ForegroundColor Green
if (-not $st.initialized) {
  $keyFile = Join-Path $InstallDir 'App_Data\setup-key.txt'
  for ($i = 0; $i -lt 10 -and -not (Test-Path $keyFile); $i++) { Start-Sleep 1 }
  if (Test-Path $keyFile) { Write-Host "First-time setup key: $((Get-Content $keyFile).Trim())" -ForegroundColor Yellow }
} else { Write-Host 'The system is already set up - existing data was kept.' }
if (-not $useHttps) { Write-Warning 'Running without HTTPS. Use this only inside a trusted network; add a certificate (-PfxPath ... -ResetConfig) before wider use.' }
