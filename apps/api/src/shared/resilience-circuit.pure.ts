export type CircuitState = 'closed' | 'open' | 'half_open';

export type CircuitEvent = 'success' | 'failure' | 'tick';

export type CircuitConfig = {
  failureThreshold: number;
  openMs: number;
  halfOpenMax: number;
};

export type CircuitSnapshot = {
  state: CircuitState;
  consecutiveFailures: number;
  openedAt: number | null;
  halfOpenProbes: number;
  generation: number;
};

export function emptyCircuitSnapshot(generation = 0): CircuitSnapshot {
  return { state: 'closed', consecutiveFailures: 0, openedAt: null, halfOpenProbes: 0, generation };
}

export function transitionCircuit(
  current: CircuitSnapshot,
  event: CircuitEvent,
  now: number,
  config: CircuitConfig,
): CircuitSnapshot {
  if (event === 'tick' && current.state === 'open' && current.openedAt != null) {
    if (now - current.openedAt >= config.openMs) {
      return {
        state: 'half_open',
        consecutiveFailures: current.consecutiveFailures,
        openedAt: current.openedAt,
        halfOpenProbes: 0,
        generation: current.generation,
      };
    }
  }
  if (event === 'success') {
    return emptyCircuitSnapshot(current.generation + 1);
  }
  if (event === 'failure') {
    if (current.state === 'open') {
      return current;
    }
    if (current.state === 'half_open') {
      return {
        state: 'open',
        consecutiveFailures: current.consecutiveFailures + 1,
        openedAt: now,
        halfOpenProbes: 0,
        generation: current.generation + 1,
      };
    }
    const failures = current.consecutiveFailures + 1;
    if (failures >= config.failureThreshold) {
      return {
        state: 'open',
        consecutiveFailures: failures,
        openedAt: now,
        halfOpenProbes: 0,
        generation: current.generation + 1,
      };
    }
    return { ...current, consecutiveFailures: failures };
  }
  return current;
}

export function circuitAllowsProbe(snapshot: CircuitSnapshot, config: CircuitConfig): boolean {
  if (snapshot.state === 'closed') return true;
  if (snapshot.state === 'half_open') return snapshot.halfOpenProbes < config.halfOpenMax;
  return false;
}

export function noteHalfOpenProbe(snapshot: CircuitSnapshot): CircuitSnapshot {
  if (snapshot.state !== 'half_open') return snapshot;
  return { ...snapshot, halfOpenProbes: snapshot.halfOpenProbes + 1 };
}

export type SlotDecision = 'run' | 'queue' | 'reject';

export function decideSlot(input: {
  inFlight: number;
  limit: number;
  queued: number;
  queueLimit: number;
}): SlotDecision {
  if (input.inFlight < input.limit) return 'run';
  if (input.queued < input.queueLimit) return 'queue';
  return 'reject';
}

export function unavailableMetric(): 'unavailable' {
  return 'unavailable';
}

export function metricOrUnavailable(value: number | null | undefined): number | 'unavailable' {
  if (value == null || !Number.isFinite(value)) return 'unavailable';
  return value;
}
