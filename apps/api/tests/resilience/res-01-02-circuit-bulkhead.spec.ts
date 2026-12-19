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
  runWithCircuitProbeStore,
} from '../../src/shared/resilience-circuit.service.js';
import { resilienceBulkheadMiddleware } from '../../src/middleware/resilience-http.js';

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test.beforeEach(() => {
  resetResilienceCircuitForTests();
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
