/**
 * PERF-01–21 source locks. Behavioral tests stay in domain specs.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const root = join(dir, '../..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

test('PERF-01 case tab loaders start inside ALS after workspace facts', () => {
  const src = read('src/domains/client-operations/client-operations.service.ts');
  const fn = src.slice(src.indexOf('export async function getClientOperationsCase'));
  const awaitFacts = fn.indexOf('const workspaceFacts = await workspaceFactsP');
  const als = fn.indexOf('return runCaseWorkspaceFacts');
  const tax = fn.indexOf('getClientTaxSettings');
  assert.ok(awaitFacts > 0 && als > awaitFacts && tax > als);
  assert.match(fn, /Independent of workspace ALS/);
});

test('PERF-02 registry live ACL uses Set.has and does not OR mutatedClientId', () => {
  const src = read('src/domains/client-operations/client-operations.service.ts');
  assert.match(src, /const authorizedSet = authorized === null \? null : new Set\(authorized\)/);
  assert.match(src, /authorizedSet\.has\(row\.client_id\)/);
  assert.doesNotMatch(src, /authorized\.includes\(row\.client_id\) \|\| row\.client_id === mutatedClientId/);
});

test('PERF-03 live load 289 is one-pass and service_role', () => {
  const sql = read('../../supabase/migrations/289_client_operations_registry_live_load_single_pass.sql');
  assert.match(sql, /jsonb_agg\(r\.row_json order by r\.updated_at desc, r\.client_id\)/);
  assert.match(sql, /filter \(where r\.setup_gap is not null\)/);
  assert.match(sql, /grant execute on function public\.client_operations_registry_live_load[\s\S]*to service_role/);
  assert.match(sql, /from public, anon, authenticated/);
});

test('PERF-04 jsonByteLength samples objects and fast-paths strings', () => {
  const obs = read('src/shared/observability.ts');
  assert.match(obs, /JSON_BYTE_LENGTH_SAMPLE_EVERY/);
  assert.match(obs, /typeof value === 'string'/);
  const metrics = read('src/shared/aggregate-payload-metrics.ts');
  assert.doesNotMatch(metrics, /jsonByteLength\(value\)/);
});

test('PERF-05 NI save uses atomic RPC', () => {
  const src = read('src/domains/client-operations/client-operations-self-employed-ni-month.service.ts');
  const sql = read('../../supabase/migrations/290_apply_self_employed_ni_month_atomic.sql');
  assert.match(src, /APPLY_SELF_EMPLOYED_NI_MONTH_ATOMIC_RPC/);
  assert.match(src, /NI_ATOMIC_RPC_REQUIRED/);
  assert.match(sql, /create or replace function public\.apply_self_employed_ni_month_atomic/);
  assert.match(sql, /insert into public\.audit_log/);
  assert.match(sql, /grant execute[\s\S]*to service_role/);
});

test('PERF-06 VAT facts are one nested client read plus 274/291 audit', () => {
  const src = read('src/domains/client-operations/client-obligations-tasks-core.service.ts');
  const fileFn = src.slice(src.indexOf('export async function fileClientOperationsPeriodVatObligation'));
  const sql = read('../../supabase/migrations/291_file_vat_obligation_with_filed_audit.sql');
  assert.match(fileFn, /loadCanonicalVatForClient/);
  assert.match(fileFn, /file_client_operations_period_vat_obligation_filed_audit/);
  assert.match(fileFn, /VAT_ATOMIC_AUDIT_RPC_REQUIRED/);
  assert.match(fileFn, /result\.audited !== true/);
  assert.match(src, /client_tax_settings\(vat_type,vat_frequency,vat_due_type\)/);
  assert.match(sql, /create or replace function public\.file_client_operations_period_vat_obligation_filed_audit/);
  assert.match(sql, /client_operations\.period_vat_obligation\.filed/);
  assert.match(sql, /get diagnostics v_audit_rows = row_count/i);
  assert.match(sql, /jsonb_build_object\('audited', v_audit_rows > 0\)/);
  assert.doesNotMatch(sql, /where not exists/i);
  assert.match(
    sql,
    /PERF-08\. Atomic VAT file \(214\) \+ pending Work Engine persist\. No audit_log/,
  );
  assert.doesNotMatch(
    fileFn.slice(0, fileFn.indexOf('const tax = await loadCanonicalVatForClient')),
    /await ensureClientInOrg/,
  );
});

test('PERF-08 annual access checks before schema probes', () => {
  const src = read('src/domains/client-operations/client-annual-report-tab.service.ts');
  const fn = src.slice(src.indexOf('export async function getAnnualTabReadModel'));
  const view = fn.indexOf('if (!canViewAnnualTab(ctx)) return null;');
  const probes = fn.indexOf('supportsAnnualScopeColumns()');
  assert.ok(view > 0 && probes > view);
  const copy = src.slice(src.indexOf("case 'copy_previous_capital_declaration'"));
  assert.match(copy, /Promise\.all\(\[/);
  assert.match(copy, /prevQ\.order\('tax_year'/);
});

test('PERF-16 registry remote search is two parallel queries merged name-first to 25', () => {
  const src = read('src/domains/client-operations/client-operations-registry-client-search.service.ts');
  assert.match(src, /\.ilike\('display_name', pattern\)/);
  assert.match(src, /registryTaxIdSearchNeedles/);
  assert.match(src, /\.or\(taxOr\)/);
  assert.match(src, /Promise\.all\(\[byName, byTax\]\)/);
  assert.match(src, /\.limit\(25\)/);
  assert.match(src, /matches\.length >= 25/);
  assert.doesNotMatch(src, /for \(const .+ of .+\.matches/);
});

test('PERF-17/18 SLA batch preloads items, policies, members', () => {
  const sla = read('src/domains/work-engine/work-engine.sla.service.ts');
  assert.match(sla, /resolveWorkTypePoliciesBatch/);
  assert.match(sla, /\.select\('\*'\)/);
  assert.match(sla, /workItem: workItemForSideEffects/);
  assert.match(sla, /orgMembers: opts\?\.orgMembers/);
  assert.doesNotMatch(sla, /await resolveWorkTypeSlaPolicy\(orgId, workType\)/);
});

test('PERF-19 DocFlow org list is one join', () => {
  const src = read('src/domains/docflow/docflow-communication-scheduler.service.ts');
  assert.match(src, /modules!inner\(code\)/);
  assert.match(src, /\.eq\('modules\.code', 'docflow'\)/);
  assert.doesNotMatch(src, /from\('modules'\)\.select\('id'\)\.eq\('code', 'docflow'\)/);
});

test('PERF-20 backup inventory is one json_build_object query', () => {
  const src = read('../backup-engine/src/dump.mjs');
  assert.match(src, /json_build_object/);
  assert.match(src, /public_policies/);
  assert.doesNotMatch(src, /for \(const \[key, sql\] of Object\.entries\(queries\)\)/);
});

test('PERF-21 independent probes run together', () => {
  const src = read('src/shared/independent-diagnostics.service.ts');
  assert.match(src, /Promise\.all\(\[postgresProbe, authProbe\]\)/);
  assert.match(src, /Promise\.all\(\[storageProbe, webProbe\]\)/);
  assert.match(src, /ok: circuit\.state !== 'open'/);
  assert.doesNotMatch(src, /Promise\.all\(\[\s*postgresProbe,\s*authProbe,\s*storageProbe,\s*webProbe/);
});
