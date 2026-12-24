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

export const CLOUD_BACKUP_ENGINE_LABEL = 'render-cron-frankfurt';
export const BACKUP_RETENTION_DAYS = 30;
export const BACKUP_AUTO_DELETE_ENABLED = false;
export const BACKUP_AUTO_ATTEMPTS_MAX = 3;
export const BACKUP_CLAIM_STALE_MS = 4 * 60 * 60 * 1000;
export const BACKUP_CRON_SCHEDULE = '30 0 * * *';
export const RENDER_CRON_MIN_USD = 1;
export const R2_FREE_GB = 10;
export const R2_STORAGE_USD_PER_GB = 0.015;
export const RENDER_HOBBY_BANDWIDTH_GB = 5;
export const RENDER_BANDWIDTH_USD_PER_GB = 0.15;
export const RENDER_CRON_1C2G_USD_PER_MIN = 0.00058;

export const RENDER_CRON_API_KEY_POLICY = {
  list_runs: 'Services Read on the existing workspace only',
  trigger_run: 'POST /v1/cron-jobs/{id}/runs requires Services Read & write and cancels any active run — do not call it while a run is pending',
  never_grant: ['environment variables', 'postgres', 'all resources'],
  preferred: 'leave BACKUP_RENDER_API_KEY unset; Owner queues jobs and the Cron poll claims them',
} as const;

export function isCloudBackupEngineLabel(label: string | null | undefined): boolean {
  return String(label ?? '').startsWith('render-cron');
}

export function isBackupEngineReadyForCommands(input: {
  registered: boolean;
  hostLabel: string | null | undefined;
  lastSeenAt: string | null | undefined;
  nowMs: number;
}): boolean {
  if (!input.registered) return false;
  if (isCloudBackupEngineLabel(input.hostLabel)) return true;
  return isBackupEngineFresh(input.lastSeenAt, input.nowMs);
}

export function decideRenderCronTrigger(input: { activeRun: boolean; wantImmediate: boolean }): 'queue_only' | 'trigger' {
  if (input.activeRun) return 'queue_only';
  if (input.wantImmediate) return 'trigger';
  return 'queue_only';
}

export function isBackupMissed(input: { lastCompleteAt: string | null | undefined; nowMs: number; maxAgeMs?: number }): boolean {
  const maxAgeMs = input.maxAgeMs ?? 36 * 60 * 60 * 1000;
  if (!input.lastCompleteAt) return false;
  const last = Date.parse(input.lastCompleteAt);
  if (!Number.isFinite(last)) return false;
  return input.nowMs - last > maxAgeMs;
}

export function backupCalendarDate(now: Date, timezoneOffsetMinutes = 120): string {
  const localMs = now.getTime() + timezoneOffsetMinutes * 60_000;
  const local = new Date(localMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}`;
}

export function backupDayStartIso(now: Date, timezoneOffsetMinutes = 120): string {
  const localMs = now.getTime() + timezoneOffsetMinutes * 60_000;
  const local = new Date(localMs);
  const startLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), 0, 0, 0, 0);
  return new Date(startLocal - timezoneOffsetMinutes * 60_000).toISOString();
}

export function isDailyWindowOpen(input: {
  dailyAt: string | null | undefined;
  timezoneOffsetMinutes?: number;
  now: Date;
}): boolean {
  const dailyAt = parseDailyAt(input.dailyAt) ?? '02:30';
  const [hour, minute] = dailyAt.split(':').map((part) => Number(part));
  const offsetMin = Number(input.timezoneOffsetMinutes ?? 120);
  const localMs = input.now.getTime() + offsetMin * 60_000;
  const local = new Date(localMs);
  const windowStart = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), hour, minute, 0, 0);
  return localMs >= windowStart;
}

export const BACKUP_MISSED_WINDOW_ERROR = 'MISSED_BACKUP_WINDOW';

export type BackupHistoryRow = {
  id?: unknown;
  job_id?: unknown;
  started_at?: unknown;
  finished_at?: unknown;
  duration_sec?: unknown;
  status?: unknown;
  integrity_status?: unknown;
  ssd_status?: unknown;
  ssd_synced_at?: unknown;
  archive_name?: unknown;
  archive_bytes?: unknown;
  storage_file_count?: unknown;
  error_text?: unknown;
  components?: unknown;
};

function backupRowComponents(row: BackupHistoryRow | null | undefined): Record<string, unknown> {
  return row?.components && typeof row.components === 'object' && !Array.isArray(row.components)
    ? (row.components as Record<string, unknown>)
    : {};
}

export function isBackupSystemNotice(row: {
  error_text?: unknown;
  components?: unknown;
  trigger?: unknown;
}): boolean {
  if (String(row.error_text ?? '') === BACKUP_MISSED_WINDOW_ERROR) return true;
  const trigger = String(row.trigger ?? backupRowComponents(row).trigger ?? '');
  return trigger === 'notice';
}

export function isBackupArchiveAttempt(row: {
  error_text?: unknown;
  components?: unknown;
  trigger?: unknown;
}): boolean {
  return !isBackupSystemNotice(row);
}

export function isAutomaticBackupRun(row: {
  trigger?: string | null;
  job_id?: string | null;
  error_text?: string | null;
  components?: unknown;
}): boolean {
  if (isBackupSystemNotice(row)) return false;
  const trigger = String(row.trigger ?? backupRowComponents(row).trigger ?? '');
  if (trigger === 'manual' || trigger === 'notice') return false;
  if (trigger === 'automatic') return true;
  return !row.job_id;
}

export function backupComponentView(value: unknown): { ok: boolean; tone: BackupTone; label: string } {
  if (value === true) return { ok: true, tone: 'ok', label: 'ok' };
  if (value === false) return { ok: false, tone: 'error', label: 'not ok' };
  return { ok: false, tone: 'unknown', label: 'unavailable' };
}

export function backupComponentsFromCompleteRun(
  components: Record<string, unknown> | null | undefined,
): Record<string, { ok: boolean; tone: BackupTone; label: string }> {
  const source = components && typeof components === 'object' ? components : {};
  return {
    postgres: backupComponentView(source.postgres),
    auth: backupComponentView(source.auth),
    storage: backupComponentView(source.storage_files ?? source.storage_schema),
    git: backupComponentView(source.git_bundle),
    config: backupComponentView(source.secrets_envelope ?? source.config),
    secrets: backupComponentView(source.secrets_envelope),
  };
}

export function emptyBackupComponents(): Record<string, { ok: boolean; tone: BackupTone; label: string }> {
  return backupComponentsFromCompleteRun(null);
}

function backupRunAt(row: BackupHistoryRow | null | undefined): string | null {
  if (!row) return null;
  const finished = String(row.finished_at ?? '').trim();
  if (finished) return finished;
  const started = String(row.started_at ?? '').trim();
  return started || null;
}

export type OwnerBackupPresentation = {
  last_complete: BackupHistoryRow | null;
  last_attempt: BackupHistoryRow | null;
  missed_notice: BackupHistoryRow | null;
  overall: { status: string; tone: BackupTone; label: string };
  last_success_label: string;
  last_attempt_label: string;
  missed: { missed: boolean; tone: BackupTone; label: string; at: string | null };
};

export function presentOwnerBackupStatus(input: {
  history: BackupHistoryRow[];
  nowMs: number;
}): OwnerBackupPresentation {
  const lastComplete = input.history.find((row) => isBackupArchiveAttempt(row) && String(row.status) === 'COMPLETE') ?? null;
  const lastAttempt = input.history.find((row) => isBackupArchiveAttempt(row)) ?? null;
  const missedNotice = input.history.find((row) => isBackupSystemNotice(row)) ?? null;
  const completeAt = backupRunAt(lastComplete);
  const staleMissed = isBackupMissed({ lastCompleteAt: completeAt, nowMs: input.nowMs });
  const noticeAt = backupRunAt(missedNotice);
  const noticeAfterComplete =
    missedNotice != null &&
    (!lastComplete || String(missedNotice.started_at ?? '') > String(lastComplete.finished_at ?? lastComplete.started_at ?? ''));
  const currentNotice = noticeAfterComplete ? missedNotice : null;
  const missedPresent = Boolean(currentNotice) || staleMissed;
  const missed: OwnerBackupPresentation['missed'] = missedPresent
    ? {
        missed: true,
        tone: 'warning',
        at: currentNotice ? noticeAt : null,
        label: currentNotice
          ? `Scheduled backup window notice at ${noticeAt ?? 'unknown'} (not an archive result).`
          : 'Scheduled backup window was missed.',
      }
    : { missed: false, tone: 'ok', at: null, label: 'No missed backup window notice.' };

  const lastSuccessLabel = lastComplete
    ? `Complete archive at ${completeAt ?? 'unknown'}.`
    : 'No complete archive recorded.';
  const attemptAt = backupRunAt(lastAttempt);
  const attemptStatus = lastAttempt ? String(lastAttempt.status ?? 'unknown') : null;
  const lastAttemptLabel = lastAttempt
    ? `Last archive attempt ${attemptStatus} at ${attemptAt ?? 'unknown'}.`
    : 'No archive creation attempt recorded.';

  let overall: OwnerBackupPresentation['overall'];
  if (!lastComplete && !lastAttempt) {
    overall = { status: 'none', tone: 'unknown', label: 'No complete backup archive recorded.' };
  } else if (!lastComplete) {
    overall = {
      status: attemptStatus ?? 'none',
      tone: backupToneForRunStatus(attemptStatus),
      label: `No complete archive. ${lastAttemptLabel}`,
    };
  } else if (lastAttempt && lastAttempt !== lastComplete && String(lastAttempt.status) === 'FAILED') {
    overall = {
      status: 'FAILED',
      tone: 'error',
      label: `Last archive attempt FAILED after complete archive at ${completeAt ?? 'unknown'}.`,
    };
  } else if (lastAttempt && lastAttempt !== lastComplete && String(lastAttempt.status) === 'PARTIAL') {
    overall = {
      status: 'PARTIAL',
      tone: 'warning',
      label: `Last archive attempt PARTIAL. Last complete archive at ${completeAt ?? 'unknown'}.`,
    };
  } else {
    overall = {
      status: 'COMPLETE',
      tone: 'ok',
      label: lastSuccessLabel,
    };
  }

  return {
    last_complete: lastComplete,
    last_attempt: lastAttempt,
    missed_notice: missedNotice,
    overall,
    last_success_label: lastSuccessLabel,
    last_attempt_label: lastAttemptLabel,
    missed,
  };
}

export function automaticIdempotencyKey(now: Date, timezoneOffsetMinutes = 120): string {
  return `backup.create:auto:${backupCalendarDate(now, timezoneOffsetMinutes)}`;
}

export type AutomaticBackupDecision = {
  action: 'enqueue' | 'requeue' | 'claim_existing' | 'skip';
  reason: string;
  attempt: number;
  cycle_closed: boolean;
  notify_exhausted: boolean;
};

export function decideAutomaticBackupCycle(input: {
  dailyAt: string | null | undefined;
  timezoneOffsetMinutes?: number;
  now: Date;
  autoRunsToday: Array<{ status: string }>;
  autoJob: { status: string; claimed_at?: string | null; attempt?: number | null } | null;
  pendingManualCreate: boolean;
  staleMs?: number;
}): AutomaticBackupDecision {
  const max = BACKUP_AUTO_ATTEMPTS_MAX;
  const finished = input.autoRunsToday.filter((row) => ['COMPLETE', 'PARTIAL', 'FAILED'].includes(String(row.status)));
  const jobAttempt = Number(input.autoJob?.attempt ?? 0);
  const attempts = Math.max(finished.length, jobAttempt, 0);
  const closed: AutomaticBackupDecision = {
    action: 'skip',
    reason: 'cycle_closed',
    attempt: Math.max(attempts, 1),
    cycle_closed: true,
    notify_exhausted: false,
  };

  if (finished.length > 0) return { ...closed, attempt: finished.length };
  if (input.pendingManualCreate) {
    return { action: 'skip', reason: 'manual_pending', attempt: attempts, cycle_closed: false, notify_exhausted: false };
  }

  const job = input.autoJob;
  if (job?.status === 'queued') {
    return { action: 'claim_existing', reason: 'queued', attempt: Math.max(jobAttempt, 1), cycle_closed: false, notify_exhausted: false };
  }
  if (job?.status === 'claimed') {
    const claimedAt = Date.parse(String(job.claimed_at ?? ''));
    const stale = Number.isFinite(claimedAt) && input.now.getTime() - claimedAt > (input.staleMs ?? BACKUP_CLAIM_STALE_MS);
    if (!stale) {
      return { action: 'skip', reason: 'running', attempt: Math.max(jobAttempt, 1), cycle_closed: false, notify_exhausted: false };
    }
    const nextAttempt = Math.max(jobAttempt, 1) + 1;
    if (nextAttempt > max) {
      return { action: 'skip', reason: 'attempts_exhausted', attempt: max, cycle_closed: true, notify_exhausted: true };
    }
    return { action: 'requeue', reason: 'stale_claimed', attempt: nextAttempt, cycle_closed: false, notify_exhausted: false };
  }
  if (job?.status === 'done' || job?.status === 'failed' || job?.status === 'expired') {
    return { ...closed, reason: 'cycle_closed', attempt: Math.max(attempts, 1) };
  }
  if (attempts >= max) {
    return { action: 'skip', reason: 'attempts_exhausted', attempt: attempts, cycle_closed: true, notify_exhausted: true };
  }
  if (!isDailyWindowOpen(input)) {
    return { action: 'skip', reason: 'window_closed', attempt: attempts, cycle_closed: false, notify_exhausted: false };
  }
  return { action: 'enqueue', reason: 'daily_due', attempt: 1, cycle_closed: false, notify_exhausted: false };
}

export function backupGrowthWarning(input: { gbMonth: number; autoDelete: boolean }): { tone: BackupTone; label: string } {
  const growth = input.autoDelete
    ? ''
    : 'Automatic deletion is off. Each daily logical archive and DR kit stays in R2, so volume grows with retained copies.';
  if (input.gbMonth > R2_FREE_GB) {
    return {
      tone: 'error',
      label: `Projected ${input.gbMonth.toFixed(1)} GB-month exceeds the 10 GB R2 free allowance (then $0.015/GB-month). ${growth} Render Cron is once daily (${BACKUP_CRON_SCHEDULE} UTC) at the $1 floor.`,
    };
  }
  if (input.gbMonth > 8) {
    return {
      tone: 'warning',
      label: `Projected ${input.gbMonth.toFixed(1)} GB-month is approaching the 10 GB R2 free allowance. ${growth} Render Cron is once daily (${BACKUP_CRON_SCHEDULE} UTC) at the $1 floor.`,
    };
  }
  return {
    tone: 'warning',
    label: `${growth} Forecast uses last archive size × ${BACKUP_RETENTION_DAYS} retained days (accumulation, not a rolling delete). Render Cron is once daily (${BACKUP_CRON_SCHEDULE} UTC), not every 30 minutes.`,
  };
}

export function backupStoragePolicy(): {
  keep_days: number;
  auto_delete: boolean;
  store: string;
  extra_copy: string;
  label: string;
} {
  return {
    keep_days: BACKUP_RETENTION_DAYS,
    auto_delete: BACKUP_AUTO_DELETE_ENABLED,
    store: 'cloudflare_r2_eu',
    extra_copy: 'sandisk_on_demand',
    label: 'Keep R2 archives at least 30 days (Bucket Lock). Automatic deletion is off. SANDISK is an extra on-demand copy.',
  };
}

export function backupCostForecast(input: { archiveBytes: number | null | undefined; kitBytes: number | null | undefined }): {
  r2_storage_usd: number;
  render_cron_usd: number;
  render_bandwidth_usd: number;
  total_usd: number;
  gb_month: number;
  label: string;
} {
  const perDay = Math.max(0, Number(input.archiveBytes ?? 0)) + Math.max(0, Number(input.kitBytes ?? 0));
  const gbMonth = (perDay * BACKUP_RETENTION_DAYS) / 1_000_000_000;
  const r2 = gbMonth <= R2_FREE_GB ? 0 : Math.ceil(gbMonth - R2_FREE_GB) * R2_STORAGE_USD_PER_GB;
  const cron = RENDER_CRON_MIN_USD;
  const egressGb = (perDay * 30) / 1_000_000_000;
  const bandwidth = egressGb <= RENDER_HOBBY_BANDWIDTH_GB ? 0 : (egressGb - RENDER_HOBBY_BANDWIDTH_GB) * RENDER_BANDWIDTH_USD_PER_GB;
  const total = cron + r2 + bandwidth;
  return {
    r2_storage_usd: Number(r2.toFixed(4)),
    render_cron_usd: cron,
    render_bandwidth_usd: Number(bandwidth.toFixed(4)),
    total_usd: Number(total.toFixed(4)),
    gb_month: Number(gbMonth.toFixed(4)),
    label: `About $${total.toFixed(2)}/mo: Render Cron once daily stays at the $1 floor; R2 assumes last logical+kit size × ${BACKUP_RETENTION_DAYS} retained days because automatic deletion is off (not a 30-day rolling delete). R2 free through ${R2_FREE_GB} GB; Hobby bandwidth ${RENDER_HOBBY_BANDWIDTH_GB} GB shared with the API.`,
  };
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
    if (['status', 'ssd_status', 'integrity_status', 'archive_name', 'kit_name', 'archive_sha256', 'kit_sha256', 'r2_object_key', 'kit_r2_object_key', 'trigger'].includes(key)) {
      out[key] = typeof value === 'string' ? value.slice(0, 256) : value;
      continue;
    }
    if (key === 'r2_verified' && typeof value === 'boolean') {
      out[key] = value;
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
  const offline = !input.engineAvailable ? 'Backup Engine is not registered or not available.' : null;
  const schema = !input.schemaReady ? 'Backup Recovery schema is not applied.' : null;
  const pending = busy ? 'A backup job is already in progress.' : null;
  const block = schema ?? offline;
  return [
    { action_key: 'backup.create', label: 'Create backup now', enabled: engineOk && !busy, disabled_reason: block ?? pending },
    { action_key: 'backup.verify', label: 'Verify archive integrity', enabled: engineOk && !busy, disabled_reason: block ?? pending },
    { action_key: 'backup.sync_ssd', label: 'Sync archives to SSD', enabled: engineOk && !busy, disabled_reason: block ?? pending },
    { action_key: 'backup.set_schedule', label: 'Save schedule', enabled: Boolean(input.schemaReady), disabled_reason: schema },
    { action_key: 'backup.register_engine', label: 'Register Backup Engine', enabled: Boolean(input.schemaReady), disabled_reason: schema },
  ];
}
