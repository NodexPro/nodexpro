$ErrorActionPreference = 'Continue'
$Run = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
Remove-ItemProperty -Path $Run -Name 'NodexProDrive' -ErrorAction SilentlyContinue
$App = Join-Path $env:LOCALAPPDATA 'NodexPro\Drive'
$Target = Join-Path $App 'app'
if (Test-Path $Target) {
  $env:PYTHONPATH = $Target
  python -m nodexpro_drive uninstall 2>$null
}
if (Test-Path $App) {
  Remove-Item -Recurse -Force $App -ErrorAction SilentlyContinue
}
$Files = Join-Path $env:USERPROFILE 'NodexPro Drive'
if (Test-Path $Files) { Remove-Item -Recurse -Force $Files -ErrorAction SilentlyContinue }
Write-Host 'NodexPro Drive removed for this user.'
