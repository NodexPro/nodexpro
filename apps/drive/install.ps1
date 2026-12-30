# NodexPro Drive — one-time per-user install. No admin. Autostart with Windows.
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Target = Join-Path $env:LOCALAPPDATA 'NodexPro\Drive\app'
New-Item -ItemType Directory -Force -Path $Target | Out-Null
Copy-Item -Recurse -Force (Join-Path $Root '*') $Target

$PythonCmd = Get-Command pythonw -ErrorAction SilentlyContinue
if (-not $PythonCmd) { $PythonCmd = Get-Command python -ErrorAction SilentlyContinue }
if (-not $PythonCmd) { throw 'Python is required for this test installer.' }
$Python = $PythonCmd.Source

$Start = "cmd /c `"cd /d `"$Target`" && set PYTHONPATH=$Target&& `"$Python`" -m nodexpro_drive start`""
$Run = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
New-ItemProperty -Path $Run -Name 'NodexProDrive' -Value $Start -PropertyType String -Force | Out-Null

$env:PYTHONPATH = $Target
Start-Process -FilePath $Python -WorkingDirectory $Target -ArgumentList '-m','nodexpro_drive','start'
Write-Host 'NodexPro Drive is installed and starting. Sign in in the window if asked. It will start with Windows from now on.'
