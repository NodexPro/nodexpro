import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ABORT_SIGNAL_TIMEOUT_MAX_MS,
  DeadlineExceededError,
  fetchWithDeadline,
  toAbortSignalTimeoutMs,
} from '../../src/shared/fetch-deadline.js';

const dir = dirname(fileURLToPath(import.meta.url));
const fetchDeadlineSrc = readFileSync(join(dir, '../../src/shared/fetch-deadline.ts'), 'utf8');
const requestTimingSrc = readFileSync(join(dir, '../../src/shared/request-timing.ts'), 'utf8');

const PRODUCTION_REMAINING_MS = [3916.035070999991, 3998.767604000168] as const;

test('AbortSignal.timeout rejects the production fractional remaining delays', () => {
  for (const delay of PRODUCTION_REMAINING_MS) {
    assert.equal(Number.isInteger(delay), false);
    assert.throws(
      () => AbortSignal.timeout(delay),
      (error: NodeJS.ErrnoException) => {
        assert.equal(error.code, 'ERR_OUT_OF_RANGE');
        assert.match(String(error.message), /delay/);
        return true;
      },
    );
  }
});

test('toAbortSignalTimeoutMs floors production remaining delays and AbortSignal.timeout accepts them', () => {
  for (const delay of PRODUCTION_REMAINING_MS) {
    const safe = toAbortSignalTimeoutMs(delay);
    assert.equal(safe, Math.floor(delay));
    assert.equal(Number.isInteger(safe), true);
    const signal = AbortSignal.timeout(safe as number);
    assert.equal(signal.aborted, false);
    assert.equal(typeof signal.addEventListener, 'function');
  }
});

test('toAbortSignalTimeoutMs fails closed for expired, NaN, Infinity and out-of-range values', () => {
  assert.equal(toAbortSignalTimeoutMs(0), null);
  assert.equal(toAbortSignalTimeoutMs(0.4), null);
  assert.equal(toAbortSignalTimeoutMs(-1), null);
  assert.equal(toAbortSignalTimeoutMs(-3916.03), null);
  assert.equal(toAbortSignalTimeoutMs(Number.NaN), null);
  assert.equal(toAbortSignalTimeoutMs(Number.POSITIVE_INFINITY), null);
  assert.equal(toAbortSignalTimeoutMs(Number.NEGATIVE_INFINITY), null);
  assert.equal(toAbortSignalTimeoutMs(undefined), null);
  assert.equal(toAbortSignalTimeoutMs('4000'), null);
  assert.equal(toAbortSignalTimeoutMs(1.9), 1);
  assert.equal(toAbortSignalTimeoutMs(ABORT_SIGNAL_TIMEOUT_MAX_MS), ABORT_SIGNAL_TIMEOUT_MAX_MS);
  assert.equal(toAbortSignalTimeoutMs(ABORT_SIGNAL_TIMEOUT_MAX_MS + 0.9), ABORT_SIGNAL_TIMEOUT_MAX_MS);
  assert.equal(toAbortSignalTimeoutMs(ABORT_SIGNAL_TIMEOUT_MAX_MS + 1), ABORT_SIGNAL_TIMEOUT_MAX_MS);
  assert.equal(toAbortSignalTimeoutMs(Number.MAX_VALUE), ABORT_SIGNAL_TIMEOUT_MAX_MS);
  const clamped = AbortSignal.timeout(ABORT_SIGNAL_TIMEOUT_MAX_MS);
  assert.equal(clamped.aborted, false);
});

test('fetchWithDeadline never passes a fractional delay to AbortSignal.timeout', async () => {
  const seen: number[] = [];
  const originalTimeout = AbortSignal.timeout.bind(AbortSignal);
  const originalFetch = globalThis.fetch;
  AbortSignal.timeout = ((delay: number) => {
    seen.push(delay);
    return originalTimeout(delay);
  }) as typeof AbortSignal.timeout;
  globalThis.fetch = (async () => new Response('ok')) as typeof fetch;
  try {
    await fetchWithDeadline('https://example.test/auth/v1/user', {}, PRODUCTION_REMAINING_MS[0]);
    await fetchWithDeadline('https://example.test/auth/v1/user', {}, PRODUCTION_REMAINING_MS[1]);
  } finally {
    AbortSignal.timeout = originalTimeout;
    globalThis.fetch = originalFetch;
  }
  assert.deepEqual(seen, [3916, 3998]);
  assert.ok(seen.every((delay) => Number.isInteger(delay) && delay > 0));
});

test('fetchWithDeadline maps expired and invalid remaining budget to DeadlineExceededError', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return new Response('ok');
  }) as typeof fetch;
  try {
    await assert.rejects(
      () => fetchWithDeadline('https://example.test/auth/v1/user', {}, 0.4),
      (error: unknown) => {
        assert.equal(error instanceof DeadlineExceededError, true);
        assert.equal((error as DeadlineExceededError).code, 'DEADLINE_EXCEEDED');
        assert.equal((error as Error).name, 'TimeoutError');
        return true;
      },
    );
    await assert.rejects(
      () => fetchWithDeadline('https://example.test/auth/v1/user', {}, Number.NaN),
      (error: unknown) => error instanceof DeadlineExceededError,
    );
    await assert.rejects(
      () => fetchWithDeadline('https://example.test/auth/v1/user', {}, Number.POSITIVE_INFINITY),
      (error: unknown) => error instanceof DeadlineExceededError,
    );
    await assert.rejects(
      () => fetchWithDeadline('https://example.test/auth/v1/user', {}, -12),
      (error: unknown) => error instanceof DeadlineExceededError,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(fetchCalls, 0);
});

test('timedFetch remaining budget is floored before fetchWithDeadline; only one AbortSignal.timeout site', () => {
  assert.match(requestTimingSrc, /toAbortSignalTimeoutMs\(Math\.min\(deadlineMs, remaining\)\)/);
  assert.match(fetchDeadlineSrc, /const timeoutMs = toAbortSignalTimeoutMs\(deadlineMs\)/);
  assert.match(fetchDeadlineSrc, /AbortSignal\.timeout\(timeoutMs\)/);
  assert.doesNotMatch(fetchDeadlineSrc, /AbortSignal\.timeout\(deadlineMs\)/);
  assert.equal((fetchDeadlineSrc.match(/AbortSignal\.timeout\(/g) ?? []).length, 1);
});
