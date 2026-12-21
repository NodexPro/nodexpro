import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertCanonicalZentaxMigrationMatchesRepo,
  assertRepoMigrationCheckedIn,
  canonicalZentaxMigrationCheckSkip,
} from '../helpers/canonical-zentax-migrations.js';

const dir = dirname(fileURLToPath(import.meta.url));
const sql = readFileSync(
  join(dir, '../../../../supabase/migrations/269_document_processing_claim_and_idle.sql'),
  'utf8',
);

test('migration 269 claims with SKIP LOCKED, recovers stale claimed, and is service_role only', () => {
  assert.match(sql, /document_upload_session_claim_next_job/);
  assert.match(sql, /document_smart_archive_claim_job/);
  assert.match(sql, /for update skip locked/i);
  assert.match(sql, /status = 'claimed'/);
  assert.match(sql, /p_exclude_orgs/);
  assert.match(sql, /security definer/);
  assert.match(sql, /set search_path = public/);
  assert.match(sql, /grant execute on function public\.document_upload_session_claim_next_job[\s\S]*to service_role/);
  assert.match(sql, /grant execute on function public\.document_smart_archive_claim_job[\s\S]*to service_role/);
  assert.match(sql, /revoke all on function public\.document_upload_session_claim_next_job[\s\S]*from anon, authenticated/);
  assert.match(sql, /idx_document_upload_sessions_due_created/);
  assert.match(sql, /document_smart_archive_jobs_claimed_at/);
  assert.match(sql, /processing_lease_token/);
  assert.match(sql, /document_upload_session_touch_lease/);
  assert.match(sql, /document_upload_session_finish_job/);
  assert.match(sql, /document_smart_archive_finish_job/);
  assert.match(sql, /document_upload_session_claim_job\(/);
  assert.match(sql, /returns boolean/);
  assert.match(sql, /document_upload_session_apply_processing_result/);
  assert.match(sql, /document_smart_archive_touch_lease/);
  assert.match(sql, /document_smart_archive_apply_projection/);
});

test('269 file is checked into the repository migrations folder', () => {
  assertRepoMigrationCheckedIn('269_document_processing_claim_and_idle.sql', sql);
});

test('269 file is also expected in the canonical Zentax migrations folder', {
  skip: canonicalZentaxMigrationCheckSkip(),
}, () => {
  assertCanonicalZentaxMigrationMatchesRepo('269_document_processing_claim_and_idle.sql', sql);
});
