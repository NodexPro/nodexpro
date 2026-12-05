import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const auth = readFileSync(join(dir, '../../src/middleware/auth.ts'), 'utf8');
const logout = readFileSync(join(dir, '../../src/domains/auth/auth.routes.ts'), 'utf8');
const securityRpc = readFileSync(
  join(dir, '../../src/domains/auth/core-request-security-facts.rpc.ts'),
  'utf8',
);
const moduleGateRpc = readFileSync(
  join(dir, '../../src/domains/modules/core-module-gate-facts.rpc.ts'),
  'utf8',
);
const moduleGate = readFileSync(join(dir, '../../src/middleware/requireModuleActive.ts'), 'utf8');

test('auth getUser is live on every request — revoked sessions are not cached', () => {
  assert.match(auth, /supabaseAuth\.auth\.getUser\(token\)/);
  assert.doesNotMatch(auth, /getUserCache|AUTH_GET_USER_CACHE|rememberAuthUser|isFreshAuthGetUserCache|authGetUserCache/);
  assert.doesNotMatch(auth, /BoundedTtlCache/);
});

test('logout signs the access token out of GoTrue; middleware does not keep a session TTL', () => {
  assert.match(logout, /router\.post\('\/logout'/);
  assert.match(logout, /auth\.admin\.signOut\(token, 'local'\)/);
  assert.match(auth, /Invalid or expired token/);
});

test('membership, MFA and high-risk checks stay request-scoped after live getUser', () => {
  assert.match(auth, /isAppUserStatusActive/);
  assert.match(auth, /loadOrgMembershipForUser/);
  assert.match(auth, /loadCoreRequestSecurityFactsRpc/);
  assert.match(auth, /readAuthenticatorAssurance\(token\)/);
  assert.match(auth, /isHighRiskLoginPending/);
  assert.match(auth, /aal1RequestRequiresMfaChallenge/);
  assert.match(auth, /explicitOrgHeaderDecision/);
});

test('security RPC disable flags are PGRST202-only and do not cache auth decisions', () => {
  assert.match(securityRpc, /let factsRpcDisabled = false/);
  assert.match(moduleGateRpc, /let factsRpcDisabled = false/);
  assert.match(securityRpc, /isSupabaseMissingRpcError\(error, CORE_REQUEST_SECURITY_FACTS_RPC\)/);
  assert.match(moduleGateRpc, /isSupabaseMissingRpcError\(error, CORE_MODULE_GATE_FACTS_RPC\)/);
  assert.doesNotMatch(securityRpc, /ttlMs|BoundedTtlCache|lru/i);
  assert.doesNotMatch(moduleGateRpc, /ttlMs|BoundedTtlCache|lru/i);
  assert.doesNotMatch(auth, /from ['"].*bounded-ttl-cache/);
  assert.doesNotMatch(moduleGate, /from ['"].*bounded-ttl-cache/);
  assert.match(
    securityRpc,
    /isSupabaseMissingRpcError\(error, CORE_REQUEST_SECURITY_FACTS_RPC\)[\s\S]{0,200}factsRpcDisabled = true/,
  );
  assert.doesNotMatch(auth, /permissionCache|entitlementCache|mfaCache|highRiskCache/);
});
