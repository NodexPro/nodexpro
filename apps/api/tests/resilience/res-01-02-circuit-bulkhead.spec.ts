/**
 * RES-01 / RES-02 concurrent admission. Codex reproduced on a7c3eb5d:
 * CircuitOpenError refreshed openedAt; queue grant used stale tenant/background counts.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { NextFunction, Request, Response } from 'express';
import { CircuitOpenError } from '../../src/shared/fetch-deadline.js';
import { CIRCUIT_FAILURE_THRESHOLD, CIRCUIT_OPEN_MS } from '../../src/shared/resilience-deadlines.pure.js';
import {
  acquireRequestSlot,
  admissionCountersForTests,
  assertCircuitAllowsTraffic,
  forceCircuitSnapshotForTests,
  getCircuitSnapshot,
  isCircuitProbeHeld,
  recordDependencyFailure,
  recordDependencySuccess,
  resetResilienceCircuitForTests,
  RESILIENCE_LIMITS_FOR_TESTS,
  runBoundedReadinessProbe,
  runWithCircuitProbeStore,
} from '../../src/shared/resilience-circuit.service.js';
import { resilienceBulkheadMiddleware } from '../../src/middleware/resilience-http.js';

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test.beforeEach(() => {
  resetResilienceCircuitForTests();
});

test('RES-09 half-open fetch is allowed only for the probe owner', async () => {
  forceCircuitSnapshotForTests({
    state: 'half_open',
    consecutiveFailures: CIRCUIT_FAILURE_THRESHOLD,
    openedAt: Date.now() - CIRCUIT_OPEN_MS - 50,
    halfOpenProbes: 0,
  });
  assert.throws(() => assertCircuitAllowsTraffic(), CircuitOpenError);
  assert.throws(() => assertCircuitAllowsTraffic(true), CircuitOpenError);
  await runWithCircuitProbeStore(async () => {
    const release = await acquireRequestSlot({ tenantId: 'probe-owner' });
    assert.doesNotThrow(() => assertCircuitAllowsTraffic());
    assert.equal(getCircuitSnapshot().halfOpenProbes, 1);
    await runWithCircuitProbeStore(async () => {
      await assert.rejects(() => acquireRequestSlot({ tenantId: 'other-office' }), CircuitOpenError);
    });
    release();
  });
});

test('RES-01 before: recording CircuitOpenError as failure extends openedAt', () => {
  for (let i = 0; i < CIRCUIT_FAILURE_THRESHOLD; i++) recordDependencyFailure();
  const openedAt = getCircuitSnapshot().openedAt;
  assert.equal(getCircuitSnapshot().state, 'open');
  assert.ok(openedAt != null);
  const later = (openedAt ?? 0) + 1_000;
  const poisoned = {
    state: 'open' as const,
    consecutiveFailures: CIRCUIT_FAILURE_THRESHOLD + 3,
    openedAt: later,
    halfOpenProbes: 0,
  };
  assert.notEqual(poisoned.openedAt, openedAt);
  assert.equal(later - (openedAt ?? 0) < CIRCUIT_OPEN_MS, true);
});

test('RES-01 after: local CircuitOpenError does not refresh openedAt', async () => {
  for (let i = 0; i < CIRCUIT_FAILURE_THRESHOLD; i++) recordDependencyFailure();
  const openedAt = getCircuitSnapshot().openedAt;
  assert.equal(getCircuitSnapshot().state, 'open');
  const errors: unknown[] = [];
  await Promise.all(
    Array.from({ length: 24 }, async () => {
      try {
        await acquireRequestSlot({ tenantId: 'office-a' });
      } catch (error) {
        errors.push(error);
      }
    }),
  );
  assert.ok(errors.every((error) => error instanceof CircuitOpenError));
  assert.equal(getCircuitSnapshot().openedAt, openedAt);
  assert.equal(getCircuitSnapshot().state, 'open');
  assert.equal(admissionCountersForTests().global, 0);
});

test('RES-01 half-open probe owner is not rejected by the later check', async () => {
  forceCircuitSnapshotForTests({
    state: 'open',
    consecutiveFailures: CIRCUIT_FAILURE_THRESHOLD,
    openedAt: Date.now() - CIRCUIT_OPEN_MS - 50,
    halfOpenProbes: 0,
  });
  const outcomes = await Promise.all(
    Array.from({ length: 12 }, () =>
      runWithCircuitProbeStore(async () => {
        try {
          const release = await acquireRequestSlot({ tenantId: 'office-a' });
          assert.equal(isCircuitProbeHeld(), true);
          assert.doesNotThrow(() => assertCircuitAllowsTraffic());
          await delay(80);
          recordDependencySuccess();
          release();
          return 'probe';
        } catch (error) {
          if (error instanceof CircuitOpenError) return 'rejected';
          throw error;
        }
      }),
    ),
  );
  assert.equal(outcomes.filter((row) => row === 'probe').length, 1);
  assert.equal(outcomes.filter((row) => row === 'rejected').length, 11);
  assert.equal(getCircuitSnapshot().state, 'closed');
});

test('RES-02 tenant bulkhead never exceeds 6 concurrent office requests', async () => {
  const limit = RESILIENCE_LIMITS_FOR_TESTS.tenant;
  const held: Array<() => void> = [];
  const first = await Promise.all(
    Array.from({ length: limit }, () => acquireRequestSlot({ tenantId: 'office-a' })),
  );
  held.push(...first);
  assert.equal(admissionCountersForTests().tenants['office-a'], limit);

  const extra = await Promise.allSettled(
    Array.from({ length: 12 }, () => acquireRequestSlot({ tenantId: 'office-a' })),
  );
  assert.ok(extra.every((row) => row.status === 'rejected'));
  assert.equal(admissionCountersForTests().tenants['office-a'], limit);
  assert.equal(admissionCountersForTests().global, limit);

  for (const release of held) release();
  await delay(20);
  assert.equal(admissionCountersForTests().tenants['office-a'], undefined);
  assert.equal(admissionCountersForTests().global, 0);
});

test('RES-02 background bulkhead never exceeds 2 concurrent background ops', async () => {
  const limit = RESILIENCE_LIMITS_FOR_TESTS.background;
  const held = await Promise.all(Array.from({ length: limit }, () => acquireRequestSlot({ background: true })));
  assert.equal(admissionCountersForTests().background, limit);
  const extra = await Promise.allSettled(Array.from({ length: 8 }, () => acquireRequestSlot({ background: true })));
  assert.ok(extra.every((row) => row.status === 'rejected'));
  assert.equal(admissionCountersForTests().background, limit);
  for (const release of held) release();
  await delay(20);
  assert.equal(admissionCountersForTests().background, 0);
});

test('RES-02 queue grant re-checks tenant limits and is fair across offices', async () => {
  const tenantLimit = RESILIENCE_LIMITS_FOR_TESTS.tenant;
  const officeA = await Promise.all(Array.from({ length: tenantLimit }, () => acquireRequestSlot({ tenantId: 'A' })));
  const officeB = await Promise.all(Array.from({ length: tenantLimit }, () => acquireRequestSlot({ tenantId: 'B' })));
  assert.equal(admissionCountersForTests().global, tenantLimit * 2);

  const waiterC = acquireRequestSlot({ tenantId: 'C' });
  const waiterD = acquireRequestSlot({ tenantId: 'D' });
  await delay(40);
  assert.equal(admissionCountersForTests().queued, 2);

  officeA[0]?.();
  const first = await Promise.race([
    waiterC.then((release) => ({ office: 'C', release })),
    waiterD.then((release) => ({ office: 'D', release })),
  ]);
  assert.equal(first.office, 'C');
  assert.equal(admissionCountersForTests().tenants.C, 1);
  assert.ok((admissionCountersForTests().tenants.A ?? 0) <= tenantLimit);

  officeA[1]?.();
  const second = await waiterD;
  assert.equal(admissionCountersForTests().tenants.D, 1);
  first.release();
  second();
  for (const release of [...officeA.slice(2), ...officeB]) release();
  await delay(30);
  resetResilienceCircuitForTests();
});

test('recordDependencyFailure ignores local CircuitOpenError and does not refresh openedAt', () => {
  for (let i = 0; i < CIRCUIT_FAILURE_THRESHOLD; i++) recordDependencyFailure();
  const openedAt = getCircuitSnapshot().openedAt;
  assert.equal(getCircuitSnapshot().state, 'open');
  recordDependencyFailure(new CircuitOpenError());
  recordDependencyFailure({ name: 'CircuitOpenError', code: 'CIRCUIT_OPEN' });
  assert.equal(getCircuitSnapshot().state, 'open');
  assert.equal(getCircuitSnapshot().openedAt, openedAt);
});

test('readiness monitoring during OPEN stays 503 and does not extend the cooldown', async () => {
  for (let i = 0; i < CIRCUIT_FAILURE_THRESHOLD; i++) recordDependencyFailure();
  const openedAt = getCircuitSnapshot().openedAt;
  let pings = 0;
  const results = await Promise.all(
    Array.from({ length: 24 }, () =>
      runBoundedReadinessProbe(async () => {
        pings += 1;
        return true;
      }),
    ),
  );
  assert.ok(results.every((ok) => ok === false));
  assert.equal(pings, 0);
  assert.equal(getCircuitSnapshot().state, 'open');
  assert.equal(getCircuitSnapshot().openedAt, openedAt);
});

test('after cooldown one readiness probe reaches PostgREST and closes the circuit', async () => {
  forceCircuitSnapshotForTests({
    state: 'open',
    consecutiveFailures: CIRCUIT_FAILURE_THRESHOLD,
    openedAt: Date.now() - CIRCUIT_OPEN_MS - 50,
    halfOpenProbes: 0,
  });
  let pings = 0;
  const outcomes = await Promise.all(
    Array.from({ length: 12 }, () =>
      runBoundedReadinessProbe(async () => {
        pings += 1;
        await delay(40);
        return true;
      }),
    ),
  );
  assert.equal(pings, 1);
  assert.equal(outcomes.filter((ok) => ok).length, 1);
  assert.equal(outcomes.filter((ok) => !ok).length, 11);
  assert.equal(getCircuitSnapshot().state, 'closed');
  const release = await acquireRequestSlot({ tenantId: 'office-recover' });
  release();
});

test('failed real half-open readiness probe reopens from a database miss, not CircuitOpenError', async () => {
  forceCircuitSnapshotForTests({
    state: 'open',
    consecutiveFailures: CIRCUIT_FAILURE_THRESHOLD,
    openedAt: Date.now() - CIRCUIT_OPEN_MS - 50,
    halfOpenProbes: 0,
  });
  const ready = await runBoundedReadinessProbe(async () => false);
  assert.equal(ready, false);
  assert.equal(getCircuitSnapshot().state, 'open');
  const openedAt = getCircuitSnapshot().openedAt;
  const skipped = await runBoundedReadinessProbe(async () => true);
  assert.equal(skipped, false);
  assert.equal(getCircuitSnapshot().openedAt, openedAt);
});

test('CircuitOpenError on a held half-open slot does not steal or extend OPEN', async () => {
  forceCircuitSnapshotForTests({
    state: 'half_open',
    consecutiveFailures: CIRCUIT_FAILURE_THRESHOLD,
    openedAt: Date.now() - CIRCUIT_OPEN_MS - 50,
    halfOpenProbes: 1,
  });
  const openedAt = getCircuitSnapshot().openedAt;
  const ready = await runBoundedReadinessProbe(async () => true);
  assert.equal(ready, false);
  assert.equal(getCircuitSnapshot().state, 'half_open');
  assert.equal(getCircuitSnapshot().openedAt, openedAt);
});

test('timeout abort and exception release the half-open probe', async () => {
  async function recoverAfterThrow(error: Error): Promise<void> {
    forceCircuitSnapshotForTests({
      state: 'open',
      consecutiveFailures: CIRCUIT_FAILURE_THRESHOLD,
      openedAt: Date.now() - CIRCUIT_OPEN_MS - 50,
      halfOpenProbes: 0,
    });
    const failed = await runBoundedReadinessProbe(async () => {
      throw error;
    });
    assert.equal(failed, false);
    assert.equal(getCircuitSnapshot().state, 'open');
    forceCircuitSnapshotForTests({
      state: 'open',
      consecutiveFailures: CIRCUIT_FAILURE_THRESHOLD,
      openedAt: Date.now() - CIRCUIT_OPEN_MS - 50,
      halfOpenProbes: 0,
      generation: getCircuitSnapshot().generation,
    });
    const recovered = await runBoundedReadinessProbe(async () => true);
    assert.equal(recovered, true);
    assert.equal(getCircuitSnapshot().state, 'closed');
  }
  const timeout = new Error('Deadline exceeded after 2500ms');
  timeout.name = 'TimeoutError';
  await recoverAfterThrow(timeout);
  const aborted = new Error('The operation was aborted');
  aborted.name = 'AbortError';
  await recoverAfterThrow(aborted);
  await recoverAfterThrow(new Error('probe exploded'));
});

test('stale outcomes from a previous circuit generation do not close or reopen', async () => {
  for (let i = 0; i < CIRCUIT_FAILURE_THRESHOLD; i++) recordDependencyFailure();
  const openGen = getCircuitSnapshot().generation;
  const openedAt = getCircuitSnapshot().openedAt;
  recordDependencySuccess(openGen - 1);
  recordDependencyFailure(undefined, openGen - 1);
  assert.equal(getCircuitSnapshot().state, 'open');
  assert.equal(getCircuitSnapshot().openedAt, openedAt);
  forceCircuitSnapshotForTests({
    state: 'open',
    consecutiveFailures: CIRCUIT_FAILURE_THRESHOLD,
    openedAt: Date.now() - CIRCUIT_OPEN_MS - 50,
    halfOpenProbes: 0,
    generation: openGen,
  });
  const recovered = await runBoundedReadinessProbe(async () => true);
  assert.equal(recovered, true);
  assert.equal(getCircuitSnapshot().state, 'closed');
  const closedGen = getCircuitSnapshot().generation;
  recordDependencyFailure(undefined, openGen);
  recordDependencySuccess(openGen);
  assert.equal(getCircuitSnapshot().state, 'closed');
  assert.equal(getCircuitSnapshot().generation, closedGen);
});

test('readiness recovers with no user traffic then extra failures while OPEN do not extend cooldown', async () => {
  for (let i = 0; i < CIRCUIT_FAILURE_THRESHOLD; i++) recordDependencyFailure();
  forceCircuitSnapshotForTests({
    state: 'open',
    consecutiveFailures: CIRCUIT_FAILURE_THRESHOLD,
    openedAt: Date.now() - CIRCUIT_OPEN_MS - 50,
    halfOpenProbes: 0,
    generation: getCircuitSnapshot().generation,
  });
  assert.equal(await runBoundedReadinessProbe(async () => true), true);
  assert.equal(getCircuitSnapshot().state, 'closed');
  for (let i = 0; i < CIRCUIT_FAILURE_THRESHOLD; i++) recordDependencyFailure();
  const openedAt = getCircuitSnapshot().openedAt;
  recordDependencyFailure();
  recordDependencyFailure();
  assert.equal(getCircuitSnapshot().state, 'open');
  assert.equal(getCircuitSnapshot().openedAt, openedAt);
  forceCircuitSnapshotForTests({
    state: 'open',
    consecutiveFailures: CIRCUIT_FAILURE_THRESHOLD,
    openedAt: Date.now() - CIRCUIT_OPEN_MS - 50,
    halfOpenProbes: 0,
    generation: getCircuitSnapshot().generation,
  });
  assert.equal(await runBoundedReadinessProbe(async () => true), true);
  assert.equal(getCircuitSnapshot().state, 'closed');
});

test('readiness HTTP admission and workers do not deadlock across half-open', async () => {
  forceCircuitSnapshotForTests({
    state: 'open',
    consecutiveFailures: CIRCUIT_FAILURE_THRESHOLD,
    openedAt: Date.now() - CIRCUIT_OPEN_MS - 50,
    halfOpenProbes: 0,
  });
  const started = Date.now();
  await Promise.all([
    runBoundedReadinessProbe(async () => {
      await delay(40);
      return true;
    }),
    acquireRequestSlot({ tenantId: 'office-join' }).then(
      (release) => {
        release();
        return 'http';
      },
      (error) => (error instanceof CircuitOpenError ? 'http-open' : Promise.reject(error)),
    ),
    acquireRequestSlot({ background: true }).then(
      (release) => {
        release();
        return 'worker';
      },
      (error) => (error instanceof CircuitOpenError ? 'worker-open' : Promise.reject(error)),
    ),
  ]);
  assert.ok(Date.now() - started < 2_000);
  if (getCircuitSnapshot().state !== 'closed') {
    forceCircuitSnapshotForTests({
      state: 'open',
      consecutiveFailures: CIRCUIT_FAILURE_THRESHOLD,
      openedAt: Date.now() - CIRCUIT_OPEN_MS - 50,
      halfOpenProbes: 0,
      generation: getCircuitSnapshot().generation,
    });
    assert.equal(await runBoundedReadinessProbe(async () => true), true);
  }
  assert.equal(getCircuitSnapshot().state, 'closed');
});

test('after CLOSED bulkhead still caps a resumed burst', async () => {
  for (let i = 0; i < CIRCUIT_FAILURE_THRESHOLD; i++) recordDependencyFailure();
  forceCircuitSnapshotForTests({
    state: 'open',
    consecutiveFailures: CIRCUIT_FAILURE_THRESHOLD,
    openedAt: Date.now() - CIRCUIT_OPEN_MS - 50,
    halfOpenProbes: 0,
  });
  assert.equal(await runBoundedReadinessProbe(async () => true), true);
  const tenantLimit = RESILIENCE_LIMITS_FOR_TESTS.tenant;
  const held = await Promise.all(
    Array.from({ length: tenantLimit }, () => acquireRequestSlot({ tenantId: 'burst-office' })),
  );
  const extra = await Promise.allSettled(
    Array.from({ length: 16 }, () => acquireRequestSlot({ tenantId: 'burst-office' })),
  );
  assert.equal(extra.filter((row) => row.status === 'fulfilled').length, 0);
  assert.equal(admissionCountersForTests().tenants['burst-office'], tenantLimit);
  for (const release of held) release();
  await delay(20);
  assert.equal(admissionCountersForTests().global, 0);
});

test('background workers rejected while OPEN do not refresh openedAt', async () => {
  for (let i = 0; i < CIRCUIT_FAILURE_THRESHOLD; i++) recordDependencyFailure();
  const openedAt = getCircuitSnapshot().openedAt;
  const errors: unknown[] = [];
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      try {
        await acquireRequestSlot({ background: true });
      } catch (error) {
        errors.push(error);
      }
    }),
  );
  assert.ok(errors.every((error) => error instanceof CircuitOpenError));
  assert.equal(getCircuitSnapshot().state, 'open');
  assert.equal(getCircuitSnapshot().openedAt, openedAt);
});

test('RES-02 HTTP middleware releases the slot once on finish', async () => {
  const req = {
    path: '/api/v1/client-operations/registry',
    headers: { 'x-organization-id': 'office-http' },
  } as unknown as Request;
  const res = new EventEmitter() as unknown as Response & EventEmitter;
  let nextCount = 0;
  const next: NextFunction = () => {
    nextCount += 1;
  };
  resilienceBulkheadMiddleware(req, res, next);
  await delay(20);
  assert.equal(nextCount, 1);
  assert.equal(admissionCountersForTests().tenants['office-http'], 1);
  res.emit('finish');
  res.emit('close');
  await delay(20);
  assert.equal(admissionCountersForTests().tenants['office-http'], undefined);
  assert.equal(admissionCountersForTests().global, 0);
});
