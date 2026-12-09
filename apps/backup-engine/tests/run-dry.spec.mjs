import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { runBackupEngine } from '../src/run.mjs';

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
  };
  try {
    const first = await runBackupEngine(env);
    assert.equal(first.skipped, false);
    assert.equal(first.ran, 1);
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
    await held.release();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
