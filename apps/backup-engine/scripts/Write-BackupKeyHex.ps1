# Writes BACKUP_KEY_HEX to a local file next to backup.key. Never prints the hex.
$ErrorActionPreference = 'Stop'
$keys = Join-Path $env:LOCALAPPDATA 'NodexPro\keys'
$keyFile = Join-Path $keys 'backup.key'
$outFile = Join-Path $keys 'backup.key.hex'
if (-not (Test-Path -LiteralPath $keyFile)) { throw 'backup.key not found' }
$bytes = [System.IO.File]::ReadAllBytes($keyFile)
if ($bytes.Length -ne 32) { throw 'backup.key must be 32 bytes' }
$hex = [System.BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
[System.IO.File]::WriteAllText($outFile, $hex)
Write-Output "WROTE=$outFile"
Write-Output 'Paste that file contents into Render Cron env BACKUP_KEY_HEX. Do not paste it into chat or Git.'
