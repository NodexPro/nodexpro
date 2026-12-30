# NodexPro Drive — one-time per-user install. No admin. Autostart with Windows.
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$ExeName = 'NodexProDrive.exe'
$SourceExe = Join-Path $Root $ExeName
if (-not (Test-Path $SourceExe)) {
  throw 'NodexProDrive.exe is missing. Use the official NodexPro Drive installer.'
}

$Target = Join-Path $env:LOCALAPPDATA 'NodexPro\Drive\app'
New-Item -ItemType Directory -Force -Path $Target | Out-Null
Copy-Item -Force $SourceExe (Join-Path $Target $ExeName)
$Uninstall = Join-Path $Root 'uninstall.ps1'
if (Test-Path $Uninstall) {
  Copy-Item -Force $Uninstall (Join-Path $Target 'uninstall.ps1')
}

$Exe = Join-Path $Target $ExeName
$Start = "`"$Exe`" start"
$Run = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
New-ItemProperty -Path $Run -Name 'NodexProDrive' -Value $Start -PropertyType String -Force | Out-Null
Start-Process -FilePath $Exe -ArgumentList 'start'
Write-Host 'NodexPro Drive is installed and starting. Sign in once. It will start with Windows from now on.'
