<#
.SYNOPSIS
  API smoke test for a running SPAR Workplace server (development use).
  Signs in as a non-administrator and checks sign-in, CSRF protection, permission rules,
  optimistic concurrency, audit immutability and that password data never leaves the server.
.EXAMPLE
  .\tools\Test-Api.ps1 -User kasun.f -Password '...'
#>
param(
  [string]$Base = 'http://localhost:5080',
  [Parameter(Mandatory = $true)][string]$User,
  [Parameter(Mandatory = $true)][string]$Password
)
$ErrorActionPreference = 'Stop'
$pass = 0; $fail = 0
function Check([string]$name, [bool]$ok, [string]$detail = '') {
  if ($ok) { $script:pass++; Write-Host "PASS  $name" -ForegroundColor Green }
  else { $script:fail++; Write-Host "FAIL  $name  $detail" -ForegroundColor Red }
}
function Call([string]$method, [string]$path, $body, [switch]$NoHeader, $Session = $script:web) {
  $h = @{}; if (-not $NoHeader) { $h['X-SPAR-Request'] = '1' }
  $req = @{ Uri = "$Base/$path"; Method = $method; WebSession = $Session; Headers = $h; UseBasicParsing = $true; ContentType = 'application/json' }
  if ($null -ne $body) { $req.Body = [Text.Encoding]::UTF8.GetBytes(($body | ConvertTo-Json -Depth 50 -Compress)) }
  try { $r = Invoke-WebRequest @req; return @{ Status = [int]$r.StatusCode; Json = ($r.Content | ConvertFrom-Json) } }
  catch [System.Net.WebException] {
    $resp = $_.Exception.Response; if (-not $resp) { throw }
    $txt = (New-Object IO.StreamReader($resp.GetResponseStream())).ReadToEnd()
    $j = $null; try { $j = $txt | ConvertFrom-Json } catch {}
    return @{ Status = [int]$resp.StatusCode; Json = $j }
  }
}

$script:web = New-Object Microsoft.PowerShell.Commands.WebRequestSession
$anon = New-Object Microsoft.PowerShell.Commands.WebRequestSession

Check 'data requires sign-in' ((Call GET 'api/data' $null -Session $anon).Status -eq 401)
Check 'login without CSRF header is refused' ((Call POST 'api/auth/login' @{ username = $User; password = $Password } -NoHeader).Status -eq 400)
Check 'wrong password is refused' ((Call POST 'api/auth/login' @{ username = $User; password = 'not-the-password-1' }).Status -eq 401)
$login = Call POST 'api/auth/login' @{ username = $User; password = $Password }
Check 'sign-in' ($login.Status -eq 200) "status $($login.Status)"
$me = $login.Json.user.id

$raw = (Invoke-WebRequest "$Base/api/data" -WebSession $script:web -UseBasicParsing).Content
Check 'no password hashes or salts in data' (-not ($raw -match 'passwordSalt') -and -not ($raw -match '"passwordHash":"[A-Za-z0-9+/]{20,}'))
$data = $raw | ConvertFrom-Json
$seq = $data.seq
function Find($col, $id) { foreach ($r in $data.cols.$col) { if ($r[0] -eq $id) { return $r } } }

# 1. a store manager may not grant themselves permissions
$rp = @{ id = 'RP-HACK'; roleId = 'ROL-STORE_MGR'; permissionId = 'PRM-DATA_ADMIN'; status = 'ACTIVE' }
$r = Call POST 'api/sync' @{ baseSeq = $seq; changes = @(, @('rolePermissions', 'RP-HACK', 0, $rp)) }
Check 'privilege escalation refused (rolePermissions)' ($r.Status -eq 403) "status $($r.Status)"

# 2. nor change configuration lists or system settings
$reg = Find 'regions' 'REG-CMB'
$obj = $reg[2]; $obj.name = 'Hacked'
$r = Call POST 'api/sync' @{ baseSeq = $seq; changes = @(, @('regions', 'REG-CMB', $reg[1], $obj)) }
Check 'configuration change refused for store manager' ($r.Status -eq 403) "status $($r.Status)"
$set = Find '__doc' 'settings'
$s2 = $set[2]; $s2.orgName = 'Hacked'
$r = Call POST 'api/sync' @{ baseSeq = $seq; changes = @(, @('__doc', 'settings', $set[1], $s2)) }
Check 'settings change refused for store manager' ($r.Status -eq 403) "status $($r.Status)"

# 3. a normal transactional record is accepted and versioned
$noteId = 'TSK-APITEST-' + [Guid]::NewGuid().ToString('N').Substring(0, 6)
$task = @{ id = $noteId; title = 'API smoke test task'; status = 'ACTIVE'; createdBy = $me; locationId = 'LOC-KOL' }
$r = Call POST 'api/sync' @{ baseSeq = $seq; changes = @(, @('tasks', $noteId, 0, $task)) }
Check 'transactional insert accepted' ($r.Status -eq 200 -and $r.Json.applied[0][2] -eq 1) "status $($r.Status)"
$seq = $r.Json.seq

# 4. a stale version is a conflict, and nothing is written
$task.title = 'stale write'
$r = Call POST 'api/sync' @{ baseSeq = $seq; changes = @(, @('tasks', $noteId, 0, $task)) }
Check 'stale version rejected with 409' ($r.Status -eq 409) "status $($r.Status)"
$task.title = 'second version'
$r = Call POST 'api/sync' @{ baseSeq = $seq; changes = @(, @('tasks', $noteId, 1, $task)) }
Check 'correct version accepted (v2)' ($r.Status -eq 200 -and $r.Json.applied[0][2] -eq 2)
$seq = $r.Json.seq

# 5. audit entries cannot be rewritten or deleted, and are attributed to the real user
$audId = 'AUD-APITEST-' + [Guid]::NewGuid().ToString('N').Substring(0, 6)
$r = Call POST 'api/sync' @{ baseSeq = $seq; changes = @(, @('audit', $audId, 0, @{ id = $audId; userId = 'U12'; action = 'FORGED'; details = 'pretend to be admin' })) }
$saved = $r.Json.applied[0][3]
Check 'audit userId forced to the signed-in user' ($r.Status -eq 200 -and $saved.userId -eq $me) "got $($saved.userId)"
$r = Call POST 'api/sync' @{ baseSeq = $r.Json.seq; changes = @(, @('audit', $audId, 1, $null)) }
Check 'audit delete ignored' ($r.Status -eq 200 -and $r.Json.applied[0][4] -eq 'kept')

# 6. changes feed
$c = Call GET "api/changes?since=$($data.seq)" $null
Check 'change feed returns the new records' ($c.Status -eq 200 -and @($c.Json.changes | Where-Object { $_[1] -eq $noteId }).Count -eq 1)

# 7. backups are for data administrators only
Check 'backups refused for non-admin' ((Call GET 'api/backups' $null).Status -eq 403)

# clean up the test task (soft delete; history is kept)
$r = Call POST 'api/sync' @{ baseSeq = $seq; changes = @(, @('tasks', $noteId, 2, $null)) }
Check 'delete accepted' ($r.Status -eq 200)

Check 'sign-out' ((Call POST 'api/auth/logout' @{}).Status -eq 200)
Check 'session closed after sign-out' ((Call GET 'api/data' $null).Status -eq 401)

Write-Host "`n$pass passed, $fail failed"
if ($fail) { exit 1 }
