@echo off
setlocal
cd /d "%~dp0"
if exist "%~dp0NodexProDrive.exe" (
  start "" "%~dp0NodexProDrive.exe"
  exit /b 0
)
echo NodexProDrive.exe is missing. Use the official NodexPro Drive installer.
exit /b 1
