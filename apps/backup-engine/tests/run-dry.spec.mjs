import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { processExitCode, runBackupEngine } from '../src/run.mjs';

test('dry Backup Engine encrypts, uploads to fs R2, verifies HMAC, and skips a second parallel run', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nx-run-'));
  const keyHex = randomBytes(32).toString('hex');
  const env = {
    BACKUP_ENGINE_DRY_RUN: '1',
    BACKUP_ENGINE_API_BASE: 'http://127.0.0.1:9/api/v1/internal/backup-engine',
    BACKUP_KEY_HEX: keyHex,
    BACKUP_R2_MODE: 'fs',
    BACKUP_R2_FS_ROOT: join(dir, 'r2'),
    R2_BUCKET: 'nodexpro-backups',
    BACKUP_ENGINE_LOCK_PATH: join(dir, 'engine.lock'),
    SUPABASE_URL: 'https://ttysmceteiknzputejvc.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'dry',
    CLIENT_DATA_ENCRYPTION_KEY: 'dry-client',
    SENSITIVE_ACCESS_CODE_PEPPER: 'dry-pepper',
    LEGAL_IDENTITY_HASH_SALT: 'dry-salt',
    AI_GATEWAY_ENCRYPTION_KEY: 'dry-ai',
  };
  try {
    const first = await runBackupEngine(env);
    assert.equal(first.skipped, false);
    assert.equal(first.ran, 1);
    assert.deepEqual(first.statuses, ['COMPLETE']);
    assert.equal(processExitCode(first), 0);
    const logicalDir = join(dir, 'r2', 'nodexpro-backups', 'logical');
    const names = await readdir(logicalDir);
    assert.equal(names.some((name) => name.endsWith('.tar.nxb1')), true);

    const lock = await runBackupEngine({
      ...env,
      BACKUP_ENGINE_LOCK_PATH: join(dir, 'held.lock'),
    });
    const { tryAcquireBackupLock } = await import('../src/lock.mjs');
    const held = await tryAcquireBackupLock(join(dir, 'held.lock'));
    assert.equal(held.held, true);
    const skipped = await runBackupEngine({ ...env, BACKUP_ENGINE_LOCK_PATH: join(dir, 'held.lock') });
    assert.equal(skipped.skipped, true);
    assert.equal(processExitCode(skipped), 0);
    await held.release();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('idle tick does not dump, upload, or synthesize a backup when no job is claimed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nx-idle-'));
  const keyHex = randomBytes(32).toString('hex');
  const origFetch = globalThis.fetch;
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    const href = String(url);
    if (href.endsWith('/heartbeat')) {
      return new Response(
        JSON.stringify({
          ok: true,
          schedule: { daily_at: '02:30', timezone: 'Asia/Jerusalem' },
          last_complete_at: '2026-12-07T00:00:00.000Z',
          automatic: { cycle_closed: true, reason: 'cycle_closed', missed: true, attempts_used: 1, attempts_max: 3 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (href.endsWith('/claim')) {
      return new Response(JSON.stringify({ job: null }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    throw new Error(`unexpected fetch ${href}`);
  };
  try {
    const out = await runBackupEngine({
      BACKUP_ENGINE_DRY_RUN: '0',
      BACKUP_ENGINE_TOKEN: 'test-token',
      BACKUP_ENGINE_API_BASE: 'http://backup-engine.test/api/v1/internal/backup-engine',
      BACKUP_KEY_HEX: keyHex,
      BACKUP_R2_MODE: 'fs',
      BACKUP_R2_FS_ROOT: join(dir, 'r2'),
      R2_BUCKET: 'nodexpro-backups',
      BACKUP_ENGINE_LOCK_PATH: join(dir, 'engine.lock'),
    });
    assert.equal(out.skipped, false);
    assert.equal(out.ran, 0);
    assert.deepEqual(out.statuses, []);
    assert.equal(processExitCode(out), 0);
    assert.equal(urls.some((url) => url.endsWith('/heartbeat')), true);
    assert.equal(urls.some((url) => url.endsWith('/claim')), true);
    assert.equal(urls.some((url) => url.includes('/report')), false);
    await assert.rejects(() => readdir(join(dir, 'r2', 'nodexpro-backups', 'logical')));
  } finally {
    globalThis.fetch = origFetch;
    await rm(dir, { recursive: true, force: true });
  }
});

test('processExitCode: COMPLETE and idle are 0; FAILED and PARTIAL are 1', () => {
  assert.equal(processExitCode({ skipped: false, ran: 1, statuses: ['COMPLETE'] }), 0);
  assert.equal(processExitCode({ skipped: false, ran: 0, statuses: [] }), 0);
  assert.equal(processExitCode({ skipped: true, ran: 0, statuses: [] }), 0);
  assert.equal(processExitCode({ skipped: false, ran: 1, statuses: ['FAILED'] }), 1);
  assert.equal(processExitCode({ skipped: false, ran: 1, statuses: ['PARTIAL'] }), 1);
  assert.equal(processExitCode({ skipped: false, ran: 2, statuses: ['COMPLETE', 'PARTIAL'] }), 1);
});

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

test('FAILED reports to backend then exits 1 without dumping', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nx-fail-'));
  const origFetch = globalThis.fetch;
  const reports = [];
  let claims = 0;
  globalThis.fetch = async (url, init) => {
    const href = String(url);
    if (href.endsWith('/heartbeat')) {
      return jsonResponse({
        ok: true,
        schedule: { daily_at: '02:30', timezone: 'Asia/Jerusalem' },
        automatic: { cycle_closed: false, reason: 'daily_due' },
      });
    }
    if (href.endsWith('/claim')) {
      claims += 1;
      if (claims > 1) return jsonResponse({ job: null });
      return jsonResponse({
        job: { id: '11111111-1111-4111-8111-111111111111', command: 'backup.create', payload: { trigger: 'automatic' } },
      });
    }
    if (href.endsWith('/report')) {
      reports.push(JSON.parse(String(init.body)));
      return jsonResponse({ ok: true });
    }
    throw new Error(`unexpected fetch ${href}`);
  };
  try {
    const out = await runBackupEngine({
      BACKUP_ENGINE_DRY_RUN: '0',
      BACKUP_ENGINE_TOKEN: 'test-token',
      BACKUP_ENGINE_API_BASE: 'http://backup-engine.test/api/v1/internal/backup-engine',
      BACKUP_KEY_HEX: randomBytes(32).toString('hex'),
      BACKUP_R2_MODE: 'fs',
      BACKUP_R2_FS_ROOT: join(dir, 'r2'),
      R2_BUCKET: 'nodexpro-backups',
      BACKUP_ENGINE_LOCK_PATH: join(dir, 'engine.lock'),
      BACKUP_DATABASE_URL:
        'postgresql://postgres:fixture@aws-0-eu-central-1.pooler.supabase.com:5432/postgres?sslmode=require',
    });
    assert.equal(out.ran, 1);
    assert.deepEqual(out.statuses, ['FAILED']);
    assert.equal(processExitCode(out), 1);
    assert.equal(reports.length, 1);
    assert.equal(reports[0].status, 'FAILED');
    assert.match(String(reports[0].error_text), /Dump host is not the production project/);
    await assert.rejects(() => readdir(join(dir, 'r2', 'nodexpro-backups', 'logical')));
  } finally {
    globalThis.fetch = origFetch;
    await rm(dir, { recursive: true, force: true });
  }
});

test('PARTIAL reports to backend then exits 1 and is not treated as COMPLETE', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nx-partial-'));
  const origFetch = globalThis.fetch;
  const reports = [];
  let claims = 0;
  globalThis.fetch = async (url, init) => {
    const href = String(url);
    if (href.endsWith('/heartbeat')) {
      return jsonResponse({
        ok: true,
        schedule: { daily_at: '02:30', timezone: 'Asia/Jerusalem' },
        automatic: { cycle_closed: true, reason: 'cycle_closed' },
      });
    }
    if (href.endsWith('/claim')) {
      claims += 1;
      if (claims > 1) return jsonResponse({ job: null });
      return jsonResponse({
        job: { id: '22222222-2222-4222-8222-222222222222', command: 'backup.sync_ssd', payload: { trigger: 'manual' } },
      });
    }
    if (href.endsWith('/report')) {
      reports.push(JSON.parse(String(init.body)));
      return jsonResponse({ ok: true });
    }
    throw new Error(`unexpected fetch ${href}`);
  };
  try {
    const out = await runBackupEngine({
      BACKUP_ENGINE_DRY_RUN: '0',
      BACKUP_ENGINE_TOKEN: 'test-token',
      BACKUP_ENGINE_API_BASE: 'http://backup-engine.test/api/v1/internal/backup-engine',
      BACKUP_KEY_HEX: randomBytes(32).toString('hex'),
      BACKUP_R2_MODE: 'fs',
      BACKUP_R2_FS_ROOT: join(dir, 'r2'),
      R2_BUCKET: 'nodexpro-backups',
      BACKUP_ENGINE_LOCK_PATH: join(dir, 'engine.lock'),
    });
    assert.equal(out.ran, 1);
    assert.deepEqual(out.statuses, ['PARTIAL']);
    assert.equal(processExitCode(out), 1);
    assert.equal(reports.length, 1);
    assert.equal(reports[0].status, 'PARTIAL');
    assert.notEqual(reports[0].status, 'COMPLETE');
  } finally {
    globalThis.fetch = origFetch;
    await rm(dir, { recursive: true, force: true });
  }
});
