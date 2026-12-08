@echo off
rem Double-click to apply a new version of the SPAR prototype HTML to the server edition.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\Update-System.ps1"
pause
