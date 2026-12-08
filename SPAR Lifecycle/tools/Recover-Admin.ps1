<#
.SYNOPSIS
  Brings back a deleted user account (e.g. the administrator removed by "Reset to sample data") with its roles and store scope.

.DESCRIPTION
  Run as Administrator on the server. The account comes back with its old password, so the person signs in as before.
    1. takes a SQL Server copy-only backup of the database (to undo this, restore that .bak)
    2. stops the SPAR service
    3. un-deletes the user record (status Active) and the role and scope assignments that belonged to it,
       records the change in the change history and the audit log (all in one transaction)
    4. starts the service again and checks that it answers
  Nothing else is changed. Only accounts that are deleted are touched; an existing active account is left alone.

.EXAMPLE
  .\Recover-Admin.ps1
.EXAMPLE
  .\Recover-Admin.ps1 -UserName admin -Database SPAR_Lifecycle -ServiceName SparLifecycle
#>
param(
  [string]$UserName = 'admin',
  [string]$SqlInstance = '.\SQLEXPRESS',
  [string]$Database = 'SPAR_Lifecycle',
  [string]$ServiceName = 'SparLifecycle',
  [string]$BackupFolder = 'C:\SPAR\Backups',
  [int]$HttpPort = 80
)
$ErrorActionPreference = 'Stop'
function Step([string]$t) { Write-Host "`n== $t" -ForegroundColor Cyan }
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Run this script in PowerShell opened with "Run as administrator".'
}
if ($UserName -notmatch '^[A-Za-z0-9._-]{1,60}$') { throw 'The user name may contain only letters, numbers, dot, dash and underscore.' }
if ($Database -notmatch '^[A-Za-z0-9_]+$') { throw 'The database name may contain only letters, numbers and underscore.' }

Step "Checking the account '$UserName' in $Database"
$check = sqlcmd -S $SqlInstance -E -b -l 30 -d $Database -h -1 -W -Q "SET NOCOUNT ON; SELECT CAST((SELECT COUNT(*) FROM dbo.Records WHERE Collection='users' AND IsDeleted=0 AND JSON_VALUE(Data,'$.code')=N'$UserName' AND JSON_VALUE(Data,'$.status')='ACTIVE') AS VARCHAR(10)) + '|' + CAST((SELECT COUNT(*) FROM dbo.Records WHERE Collection='users' AND IsDeleted=1 AND JSON_VALUE(Data,'$.code')=N'$UserName') AS VARCHAR(10));"
if ($LASTEXITCODE -ne 0) { throw "Could not read $Database on $SqlInstance. Run this as a Windows user who is a SQL Server administrator." }
$active, $deleted = ("$check".Trim()).Split('|')
if ([int]$active -gt 0) { Write-Host "The account '$UserName' exists and is active - nothing to recover. If sign-in still fails, the password is wrong or the account is locked for 15 minutes." -ForegroundColor Yellow; return }
if ([int]$deleted -eq 0) { throw "No deleted account with the user name '$UserName' was found in $Database." }

Step 'Taking a safety backup (copy-only)'
New-Item -ItemType Directory -Force $BackupFolder | Out-Null
$bak = Join-Path $BackupFolder ("${Database}_before_account_recovery_" + (Get-Date -Format 'yyyyMMdd_HHmmss') + '.bak')
sqlcmd -S $SqlInstance -E -b -l 30 -Q "BACKUP DATABASE [$Database] TO DISK = N'$bak' WITH COPY_ONLY, INIT, CHECKSUM"
if ($LASTEXITCODE -ne 0) { throw "The safety backup failed - nothing was changed. Check that SQL Server can write to $BackupFolder." }
Write-Host "Backup: $bak"

Step "Stopping the service $ServiceName"
$svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if ($svc -and $svc.Status -ne 'Stopped') { Stop-Service $ServiceName -Force; (Get-Service $ServiceName).WaitForStatus('Stopped', '00:01:00') }

Step "Restoring the account '$UserName'"
$sql = @"
SET NOCOUNT ON; SET XACT_ABORT ON;
BEGIN TRAN;
DECLARE @uid NVARCHAR(200) = (SELECT TOP 1 Id FROM dbo.Records WITH (UPDLOCK, HOLDLOCK) WHERE Collection='users' AND IsDeleted=1 AND JSON_VALUE(Data,'$.code')=N'$UserName' ORDER BY Seq DESC);
DECLARE @t TABLE (n INT IDENTITY(1,1), C NVARCHAR(128), Id NVARCHAR(200));
INSERT @t(C, Id) SELECT 'users', @uid;
INSERT @t(C, Id) SELECT Collection, Id FROM dbo.Records WHERE Collection IN ('userRoleAssignments','userScopeAssignments') AND IsDeleted=1 AND JSON_VALUE(Data,'$.userId')=@uid;
DECLARE @seq BIGINT = (SELECT MAX(Seq) FROM dbo.Records WITH (TABLOCKX, HOLDLOCK));
DECLARE @h BIGINT = (SELECT MAX(Seq) FROM dbo.RecordHistory); IF @h > @seq SET @seq = @h;
DECLARE @now DATETIME2(3) = SYSUTCDATETIME();
UPDATE r SET Data = CASE WHEN r.Collection='users' THEN JSON_MODIFY(r.Data,'$.status','ACTIVE') ELSE r.Data END,
  Version = r.Version + 1, Seq = @seq + t.n, IsDeleted = 0, ModifiedAt = @now, ModifiedBy = 'SYSTEM'
FROM dbo.Records r JOIN @t t ON t.C = r.Collection AND t.Id = r.Id;
INSERT dbo.RecordHistory(Seq,Collection,Id,Version,Data,IsDeleted,ModifiedAt,ModifiedBy,ClientIp)
  SELECT r.Seq, r.Collection, r.Id, r.Version, r.Data, 0, r.ModifiedAt, r.ModifiedBy, 'account-recovery' FROM dbo.Records r JOIN @t t ON t.C = r.Collection AND t.Id = r.Id;
DECLARE @n INT = (SELECT COUNT(*) FROM @t);
DECLARE @aid NVARCHAR(200) = 'AUD-REC' + REPLACE(CONVERT(NVARCHAR(36), NEWID()), '-', '');
DECLARE @audit NVARCHAR(MAX) = (SELECT @aid AS id, CONVERT(NVARCHAR(30), @now, 127) + 'Z' AS ts, 'SYSTEM' AS userId, 'ACCOUNT_RECOVERED' AS action, 'User' AS entityType, @uid AS entityId,
  N'Deleted account $UserName restored by Recover-Admin.ps1 on the server (' + CAST(@n AS NVARCHAR(10)) + N' record(s): user, roles, scope)' AS details FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES);
INSERT dbo.Records(Collection,Id,Data,Version,Seq,FirstSeq,IsDeleted,ModifiedAt,ModifiedBy) VALUES('audit', @aid, @audit, 1, @seq + @n + 1, @seq + @n + 1, 0, @now, 'SYSTEM');
INSERT dbo.RecordHistory(Seq,Collection,Id,Version,Data,IsDeleted,ModifiedAt,ModifiedBy,ClientIp) VALUES(@seq + @n + 1, 'audit', @aid, 1, @audit, 0, @now, 'SYSTEM', 'account-recovery');
COMMIT;
SELECT t.C + '/' + t.Id FROM @t t;
"@
$tmp = Join-Path $env:TEMP ('spar-recover-' + [Guid]::NewGuid().ToString('N') + '.sql')
[IO.File]::WriteAllText($tmp, $sql, (New-Object Text.UTF8Encoding($false)))
try {
  sqlcmd -S $SqlInstance -E -b -l 30 -d $Database -h -1 -W -i $tmp
  $failed = $LASTEXITCODE -ne 0
} finally { Remove-Item $tmp -ErrorAction SilentlyContinue }

Step "Starting the service $ServiceName"
if ($svc) { Start-Service $ServiceName }
if ($failed) { throw "Restoring the account failed - the database was not changed (the transaction was rolled back). The service was started again." }
$ok = $false
for ($i = 0; $i -lt 45 -and -not $ok; $i++) { Start-Sleep 2; try { Invoke-RestMethod "http://localhost:$HttpPort/api/status" -TimeoutSec 5 | Out-Null; $ok = $true } catch { } }
if ($ok) { Write-Host "`nDone. Sign in as '$UserName' with the password it had before." -ForegroundColor Green }
else { Write-Warning "The account was restored, but the service did not answer yet on port $HttpPort. Wait a minute and open the website." }
