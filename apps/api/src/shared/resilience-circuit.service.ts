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
import { CircuitOpenError } from './fetch-deadline.js';

type Waiter = {
  resolve: (value: 'ok' | 'reject') => void;
  timer: ReturnType<typeof setTimeout>;
};

const config = {
  failureThreshold: CIRCUIT_FAILURE_THRESHOLD,
  openMs: CIRCUIT_OPEN_MS,
  halfOpenMax: CIRCUIT_HALF_OPEN_MAX,
};

let snapshot: CircuitSnapshot = emptyCircuitSnapshot();
let globalInFlight = 0;
let backgroundInFlight = 0;
const tenantInFlight = new Map<string, number>();
const waiters: Waiter[] = [];
let lastStateChangeAt = Date.now();

function currentSnapshot(now = Date.now()): CircuitSnapshot {
  snapshot = transitionCircuit(snapshot, 'tick', now, config);
  return snapshot;
}

export function getCircuitSnapshot(): CircuitSnapshot {
  return { ...currentSnapshot() };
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
}

export function recordDependencySuccess(): void {
  snapshot = transitionCircuit(currentSnapshot(), 'success', Date.now(), config);
  lastStateChangeAt = Date.now();
}

export function recordDependencyFailure(): void {
  snapshot = transitionCircuit(currentSnapshot(), 'failure', Date.now(), config);
  lastStateChangeAt = Date.now();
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
  if (state.state === 'open') throw new CircuitOpenError();
  if (!circuitAllowsProbe(state, config)) throw new CircuitOpenError();
}

export async function acquireRequestSlot(input: {
  tenantId?: string | null;
  background?: boolean;
}): Promise<() => void> {
  const now = Date.now();
  const state = currentSnapshot(now);
  if (state.state === 'open') throw new CircuitOpenError();
  if (state.state === 'half_open') {
    if (!circuitAllowsProbe(state, config)) throw new CircuitOpenError();
    snapshot = noteHalfOpenProbe(state);
  }
  if (input.background && backgroundInFlight >= BACKGROUND_IN_FLIGHT_LIMIT) {
    throw Object.assign(new Error('BACKGROUND_BULKHEAD'), { code: 'TOO_MANY_REQUESTS', statusCode: 429 });
  }
  const tenant = String(input.tenantId ?? '').trim();
  const tenantCount = tenant ? tenantInFlight.get(tenant) ?? 0 : 0;
  if (tenant && tenantCount >= TENANT_IN_FLIGHT_LIMIT) {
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
  if (decision === 'queue') {
    const queued = await new Promise<'ok' | 'reject'>((resolve) => {
      const timer = setTimeout(() => {
        const index = waiters.findIndex((row) => row.resolve === wrapped);
        if (index >= 0) waiters.splice(index, 1);
        resolve('reject');
      }, QUEUE_WAIT_MS);
      const wrapped = (value: 'ok' | 'reject') => {
        clearTimeout(timer);
        resolve(value);
      };
      waiters.push({ resolve: wrapped, timer });
    });
    if (queued !== 'ok') {
      throw Object.assign(new Error('QUEUE_TIMEOUT'), { code: 'TOO_MANY_REQUESTS', statusCode: 429 });
    }
  } else {
    globalInFlight += 1;
  }
  if (input.background) backgroundInFlight += 1;
  if (tenant) tenantInFlight.set(tenant, tenantCount + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    globalInFlight = Math.max(0, globalInFlight - 1);
    if (input.background) backgroundInFlight = Math.max(0, backgroundInFlight - 1);
    if (tenant) {
      const next = (tenantInFlight.get(tenant) ?? 1) - 1;
      if (next <= 0) tenantInFlight.delete(tenant);
      else tenantInFlight.set(tenant, next);
    }
    const waiter = waiters.shift();
    if (waiter) {
      globalInFlight += 1;
      waiter.resolve('ok');
    }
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
