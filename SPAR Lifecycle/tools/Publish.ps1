<#
.SYNOPSIS
  Builds the installation package for the SPAR Lifecycle server.
.DESCRIPTION
  Produces <Output>\app (self-contained: the server needs no .NET installation) and
  <Output>\Install-Server.ps1. Copy the whole <Output> folder to the server and run Install-Server.ps1 there.
.EXAMPLE
  .\tools\Publish.ps1
#>
param([string]$Output = (Join-Path $PSScriptRoot '..\publish'))
$ErrorActionPreference = 'Stop'
# build in a temporary folder and copy the result into the package folder at the end, so a SPAR-Manager.exe that is open
# from the package folder cannot break the build (no second "publish-build" folder is needed)
$Final = [IO.Path]::GetFullPath($Output)
$Output = Join-Path ([IO.Path]::GetTempPath()) ('spar-package-' + [Guid]::NewGuid().ToString('N'))
$proj = Join-Path $PSScriptRoot '..\src\Spar.Lifecycle\Spar.Lifecycle.csproj'
dotnet publish $proj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=false -o (Join-Path $Output 'app')
if ($LASTEXITCODE -ne 0) { throw 'dotnet publish failed.' }
Remove-Item (Join-Path $Output 'app\appsettings.Development.json') -ErrorAction SilentlyContinue
Remove-Item (Join-Path $Output 'app\App_Data') -Recurse -Force -ErrorAction SilentlyContinue # keys and data belong to each server
# the SaveMor Partner Portal is a separate system with its own package: ..\..\SaveMor Helpdesk\tools\Publish.ps1
Copy-Item (Join-Path $PSScriptRoot '..\docs\test-cases\SPAR_Test_Case_Scenarios.pdf') $Output -ErrorAction SilentlyContinue
$journeys = Join-Path $Output 'User journeys'; New-Item -ItemType Directory -Force $journeys | Out-Null
Copy-Item (Join-Path $PSScriptRoot '..\docs\user-journeys\*.pdf') $journeys -ErrorAction SilentlyContinue
Copy-Item (Join-Path $PSScriptRoot 'Install-Server.ps1') $Output
Copy-Item (Join-Path $PSScriptRoot 'Install-TestSite.ps1') $Output
Copy-Item (Join-Path $PSScriptRoot 'Recover-Admin.ps1') $Output
Copy-Item (Join-Path $PSScriptRoot 'Start-Fresh.ps1') $Output
Copy-Item (Join-Path $PSScriptRoot 'Fresh-Start-All.ps1') $Output
Copy-Item (Join-Path $PSScriptRoot 'Fix-LiveDatabases.sql') $Output
# SPAR Server Manager (clickable app): one self-contained exe in the package
$mgr = Join-Path $PSScriptRoot '..\src\Spar.Manager\Spar.Manager.csproj'
$mgrOut = Join-Path ([IO.Path]::GetTempPath()) ('spar-manager-' + [Guid]::NewGuid().ToString('N'))
dotnet publish $mgr -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -p:EnableCompressionInSingleFile=true -o $mgrOut
if ($LASTEXITCODE -ne 0) { throw 'Building SPAR-Manager.exe failed.' }
Copy-Item (Join-Path $mgrOut 'SPAR-Manager.exe') $Output -Force
Remove-Item $mgrOut -Recurse -Force -ErrorAction SilentlyContinue
Copy-Item (Join-Path $PSScriptRoot '..\docs\GO-LIVE-GUIDE.md') $Output -ErrorAction SilentlyContinue
Copy-Item (Join-Path $PSScriptRoot '..\docs\installation-guide\SPAR_Installation_Guide.pdf') $Output -ErrorAction SilentlyContinue
Copy-Item (Join-Path $PSScriptRoot '..\docs\update-guide\SPAR_Update_Guide.pdf') (Join-Path $Output 'HOW-TO-UPDATE - SPAR_Update_Guide.pdf') -ErrorAction SilentlyContinue
# copy into the package folder (files that no longer exist are removed); an open SPAR-Manager.exe keeps its old copy
New-Item -ItemType Directory -Force $Final | Out-Null
robocopy $Output $Final /MIR /R:2 /W:2 /NFL /NDL /NJH /NJS /NP | Out-Null
$rc = $LASTEXITCODE
Remove-Item $Output -Recurse -Force -ErrorAction SilentlyContinue
if ($rc -ge 8) { Write-Warning 'Some files could not be replaced (is SPAR-Manager.exe open from the package folder?). Close it and run this again.' }
$Output = $Final
Write-Host "`nPackage ready: $((Resolve-Path $Output).Path)" -ForegroundColor Green
Write-Host 'Copy this folder to the server and double-click SPAR-Manager.exe there (or run Install-Server.ps1 as Administrator).'
