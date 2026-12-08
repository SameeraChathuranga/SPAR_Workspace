<#
.SYNOPSIS
  Builds the installation package for the SaveMor Partner Portal.
.DESCRIPTION
  Produces <Output>\helpdesk (self-contained: the server needs no .NET installation), Install-Helpdesk.ps1,
  Move-HelpdeskDatabase.ps1, the guides and SaveMor-Helpdesk-Manager.exe. Copy the whole <Output> folder to the server
  and double-click SaveMor-Helpdesk-Manager.exe there. The corporate system has its own package (SPAR Lifecycle\tools\Publish.ps1).
.EXAMPLE
  .\tools\Publish.ps1
#>
param([string]$Output = (Join-Path $PSScriptRoot '..\publish'))
$ErrorActionPreference = 'Stop'
# build in a temporary folder and copy the result into the package folder at the end, so a SaveMor-Helpdesk-Manager.exe
# that is open from the package folder cannot break the build
$Final = [IO.Path]::GetFullPath($Output)
$Output = Join-Path ([IO.Path]::GetTempPath()) ('savemor-package-' + [Guid]::NewGuid().ToString('N'))
$hd = Join-Path $PSScriptRoot '..\src\Spar.Helpdesk\Spar.Helpdesk.csproj'
dotnet publish $hd -c Release -r win-x64 --self-contained true -p:PublishSingleFile=false -o (Join-Path $Output 'helpdesk')
if ($LASTEXITCODE -ne 0) { throw 'dotnet publish of the Partner Portal failed.' }
Remove-Item (Join-Path $Output 'helpdesk\appsettings.Development.json') -ErrorAction SilentlyContinue
Remove-Item (Join-Path $Output 'helpdesk\App_Data') -Recurse -Force -ErrorAction SilentlyContinue # keys and data belong to each server
# the app's version = a fingerprint of its files: a changed package reaches installed apps as "new version ready"
$pub = Join-Path $Output 'helpdesk\wwwroot'; $sha = [Security.Cryptography.SHA256]::Create(); $sum = New-Object Text.StringBuilder
Get-ChildItem $pub -Recurse -File | Sort-Object FullName | ForEach-Object { [void]$sum.Append($_.Name + [BitConverter]::ToString($sha.ComputeHash([IO.File]::ReadAllBytes($_.FullName)))) }
$build = ([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($sum.ToString()))) -replace '-','').Substring(0,12).ToLowerInvariant()
$swFile = Join-Path $pub 'sw.js'; [IO.File]::WriteAllText($swFile, ([IO.File]::ReadAllText($swFile).Replace("const BUILD = 'dev';", "const BUILD = '$build';")), (New-Object Text.UTF8Encoding $false))
Copy-Item (Join-Path $PSScriptRoot 'Install-Helpdesk.ps1') $Output
Copy-Item (Join-Path $PSScriptRoot 'Move-HelpdeskDatabase.ps1') $Output
Copy-Item (Join-Path $PSScriptRoot '..\docs\SaveMor_Partner_Helpdesk_Guide.pdf') $Output -ErrorAction SilentlyContinue
Copy-Item (Join-Path $PSScriptRoot '..\docs\SaveMor_Partner_Helpdesk_Design.pdf') $Output -ErrorAction SilentlyContinue
# SaveMor Partner Portal Manager (clickable app): one self-contained exe in the package
$mgr = Join-Path $PSScriptRoot '..\src\Spar.HelpdeskManager\Spar.HelpdeskManager.csproj'
$mgrOut = Join-Path ([IO.Path]::GetTempPath()) ('savemor-manager-' + [Guid]::NewGuid().ToString('N'))
dotnet publish $mgr -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -p:EnableCompressionInSingleFile=true -o $mgrOut
if ($LASTEXITCODE -ne 0) { throw 'Building SaveMor-Helpdesk-Manager.exe failed.' }
Copy-Item (Join-Path $mgrOut 'SaveMor-Helpdesk-Manager.exe') $Output -Force
Remove-Item $mgrOut -Recurse -Force -ErrorAction SilentlyContinue
# copy into the package folder (files that no longer exist are removed); an open SaveMor-Helpdesk-Manager.exe keeps its old copy
New-Item -ItemType Directory -Force $Final | Out-Null
robocopy $Output $Final /MIR /R:2 /W:2 /NFL /NDL /NJH /NJS /NP | Out-Null
$rc = $LASTEXITCODE
Remove-Item $Output -Recurse -Force -ErrorAction SilentlyContinue
if ($rc -ge 8) { Write-Warning 'Some files could not be replaced (is SaveMor-Helpdesk-Manager.exe open from the package folder?). Close it and run this again.' }
Write-Host "`nPackage ready: $Final" -ForegroundColor Green
Write-Host 'Copy this folder to the server and double-click SaveMor-Helpdesk-Manager.exe there (or run Install-Helpdesk.ps1 as Administrator).'
