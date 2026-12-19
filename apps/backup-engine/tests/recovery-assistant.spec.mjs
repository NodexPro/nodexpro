import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { protectNxBuffer } from '../src/nxb1.mjs';
import {
  ASSISTANT_STEPS,
  assistantProtectsProduction,
  assistantReport,
  assistantResumeState,
  assistantVerifyArchive,
} from '../src/recovery-assistant.mjs';

const dir = dirname(fileURLToPath(import.meta.url));

test('Recovery Assistant is independent, Russian-stepped, and refuses production overwrite', () => {
  assert.equal(ASSISTANT_STEPS.length >= 7, true);
  assert.equal(ASSISTANT_STEPS[0].title_ru.includes('архива'), true);
  assert.equal(assistantProtectsProduction({ host: 'db.ttysmceteiknzputejvc.supabase.co', database: 'postgres' }), false);
  assert.equal(assistantProtectsProduction({ host: '127.0.0.1', database: 'nodexpro_restore_drill' }), true);
  const resumed = assistantResumeState({ step_id: 'select_archive' }, 'check_integrity');
  assert.equal(resumed.resumed, true);
  assert.equal(resumed.skipped_until, 'select_archive');
  const report = assistantReport({
    verificationInput: { integrity: 'verified', postgres: true, applicationRuntime: false },
  });
  assert.equal(report.verification.application_restore, 'blocked_deferred_to_aws');
  assert.equal(report.full_recovery_verified, false);
  const ps = readFileSync(join(dir, '../recovery-assistant/Recover-NodexPro.ps1'), 'utf8');
  assert.match(ps, /Production ttysmceteiknzputejvc/);
  assert.match(ps, /Desktop Office Vault/);
  assert.match(ps, /assistantVerifyArchive/);
  assert.doesNotMatch(ps, /vercel --prod|nodexpro\.onrender\.com/i);
});

test('Recovery Assistant HMAC-verifies a local NXB1 archive', async () => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const key = '11'.repeat(32);
  const dir = await mkdtemp(join(tmpdir(), 'nx-restore-'));
  const archive = join(dir, 'a.tar.nxb1');
  await writeFile(archive, protectNxBuffer(Buffer.from('ok'), key));
  const verified = await assistantVerifyArchive(archive, key);
  assert.equal(verified.ok, true);
  await assert.rejects(() => assistantVerifyArchive(archive, '22'.repeat(32)));
  await rm(dir, { recursive: true, force: true });
});
