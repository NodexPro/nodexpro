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
  circuitAllowsFetchAttempt,
  circuitAllowsProbe,
  circuitRetryAfterSeconds as retryAfterFromSnapshot,
  decideSlot,
  CIRCUIT_LANES,
  emptyCircuitSnapshot,
  isDomainCircuitLane,
  isProbeOwnedLane,
  noteHalfOpenProbe,
  transitionCircuit,
  type CircuitLane,
  type CircuitSnapshot,
} from './resilience-circuit.pure.js';
import { CircuitOpenError, isLocalCircuitOpenError } from './fetch-deadline.js';

type Waiter = {
  resolve: (value: 'ok' | 'reject') => void;
  timer: ReturnType<typeof setTimeout>;
  tenant: string;
  background: boolean;
};

export type CircuitProbeLease = {
  lane: CircuitLane;
  generation: number;
  released: boolean;
};

type ProbeStore = { leases: Partial<Record<CircuitLane, CircuitProbeLease>> };

const config = {
  failureThreshold: CIRCUIT_FAILURE_THRESHOLD,
  openMs: CIRCUIT_OPEN_MS,
  halfOpenMax: CIRCUIT_HALF_OPEN_MAX,
};

const circuitProbeAls = new AsyncLocalStorage<ProbeStore>();

const snapshots: Record<CircuitLane, CircuitSnapshot> = {
  data_plane: emptyCircuitSnapshot(),
  security_facts: emptyCircuitSnapshot(),
  optional: emptyCircuitSnapshot(),
  registry: emptyCircuitSnapshot(),
  client_case: emptyCircuitSnapshot(),
  work_engine: emptyCircuitSnapshot(),
  docflow: emptyCircuitSnapshot(),
};
let globalInFlight = 0;
let backgroundInFlight = 0;
const tenantInFlight = new Map<string, number>();
const waiters: Waiter[] = [];
let lastStateChangeAt = Date.now();
let admissionTail: Promise<void> = Promise.resolve();

function currentSnapshot(lane: CircuitLane = 'data_plane', now = Date.now()): CircuitSnapshot {
  snapshots[lane] = transitionCircuit(snapshots[lane], 'tick', now, config);
  return snapshots[lane];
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

export function getCircuitSnapshot(lane: CircuitLane = 'data_plane'): CircuitSnapshot {
  return { ...currentSnapshot(lane) };
}

export function isCircuitProbeHeld(lane: CircuitLane = 'data_plane'): boolean {
  const lease = circuitProbeAls.getStore()?.leases[lane];
  return Boolean(lease && lease.released !== true);
}

export function runWithCircuitProbeStore<T>(fn: () => T): T {
  return circuitProbeAls.run({ leases: {} }, fn);
}

export function forceCircuitSnapshotForTests(
  next: Omit<CircuitSnapshot, 'generation'> & { generation?: number },
  lane: CircuitLane = 'data_plane',
): void {
  snapshots[lane] = { generation: 0, ...next };
  lastStateChangeAt = Date.now();
}

export function resetResilienceCircuitForTests(): void {
  for (const lane of CIRCUIT_LANES) snapshots[lane] = emptyCircuitSnapshot();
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

export function recordDependencySuccess(generation?: number, lane: CircuitLane = 'data_plane'): void {
  const state = currentSnapshot(lane);
  if (generation != null && generation !== state.generation) return;
  snapshots[lane] = transitionCircuit(state, 'success', Date.now(), config);
  lastStateChangeAt = Date.now();
}

/** Only real dependency attempts. Local CircuitOpenError must not call this. */
export function recordDependencyFailure(
  cause?: unknown,
  generation?: number,
  lane: CircuitLane = 'data_plane',
): void {
  if (isLocalCircuitOpenError(cause)) return;
  const state = currentSnapshot(lane);
  if (generation != null && generation !== state.generation) return;
  snapshots[lane] = transitionCircuit(state, 'failure', Date.now(), config);
  lastStateChangeAt = Date.now();
}

export function withCircuitRecoveryProbe<T>(probe: () => Promise<T>): Promise<T> {
  return runWithCircuitProbeStore(async () => {
    let lease: CircuitProbeLease | null = null;
    const allowed = await withAdmission((): 'ok' | 'denied' => {
      const state = currentSnapshot();
      if (state.state === 'open') return 'denied';
      if (state.state === 'half_open') {
        lease = takeHalfOpenProbe('data_plane');
        if (!lease) return 'denied';
      }
      return 'ok';
    });
    if (allowed !== 'ok') throw new CircuitOpenError();
    try {
      return await probe();
    } finally {
      await withAdmission(() => {
        if (lease) releaseHalfOpenProbe(lease);
      });
    }
  });
}

export async function runBoundedReadinessProbe(ping: () => Promise<boolean>): Promise<boolean> {
  if (isCircuitOpen()) return false;
  const before = getCircuitSnapshot();
  try {
    return await withCircuitRecoveryProbe(async () => {
      const generation = getCircuitSnapshot().generation;
      const ok = await ping();
      if (ok) {
        // CLOSED liveness/readiness 200 must not hide a failing security-facts RPC.
        if (before.state === 'half_open') recordDependencySuccess(generation);
      } else {
        recordDependencyFailure(undefined, generation);
      }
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

export function assertCircuitAllowsTraffic(
  _insideAdmittedRequest = false,
  lane: CircuitLane = 'data_plane',
): CircuitProbeLease | null {
  const state = currentSnapshot(lane);
  if (isDomainCircuitLane(lane) && currentSnapshot('data_plane').state === 'open') {
    throw new CircuitOpenError();
  }
  if (state.state === 'closed') return null;
  if (state.state === 'open') throw new CircuitOpenError();
  if (isProbeOwnedLane(lane)) {
    const lease = takeHalfOpenProbe(lane);
    if (!lease) throw new CircuitOpenError();
    return lease;
  }
  const held = circuitProbeAls.getStore()?.leases.data_plane;
  if (
    circuitAllowsFetchAttempt({
      state: state.state,
      probeHeld: Boolean(held && held.released !== true),
      insideAdmittedRequest: false,
    })
  ) {
    return held ?? null;
  }
  throw new CircuitOpenError();
}

export function releaseSecurityFactsProbe(lease?: CircuitProbeLease | null): void {
  if (lease) releaseHalfOpenProbe(lease);
}

export function circuitRetryAfterSeconds(now = Date.now(), lane: CircuitLane = 'data_plane'): number {
  const state = currentSnapshot(lane, now);
  return retryAfterFromSnapshot({
    state: state.state,
    openedAt: state.openedAt,
    openMs: config.openMs,
    now,
  });
}

function takeHalfOpenProbe(lane: CircuitLane = 'data_plane'): CircuitProbeLease | null {
  const state = currentSnapshot(lane);
  if (state.state !== 'half_open') return null;
  if (!circuitAllowsProbe(state, config)) return null;
  snapshots[lane] = noteHalfOpenProbe(state);
  const lease: CircuitProbeLease = {
    lane,
    generation: snapshots[lane].generation,
    released: false,
  };
  const store = circuitProbeAls.getStore();
  if (store) store.leases[lane] = lease;
  return lease;
}

function releaseHalfOpenProbe(lease: CircuitProbeLease): void {
  if (!lease || lease.released) return;
  lease.released = true;
  const store = circuitProbeAls.getStore();
  if (store?.leases[lease.lane] === lease) {
    delete store.leases[lease.lane];
  }
  const state = snapshots[lease.lane];
  if (state.generation !== lease.generation) return;
  if (state.state !== 'half_open') return;
  if (state.halfOpenProbes > 0) {
    snapshots[lease.lane] = { ...state, halfOpenProbes: state.halfOpenProbes - 1 };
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
    const state = currentSnapshot('data_plane', now);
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
      if (state.state === 'half_open' && !isCircuitProbeHeld('data_plane')) {
        const lease = takeHalfOpenProbe('data_plane');
        if (!lease) throw new CircuitOpenError();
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
      const lease = circuitProbeAls.getStore()?.leases.data_plane;
      if (lease) releaseHalfOpenProbe(lease);
      releaseReserved({ tenant, background });
      grantFittingWaiter();
    });
  };
}

function openedAtIso(snapshot: CircuitSnapshot): string | null {
  if (snapshot.state !== 'open' && snapshot.state !== 'half_open') return null;
  if (snapshot.openedAt == null) return null;
  return new Date(snapshot.openedAt).toISOString();
}

type LaneDiagnostics = {
  state: CircuitSnapshot['state'];
  failures: number;
  opened_at: string | null;
};

export function circuitLoadSnapshot(): {
  state: CircuitSnapshot['state'];
  consecutive_failures: number;
  security_facts_state: CircuitSnapshot['state'];
  security_facts_failures: number;
  optional_state: CircuitSnapshot['state'];
  optional_failures: number;
  registry_state: CircuitSnapshot['state'];
  registry_failures: number;
  client_case_state: CircuitSnapshot['state'];
  client_case_failures: number;
  work_engine_state: CircuitSnapshot['state'];
  work_engine_failures: number;
  docflow_state: CircuitSnapshot['state'];
  docflow_failures: number;
  lanes: Record<CircuitLane, LaneDiagnostics>;
  global_in_flight: number;
  background_in_flight: number;
  tenant_in_flight: number;
  queued: number;
  last_state_change_at: string;
  data_plane_opened_at: string | null;
  security_facts_opened_at: string | null;
  optional_opened_at: string | null;
  registry_opened_at: string | null;
  client_case_opened_at: string | null;
  work_engine_opened_at: string | null;
  docflow_opened_at: string | null;
} {
  const lanes = {} as Record<CircuitLane, LaneDiagnostics>;
  for (const lane of CIRCUIT_LANES) {
    const snap = currentSnapshot(lane);
    lanes[lane] = {
      state: snap.state,
      failures: snap.consecutiveFailures,
      opened_at: openedAtIso(snap),
    };
  }
  const state = lanes.data_plane;
  const facts = lanes.security_facts;
  const optional = lanes.optional;
  let tenants = 0;
  for (const count of tenantInFlight.values()) tenants += count;
  return {
    state: state.state,
    consecutive_failures: state.failures,
    security_facts_state: facts.state,
    security_facts_failures: facts.failures,
    optional_state: optional.state,
    optional_failures: optional.failures,
    registry_state: lanes.registry.state,
    registry_failures: lanes.registry.failures,
    client_case_state: lanes.client_case.state,
    client_case_failures: lanes.client_case.failures,
    work_engine_state: lanes.work_engine.state,
    work_engine_failures: lanes.work_engine.failures,
    docflow_state: lanes.docflow.state,
    docflow_failures: lanes.docflow.failures,
    lanes,
    global_in_flight: globalInFlight,
    background_in_flight: backgroundInFlight,
    tenant_in_flight: tenants,
    queued: waiters.length,
    last_state_change_at: new Date(lastStateChangeAt).toISOString(),
    data_plane_opened_at: state.opened_at,
    security_facts_opened_at: facts.opened_at,
    optional_opened_at: optional.opened_at,
    registry_opened_at: lanes.registry.opened_at,
    client_case_opened_at: lanes.client_case.opened_at,
    work_engine_opened_at: lanes.work_engine.opened_at,
    docflow_opened_at: lanes.docflow.opened_at,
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
