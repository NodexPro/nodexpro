$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root
python -m pip install --quiet pyinstaller
python -m PyInstaller --noconfirm --clean --onefile --windowed --noupx --name NodexProDrive `
  --paths $Root `
  --hidden-import nodexpro_drive `
  --hidden-import nodexpro_drive.api `
  --hidden-import nodexpro_drive.service `
  --hidden-import nodexpro_drive.login_ui `
  --hidden-import nodexpro_drive.policy `
  --hidden-import nodexpro_drive.cfapi_runtime `
  --hidden-import nodexpro_drive.win_install `
  (Join-Path $Root 'nodexpro_drive\__main__.py')
Copy-Item -Force (Join-Path $Root 'dist\NodexProDrive.exe') (Join-Path $Root 'NodexProDrive.exe')
Write-Host "Built $(Join-Path $Root 'NodexProDrive.exe')"
