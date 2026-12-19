import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ASSISTANT_STEPS,
  assistantProtectsProduction,
  assistantReport,
  assistantResumeState,
} from '../src/recovery-assistant.mjs';

const dir = dirname(fileURLToPath(import.meta.url));

test('Recovery Assistant is independent, Russian-stepped, and refuses production overwrite', () => {
  assert.equal(ASSISTANT_STEPS.length >= 7, true);
  assert.equal(ASSISTANT_STEPS[0].title_ru.includes('архива'), true);
  assert.equal(assistantProtectsProduction({ host: 'db.ttysmceteiknzputejvc.supabase.co', database: 'postgres' }), false);
  assert.equal(assistantProtectsProduction({ host: '127.0.0.1', database: 'nodexpro_restore_drill' }), true);
  const resumed = assistantResumeState({ step_id: 'select_archive' }, 'check_integrity');
  assert.equal(resumed.resumed, true);
  const report = assistantReport({
    verificationInput: { integrity: 'verified', postgres: true, applicationRuntime: false },
  });
  assert.equal(report.verification.application_restore, 'blocked_deferred_to_aws');
  assert.equal(report.full_recovery_verified, false);
  const ps = readFileSync(join(dir, '../recovery-assistant/Recover-NodexPro.ps1'), 'utf8');
  assert.match(ps, /Production ttysmceteiknzputejvc/);
  assert.match(ps, /Desktop Office Vault/);
  assert.doesNotMatch(ps, /vercel --prod|nodexpro\.onrender\.com/i);
});
