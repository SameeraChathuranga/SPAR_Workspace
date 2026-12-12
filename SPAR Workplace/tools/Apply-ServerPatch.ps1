<#
.SYNOPSIS
  Turns the single-file SPAR prototype HTML into the server edition's index.html.

.DESCRIPTION
  The prototype keeps all business logic. Three small, mechanical edits connect it to the server:
    1. a flag in <head> that tells the prototype it runs on the server,
    2. the prototype's own boot() returns early when that flag is set,
    3. js/server-adapter.js (server connection) and js/spar-extensions.js (SPAR customisations:
     NIC rules, foreign employees, pop-up protection) are loaded after the prototype script.
  Re-run this whenever a new version of the prototype HTML is delivered.

.EXAMPLE
  .\tools\Apply-ServerPatch.ps1 -Source "C:\Users\me\Downloads\SPAR_Employee_Lifecycle_Asset_Helpdesk_Management.html"
#>
param(
  [Parameter(Mandatory = $true)][string]$Source,
  [string]$Target = (Join-Path $PSScriptRoot '..\src\Spar.Workplace\wwwroot\index.html')
)
$ErrorActionPreference = 'Stop'
$html = [IO.File]::ReadAllText((Resolve-Path $Source), [Text.Encoding]::UTF8)

function Replace-Once([string]$text, [string]$find, [string]$with, [string]$what) {
  $i = $text.IndexOf($find)
  if ($i -lt 0) { throw "Patch point not found: $what. The prototype structure has changed - update this script." }
  if ($text.IndexOf($find, $i + $find.Length) -ge 0) { throw "Patch point is not unique: $what." }
  return $text.Substring(0, $i) + $with + $text.Substring($i + $find.Length)
}

# scripts loaded after the prototype, in this order (server connection first, then SPAR customisations)
$scripts = @('js/server-adapter.js', 'js/spar-extensions.js', 'js/spar-pdpa.js', 'js/spar-retail.js', 'js/spar-people.js', 'js/spar-platform.js', 'js/spar-workflow.js', 'js/spar-itsm.js', 'js/spar-forms.js', 'js/spar-docs.js', 'js/spar-formfields.js', 'js/spar-formdesign.js', 'js/spar-invoice.js', 'js/spar-budget.js', 'js/spar-profile.js', 'js/spar-reports.js', 'js/spar-directory.js', 'js/spar-assetdash.js', 'js/spar-network.js', 'js/spar-elvdesign.js', 'js/spar-locfilter.js', 'js/spar-ui.js', 'js/spar-qr.js', 'js/spar-mobile.js', 'js/spar-i18n.js', 'js/spar-i18n-dict.js', 'js/spar-lang.js', 'js/spar-theme.js', 'js/spar-branding.js', 'js/spar-xlsx.js', 'js/spar-report-core.js', 'js/spar-report-std.js', 'js/spar-insight.js', 'js/spar-masterdata.js', 'js/spar-scales.js', 'js/spar-posusers.js', 'js/spar-hdx.js', 'js/spar-facility.js', 'js/spar-crm.js', 'js/spar-issuetypes.js', 'js/spar-hddiv.js', 'js/spar-userperms.js', 'js/spar-permgroups.js', 'js/spar-gcimport.js', 'js/spar-registers-xl.js', 'js/spar-agentws.js', 'js/spar-storeops.js', 'js/spar-execdash.js', 'js/spar-positions.js', 'js/spar-reqtypes.js', 'js/spar-reqwf.js', 'js/spar-reqvis.js', 'js/spar-fielderr.js', 'js/spar-workspace.js', 'js/spar-about.js', 'js/spar-testpack.js', 'js/spar-registry.js', 'js/spar-regcode.js', 'js/spar-regreports.js', 'js/spar-regimport.js', 'js/spar-ux.js', 'js/spar-links.js', 'js/spar-home.js', 'js/spar-record.js', 'js/spar-lists.js', 'js/spar-signin.js', 'js/spar-hdws.js', 'js/spar-capex.js', 'js/spar-icons.js', 'js/spar-polish.js', 'js/spar-wphome.js', 'js/spar-net.js', 'js/spar-obsidian.js')
# installable app (Android / iPhone): manifest and home-screen icon
$headTags = '<link rel="manifest" href="manifest.webmanifest"><link rel="apple-touch-icon" href="icons/apple-touch-icon.png"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="SPAR"><meta name="apple-mobile-web-app-status-bar-style" content="default">'
# appearance and theme (glass look, dark mode): style sheet and the saved look applied before the page is drawn
$themeTags = '<link rel="stylesheet" href="css/spar-theme.css"><link rel="stylesheet" href="css/spar-obsidian.css"><script src="js/theme-core.js" data-cache="spar.theme" data-extra="store"></script>'
$tags = ($scripts | ForEach-Object { "<script src=`"$_`"></script>" }) -join "`n"

if ($html.Contains('window.__SPAR_SERVER__')) {
  # an already connected file (e.g. index.previous.html when rolling back) is used as it is
  Write-Host 'The file is already connected to the server - using it as it is.'
  if (-not $html.Contains('manifest.webmanifest')) { $html = Replace-Once $html '</head>' ($headTags + "`n</head>") 'end of <head>' }
  if (-not $html.Contains('js/theme-core.js')) { $html = Replace-Once $html '</head>' ($themeTags + "`n</head>") 'end of <head>' }
  if (-not $html.Contains('css/spar-obsidian.css')) { $html = Replace-Once $html '<link rel="stylesheet" href="css/spar-theme.css">' '<link rel="stylesheet" href="css/spar-theme.css"><link rel="stylesheet" href="css/spar-obsidian.css">' 'theme style sheet' }
  # bring the list of extension scripts up to date
  $html = [regex]::Replace($html, '(<script src="js/(server-adapter|spar-[\w-]+)\.js"></script>\s*)+', ($tags + "`n"))
} else {
  $html = Replace-Once $html '</head>' ($headTags + $themeTags + "`n<script>window.__SPAR_SERVER__=1</script>`n</head>") 'end of <head>'
  $html = Replace-Once $html '(function boot(){' '(function boot(){if(window.__SPAR_SERVER__)return;' 'boot() function'
  $last = $html.LastIndexOf('</body>')
  if ($last -lt 0) { throw 'Patch point not found: </body>' }
  $html = $html.Substring(0, $last) + $tags + "`n" + $html.Substring($last)
}

# Local date and time: the prototype took "today" from the UTC clock and showed stored UTC times as they are.
# Times stay stored in UTC (ISO 8601 with Z); "today", due dates and every displayed time follow the clock and
# time zone of the computer (Sri Lanka UTC+05:30). Each patch is applied once and skipped when already present.
$dash = [string][char]0x2014
$localTime = @(
  @("const today=()=>new Date().toISOString().slice(0,10);",
    "const LOCAL_DAY=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');const today=()=>LOCAL_DAY(new Date());", 'today()'),
  @("const fd=d=>d?String(d).slice(0,10):'$dash';",
    "const fd=d=>{if(!d)return '$dash';const s=String(d);if(/T\d\d:\d\d/.test(s)&&/(Z|[+-]\d\d:?\d\d)`$/.test(s)){const x=new Date(s);if(!isNaN(x))return LOCAL_DAY(x)}return s.slice(0,10)};", 'fd()'),
  @("const fdt=d=>d?String(d).slice(0,16).replace('T',' '):'$dash';",
    "const fdt=d=>{if(!d)return '$dash';const s=String(d);if(/T\d\d:\d\d/.test(s)&&/(Z|[+-]\d\d:?\d\d)`$/.test(s)){const x=new Date(s);if(!isNaN(x))return LOCAL_DAY(x)+' '+String(x.getHours()).padStart(2,'0')+':'+String(x.getMinutes()).padStart(2,'0')}return s.slice(0,16).replace('T',' ')};", 'fdt()'),
  @("function addDays(d,n){const x=new Date(d);x.setDate(x.getDate()+n);return x.toISOString().slice(0,10)}",
    "function addDays(d,n){const s=String(d==null?'':d);const x=/^\d{4}-\d{2}-\d{2}`$/.test(s)?new Date(s+'T00:00:00'):new Date(d);x.setDate(x.getDate()+n);return LOCAL_DAY(x)}", 'addDays()')
)
foreach ($p in $localTime) {
  if ($html.Contains($p[1])) { continue }
  if ($html.Contains($p[0])) { $html = Replace-Once $html $p[0] $p[1] $p[2] }
  else { Write-Warning "Local-time patch for $($p[2]) not applied: the prototype's definition has changed - check it shows local time." }
}

# People module (SPAR request 2026-12-04): personal mobile (required) and personal e-mail address under Person; office mobile and
# office e-mail address (optional) under Employment; "+ Create new designation" next to Designation (js/spar-people.js).
# Each patch is applied once and skipped when already present.
$people = @(
  @('T(''mobile'',''Mobile number''),Object.assign(T(''personalEmail'',''Personal email''),{type:''email''})];',
    'T(''mobile'',''Personal mobile number'',{req:1,ph:''07X XXX XXXX''}),Object.assign(T(''personalEmail'',''Personal email address''),{type:''email''})];'),
  @('R(''designationId'',''Designation'',''designations'',{req:1}),R(''locationId'',''Location'',''locations'',{req:1}),{k:''reportingManagerId'',label:''Reporting manager'',type:''select'',opts:DB.employments.filter(isActiveEmployment).map(e=>({v:e.id,l:empLabel(e)}))}]',
    'R(''designationId'',''Designation'',''designations'',{req:1,help:window.SPAR_PEOPLE?SPAR_PEOPLE.designationHelp():''''}),R(''locationId'',''Location'',''locations'',{req:1}),{k:''reportingManagerId'',label:''Reporting manager'',type:''select'',opts:DB.employments.filter(isActiveEmployment).map(e=>({v:e.id,l:empLabel(e)}))},T(''officeMobile'',''Office mobile number'',{ph:''Only if a company number is issued''}),Object.assign(T(''officeEmail'',''Office email address'',{ph:''Only if a company e-mail is issued''}),{type:''email''})]'),
  @('R(''designationId'',''Designation'',''designations'',{req:1}),R(''locationId'',''Location'',''locations'',{req:1,help:''For planned moves use Transfers, which also handles accounts and items.''}),{k:''reportingManagerId'',label:''Reporting manager'',type:''select'',opts:DB.employments.filter(x=>isActiveEmployment(x)&&x.id!==e.id).map(x=>({v:x.id,l:empLabel(x)}))},',
    'R(''designationId'',''Designation'',''designations'',{req:1,help:window.SPAR_PEOPLE?SPAR_PEOPLE.designationHelp():''''}),R(''locationId'',''Location'',''locations'',{req:1,help:''For planned moves use Transfers, which also handles accounts and items.''}),{k:''reportingManagerId'',label:''Reporting manager'',type:''select'',opts:DB.employments.filter(x=>isActiveEmployment(x)&&x.id!==e.id).map(x=>({v:x.id,l:empLabel(x)}))},T(''officeMobile'',''Office mobile number''),Object.assign(T(''officeEmail'',''Office email address''),{type:''email''}),'),
  @('T(''mobile'',''Mobile number''),T(''personalEmail'',''Personal email'')];',
    'T(''mobile'',''Personal mobile number'',{req:1}),T(''personalEmail'',''Personal email address'')];')
)
foreach ($p in $people) {
  if ($html.Contains($p[1])) { continue }
  if ($html.Contains($p[0])) { $html = $html.Replace($p[0], $p[1]) }
  else { Write-Warning "People module patch not applied (the prototype has changed): $($p[0].Substring(0, [Math]::Min(60, $p[0].Length)))" }
}

# Product name SPAR Workplace (2026-12-06): title, top bar and sign-in page of the prototype
$brand = @(
  @("throw new Error('This file is not a SPAR Employee Lifecycle export.')",
    "throw new Error('This file is not a SPAR Workplace export.')"),
  @('<title>SPAR Sri Lanka – Employee Lifecycle, Asset and Helpdesk Management</title>',
    '<title>SPAR Workplace – People • Assets • Services • Operations</title>'),
  @('<div class="app-t">Lifecycle, Asset and Helpdesk</div>',
    '<div class="app-t">SPAR Workplace</div>'),
  @('t.innerHTML=''Lifecycle, Asset and Helpdesk''+',
    't.innerHTML=''SPAR Workplace''+'),
  @('<h1>Lifecycle, asset and helpdesk management</h1><p>Employees, system access, equipment, repairs and service requests for every SPAR store and head office.</p>',
    '<h1>SPAR Workplace</h1><p>People • Assets • Services • Operations. Employees, system access, assets, service requests and approvals for every SPAR store and head office.</p>')
)
foreach ($p in $brand) {
  if ($html.Contains($p[1])) { continue }
  if ($html.Contains($p[0])) { $html = $html.Replace($p[0], $p[1]) }
  else { Write-Warning "Brand patch not applied (the prototype has changed): $($p[0].Substring(0, [Math]::Min(60, $p[0].Length)))" }
}

# Server write rules for configuration lists, read from the application's CONFIG_META
# ({key:'regions',label:'Regions',g:'Organisation',perm:'...'}), so new lists are protected automatically.
$rx = "\{key:'(\w+)',label:'(?:[^'\\]|\\.)*',g:(?:'[^']*'|\w+)(?:,perm:'(\w+)')?"
$lists = [ordered]@{}
foreach ($m in [regex]::Matches($html, $rx)) { $lists[$m.Groups[1].Value] = $m.Groups[2].Value }
if ($lists.Count -lt 10) { throw "Only $($lists.Count) configuration lists were found in CONFIG_META. The prototype structure has changed - update this script." }
# configuration lists added by the SPAR extension scripts (written in the same {key:...,label:...,g:...,perm:...} form)
$wwwroot = Split-Path $Target -Parent
foreach ($s in $scripts) {
  $f = Join-Path $wwwroot $s
  if (Test-Path $f) { foreach ($m in [regex]::Matches([IO.File]::ReadAllText($f), $rx)) { $lists[$m.Groups[1].Value] = $m.Groups[2].Value } }
}

[IO.File]::WriteAllText($Target, $html, (New-Object Text.UTF8Encoding($false)))
Write-Host "Patched $Source -> $Target"
$rulesFile = Join-Path (Split-Path $Target -Parent) '..\access-rules.json'
$rules = [ordered]@{ generatedFrom = (Split-Path $Source -Leaf); generatedAt = (Get-Date).ToString('s'); configLists = $lists }
[IO.File]::WriteAllText($rulesFile, ($rules | ConvertTo-Json -Depth 5), (New-Object Text.UTF8Encoding($false)))
Write-Host "Wrote server write rules for $($lists.Count) configuration lists -> $((Resolve-Path $rulesFile).Path)"

