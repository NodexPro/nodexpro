$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Exe = Join-Path $Root 'NodexProDrive.exe'
if (-not (Test-Path $Exe)) {
  throw 'NodexProDrive.exe is missing. Run build_windows_exe.ps1 first.'
}
$OutDir = Join-Path $Root 'artifacts'
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$Stage = Join-Path $OutDir 'NodexProDrive'
if (Test-Path $Stage) { Remove-Item -Recurse -Force $Stage }
New-Item -ItemType Directory -Force -Path $Stage | Out-Null
Copy-Item -Force $Exe (Join-Path $Stage 'NodexProDrive.exe')
Copy-Item -Force (Join-Path $Root 'install.cmd') (Join-Path $Stage 'install.cmd')
Copy-Item -Force (Join-Path $Root 'install.ps1') (Join-Path $Stage 'install.ps1')
Copy-Item -Force (Join-Path $Root 'uninstall.ps1') (Join-Path $Stage 'uninstall.ps1')
Copy-Item -Force (Join-Path $Root 'README.md') (Join-Path $Stage 'README.md')
$Zip = Join-Path $OutDir 'NodexProDriveSetup.zip'
if (Test-Path $Zip) { Remove-Item -Force $Zip }
Compress-Archive -Path (Join-Path $Stage '*') -DestinationPath $Zip -CompressionLevel Optimal
$Hash = (Get-FileHash -Algorithm SHA256 $Zip).Hash.ToLowerInvariant()
$ExeHash = (Get-FileHash -Algorithm SHA256 $Exe).Hash.ToLowerInvariant()
@(
  "$Hash  NodexProDriveSetup.zip"
  "$ExeHash  NodexProDrive.exe"
) | Set-Content -Encoding ascii (Join-Path $OutDir 'SHA256SUMS.txt')
Write-Host "ZIP_SHA256=$Hash"
Write-Host "EXE_SHA256=$ExeHash"
Write-Host "ZIP=$Zip"
