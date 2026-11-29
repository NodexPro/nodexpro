import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const auth = readFileSync(join(dir, '../../src/middleware/auth.ts'), 'utf8');
const logout = readFileSync(join(dir, '../../src/domains/auth/auth.routes.ts'), 'utf8');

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
  assert.match(auth, /isAppUserStatusActive\(appUserRow\.status\)/);
  assert.match(auth, /loadOrgMembershipForUser/);
  assert.match(auth, /readAuthenticatorAssurance\(token\)/);
  assert.match(auth, /isHighRiskLoginPending/);
  assert.match(auth, /aal1RequestRequiresMfaChallenge/);
  assert.match(auth, /explicitOrgHeaderDecision/);
});
