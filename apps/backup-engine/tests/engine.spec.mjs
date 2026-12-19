import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createR2Client, putAndVerify } from '../src/r2.mjs';
import { withRetry } from '../src/retry.mjs';
import { tryAcquireBackupLock } from '../src/lock.mjs';
import {
  BACKUP_AUTO_ATTEMPTS_MAX,
  BACKUP_CRON_SCHEDULE,
  BACKUP_DAILY_AT,
  BACKUP_DAILY_TIMEZONE,
  decideAutomaticBackupCycle,
  decideRenderCronTrigger,
  isBackupMissed,
  isDailyWindowOpen,
} from '../src/schedule.mjs';
import {
  archiveIntegrityFrom,
  createLogicalArchive,
  createDrKitArchive,
  engineStatusFrom,
  inspectNxb1Tar,
  jobStatusFrom,
} from '../src/dump.mjs';
import { verifyNxHmac } from '../src/nxb1.mjs';

test('Render Trigger Run is never selected while a cron run is active', () => {
  assert.equal(decideRenderCronTrigger({ activeRun: true, wantImmediate: true }), 'queue_only');
  assert.equal(decideRenderCronTrigger({ activeRun: false, wantImmediate: true }), 'trigger');
  assert.equal(decideRenderCronTrigger({ activeRun: false, wantImmediate: false }), 'queue_only');
});

test('Render Cron is once daily at 00:30 UTC, not every 30 minutes', () => {
  assert.equal(BACKUP_CRON_SCHEDULE, '30 0 * * *');
  assert.equal(BACKUP_DAILY_AT, '02:30');
  assert.equal(BACKUP_DAILY_TIMEZONE, 'Asia/Jerusalem');
  assert.equal(BACKUP_AUTO_ATTEMPTS_MAX, 3);
  assert.doesNotMatch(BACKUP_CRON_SCHEDULE, /7,37/);
  assert.match(BACKUP_CRON_SCHEDULE, /^30 0 /);
});

test('daily due and missed windows', () => {
  assert.equal(
    isDailyWindowOpen({ dailyAt: '02:30', timezoneOffsetMinutes: 120, now: new Date('2026-12-12T00:30:00.000Z') }),
    true,
  );
  assert.equal(
    isDailyWindowOpen({ dailyAt: '02:30', timezoneOffsetMinutes: 120, now: new Date('2026-12-12T00:29:00.000Z') }),
    false,
  );
  assert.equal(
    isDailyWindowOpen({ dailyAt: '02:30', timezoneOffsetMinutes: 180, now: new Date('2026-07-12T00:30:00.000Z') }),
    true,
  );
  const now = new Date('2026-12-09T08:00:00.000Z');
  const base = { dailyAt: '02:30', timezoneOffsetMinutes: 120, now, autoJob: null, pendingManualCreate: false };
  assert.equal(isDailyWindowOpen({ dailyAt: '02:30', timezoneOffsetMinutes: 120, now }), true);
  assert.equal(decideAutomaticBackupCycle({ ...base, autoRunsToday: [] }).action, 'enqueue');
  assert.equal(decideAutomaticBackupCycle({ ...base, autoRunsToday: [{ status: 'COMPLETE' }] }).action, 'skip');
  assert.equal(decideAutomaticBackupCycle({ ...base, autoRunsToday: [{ status: 'PARTIAL' }] }).reason, 'cycle_closed');
  assert.equal(decideAutomaticBackupCycle({ ...base, autoRunsToday: [{ status: 'FAILED' }] }).cycle_closed, true);
  assert.equal(
    decideAutomaticBackupCycle({
      ...base,
      autoRunsToday: [],
      autoJob: { status: 'claimed', claimed_at: new Date(now.getTime() - 5 * 60 * 60 * 1000).toISOString(), attempt: 3 },
    }).notify_exhausted,
    true,
  );
  assert.equal(isBackupMissed({ lastCompleteAt: '2026-12-07T00:00:00.000Z', now: now.getTime() }), true);
  assert.equal(isBackupMissed({ lastCompleteAt: now.toISOString(), now: now.getTime() }), false);
});

test('uploadVerified does not nest withRetry inside the job-level retry budget', () => {
  const runSrc = readFileSync(new URL('../src/run.mjs', import.meta.url), 'utf8');
  const upload = runSrc.slice(runSrc.indexOf('async function uploadVerified'), runSrc.indexOf('async function runCreate'));
  assert.match(upload, /putAndVerify\(/);
  assert.doesNotMatch(upload, /withRetry\(/);
  assert.match(runSrc, /withRetry\(\(\) => runCreate\(/);
  assert.match(runSrc, /attempts: BACKUP_AUTO_ATTEMPTS_MAX/);
});

test('dump inventory counts are one json_build_object query', () => {
  const src = readFileSync(new URL('../src/adapters/database/supabase.mjs', import.meta.url), 'utf8');
  const queries = src.slice(src.indexOf("STAGE=dump.queries"), src.indexOf("STAGE=dump.globals"));
  assert.match(queries, /json_build_object/);
  assert.match(queries, /auth_mfa_factors/);
  assert.match(queries, /public_policies/);
  assert.doesNotMatch(queries, /for \(const \[key, sql\] of Object\.entries\(queries\)\)/);
});

test('retry eventually succeeds', async () => {
  let n = 0;
  const value = await withRetry(async () => {
    n += 1;
    if (n < 3) throw new Error('transient');
    return 'ok';
  }, { attempts: 3, baseMs: 1 });
  assert.equal(value, 'ok');
  assert.equal(n, 3);
});

test('non-retryable dump-host errors do not consume I/O retries', async () => {
  let n = 0;
  await assert.rejects(
    () =>
      withRetry(
        async () => {
          n += 1;
          throw new Error('Dump host is not the production project.');
        },
        {
          attempts: 3,
          baseMs: 1,
          shouldRetry: (error) => !/Dump host is not the production project/.test(error instanceof Error ? error.message : ''),
        },
      ),
    /Dump host is not the production project/,
  );
  assert.equal(n, 1);
});

test('mutex skips the second acquirer', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nx-lock-'));
  const path = join(dir, 'engine.lock');
  const first = await tryAcquireBackupLock(path);
  assert.equal(first.held, true);
  const second = await tryAcquireBackupLock(path);
  assert.equal(second.held, false);
  await first.release();
  const third = await tryAcquireBackupLock(path);
  assert.equal(third.held, true);
  await third.release();
  await rm(dir, { recursive: true, force: true });
});

test('auth, storage, or realtime dump failure is PARTIAL, not COMPLETE', () => {
  const base = {
    postgres: true,
    auth: true,
    storage_schema: true,
    storage_files: true,
    git_bundle: true,
    secrets_envelope: true,
    realtime: true,
  };
  assert.equal(engineStatusFrom(base), 'COMPLETE');
  assert.equal(engineStatusFrom({ ...base, auth: false }), 'PARTIAL');
  assert.equal(engineStatusFrom({ ...base, storage_schema: false }), 'PARTIAL');
  assert.equal(engineStatusFrom({ ...base, realtime: false }), 'PARTIAL');
  assert.equal(
    engineStatusFrom({
      ...base,
      contract_version: 2,
      required_secrets: false,
      discovered_schemas: true,
      storage_buckets: true,
      no_unsupported: true,
      consistency: true,
    }),
    'PARTIAL',
  );
  assert.equal(
    engineStatusFrom({
      ...base,
      contract_version: 2,
      required_secrets: true,
      discovered_schemas: true,
      storage_buckets: true,
      no_unsupported: true,
      consistency: true,
    }),
    'COMPLETE',
  );
  assert.equal(archiveIntegrityFrom({ hmac_ok: true, r2_hmac_ok: true }), 'verified');
  assert.equal(archiveIntegrityFrom({ hmac_ok: true, r2_hmac_ok: false }), 'failed');
  assert.equal(jobStatusFrom({ completeness: 'PARTIAL', integrity: 'verified' }), 'PARTIAL');
  assert.equal(jobStatusFrom({ completeness: 'COMPLETE', integrity: 'verified' }), 'COMPLETE');
  assert.equal(jobStatusFrom({ completeness: 'COMPLETE', integrity: 'failed' }), 'FAILED');
});

test('dry logical+kit NXB1 uploads to fs R2 and verifies HMAC of the stored object', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nx-eng-'));
  const key = randomBytes(32);
  const env = {
    SUPABASE_URL: 'https://ttysmceteiknzputejvc.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'dry-key',
    CLIENT_DATA_ENCRYPTION_KEY: 'dry-client-key',
    SENSITIVE_ACCESS_CODE_PEPPER: 'dry-pepper',
    LEGAL_IDENTITY_HASH_SALT: 'dry-salt',
    AI_GATEWAY_ENCRYPTION_KEY: 'dry-ai',
  };
  try {
    const stages = [];
    const logical = await createLogicalArchive({
      workRoot: dir,
      key,
      env,
      dryRun: true,
      now: new Date('2026-12-09T08:04:00Z'),
      onStage: (line) => stages.push(line),
    });
    assert.equal(logical.workName, 'NodexPro_FullLogical_2026-12-09_08-04');
    assert.equal(logical.inventory.pg_version, '17');
    assert.equal(logical.manifest.pg_version, '17');
    assert.ok(stages.includes('STAGE=logical.start'));
    assert.ok(stages.some((line) => line.startsWith('STAGE=logical.done')));
    assert.equal(verifyNxHmac(logical.archiveBuf, key), true);
    const listing = inspectNxb1Tar(logical.archiveBuf, key);
    assert.equal(listing.hmac_ok, true);
    assert.equal(listing.has_public_dump, true);
    assert.equal(listing.has_auth_dump, true);
    assert.equal(listing.has_secrets_envelope, true);
    assert.equal(listing.has_roles_sql, true);
    assert.equal(listing.has_manifest, true);
    assert.equal(logical.manifest.backup_contract_version, 2);
    assert.equal(logical.manifest.restore_verification.status, 'not_run');
    assert.deepEqual(logical.manifest.completeness_gaps, []);

    const kit = await createDrKitArchive({
      workRoot: dir,
      key,
      logicalDir: logical.workDir,
      env,
      dryRun: true,
      now: new Date('2026-12-09T08:04:00Z'),
    });
    assert.match(kit.kitName, /^NodexPro_DR_Kit_2026-12-09_08-04\.tar\.nxb1$/);
    assert.equal(verifyNxHmac(kit.kitBuf, key), true);

    const r2root = join(dir, 'r2');
    const r2 = createR2Client({ BACKUP_R2_MODE: 'fs', BACKUP_R2_FS_ROOT: r2root, R2_BUCKET: 'nodexpro-backups' });
    const uploaded = await putAndVerify(r2, `logical/${logical.workName}.tar.nxb1`, logical.archiveBuf, (buf) => verifyNxHmac(buf, key));
    const stored = await readFile(join(r2root, 'nodexpro-backups', uploaded.key));
    assert.equal(stored.length, logical.archiveBuf.length);
    assert.ok(stored.equals(logical.archiveBuf));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
