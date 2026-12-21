import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  canReusePreloadedSessionShellFacts,
  loadSessionShellFactsSafe,
  mapCoreSessionShellFactsJson,
} from '../../src/domains/auth/core-session-shell-facts.pure.js';
import { totpFactorIdsFromListed } from '../../src/shared/mfa-session-state.pure.js';
import {
  assertCanonicalZentaxMigrationMatchesRepo,
  canonicalZentaxMigrationCheckSkip,
} from '../helpers/canonical-zentax-migrations.js';

const dir = dirname(fileURLToPath(import.meta.url));

test('session shell mapper keeps raw bags and does not expand RBAC', () => {
  const mapped = mapCoreSessionShellFactsJson({
    user_prefs: {
      timezone: 'Asia/Jerusalem',
      date_format: 'DD/MM/YYYY',
      display_currency_code: 'ILS',
      ui_language: 'he',
      active_organization_id: 'org-1',
    },
    organizations: [{ id: 'org-1', name: 'Office', country_code: 'IL', timezone: 'Asia/Jerusalem' }],
    country_settings: { settings_status: 'active', country_code: 'IL' },
    login_emails: [{ email: 'a@example.com', status: 'verified' }],
    organization_modules: [
      { module_id: 'm1', code: 'client-operations', nav_path: '/m/client-operations', nav_label: 'CO', nav_order: 1, is_system: false, is_active: true },
    ],
    subscriptions: [{ module_id: 'm1', status: 'active', ends_at: null, trial_ends_at: null }],
    trial_valid: true,
    member_module_ids: ['m1'],
    countries: [{ code: 'IL', name: 'Israel', status: 'active' }],
  });
  assert.equal(mapped?.user_prefs.active_organization_id, 'org-1');
  assert.equal(mapped?.organizations[0]?.id, 'org-1');
  assert.equal(mapped?.trial_valid, true);
  assert.deepEqual(mapped?.member_module_ids, ['m1']);
  assert.equal(mapped?.organization_modules[0]?.code, 'client-operations');
});

test('migration 270 is service_role SECURITY DEFINER with live trial_scope and MFA prompt action', () => {
  const sql = readFileSync(
    join(dir, '../../../../supabase/migrations/270_core_session_and_mfa_facts.sql'),
    'utf8',
  );
  assert.match(sql, /create or replace function public\.core_session_shell_facts\(/);
  assert.match(sql, /create or replace function public\.core_mfa_account_facts\(/);
  assert.match(sql, /security definer/);
  assert.match(sql, /set search_path = public/);
  assert.match(sql, /grant execute on function public\.core_session_shell_facts[\s\S]*to service_role/);
  assert.match(sql, /grant execute on function public\.core_mfa_account_facts[\s\S]*to service_role/);
  assert.match(sql, /revoke all on function public\.core_session_shell_facts[\s\S]*from anon, authenticated/);
  assert.match(sql, /trial_scope = 'full_platform'/);
  assert.match(sql, /security\.mfa_prompt_acknowledged/);
  assert.match(sql, /app_user_active/);
  assert.match(sql, /allowed_orgs/);
  assert.match(sql, /status = 'active'/);
  assert.match(sql, /limit 20/);
  assert.doesNotMatch(sql, /set work_mem/i);
});

test('270 file is also expected in the canonical Zentax migrations folder', {
  skip: canonicalZentaxMigrationCheckSkip(),
}, () => {
  const sql = readFileSync(
    join(dir, '../../../../supabase/migrations/270_core_session_and_mfa_facts.sql'),
    'utf8',
  );
  assertCanonicalZentaxMigrationMatchesRepo('270_core_session_and_mfa_facts.sql', sql);
});

test('auth middleware stashes this-request MFA listed facts for session reuse', () => {
  const src = readFileSync(join(dir, '../../src/middleware/auth.ts'), 'utf8');
  assert.match(src, /sessionMfaListed: sessionMfaFacts \? sessionMfaFacts\[0\] : highRiskGate\.listed/);
  assert.match(src, /highRiskGate\.block/);
});

test('session shell RPC starts beside security facts and is not a leftover sequential wave', () => {
  const auth = readFileSync(join(dir, '../../src/middleware/auth.ts'), 'utf8');
  const routes = readFileSync(join(dir, '../../src/domains/auth/auth.routes.ts'), 'utf8');
  const shellStart = auth.indexOf('loadCoreSessionShellFactsRpc');
  const securityAwait = auth.indexOf('securityFacts = await securityFactsPromise');
  assert.ok(shellStart >= 0 && securityAwait >= 0 && shellStart < securityAwait);
  assert.match(auth, /isAuthSessionAggregatePath/);
  assert.match(auth, /sessionShellFactsPromise/);
  assert.match(routes, /canReusePreloadedSessionShellFacts/);
  assert.match(routes, /loadSessionShellFactsSafe/);
  assert.match(routes, /sessionShellFactsPromise/);
  assert.equal(
    canReusePreloadedSessionShellFacts({
      requestedOrganizationId: 'org-1',
      candidateOrganizationId: 'org-1',
      storedOrganizationId: 'org-1',
    }),
    true,
  );
  assert.equal(
    canReusePreloadedSessionShellFacts({
      requestedOrganizationId: null,
      candidateOrganizationId: 'org-1',
      storedOrganizationId: 'org-1',
    }),
    true,
  );
  assert.equal(
    canReusePreloadedSessionShellFacts({
      requestedOrganizationId: null,
      candidateOrganizationId: 'org-2',
      storedOrganizationId: 'org-1',
    }),
    false,
  );
});

test('session GET uses live shell RPC and still falls back to table reads', () => {
  const src = readFileSync(join(dir, '../../src/domains/auth/auth.routes.ts'), 'utf8');
  assert.match(src, /loadCoreSessionShellFactsRpc/);
  assert.match(src, /loadSessionShellFactsSafe/);
  assert.match(src, /listUserActiveOrganizationIds/);
  assert.match(src, /preloadedSubscriptions/);
  assert.match(src, /preloadedGrantIds/);
});

test('rejected optional shell does not block the canonical table fallback', async () => {
  assert.equal(
    await loadSessionShellFactsSafe(async () => {
      throw Object.assign(new Error('Dependency circuit is open'), { name: 'CircuitOpenError' });
    }),
    null,
  );
  assert.deepEqual(
    await loadSessionShellFactsSafe(async () => ({
      user_prefs: { active_organization_id: 'org-1' },
      organizations: [{ id: 'org-1' }],
    } as never)),
    {
      user_prefs: { active_organization_id: 'org-1' },
      organizations: [{ id: 'org-1' }],
    },
  );
});

test('MFA onboarding reuses this-request listed factors and account facts RPC', () => {
  const src = readFileSync(join(dir, '../../src/domains/auth/privileged-mfa.service.ts'), 'utf8');
  assert.match(src, /totpFactorIdsFromListed/);
  assert.match(src, /sessionMfaListed/);
  assert.match(src, /loadCoreMfaAccountFactsRpc/);
  assert.deepEqual(
    totpFactorIdsFromListed({
      data: {
        factors: [
          { id: 'v1', factor_type: 'totp', status: 'verified' },
          { id: 'p1', factor_type: 'totp', status: 'unverified' },
        ],
      },
    }),
    { verifiedIds: ['v1'], pendingIds: ['p1'] },
  );
});
