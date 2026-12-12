<#
.SYNOPSIS
  Builds the SPAR Workplace installation package (PostgreSQL edition).
.DESCRIPTION
  Produces, in <Output> (default ..\publish-workplace – kept apart from the old SQL Server package in ..\publish):
    windows\app            self-contained win-x64 server (no .NET installation needed) + Install-Server.ps1, Recover-Admin.ps1 and SPAR-Workplace-Manager.exe
    linux\app              framework-dependent server (needs the .NET 9 ASP.NET Core runtime) + deploy\linux (systemd)
    docker                 docker-compose.yml and .env.example (the image is built from the source: src\Spar.Workplace)
  Database: PostgreSQL 17, database SPARWorkplaceDB.
.EXAMPLE
  .\tools\Publish.ps1
#>
param([string]$Output = (Join-Path $PSScriptRoot '..\publish-workplace'))
$ErrorActionPreference = 'Stop'
# build in a temporary folder and copy the result into the package folder at the end, so a SPAR-Workplace-Manager.exe that is open
# from the package folder cannot break the build
$Final = [IO.Path]::GetFullPath($Output)
$Output = Join-Path ([IO.Path]::GetTempPath()) ('spar-workplace-package-' + [Guid]::NewGuid().ToString('N'))
$root = Join-Path $PSScriptRoot '..'
$proj = Join-Path $root 'src\Spar.Workplace\Spar.Workplace.csproj'
$win = Join-Path $Output 'windows'; $lin = Join-Path $Output 'linux'; $dock = Join-Path $Output 'docker'

function Publish-App($rid, $selfContained, $dest) {
  dotnet publish $proj -c Release -r $rid --self-contained $selfContained -p:PublishSingleFile=false -o $dest
  if ($LASTEXITCODE -ne 0) { throw "dotnet publish ($rid) failed." }
  Remove-Item (Join-Path $dest 'appsettings.Development.json') -ErrorAction SilentlyContinue
  Remove-Item (Join-Path $dest 'App_Data') -Recurse -Force -ErrorAction SilentlyContinue   # keys and data belong to each server
}

# ---- Windows Server
Publish-App 'win-x64' 'true' (Join-Path $win 'app')
Copy-Item (Join-Path $PSScriptRoot 'Install-Server.ps1') $win
Copy-Item (Join-Path $PSScriptRoot 'Recover-Admin.ps1') $win
# SPAR Workplace Server Manager for PostgreSQL (src\Spar.WorkplaceManager): one self-contained exe in the windows folder.
# (src\Spar.Manager = SPAR-Manager.exe still manages the SQL Server edition that runs live today and is not part of this package.)
$mgr = Join-Path $root 'src\Spar.WorkplaceManager\Spar.WorkplaceManager.csproj'
$mgrOut = Join-Path ([IO.Path]::GetTempPath()) ('spar-wpmanager-' + [Guid]::NewGuid().ToString('N'))
dotnet publish $mgr -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -p:EnableCompressionInSingleFile=true -o $mgrOut
if ($LASTEXITCODE -ne 0) { throw 'Building SPAR-Workplace-Manager.exe failed.' }
Copy-Item (Join-Path $mgrOut 'SPAR-Workplace-Manager.exe') $win -Force
Remove-Item $mgrOut -Recurse -Force -ErrorAction SilentlyContinue

# ---- Linux server (systemd)
Publish-App 'linux-x64' 'false' (Join-Path $lin 'app')
New-Item -ItemType Directory -Force (Join-Path $lin 'deploy\linux') | Out-Null
Copy-Item (Join-Path $root 'deploy\linux\*') (Join-Path $lin 'deploy\linux')

# ---- Docker
New-Item -ItemType Directory -Force $dock | Out-Null
Copy-Item (Join-Path $root 'deploy\docker-compose.yml'), (Join-Path $root 'deploy\.env.example') $dock
Copy-Item (Join-Path $root 'deploy\README.md') $Output -ErrorAction SilentlyContinue

# ---- documents
$journeys = Join-Path $Output 'User journeys'; New-Item -ItemType Directory -Force $journeys | Out-Null
Copy-Item (Join-Path $root 'docs\user-journeys\*.pdf') $journeys -ErrorAction SilentlyContinue
Copy-Item (Join-Path $root 'docs\test-cases\SPAR_Test_Case_Scenarios.pdf') $Output -ErrorAction SilentlyContinue
$guides = Join-Path $Output 'docs'; New-Item -ItemType Directory -Force $guides | Out-Null
foreach ($g in 'installation-guide\SPAR_Installation_Guide.pdf', 'update-guide\SPAR_Update_Guide.pdf', 'update-guide\SPAR_Update_Guide.html', 'GO-LIVE-GUIDE.md') {
  Copy-Item (Join-Path $root ('docs\' + $g)) $guides -ErrorAction SilentlyContinue
}

# copy into the package folder (files that no longer exist are removed); an open SPAR-Workplace-Manager.exe keeps its old copy
New-Item -ItemType Directory -Force $Final | Out-Null
robocopy $Output $Final /MIR /R:2 /W:2 /NFL /NDL /NJH /NJS /NP | Out-Null
$rc = $LASTEXITCODE
Remove-Item $Output -Recurse -Force -ErrorAction SilentlyContinue
if ($rc -ge 8) { Write-Warning 'Some files could not be replaced (is SPAR-Workplace-Manager.exe open from the package folder?). Close it and run this again.' }
Write-Host "`nPackage ready: $Final" -ForegroundColor Green
Write-Host 'Windows: windows\SPAR-Workplace-Manager.exe or windows\Install-Server.ps1 (as Administrator).  Linux: sudo linux/deploy/linux/install.sh.  Docker: docker\docker-compose.yml.'
