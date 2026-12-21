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
const repoRoot = join(dir, '../../../..');
const migration244 = readFileSync(
  join(repoRoot, 'supabase/migrations/244_client_operations_registry_presentation_and_case_facts_rpc.sql'),
  'utf8',
);
const migration245 = readFileSync(
  join(repoRoot, 'supabase/migrations/245_client_operations_case_workspace_inline_facts_rpc.sql'),
  'utf8',
);
const migration246 = readFileSync(
  join(repoRoot, 'supabase/migrations/246_client_operations_auth_and_registry_period_rpc.sql'),
  'utf8',
);
const migration247 = readFileSync(
  join(repoRoot, 'supabase/migrations/247_client_operations_quick_profile_and_handler_audit.sql'),
  'utf8',
);
const authRoutes = readFileSync(join(dir, '../../src/domains/auth/auth.routes.ts'), 'utf8');
const authMiddleware = readFileSync(join(dir, '../../src/middleware/auth.ts'), 'utf8');
const serviceSource = readFileSync(
  join(dir, '../../src/domains/client-operations/client-operations.service.ts'),
  'utf8',
);
const qpService = readFileSync(
  join(dir, '../../src/domains/client-operations/client-operations-client-quick-profile.service.ts'),
  'utf8',
);
const countryPack = readFileSync(
  join(dir, '../../src/domains/country-pack/organization-country.service.ts'),
  'utf8',
);
const sessionPrefs = readFileSync(join(dir, '../../src/domains/auth/session-preferences.service.ts'), 'utf8');
const entitlement = readFileSync(join(dir, '../../src/domains/modules/entitlement.service.ts'), 'utf8');
const webRegistry = readFileSync(join(dir, '../../../web/src/pages/ClientOperationsRegistry.tsx'), 'utf8');

test('247 exists and does not rewrite 244/245/246', () => {
  assert.match(migration247, /client_operations_quick_profile_facts/);
  assert.match(migration247, /assign_client_operations_handlers_with_audit/);
  assert.match(migration247, /insert into public\.audit_log/);
  assert.match(migration247, /on conflict \(organization_id, client_id\) do update/);
  assert.match(migration247, /assigned_handler_user_id = excluded.assigned_handler_user_id/);
  assert.doesNotMatch(migration247, /grant execute[\s\S]*to authenticated/);
  assert.match(migration244, /client_operations_registry_facts/);
  assert.match(migration245, /client_operations_case_workspace/);
  assert.match(migration246, /core_request_security_facts/);
  assert.doesNotMatch(migration247, /create or replace function public\.client_operations_registry_facts/);
  assert.doesNotMatch(migration247, /core_request_security_facts/);
});

test('quick-profile skips duplicate ACL and loads facts+ruleset together', () => {
  assert.match(qpService, /isCurrentAuthorizedClient/);
  assert.match(qpService, /loadClientOperationsQuickProfileFacts/);
  assert.match(
    qpService,
    /const \[facts, orgRuleset\] = await Promise\.all\(\[[\s\S]*loadClientOperationsQuickProfileFacts[\s\S]*resolveOrganizationActiveRuleset/,
  );
  assert.doesNotMatch(qpService, /getClientOperationsCase/);
});

test('registry facts RPC starts before awaiting work-start', () => {
  const fnStart = serviceSource.indexOf('async function buildClientOperationsRegistryPreSearchMaterialization');
  const fn = serviceSource.slice(fnStart, fnStart + 36000);
  const rpcStart = fn.indexOf('const registryFactsPromise');
  const workStartAwait = fn.indexOf('await officeWorkStartPromise');
  assert.ok(rpcStart >= 0 && workStartAwait > rpcStart);
  assert.match(fn, /reportingRulesetPromise/);
  assert.match(fn, /paymentFactsEarlyP/);
  assert.match(fn, /preloadedChrome/);
  assert.match(fn, /registry_chrome_rpc/);
  assert.doesNotMatch(webRegistry, /sessionStorage|localStorage/);
  assert.doesNotMatch(webRegistry, /paintedFromCache:\s*true/);
  assert.doesNotMatch(fn, /printable_report|getClientOperationsPrintableReport/);
});

test('country pack happy path overlaps pack, configured ruleset, and date ruleset', () => {
  assert.match(
    countryPack,
    /const \[pack, activeRuleset, resolvedForDate\] = await Promise\.all\(\[[\s\S]*getCountryPack[\s\S]*getRulesetById[\s\S]*resolveActiveRulesetByDate/,
  );
});

test('bulk handler write and audit share one RPC with table fallback', () => {
  const bulkStart = serviceSource.indexOf('export async function bulkAssignClientHandler');
  const bulk = serviceSource.slice(bulkStart, bulkStart + 7000);
  assert.match(bulk, /assign_client_operations_handlers_with_audit/);
  assert.match(bulk, /isSupabaseMissingRpcError/);
  assert.match(bulk, /\.upsert\(/);
  assert.match(bulk, /defaultToNull: false/);
  assert.match(bulk, /CLIENT_OPERATIONS_CLIENT_HANDLER_BULK_ASSIGNED/);
  assert.match(bulk, /assertNoIncompatibleActiveTodosForHandlerChangeBulk/);
  const rpcAt = bulk.indexOf('assign_client_operations_handlers_with_audit');
  const fallbackUpsert = bulk.indexOf('.upsert(');
  assert.ok(rpcAt >= 0 && fallbackUpsert > rpcAt);
});

test('session identity bootstrap prefetches MFA; handler reuses this-request facts', () => {
  assert.match(authMiddleware, /identityBootstrap/);
  assert.match(authMiddleware, /sessionMfaFactsPromise/);
  assert.match(authMiddleware, /sessionMfaListed/);
  assert.match(authRoutes, /ctx.sessionMfaListed !== undefined/);
  assert.match(authRoutes, /listFactors/);
  assert.match(authRoutes, /isHighRiskLoginPending/);
});

test('session org modules and income overlap org-id listing; catalog seed skipped', () => {
  assert.match(
    authRoutes,
    /Promise\.all\(\[[\s\S]*listUserActiveOrganizationIds[\s\S]*loadSessionPreferenceSlices[\s\S]*isIncomeOnboardingComplete/,
  );
  assert.match(sessionPrefs, /skipCatalogSeed: true/);
  assert.match(entitlement, /catalogFromEmbed/);
});

test('247 file is checked into the repository migrations folder', () => {
  assertRepoMigrationCheckedIn('247_client_operations_quick_profile_and_handler_audit.sql', migration247);
});

test('247 file is also expected in the canonical Zentax migrations folder', {
  skip: canonicalZentaxMigrationCheckSkip(),
}, () => {
  assertCanonicalZentaxMigrationMatchesRepo(
    '247_client_operations_quick_profile_and_handler_audit.sql',
    migration247,
  );
});
