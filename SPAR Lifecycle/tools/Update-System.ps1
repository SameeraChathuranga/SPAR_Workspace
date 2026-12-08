<#
.SYNOPSIS
  One-step update when a new version of the SPAR prototype HTML is received. No coding needed.
.DESCRIPTION
  1. asks for the new prototype .html file
  2. connects it to the server (Apply-ServerPatch.ps1) and refreshes the server's write rules
  3. builds the installation package (Publish.ps1)
  4. if this computer runs the SparLifecycle service, offers to install the update here
  Start it by double-clicking Update-System.bat in the SPAR folder.
#>
param([string]$Source = '')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
function Say([string]$t, [string]$c = 'Cyan') { Write-Host "`n== $t" -ForegroundColor $c }
function Box([string]$text, [string]$title, [string]$buttons = 'OK', [string]$icon = 'Information') {
  return [Windows.Forms.MessageBox]::Show($text, $title, $buttons, $icon)
}

try {
  if (-not $Source) {
    $dlg = New-Object Windows.Forms.OpenFileDialog
    $dlg.Title = 'Choose the NEW SPAR prototype file (.html)'
    $dlg.Filter = 'SPAR prototype (*.html)|*.html'
    $dlg.InitialDirectory = [Environment]::GetFolderPath('UserProfile') + '\Downloads'
    if ($dlg.ShowDialog() -ne 'OK') { Write-Host 'Cancelled.'; exit 0 }
    $Source = $dlg.FileName
  }
  if (-not (Get-Command dotnet -ErrorAction SilentlyContinue)) { throw 'The .NET SDK is not installed on this computer. Run the update on the development PC.' }

  $root = Resolve-Path (Join-Path $PSScriptRoot '..')
  $index = Join-Path $root 'src\Spar.Lifecycle\wwwroot\index.html'
  $keep = Join-Path $root ('src\Spar.Lifecycle\wwwroot\index.previous.html')

  Say "Connecting the new version to the server: $(Split-Path $Source -Leaf)"
  Copy-Item $index $keep -Force                              # previous version, for rolling back
  try { & (Join-Path $PSScriptRoot 'Apply-ServerPatch.ps1') -Source $Source }
  catch { Copy-Item $keep $index -Force; throw "The new file could not be connected: $($_.Exception.Message)`nThe previous version was kept. Send this message to the developer." }

  Say 'Building the installation package'
  & (Join-Path $PSScriptRoot 'Publish.ps1') | Out-Host
  $pkg = Join-Path $root 'publish'

  Say 'Update package ready' 'Green'
  Write-Host "Package: $pkg"
  $svc = Get-Service -Name SparLifecycle -ErrorAction SilentlyContinue
  if ($svc) {
    $a = Box "The update package is ready.`n`nThis computer runs the SPAR Lifecycle service. Install the update here now?`n(Users will be paused for about a minute. Windows will ask for administrator permission.)" 'SPAR update' 'YesNo' 'Question'
    if ($a -eq 'Yes') {
      Start-Process powershell -Verb RunAs -Wait -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-NoExit', '-File', (Join-Path $pkg 'Install-Server.ps1'))
      Box 'The update was installed. Ask users to refresh their browser (F5). A data administrator should sign in first.' 'SPAR update' | Out-Null
      exit 0
    }
  }
  Box "The update package is ready in:`n$pkg`n`nNext:`n1. Copy the whole 'publish' folder to the server.`n2. On the server, right-click PowerShell > Run as administrator.`n3. Run:  .\Install-Server.ps1   (no options - settings and data are kept)`n4. A data administrator signs in first, then users refresh (F5)." 'SPAR update' | Out-Null
  Start-Process explorer.exe $pkg
}
catch {
  Write-Host $_.Exception.Message -ForegroundColor Red
  Box $_.Exception.Message 'SPAR update failed' 'OK' 'Error' | Out-Null
  exit 1
}
