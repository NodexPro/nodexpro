import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { supabaseAdmin } from '../../db/client.js';
import { assertPlatformOwner } from '../../shared/platform-owner.js';
import { writeAudit } from '../../shared/audit-events.js';
import { AppError, badRequest, conflict, forbidden, unauthorized } from '../../shared/errors.js';
import type { RequestContext } from '../../shared/context.js';
import { config } from '../../config.js';
import { noteBackupActivity } from '../../shared/independent-diagnostics-counters.js';
import {
  OPEN_RESTORE_LIMITATIONS,
  allowedActionsForBackup,
  automaticIdempotencyKey,
  backupCostForecast,
  backupDayStartIso,
  backupGrowthWarning,
  backupStoragePolicy,
  backupComponentsFromCompleteRun,
  backupToneForEngine,
  backupToneForIntegrity,
  backupToneForRunStatus,
  backupToneForSsd,
  BACKUP_AUTO_ATTEMPTS_MAX,
  BACKUP_CLAIM_STALE_MS,
  BACKUP_CRON_SCHEDULE,
  decideAutomaticBackupCycle,
  decideRenderCronTrigger,
  emptyBackupComponents,
  isAgentJobCommand,
  isAutomaticBackupRun,
  isBackupEngineFresh,
  isBackupEngineReadyForCommands,
  isBackupMissed,
  isBackupNonceReplay,
  isBackupSystemNotice,
  isBackupTimestampFresh,
  isCloudBackupEngineLabel,
  isOwnerBackupCommand,
  nextDailyRunIso,
  parseDailyAt,
  presentOwnerBackupStatus,
  restoreReadinessFromLimitations,
  sanitizeBackupReport,
  type OwnerBackupCommand,
} from './owner-backup-recovery.pure.js';

const ENGINE_FRESH_MS = 120_000;
const JERUSALEM_OFFSET_MINUTES = 120;

function isMissingRelation(error: { message?: string; code?: string } | null | undefined): boolean {
  return /schema cache|does not exist|PGRST205|42P01/i.test(String(error?.message ?? error?.code ?? ''));
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function hashesEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, 'hex');
  const b = Buffer.from(right, 'hex');
  if (a.length !== 32 || b.length !== 32) return false;
  return timingSafeEqual(a, b);
}

async function auditBackup(ctx: RequestContext, action: string, payload: Record<string, unknown>, entityId?: string) {
  await writeAudit({
    organizationId: null,
    actorUserId: ctx.user.id,
    entityType: 'platform_backup',
    entityId: entityId ?? null,
    action,
    payload,
  });
}

export type OwnerBackupRecoveryAggregate = {
  aggregate_key: 'owner_backup_recovery_aggregate';
  schema_ready: boolean;
  overall: { status: string; tone: string; label: string };
  last_success: {
    at: string | null;
    duration_sec: number | null;
    archive_bytes: number | null;
    storage_file_count: number | null;
    has_complete: boolean;
    tone: string;
    label: string;
  };
  last_attempt: {
    at: string | null;
    status: string | null;
    tone: string;
    error_text: string | null;
    label: string;
  };
  schedule: { daily_at: string; timezone: string; next_run_at: string };
  components: Record<string, { ok: boolean; tone: string; label: string }>;
  integrity: { status: string; tone: string; label: string };
  ssd: { status: string; tone: string; last_synced_at: string | null; label: string };
  engine: { available: boolean; tone: string; last_seen_at: string | null; label: string; kind: string };
  restore_readiness: { code: string; tone: string; label: string };
  pending_job: { id: string; command: string; status: string; created_at: string } | null;
  history: Array<Record<string, unknown>>;
  limitations: Array<{ code: string; label: string }>;
  allowed_actions: ReturnType<typeof allowedActionsForBackup>;
  pairing?: { code: string; expires_at: string; engine_token?: string };
  cloud_store: { status: string; tone: string; label: string; object_key: string | null };
  missed: { missed: boolean; tone: string; label: string; at: string | null };
  storage_policy: ReturnType<typeof backupStoragePolicy>;
  cost_forecast: ReturnType<typeof backupCostForecast>;
  growth_warning: ReturnType<typeof backupGrowthWarning>;
  automatic_cycle: {
    cycle_closed: boolean;
    attempts_used: number;
    attempts_max: number;
    poll: string;
    tone: string;
    label: string;
  };
};

export async function buildOwnerBackupRecoveryAggregate(ctx: RequestContext): Promise<OwnerBackupRecoveryAggregate> {
  assertPlatformOwner(ctx);
  const now = Date.now();
  const [agents, settings, runs, jobs] = await Promise.all([
    supabaseAdmin
      .from('platform_backup_agents')
      .select('id, last_seen_at, revoked_at, host_label')
      .is('revoked_at', null)
      .order('last_seen_at', { ascending: false })
      .limit(1),
    supabaseAdmin.from('platform_backup_settings').select('daily_at, timezone').eq('id', 1).maybeSingle(),
    supabaseAdmin
      .from('platform_backup_runs')
      .select(
        'id, job_id, started_at, finished_at, duration_sec, status, integrity_status, ssd_status, ssd_synced_at, archive_name, archive_bytes, archive_sha256, kit_name, kit_bytes, kit_sha256, storage_file_count, components, warnings, error_text',
      )
      .order('started_at', { ascending: false })
      .limit(20),
    supabaseAdmin
      .from('platform_backup_jobs')
      .select('id, command, status, created_at, claimed_at, payload, idempotency_key')
      .in('status', ['queued', 'claimed'])
      .order('created_at', { ascending: false })
      .limit(5),
  ]);
  if (agents.error && isMissingRelation(agents.error)) {
    return unavailableAggregate();
  }
  if (agents.error) throw new AppError(500, 'Backup Recovery could not be loaded', 'BACKUP_UNAVAILABLE');

  const agent = (agents.data ?? [])[0] ?? null;
  const lastSeen = agent?.last_seen_at ? String(agent.last_seen_at) : null;
  const hostLabel = agent?.host_label ? String(agent.host_label) : null;
  const cloud = isCloudBackupEngineLabel(hostLabel);
  const engineAvailable = isBackupEngineReadyForCommands({
    registered: Boolean(agent),
    hostLabel,
    lastSeenAt: lastSeen,
    nowMs: now,
  });
  const dailyAt = String(settings.data?.daily_at ?? '02:30:00').slice(0, 5);
  const timezone = String(settings.data?.timezone ?? 'Asia/Jerusalem');
  const history = (runs.data ?? []) as Array<Record<string, unknown>>;
  const presented = presentOwnerBackupStatus({ history, nowMs: now });
  const lastSuccess = presented.last_complete;
  const lastAttempt = presented.last_attempt;
  const completeComponents =
    lastSuccess?.components && typeof lastSuccess.components === 'object' && !Array.isArray(lastSuccess.components)
      ? (lastSuccess.components as Record<string, unknown>)
      : {};
  const openJobs = jobs.data ?? [];
  const pending = openJobs[0] ?? null;
  const nowDate = new Date(now);
  const dayStart = backupDayStartIso(nowDate, JERUSALEM_OFFSET_MINUTES);
  const autoRunsToday = history.filter((row) => {
    const started = String(row.started_at ?? '');
    if (started < dayStart) return false;
    const comps = row.components && typeof row.components === 'object' ? (row.components as Record<string, unknown>) : {};
    return isAutomaticBackupRun({
      trigger: typeof comps.trigger === 'string' ? comps.trigger : null,
      job_id: row.job_id ? String(row.job_id) : null,
      error_text: row.error_text ? String(row.error_text) : null,
    });
  });
  const autoJobRow = openJobs.find((row) => jobTrigger(row) === 'automatic' && String(row.command) === 'backup.create') ?? null;
  const pendingManualCreate = openJobs.some((row) => String(row.command) === 'backup.create' && jobTrigger(row) === 'manual');
  const autoDecision = decideAutomaticBackupCycle({
    dailyAt,
    timezoneOffsetMinutes: JERUSALEM_OFFSET_MINUTES,
    now: nowDate,
    autoRunsToday: autoRunsToday.map((row) => ({ status: String(row.status ?? '') })),
    autoJob: autoJobRow
      ? {
          status: String(autoJobRow.status),
          claimed_at: autoJobRow.claimed_at ? String(autoJobRow.claimed_at) : null,
          attempt: jobAttempt(autoJobRow),
        }
      : null,
    pendingManualCreate,
  });
  const forecast = backupCostForecast({
    archiveBytes: lastSuccess ? Number(lastSuccess.archive_bytes ?? 0) : 0,
    kitBytes: lastSuccess ? Number((lastSuccess as { kit_bytes?: number }).kit_bytes ?? 0) : 0,
  });
  const growth = backupGrowthWarning({ gbMonth: forecast.gb_month, autoDelete: backupStoragePolicy().auto_delete });
  const restore = restoreReadinessFromLimitations(OPEN_RESTORE_LIMITATIONS);
  const lastCompleteAt = lastSuccess ? String(lastSuccess.finished_at ?? lastSuccess.started_at ?? '') : null;
  const r2Verified = lastSuccess ? completeComponents.r2_verified === true : false;
  const r2Key = lastSuccess && typeof lastSuccess.archive_name === 'string' ? String(lastSuccess.archive_name) : null;
  const onlineNow = isBackupEngineFresh(lastSeen, now, cloud ? 20 * 60_000 : ENGINE_FRESH_MS);
  const integrityStatus = lastSuccess ? String(lastSuccess.integrity_status ?? 'unknown') : 'none';
  const ssdStatus = lastSuccess ? String(lastSuccess.ssd_status ?? 'ABSENT') : 'ABSENT';

  return {
    aggregate_key: 'owner_backup_recovery_aggregate',
    schema_ready: true,
    overall: presented.overall,
    last_success: {
      at: lastCompleteAt,
      duration_sec: lastSuccess ? Number(lastSuccess.duration_sec ?? 0) : null,
      archive_bytes: lastSuccess ? Number(lastSuccess.archive_bytes ?? 0) : null,
      storage_file_count: lastSuccess ? Number(lastSuccess.storage_file_count ?? 0) : null,
      has_complete: Boolean(lastSuccess),
      tone: lastSuccess ? 'ok' : 'unknown',
      label: presented.last_success_label,
    },
    last_attempt: {
      at: lastAttempt ? String(lastAttempt.finished_at ?? lastAttempt.started_at ?? '') : null,
      status: lastAttempt ? String(lastAttempt.status ?? 'unknown') : null,
      tone: lastAttempt ? backupToneForRunStatus(String(lastAttempt.status ?? '')) : 'unknown',
      error_text: lastAttempt?.error_text ? String(lastAttempt.error_text) : null,
      label: presented.last_attempt_label,
    },
    schedule: {
      daily_at: dailyAt,
      timezone,
      next_run_at: nextDailyRunIso({ dailyAt, timezoneOffsetMinutes: JERUSALEM_OFFSET_MINUTES, now: new Date(now) }),
    },
    components: lastSuccess ? backupComponentsFromCompleteRun(completeComponents) : emptyBackupComponents(),
    integrity: {
      status: integrityStatus,
      tone: backupToneForIntegrity(lastSuccess ? integrityStatus : 'unknown'),
      label: lastSuccess
        ? `Integrity ${integrityStatus} on complete archive at ${lastCompleteAt ?? 'unknown'}.`
        : 'No complete archive — integrity is not available.',
    },
    ssd: {
      status: ssdStatus,
      tone: lastSuccess ? backupToneForSsd(ssdStatus) : 'unknown',
      last_synced_at: lastSuccess?.ssd_synced_at ? String(lastSuccess.ssd_synced_at) : null,
      label: lastSuccess
        ? `${ssdLabel(ssdStatus)} (complete archive at ${lastCompleteAt ?? 'unknown'}).`
        : 'No complete archive — SSD status is not available.',
    },
    engine: {
      available: engineAvailable,
      tone: backupToneForEngine({ available: onlineNow || (cloud && Boolean(agent)), lastSeenAt: lastSeen }),
      last_seen_at: lastSeen,
      kind: cloud ? 'render_cron' : agent ? 'owner_pc' : 'unknown',
      label: engineLabel({ cloud, onlineNow, registered: Boolean(agent), lastSeen }),
    },
    restore_readiness: restore,
    pending_job: pending
      ? { id: String(pending.id), command: String(pending.command), status: String(pending.status), created_at: String(pending.created_at) }
      : null,
    history: history.map((row) => {
      const notice = isBackupSystemNotice(row);
      const status = String(row.status ?? '');
      return {
        id: row.id,
        started_at: row.started_at,
        finished_at: row.finished_at,
        duration_sec: row.duration_sec,
        status: row.status,
        row_kind: notice ? 'notice' : 'archive',
        display_status: notice ? 'MISSED_WINDOW' : status,
        status_tone: notice ? 'warning' : backupToneForRunStatus(status),
        integrity_status: row.integrity_status,
        ssd_status: row.ssd_status,
        archive_name: row.archive_name,
        archive_bytes: row.archive_bytes,
        storage_file_count: row.storage_file_count,
        error_text: row.error_text,
        warnings: row.warnings,
      };
    }),
    limitations: OPEN_RESTORE_LIMITATIONS.map((row) => ({ code: row.code, label: row.label })),
    allowed_actions: allowedActionsForBackup({
      engineAvailable,
      schemaReady: true,
      pendingJob: Boolean(pending),
    }),
    cloud_store: {
      status: r2Verified ? 'verified' : lastSuccess ? 'unknown' : 'unknown',
      tone: r2Verified ? 'ok' : lastSuccess ? 'unknown' : 'unknown',
      label: r2Verified
        ? 'Cloudflare R2 EU copy verified after upload'
        : lastSuccess
          ? 'Cloudflare R2 copy is not verified on the last complete archive'
          : 'No complete archive — R2 copy is not available.',
      object_key: r2Key,
    },
    missed: presented.missed,
    storage_policy: backupStoragePolicy(),
    cost_forecast: forecast,
    growth_warning: growth,
    automatic_cycle: {
      cycle_closed: autoDecision.cycle_closed,
      attempts_used: autoDecision.attempt,
      attempts_max: BACKUP_AUTO_ATTEMPTS_MAX,
      poll: BACKUP_CRON_SCHEDULE,
      tone: autoDecision.cycle_closed ? 'ok' : 'warning',
      label: autoDecision.cycle_closed
        ? `Automatic cycle closed for today (${autoDecision.reason}; ${autoDecision.attempt}/${BACKUP_AUTO_ATTEMPTS_MAX} attempts).`
        : `Automatic cycle open (${autoDecision.reason}; ${autoDecision.attempt}/${BACKUP_AUTO_ATTEMPTS_MAX} attempts). Cron ${BACKUP_CRON_SCHEDULE} UTC once daily.`,
    },
  };
}

function unavailableAggregate(): OwnerBackupRecoveryAggregate {
  const restore = restoreReadinessFromLimitations(OPEN_RESTORE_LIMITATIONS);
  return {
    aggregate_key: 'owner_backup_recovery_aggregate',
    schema_ready: false,
    overall: { status: 'unknown', tone: 'unknown', label: 'Backup Recovery schema is not applied' },
    last_success: {
      at: null,
      duration_sec: null,
      archive_bytes: null,
      storage_file_count: null,
      has_complete: false,
      tone: 'unknown',
      label: 'No complete archive recorded.',
    },
    last_attempt: { at: null, status: null, tone: 'unknown', error_text: null, label: 'No archive creation attempt recorded.' },
    schedule: { daily_at: '02:30', timezone: 'Asia/Jerusalem', next_run_at: nextDailyRunIso({ dailyAt: '02:30', timezoneOffsetMinutes: JERUSALEM_OFFSET_MINUTES, now: new Date() }) },
    components: emptyBackupComponents(),
    integrity: { status: 'none', tone: 'unknown', label: 'No complete archive — integrity is not available.' },
    ssd: { status: 'ABSENT', tone: 'unknown', last_synced_at: null, label: 'SSD status unknown' },
    engine: { available: false, tone: 'unknown', last_seen_at: null, label: 'Backup Engine is not available', kind: 'unknown' },
    restore_readiness: restore,
    pending_job: null,
    history: [],
    limitations: [
      { code: 'schema_not_applied', label: 'Migration 258 is not applied. Commands cannot run.' },
      ...OPEN_RESTORE_LIMITATIONS.map((row) => ({ code: row.code, label: row.label })),
    ],
    allowed_actions: allowedActionsForBackup({ engineAvailable: false, schemaReady: false, pendingJob: false }),
    cloud_store: { status: 'unknown', tone: 'unknown', label: 'No R2 copy recorded yet', object_key: null },
    missed: { missed: false, tone: 'unknown', label: 'Backup Recovery schema is not applied', at: null },
    storage_policy: backupStoragePolicy(),
    cost_forecast: backupCostForecast({ archiveBytes: 0, kitBytes: 0 }),
    growth_warning: backupGrowthWarning({ gbMonth: 0, autoDelete: false }),
    automatic_cycle: {
      cycle_closed: true,
      attempts_used: 0,
      attempts_max: BACKUP_AUTO_ATTEMPTS_MAX,
      poll: BACKUP_CRON_SCHEDULE,
      tone: 'unknown',
      label: 'Backup Recovery schema is not applied',
    },
  };
}

function jobPayload(row: { payload?: unknown }): Record<string, unknown> {
  return row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload) ? (row.payload as Record<string, unknown>) : {};
}

function jobTrigger(row: { payload?: unknown; idempotency_key?: unknown }): 'automatic' | 'manual' {
  const payload = jobPayload(row);
  if (payload.trigger === 'automatic') return 'automatic';
  if (payload.trigger === 'manual') return 'manual';
  if (String(row.idempotency_key ?? '').startsWith('backup.create:auto:')) return 'automatic';
  return 'manual';
}

function jobAttempt(row: { payload?: unknown }): number {
  const n = Number(jobPayload(row).attempt);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 1;
}

function engineLabel(input: { cloud: boolean; onlineNow: boolean; registered: boolean; lastSeen: string | null }): string {
  if (!input.registered) return 'Backup Engine is not registered';
  if (input.cloud && input.onlineNow) return 'Backup Engine (Render Cron, Frankfurt) is scheduled';
  if (input.cloud) return 'Backup Engine (Render Cron, Frankfurt) is registered';
  if (input.onlineNow) return 'Backup Engine is online';
  return 'Backup Engine is offline';
}

function ssdLabel(status: string): string {
  if (status === 'COPIED') return 'SSD copy verified';
  if (status === 'ABSENT') return 'SSD is not mounted';
  if (status === 'PARTIAL') return 'SSD copy is partial';
  if (status === 'FAILED') return 'SSD copy failed';
  return 'SSD status unknown';
}

export async function executeOwnerBackupCommand(
  ctx: RequestContext,
  command: string,
  payload: Record<string, unknown>,
): Promise<OwnerBackupRecoveryAggregate> {
  assertPlatformOwner(ctx);
  if (!isOwnerBackupCommand(command)) throw badRequest('Unknown backup command');
  const current = await buildOwnerBackupRecoveryAggregate(ctx);
  if (!current.schema_ready) {
    throw new AppError(503, 'Backup Recovery schema is not applied', 'BACKUP_SCHEMA_UNAVAILABLE');
  }

  if (command === 'backup.register_engine') {
    const pairing = randomBytes(5).toString('hex');
    const pairingHash = sha256Hex(pairing);
    const engineToken = randomBytes(32).toString('hex');
    const expires = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    const existing = await supabaseAdmin.from('platform_backup_agents').select('id').is('revoked_at', null).limit(1);
    if (existing.error) throw new AppError(500, 'Backup Engine could not be registered', 'BACKUP_UNAVAILABLE');
    const tokenHash = sha256Hex(engineToken);
    if ((existing.data ?? []).length > 0) {
      const upd = await supabaseAdmin
        .from('platform_backup_agents')
        .update({
          pairing_hash: pairingHash,
          pairing_expires_at: expires,
          token_hash: tokenHash,
          host_label: 'render-cron-frankfurt',
        })
        .eq('id', existing.data![0].id);
      if (upd.error) throw new AppError(500, 'Backup Engine could not be registered', 'BACKUP_UNAVAILABLE');
    } else {
      const ins = await supabaseAdmin.from('platform_backup_agents').insert({
        label: 'render-cron-frankfurt',
        token_hash: tokenHash,
        pairing_hash: pairingHash,
        pairing_expires_at: expires,
        host_label: 'render-cron-frankfurt',
        registered_by: ctx.user.id,
      });
      if (ins.error) throw new AppError(500, 'Backup Engine could not be registered', 'BACKUP_UNAVAILABLE');
    }
    await auditBackup(ctx, 'backup.register_engine', { pairing_issued: true, engine_kind: 'render_cron' });
    const refreshed = await buildOwnerBackupRecoveryAggregate(ctx);
    return { ...refreshed, pairing: { code: pairing, expires_at: expires, engine_token: engineToken } };
  }

  if (command === 'backup.set_schedule') {
    const dailyAt = parseDailyAt(payload.daily_at);
    if (!dailyAt) throw badRequest('daily_at must be HH:mm');
    const upd = await supabaseAdmin
      .from('platform_backup_settings')
      .update({ daily_at: `${dailyAt}:00`, updated_at: new Date().toISOString(), updated_by: ctx.user.id })
      .eq('id', 1);
    if (upd.error) throw new AppError(500, 'Schedule could not be saved', 'BACKUP_UNAVAILABLE');
    await enqueueJob(ctx, 'backup.set_schedule', { daily_at: dailyAt });
    await auditBackup(ctx, 'backup.set_schedule', {
      daily_at: dailyAt,
      engine: current.engine.available ? 'online' : 'queued_until_engine',
    });
    return buildOwnerBackupRecoveryAggregate(ctx);
  }

  if (!isAgentJobCommand(command)) throw badRequest('Unknown backup command');
  if (!current.engine.available) {
    throw new AppError(409, 'Backup Engine is not registered or not available', 'BACKUP_ENGINE_OFFLINE');
  }
  if (current.pending_job) {
    throw conflict('A backup job is already in progress', 'BACKUP_JOB_PENDING');
  }
  await enqueueJob(ctx, command, sanitizeBackupReport(payload));
  const trigger = await maybeTriggerIdleCron(command === 'backup.create' || command === 'backup.verify');
  await auditBackup(ctx, command, { queued: true, cron_trigger: trigger });
  return buildOwnerBackupRecoveryAggregate(ctx);
}

async function enqueueJob(ctx: RequestContext, command: OwnerBackupCommand, payload: Record<string, unknown>) {
  const idempotencyKey = `${command}:manual:${Math.floor(Date.now() / 30_000)}`;
  const ins = await supabaseAdmin.from('platform_backup_jobs').insert({
    command,
    payload: { ...payload, trigger: 'manual' },
    status: 'queued',
    idempotency_key: idempotencyKey,
    requested_by: ctx.user.id,
  });
  if (ins.error && /duplicate|unique/i.test(ins.error.message)) {
    throw conflict('A backup job is already in progress', 'BACKUP_JOB_PENDING');
  }
  if (ins.error) throw new AppError(500, 'Backup job could not be queued', 'BACKUP_UNAVAILABLE');
}

async function renderCronHasActiveRun(apiKey: string, cronJobId: string): Promise<boolean> {
  const res = await fetch(`https://api.render.com/v1/cron-jobs/${encodeURIComponent(cronJobId)}/runs?limit=5`, {
    headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
  });
  if (!res.ok) return true;
  const body = (await res.json()) as Array<{ status?: string; finishedAt?: string | null }> | { items?: Array<{ status?: string; finishedAt?: string | null }> };
  const rows = Array.isArray(body) ? body : body.items ?? [];
  return rows.some((row) => {
    const status = String(row.status ?? '');
    return (status === 'pending' || status === 'running') && !row.finishedAt;
  });
}

export async function maybeTriggerIdleCron(wantImmediate: boolean): Promise<'queue_only' | 'trigger' | 'unset'> {
  const apiKey = process.env.BACKUP_RENDER_API_KEY?.trim() || null;
  const cronJobId = process.env.BACKUP_RENDER_CRON_JOB_ID?.trim() || null;
  if (!apiKey || !cronJobId) return 'unset';
  const activeRun = await renderCronHasActiveRun(apiKey, cronJobId);
  const decision = decideRenderCronTrigger({ activeRun, wantImmediate });
  if (decision !== 'trigger') return decision;
  const res = await fetch(`https://api.render.com/v1/cron-jobs/${encodeURIComponent(cronJobId)}/runs`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
  });
  if (!res.ok) return 'queue_only';
  return 'trigger';
}

async function notifyOwnerBackupEvent(kind: 'failed' | 'missed', payload: Record<string, unknown>): Promise<void> {
  const to = config.platformOwner.email;
  if (!to) return;
  if (kind === 'missed') {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const recent = await supabaseAdmin
      .from('platform_backup_runs')
      .select('id')
      .eq('error_text', 'MISSED_BACKUP_WINDOW')
      .gte('started_at', since)
      .limit(1);
    if ((recent.data ?? []).length > 0) return;
    await supabaseAdmin.from('platform_backup_runs').insert({
      started_at: new Date().toISOString(),
      finished_at: new Date().toISOString(),
      status: 'FAILED',
      integrity_status: 'unknown',
      ssd_status: 'ABSENT',
      error_text: 'MISSED_BACKUP_WINDOW',
      warnings: ['scheduled backup window missed'],
      components: { trigger: 'notice' },
    });
  }
  try {
    const { getOwnerEmailProviderConfigGlobal } = await import('../../shared/owner-email-provider-config.service.js');
    const { createEmailDeliveryAdapter } = await import('../../shared/email-delivery.adapter.js');
    const provider = await getOwnerEmailProviderConfigGlobal();
    if (!provider?.isConfigured) return;
    const adapter = createEmailDeliveryAdapter(provider);
    const subject = kind === 'missed' ? 'NodexPro backup window missed' : 'NodexPro backup failed';
    const text =
      kind === 'missed'
        ? 'A scheduled NodexPro backup window was missed. Open Platform Owner → Backup & Recovery.'
        : `A NodexPro backup run failed. Open Platform Owner → Backup & Recovery.`;
    await adapter.sendEmail({ to, subject, text, html: `<p>${text}</p>` });
    await writeAudit({
      organizationId: null,
      actorUserId: null,
      entityType: 'platform_backup',
      entityId: null,
      action: 'backup.engine_report',
      payload: { owner_notified: kind, ...payload },
    });
  } catch {
    /* notification must not block engine report */
  }
}

export type BackupAgentAuth = {
  id: string;
  tokenHash: string;
  lastNonce: string | null;
};

export async function authenticateBackupAgent(input: {
  token: string;
  nonce: string;
  timestampUnix: number;
}): Promise<BackupAgentAuth> {
  const token = String(input.token ?? '').trim();
  const nonce = String(input.nonce ?? '').trim();
  if (!token || !nonce) throw unauthorized('Backup Engine credentials are required', 'BACKUP_ENGINE_UNAUTHORIZED');
  if (!isBackupTimestampFresh(input.timestampUnix, Date.now())) {
    throw unauthorized('Backup Engine request expired', 'BACKUP_ENGINE_REPLAY');
  }
  const tokenHash = sha256Hex(token);
  const found = await supabaseAdmin
    .from('platform_backup_agents')
    .select('id, token_hash, last_nonce, pairing_hash, revoked_at')
    .is('revoked_at', null);
  if (found.error && isMissingRelation(found.error)) {
    throw new AppError(503, 'Backup Recovery schema is not applied', 'BACKUP_SCHEMA_UNAVAILABLE');
  }
  if (found.error) throw unauthorized('Backup Engine credentials are required', 'BACKUP_ENGINE_UNAUTHORIZED');
  const agent = (found.data ?? []).find((row) => hashesEqual(String(row.token_hash), tokenHash));
  if (!agent) throw unauthorized('Backup Engine credentials are required', 'BACKUP_ENGINE_UNAUTHORIZED');
  if (isBackupNonceReplay({ nonce, lastNonce: agent.last_nonce, lastNonceAt: null, timestampUnix: input.timestampUnix })) {
    throw unauthorized('Backup Engine request replayed', 'BACKUP_ENGINE_REPLAY');
  }
  const touch = await supabaseAdmin
    .from('platform_backup_agents')
    .update({ last_seen_at: new Date().toISOString(), last_nonce: nonce, last_nonce_at: new Date().toISOString() })
    .eq('id', agent.id);
  if (touch.error) throw unauthorized('Backup Engine credentials are required', 'BACKUP_ENGINE_UNAUTHORIZED');
  return { id: String(agent.id), tokenHash, lastNonce: nonce };
}

export async function pairBackupEngine(pairingCode: string, hostLabel: string | null): Promise<{ token: string }> {
  const code = String(pairingCode ?? '').trim().toLowerCase();
  if (!code) throw badRequest('pairing_code is required');
  const pairingHash = sha256Hex(code);
  const found = await supabaseAdmin
    .from('platform_backup_agents')
    .select('id, pairing_hash, pairing_expires_at, revoked_at')
    .is('revoked_at', null);
  if (found.error && isMissingRelation(found.error)) {
    throw new AppError(503, 'Backup Recovery schema is not applied', 'BACKUP_SCHEMA_UNAVAILABLE');
  }
  if (found.error) throw forbidden('Pairing is not available');
  const agent = (found.data ?? []).find((row) => hashesEqual(String(row.pairing_hash ?? ''), pairingHash));
  if (!agent) throw unauthorized('Invalid pairing code', 'BACKUP_ENGINE_PAIRING_INVALID');
  if (!agent.pairing_expires_at || Date.parse(String(agent.pairing_expires_at)) < Date.now()) {
    throw unauthorized('Pairing code expired', 'BACKUP_ENGINE_PAIRING_EXPIRED');
  }
  const token = randomBytes(32).toString('hex');
  const upd = await supabaseAdmin
    .from('platform_backup_agents')
    .update({
      token_hash: sha256Hex(token),
      pairing_hash: null,
      pairing_expires_at: null,
      last_seen_at: new Date().toISOString(),
      host_label: hostLabel ? hostLabel.slice(0, 80) : null,
    })
    .eq('id', agent.id);
  if (upd.error) throw new AppError(500, 'Backup Engine could not be paired', 'BACKUP_UNAVAILABLE');
  await writeAudit({
    organizationId: null,
    actorUserId: null,
    entityType: 'platform_backup',
    entityId: agent.id,
    action: 'backup.engine_paired',
    payload: { host_label: hostLabel ? hostLabel.slice(0, 80) : null },
  });
  return { token };
}

export async function heartbeatBackupAgent(agent: BackupAgentAuth): Promise<{
  ok: true;
  schedule: { daily_at: string; timezone: string };
  last_complete_at: string | null;
  last_r2_object_key: string | null;
  automatic: {
    cycle_closed: boolean;
    attempts_used: number;
    attempts_max: number;
    reason: string;
    missed: boolean;
  };
}> {
  noteBackupActivity(true);
  await supabaseAdmin.from('platform_backup_agents').update({ last_seen_at: new Date().toISOString() }).eq('id', agent.id);
  const settings = await supabaseAdmin.from('platform_backup_settings').select('daily_at, timezone').eq('id', 1).maybeSingle();
  const lastComplete = await supabaseAdmin
    .from('platform_backup_runs')
    .select('finished_at, started_at, archive_name, components')
    .eq('status', 'COMPLETE')
    .order('started_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  const lastCompleteAt = lastComplete.data ? String(lastComplete.data.finished_at ?? lastComplete.data.started_at ?? '') : null;
  const r2Key =
    lastComplete.data?.components && typeof lastComplete.data.components === 'object'
      ? String((lastComplete.data.components as Record<string, unknown>).r2_object_key ?? lastComplete.data.archive_name ?? '')
      : lastComplete.data?.archive_name
        ? String(lastComplete.data.archive_name)
        : null;
  const missed = isBackupMissed({ lastCompleteAt, nowMs: Date.now() });
  if (missed) {
    await notifyOwnerBackupEvent('missed', { last_complete_at: lastCompleteAt }).catch(() => undefined);
  }
  const automatic = await ensureAutomaticBackupJob(String(settings.data?.daily_at ?? '02:30:00').slice(0, 5));
  return {
    ok: true,
    schedule: {
      daily_at: String(settings.data?.daily_at ?? '02:30:00').slice(0, 5),
      timezone: String(settings.data?.timezone ?? 'Asia/Jerusalem'),
    },
    last_complete_at: lastCompleteAt,
    last_r2_object_key: r2Key || null,
    automatic: {
      cycle_closed: automatic.cycle_closed,
      attempts_used: automatic.attempt,
      attempts_max: BACKUP_AUTO_ATTEMPTS_MAX,
      reason: automatic.reason,
      missed,
    },
  };
}

async function ensureAutomaticBackupJob(dailyAt: string): Promise<ReturnType<typeof decideAutomaticBackupCycle>> {
  const now = new Date();
  const dayStart = backupDayStartIso(now, JERUSALEM_OFFSET_MINUTES);
  const autoKey = automaticIdempotencyKey(now, JERUSALEM_OFFSET_MINUTES);
  const runs = await supabaseAdmin
    .from('platform_backup_runs')
    .select('job_id, started_at, status, components, error_text')
    .gte('started_at', dayStart)
    .order('started_at', { ascending: false })
    .limit(50);
  const jobs = await supabaseAdmin
    .from('platform_backup_jobs')
    .select('id, command, status, created_at, claimed_at, payload, idempotency_key')
    .eq('command', 'backup.create')
    .gte('created_at', dayStart)
    .order('created_at', { ascending: false })
    .limit(20);
  const autoRunsToday = (runs.data ?? [])
    .filter((row) => {
      const comps = row.components && typeof row.components === 'object' ? (row.components as Record<string, unknown>) : {};
      return isAutomaticBackupRun({
        trigger: typeof comps.trigger === 'string' ? comps.trigger : null,
        job_id: row.job_id ? String(row.job_id) : null,
        error_text: row.error_text ? String(row.error_text) : null,
      });
    })
    .map((row) => ({ status: String(row.status ?? '') }));
  const createJobs = jobs.data ?? [];
  const autoJob = createJobs.find((row) => jobTrigger(row) === 'automatic' || String(row.idempotency_key) === autoKey) ?? null;
  const pendingManualCreate = createJobs.some(
    (row) => jobTrigger(row) === 'manual' && (row.status === 'queued' || row.status === 'claimed'),
  );
  const decision = decideAutomaticBackupCycle({
    dailyAt,
    timezoneOffsetMinutes: JERUSALEM_OFFSET_MINUTES,
    now,
    autoRunsToday,
    autoJob: autoJob
      ? { status: String(autoJob.status), claimed_at: autoJob.claimed_at ? String(autoJob.claimed_at) : null, attempt: jobAttempt(autoJob) }
      : null,
    pendingManualCreate,
    staleMs: BACKUP_CLAIM_STALE_MS,
  });

  if (decision.action === 'enqueue') {
    const ins = await supabaseAdmin.from('platform_backup_jobs').insert({
      command: 'backup.create',
      payload: { trigger: 'automatic', attempt: 1 },
      status: 'queued',
      idempotency_key: autoKey,
    });
    if (ins.error && !/duplicate|unique/i.test(String(ins.error.message))) {
      return decision;
    }
  }
  if (decision.action === 'requeue' && autoJob?.id) {
    await supabaseAdmin
      .from('platform_backup_jobs')
      .update({
        status: 'queued',
        claimed_by_agent_id: null,
        claimed_at: null,
        payload: { trigger: 'automatic', attempt: decision.attempt },
      })
      .eq('id', autoJob.id)
      .eq('status', 'claimed');
  }
  if (decision.notify_exhausted) {
    if (autoJob?.id && autoJob.status === 'claimed') {
      await supabaseAdmin
        .from('platform_backup_jobs')
        .update({ status: 'failed', completed_at: new Date().toISOString(), error_code: 'ATTEMPTS_EXHAUSTED' })
        .eq('id', autoJob.id)
        .eq('status', 'claimed');
    }
    await supabaseAdmin.from('platform_backup_runs').insert({
      job_id: autoJob?.id ?? null,
      started_at: new Date().toISOString(),
      finished_at: new Date().toISOString(),
      status: 'FAILED',
      integrity_status: 'unknown',
      ssd_status: 'ABSENT',
      error_text: 'AUTOMATIC_ATTEMPTS_EXHAUSTED',
      warnings: ['automatic backup attempts exhausted'],
      components: { trigger: 'automatic', attempts: BACKUP_AUTO_ATTEMPTS_MAX },
    });
    await notifyOwnerBackupEvent('failed', { reason: 'attempts_exhausted', attempt: decision.attempt });
  }
  return decision;
}

export async function claimBackupJob(agent: BackupAgentAuth): Promise<{ job: Record<string, unknown> | null }> {
  const open = await supabaseAdmin
    .from('platform_backup_jobs')
    .select('id, command, payload, status, created_at')
    .eq('status', 'queued')
    .order('created_at', { ascending: true })
    .limit(1);
  if (open.error) return { job: null };
  const job = (open.data ?? [])[0];
  if (!job) return { job: null };
  const claim = await supabaseAdmin
    .from('platform_backup_jobs')
    .update({ status: 'claimed', claimed_by_agent_id: agent.id, claimed_at: new Date().toISOString() })
    .eq('id', job.id)
    .eq('status', 'queued')
    .select('id, command, payload');
  const claimed = (claim.data ?? [])[0];
  if (!claimed) return { job: null };
  return {
    job: {
      id: claimed.id,
      command: claimed.command,
      payload: claimed.payload ?? {},
      trigger: jobTrigger(claimed),
    },
  };
}

export async function reportBackupJob(agent: BackupAgentAuth, body: Record<string, unknown>): Promise<{ ok: true }> {
  const jobId = String(body.job_id ?? '').trim();
  const jobStatus = String(body.job_status ?? '').trim();
  if (jobStatus !== 'done' && jobStatus !== 'failed') throw badRequest('job_status must be done or failed');
  const report = sanitizeBackupReport(body);
  if (jobId) {
    const upd = await supabaseAdmin
      .from('platform_backup_jobs')
      .update({ status: jobStatus, completed_at: new Date().toISOString(), error_code: jobStatus === 'failed' ? 'ENGINE_FAILED' : null })
      .eq('id', jobId)
      .eq('claimed_by_agent_id', agent.id)
      .eq('status', 'claimed');
    if (upd.error) throw badRequest('Backup job could not be updated');
  }

  const startedAt = String(report.started_at ?? new Date().toISOString());
  const finishedAt = String(report.finished_at ?? new Date().toISOString());
  const runStatus = report.status === 'COMPLETE' || report.status === 'PARTIAL' || report.status === 'FAILED' ? report.status : jobStatus === 'failed' ? 'FAILED' : 'PARTIAL';
  const ins = await supabaseAdmin.from('platform_backup_runs').insert({
    job_id: jobId || null,
    started_at: startedAt,
    finished_at: finishedAt,
    duration_sec: report.duration_sec ?? null,
    status: runStatus,
    integrity_status:
      report.integrity_status === 'verified' || report.integrity_status === 'failed' ? report.integrity_status : 'unknown',
    ssd_status: report.ssd_status === 'COPIED' || report.ssd_status === 'ABSENT' || report.ssd_status === 'PARTIAL' || report.ssd_status === 'FAILED' ? report.ssd_status : 'ABSENT',
    ssd_synced_at: report.ssd_synced_at ?? (report.ssd_status === 'COPIED' ? finishedAt : null),
    archive_name: report.archive_name ?? null,
    archive_bytes: report.archive_bytes ?? null,
    archive_sha256: report.archive_sha256 ?? null,
    kit_name: report.kit_name ?? null,
    kit_bytes: report.kit_bytes ?? null,
    kit_sha256: report.kit_sha256 ?? null,
    storage_file_count: report.storage_file_count ?? null,
    components: {
      ...((report.components as Record<string, unknown> | undefined) ?? {}),
      r2_verified: report.r2_verified === true,
      r2_object_key: report.r2_object_key ?? null,
      kit_r2_object_key: report.kit_r2_object_key ?? null,
      trigger: report.trigger === 'manual' ? 'manual' : 'automatic',
    },
    warnings: report.warnings ?? [],
    error_text: typeof body.error_text === 'string' ? body.error_text.slice(0, 500) : null,
  });
  if (ins.error && !isMissingRelation(ins.error)) {
    throw new AppError(500, 'Backup run could not be recorded', 'BACKUP_UNAVAILABLE');
  }
  if (runStatus === 'FAILED' || (Array.isArray(report.warnings) && report.warnings.some((row) => String(row).includes('scheduled_window_missed')))) {
    await notifyOwnerBackupEvent(runStatus === 'FAILED' ? 'failed' : 'missed', { job_status: jobStatus, run_status: runStatus });
  }
  await writeAudit({
    organizationId: null,
    actorUserId: null,
    entityType: 'platform_backup',
    entityId: jobId,
    action: 'backup.engine_report',
    payload: { job_status: jobStatus, run_status: runStatus, ssd_status: report.ssd_status ?? 'ABSENT' },
  });
  return { ok: true };
}
