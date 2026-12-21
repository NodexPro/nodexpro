import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertCanonicalZentaxMigrationMatchesRepo,
  assertRepoMigrationCheckedIn,
  canonicalZentaxMigrationCheckSkip,
} from '../helpers/canonical-zentax-migrations.js';

const dir = dirname(fileURLToPath(import.meta.url));
const migration264 = readFileSync(
  join(dir, '../../../../supabase/migrations/264_apply_annual_document_command_atomic.sql'),
  'utf8',
);
const rpcSrc = readFileSync(
  join(dir, '../../src/domains/client-operations/client-annual-document-command.rpc.ts'),
  'utf8',
);
const annualSrc = readFileSync(
  join(dir, '../../src/domains/client-operations/client-annual-report-tab.service.ts'),
  'utf8',
);

test('264 RPC locks profile, applies mutation, persists pending work_event, then bumps OCC', () => {
  const fnStart = migration264.indexOf('create or replace function public.apply_annual_document_command_atomic');
  const fn = migration264.slice(fnStart);
  const lockIdx = fn.indexOf('for update');
  const conflictIdx = fn.indexOf("raise exception 'ANNUAL_DOCUMENT_VERSION_CONFLICT'");
  const insertWeIdx = fn.indexOf("insert into public.work_events");
  const bumpIdx = fn.lastIndexOf('read_model_version = v_next_version');
  assert.ok(lockIdx > 0);
  assert.ok(conflictIdx > lockIdx);
  assert.ok(insertWeIdx > conflictIdx);
  assert.ok(bumpIdx > insertWeIdx);
  assert.match(fn, /accepted_pending_mapping/);
  assert.match(fn, /processing_status[\s\S]*'accepted'/);
  assert.match(fn, /p_organization_id/);
  assert.match(fn, /p_client_id/);
  assert.match(fn, /file_assets f[\s\S]*f\.organization_id = p_organization_id/);
  assert.match(fn, /grant execute[\s\S]*to service_role/);
  assert.match(fn, /revoke all on function[\s\S]*from anon, authenticated/);
  assert.match(fn, /Do not apply until owner review/);
  assert.doesNotMatch(fn, /retractUnmappedPendingWorkEvent/);
});

test('last missing document does not insert a new Work Engine event; existing event is reused by dedup', () => {
  const fn = migration264.slice(migration264.indexOf('v_missing :='));
  const missingIdx = fn.indexOf('v_missing :=');
  const insertIdx = fn.indexOf("insert into public.work_events");
  const ifMissingIdx = fn.indexOf('if v_missing then');
  assert.ok(missingIdx >= 0 && ifMissingIdx > missingIdx && insertIdx > ifMissingIdx);
  assert.match(fn, /r\.received is not true or r\.file_asset_id is null/);
  assert.match(fn, /e\.idempotency_key = v_dedup/);
  assert.match(fn, /v_already := true/);
  assert.doesNotMatch(fn, /delete from public\.work_events/);
  assert.doesNotMatch(fn, /work_items/);
});

test('complete after RPC rollback reuses the same file_asset and allows a completed session', () => {
  const completeFn = annualSrc.slice(annualSrc.indexOf('async function completeAnnualDocumentDirectUpload'));
  const insertFn = annualSrc.slice(annualSrc.indexOf('async function insertAnnualFileAssetFromBuffer'));
  const coreSchema = readFileSync(join(dir, '../../../../supabase/migrations/001_core_schema.sql'), 'utf8');
  const gateSrc = readFileSync(
    join(dir, '../../src/domains/documents/document-direct-upload.pure.ts'),
    'utf8',
  );
  assert.match(completeFn, /if \(session\.file_asset_id\)/);
  assert.match(completeFn, /\.eq\('storage_key', storageKey\)/);
  assert.match(insertFn, /isSupabaseUniqueViolation/);
  assert.match(coreSchema, /unique\(organization_id, storage_key\)/);
  assert.match(gateSrc, /input\.status === 'completed'\) return \{ ok: true, idempotent: true \}/);
  assert.match(annualSrc, /upsert: false/);
});

test('annual document command fail-closes when the atomic RPC is missing', () => {
  assert.match(rpcSrc, /APPLY_ANNUAL_DOCUMENT_COMMAND_ATOMIC_RPC/);
  assert.match(rpcSrc, /isSupabaseMissingRpcError/);
  assert.match(rpcSrc, /ANNUAL_DOCUMENT_COMMAND_RPC_UNAVAILABLE/);
  assert.doesNotMatch(rpcSrc, /upsertAnnual|fallback/);
  assert.match(annualSrc, /applyAnnualDocumentCommandAtomic/);
  assert.doesNotMatch(annualSrc, /retractUnmappedPendingWorkEvent/);
  assert.doesNotMatch(annualSrc, /syncAnnualScopeMaterialWorkEvent/);
});

test('tenant isolation, RBAC, RLS and audit stay on the command path', () => {
  const routesSrc = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations.routes.ts'),
    'utf8',
  );
  assert.match(annualSrc, /canEditAnnualTab\(ctx\)/);
  assert.match(annualSrc, /annual_report_tab\.edit/);
  assert.match(annualSrc, /AUDIT_ACTIONS\.CLIENT_ANNUAL_REPORT_UPDATED/);
  assert.match(annualSrc, /AUDIT_ACTIONS\.WORK_EVENT_RECEIVED/);
  assert.match(annualSrc, /ensureClientInOrg/);
  assert.match(routesSrc, /requirePermission\('annual_report_tab\.edit', 'client_operations\.edit'\)/);
  assert.match(migration264, /organization_memberships m/);
  assert.match(migration264, /c\.organization_id = p_organization_id/);
  assert.match(migration264, /work_events[\s\S]*p_organization_id[\s\S]*p_client_id/);
  const insertDoc = migration264.slice(
    migration264.indexOf("if v_kind = 'insert_document_row'"),
    migration264.indexOf("elsif v_kind = 'update_document_row'"),
  );
  const insertSub = migration264.slice(
    migration264.indexOf("elsif v_kind = 'insert_submission_row'"),
    migration264.indexOf("elsif v_kind = 'update_submission_row'"),
  );
  assert.match(insertDoc, /file_assets f[\s\S]*f\.organization_id = p_organization_id/);
  assert.match(insertSub, /file_assets f[\s\S]*f\.organization_id = p_organization_id/);
  assert.match(rpcSrc, /source_module: 'client_operations'/);
  assert.match(rpcSrc, /workEngineIntakeDedupKey/);
});

test('264 file is checked into the repository migrations folder', () => {
  assertRepoMigrationCheckedIn('264_apply_annual_document_command_atomic.sql', migration264);
});

test('264 file is also expected in the canonical Zentax migrations folder', {
  skip: canonicalZentaxMigrationCheckSkip(),
}, () => {
  assertCanonicalZentaxMigrationMatchesRepo('264_apply_annual_document_command_atomic.sql', migration264);
});
