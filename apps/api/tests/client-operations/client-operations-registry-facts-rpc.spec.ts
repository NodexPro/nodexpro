import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = dirname(fileURLToPath(import.meta.url));
const migration = readFileSync(
  join(dir, '../../../../supabase/migrations/239_client_operations_registry_facts_rpc.sql'),
  'utf8',
);
const serviceSource = readFileSync(
  join(dir, '../../src/domains/client-operations/client-operations.service.ts'),
  'utf8',
);
const routesSource = readFileSync(
  join(dir, '../../src/domains/client-operations/client-operations.routes.ts'),
  'utf8',
);

test('migration 239 is a facts-only RPC with service_role execute', () => {
  assert.match(migration, /create or replace function public\.client_operations_registry_facts\(/);
  assert.match(migration, /revoke all on function public\.client_operations_registry_facts/);
  assert.match(migration, /from anon, authenticated/);
  assert.match(migration, /grant execute on function public\.client_operations_registry_facts[\s\S]*to service_role/);
  const body = migration.slice(migration.indexOf('as $$'));
  assert.doesNotMatch(body, /due_date|sheet_kind|work_engine|intakeWorkEvent/i);
  assert.match(migration, /No business rules/);
});

test('GET registry uses RPC with PostgREST fallback', () => {
  assert.match(serviceSource, /loadClientOperationsRegistryFactsRpc/);
  assert.match(serviceSource, /registry_facts_rpc_fallback/);
  assert.match(serviceSource, /rpcFacts\.clients/);
});

test('client-search is a slim GET aggregate, not the full registry', () => {
  assert.match(routesSource, /router\.get\('\/registry\/client-search'/);
  assert.match(routesSource, /searchClientOperationsRegistryClients/);
});

test('facts mapper is TypeScript-owned and does not encode due dates', () => {
  const mapper = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-registry-facts.rpc.ts'),
    'utf8',
  );
  assert.match(mapper, /export function mapClientOperationsRegistryFactsJson/);
  assert.match(mapper, /isSupabaseMissingRpcError/);
  assert.doesNotMatch(mapper, /sheet_kind|intakeWorkEvent|resolveReportingDueDatesBatch/);
});
