<#
.SYNOPSIS
  Rebuilds wwwroot\help\SPAR_User_Guide.pdf from help\help-content.json (the same content as the in-app Help Centre).
.DESCRIPTION
  Needs a running SPAR server (development: http://localhost:5080). Edit help-content.json, run this script,
  then Publish.ps1. Screenshots used by the guide are in wwwroot\help\img.
#>
param([string]$Base = 'http://localhost:5080')
$ErrorActionPreference = 'Stop'
$out = Join-Path $PSScriptRoot '..\src\Spar.Workplace\wwwroot\help\SPAR_User_Guide.pdf'
$tmp = Join-Path $env:PUBLIC ('spar_ug_' + [Guid]::NewGuid().ToString('N') + '.pdf')
$edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $edge) { throw 'Microsoft Edge was not found.' }
Start-Process -FilePath $edge -ArgumentList @('--headless=new', '--disable-gpu', '--no-pdf-header-footer', '--virtual-time-budget=15000', "--print-to-pdf=$tmp", "--user-data-dir=$env:PUBLIC\spar-edge-pdf", "$Base/help/user-guide.html") -Wait -WindowStyle Hidden
if (-not (Test-Path $tmp)) { throw "The PDF was not produced. Is the server running at $Base?" }
Move-Item $tmp $out -Force
Write-Host "User guide written: $((Resolve-Path $out).Path)"
