import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');

test('session org-id listing runs membership and legacy OU reads in parallel', () => {
  const src = readFileSync(join(root, 'src/domains/auth/active-organization.service.ts'), 'utf8');
  assert.match(src, /export async function listUserActiveOrganizationIds/);
  assert.match(src, /Promise\.all\(\[[\s\S]*organization_memberships[\s\S]*organization_users/);
});

test('session shell does not wait sequentially on income onboarding then commercial modules', () => {
  const src = readFileSync(join(root, 'src/domains/auth/session-shell.service.ts'), 'utf8');
  assert.match(src, /preloadedIncomeOnboardingComplete/);
  assert.match(src, /preloadedCommercialModuleCodes/);
  assert.match(src, /Promise\.all\(\[[\s\S]*isIncomeOnboardingComplete[\s\S]*loadActiveCommercialModuleCodes/);
});

test('session GET overlaps class rate-bucket with live getUser and still applies the bucket', () => {
  const auth = readFileSync(join(root, 'src/middleware/auth.ts'), 'utf8');
  const security = readFileSync(join(root, 'src/middleware/api-security.ts'), 'utf8');
  assert.match(security, /consume_security_rate_bucket/);
  assert.match(security, /shouldOverlapAuthSessionRateLimitWithGetUser/);
  assert.match(security, /req\.securityRateLimitDecision = decisionPromise/);
  assert.match(auth, /req\.securityRateLimitDecision/);
  assert.match(auth, /const getUserPromise = supabaseAuth\.auth\.getUser\(token\)/);
  assert.match(auth, /const rateDecision = await rateDecisionPromise/);
  assert.match(auth, /TOO_MANY_REQUESTS/);
  assert.match(auth, /RATE_LIMIT_UNAVAILABLE/);
  assert.match(auth, /auth\.getUser\(token\)/);
});

test('auth session aggregate loads org list, preferences, modules, and income onboarding together', () => {
  const src = readFileSync(join(root, 'src/domains/auth/auth.routes.ts'), 'utf8');
  const auth = readFileSync(join(root, 'src/middleware/auth.ts'), 'utf8');
  assert.match(src, /loadCoreSessionShellFactsRpc/);
  assert.match(src, /canReusePreloadedSessionShellFacts/);
  assert.match(auth, /loadCoreSessionShellFactsRpc/);
  assert.match(src, /listUserActiveOrganizationIds/);
  assert.match(src, /Promise\.all\(\[[\s\S]*loadSessionPreferenceSlices/);
  assert.match(src, /Promise\.all\(\[[\s\S]*isIncomeOnboardingComplete/);
  assert.match(src, /if \(activeOrgId && !orgIdSet\.has\(activeOrgId\)\) activeOrgId = null/);
  assert.match(src, /preloadedIncomeOnboardingComplete/);
  assert.match(src, /preloadedCommercialModuleCodes/);
  assert.doesNotMatch(src, /const preferenceSlices = await loadSessionPreferenceSlices\(ctx\);/);
});

test('session MFA listing and high-risk check overlap; me body is not a waterfall before MFA', () => {
  const src = readFileSync(join(root, 'src/domains/auth/auth.routes.ts'), 'utf8');
  assert.match(
    src,
    /const \[listed, highRiskPending\] = await Promise\.all\(\[[\s\S]*listFactors[\s\S]*isHighRiskLoginPending/,
  );
  assert.match(src, /const \[body, mfa\] = await Promise\.all\(\[buildMeResponse\(ctx\), resolveSessionMfa\(ctx\)\]\)/);
  assert.match(src, /const \[me, mfa\] = await Promise\.all\(\[buildMeResponse\(ctx\), resolveSessionMfa\(ctx\)\]\)/);
});
