<#
.SYNOPSIS
  Installs or updates SPAR Workplace (PostgreSQL edition) as a Windows service.

.DESCRIPTION
  Run as Administrator on the server, from the "windows" folder of the package made by Publish.ps1
  (SPAR-Workplace-Manager.exe runs this script for you). Linux servers use deploy/linux/install.sh; Docker uses deploy/docker-compose.yml.
  Safe to re-run for updates: configuration (appsettings.Production.json), App_Data and certs are kept.

  What it does:
    1. copies the application to -InstallDir
    2. on first install (or -ResetConfig): creates the PostgreSQL login spar_workplace with a random password and the
       database SPARWorkplaceDB owned by it (using the PostgreSQL administrator, normally "postgres"), and writes
       appsettings.Production.json - readable only by Administrators, SYSTEM and the service account
    3. creates the Windows service "SparWorkplace" running as the virtual account NT SERVICE\SparWorkplace
    4. prepares the folder for daily pg_dump database dumps
    5. opens the firewall port(s), starts the service and shows the setup key for the first sign-in

  Needs PostgreSQL 17 (on this computer or reachable over the network) and its command line tools (psql, pg_dump),
  which the PostgreSQL Windows installer puts in C:\Program Files\PostgreSQL\17\bin.

.EXAMPLE
  # PostgreSQL on this computer, HTTPS
  .\Install-Server.ps1 -HostName workplace.spar.lk -PfxPath C:\certs\workplace.pfx -PfxPassword (Read-Host -AsSecureString 'PFX password') -PgAdminPassword (Read-Host -AsSecureString 'postgres password')

.EXAMPLE
  # PostgreSQL on another server, HTTP inside the company network
  .\Install-Server.ps1 -PgHost db01.spar.lk -HttpPort 8080 -PgAdminPassword (Read-Host -AsSecureString 'postgres password')

.EXAMPLE
  # a test site beside the live one
  .\Install-Server.ps1 -ServiceName SparWorkplaceTest -InstallDir C:\SPAR\WorkplaceTest -Database SPARWorkplaceTestDB -HttpPort 8081 -SiteMode Test -PgAdminPassword (Read-Host -AsSecureString 'postgres password')
#>
param(
  [string]$InstallDir = 'C:\SPAR\Workplace',
  [string]$PgHost = 'localhost',
  [int]$PgPort = 5432,
  [string]$Database = 'SPARWorkplaceDB',
  [string]$DbUser = 'spar_workplace',
  [string]$PgAdminUser = 'postgres',
  [SecureString]$PgAdminPassword,
  [string]$PgBin = '',
  [string]$HostName = $env:COMPUTERNAME,
  [int]$HttpPort = 80,
  [int]$HttpsPort = 443,
  [string]$PfxPath = '',
  [SecureString]$PfxPassword,
  [string]$BackupFolder = 'C:\SPAR\Backups\Workplace',
  [string]$ServiceName = 'SparWorkplace',
  [ValidateSet('Live', 'Test')][string]$SiteMode = 'Live',
  [switch]$ResetConfig
)
$ErrorActionPreference = 'Stop'
function Step([string]$t) { Write-Host "`n== $t" -ForegroundColor Cyan }
function Plain([SecureString]$s) { if (-not $s) { return '' }; [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)) }
function Cs-Get([string]$cs, [string]$key) { foreach ($p in $cs.Split(';')) { $kv = $p.Split('=', 2); if ($kv.Count -eq 2 -and $kv[0].Trim() -ieq $key) { return $kv[1].Trim() } }; return '' }
function New-Password { -join ((48..57) + (65..90) + (97..122) | Get-Random -Count 32 | ForEach-Object { [char]$_ }) }

if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Run this script in PowerShell opened with "Run as administrator".'
}
if ($Database -notmatch '^[A-Za-z][A-Za-z0-9_]{0,62}$') { throw 'The database name may contain only letters, numbers and underscore, and must start with a letter.' }
if ($DbUser -notmatch '^[a-z][a-z0-9_]{0,62}$') { throw 'The database user name may contain only lower-case letters, numbers and underscore.' }
$src = Join-Path $PSScriptRoot 'app'
if (-not (Test-Path (Join-Path $src 'Spar.Workplace.exe'))) { throw "Application files not found in $src. Run this script from the 'windows' folder of the package made by Publish.ps1." }
if (-not $PgBin) { $PgBin = Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\psql.exe' -ErrorAction SilentlyContinue | Sort-Object { [int]($_.Directory.Parent.Name -replace '\D', '') } -Descending | Select-Object -First 1 | ForEach-Object { $_.DirectoryName } }
$psql = if ($PgBin) { Join-Path $PgBin 'psql.exe' } else { (Get-Command psql -ErrorAction SilentlyContinue).Source }
if (-not $psql -or -not (Test-Path $psql)) { throw 'psql was not found. Install PostgreSQL 17 (or its command line tools) first, or give -PgBin <folder of psql.exe>.' }
$pgDump = Join-Path (Split-Path $psql) 'pg_dump.exe'
$account = "NT SERVICE\$ServiceName"
$useHttps = $PfxPath -ne ''
$cfgFile = Join-Path $InstallDir 'appsettings.Production.json'
$writeConfig = -not (Test-Path $cfgFile) -or $ResetConfig

Step 'Stopping the existing service (if any)'
$svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if ($svc -and $svc.Status -ne 'Stopped') { Stop-Service $ServiceName -Force; (Get-Service $ServiceName).WaitForStatus('Stopped', '00:01:00') }

Step "Copying the application to $InstallDir"
New-Item -ItemType Directory -Force $InstallDir, (Join-Path $InstallDir 'App_Data'), (Join-Path $InstallDir 'certs') | Out-Null
robocopy $src $InstallDir /E /NFL /NDL /NJH /NJS /NP /XF appsettings.Production.json /XD App_Data certs | Out-Null
if ($LASTEXITCODE -ge 8) { throw "Copy failed (robocopy code $LASTEXITCODE)." }

if ($writeConfig) {
  Step "Preparing PostgreSQL: login $DbUser and database $Database on ${PgHost}:$PgPort"
  $adminPw = Plain $PgAdminPassword
  if (-not $adminPw) { throw "Give the password of the PostgreSQL administrator '$PgAdminUser' (-PgAdminPassword)." }
  $appPw = New-Password
  $tmp = Join-Path $env:TEMP ('spar-pg-' + [Guid]::NewGuid().ToString('N') + '.sql')
  # the passwords go through environment variables and a private temporary file, never the command line
  $script = @"
\set ON_ERROR_STOP on
SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', '$DbUser', '$appPw') WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '$DbUser') \gexec
SELECT format('ALTER ROLE %I LOGIN PASSWORD %L', '$DbUser', '$appPw') \gexec
SELECT format('CREATE DATABASE %I OWNER %I ENCODING ''UTF8'' TEMPLATE template0', '$Database', '$DbUser') WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = '$Database') \gexec
SELECT format('ALTER DATABASE %I OWNER TO %I', '$Database', '$DbUser') \gexec
"@
  try {
    [IO.File]::WriteAllText($tmp, $script, (New-Object Text.UTF8Encoding($false)))
    $env:PGPASSWORD = $adminPw
    & $psql -h $PgHost -p $PgPort -U $PgAdminUser -d postgres -q -X -f $tmp
    $code = $LASTEXITCODE
  } finally { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue; $env:PGPASSWORD = $null }
  if ($code -ne 0) { throw "Could not create the PostgreSQL login or database as '$PgAdminUser'. Check the password and that PostgreSQL is running on ${PgHost}:$PgPort." }

  Step 'Writing configuration'
  $endpoints = [ordered]@{ Http = @{ Url = "http://*:$HttpPort" } }
  if ($useHttps) {
    Copy-Item $PfxPath (Join-Path $InstallDir 'certs\server.pfx') -Force
    $endpoints.Https = @{ Url = "https://*:$HttpsPort"; Certificate = @{ Path = 'certs\server.pfx'; Password = (Plain $PfxPassword) } }
  }
  $cs = "Host=$PgHost;Port=$PgPort;Database=$Database;Username=$DbUser;Password=$appPw;Maximum Pool Size=50"
  $cfg = [ordered]@{
    ConnectionStrings = @{ Workplace = $cs }
    Kestrel = @{ Endpoints = $endpoints }
    Api = @{ RequireHttps = $useHttps }
    Backups = @{ DumpFolder = $BackupFolder; DumpKeepDays = 30; PgDumpPath = $(if (Test-Path $pgDump) { $pgDump } else { '' }) }
    Site = @{ Mode = $SiteMode }
    Logging = @{ EventLog = @{ LogLevel = @{ Default = 'Warning'; Spar = 'Information' } } }
  }
  [IO.File]::WriteAllText($cfgFile, ($cfg | ConvertTo-Json -Depth 10), (New-Object Text.UTF8Encoding($false)))
  Write-Host "Written $cfgFile"
} else {
  Write-Host "Keeping existing $cfgFile (use -ResetConfig to rewrite it)"
  # take ports, HTTPS, database and dump folder from the kept configuration, so an update never changes them
  $kept = Get-Content $cfgFile -Raw | ConvertFrom-Json
  $ep = $kept.Kestrel.Endpoints
  if ($ep.Http.Url -match ':(\d+)$') { $HttpPort = [int]$Matches[1] }
  if ($ep.Https) { $useHttps = $true; if ($ep.Https.Url -match ':(\d+)$') { $HttpsPort = [int]$Matches[1] } }
  $kcs = [string]$kept.ConnectionStrings.Workplace
  if (Cs-Get $kcs 'Host') { $PgHost = Cs-Get $kcs 'Host' }
  if (Cs-Get $kcs 'Database') { $Database = Cs-Get $kcs 'Database' }
  if ($kept.Backups.DumpFolder) { $BackupFolder = [string]$kept.Backups.DumpFolder }
  if ($PSBoundParameters.ContainsKey('SiteMode')) {
    if ($kept.PSObject.Properties.Name -contains 'Site') { $kept.Site = [pscustomobject]@{ Mode = $SiteMode } } else { $kept | Add-Member -NotePropertyName Site -NotePropertyValue ([pscustomobject]@{ Mode = $SiteMode }) }
    [IO.File]::WriteAllText($cfgFile, ($kept | ConvertTo-Json -Depth 10), (New-Object Text.UTF8Encoding($false)))
  }
  $SiteMode = if ($kept.Site -and [string]$kept.Site.Mode -eq 'Test') { 'Test' } else { 'Live' }
}
Write-Host "Site mode: $SiteMode$(if ($SiteMode -eq 'Live') { ' (reset, clear and import of data are switched off)' } else { ' (everything allowed; no e-mail / SMS / WhatsApp to people)' })"

# check that the application's own login works before starting the service
$cfgNow = Get-Content $cfgFile -Raw | ConvertFrom-Json
$ncs = [string]$cfgNow.ConnectionStrings.Workplace
try {
  $env:PGPASSWORD = Cs-Get $ncs 'Password'
  & $psql -h (Cs-Get $ncs 'Host') -p ([int](Cs-Get $ncs 'Port')) -U (Cs-Get $ncs 'Username') -d (Cs-Get $ncs 'Database') -q -X -t -c 'SELECT 1' | Out-Null
  $code = $LASTEXITCODE
} finally { $env:PGPASSWORD = $null }
if ($code -ne 0) { throw "The application login cannot sign in to PostgreSQL on ${PgHost}. Check that PostgreSQL is running, that pg_hba.conf allows password (scram-sha-256) sign-in from this computer, and the firewall." }
Write-Host 'The application can sign in to PostgreSQL.'

Step "Registering the Windows service ($ServiceName)"
$exe = Join-Path $InstallDir 'Spar.Workplace.exe'
$display = if ($SiteMode -eq 'Test') { 'SPAR Workplace (TEST SITE)' } else { 'SPAR Workplace' }
if (-not (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue)) {
  sc.exe create $ServiceName binPath= "`"$exe`"" start= delayed-auto obj= $account DisplayName= $display | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Could not create the service.' }
}
sc.exe config $ServiceName DisplayName= $display | Out-Null
sc.exe description $ServiceName 'SPAR Workplace - People, Assets, Services, Operations (web server, PostgreSQL).' | Out-Null
sc.exe failure $ServiceName reset= 86400 actions= restart/60000/restart/60000/restart/300000 | Out-Null

Step 'Registering the event log source'
if (-not [Diagnostics.EventLog]::SourceExists('SparWorkplace')) { New-EventLog -LogName Application -Source 'SparWorkplace' }

Step 'Setting folder permissions'
icacls $InstallDir /grant "${account}:(OI)(CI)RX" /T /Q | Out-Null
icacls (Join-Path $InstallDir 'App_Data') /grant "${account}:(OI)(CI)M" /T /Q | Out-Null
icacls (Join-Path $InstallDir 'certs') /inheritance:r /grant "Administrators:(OI)(CI)F" "SYSTEM:(OI)(CI)F" "${account}:(OI)(CI)R" /T /Q | Out-Null
icacls $cfgFile /inheritance:r /grant "Administrators:F" "SYSTEM:F" "${account}:R" /Q | Out-Null
if ($BackupFolder) {
  New-Item -ItemType Directory -Force $BackupFolder | Out-Null
  icacls $BackupFolder /inheritance:r /grant "Administrators:(OI)(CI)F" "SYSTEM:(OI)(CI)F" "${account}:(OI)(CI)M" /Q | Out-Null
  Write-Host "Daily database dumps (pg_dump) go to $BackupFolder."
}

# SPAR Workplace Server Manager: copied next to the live installation, with a Start menu shortcut for all users
$mgrExe = Join-Path $PSScriptRoot 'SPAR-Workplace-Manager.exe'
if ((Test-Path $mgrExe) -and $ServiceName -eq 'SparWorkplace') {
  Step 'Setting up SPAR Workplace Server Manager'
  $mgrDest = Join-Path $InstallDir 'SPAR-Workplace-Manager.exe'
  try { Copy-Item $mgrExe $mgrDest -Force } catch { Write-Warning "The manager is open, so it was not replaced: $($_.Exception.Message)" }
  $menu = Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs\SPAR Workplace'
  New-Item -ItemType Directory -Force $menu | Out-Null
  $sh = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $menu 'SPAR Workplace Server Manager.lnk'))
  $sh.TargetPath = $mgrDest; $sh.WorkingDirectory = $InstallDir; $sh.IconLocation = "$mgrDest,0"
  $sh.Description = 'Status, users, backups, install and update of SPAR Workplace'
  $sh.Save()
  Write-Host "Start menu: SPAR Workplace > SPAR Workplace Server Manager ($mgrDest)"
}

Step 'Opening the firewall'
$ports = @($HttpPort); if ($useHttps) { $ports += $HttpsPort }
$fwName = if ($ServiceName -eq 'SparWorkplace') { 'SPAR Workplace web' } else { "SPAR Workplace web ($ServiceName)" }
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
if (-not $ok -and $dbWaiting) { throw "The service is running but cannot reach PostgreSQL on ${PgHost}. It keeps retrying and connects by itself once PostgreSQL answers." }
if (-not $ok) { throw "The service did not answer on $local. Check Event Viewer > Windows Logs > Application (source SparWorkplace)." }

Write-Host "`nInstalled. Open: $url" -ForegroundColor Green
if (-not $st.initialized) {
  $keyFile = Join-Path $InstallDir 'App_Data\setup-key.txt'
  for ($i = 0; $i -lt 10 -and -not (Test-Path $keyFile); $i++) { Start-Sleep 1 }
  if (Test-Path $keyFile) { Write-Host "First-time setup key: $((Get-Content $keyFile).Trim())" -ForegroundColor Yellow }
} else { Write-Host 'The system is already set up - existing data was kept.' }
if (-not $useHttps) { Write-Warning 'Running without HTTPS. Use this only inside a trusted network; add a certificate (-PfxPath ... -ResetConfig) before wider use.' }
