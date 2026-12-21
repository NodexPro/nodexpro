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

/**
 * Auth/Storage 2xx must not reset the PostgREST data-plane circuit.
 * One global success counter let healthy GoTrue hide a failing security-facts RPC.
 */
export function shouldRecordDataPlaneOutcome(kind: string): boolean {
  const value = String(kind ?? '').trim().toLowerCase();
  return value === 'rpc' || value === 'postgrest' || value === 'other';
}

export type DomainCircuitLane = 'registry' | 'client_case' | 'work_engine' | 'docflow';

export type CircuitLane = 'data_plane' | 'security_facts' | 'optional' | DomainCircuitLane;

export const DOMAIN_CIRCUIT_LANES: readonly DomainCircuitLane[] = [
  'registry',
  'client_case',
  'work_engine',
  'docflow',
];

export const CIRCUIT_LANES: readonly CircuitLane[] = [
  'data_plane',
  'security_facts',
  'optional',
  ...DOMAIN_CIRCUIT_LANES,
];

/** Isolated read aggregates only. Writes and financial RPCs stay on data_plane. */
const ISOLATED_READ_RPCS: Readonly<Record<string, DomainCircuitLane>> = Object.freeze({
  client_operations_registry_facts: 'registry',
  client_operations_registry_chrome_facts: 'registry',
  client_operations_registry_live_load: 'registry',
  client_operations_case_aux_facts: 'client_case',
  client_operations_case_workspace_facts: 'client_case',
  client_operations_case_workspace_inline_facts: 'client_case',
  work_engine_scheduler_due_org_ids: 'work_engine',
  work_engine_scheduler_due_work_item_ids: 'work_engine',
  work_engine_scheduler_due_item_rows: 'work_engine',
  work_engine_count_items_by_state: 'work_engine',
  work_engine_scheduler_org_ids: 'work_engine',
  docflow_task_center_metrics: 'docflow',
  docflow_task_center_threads_page: 'docflow',
  docflow_office_unread_messages_total: 'docflow',
  docflow_office_unread_messages_for_clients: 'docflow',
  docflow_office_inbox_clients_page: 'docflow',
});

export function rpcNameFromUrl(url: string): string | null {
  const match = String(url ?? '')
    .toLowerCase()
    .match(/\/rest\/v1\/rpc\/([a-z0-9_]+)(?:\?|$)/);
  return match?.[1] ?? null;
}

export function isolatedDomainLaneFromUrl(url: string): DomainCircuitLane | null {
  const name = rpcNameFromUrl(url);
  if (!name) return null;
  return ISOLATED_READ_RPCS[name] ?? null;
}

export function isProbeOwnedLane(lane: CircuitLane | null | undefined): boolean {
  return lane != null && lane !== 'data_plane';
}

export function isDomainCircuitLane(lane: CircuitLane | null | undefined): lane is DomainCircuitLane {
  return lane === 'registry' || lane === 'client_case' || lane === 'work_engine' || lane === 'docflow';
}

export function isSecurityFactsUrl(url: string): boolean {
  return /\/rest\/v1\/rpc\/core_request_security_facts(?:\?|$)/i.test(String(url ?? ''));
}

function requestMethod(method?: string): string {
  const value = String(method ?? 'GET').trim().toUpperCase();
  return value || 'GET';
}

/**
 * Only the session-shell RPC is optional. Table reads (organizations, modules)
 * are required data-plane operations used by other domains.
 */
export function isOptionalDataPlaneOperation(input: { url: string; method?: string }): boolean {
  const url = String(input.url ?? '').toLowerCase();
  const method = requestMethod(input.method);
  if (!/\/rest\/v1\/rpc\/core_session_shell_facts(?:\?|$)/.test(url)) return false;
  return method === 'GET' || method === 'HEAD' || method === 'POST';
}

/** Rate-limit / login buckets. Success must not reset Registry or other required RPCs. */
export function isAuxiliaryDataPlaneOperation(input: { url: string }): boolean {
  return /\/rest\/v1\/rpc\/consume_security_rate_bucket(?:\?|$)/i.test(String(input.url ?? ''));
}

/** Isolated read-aggregate RPCs. Prefix matching is intentionally not used. */
export function isIsolatedDomainRpc(url: string): boolean {
  return isolatedDomainLaneFromUrl(url) != null;
}

/** Ready/diagnostics/shell reads. Must not reset registry or security-facts failures. */
export function isOptionalDataPlaneUrl(url: string, method?: string): boolean {
  return isOptionalDataPlaneOperation({ url, method });
}

export function circuitLaneFromUrl(url: string, method?: string): CircuitLane | null {
  if (isSecurityFactsUrl(url)) return 'security_facts';
  if (isOptionalDataPlaneOperation({ url, method })) return 'optional';
  const domain = isolatedDomainLaneFromUrl(url);
  if (domain) return domain;
  return 'data_plane';
}

export function shouldRecordDataPlaneSuccess(input: {
  url: string;
  method?: string;
  circuitState: CircuitState;
  lane?: CircuitLane | null;
}): boolean {
  if (input.circuitState === 'half_open') return true;
  if (isAuxiliaryDataPlaneOperation({ url: input.url })) return false;
  const lane = input.lane ?? circuitLaneFromUrl(input.url, input.method);
  if (isProbeOwnedLane(lane)) return true;
  if (isOptionalDataPlaneOperation({ url: input.url, method: input.method })) return false;
  return true;
}

export function circuitRetryAfterSeconds(input: {
  state: CircuitState;
  openedAt: number | null;
  openMs: number;
  now: number;
}): number {
  if (input.state === 'open' && input.openedAt != null) {
    const remainMs = input.openMs - (input.now - input.openedAt);
    return Math.max(1, Math.ceil(remainMs / 1000));
  }
  if (input.state === 'half_open') return 1;
  return 2;
}

export function circuitAllowsFetchAttempt(input: {
  state: CircuitState;
  probeHeld: boolean;
  insideAdmittedRequest: boolean;
}): boolean {
  if (input.state === 'closed') return true;
  if (input.state === 'open') return false;
  return input.probeHeld === true;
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
