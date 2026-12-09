export const OWNER_BACKUP_COMMANDS = [
  'backup.create',
  'backup.verify',
  'backup.sync_ssd',
  'backup.set_schedule',
  'backup.register_engine',
] as const;

export type OwnerBackupCommand = (typeof OWNER_BACKUP_COMMANDS)[number];
export type BackupRunStatus = 'COMPLETE' | 'PARTIAL' | 'FAILED';
export type BackupTone = 'ok' | 'warning' | 'error' | 'unknown';
export type BackupSsdStatus = 'COPIED' | 'ABSENT' | 'PARTIAL' | 'FAILED';
export type BackupIntegrityStatus = 'verified' | 'failed' | 'unknown';

export const OPEN_RESTORE_LIMITATIONS = [
  {
    code: 'restore_not_proven_on_production',
    label: 'Full production restore has not been proven. Isolated local restore only.',
  },
  {
    code: 'no_pitr',
    label: 'Supabase Free Plan has no PITR.',
  },
  {
    code: 'role_dump_needs_docker',
    label: 'Role-only dump is skipped without Docker. GRANTs remain in schema SQL.',
  },
  {
    code: 'missing_jwt_and_db_password',
    label: 'JWT secret and postgres password are not in the encrypted envelope.',
  },
  {
    code: 'previous_client_data_key',
    label: 'Some client AES-GCM secrets need CLIENT_DATA_ENCRYPTION_KEY_PREVIOUS.',
  },
  {
    code: 'supabase_extensions',
    label: 'Isolated PostgreSQL restores fewer functions than hosted Supabase.',
  },
] as const;

export function isOwnerBackupCommand(command: string): command is OwnerBackupCommand {
  return (OWNER_BACKUP_COMMANDS as readonly string[]).includes(command);
}

export function isAgentJobCommand(command: string): boolean {
  return command === 'backup.create' || command === 'backup.verify' || command === 'backup.sync_ssd' || command === 'backup.set_schedule';
}

export function backupToneForRunStatus(status: string | null | undefined): BackupTone {
  if (status === 'COMPLETE') return 'ok';
  if (status === 'PARTIAL') return 'warning';
  if (status === 'FAILED') return 'error';
  return 'unknown';
}

export function backupToneForSsd(status: string | null | undefined): BackupTone {
  if (status === 'COPIED') return 'ok';
  if (status === 'ABSENT' || status === 'PARTIAL') return 'warning';
  if (status === 'FAILED') return 'error';
  return 'unknown';
}

export function backupToneForIntegrity(status: string | null | undefined): BackupTone {
  if (status === 'verified') return 'ok';
  if (status === 'unknown') return 'unknown';
  if (status === 'failed') return 'error';
  return 'unknown';
}

export function backupToneForEngine(input: { available: boolean; lastSeenAt: string | null }): BackupTone {
  if (input.available) return 'ok';
  if (input.lastSeenAt) return 'warning';
  return 'unknown';
}

export function isBackupEngineFresh(lastSeenAt: string | null | undefined, nowMs: number, maxAgeMs = 120_000): boolean {
  if (!lastSeenAt) return false;
  const seen = Date.parse(lastSeenAt);
  if (!Number.isFinite(seen)) return false;
  return nowMs - seen <= maxAgeMs;
}

export function isBackupTimestampFresh(timestampUnix: number, nowMs: number, maxSkewMs = 120_000): boolean {
  if (!Number.isFinite(timestampUnix) || timestampUnix <= 0) return false;
  const tsMs = timestampUnix < 1e12 ? timestampUnix * 1000 : timestampUnix;
  return Math.abs(nowMs - tsMs) <= maxSkewMs;
}

export function isBackupNonceReplay(input: {
  nonce: string;
  lastNonce: string | null | undefined;
  lastNonceAt: string | null | undefined;
  timestampUnix: number;
}): boolean {
  const nonce = String(input.nonce ?? '').trim();
  if (!nonce) return true;
  if (nonce === String(input.lastNonce ?? '')) return true;
  return false;
}

export function parseDailyAt(value: unknown): string | null {
  const raw = String(value ?? '').trim();
  const match = raw.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (!match) return null;
  return `${match[1]}:${match[2]}`;
}

export function nextDailyRunIso(input: { dailyAt: string; timezoneOffsetMinutes: number; now: Date }): string {
  const parsed = parseDailyAt(input.dailyAt) ?? '02:30';
  const [hour, minute] = parsed.split(':').map((part) => Number(part));
  const localMs = input.now.getTime() + input.timezoneOffsetMinutes * 60_000;
  const local = new Date(localMs);
  const nextLocal = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), hour, minute, 0, 0));
  if (nextLocal.getTime() <= localMs) nextLocal.setUTCDate(nextLocal.getUTCDate() + 1);
  return new Date(nextLocal.getTime() - input.timezoneOffsetMinutes * 60_000).toISOString();
}

export function restoreReadinessFromLimitations(limitations: readonly { code: string }[]): {
  code: 'unproven' | 'limited';
  tone: BackupTone;
  label: string;
} {
  if (limitations.length === 0) {
    return { code: 'unproven', tone: 'warning', label: 'Archive complete does not mean full restore is proven.' };
  }
  return {
    code: 'limited',
    tone: 'warning',
    label: 'Archive complete does not mean full restore is proven. Open limitations remain.',
  };
}

const SECRET_KEY = /password|secret|token|backup\.key|service_role|apikey|authorization/i;
const SECRET_VALUE = /eyJ[A-Za-z0-9_-]{20,}|sb_secret_|sb_publishable_/i;

export function sanitizeBackupReport(input: Record<string, unknown> | null | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!input || typeof input !== 'object') return out;
  for (const [key, value] of Object.entries(input)) {
    if (SECRET_KEY.test(key)) continue;
    if (typeof value === 'string' && SECRET_VALUE.test(value)) continue;
    if (typeof value === 'string' && /backup\.key/i.test(value)) continue;
    if (key === 'components' && value && typeof value === 'object' && !Array.isArray(value)) {
      out.components = value;
      continue;
    }
    if (key === 'warnings' && Array.isArray(value)) {
      out.warnings = value.map((row) => String(row)).filter((row) => !SECRET_VALUE.test(row)).slice(0, 20);
      continue;
    }
    if (['status', 'ssd_status', 'integrity_status', 'archive_name', 'kit_name', 'archive_sha256', 'kit_sha256'].includes(key)) {
      out[key] = typeof value === 'string' ? value.slice(0, 128) : value;
      continue;
    }
    if (['duration_sec', 'archive_bytes', 'kit_bytes', 'storage_file_count'].includes(key)) {
      const n = Number(value);
      if (Number.isFinite(n) && n >= 0) out[key] = Math.trunc(n);
      continue;
    }
    if (['started_at', 'finished_at', 'ssd_synced_at'].includes(key) && typeof value === 'string') {
      out[key] = value.slice(0, 40);
    }
  }
  return out;
}

export function allowedActionsForBackup(input: {
  engineAvailable: boolean;
  schemaReady: boolean;
  pendingJob: boolean;
}): Array<{ action_key: OwnerBackupCommand; label: string; enabled: boolean; disabled_reason: string | null }> {
  const engineOk = input.engineAvailable && input.schemaReady;
  const busy = input.pendingJob;
  const offline = !input.engineAvailable ? 'Backup Engine is not available on the owner PC.' : null;
  const schema = !input.schemaReady ? 'Backup Recovery schema is not applied.' : null;
  const pending = busy ? 'A backup job is already in progress.' : null;
  const block = schema ?? offline;
  return [
    { action_key: 'backup.create', label: 'Create backup now', enabled: engineOk && !busy, disabled_reason: block ?? pending },
    { action_key: 'backup.verify', label: 'Verify archive integrity', enabled: engineOk && !busy, disabled_reason: block ?? pending },
    { action_key: 'backup.sync_ssd', label: 'Sync archives to SSD', enabled: engineOk && !busy, disabled_reason: block ?? pending },
    { action_key: 'backup.set_schedule', label: 'Save schedule', enabled: Boolean(input.schemaReady), disabled_reason: schema },
    { action_key: 'backup.register_engine', label: 'Register this computer', enabled: Boolean(input.schemaReady), disabled_reason: schema },
  ];
}
