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
const alsSource = readFileSync(
  join(dir, '../../src/domains/client-operations/client-operations-case-workspace-als.ts'),
  'utf8',
);
const migration245 = readFileSync(
  join(dir, '../../../../supabase/migrations/245_client_operations_case_workspace_inline_facts_rpc.sql'),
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
  assert.match(serviceSource, /maybeHistorical/);
  assert.match(dashboard, /preloaded\?: ReportingDashboardPreloadedFacts/);
  assert.doesNotMatch(dashboard, /from\('accounting_entries'\)/);
});

test('case GET binds workspace facts with AsyncLocalStorage.run and both identities', () => {
  assert.match(serviceSource, /loadCaseWorkspaceFactsRpc/);
  assert.match(serviceSource, /runCaseWorkspaceFacts\(orgId, clientId, workspaceFacts/);
  assert.doesNotMatch(serviceSource, /enterCaseWorkspaceFacts|enterWith\(/);
  assert.match(alsSource, /caseWorkspaceAls\.run\(/);
  assert.doesNotMatch(alsSource, /enterWith\(/);
  assert.match(alsSource, /store\.organizationId !== org \|\| store\.clientId !== id/);
  assert.doesNotMatch(tabFacts, /globalThis|lru|ttl/i);
  assert.match(tabFacts, /peekCaseWorkspaceFacts<ClientOperationsCaseWorkspaceFacts>\(organizationId, clientId\)/);
  assert.doesNotMatch(tabFacts, /peekCaseWorkspaceFacts\(\)/);
  assert.match(serviceSource, /getAnnualTabReadModel\(ctx, clientId, undefined, \{ readOnly: true, skipClientCheck: true, share: annualShare \}\)/);
  const beforeWorkspace = serviceSource.slice(
    serviceSource.indexOf('export async function getClientOperationsCase'),
    serviceSource.indexOf('const workspaceFacts = await workspaceFactsP'),
  );
  assert.match(beforeWorkspace, /primeAnnualCapitalShare\(orgId, clientId, annualShare\)/);
  assert.match(beforeWorkspace, /getClientHistoryTabReadModel/);
  assert.match(serviceSource, /skipEnsureDefaultFolders:\s*true/);
  assert.match(serviceSource, /Promise\.all\(\[\s*firstDbP/);
});

test('case workspace prefers 245 inline RPC and never opens a 12-way PostgREST fan-out', () => {
  const loadStart = tabFacts.indexOf('export async function loadCaseWorkspaceFactsRpc');
  const fallbackStart = tabFacts.indexOf('async function loadCaseWorkspaceFactsGroupedFallback');
  const loadFn = tabFacts.slice(loadStart, fallbackStart);
  const fallbackFn = tabFacts.slice(fallbackStart, fallbackStart + 5500);
  assert.match(tabFacts, /CASE_WORKSPACE_FALLBACK_CONCURRENCY = 3/);
  assert.match(loadFn, /CLIENT_OPERATIONS_CASE_WORKSPACE_INLINE_FACTS_RPC/);
  assert.doesNotMatch(loadFn, /rpcJson\(CLIENT_OPERATIONS_CASE_WORKSPACE_FACTS_RPC/);
  assert.doesNotMatch(loadFn, /Promise\.all\(/);
  assert.match(fallbackFn, /mapPool\(siblingJobs, CASE_WORKSPACE_FALLBACK_CONCURRENCY/);
  assert.match(fallbackFn, /CLIENT_OPERATIONS_TAX_SETTINGS_FACTS_RPC/);
  assert.match(fallbackFn, /CLIENT_OPERATIONS_ACCOUNTING_WORKSPACE_FACTS_RPC/);
  assert.match(fallbackFn, /CLIENT_OPERATIONS_ANNUAL_CAPITAL_TAB_FACTS_RPC/);
  assert.match(fallbackFn, /CLIENT_OPERATIONS_OBLIGATIONS_TAB_FACTS_RPC/);
  assert.doesNotMatch(fallbackFn, /rpcJson\(CLIENT_OPERATIONS_CASE_WORKSPACE_FACTS_RPC/);
  assert.doesNotMatch(fallbackFn, /rpcJson\(CLIENT_OPERATIONS_CASE_WORKSPACE_INLINE_FACTS_RPC/);
  assert.match(tabFacts, /peeked && peeked\.tax !== undefined/);
  assert.match(tabFacts, /peeked && peeked\.accounting !== undefined/);
});

test('migration 245 inlines case workspace without nested 240-family calls', () => {
  assert.match(migration245, /create or replace function public\.client_operations_case_workspace_inline_facts\(/);
  assert.match(migration245, /language sql/);
  assert.match(migration245, /security definer/);
  assert.match(migration245, /as materialized \(/);
  assert.match(migration245, /grant execute on function public\.client_operations_case_workspace_inline_facts[\s\S]*to service_role/);
  assert.match(migration245, /from anon, authenticated/);
  assert.doesNotMatch(migration245, /grant execute on function public\.[a-z0-9_]+\([^)]*\) to authenticated/);
  assert.doesNotMatch(migration245, /create index/i);
  assert.doesNotMatch(migration245, /insert into|update |delete from/i);
  for (const nested of [
    'client_operations_tax_settings_facts(',
    'client_operations_accounting_workspace_facts(',
    'client_operations_payroll_tab_facts(',
    'client_operations_fees_tab_facts(',
    'client_operations_annual_capital_tab_facts(',
    'client_operations_documents_tab_facts(',
    'client_operations_business_profile_facts(',
    'client_operations_obligations_tab_facts(',
    'client_operations_tasks_tab_facts(',
    'client_operations_case_workspace_facts(',
  ]) {
    assert.doesNotMatch(migration245, new RegExp(nested.replace('(', '\\(')));
  }
  const bodies = functionBodies(migration245);
  assert.match(bodies, /organization_id = p_organization_id/);
  assert.doesNotMatch(bodies, /auth\.uid\(/);
  assert.match(migration244, /client_operations_tax_settings_facts\(p_organization_id, p_client_id\)/);
  const observability = readFileSync(
    join(dir, '../../src/shared/performance-observability.pure.ts'),
    'utf8',
  );
  assert.match(observability, /client_operations_case_workspace_inline_facts/);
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

test('accounting commands log named_command vs refreshed_aggregate separately', () => {
  const commands = readFileSync(
    join(dir, '../../src/domains/client-operations/client-accounting-commands.service.ts'),
    'utf8',
  );
  assert.match(commands, /timer\.mark\('named_command'\)/);
  assert.match(commands, /timer\.mark\('refreshed_aggregate'\)/);
  assert.match(commands, /event: 'accounting_command'/);
  assert.match(commands, /rebuildTab: false/);
});

test('named commands time write vs refreshed aggregate without a second GET', () => {
  const routes = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations.routes.ts'),
    'utf8',
  );
  const tax = readFileSync(
    join(dir, '../../src/domains/client-operations/client-tax-commands.service.ts'),
    'utf8',
  );
  const obligations = readFileSync(
    join(dir, '../../src/domains/client-operations/client-obligations-tasks-core.service.ts'),
    'utf8',
  );
  assert.match(obligations, /peekCaseWorkspaceFacts<[\s\S]*?>\(orgId, clientId\)/);
  assert.match(obligations, /peekedFacts && peekedFacts\.obligations !== undefined/);
  assert.doesNotMatch(obligations, /peekCaseWorkspaceFacts\(\)/);
  const accountingSave = readFileSync(
    join(dir, '../../src/domains/client-operations/client-accounting-tab.service.ts'),
    'utf8',
  );
  assert.match(routes, /runCommandThenRefreshedCase/);
  assert.match(routes, /event: 'fees_command'/);
  assert.match(routes, /event: 'payroll_command'/);
  assert.match(routes, /event: 'documents_command'/);
  assert.match(routes, /event: 'obligations_command'/);
  assert.match(tax, /timer\.mark\('update_tax_settings'\)/);
  assert.match(tax, /timer\.mark\('recompute_obligations'\)/);
  assert.match(tax, /timer\.mark\('refreshed_aggregates'\)/);
  const recomputeStart = obligations.indexOf('async function recomputeClientObligationsAndTasksForOrg');
  const recompute = obligations.slice(recomputeStart, recomputeStart + 1800);
  assert.match(recompute, /Promise\.all\(\[profileP, currentP\]\)/);
  assert.match(recompute, /await buildRelevantObligations/);
  assert.match(obligations, /for \(const item of await Promise\.all\(dueLookups\)\)/);
  const saveStart = accountingSave.indexOf('export async function saveAccountingBlock');
  const saveFn = accountingSave.slice(saveStart, saveStart + 900);
  assert.match(saveFn, /mainBusinessTypeP/);
  assert.match(saveFn, /getOrCreateParent/);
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
