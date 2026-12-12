<#
.SYNOPSIS
  Rebuilds the blank controlled forms (PDF) in wwwroot\forms from js\spar-forms.js.
.DESCRIPTION
  Needs a running SPAR server (development: http://localhost:5080). After changing a form definition, raise its
  version in spar-forms.js, run this script, then Publish.ps1. The PDFs are offered in the Document Library to
  signed-in staff only.
#>
param([string]$Base = 'http://localhost:5080')
$ErrorActionPreference = 'Stop'
$outDir = Join-Path $PSScriptRoot '..\src\Spar.Workplace\wwwroot\forms'
$edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $edge) { throw 'Microsoft Edge was not found.' }
$forms = @(
  @{ q = 'f=IT_REQUEST'; file = 'IT-F-001_Employee_IT_Request_Form_v2.0.pdf' },
  @{ q = 'f=IT_CHECKLIST'; file = 'IT-F-002_IT_Equipment_Handover_Checklist_v2.0.pdf' },
  @{ q = 'f=ASSET_RECEIPT'; file = 'IT-F-003_IT_Asset_Receipt_v2.0.pdf' },
  @{ q = 'f=MOBILE_RECEIPT'; file = 'IT-F-004_Mobile_Phone_Receipt_v2.0.pdf' },
  @{ q = 'f=SIM_RECEIPT'; file = 'IT-F-005_SIM_Card_Issue_v2.0.pdf' },
  @{ q = 'f=SIM_CONNECTION'; file = 'IT-F-006_Mobile_Connection_Voice_Data_v1.0.pdf' }
)
foreach ($f in $forms) {
  $tmp = Join-Path $env:PUBLIC ('spar_form_' + [Guid]::NewGuid().ToString('N') + '.pdf')
  Start-Process -FilePath $edge -ArgumentList @('--headless=new', '--disable-gpu', '--no-pdf-header-footer', '--virtual-time-budget=8000', "--print-to-pdf=$tmp", "--user-data-dir=$env:PUBLIC\spar-edge-pdf", "$Base/forms/print.html?$($f.q)") -Wait -WindowStyle Hidden
  if (-not (Test-Path $tmp)) { throw "The PDF for $($f.file) was not produced. Is the server running at $Base?" }
  Move-Item $tmp (Join-Path $outDir $f.file) -Force
  Write-Host "Written forms\$($f.file)"
}
