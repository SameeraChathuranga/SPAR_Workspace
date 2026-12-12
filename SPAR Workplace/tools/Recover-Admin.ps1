<#
.SYNOPSIS
  Brings back a deleted user account (e.g. the administrator removed by "Reset to sample data") with its roles and store scope.

.DESCRIPTION
  SPAR Workplace, PostgreSQL edition. Run as Administrator on the Windows server (on Linux: run the same SQL with psql).
  The account comes back with its old password, so the person signs in as before.
    1. reads the database connection from <InstallDir>\appsettings.Production.json
    2. takes a pg_dump safety copy of the database (to undo this, restore that dump with pg_restore)
    3. stops the SPAR Workplace service
    4. un-deletes the user record (status Active) and the role and scope assignments that belonged to it, and records
       the change in the change history and the audit log - all in one transaction
    5. starts the service again and checks that it answers
  Nothing else is changed. Only accounts that are deleted are touched; an existing active account is left alone.

.EXAMPLE
  .\Recover-Admin.ps1
.EXAMPLE
  .\Recover-Admin.ps1 -UserName admin -InstallDir C:\SPAR\WorkplaceTest -ServiceName SparWorkplaceTest -HttpPort 8081
#>
param(
  [string]$UserName = 'admin',
  [string]$InstallDir = 'C:\SPAR\Workplace',
  [string]$ServiceName = 'SparWorkplace',
  [string]$BackupFolder = 'C:\SPAR\Backups\Workplace',
  [string]$PgBin = '',
  [int]$HttpPort = 80
)
$ErrorActionPreference = 'Stop'
function Step([string]$t) { Write-Host "`n== $t" -ForegroundColor Cyan }
function Cs-Get([string]$cs, [string]$key) { foreach ($p in $cs.Split(';')) { $kv = $p.Split('=', 2); if ($kv.Count -eq 2 -and $kv[0].Trim() -ieq $key) { return $kv[1].Trim() } }; return '' }
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Run this script in PowerShell opened with "Run as administrator".'
}
if ($UserName -notmatch '^[A-Za-z0-9._-]{1,60}$') { throw 'The user name may contain only letters, numbers, dot, dash and underscore.' }
$cfgFile = Join-Path $InstallDir 'appsettings.Production.json'
if (-not (Test-Path $cfgFile)) { throw "$cfgFile not found. Give -InstallDir of the SPAR Workplace installation." }
$cs = [string](Get-Content $cfgFile -Raw | ConvertFrom-Json).ConnectionStrings.Workplace
$h = Cs-Get $cs 'Host'; $port = Cs-Get $cs 'Port'; if (-not $port) { $port = '5432' }; $db = Cs-Get $cs 'Database'; $u = Cs-Get $cs 'Username'
if (-not $PgBin) { $PgBin = Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\psql.exe' -ErrorAction SilentlyContinue | Sort-Object { [int]($_.Directory.Parent.Name -replace '\D', '') } -Descending | Select-Object -First 1 | ForEach-Object { $_.DirectoryName } }
$psql = Join-Path $PgBin 'psql.exe'; $pgDump = Join-Path $PgBin 'pg_dump.exe'
if (-not (Test-Path $psql)) { throw 'psql was not found. Give -PgBin <folder of psql.exe>.' }
$env:PGPASSWORD = Cs-Get $cs 'Password'
try {
  Step "Checking the account '$UserName' in $db"
  $check = & $psql -h $h -p $port -U $u -d $db -X -t -A -c "SELECT (SELECT count(*) FROM records WHERE collection='users' AND NOT is_deleted AND data->>'code'='$UserName') || '|' || (SELECT count(*) FROM records WHERE collection='users' AND is_deleted AND data->>'code'='$UserName')"
  if ($LASTEXITCODE -ne 0) { throw "Could not read $db on ${h}." }
  $active, $deleted = ("$check".Trim()).Split('|')
  if ([int]$active -gt 0) { Write-Host "The account '$UserName' exists and is active - nothing to recover. If sign-in still fails, the password is wrong or the account is locked for 15 minutes." -ForegroundColor Yellow; return }
  if ([int]$deleted -eq 0) { throw "No deleted account with the user name '$UserName' was found in $db." }

  Step 'Taking a safety copy (pg_dump)'
  New-Item -ItemType Directory -Force $BackupFolder | Out-Null
  $dump = Join-Path $BackupFolder ("${db}_before_account_recovery_" + (Get-Date -Format 'yyyyMMdd_HHmmss') + '.dump')
  & $pgDump -h $h -p $port -U $u --format=custom --no-owner --file $dump $db
  if ($LASTEXITCODE -ne 0) { throw 'The safety copy failed - nothing was changed.' }
  Write-Host "Safety copy: $dump"

  Step "Stopping the service $ServiceName"
  $svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
  if ($svc -and $svc.Status -ne 'Stopped') { Stop-Service $ServiceName -Force; (Get-Service $ServiceName).WaitForStatus('Stopped', '00:01:00') }

  Step "Restoring the account '$UserName'"
  $sql = @'
\set ON_ERROR_STOP on
BEGIN;
LOCK TABLE records IN EXCLUSIVE MODE;
DO $$
DECLARE uid text; s bigint; n int; at timestamptz := now(); aid text; audit jsonb;
BEGIN
  SELECT id INTO uid FROM records WHERE collection = 'users' AND is_deleted AND data->>'code' = '__USER__' ORDER BY seq DESC LIMIT 1;
  IF uid IS NULL THEN RAISE EXCEPTION 'No deleted account __USER__'; END IF;
  s := greatest(coalesce((SELECT max(seq) FROM records), 0), coalesce((SELECT max(seq) FROM record_history), 0));
  CREATE TEMP TABLE rec_t ON COMMIT DROP AS
    SELECT row_number() OVER ()::int AS n, c, id FROM (
      SELECT 'users'::varchar AS c, uid::varchar AS id
      UNION ALL SELECT collection, id FROM records
        WHERE collection IN ('userRoleAssignments', 'userScopeAssignments') AND is_deleted AND data->>'userId' = uid) x;
  UPDATE records r SET data = CASE WHEN r.collection = 'users' THEN jsonb_set(r.data, '{status}', '"ACTIVE"') ELSE r.data END,
    version = r.version + 1, seq = s + t.n, is_deleted = false, modified_at = at, modified_by = 'SYSTEM'
    FROM rec_t t WHERE t.c = r.collection AND t.id = r.id;
  INSERT INTO record_history (seq, collection, id, version, data, is_deleted, modified_at, modified_by, client_ip)
    SELECT r.seq, r.collection, r.id, r.version, r.data, false, r.modified_at, r.modified_by, 'account-recovery'
    FROM records r JOIN rec_t t ON t.c = r.collection AND t.id = r.id;
  SELECT count(*) INTO n FROM rec_t;
  aid := 'AUD-REC' || replace(gen_random_uuid()::text, '-', '');
  audit := jsonb_build_object('id', aid, 'ts', to_char(at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'userId', 'SYSTEM',
    'action', 'ACCOUNT_RECOVERED', 'entityType', 'User', 'entityId', uid,
    'details', format('Deleted account %s restored by Recover-Admin.ps1 on the server (%s record(s): user, roles, scope)', '__USER__', n));
  INSERT INTO records (collection, id, data, version, seq, first_seq, is_deleted, modified_at, modified_by)
    VALUES ('audit', aid, audit, 1, s + n + 1, s + n + 1, false, at, 'SYSTEM');
  INSERT INTO record_history (seq, collection, id, version, data, is_deleted, modified_at, modified_by, client_ip)
    VALUES (s + n + 1, 'audit', aid, 1, audit, false, at, 'SYSTEM', 'account-recovery');
  RAISE NOTICE 'Restored % record(s).', n;
END $$;
COMMIT;
'@
  $sql = $sql.Replace('__USER__', $UserName)
  $tmp = Join-Path $env:TEMP ('spar-recover-' + [Guid]::NewGuid().ToString('N') + '.sql')
  [IO.File]::WriteAllText($tmp, $sql, (New-Object Text.UTF8Encoding($false)))
  try { & $psql -h $h -p $port -U $u -d $db -X -q -f $tmp; $failed = $LASTEXITCODE -ne 0 }
  finally { Remove-Item $tmp -ErrorAction SilentlyContinue }
}
finally { $env:PGPASSWORD = $null }

Step "Starting the service $ServiceName"
if ($svc) { Start-Service $ServiceName }
if ($failed) { throw 'Restoring the account failed - the database was not changed (the transaction was rolled back). The service was started again.' }
$ok = $false
for ($i = 0; $i -lt 45 -and -not $ok; $i++) { Start-Sleep 2; try { Invoke-RestMethod "http://localhost:$HttpPort/api/status" -TimeoutSec 5 | Out-Null; $ok = $true } catch { } }
if ($ok) { Write-Host "`nDone. Sign in as '$UserName' with the password it had before." -ForegroundColor Green }
else { Write-Warning "The account was restored, but the service did not answer yet on port $HttpPort. Wait a minute and open the website." }
