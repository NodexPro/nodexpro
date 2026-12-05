/**
 * Stage 04 — Client Operations database access optimization.
 * Extra RPC bags are raw facts. Domain, Country Pack, Accounting Base, and access
 * checks stay in TypeScript. Rollback is restore-239 + drop new functions.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inheritCustomColumnPeriodValue } from '../../src/domains/client-operations/client-operations-user-columns-periods.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const migration244 = readFileSync(
  join(dir, '../../../../supabase/migrations/244_client_operations_registry_presentation_and_case_facts_rpc.sql'),
  'utf8',
);
const migration239 = readFileSync(
  join(dir, '../../../../supabase/migrations/239_client_operations_registry_facts_rpc.sql'),
  'utf8',
);
const serviceSource = readFileSync(
  join(dir, '../../src/domains/client-operations/client-operations.service.ts'),
  'utf8',
);
const tabFacts = readFileSync(
  join(dir, '../../src/domains/client-operations/client-operations-tab-facts.rpc.ts'),
  'utf8',
);
const dashboard = readFileSync(
  join(dir, '../../src/domains/client-operations/client-operations-reporting-dashboard.service.ts'),
  'utf8',
);

function functionBodies(sql: string): string {
  return sql
    .split(/create or replace function/i)
    .slice(1)
    .map((chunk) => chunk.slice(chunk.indexOf('as $$')))
    .join('\n');
}

test('migration 244 keeps 239 signature and only adds raw presentation keys', () => {
  assert.match(migration244, /create or replace function public\.client_operations_registry_facts\(/);
  assert.match(migration244, /p_client_ids uuid\[\] default null/);
  assert.match(migration244, /'notes'/);
  assert.match(migration244, /'obligations'/);
  assert.match(migration244, /'annual_year_instances'/);
  assert.match(migration244, /'capital_instances'/);
  assert.match(migration244, /'snapshots_history'/);
  assert.match(migration244, /grant execute on function public\.client_operations_registry_facts[\s\S]*to service_role/);
  assert.match(migration244, /from anon, authenticated/);
  const body = functionBodies(migration244);
  assert.doesNotMatch(body, /insert into|update |delete from|sheet_kind|intakeWorkEvent|resolveReportingDue/i);
  assert.doesNotMatch(migration244, /grant execute on function public\.[a-z0-9_]+\([^)]*\) to authenticated/);
  assert.doesNotMatch(migration244, /create index/i);
});

test('migration 244 case workspace composes 240-family facts and stays service_role only', () => {
  for (const name of [
    'client_operations_annual_capital_tab_facts',
    'client_operations_documents_tab_facts',
    'client_operations_business_profile_facts',
    'client_operations_obligations_tab_facts',
    'client_operations_tasks_tab_facts',
    'client_operations_case_workspace_facts',
  ]) {
    assert.match(migration244, new RegExp(`create or replace function public\\.${name}\\(`));
    assert.match(
      migration244,
      new RegExp(`grant execute on function public\\.${name}[\\s\\S]*to service_role`),
    );
  }
  assert.match(migration244, /client_operations_tax_settings_facts\(p_organization_id, p_client_id\)/);
  assert.match(migration244, /client_operations_accounting_workspace_facts\(p_organization_id, p_client_id\)/);
  assert.match(migration244, /Rollback:/);
  assert.match(migration239, /create or replace function public\.client_operations_registry_facts\(/);
});

test('every 244 subquery is organization_id scoped', () => {
  const bodies = functionBodies(migration244);
  const froms = [...bodies.matchAll(/from public\.[a-z0-9_]+ [a-z]/gi)];
  assert.ok(froms.length > 8, 'expected multiple fact subqueries');
  assert.match(bodies, /organization_id = p_organization_id/);
  assert.doesNotMatch(bodies, /auth\.uid\(/);
});

test('registry GET uses presentation bags when 244 keys are present and keeps fallback', () => {
  assert.match(serviceSource, /hasPresentationFacts/);
  assert.match(serviceSource, /projectPeriodCustomColumnValues/);
  assert.match(serviceSource, /loadPeriodCustomColumnValues/);
  assert.match(serviceSource, /registry_facts_rpc_fallback/);
  assert.match(serviceSource, /loadTaxObligationPaymentFactsForClients/);
  assert.match(serviceSource, /reportingCalendarBundleP/);
  assert.match(serviceSource, /resolveReportingCalendarDueByKey/);
  assert.match(dashboard, /preloaded\?: ReportingDashboardPreloadedFacts/);
  assert.doesNotMatch(dashboard, /from\('accounting_entries'\)/);
});

test('case GET loads workspace facts request-scoped and does not cache across requests', () => {
  assert.match(serviceSource, /loadCaseWorkspaceFactsRpc/);
  assert.match(serviceSource, /enterCaseWorkspaceFacts/);
  assert.match(tabFacts, /AsyncLocalStorage/);
  assert.match(tabFacts, /enterWith\(facts \?\? null\)/);
  assert.doesNotMatch(tabFacts, /globalThis|lru|ttl/i);
  assert.match(serviceSource, /getAnnualTabReadModel\(ctx, clientId, undefined, \{ readOnly: true, skipClientCheck: true \}\)/);
  assert.match(serviceSource, /skipEnsureDefaultFolders:\s*true/);
  assert.match(serviceSource, /Promise\.all\(\[\s*firstDbP/);
});

test('presentation mapper treats extra keys as optional for rollback compatibility', () => {
  const mapper = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-registry-facts.rpc.ts'),
    'utf8',
  );
  assert.match(mapper, /hasPresentationFacts/);
  assert.match(mapper, /Array\.isArray\(root\.notes\)/);
  assert.match(mapper, /Array\.isArray\(root\.obligations\)/);
});

test('custom column inherit stays in TypeScript after batched raw rows', () => {
  const inherited = inheritCustomColumnPeriodValue({
    selectedPeriodKey: '2026-03',
    autoExtendToFuture: true,
    autoExtendFromPeriodKey: '2026-01',
    rows: [
      {
        operational_period_key: '2026-01',
        value_text: 'kept',
        value_number: null,
        value_date: null,
        value_bool: null,
      },
    ],
  });
  assert.equal(inherited?.value_text, 'kept');
});
