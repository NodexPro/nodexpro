/**
 * Request timing — measurement only, no business behavior.
 *
 * Every API request does a chain of network calls to Supabase (auth + REST). In production those calls are the
 * dominant cost, so the only trustworthy way to see where a request's time goes is to measure it on the real
 * deployment. This adds ONE response header, `Server-Timing`, visible in the browser DevTools (Network → request →
 * Timing) without any extra tooling:
 *
 *   Server-Timing: total;dur=2310;desc="API time in the process", db;dur=3120;desc="21 data calls, avg 148ms,
 *                  max 402ms (sum of overlapping calls)"
 *
 *   total  wall time the API spent on the request (excludes the browser/Vercel/Render network legs and any Render
 *          cold start, which happen before the request reaches Express).
 *   db     number of data calls (REST + Auth), the average and the slowest single call. `avg` is the real
 *          Render→Supabase round-trip cost per call; `sum` > `total` means calls already overlap.
 *
 * Only aggregates are exposed: no table names, queries, ids or payloads. Calls started outside a request are not
 * counted. The wrapper delegates to `globalThis.fetch` untouched (same arguments, same result, same errors).
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';
import { uptime } from 'node:process';
import {
  ingestFrontendTimings,
  isPerformanceObservabilityEnabled,
  noteActiveRequest,
  recordPerformanceSample,
} from './performance-observability.js';
import {
  FE_PERF_HEADER,
  INTERVAL_CAP,
  classifyDbCallKind,
  classifyOperationKey,
  countSequentialWaves,
  isTimeoutStatus,
  parseSqlDurationFromHeaders,
  sanitizeFePerfPayload,
  toRouteTemplate,
  type CallInterval,
  type DbCallKind,
} from './performance-observability.pure.js';
import {
  deadlineClassForRequest,
  deadlineMsForUrl,
  type ResilienceDeadlineClass,
} from './resilience-deadlines.pure.js';
import {
  CircuitOpenError,
  DeadlineExceededError,
  fetchWithDeadline,
  mergeAbortSignals,
  toAbortSignalTimeoutMs,
} from './fetch-deadline.js';
import {
  circuitLaneFromUrl,
  isProbeOwnedLane,
  shouldRecordDataPlaneOutcome,
  shouldRecordDataPlaneSuccess,
} from './resilience-circuit.pure.js';
import {
  assertCircuitAllowsTraffic,
  getCircuitSnapshot,
  recordDependencyFailure,
  recordDependencySuccess,
  releaseSecurityFactsProbe,
  type CircuitProbeLease,
} from './resilience-circuit.service.js';
import { isDependencyTransportFailure } from './resilience-transport.pure.js';
import { noteCommandDbCalls } from './independent-diagnostics-counters.js';

type TimingStore = {
  startedAt: number;
  calls: number;
  sumMs: number;
  maxMs: number;
  applied?: boolean;
  stages?: Record<string, number>;
  inFlight?: number;
  waves?: number;
  maxParallel?: number;
  intervals?: CallInterval[];
  callKinds?: Record<DbCallKind, number>;
  templates?: Map<string, number>;
  responseBytes?: number;
  sqlMsSum?: number;
  sqlMsCount?: number;
  operationKey?: string;
  historical?: boolean;
  write?: boolean;
  deadlineClass?: ResilienceDeadlineClass;
  writeStarted?: boolean;
  abort?: AbortController;
  deadlineAt?: number;
};

export function mergeServerTiming(existing: string | undefined, measured: string): string {
  const prior = typeof existing === 'string' ? existing.trim() : '';
  if (!prior) return measured;
  return `${measured}, ${prior}`;
}

function readExistingServerTiming(res: Response): string | undefined {
  if (typeof res.getHeader !== 'function') return undefined;
  const raw = res.getHeader('Server-Timing');
  if (typeof raw === 'string' && raw.trim()) return raw;
  if (Array.isArray(raw)) {
    const joined = raw.filter((part) => typeof part === 'string' && part.trim()).join(', ');
    return joined || undefined;
  }
  return undefined;
}

const storage = new AsyncLocalStorage<TimingStore>();
const suppressDataPlaneAls = new AsyncLocalStorage<true>();

/** Observer probes must not open or close the user data-plane circuit. */
export function runWithoutDataPlaneCircuit<T>(fn: () => Promise<T>): Promise<T> {
  return suppressDataPlaneAls.run(true, fn);
}

const now = (): number => performance.now();

function emptyStore(): TimingStore {
  return {
    startedAt: now(),
    calls: 0,
    sumMs: 0,
    maxMs: 0,
    applied: false,
    inFlight: 0,
    waves: 0,
    maxParallel: 0,
    intervals: [],
    callKinds: { rpc: 0, postgrest: 0, auth: 0, storage: 0, other: 0 },
    templates: new Map(),
    responseBytes: 0,
    sqlMsSum: 0,
    sqlMsCount: 0,
  };
}

function requestUrl(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  if (input && typeof input === 'object' && 'url' in input) {
    return String((input as { url?: string }).url ?? '');
  }
  return '';
}

function requestMethod(input: Parameters<typeof fetch>[0], init?: RequestInit): string {
  if (init?.method) return String(init.method).toUpperCase();
  if (input && typeof input === 'object' && 'method' in input) {
    const method = (input as { method?: string }).method;
    if (method) return String(method).toUpperCase();
  }
  return 'GET';
}

/**
 * `fetch` for the Supabase clients: call accounting plus a measured deadline.
 * AbortSignal / HTTP abort is not a PostgreSQL cancel. Isolated tests prove
 * statement_timeout separately. This only bounds the Node wait.
 */
export const timedFetch: typeof fetch = async (input, init) => {
  const store = storage.getStore();
  const url = requestUrl(input);
  const deadlineClass = store?.deadlineClass ?? 'interactive_get';
  let deadlineMs = deadlineMsForUrl(url, deadlineClass);
  if (store?.deadlineAt != null) {
    const remaining = store.deadlineAt - now();
    if (remaining <= 0 || store.abort?.signal.aborted) {
      throw new DeadlineExceededError(deadlineMs, url);
    }
    const remainingTimeout = toAbortSignalTimeoutMs(Math.min(deadlineMs, remaining));
    if (remainingTimeout == null) {
      throw new DeadlineExceededError(deadlineMs, url);
    }
    deadlineMs = remainingTimeout;
  }
  if (store?.write) store.writeStarted = true;
  const t0 = now();
  if (store) {
    store.inFlight = (store.inFlight ?? 0) + 1;
    store.waves = (store.waves ?? 0) + (store.inFlight === 1 ? 1 : 0);
    store.maxParallel = Math.max(store.maxParallel ?? 0, store.inFlight);
    const kind = classifyDbCallKind(url);
    store.callKinds = store.callKinds ?? { rpc: 0, postgrest: 0, auth: 0, storage: 0, other: 0 };
    store.callKinds[kind] += 1;
    store.templates = store.templates ?? new Map();
    const template = toRouteTemplate(url.replace(/^https?:\/\/[^/]+/i, ''));
    store.templates.set(template, (store.templates.get(template) ?? 0) + 1);
  }
  let attemptGeneration: number | undefined;
  let circuitStateAtAttempt: 'closed' | 'open' | 'half_open' | undefined;
  let probeLease: CircuitProbeLease | null = null;
  const method = requestMethod(input, init);
  const lane =
    shouldRecordDataPlaneOutcome(classifyDbCallKind(url)) && suppressDataPlaneAls.getStore() !== true
      ? circuitLaneFromUrl(url, method)
      : null;
  try {
    if (lane) {
      probeLease = assertCircuitAllowsTraffic(false, lane);
      const snap = getCircuitSnapshot(lane);
      attemptGeneration = snap.generation;
      circuitStateAtAttempt = snap.state;
    }
    const response = await fetchWithDeadline(
      input,
      { ...init, signal: mergeAbortSignals([init?.signal, store?.abort?.signal]) },
      deadlineMs,
    );
    if (lane) {
      if (response.ok || (response.status >= 400 && response.status < 500 && response.status !== 429)) {
        if (
          shouldRecordDataPlaneSuccess({
            url,
            method,
            circuitState: circuitStateAtAttempt ?? 'closed',
            lane,
          })
        ) {
          recordDependencySuccess(attemptGeneration, lane);
        }
      } else if (response.status >= 500 || response.status === 429) {
        recordDependencyFailure(undefined, attemptGeneration, lane);
      }
    }
    const sqlMs = parseSqlDurationFromHeaders(response.headers);
    if (store && sqlMs != null) {
      store.sqlMsSum = (store.sqlMsSum ?? 0) + sqlMs;
      store.sqlMsCount = (store.sqlMsCount ?? 0) + 1;
    }
    const length = Number(response.headers.get('content-length'));
    if (store && Number.isFinite(length) && length > 0) store.responseBytes = (store.responseBytes ?? 0) + length;
    return response;
  } catch (error) {
    if (error instanceof CircuitOpenError) throw error;
    if (lane && isDependencyTransportFailure(error)) {
      recordDependencyFailure(error, attemptGeneration, lane);
    }
    throw error;
  } finally {
    if (probeLease && isProbeOwnedLane(lane)) {
      releaseSecurityFactsProbe(probeLease);
    }
    if (store) {
      const ms = now() - t0;
      store.calls += 1;
      store.sumMs += ms;
      if (ms > store.maxMs) store.maxMs = ms;
      store.inFlight = Math.max(0, (store.inFlight ?? 1) - 1);
      store.intervals = store.intervals ?? [];
      if (store.intervals.length < INTERVAL_CAP) {
        store.intervals.push({ start: t0, end: t0 + ms });
      }
    }
  }
};

/** Live snapshot for `[client-operations-timing]` logs. Null outside a request. */
export function getRequestTimingSnapshot(): {
  calls: number;
  sum_ms: number;
  max_ms: number;
  elapsed_ms: number;
  rpc_calls: number;
  postgrest_calls: number;
  auth_calls: number;
  storage_calls: number;
  sql_ms: number | null;
  waves: number;
} | null {
  const store = storage.getStore();
  if (!store) return null;
  const waves = countSequentialWaves(store.intervals ?? []);
  return {
    calls: store.calls,
    sum_ms: store.sumMs,
    max_ms: store.maxMs,
    elapsed_ms: Math.max(0, now() - store.startedAt),
    rpc_calls: store.callKinds?.rpc ?? 0,
    postgrest_calls: store.callKinds?.postgrest ?? 0,
    auth_calls: store.callKinds?.auth ?? 0,
    storage_calls: store.callKinds?.storage ?? 0,
    sql_ms: (store.sqlMsCount ?? 0) > 0 ? store.sqlMsSum ?? 0 : null,
    waves: waves.waves || store.waves || 0,
  };
}

export function recordRequestStageTimings(stages: Record<string, number> | null | undefined): void {
  const store = storage.getStore();
  if (!store || !stages) return;
  store.stages = { ...(store.stages ?? {}), ...stages };
}

export function recordRequestOperationMeta(meta: {
  historical?: boolean;
  write?: boolean;
  operationKey?: string;
}): void {
  const store = storage.getStore();
  if (!store) return;
  if (meta.historical != null) store.historical = meta.historical;
  if (meta.write != null) store.write = meta.write;
  if (meta.operationKey) store.operationKey = meta.operationKey;
}

function formatStageTimingMetrics(stages: Record<string, number> | undefined): string {
  if (!stages) return '';
  return Object.entries(stages)
    .filter(([, ms]) => Number.isFinite(ms) && ms >= 0)
    .map(([name, ms]) => {
      const metric = name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
      return `${metric};dur=${ms.toFixed(0)}`;
    })
    .join(', ');
}

export function formatServerTiming(store: TimingStore, at: number = now()): string {
  const total = Math.max(0, at - store.startedAt);
  const avg = store.calls > 0 ? store.sumMs / store.calls : 0;
  const db =
    `db;dur=${store.sumMs.toFixed(0)};desc="${store.calls} data calls, avg ${avg.toFixed(0)}ms, ` +
    `max ${store.maxMs.toFixed(0)}ms (sum of overlapping calls)"`;
  const stages = formatStageTimingMetrics(store.stages);
  const base = `total;dur=${total.toFixed(0)};desc="API time in the process", ${db}`;
  return stages ? `${base}, ${stages}` : base;
}

function stageMs(store: TimingStore, keys: string[]): number | null {
  if (!store.stages) return null;
  let sum = 0;
  let found = false;
  for (const key of keys) {
    const value = store.stages[key];
    if (typeof value === 'number' && Number.isFinite(value)) {
      sum += value;
      found = true;
    }
  }
  return found ? sum : null;
}

function publishSample(req: Request, res: Response, store: TimingStore): void {
  if (!isPerformanceObservabilityEnabled()) return;
  try {
    const total = Math.max(0, now() - store.startedAt);
    const waves = countSequentialWaves(store.intervals ?? []);
    const status = typeof res.statusCode === 'number' ? res.statusCode : 0;
    const method = String(req.method ?? 'GET').toUpperCase();
    const path = String(req.originalUrl ?? req.path ?? '');
    const operationKey = classifyOperationKey(method, path);
    const write = store.write ?? method !== 'GET';
    recordPerformanceSample({
      operation_key: operationKey,
      method,
      route_template: toRouteTemplate(path),
      result: status >= 400 ? 'failure' : 'success',
      http_status: status,
      total_ms: total,
      auth_ms: stageMs(store, ['auth', 'auth_ms']),
      session_ms: stageMs(store, ['session', 'session_ms']),
      membership_ms: stageMs(store, ['membership', 'membership_ms']),
      rbac_ms: stageMs(store, ['rbac', 'rbac_ms']),
      tenant_ms: stageMs(store, ['tenant', 'tenant_ms']),
      domain_validation_ms: stageMs(store, ['domain_validation', 'domain_validation_ms']),
      db_read_ms: write ? null : waves.critical_path_ms,
      db_write_ms: write ? waves.critical_path_ms : null,
      encrypt_ms: stageMs(store, ['encrypt', 'encrypt_ms', 'decrypt', 'decrypt_ms']),
      country_pack_ms: stageMs(store, ['country_pack', 'country_pack_ms']),
      work_engine_ms: stageMs(store, ['work_engine', 'work_engine_ms']),
      aggregate_ms: stageMs(store, ['aggregate', 'aggregate_ms']),
      serialize_ms: stageMs(store, ['serialize', 'serialize_ms']),
      response_bytes: store.responseBytes || null,
      db_calls: store.calls,
      db_rpc_calls: store.callKinds?.rpc ?? 0,
      db_postgrest_calls: store.callKinds?.postgrest ?? 0,
      db_auth_calls: store.callKinds?.auth ?? 0,
      db_waves: waves.waves || store.waves || 0,
      db_parallel_max: Math.max(waves.max_parallel, store.maxParallel ?? 0),
      db_sum_ms: store.sumMs,
      db_max_ms: store.maxMs,
      db_critical_path_ms: waves.critical_path_ms,
      db_sql_ms: (store.sqlMsCount ?? 0) > 0 ? (store.sqlMsSum ?? 0) : null,
      db_sql_available: (store.sqlMsCount ?? 0) > 0,
      timeout: isTimeoutStatus(status, total),
      retry_count: 0,
      cold: uptime() < 60,
      write,
      historical: store.historical === true,
      error: status >= 400,
      instrumentation_overhead_ms: 0,
      recorded_at: Date.now(),
    });
    if (write) noteCommandDbCalls(store.calls);
  } catch {
    // measurement must never affect a response
  }
}

export function markWriteStarted(): void {
  const store = storage.getStore();
  if (store) store.writeStarted = true;
}

export function requestWriteStarted(): boolean {
  return storage.getStore()?.writeStarted === true;
}

export function armRequestWallClock(deadlineMs: number): AbortSignal | null {
  const store = storage.getStore();
  if (!store) return null;
  if (!store.abort) store.abort = new AbortController();
  store.deadlineAt = store.startedAt + Math.max(1, deadlineMs);
  return store.abort.signal;
}

export function abortRequestWallClock(): void {
  storage.getStore()?.abort?.abort();
}

export function requestDeadlineClass(): ResilienceDeadlineClass {
  return storage.getStore()?.deadlineClass ?? 'interactive_get';
}

export function requestTimingMiddleware(req: Request, res: Response, next: NextFunction): void {
  const store = emptyStore();
  store.deadlineClass = deadlineClassForRequest({
    method: String(req.method ?? 'GET'),
    path: String(req.originalUrl ?? req.path ?? ''),
  });
  store.write = String(req.method ?? 'GET').toUpperCase() !== 'GET';
  noteActiveRequest(1);
  ingestFrontendTimings(
    sanitizeFePerfPayload(typeof req.header === 'function' ? req.header(FE_PERF_HEADER) : undefined),
  );
  const writeHead = res.writeHead;
  res.writeHead = function patchedWriteHead(this: Response, ...args: unknown[]) {
    try {
      if (!this.headersSent && !store.applied) {
        store.applied = true;
        this.setHeader(
          'Server-Timing',
          mergeServerTiming(readExistingServerTiming(this), formatServerTiming(store)),
        );
      }
    } catch {
      // measurement must never affect a response
    }
    return (writeHead as (...a: unknown[]) => Response).apply(this, args);
  } as typeof res.writeHead;
  if (typeof res.on === 'function') {
    res.on('finish', () => {
      store.abort?.abort();
      noteActiveRequest(-1);
      publishSample(req, res, store);
    });
    res.on('close', () => {
      store.abort?.abort();
      if (!res.writableEnded) noteActiveRequest(-1);
    });
  }
  storage.run(store, next);
}
