import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const migration244 = readFileSync(
  join(dir, '../../../../supabase/migrations/244_client_operations_registry_presentation_and_case_facts_rpc.sql'),
  'utf8',
);
const migration246 = readFileSync(
  join(dir, '../../../../supabase/migrations/246_client_operations_auth_and_registry_period_rpc.sql'),
  'utf8',
);
const serviceSource = readFileSync(
  join(dir, '../../src/domains/client-operations/client-operations.service.ts'),
  'utf8',
);
const commands = readFileSync(
  join(dir, '../../src/domains/client-operations/client-operations-commands.service.ts'),
  'utf8',
);
const observability = readFileSync(
  join(dir, '../../src/shared/performance-observability.pure.ts'),
  'utf8',
);
const als = readFileSync(
  join(dir, '../../src/domains/client-operations/client-operations-case-workspace-als.ts'),
  'utf8',
);
const tabFacts = readFileSync(
  join(dir, '../../src/domains/client-operations/client-operations-tab-facts.rpc.ts'),
  'utf8',
);
const webRegistry = readFileSync(
  join(dir, '../../../web/src/pages/ClientOperationsRegistry.tsx'),
  'utf8',
);
const todoService = readFileSync(
  join(dir, '../../src/domains/client-operations/client-operations-todo.service.ts'),
  'utf8',
);
const auditEvents = readFileSync(join(dir, '../../src/shared/audit-events.ts'), 'utf8');

function registryFactsDollarBody(sql: string): string {
  const start = sql.search(/create or replace function public\.client_operations_registry_facts\(/i);
  assert.ok(start >= 0, 'registry facts function missing');
  const slice = sql.slice(start);
  const as = slice.indexOf('as $$');
  const end = slice.indexOf('$$;', as);
  assert.ok(as >= 0 && end > as, 'registry facts body missing');
  return slice.slice(as, end);
}

function bagWhere(sql: string, bag: string, alias: string): string {
  const marker = `'${bag}'`;
  const start = sql.indexOf(marker);
  assert.ok(start >= 0, `${bag} missing`);
  const from = sql.indexOf('from public.', start);
  const close = sql.indexOf('),', from);
  return sql.slice(from, close);
}

test('246 registry facts stay equivalent to 244 for history, obligations, itd and ni', () => {
  const body244 = registryFactsDollarBody(migration244).replace(/\r\n/g, '\n');
  const body246 = registryFactsDollarBody(migration246).replace(/\r\n/g, '\n');
  assert.equal(body246, body244);
  for (const body of [body244, body246]) {
    assert.doesNotMatch(bagWhere(body, 'snapshots_history', 'snap'), /operational_period_key\s*<=/);
    assert.doesNotMatch(bagWhere(body, 'obligations', 'o'), /o\.period_key\s*<=/);
    assert.doesNotMatch(bagWhere(body, 'itd_period_rows', 'r'), /r\.period_key\s*<=/);
    assert.doesNotMatch(bagWhere(body, 'ni_period_rows', 'r'), /r\.period_key\s*<=/);
    assert.match(bagWhere(body, 'custom_column_period_values', 'v'), /v\.operational_period_key <= p_period_key/);
    assert.match(bagWhere(body, 'ni_month_settings', 'n'), /n\.period_key <= p_period_key/);
  }
  assert.match(migration246, /p_client_ids uuid\[\] default null/);
  assert.doesNotMatch(body246, /insert into|update |delete from|sheet_kind|intakeWorkEvent|resolveReportingDue/i);
  assert.doesNotMatch(migration246, /grant execute on function public\.[a-z0-9_]+\([^)]*\) to authenticated/);
});

test('period switch does not wait for protected keys or user-column extras before registry RPC', () => {
  const fnStart = serviceSource.indexOf('async function buildClientOperationsRegistryPreSearchMaterialization');
  const fn = serviceSource.slice(fnStart, fnStart + 28000);
  assert.match(fn, /maybeHistorical/);
  assert.match(fn, /protectedWorkingPeriodKeys: \[\]/);
  assert.match(fn, /historical_sheet_skip_clients/);
  assert.match(fn, /reportingCalendarBundleP/);
  assert.match(fn, /bootPromise/);
  assert.doesNotMatch(
    fn.slice(fn.indexOf('const reportingCalendarBundleP'), fn.indexOf('const rpcFacts')),
    /sharedInputsPromise/,
  );
  assert.match(fn, /loadClientOperationsRegistryFactsRpc/);
});

test('frontend period switch remains a live GET with no period cache', () => {
  assert.match(webRegistry, /onPeriodChange/);
  assert.doesNotMatch(webRegistry, /paintedFromCache:\s*true/);
  assert.doesNotMatch(webRegistry, /sessionStorage|localStorage/);
});

test('case workspace stays ALS.run + 245 inline, no enterWith', () => {
  assert.match(serviceSource, /runCaseWorkspaceFacts\(orgId, clientId, workspaceFacts/);
  assert.match(als, /caseWorkspaceAls\.run\(/);
  assert.doesNotMatch(als, /enterWith\(/);
  assert.match(tabFacts, /CLIENT_OPERATIONS_CASE_WORKSPACE_INLINE_FACTS_RPC/);
  assert.doesNotMatch(tabFacts, /ttl|lru/i);
});

test('profile and tax commands still return the full refreshed case', () => {
  assert.match(commands, /getClientOperationsCase\(ctx, clientId\)/);
  assert.match(commands, /updateClientTaxSettings/);
  assert.match(commands, /refreshClientOperationsRegistryAfterMutation/);
  assert.doesNotMatch(commands, /router\.(patch|put)/i);
});

test('bulk ToDo ACL gate uses one org-scoped scan and bounded assignee scopes', () => {
  const fnStart = todoService.indexOf('export async function assertNoIncompatibleActiveTodosForHandlerChangeBulk');
  const fn = todoService.slice(fnStart, fnStart + 4500);
  assert.match(fn, /\.eq\('organization_id', params.organizationId\)/);
  assert.match(fn, /\.in\('client_id', clientIds\)/);
  assert.match(fn, /mapPool\(uniqueAssignees, 3/);
  assert.match(fn, /throwHandlerTodoConflict/);
  assert.match(todoService, /CLIENT_HANDLER_TODO_CONFLICT/);
  assert.match(fn, /assigneeWouldRetainClientAccessAfterHandlerChange/);
});

test('bulk handler assignment validates then writes one upsert and audits', () => {
  const bulkStart = serviceSource.indexOf('export async function bulkAssignClientHandler');
  const bulk = serviceSource.slice(bulkStart, bulkStart + 5000);
  assert.match(bulk, /\.eq\('organization_id', orgId\)/);
  assert.match(bulk, /ownedIds\.size !== clientIds\.length/);
  assert.match(bulk, /assertNoIncompatibleActiveTodosForHandlerChangeBulk/);
  assert.match(bulk, /\.upsert\(/);
  assert.match(bulk, /onConflict: 'organization_id,client_id'/);
  assert.match(bulk, /defaultToNull: false/);
  assert.match(bulk, /CLIENT_OPERATIONS_CLIENT_HANDLER_BULK_ASSIGNED/);
  assert.doesNotMatch(bulk, /for \(const clientId of clientIds\) \{\s*await upsertAssignedHandler/);
  const upsertBlock = bulk.slice(bulk.indexOf('.upsert('), bulk.indexOf('if (error) throw new AppError(500, error.message || \'Failed to save handlers\''));
  assert.doesNotMatch(
    upsertBlock,
    /business_type|payroll_flag|material_brought_flag|vat_status|income_tax_advance_status|national_insurance_status|notes_summary/,
  );
  const writeAt = bulk.indexOf('.upsert(');
  const auditAt = bulk.indexOf('CLIENT_OPERATIONS_CLIENT_HANDLER_BULK_ASSIGNED');
  assert.ok(writeAt >= 0 && auditAt > writeAt);
  assert.match(auditEvents, /if \(error\) \{\s*throw new Error/);
});

test('Client Operations does not host security RPCs or duplicate RBAC', () => {
  assert.doesNotMatch(serviceSource, /loadCoreRequestSecurityFactsRpc|loadCoreModuleGateFactsRpc/);
  assert.doesNotMatch(commands, /loadCoreRequestSecurityFactsRpc|loadCoreModuleGateFactsRpc/);
  assert.doesNotMatch(serviceSource, /expandRbacPermissionCodes|evaluateModuleEntitlement/);
});

test('observability lists 246 security RPCs', () => {
  assert.match(observability, /core_request_security_facts/);
  assert.match(observability, /core_module_gate_facts/);
  assert.match(observability, /client_operations_registry_facts/);
});
