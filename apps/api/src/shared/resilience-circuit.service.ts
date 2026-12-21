import { AsyncLocalStorage } from 'node:async_hooks';
import {
  BACKGROUND_IN_FLIGHT_LIMIT,
  CIRCUIT_FAILURE_THRESHOLD,
  CIRCUIT_HALF_OPEN_MAX,
  CIRCUIT_OPEN_MS,
  GLOBAL_IN_FLIGHT_LIMIT,
  QUEUE_LIMIT,
  QUEUE_WAIT_MS,
  TENANT_IN_FLIGHT_LIMIT,
} from './resilience-deadlines.pure.js';
import {
  circuitAllowsProbe,
  decideSlot,
  emptyCircuitSnapshot,
  noteHalfOpenProbe,
  transitionCircuit,
  type CircuitSnapshot,
} from './resilience-circuit.pure.js';
import { CircuitOpenError, isLocalCircuitOpenError } from './fetch-deadline.js';

type Waiter = {
  resolve: (value: 'ok' | 'reject') => void;
  timer: ReturnType<typeof setTimeout>;
  tenant: string;
  background: boolean;
};

type ProbeStore = { held: boolean };

const config = {
  failureThreshold: CIRCUIT_FAILURE_THRESHOLD,
  openMs: CIRCUIT_OPEN_MS,
  halfOpenMax: CIRCUIT_HALF_OPEN_MAX,
};

const circuitProbeAls = new AsyncLocalStorage<ProbeStore>();

let snapshot: CircuitSnapshot = emptyCircuitSnapshot();
let globalInFlight = 0;
let backgroundInFlight = 0;
const tenantInFlight = new Map<string, number>();
const waiters: Waiter[] = [];
let lastStateChangeAt = Date.now();
let admissionTail: Promise<void> = Promise.resolve();

function currentSnapshot(now = Date.now()): CircuitSnapshot {
  snapshot = transitionCircuit(snapshot, 'tick', now, config);
  return snapshot;
}

function withAdmission<T>(fn: () => T): Promise<T> {
  const run = admissionTail.then(fn, fn);
  admissionTail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function tenantCount(tenant: string): number {
  return tenant ? tenantInFlight.get(tenant) ?? 0 : 0;
}

function canReserve(input: { tenant: string; background: boolean }): boolean {
  if (globalInFlight >= GLOBAL_IN_FLIGHT_LIMIT) return false;
  if (input.background && backgroundInFlight >= BACKGROUND_IN_FLIGHT_LIMIT) return false;
  if (input.tenant && tenantCount(input.tenant) >= TENANT_IN_FLIGHT_LIMIT) return false;
  return true;
}

function reserveSlot(input: { tenant: string; background: boolean }): void {
  globalInFlight += 1;
  if (input.background) backgroundInFlight += 1;
  if (input.tenant) tenantInFlight.set(input.tenant, tenantCount(input.tenant) + 1);
}

function releaseReserved(input: { tenant: string; background: boolean }): void {
  globalInFlight = Math.max(0, globalInFlight - 1);
  if (input.background) backgroundInFlight = Math.max(0, backgroundInFlight - 1);
  if (input.tenant) {
    const next = tenantCount(input.tenant) - 1;
    if (next <= 0) tenantInFlight.delete(input.tenant);
    else tenantInFlight.set(input.tenant, next);
  }
}

function grantFittingWaiter(): void {
  const state = currentSnapshot();
  if (state.state === 'open') return;
  const index = waiters.findIndex((row) => canReserve({ tenant: row.tenant, background: row.background }));
  if (index < 0) return;
  const waiter = waiters.splice(index, 1)[0];
  if (!waiter) return;
  clearTimeout(waiter.timer);
  reserveSlot({ tenant: waiter.tenant, background: waiter.background });
  waiter.resolve('ok');
}

export function getCircuitSnapshot(): CircuitSnapshot {
  return { ...currentSnapshot() };
}

export function isCircuitProbeHeld(): boolean {
  return circuitProbeAls.getStore()?.held === true;
}

export function runWithCircuitProbeStore<T>(fn: () => T): T {
  return circuitProbeAls.run({ held: false }, fn);
}

export function forceCircuitSnapshotForTests(
  next: Omit<CircuitSnapshot, 'generation'> & { generation?: number },
): void {
  snapshot = { generation: 0, ...next };
  lastStateChangeAt = Date.now();
}

export function resetResilienceCircuitForTests(): void {
  snapshot = emptyCircuitSnapshot();
  globalInFlight = 0;
  backgroundInFlight = 0;
  tenantInFlight.clear();
  for (const waiter of waiters) {
    clearTimeout(waiter.timer);
    waiter.resolve('reject');
  }
  waiters.length = 0;
  lastStateChangeAt = Date.now();
  admissionTail = Promise.resolve();
}

export function recordDependencySuccess(generation?: number): void {
  const state = currentSnapshot();
  if (generation != null && generation !== state.generation) return;
  snapshot = transitionCircuit(state, 'success', Date.now(), config);
  lastStateChangeAt = Date.now();
}

/** Only real dependency attempts. Local CircuitOpenError must not call this. */
export function recordDependencyFailure(cause?: unknown, generation?: number): void {
  if (isLocalCircuitOpenError(cause)) return;
  const state = currentSnapshot();
  if (generation != null && generation !== state.generation) return;
  snapshot = transitionCircuit(state, 'failure', Date.now(), config);
  lastStateChangeAt = Date.now();
}

export function withCircuitRecoveryProbe<T>(probe: () => Promise<T>): Promise<T> {
  return runWithCircuitProbeStore(async () => {
    const allowed = await withAdmission((): 'ok' | 'denied' => {
      const state = currentSnapshot();
      if (state.state === 'open') return 'denied';
      if (state.state === 'half_open' && !takeHalfOpenProbe()) return 'denied';
      return 'ok';
    });
    if (allowed !== 'ok') throw new CircuitOpenError();
    try {
      return await probe();
    } finally {
      await withAdmission(() => {
        releaseHalfOpenProbe();
      });
    }
  });
}

export async function runBoundedReadinessProbe(ping: () => Promise<boolean>): Promise<boolean> {
  if (isCircuitOpen()) return false;
  try {
    return await withCircuitRecoveryProbe(async () => {
      const generation = getCircuitSnapshot().generation;
      const ok = await ping();
      if (ok) recordDependencySuccess(generation);
      else recordDependencyFailure(undefined, generation);
      return ok;
    });
  } catch (error) {
    if (isLocalCircuitOpenError(error)) return false;
    const generation = getCircuitSnapshot().generation;
    recordDependencyFailure(error, generation);
    return false;
  }
}

export function isCircuitOpen(): boolean {
  return currentSnapshot().state === 'open';
}

export function isBackgroundLoadAllowed(): boolean {
  const state = currentSnapshot();
  if (state.state === 'open') return false;
  if (backgroundInFlight >= BACKGROUND_IN_FLIGHT_LIMIT) return false;
  return true;
}

export function assertCircuitAllowsTraffic(): void {
  const state = currentSnapshot();
  if (state.state === 'closed') return;
  if (isCircuitProbeHeld()) return;
  throw new CircuitOpenError();
}

function takeHalfOpenProbe(): boolean {
  const state = currentSnapshot();
  if (state.state === 'open') return false;
  if (state.state === 'closed') return true;
  if (!circuitAllowsProbe(state, config)) return false;
  snapshot = noteHalfOpenProbe(state);
  const store = circuitProbeAls.getStore();
  if (store) store.held = true;
  return true;
}

function releaseHalfOpenProbe(): void {
  const store = circuitProbeAls.getStore();
  if (!store?.held) return;
  store.held = false;
  if (snapshot.state === 'half_open' && snapshot.halfOpenProbes > 0) {
    snapshot = { ...snapshot, halfOpenProbes: snapshot.halfOpenProbes - 1 };
  }
}

export async function acquireRequestSlot(input: {
  tenantId?: string | null;
  background?: boolean;
}): Promise<() => void> {
  const tenant = String(input.tenantId ?? '').trim();
  const background = input.background === true;

  const admitted = await withAdmission(async (): Promise<'run' | 'queued-ok'> => {
    const now = Date.now();
    const state = currentSnapshot(now);
    if (state.state === 'open') throw new CircuitOpenError();

    if (background && backgroundInFlight >= BACKGROUND_IN_FLIGHT_LIMIT) {
      throw Object.assign(new Error('BACKGROUND_BULKHEAD'), { code: 'TOO_MANY_REQUESTS', statusCode: 429 });
    }
    if (tenant && tenantCount(tenant) >= TENANT_IN_FLIGHT_LIMIT) {
      throw Object.assign(new Error('TENANT_BULKHEAD'), { code: 'TOO_MANY_REQUESTS', statusCode: 429 });
    }

    const decision = decideSlot({
      inFlight: globalInFlight,
      limit: GLOBAL_IN_FLIGHT_LIMIT,
      queued: waiters.length,
      queueLimit: QUEUE_LIMIT,
    });
    if (decision === 'reject') {
      throw Object.assign(new Error('GLOBAL_BULKHEAD'), { code: 'TOO_MANY_REQUESTS', statusCode: 429 });
    }
    if (decision === 'run') {
      if (state.state === 'half_open' && !isCircuitProbeHeld() && !takeHalfOpenProbe()) {
        throw new CircuitOpenError();
      }
      reserveSlot({ tenant, background });
      return 'run';
    }
    return 'queued-ok';
  });

  if (admitted === 'queued-ok') {
    const queued = await new Promise<'ok' | 'reject'>((resolve) => {
      const waiter: Waiter = {
        tenant,
        background,
        resolve: (value) => {
          clearTimeout(waiter.timer);
          resolve(value);
        },
        timer: setTimeout(() => {
          void withAdmission(() => {
            const index = waiters.findIndex((row) => row === waiter);
            if (index >= 0) waiters.splice(index, 1);
            resolve('reject');
          });
        }, QUEUE_WAIT_MS),
      };
      void withAdmission(() => {
        if (!canReserve({ tenant, background }) || globalInFlight >= GLOBAL_IN_FLIGHT_LIMIT) {
          waiters.push(waiter);
          return;
        }
        if (waiters.length > 0) {
          waiters.push(waiter);
          grantFittingWaiter();
          return;
        }
        clearTimeout(waiter.timer);
        reserveSlot({ tenant, background });
        resolve('ok');
      });
    });
    if (queued !== 'ok') {
      throw Object.assign(new Error('QUEUE_TIMEOUT'), { code: 'TOO_MANY_REQUESTS', statusCode: 429 });
    }
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    void withAdmission(() => {
      releaseHalfOpenProbe();
      releaseReserved({ tenant, background });
      grantFittingWaiter();
    });
  };
}

export function circuitLoadSnapshot(): {
  state: CircuitSnapshot['state'];
  consecutive_failures: number;
  global_in_flight: number;
  background_in_flight: number;
  tenant_in_flight: number;
  queued: number;
  last_state_change_at: string;
} {
  const state = currentSnapshot();
  let tenants = 0;
  for (const count of tenantInFlight.values()) tenants += count;
  return {
    state: state.state,
    consecutive_failures: state.consecutiveFailures,
    global_in_flight: globalInFlight,
    background_in_flight: backgroundInFlight,
    tenant_in_flight: tenants,
    queued: waiters.length,
    last_state_change_at: new Date(lastStateChangeAt).toISOString(),
  };
}

export const RESILIENCE_LIMITS_FOR_TESTS = {
  global: GLOBAL_IN_FLIGHT_LIMIT,
  tenant: TENANT_IN_FLIGHT_LIMIT,
  background: BACKGROUND_IN_FLIGHT_LIMIT,
  queue: QUEUE_LIMIT,
};

export function admissionCountersForTests(): {
  global: number;
  background: number;
  tenants: Record<string, number>;
  queued: number;
} {
  const tenants: Record<string, number> = {};
  for (const [id, count] of tenantInFlight.entries()) tenants[id] = count;
  return {
    global: globalInFlight,
    background: backgroundInFlight,
    tenants,
    queued: waiters.length,
  };
}
