import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(dir, '../../../..');
const sqlPath = join(repoRoot, 'supabase/migrations/288_client_operations_registry_live_rows.sql');
const sql = readFileSync(sqlPath, 'utf8');
const api = readFileSync(
  join(repoRoot, 'apps/api/src/domains/client-operations/client-operations-registry-live-rows.service.ts'),
  'utf8',
);

test('288 live registry rows are tenant-scoped, FORCE RLS, service_role only', () => {
  assert.equal(existsSync(sqlPath), true);
  assert.match(sql, /client_operations_registry_live_rows/);
  assert.match(sql, /force row level security/);
  assert.match(sql, /organization_id = p_organization_id/);
  assert.match(sql, /on conflict \(organization_id, operational_period_key, workspace_key, client_id\)/);
  assert.match(sql, /grant execute[\s\S]*to service_role/);
  assert.doesNotMatch(sql, /grant execute[\s\S]*to authenticated/i);
  assert.match(api, /CLIENT_OPERATIONS_REGISTRY_LIVE_UPSERT_RPC/);
  assert.match(api, /p_organization_id/);
});

test('288 GET is read-only; commands persist live rows and keep per-client upsert', () => {
  const service = readFileSync(
    join(repoRoot, 'apps/api/src/domains/client-operations/client-operations.service.ts'),
    'utf8',
  );
  const listFn = service.slice(
    service.indexOf('export async function listClientOperationsRegistry'),
    service.indexOf('export async function refreshClientOperationsRegistryAfterMutation'),
  );
  assert.match(sql, /GET is read-only \(no persist\)/);
  assert.match(listFn, /!usedLiveIncremental && mutatedClientId/);
  assert.match(listFn, /upsertClientOperationsRegistryLiveRow/);
  assert.match(listFn, /onlyClientIds:\s*\[mutatedClientId\]/);
  assert.match(listFn, /spliceClientRowIntoRegistryMaterialization/);
  assert.doesNotMatch(service, /peekRegistryViewerSnapshot/);
});

test('288 same-client upsert is observed-at CAS and does not overwrite a newer save', () => {
  const service = readFileSync(
    join(repoRoot, 'apps/api/src/domains/client-operations/client-operations.service.ts'),
    'utf8',
  );
  const listFn = service.slice(
    service.indexOf('export async function listClientOperationsRegistry'),
    service.indexOf('export async function refreshClientOperationsRegistryAfterMutation'),
  );
  const upsertFn = sql.slice(
    sql.indexOf('create or replace function public.client_operations_registry_live_upsert_one'),
    sql.indexOf('revoke all on function public.client_operations_registry_live_load'),
  );
  const api = readFileSync(
    join(repoRoot, 'apps/api/src/domains/client-operations/client-operations-registry-live-rows.service.ts'),
    'utf8',
  );
  assert.match(upsertFn, /p_observed_at timestamptz/);
  assert.match(upsertFn, /updated_at < v_observed/);
  assert.match(upsertFn, /on conflict \(organization_id, operational_period_key, workspace_key, client_id\) do update/);
  assert.doesNotMatch(
    upsertFn,
    /on conflict \(organization_id, operational_period_key, workspace_key, client_id\) do update\s+set row_json = excluded\.row_json,\s+setup_gap = excluded\.setup_gap,\s+updated_at = excluded\.updated_at;/,
  );
  assert.match(api, /p_observed_at/);
  assert.match(listFn, /observedAt: liveForMutation/);
  assert.match(
    sql,
    /grant execute[\s\S]*client_operations_registry_live_upsert_one\(uuid, text, text, uuid, jsonb, jsonb, timestamptz\)[\s\S]*to service_role/,
  );
  assert.doesNotMatch(sql, /grant execute[\s\S]*to authenticated/i);
  assert.doesNotMatch(service, /runExclusiveByKey\(snapshotKey/);
});

test('288 cold replace is snapshot-CAS and does not wipe concurrent upserts', () => {
  const service = readFileSync(
    join(repoRoot, 'apps/api/src/domains/client-operations/client-operations.service.ts'),
    'utf8',
  );
  const listFn = service.slice(
    service.indexOf('export async function listClientOperationsRegistry'),
    service.indexOf('export async function refreshClientOperationsRegistryAfterMutation'),
  );
  const api = readFileSync(
    join(repoRoot, 'apps/api/src/domains/client-operations/client-operations-registry-live-rows.service.ts'),
    'utf8',
  );
  assert.match(sql, /p_snapshot_at timestamptz/);
  assert.match(sql, /updated_at < v_snapshot/);
  assert.match(sql, /on conflict \(organization_id, operational_period_key, workspace_key, client_id\) do update/);
  assert.match(sql, /'as_of', clock_timestamp\(\)/);
  assert.match(sql, /organization_id = p_organization_id/);
  assert.doesNotMatch(
    sql,
    /delete from public\.client_operations_registry_live_rows\s+where organization_id = p_organization_id\s+and operational_period_key = btrim\(p_operational_period_key\)\s+and workspace_key = btrim\(p_workspace_key\);/,
  );
  assert.match(api, /p_snapshot_at/);
  assert.match(listFn, /snapshotAt: liveForMutation\?\.as_of/);
  assert.match(sql, /grant execute[\s\S]*client_operations_registry_live_replace\(uuid, text, text, jsonb, jsonb, jsonb, timestamptz\)[\s\S]*to service_role/);
  assert.doesNotMatch(sql, /grant execute[\s\S]*to authenticated/i);
});

test('288 live setup_gap is the full ClientOperationsClientNeedingSetup aggregate', () => {
  assert.match(api, /readClientOperationsClientNeedingSetup/);
  assert.match(api, /clients_needing_setup: ClientOperationsClientNeedingSetup\[\]/);
  assert.match(api, /clientsNeedingSetup\?: ClientOperationsClientNeedingSetup\[\]/);
  assert.match(api, /setupGap\?: ClientOperationsClientNeedingSetup \| null/);
  assert.doesNotMatch(api, /clients_needing_setup: Array<\{ client_id: string \}>/);
  assert.doesNotMatch(api, /setupGap\?: \{ client_id: string \}/);
});
