import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  OPEN_RESTORE_LIMITATIONS,
  allowedActionsForBackup,
  backupToneForEngine,
  backupToneForIntegrity,
  backupToneForRunStatus,
  backupToneForSsd,
  isBackupEngineFresh,
  isBackupNonceReplay,
  isBackupTimestampFresh,
  isOwnerBackupCommand,
  parseDailyAt,
  restoreReadinessFromLimitations,
  sanitizeBackupReport,
  backupCostForecast,
  backupGrowthWarning,
  backupStoragePolicy,
  decideAutomaticBackupCycle,
  decideRenderCronTrigger,
  isAutomaticBackupRun,
  isBackupEngineReadyForCommands,
  isBackupMissed,
  isCloudBackupEngineLabel,
  isDailyWindowOpen,
  BACKUP_AUTO_ATTEMPTS_MAX,
  BACKUP_CRON_SCHEDULE,
  RENDER_CRON_API_KEY_POLICY,
} from '../../src/domains/owner-backup-recovery/owner-backup-recovery.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));

test('owner backup commands are named and closed', () => {
  assert.equal(isOwnerBackupCommand('backup.create'), true);
  assert.equal(isOwnerBackupCommand('backup.verify'), true);
  assert.equal(isOwnerBackupCommand('rm -rf'), false);
  assert.equal(isOwnerBackupCommand('powershell'), false);
});

test('status tones match COMPLETE / PARTIAL / FAILED / missing', () => {
  assert.equal(backupToneForRunStatus('COMPLETE'), 'ok');
  assert.equal(backupToneForRunStatus('PARTIAL'), 'warning');
  assert.equal(backupToneForRunStatus('FAILED'), 'error');
  assert.equal(backupToneForRunStatus(null), 'unknown');
  assert.equal(backupToneForSsd('ABSENT'), 'warning');
  assert.equal(backupToneForSsd('COPIED'), 'ok');
  assert.equal(backupToneForIntegrity('verified'), 'ok');
  assert.equal(backupToneForEngine({ available: false, lastSeenAt: null }), 'unknown');
});

test('engine freshness and replay protection', () => {
  const now = Date.parse('2026-12-09T08:00:00.000Z');
  assert.equal(isBackupEngineFresh(new Date(now - 30_000).toISOString(), now), true);
  assert.equal(isBackupEngineFresh(new Date(now - 180_000).toISOString(), now), false);
  assert.equal(isBackupTimestampFresh(Math.floor(now / 1000), now), true);
  assert.equal(isBackupTimestampFresh(Math.floor((now - 200_000) / 1000), now), false);
  assert.equal(isBackupNonceReplay({ nonce: 'abc', lastNonce: 'abc', lastNonceAt: null, timestampUnix: 1 }), true);
  assert.equal(isBackupNonceReplay({ nonce: 'abc', lastNonce: 'zzz', lastNonceAt: null, timestampUnix: 1 }), false);
});

test('offline engine disables create/verify/sync without faking success', () => {
  const actions = allowedActionsForBackup({ engineAvailable: false, schemaReady: true, pendingJob: false });
  const create = actions.find((row) => row.action_key === 'backup.create');
  assert.equal(create?.enabled, false);
  assert.match(String(create?.disabled_reason), /not available/);
});

test('sanitizeBackupReport strips secrets and keeps metadata', () => {
  const clean = sanitizeBackupReport({
    status: 'COMPLETE',
    archive_name: 'NodexPro_FullLogical_x.tar.nxb1',
    backup_key: 'secret',
    SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_xxx',
    duration_sec: 623,
    warnings: ['SSD_STATUS=ABSENT'],
  });
  assert.equal(clean.status, 'COMPLETE');
  assert.equal(clean.duration_sec, 623);
  assert.equal(clean.backup_key, undefined);
  assert.equal(clean.SUPABASE_SERVICE_ROLE_KEY, undefined);
});

test('COMPLETE archive does not mean restore is proven', () => {
  const readiness = restoreReadinessFromLimitations(OPEN_RESTORE_LIMITATIONS);
  assert.equal(readiness.code, 'limited');
  assert.equal(readiness.tone, 'warning');
  assert.equal(parseDailyAt('02:30'), '02:30');
  assert.equal(parseDailyAt('25:00'), null);
});

test('cloud cron engine can accept commands without a 120s heartbeat', () => {
  const now = Date.parse('2026-12-09T08:00:00.000Z');
  assert.equal(isCloudBackupEngineLabel('render-cron-frankfurt'), true);
  assert.equal(
    isBackupEngineReadyForCommands({
      registered: true,
      hostLabel: 'render-cron-frankfurt',
      lastSeenAt: new Date(now - 15 * 60_000).toISOString(),
      nowMs: now,
    }),
    true,
  );
  assert.equal(
    isBackupEngineReadyForCommands({
      registered: true,
      hostLabel: 'OWNER-PC',
      lastSeenAt: new Date(now - 15 * 60_000).toISOString(),
      nowMs: now,
    }),
    false,
  );
  assert.equal(decideRenderCronTrigger({ activeRun: true, wantImmediate: true }), 'queue_only');
  assert.equal(isBackupMissed({ lastCompleteAt: '2026-12-07T00:00:00.000Z', nowMs: now }), true);
  assert.equal(backupStoragePolicy().auto_delete, false);
  assert.equal(backupCostForecast({ archiveBytes: 20_000_000, kitBytes: 90_000_000 }).render_cron_usd, 1);
  assert.match(RENDER_CRON_API_KEY_POLICY.preferred, /unset/);
  assert.equal(BACKUP_CRON_SCHEDULE, '30 0 * * *');
  assert.match(backupGrowthWarning({ gbMonth: 3, autoDelete: false }).label, /Automatic deletion is off/);
  assert.match(backupGrowthWarning({ gbMonth: 3, autoDelete: false }).label, /once daily/);
  assert.match(backupGrowthWarning({ gbMonth: 3, autoDelete: false }).label, /not every 30 minutes/);
  assert.match(backupCostForecast({ archiveBytes: 20_000_000, kitBytes: 90_000_000 }).label, /once daily/);
  assert.match(backupCostForecast({ archiveBytes: 20_000_000, kitBytes: 90_000_000 }).label, /automatic deletion is off/);
});

test('one automatic cycle per day regardless of COMPLETE PARTIAL FAILED', () => {
  const now = new Date('2026-12-09T08:00:00.000Z');
  const base = {
    dailyAt: '02:30',
    timezoneOffsetMinutes: 120,
    now,
    autoJob: null,
    pendingManualCreate: false,
  };
  assert.equal(isDailyWindowOpen({ dailyAt: '02:30', timezoneOffsetMinutes: 120, now }), true);
  assert.equal(decideAutomaticBackupCycle({ ...base, autoRunsToday: [] }).action, 'enqueue');
  assert.equal(decideAutomaticBackupCycle({ ...base, autoRunsToday: [{ status: 'COMPLETE' }] }).action, 'skip');
  assert.equal(decideAutomaticBackupCycle({ ...base, autoRunsToday: [{ status: 'PARTIAL' }] }).reason, 'cycle_closed');
  assert.equal(decideAutomaticBackupCycle({ ...base, autoRunsToday: [{ status: 'FAILED' }] }).cycle_closed, true);
  assert.equal(
    decideAutomaticBackupCycle({
      ...base,
      now: new Date('2026-12-09T00:00:00.000Z'),
      autoRunsToday: [],
    }).reason,
    'window_closed',
  );
  assert.equal(isAutomaticBackupRun({ error_text: 'MISSED_BACKUP_WINDOW', job_id: null }), false);
  assert.equal(isBackupMissed({ lastCompleteAt: '2026-12-07T00:00:00.000Z', nowMs: now.getTime() }), true);
  assert.equal(
    decideAutomaticBackupCycle({
      ...base,
      autoRunsToday: [],
      pendingManualCreate: true,
    }).reason,
    'manual_pending',
  );
});

test('stale claimed automatic job retries up to 3 then notifies and stops', () => {
  const now = new Date('2026-12-09T08:00:00.000Z');
  const stale = new Date(now.getTime() - 5 * 60 * 60 * 1000).toISOString();
  const fresh = new Date(now.getTime() - 60_000).toISOString();
  const base = { dailyAt: '02:30', timezoneOffsetMinutes: 120, now, autoRunsToday: [], pendingManualCreate: false };
  assert.equal(
    decideAutomaticBackupCycle({ ...base, autoJob: { status: 'claimed', claimed_at: fresh, attempt: 1 } }).reason,
    'running',
  );
  assert.deepEqual(
    decideAutomaticBackupCycle({ ...base, autoJob: { status: 'claimed', claimed_at: stale, attempt: 1 } }),
    { action: 'requeue', reason: 'stale_claimed', attempt: 2, cycle_closed: false, notify_exhausted: false },
  );
  const exhausted = decideAutomaticBackupCycle({
    ...base,
    autoJob: { status: 'claimed', claimed_at: stale, attempt: BACKUP_AUTO_ATTEMPTS_MAX },
  });
  assert.equal(exhausted.action, 'skip');
  assert.equal(exhausted.notify_exhausted, true);
  assert.equal(exhausted.cycle_closed, true);
  assert.equal(
    decideAutomaticBackupCycle({ ...base, autoJob: { status: 'queued', attempt: 2 } }).action,
    'claim_existing',
  );
});

test('routes and UI do not restore production or execute powershell', () => {
  const routes = readFileSync(join(dir, '../../src/routes/owner-country-pack.routes.ts'), 'utf8');
  const ui = readFileSync(join(dir, '../../../web/src/pages/OwnerBackupRecoverySection.tsx'), 'utf8');
  const agent = readFileSync(join(dir, '../../src/domains/owner-backup-recovery/backup-engine.agent.routes.ts'), 'utf8');
  const service = readFileSync(join(dir, '../../src/domains/owner-backup-recovery/owner-backup-recovery.service.ts'), 'utf8');
  assert.match(routes, /backup-recovery/);
  assert.match(routes, /isOwnerBackupCommand/);
  assert.match(routes, /assertOwnerOrAuditFailure/);
  assert.doesNotMatch(ui, /restore into production|Restore production/i);
  assert.doesNotMatch(ui, /powershell/i);
  assert.doesNotMatch(agent, /child_process|powershell|spawn/);
  assert.doesNotMatch(service, /child_process|powershell|spawn/);
  assert.doesNotMatch(service, /pg_dump|Create-FullLogicalBackup/);
  const runner = readFileSync(join(dir, '../../../backup-engine/src/run.mjs'), 'utf8');
  assert.doesNotMatch(runner, /due \|\| missed/);
  assert.match(runner, /IDLE=no claimed job/);
  assert.doesNotMatch(service, /runStatus === 'COMPLETE' \? 'verified'/);
  assert.match(service, /BACKUP_ENGINE_OFFLINE/);
  assert.match(service, /maybeTriggerIdleCron/);
  assert.match(service, /ensureAutomaticBackupJob/);
  assert.match(service, /activeRun/);
  assert.match(service, /writeAudit/);
  assert.match(service, /noteBackupActivity\(true\)/);
  assert.match(service, /BACKUP_JOB_PENDING/);
  assert.doesNotMatch(service, /due \|\| missed/);
  assert.match(service, /integrity_status === 'verified'/);
  assert.match(service, /Promise\.all/);
});

test('legal control does not embed backup aggregate', () => {
  const legal = readFileSync(join(dir, '../../src/domains/country-pack/country-pack-read-models.service.ts'), 'utf8');
  const shell = readFileSync(join(dir, '../../../web/src/pages/PlatformOwnerShell.tsx'), 'utf8');
  const panel = readFileSync(join(dir, '../../../web/src/pages/PlatformOwnerLegalControl.tsx'), 'utf8');
  assert.doesNotMatch(legal, /buildOwnerBackupRecoveryAggregate/);
  assert.match(shell, /section=backup/);
  assert.match(panel, /OwnerBackupRecoverySection/);
});
