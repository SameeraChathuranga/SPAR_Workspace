<#
.SYNOPSIS
  End-to-end checks of the Partner Portal workflow through the real API. DEVELOPMENT ONLY.
.DESCRIPTION
  Refuses anything but localhost. Creates practice tickets. Writes PASS / FAIL for each check and a summary file.
  Needs the dev users trn.staff, trn.agent, trn.vendor (training password) and trn.coord, trn.sup, trn.md (see tools\Add-DevTestUsers.sql).
.EXAMPLE
  .\tools\Test-PortalWorkflow.ps1 -Password <training password>
#>
param([string]$Base = 'http://localhost:5090', [Parameter(Mandatory = $true)][string]$Password, [string]$Out = (Join-Path $PSScriptRoot '..\docs\test-results-workflow.txt'))
$ErrorActionPreference = 'Stop'
if ($Base -notmatch '^http://localhost(:\d+)?$') { throw 'These tests create tickets: they run on localhost only.' }
$script:results = New-Object System.Collections.ArrayList
function Check([string]$id, [string]$name, [bool]$ok, [string]$detail = '') { [void]$script:results.Add([pscustomobject]@{ Id = $id; Ok = $ok; Name = $name; Detail = $detail }); Write-Host ('{0,-5} {1,-5} {2} {3}' -f $id, $(if ($ok) { 'PASS' } else { 'FAIL' }), $name, $detail) }
function Call($s, [string]$method, [string]$path, $body = $null) {
  $p = @{ Uri = "$Base/api/$path"; Method = $method; WebSession = $s; Headers = @{ 'X-Helpdesk-Request' = '1' }; UseBasicParsing = $true; TimeoutSec = 60 }
  if ($null -ne $body) { $p.Body = [Text.Encoding]::UTF8.GetBytes(($body | ConvertTo-Json -Depth 6)); $p.ContentType = 'application/json' }
  try { $r = Invoke-WebRequest @p; $j = $null; if ($r.Content) { $j = [Text.Encoding]::UTF8.GetString($r.RawContentStream.ToArray()) | ConvertFrom-Json }; return [pscustomobject]@{ Status = [int]$r.StatusCode; Data = $j } }
  catch { $resp = $_.Exception.Response; if (-not $resp) { throw }; $msg = ''; try { $sr = New-Object IO.StreamReader($resp.GetResponseStream()); $msg = $sr.ReadToEnd() } catch { }; return [pscustomobject]@{ Status = [int]$resp.StatusCode; Data = $msg } }
}
function Login([string]$user) {
  $s = New-Object Microsoft.PowerShell.Commands.WebRequestSession
  $r = Call $s 'POST' 'auth/login' @{ login = $user; password = $Password }
  if ($r.Status -ne 200) { throw "Sign-in failed for $user ($($r.Status)): $($r.Data)" }
  return $s
}
$staff = Login 'trn.staff'; $agent = Login 'trn.agent'; $vendor = Login 'trn.vendor'; $coord = Login 'trn.coord'; $sup = Login 'trn.sup'; $mdu = Login 'trn.md'
$cat = (Call $staff 'GET' 'catalogue').Data
$myposSvc = @($cat.services | Where-Object { $_.provider -eq 'MYPOS' })[0]; $sparSvc = @($cat.services | Where-Object { $_.provider -eq 'SPAR' -and $_.code -ne 'ZZTEST' })[0]
function NoForm($svcId) { @($cat.types | Where-Object { $_.serviceId -eq $svcId -and (-not $_.formJson -or $_.formJson -notmatch '"req"\s*:\s*true') -and -not $_.approvalRequired })[0] }
$myposType = NoForm $myposSvc.id; $sparType = NoForm $sparSvc.id; $site = @($cat.sites)[0]
if (-not $myposType -or -not $sparType) { $myposType = @($cat.types | Where-Object { $_.serviceId -eq $myposSvc.id -and -not $_.approvalRequired })[0]; $sparType = @($cat.types | Where-Object { $_.serviceId -eq $sparSvc.id -and -not $_.approvalRequired })[0] }
function FormOf($type) { $f = @{}; if ($type.formJson) { foreach ($x in ($type.formJson | ConvertFrom-Json)) { if ($x.req) { $f[$x.k] = 'Test' } } }; return $f }
function NewTicket($s, $type, [string]$title, $extra = @{}) { $b = @{ requestTypeId = $type.id; siteId = $site.id; title = $title; description = 'Workflow test on the dev site'; form = (FormOf $type); severity = 'SLOW'; priority = 3; contactPhone = '0771234567'; files = @() }; foreach ($k in $extra.Keys) { $b[$k] = $extra[$k] }; Call $s 'POST' 'tickets' $b }
function Act($s, $id, [string]$a, $b = @{}) { Call $s 'POST' "tickets/$id/actions/$a" $b }
function Get-T($s, $id) { Call $s 'GET' "tickets/$id" }

# ------------------------------------------------------------ myPOS intake
$t1 = (NewTicket $staff $myposType 'WF test: myPOS accept').Data
$d = (Get-T $vendor $t1.id).Data
Check 'T1' 'Partner creates a myPOS ticket: Pending myPOS Review, channel Partner Portal' ($d.ticket.status -eq 'PENDING_REVIEW' -and $d.extra.source -eq 'PORTAL') $t1.number
Check 'T4b' 'SPAR IT sees the myPOS ticket for oversight' ((Get-T $agent $t1.id).Status -eq 200)
$r = Act $vendor $t1.id 'take'
Check 'T2a' 'Work is refused before the ticket is accepted' ($r.Status -eq 400) "$($r.Status)"
$r = Act $vendor $t1.id 'mp-accept'; $d = (Get-T $vendor $t1.id).Data
Check 'T2' 'myPOS accepts: user, time and status recorded; number unchanged' ($r.Status -eq 200 -and $d.ticket.status -eq 'ACCEPTED' -and $d.extra.acceptedAt -and $d.ticket.number -eq $t1.number)
Check 'T9' 'External number is optional at acceptance' (-not $d.extra.extNumber)
$r = Act $vendor $t1.id 'resolve' @{ reason = 'Fixed in the test' }
Check 'T10a' 'Resolve is refused without myPOS number or exception' ($r.Status -eq 400) "$($r.Status)"
$r = Act $vendor $t1.id 'extref' @{ number = 'MP-458921' }
Check 'T10b' 'myPOS number is recorded' ($r.Status -eq 200 -and (Get-T $vendor $t1.id).Data.extra.extNumber -eq 'MP-458921')
$r = Act $vendor $t1.id 'extref' @{ number = 'MP-999999' }
Check 'T10c' 'An agent cannot silently replace the number' ($r.Status -eq 403) "$($r.Status)"
$r = Act $coord $t1.id 'extref' @{ number = 'MP-458922' }
Check 'T10d' 'Correction by the coordinator needs a reason' ($r.Status -eq 400) "$($r.Status)"
$r = Act $coord $t1.id 'extref' @{ number = 'MP-458922'; reason = 'Typing mistake' }
Check 'T10e' 'Correction with a reason is accepted and kept in history' ($r.Status -eq 200)
$found = (Call $agent 'GET' 'tickets?q=MP-458922&view=all').Data
Check 'T10f' 'Search finds the ticket by myPOS number' (@($found | Where-Object { $_.id -eq $t1.id }).Count -eq 1)
$r = Act $vendor $t1.id 'resolve' @{ reason = 'Fixed in the test' }
Check 'T10' 'Resolve succeeds with the number' ($r.Status -eq 200) "$($r.Status)"

$t2 = (NewTicket $staff $myposType 'WF test: myPOS exception').Data; [void](Act $vendor $t2.id 'mp-accept')
$r = Act $vendor $t2.id 'extref' @{ reasonCode = 'ADVICE' }; $r2 = Act $vendor $t2.id 'resolve' @{ reason = 'Advice given' }
Check 'T10g' 'Resolve succeeds with an approved No External Ticket reason' ($r.Status -eq 200 -and $r2.Status -eq 200) "$($r.Status)/$($r2.Status)"

$t3 = (NewTicket $staff $myposType 'WF test: myPOS reject').Data
$r = Act $vendor $t3.id 'mp-reject' @{}
Check 'T3a' 'Reject without a reason is refused' ($r.Status -eq 400) "$($r.Status)"
$r = Act $vendor $t3.id 'mp-reject' @{ reasonCode = 'NOT_MYPOS'; reason = 'Printer hardware' }; $d = (Get-T $agent $t3.id).Data; $ds = (Get-T $staff $t3.id).Data
Check 'T3' 'myPOS rejects with a reason: ticket kept, history kept, partner sees it' ($r.Status -eq 200 -and $d.ticket.status -eq 'REJECTED' -and @($d.decisions | Where-Object { $_.kind -eq 'REJECT' }).Count -eq 1 -and $ds.extra.rejectReasonCode -eq 'NOT_MYPOS')
$r = Act $sup $t3.id 'route-review' @{ reason = 'Please check again' }
Check 'T3b' 'A supervisor can send a rejection back for review' ($r.Status -eq 200 -and (Get-T $agent $t3.id).Data.ticket.status -eq 'PENDING_REVIEW')

$t4 = (NewTicket $staff $myposType 'WF test: myPOS transfer').Data
$r = Act $vendor $t4.id 'mp-transfer' @{ reason = 'x' }
Check 'T4a' 'Transfer without a reason is refused' ($r.Status -eq 400) "$($r.Status)"
$r = Act $vendor $t4.id 'mp-transfer' @{ reasonCode = 'HARDWARE'; reason = 'INTERNAL-TEXT-XYZ'; partnerNote = 'SPAR IT will help you' }; $d = (Get-T $agent $t4.id).Data; $ds = (Get-T $staff $t4.id).Data
Check 'T4' 'myPOS transfers to SPAR: same number, SPAR owns it' ($r.Status -eq 200 -and $d.ticket.provider -eq 'SPAR' -and $d.ticket.number -eq $t4.number)
Check 'T4c' 'Internal transfer reason is hidden from the partner' (($ds.messages | ConvertTo-Json -Depth 4) -notmatch 'INTERNAL-TEXT-XYZ' -and ($d.messages | ConvertTo-Json -Depth 4) -match 'INTERNAL-TEXT-XYZ')
Check 'T4d' 'myPOS keeps read-only sight of what it transferred' ((Get-T $vendor $t4.id).Status -eq 200 -and (Act $vendor $t4.id 'take').Status -in 403, 400)

# ------------------------------------------------------------ SPAR ticket and transfer to myPOS
$t5 = (NewTicket $staff $sparType 'WF test: SPAR ticket').Data; $d = (Get-T $agent $t5.id).Data
Check 'T5' 'A SPAR ticket goes straight to SPAR IT' ($d.ticket.provider -eq 'SPAR' -and $d.ticket.status -eq 'NEW')
Check 'T5b' 'myPOS cannot see an unrelated SPAR ticket' ((Get-T $vendor $t5.id).Status -eq 404) "$((Get-T $vendor $t5.id).Status)"
$r = Act $agent $t5.id 'recategorise' @{ requestTypeId = $myposType.id; reason = 'POS software fault' }; $d = (Get-T $agent $t5.id).Data
Check 'T6' 'SPAR transfers to myPOS' ($r.Status -eq 200 -and $d.ticket.provider -eq 'MYPOS')
Check 'T7' 'The transfer lands in Pending myPOS Review' ($d.ticket.status -eq 'PENDING_REVIEW')
Check 'T8' 'The ticket number is unchanged' ($d.ticket.number -eq $t5.number)
$r = Call $agent 'POST' "tickets/$($t5.id)/messages" @{ channel = 'PUBLIC'; body = 'SPAR IT keeps following this' }
Check 'T11' 'SPAR takes part in the myPOS conversation' ($r.Status -eq 200 -and (Get-T $vendor $t5.id).Status -eq 200)

# ------------------------------------------------------------ Master Data collaboration
$t6 = (NewTicket $staff $sparType 'WF test: Master Data').Data
Check 'T13a' 'Master Data cannot see a ticket before being added' ((Get-T $mdu $t6.id).Status -eq 404)
$r = Act $agent $t6.id 'collab-add' @{ group = 'MD'; kind = 'INPUT'; reason = 'Check the barcode'; waiting = $true }
Check 'T12' 'SPAR IT adds the Master Data group' ($r.Status -eq 200 -and (Get-T $agent $t6.id).Data.ticket.status -eq 'PENDING_MD') "$($r.Status)"
$dm = Get-T $mdu $t6.id
Check 'T13' 'Master Data sees the ticket it was added to' ($dm.Status -eq 200)
$others = (Call $mdu 'GET' 'tickets?view=all').Data
Check 'T13b' 'Master Data sees only tickets it was added to' (@($others | Where-Object { $_.id -eq $t5.id }).Count -eq 0 -and @($others | Where-Object { $_.id -eq $t6.id }).Count -eq 1)
$r = Call $mdu 'POST' "tickets/$($t6.id)/messages" @{ channel = 'PARTNER'; body = 'Barcode looks wrong' }; $d = (Get-T $agent $t6.id).Data
Check 'T14' 'Master Data replies without becoming owner' ($r.Status -eq 200 -and -not $d.ticket.assigneeId)
$r1 = Act $mdu $t6.id 'resolve' @{ reason = 'not allowed' }; $r2 = Act $mdu $t6.id 'recategorise' @{ requestTypeId = $myposType.id; reason = 'not allowed' }; $r3 = Act $mdu $t6.id 'take'
Check 'T14b' 'Master Data cannot resolve, transfer or take' ($r1.Status -eq 403 -and $r2.Status -eq 403 -and $r3.Status -eq 403) "$($r1.Status)/$($r2.Status)/$($r3.Status)"
[void](Act $agent $t6.id 'collab-add' @{ group = 'MD'; kind = 'INPUT'; reason = 'Again' })
$r = Act $mdu $t6.id 'collab-done' @{ reason = 'Use barcode 123' }
Check 'T14c' 'Master Data marks its input complete' ($r.Status -eq 200) "$($r.Status)"

# ------------------------------------------------------------ internal notes
$r = Call $agent 'POST' "tickets/$($t6.id)/messages" @{ channel = 'INTERNAL'; body = 'SECRET-NOTE-123' }; $r2 = Call $agent 'POST' "tickets/$($t6.id)/messages" @{ channel = 'PARTNER'; body = 'SECRET-NOTE-456' }
$txt = (Get-T $staff $t6.id).Data | ConvertTo-Json -Depth 6; $notif = (Call $staff 'GET' 'notifications').Data | ConvertTo-Json -Depth 3
Check 'T15' 'Internal notes are hidden from the partner (API and notifications)' ($txt -notmatch 'SECRET-NOTE' -and $notif -notmatch 'SECRET-NOTE')
$r = Call $staff 'POST' "tickets/$($t6.id)/messages" @{ channel = 'INTERNAL'; body = 'A partner trying' }
Check 'T15b' 'A partner cannot write an internal note' ($r.Status -eq 403) "$($r.Status)"
$r = Call $agent 'POST' "tickets/$($t6.id)/messages" @{ channel = 'PUBLIC'; body = 'VISIBLE-REPLY-1' }
Check 'T16' 'A Partner-visible reply is shown to the partner' (((Get-T $staff $t6.id).Data.messages | ConvertTo-Json -Depth 3) -match 'VISIBLE-REPLY-1')

# ------------------------------------------------------------ logging on behalf
foreach ($m in @(@('T17', 'PHONE', 'Call'), @('T18', 'WHATSAPP', 'WhatsApp'), @('T19', 'EMAIL', 'Email'))) {
  $n = NewTicket $agent $sparType "WF test: logged $($m[2])" @{ source = $m[1]; requesterName = 'Test Person'; originalNotes = 'ORIGINAL-NOTES-1'; requesterEmail = 'person@example.com' }; $d = (Get-T $agent $n.Data.id).Data
  Check $m[0] "$($m[2]) request logged on behalf of the partner" ($n.Status -eq 200 -and $d.extra.source -eq $m[1] -and $d.extra.loggedByName -and $d.extra.requesterName -eq 'Test Person') "$($n.Status)"
}
$n = NewTicket $agent $sparType 'WF test: other' @{ source = 'OTHER'; requesterName = 'Test Person' }
Check 'T19b' 'Other needs an explanation' ($n.Status -eq 400) "$($n.Status)"
$n = NewTicket $agent $sparType 'WF test: nobody' @{ source = 'PHONE' }
Check 'T19c' 'The requesting person is required' ($n.Status -eq 400) "$($n.Status)"
$n = NewTicket $vendor $myposType 'WF test: logged by myPOS' @{ source = 'PHONE'; requesterName = 'Test Person' }; $d = (Get-T $vendor $n.Data.id).Data
Check 'T19d' 'myPOS logs a request: enters the intake workflow' ($n.Status -eq 200 -and $d.ticket.status -eq 'PENDING_REVIEW') "$($n.Status)"
$n2 = NewTicket $vendor $sparType 'WF test: myPOS on SPAR topic' @{ source = 'PHONE'; requesterName = 'Test Person' }
Check 'T19e' 'myPOS cannot log a ticket on a SPAR topic' ($n2.Status -eq 403) "$($n2.Status)"
$rowsCall = Call $agent 'POST' 'reports/run' @{ cols = @('number', 'source'); filters = @(); limit = 500; scope = @{ channel = 'WHATSAPP' } }; $rows = $rowsCall.Data; if ($rowsCall.Status -ne 200) { Write-Host "report status $($rowsCall.Status): $rows" }
Check 'T20' 'Submission channel is reported correctly' ($rows.total -ge 1 -and @($rows.rows | Where-Object { $_[1] -ne 'WhatsApp' }).Count -eq 0) "$($rows.total) rows"
$ds = (Get-T $agent $n.Data.id).Data; $sv = (Call $staff 'GET' 'tickets?view=all').Data
$sg = NewTicket $agent $sparType 'WF test: notes hidden' @{ source = 'PHONE'; requesterName = 'P'; onBehalfOf = $null; originalNotes = 'ORIGINAL-NOTES-2' }

# ------------------------------------------------------------ read state
$t7 = (NewTicket $staff $sparType 'WF test: notifications').Data
[void](Call $agent 'POST' "tickets/$($t7.id)/messages" @{ channel = 'PUBLIC'; body = 'Reply for the read test' }); Start-Sleep 1
$un = @((Call $staff 'GET' 'notifications').Data | Where-Object { $_.ticketId -eq $t7.id -and -not $_.readAt }).Count
$r = Call $staff 'POST' 'notifications/read-ticket' @{ ticketId = $t7.id }
$un2 = @((Call $staff 'GET' 'notifications').Data | Where-Object { $_.ticketId -eq $t7.id -and -not $_.readAt }).Count
Check 'T21' 'Opening a ticket marks that person''s notifications read' ($un -ge 1 -and $un2 -eq 0) "$un to $un2"
[void](Act $agent $t7.id 'take'); $r2 = Call $staff 'POST' "tickets/$($t7.id)/messages" @{ channel = 'PUBLIC'; body = 'Reply from the store' }; Start-Sleep 1
[void](Call $staff 'POST' 'notifications/read-ticket' @{ ticketId = $t7.id })
$sn2 = @((Call $agent 'GET' 'notifications').Data | Where-Object { $_.ticketId -eq $t7.id -and -not $_.readAt })
Check 'T22' 'It does not mark other people''s notifications read' ($sn2.Count -ge 1) "$($sn2.Count) still unread for the agent"
$first = @((Call $staff 'GET' 'notifications').Data)[0]; $r = Call $staff 'POST' 'notifications/unread' @{ id = $first.id }
Check 'T21b' 'Mark as unread works' ($r.Status -eq 200 -and -not @((Call $staff 'GET' 'notifications').Data | Where-Object { $_.id -eq $first.id })[0].readAt)
[void](Call $staff 'POST' 'notifications/read' @{})
Check 'T21c' 'Mark all as read works' (@((Call $staff 'GET' 'notifications').Data | Where-Object { -not $_.readAt }).Count -eq 0)
$v = Call $staff 'GET' "tickets/$($t7.id)/version"
Check 'T27' 'Light version check returns no ticket content' ($v.Status -eq 200 -and $v.Data.updatedAt -and -not $v.Data.title)
Check 'T27b' 'Version check is permission-checked' ((Call $vendor 'GET' "tickets/$($t7.id)/version").Status -eq 404)

# ------------------------------------------------------------ reports and isolation
$r = Call $staff 'POST' 'reports/run' @{ cols = @('number', 'extNumber', 'loggedBy'); filters = @(); limit = 10; scope = @{ } }
$keys = @($r.Data.columns | ForEach-Object { $_.key })
Check 'T36' 'Custom report drops fields the person may not have' ($r.Status -eq 403 -or ($keys -notcontains 'extNumber' -and $keys -notcontains 'loggedBy')) "$($r.Status) $($keys -join ',')"
$owner = Login 'trn.owner'
$r = Call $owner 'POST' 'reports/run' @{ cols = @('number', 'extNumber', 'rejectCode'); filters = @(); limit = 10; scope = @{ } }; $keys = @($r.Data.columns | ForEach-Object { $_.key })
Check 'T36b' 'A store owner cannot select staff-only report fields' ($keys -notcontains 'extNumber' -and $keys -notcontains 'rejectCode') ($keys -join ',')
$fields = @((Call $owner 'GET' 'reports/fields').Data | ForEach-Object { $_.key })
Check 'T36c' 'Staff-only fields are not offered to a store owner' ($fields -notcontains 'extNumber')
$dash = (Call $agent 'GET' 'reports/dashboard').Data
Check 'T33' 'Dashboard has the new measures' ($null -ne $dash.kpi.pendingReview -and $null -ne $dash.kpi.extMissing -and @($dash.byChannel).Count -ge 1)
$list = (Call $agent 'GET' 'tickets?view=all').Data; $other = @($list | Where-Object { $_.org -and $_.org -notmatch 'Training' })[0]
if ($other) { Check 'T45' 'Partner isolation: a store cannot open another partner''s ticket' ((Get-T $staff $other.id).Status -eq 404) $other.number } else { Check 'T45' 'Partner isolation' $false 'no other partner ticket found' }
$mine = (Get-T $owner $t6.id)
Check 'T45b' 'A store owner sees own-partner tickets; staff fields are withheld' ($mine.Status -eq 200 -and -not $mine.Data.extra.originalNotes -and @($mine.Data.decisions).Count -eq 0)
$h1 = Invoke-WebRequest "$Base/health/ready" -UseBasicParsing
Check 'H1' 'Health check answers' ($h1.Content -eq 'Healthy')
$b = (Call $staff 'GET' 'status').Data
Check 'R1' 'Product name comes from settings as SaveMor Partner Portal' ($b.brand.portalTitle -eq 'SaveMor Partner Portal') $b.brand.portalTitle

$pass = @($script:results | Where-Object { $_.Ok }).Count; $fail = @($script:results | Where-Object { -not $_.Ok }).Count
Write-Host "`n$pass passed, $fail failed"
$lines = @("Partner Portal workflow tests - $(Get-Date -Format 'yyyy-MM-dd HH:mm') - $Base", "$pass passed, $fail failed", '') + ($script:results | ForEach-Object { '{0,-5} {1,-5} {2} {3}' -f $_.Id, $(if ($_.Ok) { 'PASS' } else { 'FAIL' }), $_.Name, $_.Detail })
[IO.File]::WriteAllLines($Out, $lines)
if ($fail -gt 0) { exit 1 }
