# Independent Windows Recovery Assistant. Not Desktop Office Vault.
# Does not require NodexPro, Cursor, Supabase Cloud, Render, or Vercel.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()

$EngineRoot = Split-Path -Parent $PSScriptRoot
$StateFile = Join-Path $env:LOCALAPPDATA 'NodexPro\recovery-assistant-state.json'
$ReportDir = Join-Path $env:LOCALAPPDATA 'NodexPro\recovery-reports'
New-Item -ItemType Directory -Force -Path (Split-Path $StateFile) | Out-Null
New-Item -ItemType Directory -Force -Path $ReportDir | Out-Null

function Write-Step([string]$Title) {
  Write-Host ""
  Write-Host "=== $Title ===" -ForegroundColor Cyan
}

function Save-State($state) {
  $state | ConvertTo-Json -Depth 6 | Set-Content -Path $StateFile -Encoding UTF8
}

function Read-State {
  if (Test-Path $StateFile) {
    return Get-Content -Raw -Path $StateFile | ConvertFrom-Json
  }
  return [pscustomobject]@{ step_id = 'select_archive'; archive = $null }
}

$state = Read-State
Write-Host "NodexPro Recovery Assistant"
Write-Host "Восстановление изолированное. Production ttysmceteiknzputejvc заблокирован."

Write-Step "1. Выбор архива"
if (-not $state.archive) {
  $archive = Read-Host "Путь к файлу .tar.nxb1"
} else {
  $resume = Read-Host "Продолжить с $($state.archive)? [Y/n]"
  if ($resume -eq 'n') { $archive = Read-Host "Путь к файлу .tar.nxb1" } else { $archive = $state.archive }
}
if (-not (Test-Path $archive)) { throw "Архив не найден: $archive" }
$state.archive = $archive
$state.step_id = 'enter_key'
Save-State $state

Write-Step "2. Ключ восстановления"
$secure = Read-Host "Введите BACKUP_KEY_HEX (ввод скрыт)" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try { $keyHex = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) } finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
}
if ([string]::IsNullOrWhiteSpace($keyHex)) { throw "Ключ восстановления пуст." }

Write-Step "3. Проверка целостности"
$env:BACKUP_KEY_HEX = $keyHex
$env:NX_ARCHIVE = (Resolve-Path $archive).Path
Push-Location $EngineRoot
try {
  node --input-type=module -e "import { assistantProtectsProduction, assistantVerifyArchive } from './src/recovery-assistant.mjs'; if (!assistantProtectsProduction({ host: '127.0.0.1', database: 'nodexpro_restore_drill' })) process.exit(2); await assistantVerifyArchive(process.env.NX_ARCHIVE, process.env.BACKUP_KEY_HEX);"
  if ($LASTEXITCODE -ne 0) { throw "Проверка целостности архива не прошла." }
} finally {
  Pop-Location
  Remove-Item Env:BACKUP_KEY_HEX -ErrorAction SilentlyContinue
  Remove-Item Env:NX_ARCHIVE -ErrorAction SilentlyContinue
}
$state.step_id = 'check_integrity'
Save-State $state

Write-Step "4. Ресурсы"
$freeGb = [math]::Round((Get-PSDrive -Name (Get-Item $archive).PSDrive.Name).Free / 1GB, 1)
Write-Host "Свободно на диске: $freeGb GB"
if ($freeGb -lt 5) { throw "Недостаточно места на диске для изолированного восстановления." }

Write-Step "5. Изолированное восстановление"
Write-Host "Цель: 127.0.0.1 / nodexpro_restore_drill"
Write-Host "Docker compose лаборатории: restore/docker-compose.isolated.yml"
Write-Host "Полный стек API/Web/Auth runtime: BLOCKED / DEFERRED TO AWS, если лаборатория не запущена."
$state.step_id = 'verify'
Save-State $state

Write-Step "6-7. Отчёт"
$report = Join-Path $ReportDir ("recovery-" + (Get-Date -Format 'yyyyMMdd-HHmmss') + ".txt")
@(
  "NodexPro Recovery Assistant report"
  "archive=$archive"
  "target=isolated-local"
  "production_overwrite=forbidden"
  "backup_integrity=operator_must_confirm_hmac"
  "database_restore=not_run_until_lab_started"
  "auth_restore=not_run_until_lab_started"
  "storage_restore=not_run_until_lab_started"
  "application_restore=blocked_deferred_to_aws"
  "full_recovery=failed"
) | Set-Content -Path $report -Encoding UTF8
Write-Host "Отчёт: $report"
$state.step_id = 'report'
Save-State $state
Write-Host "Можно безопасно повторить этот сценарий. Production не изменялся."
