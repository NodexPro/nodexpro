import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  canonicalMembershipAccessFromFacts,
  mapCoreRequestSecurityFactsJson,
  mustDenyLegacyOrganizationUsersFallback,
  projectAppUserFromSecurityFacts,
  projectOrgMembershipFromSecurityFacts,
} from '../../src/domains/auth/core-request-security-facts.pure.js';
import {
  evaluateModuleGateFromFacts,
  mapCoreModuleGateFactsJson,
} from '../../src/domains/modules/core-module-gate-facts.pure.js';
import { expandRbacPermissionCodes } from '../../src/domains/rbac/rbac-permission-codes.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const migration246 = readFileSync(
  join(dir, '../../../../supabase/migrations/246_client_operations_auth_and_registry_period_rpc.sql'),
  'utf8',
);
const auth = readFileSync(join(dir, '../../src/middleware/auth.ts'), 'utf8');
const moduleGate = readFileSync(join(dir, '../../src/middleware/requireModuleActive.ts'), 'utf8');
const securityRpc = readFileSync(
  join(dir, '../../src/domains/auth/core-request-security-facts.rpc.ts'),
  'utf8',
);
const securityPure = readFileSync(
  join(dir, '../../src/domains/auth/core-request-security-facts.pure.ts'),
  'utf8',
);
const gateRpc = readFileSync(
  join(dir, '../../src/domains/modules/core-module-gate-facts.rpc.ts'),
  'utf8',
);
const staffGrant = readFileSync(
  join(dir, '../../src/domains/modules/member-module-access.service.ts'),
  'utf8',
);

function functionBodies(sql: string): string {
  return sql
    .split(/create or replace function/i)
    .slice(1)
    .map((chunk) => chunk.slice(chunk.indexOf('as $$')))
    .join('\n');
}

test('migration 246 security facts are live raw rows, service_role only, no cache', () => {
  assert.match(migration246, /create or replace function public\.core_request_security_facts\(/);
  assert.match(migration246, /create or replace function public\.core_module_gate_facts\(/);
  assert.match(migration246, /grant execute on function public\.core_request_security_facts[\s\S]*to service_role/);
  assert.match(migration246, /grant execute on function public\.core_module_gate_facts[\s\S]*to service_role/);
  assert.match(migration246, /from anon, authenticated/);
  assert.doesNotMatch(migration246, /grant execute on function public\.[a-z0-9_]+\([^)]*\) to authenticated/);
  const bodies = functionBodies(migration246);
  assert.doesNotMatch(bodies, /insert into|update |delete from/i);
  assert.doesNotMatch(bodies, /auth\.uid\(/);
  assert.match(bodies, /u\.auth_user_id = p_auth_user_id/);
  const membershipCte = bodies.slice(
    bodies.search(/membership as \(/i),
    bodies.search(/select jsonb_build_object/i),
  );
  assert.doesNotMatch(membershipCte, /m\.status = 'active'/);
  assert.match(bodies, /join membership m on m\.role_code = p\.role_code\s+where m\.status = 'active'/);
  assert.match(bodies, /rbac_role_permissions/);
  assert.match(bodies, /organization_member_module_access/);
  assert.match(bodies, /organization_module_subscriptions/);
  assert.match(bodies, /organization_trials/);
  assert.doesNotMatch(migration246, /create index/i);
});

test('auth middleware uses live getUser then one security RPC; no permission TTL', () => {
  assert.match(auth, /supabaseAuth\.auth\.getUser\(token\)/);
  assert.match(auth, /loadCoreRequestSecurityFactsRpc/);
  assert.match(auth, /loadCoreSessionShellFactsRpc/);
  const shellStart = auth.indexOf('loadCoreSessionShellFactsRpc');
  const securityAwait = auth.indexOf('securityFacts = await securityFactsPromise');
  assert.ok(shellStart >= 0 && securityAwait >= 0 && shellStart < securityAwait);
  assert.match(auth, /canonicalMembershipAccessFromFacts/);
  assert.match(auth, /mustDenyLegacyOrganizationUsersFallback/);
  assert.match(auth, /loadOrgMembershipForUser/);
  assert.doesNotMatch(auth, /getUserCache|AUTH_GET_USER_CACHE|BoundedTtlCache/);
  assert.doesNotMatch(securityRpc, /ttl|lru|globalThis/i);
  assert.doesNotMatch(securityPure, /ttl|lru|globalThis/i);
  assert.match(securityRpc, /isSupabaseMissingRpcError/);
  assert.match(securityRpc, /isSupabasePermissionDeniedError/);
  assert.match(securityRpc, /throw new Error/);
  assert.match(auth, /isHighRiskLoginPending\(authUser\.id\)/);
  assert.match(auth, /if \(highRiskGate\.block\)/);
  assert.match(auth, /assertRequestNotContained/);
  const handlerNext = auth.lastIndexOf('next();');
  const highRiskAwait = auth.lastIndexOf('if (highRiskGate.block)');
  assert.ok(highRiskAwait >= 0 && handlerNext > highRiskAwait);
});

test('module gate uses combined live RPC and keeps original deny codes on fallback', () => {
  assert.match(moduleGate, /loadCoreModuleGateFactsRpc/);
  assert.match(moduleGate, /MODULE_NOT_FOUND/);
  assert.match(moduleGate, /MODULE_GLOBALLY_DISABLED/);
  assert.match(moduleGate, /MODULE_NOT_ACTIVE/);
  assert.match(moduleGate, /MODULE_NOT_ENTITLED/);
  assert.match(moduleGate, /MEMBERSHIP_INACTIVE/);
  assert.match(staffGrant, /MEMBER_MODULE_ACCESS_DENIED/);
  assert.match(moduleGate, /prefetchStaffViewerModuleGrant/);
  assert.match(moduleGate, /resolveEntitlement/);
  assert.match(moduleGate, /assertStaffViewerMayUseModule\(ctx, String\(gateFacts\.module\.id\)/);
  assert.match(moduleGate, /evaluateModuleGateFromFacts/);
  const notFound = moduleGate.indexOf("'MODULE_NOT_FOUND'");
  const globally = moduleGate.indexOf("'MODULE_GLOBALLY_DISABLED'");
  const orgInactive = moduleGate.indexOf("'MODULE_NOT_ACTIVE'");
  const entitlement = moduleGate.indexOf("'MODULE_NOT_ENTITLED'");
  const membershipInactive = moduleGate.indexOf("'MEMBERSHIP_INACTIVE'");
  assert.ok(notFound < globally && globally < orgInactive && orgInactive < entitlement);
  assert.ok(entitlement < membershipInactive);
  assert.doesNotMatch(gateRpc, /ttl|lru|globalThis/i);
});

test('security facts mapper expands RBAC codes in TypeScript, not SQL', () => {
  const mapped = mapCoreRequestSecurityFactsJson({
    user: {
      id: 'u1',
      auth_user_id: 'a1',
      email: 'a@example.com',
      full_name: 'A',
      status: 'active',
      ui_language: 'he',
      active_organization_id: 'o1',
    },
    membership: {
      id: 'm1',
      organization_id: 'o1',
      user_id: 'u1',
      role_code: 'admin',
      status: 'active',
    },
    permission_codes: ['view_clients', 'edit_clients'],
  });
  assert.ok(mapped);
  const user = projectAppUserFromSecurityFacts(mapped, 'jwt@example.com', true);
  assert.equal(user.id, 'u1');
  assert.equal(user.email, 'a@example.com');
  const membership = projectOrgMembershipFromSecurityFacts(mapped);
  assert.equal(membership?.membershipId, 'm1');
  assert.equal(membership?.roleCode, 'admin');
  assert.ok(membership?.permissions.includes('view_clients'));
  assert.ok(membership?.permissions.includes('clients:read'));
  assert.ok(membership?.permissions.includes('clients:write'));
  assert.deepEqual(expandRbacPermissionCodes(['view_clients']), ['view_clients', 'clients:read']);
});

test('inactive membership from security facts is not authorized', () => {
  const mapped = mapCoreRequestSecurityFactsJson({
    user: { id: 'u1', auth_user_id: 'a1', status: 'active' },
    membership: {
      id: 'm1',
      organization_id: 'o1',
      user_id: 'u1',
      role_code: 'staff',
      status: 'revoked',
    },
    permission_codes: ['view_clients'],
  });
  assert.equal(projectOrgMembershipFromSecurityFacts(mapped!), null);
});

test('revoked/invited/suspended canonical membership is not treated as absent for legacy OU', () => {
  for (const status of ['revoked', 'invited', 'suspended', 'inactive']) {
    const facts = mapCoreRequestSecurityFactsJson({
      user: { id: 'u1', auth_user_id: 'a1', status: 'active' },
      membership: {
        id: 'm1',
        organization_id: 'org-revoked',
        user_id: 'u1',
        role_code: 'admin',
        status,
      },
      permission_codes: ['view_clients', 'edit_clients'],
    });
    const access = canonicalMembershipAccessFromFacts(facts);
    assert.equal(access.kind, 'inactive');
    assert.equal(projectOrgMembershipFromSecurityFacts(facts!), null);
    assert.equal(mustDenyLegacyOrganizationUsersFallback(access, 'org-revoked'), true);
    assert.equal(mustDenyLegacyOrganizationUsersFallback(access, 'org-other'), false);
  }
  assert.equal(canonicalMembershipAccessFromFacts(null).kind, 'absent');
  assert.equal(
    mustDenyLegacyOrganizationUsersFallback(canonicalMembershipAccessFromFacts(null), 'org-revoked'),
    false,
  );
  const absent = mapCoreRequestSecurityFactsJson({
    user: { id: 'u1', auth_user_id: 'a1', status: 'active' },
    membership: null,
    permission_codes: [],
  });
  assert.equal(canonicalMembershipAccessFromFacts(absent).kind, 'absent');
  assert.equal(mustDenyLegacyOrganizationUsersFallback(canonicalMembershipAccessFromFacts(absent), 'org-a'), false);

  const active = mapCoreRequestSecurityFactsJson({
    user: { id: 'u1', auth_user_id: 'a1', status: 'active' },
    membership: {
      id: 'm1',
      organization_id: 'org-a',
      user_id: 'u1',
      role_code: 'staff',
      status: 'active',
    },
    permission_codes: ['view_clients'],
  });
  const activeAccess = canonicalMembershipAccessFromFacts(active);
  assert.equal(activeAccess.kind, 'active');
  if (activeAccess.kind === 'active') {
    assert.equal(activeAccess.membership.roleCode, 'staff');
    assert.ok(activeAccess.membership.permissions.includes('clients:read'));
  }
  assert.equal(mustDenyLegacyOrganizationUsersFallback(activeAccess, 'org-a'), false);
});

test('auth does not call legacy membership loader when canonical facts are inactive for the header org', () => {
  const orgBlock = auth.slice(auth.indexOf('const orgPromise'), auth.indexOf('const trustedDevicePromise'));
  assert.match(orgBlock, /mustDenyLegacyOrganizationUsersFallback\(canonicalAccess, orgIdHeader\)/);
  const denyBranch = orgBlock.slice(
    orgBlock.indexOf('mustDenyLegacyOrganizationUsersFallback'),
    orgBlock.indexOf('} else {'),
  );
  assert.doesNotMatch(denyBranch, /loadOrgMembershipForUser/);
  assert.match(orgBlock, /loadOrgMembershipForUser\(user\.id, orgIdHeader\)/);
  assert.match(orgBlock, /resolveStoredOrSingleAutoOrgContext/);
});

test('module gate facts keep entitlement decisions in TypeScript', () => {
  const facts = mapCoreModuleGateFactsJson({
    module: { id: 'mod1', code: 'client-operations', is_active: true, is_system: false },
    organization_module_active: true,
    subscription: { status: 'active', ends_at: null, trial_ends_at: null },
    trial_valid: false,
    membership_id: 'm1',
    membership_role_code: 'staff',
    granted_module_ids: ['mod1'],
    catalog: [{ id: 'mod1', code: 'client-operations', is_active: true, is_system: false, nav_path: '/m/co' }],
  });
  assert.ok(facts);
  assert.equal(evaluateModuleGateFromFacts(facts).status, 'entitled');
  const expired = mapCoreModuleGateFactsJson({
    module: { id: 'mod1', code: 'client-operations', is_active: true, is_system: false },
    organization_module_active: true,
    subscription: null,
    trial_valid: false,
    granted_module_ids: [],
    catalog: [],
  });
  assert.equal(evaluateModuleGateFromFacts(expired!).status, 'not_entitled');
});
