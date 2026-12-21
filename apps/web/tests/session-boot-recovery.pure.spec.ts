import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  coalesceSessionBootWake,
  decideSessionBootAttempt,
  isRetryableSessionBootFailure,
  nextSessionAutoRetryAllowed,
  parseRetryAfterValue,
  retryAfterSecondsFromSessionError,
  retryAfterSecondsFromSources,
  SESSION_BOOT_RETRY_CAP_MS,
  SESSION_BOOT_RETRY_MAX,
  SESSION_BOOT_TIMER_MAX_MS,
  sessionBootNotBeforeMs,
  sessionBootRetryDelayMs,
  shouldContinueSessionBootRetry,
  shouldPauseSessionBootRetry,
} from '../src/lib/session-boot-recovery.pure.ts';
import { shouldClearLocalAuthSession } from '../src/lib/session-auth-failure.pure.ts';
import { classifySessionFetchFailure } from '../src/lib/onboarding-session-route.pure.ts';

const dir = dirname(fileURLToPath(import.meta.url));

test('temporary security-facts and circuit errors keep the session and are retried', () => {
  assert.equal(shouldClearLocalAuthSession({ status: 503, code: 'SECURITY_FACTS_UNAVAILABLE' }), false);
  assert.equal(shouldClearLocalAuthSession({ status: 503, code: 'CIRCUIT_OPEN' }), false);
  assert.equal(classifySessionFetchFailure({ status: 503, code: 'SECURITY_FACTS_UNAVAILABLE' }), 'session_error');
  assert.equal(isRetryableSessionBootFailure({ status: 503, code: 'SECURITY_FACTS_UNAVAILABLE' }), true);
  assert.equal(isRetryableSessionBootFailure({ status: 503, code: 'CIRCUIT_OPEN' }), true);
  assert.equal(isRetryableSessionBootFailure({ status: 401, code: 'UNAUTHORIZED' }), false);
  assert.equal(isRetryableSessionBootFailure({ status: 403, code: 'FORBIDDEN' }), false);
  assert.equal(retryAfterSecondsFromSessionError({ details: { retry_after: 14 } }), 14);
  assert.ok(sessionBootRetryDelayMs(0, undefined, 0) >= 1_000);
  assert.ok(sessionBootRetryDelayMs(0, 15, 0) >= 15_000);
  assert.equal(shouldContinueSessionBootRetry(0), true);
  assert.equal(shouldContinueSessionBootRetry(SESSION_BOOT_RETRY_MAX), true);
  assert.ok(sessionBootRetryDelayMs(SESSION_BOOT_RETRY_MAX, undefined, 0) <= SESSION_BOOT_RETRY_CAP_MS * 1.3);
  assert.ok(sessionBootRetryDelayMs(8, undefined, 0) >= 30_000);
  assert.ok(sessionBootRetryDelayMs(8, 2, 0) >= 30_000);
  assert.equal(shouldPauseSessionBootRetry({ hidden: true, online: true }), true);
  assert.equal(shouldPauseSessionBootRetry({ hidden: false, online: false }), true);
  assert.equal(shouldPauseSessionBootRetry({ hidden: false, online: true }), false);
  assert.equal(
    coalesceSessionBootWake({ inFlight: true, timerPending: false, paused: false }),
    'skip',
  );
  assert.equal(
    coalesceSessionBootWake({ inFlight: false, timerPending: true, paused: false }),
    'skip',
  );
  assert.equal(
    coalesceSessionBootWake({ inFlight: false, timerPending: false, paused: false }),
    'run',
  );
});

test('Retry-After seconds, HTTP-date, header-only, JSON-only, and the longer of both', () => {
  const now = Date.parse('Wed, 21 Dec 2026 18:00:00 GMT');
  for (const seconds of [1, 2, 15, 45, 60, 120, 300, 3600, 7200]) {
    assert.equal(parseRetryAfterValue(seconds, now), seconds);
    assert.equal(parseRetryAfterValue(String(seconds), now), seconds);
    const delay = sessionBootRetryDelayMs(0, seconds, 0);
    assert.ok(delay >= Math.min(seconds * 1000, SESSION_BOOT_TIMER_MAX_MS));
    assert.equal(
      sessionBootNotBeforeMs({ now, delayMs: delay, retryAfterSeconds: seconds }),
      now + seconds * 1000,
    );
  }
  assert.equal(sessionBootRetryDelayMs(0, 120, 0), 120_000);
  assert.equal(sessionBootRetryDelayMs(0, 300, 0), 300_000);
  assert.equal(sessionBootRetryDelayMs(0, 3600, 0), 3_600_000);
  assert.equal(sessionBootRetryDelayMs(0, 7200, 0), 7_200_000);
  assert.equal(
    parseRetryAfterValue('Wed, 21 Dec 2026 18:02:00 GMT', now),
    120,
  );
  assert.equal(
    parseRetryAfterValue('Wed, 21 Dec 2026 20:00:00 GMT', now),
    7200,
  );
  assert.equal(
    retryAfterSecondsFromSources({ jsonRetryAfter: 2, headerRetryAfter: 120, now }),
    120,
  );
  assert.equal(
    retryAfterSecondsFromSources({ jsonRetryAfter: 45, headerRetryAfter: undefined, now }),
    45,
  );
  assert.equal(
    retryAfterSecondsFromSources({ jsonRetryAfter: undefined, headerRetryAfter: '60', now }),
    60,
  );
  assert.equal(parseRetryAfterValue(-1, now), undefined);
  assert.equal(parseRetryAfterValue('not-a-date', now), undefined);
  assert.equal(
    retryAfterSecondsFromSessionError({
      details: { retry_after: 2 },
      headers: { get: (name: string) => (name.toLowerCase() === 'retry-after' ? '120' : null) },
    }),
    120,
  );
});

test('offline/hidden never run; wake respects Retry-After and does not storm', () => {
  const now = 1_000_000;
  assert.deepEqual(
    decideSessionBootAttempt({
      hidden: true,
      online: true,
      inFlight: false,
      timerPending: false,
      notBeforeMs: now,
      now,
    }),
    { action: 'wait' },
  );
  assert.deepEqual(
    decideSessionBootAttempt({
      hidden: false,
      online: false,
      inFlight: false,
      timerPending: false,
      notBeforeMs: now,
      now,
    }),
    { action: 'wait' },
  );
  assert.deepEqual(
    decideSessionBootAttempt({
      hidden: false,
      online: true,
      inFlight: false,
      timerPending: false,
      notBeforeMs: now + 120_000,
      now,
    }),
    { action: 'schedule', delayMs: 120_000 },
  );
  assert.deepEqual(
    decideSessionBootAttempt({
      hidden: false,
      online: true,
      inFlight: false,
      timerPending: true,
      notBeforeMs: now + 120_000,
      now,
    }),
    { action: 'skip' },
  );
  assert.deepEqual(
    decideSessionBootAttempt({
      hidden: false,
      online: true,
      inFlight: true,
      timerPending: false,
      notBeforeMs: now,
      now,
    }),
    { action: 'skip' },
  );
  assert.deepEqual(
    decideSessionBootAttempt({
      hidden: false,
      online: true,
      inFlight: false,
      timerPending: false,
      notBeforeMs: now,
      now,
    }),
    { action: 'run' },
  );
  assert.deepEqual(
    decideSessionBootAttempt({
      hidden: false,
      online: true,
      inFlight: false,
      timerPending: false,
      notBeforeMs: now,
      now,
      retryAllowed: false,
    }),
    { action: 'skip' },
  );
  const twoHours = now + 7_200_000;
  assert.deepEqual(
    decideSessionBootAttempt({
      hidden: false,
      online: true,
      inFlight: false,
      timerPending: false,
      notBeforeMs: twoHours,
      now: now + 3_600_000,
      retryAllowed: true,
    }),
    { action: 'schedule', delayMs: 3_600_000 },
  );
});

test('session_error after 403 does not allow automatic wake retry', () => {
  const now = 1_000_000;
  const base = {
    hidden: false,
    online: true,
    inFlight: false,
    timerPending: false,
    notBeforeMs: now,
    now,
  };
  let allowed = nextSessionAutoRetryAllowed('retryable_failure');
  assert.equal(allowed, true);
  assert.equal(decideSessionBootAttempt({ ...base, retryAllowed: allowed, online: false }).action, 'wait');
  assert.equal(decideSessionBootAttempt({ ...base, retryAllowed: allowed }).action, 'run');
  allowed = nextSessionAutoRetryAllowed('final_access_denied');
  assert.equal(allowed, false);
  assert.equal(decideSessionBootAttempt({ ...base, retryAllowed: allowed }).action, 'skip');
  assert.equal(
    decideSessionBootAttempt({ ...base, retryAllowed: allowed, hidden: true }).action,
    'skip',
  );
  assert.equal(
    decideSessionBootAttempt({ ...base, retryAllowed: allowed, online: false }).action,
    'skip',
  );
  assert.equal(nextSessionAutoRetryAllowed('success'), false);
  assert.equal(nextSessionAutoRetryAllowed('logout'), false);
  assert.equal(nextSessionAutoRetryAllowed('identity_change'), false);
  assert.equal(isRetryableSessionBootFailure({ status: 403, code: 'FORBIDDEN' }), false);
  assert.equal(isRetryableSessionBootFailure({ status: 401, code: 'UNAUTHORIZED' }), false);
  assert.equal(isRetryableSessionBootFailure({ status: 503, code: 'AUTH_UNAVAILABLE' }), true);
});

test('AuthContext uses a single session retry scheduler and does not fire while paused', () => {
  const src = readFileSync(join(dir, '../src/contexts/AuthContext.tsx'), 'utf8');
  assert.match(src, /isRetryableSessionBootFailure/);
  assert.match(src, /sessionBootRetryDelayMs/);
  assert.match(src, /sessionRetryFromTimerRef/);
  assert.match(src, /sessionRetryNotBeforeRef/);
  assert.match(src, /decideSessionBootAttempt/);
  assert.match(src, /sessionAutoRetryAllowedRef/);
  assert.match(src, /retryAllowed: sessionAutoRetryAllowedRef\.current/);
  assert.match(src, /nextSessionAutoRetryAllowed/);
  assert.match(src, /sessionBootNotBeforeMs/);
  assert.match(src, /addEventListener\('online'/);
  assert.match(src, /visibilitychange/);
  assert.match(src, /canReuseInFlightSession/);
  assert.doesNotMatch(src, /localStorage\.setItem\(/);
  assert.doesNotMatch(
    src,
    /if \(paused\) \{\s*sessionRetryTimerRef\.current = setTimeout\(\(\) => \{[\s\S]*refetchMeRef/,
  );
  const client = readFileSync(join(dir, '../src/api/client.ts'), 'utf8');
  assert.match(client, /retryAfterSecondsFromSources/);
  assert.match(client, /Retry-After/);
});
