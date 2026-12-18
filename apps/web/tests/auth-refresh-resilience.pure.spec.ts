import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  classifyUnauthorizedRetry,
  isFinancialCommandRequest,
  shouldClearLocalAuthSession,
  shouldRetryFailedRequest,
} from '../src/lib/session-auth-failure.pure.ts';
import { refreshAccessTokenSingleFlight } from '../src/lib/auth-refresh-coordinator.ts';

const dir = dirname(fileURLToPath(import.meta.url));

test('503 AUTH_UNAVAILABLE and MFA facts do not logout', () => {
  assert.equal(shouldClearLocalAuthSession({ status: 503, code: 'AUTH_UNAVAILABLE' }), false);
  assert.equal(shouldClearLocalAuthSession({ status: 503, code: 'MFA_FACTS_UNAVAILABLE' }), false);
  assert.equal(shouldClearLocalAuthSession({ status: 503, code: 'CIRCUIT_OPEN' }), false);
  assert.equal(shouldClearLocalAuthSession({ status: 401, code: 'UNAUTHORIZED' }), true);
  assert.equal(
    classifyUnauthorizedRetry({
      status: 503,
      code: 'AUTH_UNAVAILABLE',
      alreadyRetried: false,
      refreshReturnedSession: false,
    }),
    'propagate',
  );
});

test('financial commands never auto-retry after timeout, unknown outcome, or 401', () => {
  assert.equal(isFinancialCommandRequest('POST', '/api/v1/income/commands/save'), true);
  assert.equal(
    shouldRetryFailedRequest({
      method: 'POST',
      path: '/api/v1/income/commands/save',
      status: 503,
      code: 'COMMAND_OUTCOME_UNKNOWN',
      alreadyRetried: false,
    }),
    false,
  );
  assert.equal(
    shouldRetryFailedRequest({
      method: 'POST',
      path: '/api/v1/m/client-operations/clients/x/fees/commands',
      status: 401,
      alreadyRetried: false,
    }),
    false,
  );
  assert.equal(
    shouldRetryFailedRequest({
      method: 'GET',
      path: '/api/v1/income/documents',
      status: 401,
      alreadyRetried: false,
    }),
    true,
  );
});

test('refresh single-flight shares one in-flight promise', async () => {
  let calls = 0;
  const perform = async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 30));
    return 'session' as const;
  };
  const [a, b] = await Promise.all([
    refreshAccessTokenSingleFlight(perform),
    refreshAccessTokenSingleFlight(perform),
  ]);
  assert.equal(a, 'session');
  assert.equal(b, 'session');
  assert.equal(calls, 1);
});

test('web client uses single-flight refresh and supabase lock', () => {
  const client = readFileSync(join(dir, '../src/api/client.ts'), 'utf8');
  const supabase = readFileSync(join(dir, '../src/lib/supabase.ts'), 'utf8');
  const coordinator = readFileSync(join(dir, '../src/lib/auth-refresh-coordinator.ts'), 'utf8');
  assert.match(client, /refreshAccessTokenSingleFlight/);
  assert.match(client, /shouldRetryFailedRequest/);
  assert.doesNotMatch(client, /allocateFinancialCommandId/);
  assert.doesNotMatch(client, /allocatePersistedIdempotencyKey/);
  assert.doesNotMatch(client, /localStorageIdempotencyStore/);
  assert.match(client, /if \(financial\) \{\s*throw apiErrorFromBody/);
  assert.match(supabase, /nodexpro-supabase-auth/);
  assert.match(supabase, /autoRefreshToken: true/);
  assert.match(coordinator, /refresh-start/);
  assert.match(coordinator, /waitForRemoteRefresh/);
  assert.match(coordinator, /hasNavigatorLocks/);
});
