/**
 * NodexPro Backup Engine on Render Cron (Frankfurt). Same Kit/NXB1, not a second engine.
 * API never dumps. Owner commands enqueue; this process claims and reports.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAgentClient } from './agent-client.mjs';
import {
  createDrKitArchive,
  createLogicalArchive,
  archiveIntegrityFrom,
  engineStatusFrom,
  inspectNxb1Tar,
  jobStatusFrom,
  PRODUCTION_REF,
  wipeDir,
} from './dump.mjs';
import { tryAcquireBackupLock } from './lock.mjs';
import { parseBackupKey, sha256Hex, verifyNxHmac } from './nxb1.mjs';
import { createR2Client, putAndVerify, uniqueObjectKey } from './r2.mjs';
import { withRetry } from './retry.mjs';
import { logStage } from './core/log.mjs';
import { BACKUP_AUTO_ATTEMPTS_MAX, BACKUP_DAILY_AT, BACKUP_DAILY_TIMEZONE } from './schedule.mjs';

const HOST_LABEL = 'render-cron-frankfurt';

function log(line) {
  logStage(line);
}

export function isRetryableEngineError(error) {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return !/Dump host is not the production project|Refusing unexpected dump host|PostgreSQL dump requires SSL|PostgreSQL dump requires session pooler|Resolved secrets refused|CLI login role is temporary|Backup Engine requires Session pooler|Dump database must be postgres|R2_ENDPOINT must|R2_BUCKET must|BACKUP_GIT_REPO must|Production restore is forbidden|not a supported restore target|RDS is not|Dump preflight blocked/.test(msg);
}

/** Render Cron treats exit 0 as success. FAILED/PARTIAL must not look like a full backup. */
export function processExitCode(outcome) {
  if (!outcome) return 1;
  if (outcome.skipped) return 0;
  const ran = Number(outcome.ran ?? 0);
  if (ran === 0) return 0;
  const statuses = Array.isArray(outcome.statuses) ? outcome.statuses.map((row) => String(row)) : [];
  if (statuses.includes('FAILED')) return 1;
  if (statuses.includes('PARTIAL')) return 1;
  if (statuses.length && statuses.every((status) => status === 'COMPLETE')) return 0;
  return 1;
}

function loadKey(env) {
  const hex = String(env.BACKUP_KEY_HEX ?? '').trim();
  const b64 = String(env.BACKUP_KEY_BASE64 ?? '').trim();
  return parseBackupKey(hex || b64);
}

async function uploadVerified(r2, prefix, name, buf, key) {
  const objectKey = await uniqueObjectKey(r2, `${prefix}/${name}`);
  const uploaded = await withRetry(() => putAndVerify(r2, objectKey, buf, (downloaded) => verifyNxHmac(downloaded, key)));
  return { ...uploaded, sha256: sha256Hex(buf) };
}

async function runCreate(ctx) {
  const { env, key, r2, dryRun } = ctx;
  const workRoot = await mkdtemp(join(tmpdir(), 'nx-backup-'));
  try {
    log('STAGE=create.start');
    const logical = await createLogicalArchive({ workRoot, key, env, dryRun, now: new Date() });
    const listing = inspectNxb1Tar(logical.archiveBuf, key);
    log('STAGE=r2.logical');
    const logicalR2 = await uploadVerified(r2, 'logical', `${logical.workName}.tar.nxb1`, logical.archiveBuf, key);
    log('STAGE=kit.start');
    const kit = await createDrKitArchive({
      workRoot,
      key,
      logicalDir: logical.workDir,
      env,
      dryRun,
      now: new Date(),
    });
    log('STAGE=r2.kit');
    const kitR2 = await uploadVerified(r2, 'kit', kit.kitName, kit.kitBuf, key);
    const copiedFiles = Object.values(logical.inventory.storage_copy || {}).reduce(
      (sum, row) => sum + Number(row.files || 0),
      0,
    );
    const components = {
      postgres: Boolean(logical.completeness.public_dump),
      auth: Boolean(logical.completeness.auth_dump),
      storage_schema: Boolean(logical.completeness.storage_dump),
      storage_files: Boolean(logical.completeness.storage_file_count_matches_objects || dryRun),
      git_bundle: Boolean(kit.gitOk),
      secrets_envelope: Boolean(logical.inventory.secrets_envelope?.encrypted_file),
      realtime: Boolean(logical.completeness.realtime_dump),
      r2_uploaded: true,
      r2_verified: true,
      r2_object_key: logicalR2.key,
      kit_r2_object_key: kitR2.key,
    };
    const completeness = engineStatusFrom(components);
    const integrity_status = archiveIntegrityFrom({ hmac_ok: listing.hmac_ok, r2_hmac_ok: true });
    const status = jobStatusFrom({ completeness, integrity: integrity_status });
    const warnings = [...(logical.inventory.warnings || [])];
    if (!kit.gitOk) warnings.push('git bundle missing');
    warnings.push('SSD_STATUS=ABSENT (SANDISK is an on-demand local copy; cloud engine cannot mount USB)');
    log(`STAGE=create.done status=${status} completeness=${completeness} integrity=${integrity_status}`);
    return {
      job_status: 'done',
      status,
      completeness,
      ssd_status: 'ABSENT',
      integrity_status,
      archive_name: `${logical.workName}.tar.nxb1`,
      archive_bytes: logical.archiveBytes,
      archive_sha256: logical.archiveSha256,
      kit_name: kit.kitName,
      kit_bytes: kit.kitBytes,
      kit_sha256: kit.kitSha256,
      storage_file_count: copiedFiles,
      components,
      warnings,
      r2_object_key: logicalR2.key,
      kit_r2_object_key: kitR2.key,
      r2_verified: true,
    };
  } finally {
    await wipeDir(workRoot);
  }
}

async function runVerify(ctx) {
  const { r2, key, lastObjectKey } = ctx;
  if (!lastObjectKey) {
    return { job_status: 'failed', status: 'FAILED', integrity_status: 'failed', error_text: 'No R2 object key to verify' };
  }
  const downloaded = await r2.getObject(lastObjectKey);
  const ok = verifyNxHmac(downloaded, key);
  const integrity_status = archiveIntegrityFrom({ hmac_ok: ok, r2_hmac_ok: ok });
  return {
    job_status: 'done',
    status: integrity_status === 'verified' ? 'COMPLETE' : 'FAILED',
    integrity_status,
    archive_name: lastObjectKey.split('/').pop(),
    archive_bytes: downloaded.length,
    archive_sha256: sha256Hex(downloaded),
    r2_object_key: lastObjectKey,
    r2_verified: ok,
    ssd_status: 'ABSENT',
  };
}

function mapJob(command, result) {
  return {
    ...result,
    production_project_ref: PRODUCTION_REF,
  };
}

export async function runBackupEngine(env = process.env) {
  const started = Date.now();
  const dryRun = String(env.BACKUP_ENGINE_DRY_RUN ?? '').trim() === '1';
  const lock = await tryAcquireBackupLock(env.BACKUP_ENGINE_LOCK_PATH || join(tmpdir(), 'nodexpro-backup.lock'));
  if (!lock.held) {
    log('SKIP_LOCKED=another Backup Engine run holds the mutex');
    return { skipped: true, reason: 'locked', ran: 0, statuses: [] };
  }
  try {
    const key = loadKey(env);
    const r2 = createR2Client(env);
    const agent = createAgentClient(env);
    if (!agent.getToken() && env.BACKUP_ENGINE_PAIRING_CODE) {
      await agent.pair(env.BACKUP_ENGINE_PAIRING_CODE, HOST_LABEL);
      log('PAIRED=true');
    }
    if (!agent.getToken() && !dryRun) throw new Error('Backup Engine token is missing.');

    let heartbeat = {
      schedule: { daily_at: BACKUP_DAILY_AT, timezone: BACKUP_DAILY_TIMEZONE },
      last_complete_at: null,
      last_r2_object_key: null,
      automatic: {},
    };
    if (agent.getToken()) {
      heartbeat = { ...heartbeat, ...(await agent.heartbeat()) };
    }
    if (heartbeat.automatic?.reason) log(`AUTOMATIC=${heartbeat.automatic.reason} closed=${Boolean(heartbeat.automatic.cycle_closed)}`);

    async function execute(job) {
      const command = String(job.command);
      const trigger = String(job.payload?.trigger ?? job.trigger ?? (String(job.id || '').startsWith('local-') ? 'automatic' : 'manual'));
      log(`JOB=${command} TRIGGER=${trigger}`);
      let result;
      try {
        if (command === 'backup.create') {
          result = await withRetry(() => runCreate({ env, key, r2, dryRun }), {
            attempts: BACKUP_AUTO_ATTEMPTS_MAX,
            baseMs: 5000,
            shouldRetry: isRetryableEngineError,
          });
        } else if (command === 'backup.verify') {
          result = await runVerify({ r2, key, lastObjectKey: heartbeat.last_r2_object_key });
        } else if (command === 'backup.sync_ssd') {
          result = {
            job_status: 'done',
            status: 'PARTIAL',
            ssd_status: 'ABSENT',
            integrity_status: 'unknown',
            warnings: ['SANDISK is an on-demand local copy. Cloud engine cannot mount USB. Use Copy-ToUsb.ps1 on a PC with the disk.'],
          };
        } else if (command === 'backup.set_schedule') {
          result = { job_status: 'done', status: 'COMPLETE', integrity_status: 'unknown', ssd_status: 'ABSENT' };
        } else {
          throw new Error(`Refusing unmapped command ${command}`);
        }
      } catch (error) {
        result = {
          job_status: 'failed',
          status: 'FAILED',
          integrity_status: 'failed',
          ssd_status: 'ABSENT',
          error_text: error instanceof Error ? error.message.slice(0, 500) : 'backup failed',
          warnings: [`automatic attempts max ${BACKUP_AUTO_ATTEMPTS_MAX}`],
        };
      }
      if (job.id && !String(job.id).startsWith('local-')) result.job_id = job.id;
      result.trigger = trigger;
      result.started_at = new Date(started).toISOString();
      result.finished_at = new Date().toISOString();
      result.duration_sec = Math.round((Date.now() - started) / 1000);
      if (agent.getToken()) await agent.report(mapJob(command, result));
      log(`STATUS=${result.status}`);
      log(`INTEGRITY=${result.integrity_status}`);
      if (result.completeness) log(`COMPLETENESS=${result.completeness}`);
      return result;
    }

    let ran = 0;
    const statuses = [];
    while (true) {
      let job = null;
      if (agent.getToken()) {
        const claimed = await agent.claim();
        job = claimed.job ?? null;
      }
      if (!job && ran === 0 && dryRun) {
        job = { id: `local-${Date.now()}`, command: 'backup.create', payload: { trigger: 'automatic' } };
      }
      if (!job) break;
      const result = await execute(job);
      statuses.push(result.status);
      ran += 1;
      if (!agent.getToken()) break;
    }
    if (ran === 0) log('IDLE=no claimed job');
    return { skipped: false, ran, statuses };
  } finally {
    await lock.release();
  }
}

const isMain = process.argv[1] && String(process.argv[1]).replaceAll('\\', '/').endsWith('/run.mjs');
if (isMain) {
  runBackupEngine(process.env)
    .then((out) => {
      process.exit(processExitCode(out));
    })
    .catch((error) => {
      log(`ERROR=${error instanceof Error ? error.message : 'failed'}`);
      process.exit(1);
    });
}

export { HOST_LABEL, loadKey, log };
