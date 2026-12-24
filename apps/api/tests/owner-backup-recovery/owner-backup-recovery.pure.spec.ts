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
  backupComponentsFromCompleteRun,
  backupCostForecast,
  backupGrowthWarning,
  backupStoragePolicy,
  decideAutomaticBackupCycle,
  decideRenderCronTrigger,
  isAutomaticBackupRun,
  isBackupArchiveAttempt,
  isBackupEngineReadyForCommands,
  isBackupMissed,
  isBackupSystemNotice,
  isCloudBackupEngineLabel,
  isDailyWindowOpen,
  presentOwnerBackupStatus,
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

test('owner backup presentation splits COMPLETE, archive attempt, cycle, and MISSED notice', () => {
  const now = Date.parse('2026-12-24T09:00:00.000Z');
  const complete = {
    id: 'c1',
    started_at: '2026-12-24T05:50:00.000Z',
    finished_at: '2026-12-24T06:20:00.000Z',
    status: 'COMPLETE',
    integrity_status: 'verified',
    ssd_status: 'ABSENT',
    storage_file_count: 144,
    components: { postgres: true, auth: true, storage_files: true, git_bundle: true, secrets_envelope: true, trigger: 'manual' },
    job_id: 'job-manual',
  };
  const notice = {
    id: 'n1',
    started_at: '2026-12-24T06:36:13.000Z',
    finished_at: '2026-12-24T06:36:13.000Z',
    status: 'FAILED',
    error_text: 'MISSED_BACKUP_WINDOW',
    components: { trigger: 'notice' },
  };
  const realFailed = {
    id: 'f1',
    started_at: '2026-12-24T07:00:00.000Z',
    finished_at: '2026-12-24T07:01:00.000Z',
    status: 'FAILED',
    error_text: 'ENGINE_FAILED',
    components: { trigger: 'automatic' },
    job_id: 'job-auto',
  };
  const partial = {
    id: 'p1',
    started_at: '2026-12-23T00:40:00.000Z',
    finished_at: '2026-12-23T01:00:00.000Z',
    status: 'PARTIAL',
    components: { trigger: 'automatic', postgres: true },
    job_id: 'job-partial',
  };

  assert.equal(isBackupSystemNotice(notice), true);
  assert.equal(isBackupArchiveAttempt(notice), false);
  assert.equal(isBackupArchiveAttempt(complete), true);
  assert.equal(isAutomaticBackupRun({ error_text: 'MISSED_BACKUP_WINDOW', job_id: null }), false);

  const completePlusNotice = presentOwnerBackupStatus({ history: [notice, complete], nowMs: now });
  assert.equal(completePlusNotice.last_complete?.id, 'c1');
  assert.equal(completePlusNotice.last_attempt?.id, 'c1');
  assert.equal(completePlusNotice.overall.status, 'COMPLETE');
  assert.equal(completePlusNotice.overall.tone, 'ok');
  assert.equal(completePlusNotice.missed.missed, true);
  assert.equal(completePlusNotice.missed.tone, 'warning');
  assert.match(completePlusNotice.missed.label, /not an archive result/);
  assert.match(completePlusNotice.last_success_label, /2026-12-24T06:20:00.000Z/);

  const laterComplete = {
    ...complete,
    id: 'c2',
    started_at: '2026-12-24T08:00:00.000Z',
    finished_at: '2026-12-24T08:30:00.000Z',
  };
  const completeAfterNotice = presentOwnerBackupStatus({ history: [laterComplete, notice, complete], nowMs: now });
  assert.equal(completeAfterNotice.overall.status, 'COMPLETE');
  assert.equal(completeAfterNotice.missed.missed, false);
  assert.equal(completeAfterNotice.last_complete?.id, 'c2');

  const completePlusFailed = presentOwnerBackupStatus({ history: [realFailed, notice, complete], nowMs: now });
  assert.equal(completePlusFailed.last_complete?.id, 'c1');
  assert.equal(completePlusFailed.last_attempt?.id, 'f1');
  assert.equal(completePlusFailed.overall.status, 'FAILED');
  assert.equal(completePlusFailed.overall.tone, 'error');
  assert.match(completePlusFailed.overall.label, /FAILED after complete archive/);
  assert.notEqual(completePlusFailed.overall.tone, 'ok');

  const onlyPartial = presentOwnerBackupStatus({ history: [partial], nowMs: now });
  assert.equal(onlyPartial.last_complete, null);
  assert.equal(onlyPartial.last_attempt?.id, 'p1');
  assert.equal(onlyPartial.overall.status, 'PARTIAL');
  assert.match(onlyPartial.last_success_label, /No complete archive recorded/);
  assert.match(onlyPartial.overall.label, /No complete archive/);

  const empty = presentOwnerBackupStatus({ history: [], nowMs: now });
  assert.equal(empty.last_complete, null);
  assert.equal(empty.last_attempt, null);
  assert.equal(empty.overall.status, 'none');
  assert.equal(empty.overall.tone, 'unknown');
  assert.match(empty.overall.label, /No complete backup archive recorded/);
  assert.equal(empty.missed.missed, false);

  const completeComponents = backupComponentsFromCompleteRun(complete.components);
  assert.equal(completeComponents.postgres.ok, true);
  assert.equal(completeComponents.postgres.label, 'ok');
  assert.equal(completeComponents.storage.ok, true);
  const noticeComponents = backupComponentsFromCompleteRun(notice.components);
  assert.equal(noticeComponents.postgres.ok, false);
  assert.equal(noticeComponents.postgres.label, 'unavailable');
});

test('BUG-020 presentation does not rewrite missed notices, schedule, heartbeat, or COMPLETE criteria', () => {
  const service = readFileSync(join(dir, '../../src/domains/owner-backup-recovery/owner-backup-recovery.service.ts'), 'utf8');
  const ui = readFileSync(join(dir, '../../../web/src/pages/OwnerBackupRecoverySection.tsx'), 'utf8');
  const pure = readFileSync(join(dir, '../../src/domains/owner-backup-recovery/owner-backup-recovery.pure.ts'), 'utf8');
  const runner = readFileSync(join(dir, '../../../backup-engine/src/run.mjs'), 'utf8');
  assert.match(service, /presentOwnerBackupStatus/);
  assert.match(service, /backupComponentsFromCompleteRun/);
  assert.match(service, /error_text: 'MISSED_BACKUP_WINDOW'/);
  assert.match(service, /components: \{ trigger: 'notice' \}/);
  assert.match(service, /if \(missed\) \{\s*await notifyOwnerBackupEvent\('missed'/);
  assert.doesNotMatch(service, /\.from\('platform_backup_runs'\)\s*\.delete\(/);
  assert.doesNotMatch(service, /const last = history\[0\]/);
  assert.match(pure, /BACKUP_CRON_SCHEDULE = '30 0 \* \* \*'/);
  assert.match(service, /integrity_status === 'verified'/);
  assert.match(ui, /last_attempt/);
  assert.match(ui, /display_status/);
  assert.match(ui, /components\?\.\[key\]\?\.label/);
  assert.doesNotMatch(ui, /ok \? 'ok' : 'not ok'/);
  assert.doesNotMatch(ui, /status === 'COMPLETE'/);
  assert.doesNotMatch(ui, /MISSED_BACKUP_WINDOW/);
  assert.doesNotMatch(runner, /due \|\| missed/);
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
