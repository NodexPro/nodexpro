import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { supabaseAdmin } from '../../db/client.js';
import { assertPlatformOwner } from '../../shared/platform-owner.js';
import { writeAudit } from '../../shared/audit-events.js';
import { AppError, badRequest, conflict, forbidden, unauthorized } from '../../shared/errors.js';
import type { RequestContext } from '../../shared/context.js';
import {
  OPEN_RESTORE_LIMITATIONS,
  allowedActionsForBackup,
  backupToneForEngine,
  backupToneForIntegrity,
  backupToneForRunStatus,
  backupToneForSsd,
  isAgentJobCommand,
  isBackupEngineFresh,
  isBackupNonceReplay,
  isBackupTimestampFresh,
  isOwnerBackupCommand,
  nextDailyRunIso,
  parseDailyAt,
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
  last_success: { at: string | null; duration_sec: number | null; archive_bytes: number | null; storage_file_count: number | null };
  schedule: { daily_at: string; timezone: string; next_run_at: string };
  components: Record<string, { ok: boolean; tone: string }>;
  integrity: { status: string; tone: string };
  ssd: { status: string; tone: string; last_synced_at: string | null; label: string };
  engine: { available: boolean; tone: string; last_seen_at: string | null; label: string };
  restore_readiness: { code: string; tone: string; label: string };
  pending_job: { id: string; command: string; status: string; created_at: string } | null;
  history: Array<Record<string, unknown>>;
  limitations: Array<{ code: string; label: string }>;
  allowed_actions: ReturnType<typeof allowedActionsForBackup>;
  pairing?: { code: string; expires_at: string };
};

export async function buildOwnerBackupRecoveryAggregate(ctx: RequestContext): Promise<OwnerBackupRecoveryAggregate> {
  assertPlatformOwner(ctx);
  const now = Date.now();
  const agents = await supabaseAdmin
    .from('platform_backup_agents')
    .select('id, last_seen_at, revoked_at, host_label')
    .is('revoked_at', null)
    .order('last_seen_at', { ascending: false })
    .limit(1);
  if (agents.error && isMissingRelation(agents.error)) {
    return unavailableAggregate();
  }
  if (agents.error) throw new AppError(500, 'Backup Recovery could not be loaded', 'BACKUP_UNAVAILABLE');

  const settings = await supabaseAdmin.from('platform_backup_settings').select('daily_at, timezone').eq('id', 1).maybeSingle();
  const runs = await supabaseAdmin
    .from('platform_backup_runs')
    .select(
      'id, started_at, finished_at, duration_sec, status, integrity_status, ssd_status, ssd_synced_at, archive_name, archive_bytes, archive_sha256, storage_file_count, components, warnings, error_text',
    )
    .order('started_at', { ascending: false })
    .limit(20);
  const jobs = await supabaseAdmin
    .from('platform_backup_jobs')
    .select('id, command, status, created_at')
    .in('status', ['queued', 'claimed'])
    .order('created_at', { ascending: false })
    .limit(1);

  const agent = (agents.data ?? [])[0] ?? null;
  const lastSeen = agent?.last_seen_at ? String(agent.last_seen_at) : null;
  const engineAvailable = isBackupEngineFresh(lastSeen, now, ENGINE_FRESH_MS);
  const dailyAt = String(settings.data?.daily_at ?? '02:30:00').slice(0, 5);
  const timezone = String(settings.data?.timezone ?? 'Asia/Jerusalem');
  const history = (runs.data ?? []) as Array<Record<string, unknown>>;
  const last = history[0] ?? null;
  const lastSuccess = history.find((row) => String(row.status) === 'COMPLETE') ?? null;
  const components = (last?.components && typeof last.components === 'object' ? last.components : {}) as Record<string, unknown>;
  const pending = (jobs.data ?? [])[0] ?? null;
  const overallStatus = last ? String(last.status) : 'unknown';
  const restore = restoreReadinessFromLimitations(OPEN_RESTORE_LIMITATIONS);

  return {
    aggregate_key: 'owner_backup_recovery_aggregate',
    schema_ready: true,
    overall: {
      status: overallStatus,
      tone: backupToneForRunStatus(overallStatus),
      label: last ? `Last run ${overallStatus}` : 'No backup run recorded yet',
    },
    last_success: {
      at: lastSuccess ? String(lastSuccess.finished_at ?? lastSuccess.started_at ?? '') : null,
      duration_sec: lastSuccess ? Number(lastSuccess.duration_sec ?? 0) : null,
      archive_bytes: lastSuccess ? Number(lastSuccess.archive_bytes ?? 0) : null,
      storage_file_count: lastSuccess ? Number(lastSuccess.storage_file_count ?? 0) : null,
    },
    schedule: {
      daily_at: dailyAt,
      timezone,
      next_run_at: nextDailyRunIso({ dailyAt, timezoneOffsetMinutes: JERUSALEM_OFFSET_MINUTES, now: new Date(now) }),
    },
    components: {
      postgres: componentView(components.postgres),
      auth: componentView(components.auth),
      storage: componentView(components.storage_files ?? components.storage_schema),
      git: componentView(components.git_bundle),
      config: componentView(components.secrets_envelope ?? components.config),
      secrets: componentView(components.secrets_envelope),
    },
    integrity: {
      status: last ? String(last.integrity_status ?? 'unknown') : 'unknown',
      tone: backupToneForIntegrity(last ? String(last.integrity_status ?? 'unknown') : 'unknown'),
    },
    ssd: {
      status: last ? String(last.ssd_status ?? 'ABSENT') : 'ABSENT',
      tone: backupToneForSsd(last ? String(last.ssd_status ?? 'ABSENT') : 'ABSENT'),
      last_synced_at: last?.ssd_synced_at ? String(last.ssd_synced_at) : null,
      label: last ? ssdLabel(String(last.ssd_status ?? 'ABSENT')) : 'SSD status unknown — no run recorded',
    },
    engine: {
      available: engineAvailable,
      tone: backupToneForEngine({ available: engineAvailable, lastSeenAt: lastSeen }),
      last_seen_at: lastSeen,
      label: engineAvailable ? 'Backup Engine is online' : lastSeen ? 'Backup Engine is offline' : 'Backup Engine is not registered',
    },
    restore_readiness: restore,
    pending_job: pending
      ? { id: String(pending.id), command: String(pending.command), status: String(pending.status), created_at: String(pending.created_at) }
      : null,
    history: history.map((row) => ({
      id: row.id,
      started_at: row.started_at,
      finished_at: row.finished_at,
      duration_sec: row.duration_sec,
      status: row.status,
      status_tone: backupToneForRunStatus(String(row.status ?? '')),
      integrity_status: row.integrity_status,
      ssd_status: row.ssd_status,
      archive_name: row.archive_name,
      archive_bytes: row.archive_bytes,
      storage_file_count: row.storage_file_count,
      error_text: row.error_text,
      warnings: row.warnings,
    })),
    limitations: OPEN_RESTORE_LIMITATIONS.map((row) => ({ code: row.code, label: row.label })),
    allowed_actions: allowedActionsForBackup({
      engineAvailable,
      schemaReady: true,
      pendingJob: Boolean(pending),
    }),
  };
}

function unavailableAggregate(): OwnerBackupRecoveryAggregate {
  const restore = restoreReadinessFromLimitations(OPEN_RESTORE_LIMITATIONS);
  return {
    aggregate_key: 'owner_backup_recovery_aggregate',
    schema_ready: false,
    overall: { status: 'unknown', tone: 'unknown', label: 'Backup Recovery schema is not applied' },
    last_success: { at: null, duration_sec: null, archive_bytes: null, storage_file_count: null },
    schedule: { daily_at: '02:30', timezone: 'Asia/Jerusalem', next_run_at: nextDailyRunIso({ dailyAt: '02:30', timezoneOffsetMinutes: JERUSALEM_OFFSET_MINUTES, now: new Date() }) },
    components: {
      postgres: { ok: false, tone: 'unknown' },
      auth: { ok: false, tone: 'unknown' },
      storage: { ok: false, tone: 'unknown' },
      git: { ok: false, tone: 'unknown' },
      config: { ok: false, tone: 'unknown' },
      secrets: { ok: false, tone: 'unknown' },
    },
    integrity: { status: 'unknown', tone: 'unknown' },
    ssd: { status: 'ABSENT', tone: 'unknown', last_synced_at: null, label: 'SSD status unknown' },
    engine: { available: false, tone: 'unknown', last_seen_at: null, label: 'Backup Engine is not available' },
    restore_readiness: restore,
    pending_job: null,
    history: [],
    limitations: [
      { code: 'schema_not_applied', label: 'Migration 258 is not applied. Commands cannot run.' },
      ...OPEN_RESTORE_LIMITATIONS.map((row) => ({ code: row.code, label: row.label })),
    ],
    allowed_actions: allowedActionsForBackup({ engineAvailable: false, schemaReady: false, pendingJob: false }),
  };
}

function componentView(value: unknown): { ok: boolean; tone: 'ok' | 'error' | 'unknown' } {
  if (value === true) return { ok: true, tone: 'ok' };
  if (value === false) return { ok: false, tone: 'error' };
  return { ok: false, tone: 'unknown' };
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
    const expires = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    const existing = await supabaseAdmin.from('platform_backup_agents').select('id').is('revoked_at', null).limit(1);
    if (existing.error) throw new AppError(500, 'Backup Engine could not be registered', 'BACKUP_UNAVAILABLE');
    if ((existing.data ?? []).length > 0) {
      const upd = await supabaseAdmin
        .from('platform_backup_agents')
        .update({ pairing_hash: pairingHash, pairing_expires_at: expires })
        .eq('id', existing.data![0].id);
      if (upd.error) throw new AppError(500, 'Backup Engine could not be registered', 'BACKUP_UNAVAILABLE');
    } else {
      const ins = await supabaseAdmin.from('platform_backup_agents').insert({
        label: 'owner-pc',
        token_hash: sha256Hex(randomBytes(32).toString('hex')),
        pairing_hash: pairingHash,
        pairing_expires_at: expires,
        registered_by: ctx.user.id,
      });
      if (ins.error) throw new AppError(500, 'Backup Engine could not be registered', 'BACKUP_UNAVAILABLE');
    }
    await auditBackup(ctx, 'backup.register_engine', { pairing_issued: true });
    const refreshed = await buildOwnerBackupRecoveryAggregate(ctx);
    return { ...refreshed, pairing: { code: pairing, expires_at: expires } };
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
    throw new AppError(409, 'Backup Engine is not available on the owner PC', 'BACKUP_ENGINE_OFFLINE');
  }
  if (current.pending_job) {
    throw conflict('A backup job is already in progress', 'BACKUP_JOB_PENDING');
  }
  await enqueueJob(ctx, command, sanitizeBackupReport(payload));
  await auditBackup(ctx, command, { queued: true });
  return buildOwnerBackupRecoveryAggregate(ctx);
}

async function enqueueJob(ctx: RequestContext, command: OwnerBackupCommand, payload: Record<string, unknown>) {
  const idempotencyKey = `${command}:${Math.floor(Date.now() / 30_000)}`;
  const ins = await supabaseAdmin.from('platform_backup_jobs').insert({
    command,
    payload,
    status: 'queued',
    idempotency_key: idempotencyKey,
    requested_by: ctx.user.id,
  });
  if (ins.error && /duplicate|unique/i.test(ins.error.message)) {
    throw conflict('A backup job is already in progress', 'BACKUP_JOB_PENDING');
  }
  if (ins.error) throw new AppError(500, 'Backup job could not be queued', 'BACKUP_UNAVAILABLE');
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

export async function heartbeatBackupAgent(agent: BackupAgentAuth): Promise<{ ok: true }> {
  await supabaseAdmin.from('platform_backup_agents').update({ last_seen_at: new Date().toISOString() }).eq('id', agent.id);
  return { ok: true };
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
    },
  };
}

export async function reportBackupJob(agent: BackupAgentAuth, body: Record<string, unknown>): Promise<{ ok: true }> {
  const jobId = String(body.job_id ?? '').trim();
  const jobStatus = String(body.job_status ?? '').trim();
  if (!jobId) throw badRequest('job_id is required');
  if (jobStatus !== 'done' && jobStatus !== 'failed') throw badRequest('job_status must be done or failed');
  const report = sanitizeBackupReport(body);
  const upd = await supabaseAdmin
    .from('platform_backup_jobs')
    .update({ status: jobStatus, completed_at: new Date().toISOString(), error_code: jobStatus === 'failed' ? 'ENGINE_FAILED' : null })
    .eq('id', jobId)
    .eq('claimed_by_agent_id', agent.id)
    .eq('status', 'claimed');
  if (upd.error) throw badRequest('Backup job could not be updated');

  const startedAt = String(report.started_at ?? new Date().toISOString());
  const finishedAt = String(report.finished_at ?? new Date().toISOString());
  const runStatus = report.status === 'COMPLETE' || report.status === 'PARTIAL' || report.status === 'FAILED' ? report.status : jobStatus === 'failed' ? 'FAILED' : 'PARTIAL';
  const ins = await supabaseAdmin.from('platform_backup_runs').insert({
    job_id: jobId,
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
    components: report.components ?? {},
    warnings: report.warnings ?? [],
    error_text: typeof body.error_text === 'string' ? body.error_text.slice(0, 500) : null,
  });
  if (ins.error && !isMissingRelation(ins.error)) {
    throw new AppError(500, 'Backup run could not be recorded', 'BACKUP_UNAVAILABLE');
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
