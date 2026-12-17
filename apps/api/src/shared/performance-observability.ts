/**
 * Process-local performance observability.
 * Bounded RAM only. Never writes business DB. Failures never break requests.
 */

import { monitorEventLoopDelay } from 'node:perf_hooks';
import { cpuUsage, memoryUsage, uptime } from 'node:process';
import { resolveApiDeployMarker } from '../domains/income/income-issue-diagnostic.js';
import {
  DATABASE_AVAILABILITY_INTERVAL_MS,
  DISK_IO_SUCCESS_INTERVAL_MS,
  RUNTIME_FACTS_INTERVAL_MS,
  PERFORMANCE_BUDGETS,
  PERFORMANCE_SAMPLE_LIMIT,
  PERFORMANCE_TRACE_LOG_LIMIT,
  PROCESS_SAMPLER_INTERVAL_MS,
  RECENT_EXACT_SAMPLE_LIMIT,
  RPC_NAMES,
  allowlistedMetricRecord,
  clampSampleRate,
  diagnosticSnapshotFreshness,
  diskIoSampleIsDue,
  emptyHistogram,
  asNonNegativeNumber,
  buildOwnerDiskIoMonitoring,
  formatOwnerCount,
  formatOwnerDurationMs,
  formatOwnerPercentileDisplay,
  sanitizeOwnerSlowQuery,
  observeHistogram,
  percentileFromExactValues,
  percentileFromHistogram,
  rateFromCounts,
  ringPush,
  type FePerfSample,
  type Histogram,
  type OperationKey,
  type PerformanceSample,
  type RpcName,
} from './performance-observability.pure.js';
import type { DiskIoLoadResult } from './performance-disk-io.read.js';

type RpcOutcome = {
  name: string;
  result: 'success' | 'fallback' | 'error';
  reason: string | null;
  duration_ms: number;
  payload_bytes: number | null;
};

type OperationStats = {
  histogram: Histogram;
  dbCalls: Histogram;
  waves: Histogram;
  exactDurations: number[];
  exactDbCalls: number[];
  exactWaves: number[];
  latest: PerformanceSample | null;
  errors: number;
  timeouts: number;
  bytes: number;
  writes: number;
  reads: number;
  cold: number;
  historical: number;
  working: number;
};

type RpcStats = {
  success: number;
  fallback: number;
  error: number;
  duration: Histogram;
  payload: Histogram;
  exactDurations: number[];
  reasons: Record<string, number>;
};

type SourceStatus = 'included' | 'not_included' | 'blocked' | 'partial';

const operationStats = new Map<OperationKey, OperationStats>();
const rpcStats = new Map<string, RpcStats>();
const samples: PerformanceSample[] = [];
const traces: Array<Record<string, unknown>> = [];
const feByOperation = new Map<OperationKey, Histogram>();

let enabled = true;
let sampleRate = 0.05;
let windowStartedAt = Date.now();
let dropped = 0;
let activeRequests = 0;
let completedRequests = 0;
let failedRequests = 0;
let lastCpu = cpuUsage();
let lastCpuAt = Date.now();
let processCpuPct: number | null = null;
const eventLoop = monitorEventLoopDelay({ resolution: 20 });
let samplerTimer: ReturnType<typeof setInterval> | null = null;
let diskIoCache: { at: number; facts: Record<string, unknown> | null; status: SourceStatus; reason: string } | null =
  null;
let diskIoPrevious: { at: number; facts: Record<string, unknown> } | null = null;
let diskIoLoader: (() => Promise<DiskIoLoadResult>) | null = null;
let diskIoInFlight = false;
let diskIoFailures = 0;
let diskIoNextAt = 0;
let diskIoLastSuccessAt: number | null = null;
let diskIoLastAttemptAt: number | null = null;
let diskIoLastError: string | null = null;
let runtimeCache: { at: number; facts: Record<string, unknown> | null; status: SourceStatus; reason: string } | null =
  null;
let runtimePrevious: { at: number; facts: Record<string, unknown> } | null = null;
let runtimeLoader: (() => Promise<DiskIoLoadResult>) | null = null;
let runtimeInFlight = false;
let runtimeInFlightPromise: Promise<void> | null = null;
let runtimeFailures = 0;
let runtimeNextAt = 0;
let runtimeLastSuccessAt: number | null = null;
let runtimeLastError: string | null = null;
let availabilityLoader: (() => Promise<{ ok: boolean }>) | null = null;
let availabilityCache: { at: number; ok: boolean } | null = null;
let availabilityInFlightPromise: Promise<void> | null = null;
let availabilityNextAt = 0;
let diskIoInFlightPromise: Promise<void> | null = null;

eventLoop.enable();

function emptyOp(): OperationStats {
  return {
    histogram: emptyHistogram(),
    dbCalls: emptyHistogram(),
    waves: emptyHistogram(),
    exactDurations: [],
    exactDbCalls: [],
    exactWaves: [],
    latest: null,
    errors: 0,
    timeouts: 0,
    bytes: 0,
    writes: 0,
    reads: 0,
    cold: 0,
    historical: 0,
    working: 0,
  };
}

function emptyRpc(): RpcStats {
  return {
    success: 0,
    fallback: 0,
    error: 0,
    duration: emptyHistogram(),
    payload: emptyHistogram(),
    exactDurations: [],
    reasons: {},
  };
}

export function configurePerformanceObservability(options: {
  enabled: boolean;
  sampleRate?: number;
}): void {
  enabled = options.enabled;
  if (options.sampleRate != null) sampleRate = clampSampleRate(options.sampleRate);
}

export function isPerformanceObservabilityEnabled(): boolean {
  return enabled;
}

export function setDiskIoFactsLoader(loader: (() => Promise<DiskIoLoadResult>) | null): void {
  diskIoLoader = loader;
}

export function setRuntimeFactsLoader(loader: (() => Promise<DiskIoLoadResult>) | null): void {
  runtimeLoader = loader;
}

export function setAvailabilityPingLoader(loader: (() => Promise<{ ok: boolean }>) | null): void {
  availabilityLoader = loader;
}

export function getCachedDatabaseAvailability(): { at: number; ok: boolean } | null {
  return availabilityCache;
}

/** Reuse the existing 15-minute runtime_facts cache. Never issues a new SQL query. */
export function peekCachedRuntimePgMetrics(): {
  connections: number | null;
  locks: number | null;
  wait_events: string | null;
  temp_files: number | null;
  temp_bytes: number | null;
} {
  const facts = runtimeCache?.status === 'included' ? runtimeCache.facts : null;
  const connectionsRaw =
    facts?.connections && typeof facts.connections === 'object'
      ? (facts.connections as Record<string, unknown>)
      : null;
  const database =
    facts?.database && typeof facts.database === 'object' ? (facts.database as Record<string, unknown>) : null;
  const wait = database?.wait_events ?? facts?.wait_events;
  return {
    connections: asNonNegativeNumber(connectionsRaw?.total),
    locks: asNonNegativeNumber(database?.locks ?? database?.deadlocks),
    wait_events: typeof wait === 'string' && wait.trim() ? wait : null,
    temp_files: asNonNegativeNumber(database?.temp_files),
    temp_bytes: asNonNegativeNumber(database?.temp_bytes),
  };
}

export function noteActiveRequest(delta: 1 | -1): void {
  activeRequests = Math.max(0, activeRequests + delta);
}

export function recordRpcOutcome(input: RpcOutcome): void {
  if (!enabled) return;
  try {
    const name = RPC_NAMES.includes(input.name as RpcName) ? input.name : 'other_rpc';
    const stats = rpcStats.get(name) ?? emptyRpc();
    if (input.result === 'success') stats.success += 1;
    else if (input.result === 'fallback') stats.fallback += 1;
    else stats.error += 1;
    if (input.reason) stats.reasons[input.reason] = (stats.reasons[input.reason] ?? 0) + 1;
    if (Number.isFinite(input.duration_ms)) {
      stats.duration = observeHistogram(stats.duration, input.duration_ms);
      if (!Array.isArray(stats.exactDurations)) stats.exactDurations = [];
      ringPush(stats.exactDurations, input.duration_ms, RECENT_EXACT_SAMPLE_LIMIT);
    }
    if (input.payload_bytes != null && Number.isFinite(input.payload_bytes)) {
      stats.payload = observeHistogram(stats.payload, input.payload_bytes);
    }
    rpcStats.set(name, stats);
    if (Math.random() < sampleRate) {
      ringPush(
        traces,
        allowlistedMetricRecord({
          rpc_name: name,
          rpc_result: input.result,
          rpc_fallback_reason: input.reason,
          rpc_duration_ms: input.duration_ms,
          rpc_payload_bytes: input.payload_bytes,
        }),
        PERFORMANCE_TRACE_LOG_LIMIT,
      );
    }
  } catch {
    dropped += 1;
  }
}

export function ingestFrontendTimings(sample: FePerfSample | null | undefined): void {
  if (!enabled || !sample) return;
  try {
    const histogram = feByOperation.get(sample.operation_key) ?? emptyHistogram();
    const ready = sample.fe_ready_ms ?? sample.fe_api_wait_ms;
    if (ready != null) feByOperation.set(sample.operation_key, observeHistogram(histogram, ready));
  } catch {
    dropped += 1;
  }
}

export function recordPerformanceSample(sample: PerformanceSample): void {
  if (!enabled) return;
  const t0 = performance.now();
  try {
    ringPush(samples, sample, PERFORMANCE_SAMPLE_LIMIT);
    const stats = operationStats.get(sample.operation_key) ?? emptyOp();
    stats.histogram = observeHistogram(stats.histogram, sample.total_ms);
    ringPush(stats.exactDurations, sample.total_ms, RECENT_EXACT_SAMPLE_LIMIT);
    ringPush(stats.exactDbCalls, sample.db_calls, RECENT_EXACT_SAMPLE_LIMIT);
    ringPush(stats.exactWaves, sample.db_waves, RECENT_EXACT_SAMPLE_LIMIT);
    stats.latest = sample;
    if (sample.error) stats.errors += 1;
    if (sample.timeout) stats.timeouts += 1;
    if (sample.response_bytes) stats.bytes += sample.response_bytes;
    if (sample.write) stats.writes += 1;
    else stats.reads += 1;
    if (sample.cold) stats.cold += 1;
    if (sample.historical) stats.historical += 1;
    else stats.working += 1;
    operationStats.set(sample.operation_key, stats);
    completedRequests += 1;
    if (sample.error) failedRequests += 1;
    if (Math.random() < sampleRate) {
      ringPush(
        traces,
        allowlistedMetricRecord({
          operation_key: sample.operation_key,
          route_template: sample.route_template,
          result: sample.result,
          http_status: sample.http_status,
          total_ms: sample.total_ms,
          db_calls: sample.db_calls,
          db_waves: sample.db_waves,
          db_rpc_calls: sample.db_rpc_calls,
          db_postgrest_calls: sample.db_postgrest_calls,
          db_critical_path_ms: sample.db_critical_path_ms,
          db_sql_available: sample.db_sql_available,
          cold: sample.cold,
          write: sample.write,
          historical: sample.historical,
        }),
        PERFORMANCE_TRACE_LOG_LIMIT,
      );
    }
  } catch {
    dropped += 1;
  } finally {
    sample.instrumentation_overhead_ms = Math.round((performance.now() - t0) * 1000) / 1000;
  }
}

function refreshProcessCpu(): void {
  const now = Date.now();
  const elapsedUs = (now - lastCpuAt) * 1000;
  const usage = cpuUsage(lastCpu);
  lastCpu = cpuUsage();
  lastCpuAt = now;
  if (elapsedUs > 0) {
    processCpuPct = Math.round(((usage.user + usage.system) / elapsedUs) * 10000) / 100;
  }
}

export function isDiskIoDiagnosticsInFlight(): boolean {
  return Boolean(diskIoInFlightPromise);
}

async function tickCheapObservability(): Promise<void> {
  if (diskIoInFlightPromise || availabilityInFlightPromise || runtimeInFlightPromise) return;
  const now = Date.now();
  const availabilityDue = diskIoSampleIsDue({
    nowMs: now,
    nextAtMs: availabilityNextAt,
    inFlight: false,
    force: false,
  });
  if (availabilityDue) {
    await refreshDatabaseAvailability(false);
    return;
  }
  const runtimeDue = diskIoSampleIsDue({
    nowMs: now,
    nextAtMs: runtimeNextAt,
    inFlight: false,
    force: false,
  });
  if (runtimeDue) {
    await refreshRuntimeFacts(false);
  }
}

export function startPerformanceObservabilityRuntime(): void {
  if (samplerTimer) return;
  refreshProcessCpu();
  runtimeNextAt = Date.now() + RUNTIME_FACTS_INTERVAL_MS;
  void refreshDatabaseAvailability(false);
  samplerTimer = setInterval(() => {
    try {
      refreshProcessCpu();
      if (!enabled) return;
      void tickCheapObservability();
    } catch {
      dropped += 1;
    }
  }, PROCESS_SAMPLER_INTERVAL_MS);
  samplerTimer.unref?.();
}

export async function refreshDatabaseAvailability(force: boolean): Promise<{ ok: boolean; at: number } | null> {
  const { isCircuitOpen } = await import('./resilience-circuit.service.js');
  if (!force && isCircuitOpen()) {
    return availabilityCache;
  }
  if (!force && (diskIoInFlightPromise || runtimeInFlightPromise)) {
    return availabilityCache;
  }
  if (availabilityInFlightPromise) {
    await availabilityInFlightPromise;
    return availabilityCache;
  }
  const now = Date.now();
  if (
    !diskIoSampleIsDue({
      nowMs: now,
      nextAtMs: availabilityNextAt,
      inFlight: false,
      force,
    })
  ) {
    return availabilityCache;
  }
  if (!availabilityLoader) {
    availabilityNextAt = now + DATABASE_AVAILABILITY_INTERVAL_MS;
    return availabilityCache;
  }
  availabilityInFlightPromise = (async () => {
    const result = await availabilityLoader!();
    availabilityCache = { at: Date.now(), ok: result.ok };
    availabilityNextAt = availabilityCache.at + DATABASE_AVAILABILITY_INTERVAL_MS;
  })();
  try {
    await availabilityInFlightPromise;
    return availabilityCache;
  } finally {
    availabilityInFlightPromise = null;
  }
}

export async function refreshRuntimeFacts(force: boolean): Promise<void> {
  if (!enabled) return;
  if (!force && (diskIoInFlightPromise || availabilityInFlightPromise)) return;
  if (runtimeInFlightPromise) {
    await runtimeInFlightPromise;
    return;
  }
  const now = Date.now();
  if (
    !diskIoSampleIsDue({
      nowMs: now,
      nextAtMs: runtimeNextAt,
      inFlight: false,
      force,
    })
  ) {
    return;
  }
  if (!runtimeLoader) {
    runtimeCache = {
      at: now,
      facts: null,
      status: 'not_included',
      reason: 'Runtime facts loader is not wired.',
    };
    runtimeNextAt = now + RUNTIME_FACTS_INTERVAL_MS;
    return;
  }
  runtimeInFlight = true;
  runtimeInFlightPromise = (async () => {
    try {
      const result = await runtimeLoader!();
      if (result.ok) {
        runtimeFailures = 0;
        runtimeLastError = null;
        runtimeLastSuccessAt = Date.now();
        runtimeNextAt = runtimeLastSuccessAt + RUNTIME_FACTS_INTERVAL_MS;
        if (runtimeCache?.facts) {
          runtimePrevious = { at: runtimeCache.at, facts: runtimeCache.facts };
        }
        runtimeCache = {
          at: runtimeLastSuccessAt,
          facts: result.facts,
          status: 'included',
          reason: 'PostgreSQL runtime statistics via service_role RPC.',
        };
        return;
      }
      runtimeFailures += 1;
      runtimeLastError = result.reason;
      runtimeNextAt = Date.now() + RUNTIME_FACTS_INTERVAL_MS;
      runtimeCache = {
        at: runtimeCache?.facts ? runtimeCache.at : Date.now(),
        facts: runtimeCache?.facts ?? null,
        status: runtimeCache?.facts ? 'included' : 'blocked',
        reason: result.reason,
      };
    } catch (error) {
      runtimeFailures += 1;
      runtimeLastError = error instanceof Error ? error.message : 'Runtime facts RPC failed.';
      runtimeNextAt = Date.now() + RUNTIME_FACTS_INTERVAL_MS;
      runtimeCache = {
        at: runtimeCache?.facts ? runtimeCache.at : Date.now(),
        facts: runtimeCache?.facts ?? null,
        status: runtimeCache?.facts ? 'included' : 'blocked',
        reason: runtimeLastError,
      };
    } finally {
      runtimeInFlight = false;
    }
  })();
  try {
    await runtimeInFlightPromise;
  } finally {
    runtimeInFlightPromise = null;
  }
}

export async function refreshDiskIoFacts(force: boolean): Promise<void> {
  if (!enabled) return;
  if (!force) return;
  if (diskIoInFlightPromise) {
    await diskIoInFlightPromise;
    return;
  }
  const now = Date.now();
  diskIoLastAttemptAt = now;
  if (!diskIoLoader) {
    diskIoLastError = 'Disk IO loader is not wired.';
    diskIoCache = {
      at: diskIoCache?.at ?? now,
      facts: diskIoCache?.facts ?? null,
      status: diskIoCache?.facts ? 'included' : 'not_included',
      reason: diskIoLastError,
    };
    return;
  }
  diskIoInFlight = true;
  diskIoInFlightPromise = (async () => {
    try {
      const result = await diskIoLoader!();
      if (result.ok) {
        diskIoFailures = 0;
        diskIoLastError = null;
        diskIoLastSuccessAt = Date.now();
        diskIoLastAttemptAt = diskIoLastSuccessAt;
        if (diskIoCache?.facts) {
          diskIoPrevious = { at: diskIoCache.at, facts: diskIoCache.facts };
        }
        diskIoCache = {
          at: diskIoLastSuccessAt,
          facts: result.facts,
          status: 'included',
          reason: 'PostgreSQL statistics via service_role RPC. Owner command only.',
        };
        return;
      }
      diskIoFailures += 1;
      diskIoLastError = result.reason;
      diskIoLastAttemptAt = Date.now();
      diskIoCache = {
        at: diskIoCache?.facts ? diskIoCache.at : diskIoLastAttemptAt,
        facts: diskIoCache?.facts ?? null,
        status: diskIoCache?.facts ? 'included' : 'blocked',
        reason: result.reason,
      };
    } catch (error) {
      diskIoFailures += 1;
      diskIoLastError = error instanceof Error ? error.message : 'Disk IO facts RPC failed.';
      diskIoLastAttemptAt = Date.now();
      diskIoCache = {
        at: diskIoCache?.facts ? diskIoCache.at : diskIoLastAttemptAt,
        facts: diskIoCache?.facts ?? null,
        status: diskIoCache?.facts ? 'included' : 'blocked',
        reason: diskIoLastError,
      };
    } finally {
      diskIoInFlight = false;
    }
  })();
  try {
    await diskIoInFlightPromise;
  } finally {
    diskIoInFlightPromise = null;
  }
}

export function resetPerformanceObservabilityForTests(): void {
  operationStats.clear();
  rpcStats.clear();
  samples.length = 0;
  traces.length = 0;
  feByOperation.clear();
  dropped = 0;
  activeRequests = 0;
  completedRequests = 0;
  failedRequests = 0;
  windowStartedAt = Date.now();
  diskIoCache = null;
  diskIoPrevious = null;
  diskIoInFlight = false;
  diskIoInFlightPromise = null;
  diskIoFailures = 0;
  diskIoNextAt = 0;
  diskIoLastSuccessAt = null;
  diskIoLastAttemptAt = null;
  diskIoLastError = null;
  runtimeCache = null;
  runtimePrevious = null;
  runtimeInFlight = false;
  runtimeInFlightPromise = null;
  runtimeFailures = 0;
  runtimeNextAt = 0;
  runtimeLastSuccessAt = null;
  runtimeLastError = null;
  availabilityCache = null;
  availabilityInFlightPromise = null;
  availabilityNextAt = 0;
}

function source(status: SourceStatus, reason: string) {
  return { status, reason };
}

export function buildOwnerPerformanceInfrastructureSlice(now = new Date()): Record<string, unknown> {
  const windowEndedAt = now.toISOString();
  const windowStartedIso = new Date(windowStartedAt).toISOString();
  const mem = memoryUsage();
  const eventLoopMs = eventLoop.count > 0 ? eventLoop.mean / 1e6 : null;
  const operations = [...operationStats.entries()]
    .map(([operation_key, stats]) => {
      const p50 = percentileFromExactValues(stats.exactDurations, 50);
      const p95 = percentileFromExactValues(stats.exactDurations, 95);
      const p99 = percentileFromExactValues(stats.exactDurations, 99);
      const dbCallsP50 = percentileFromExactValues(stats.exactDbCalls, 50);
      const wavesP50 = percentileFromExactValues(stats.exactWaves, 50);
      const total = stats.histogram.count;
      const latest = stats.latest;
      const smallWindow = total < 100;
      return {
        operation_key,
        samples: total,
        window_started_at: windowStartedIso,
        window_ended_at: windowEndedAt,
        p50_ms: p50.value_ms,
        p50_display: formatOwnerPercentileDisplay(p50.value_ms, p50.reliable, 'duration_ms'),
        p50_reliable: p50.reliable,
        p50_reason: p50.reason,
        p95_ms: p95.value_ms,
        p95_display: formatOwnerPercentileDisplay(p95.value_ms, p95.reliable, 'duration_ms'),
        p95_reliable: p95.reliable,
        p95_reason: p95.reason,
        p99_ms: p99.value_ms,
        p99_display: formatOwnerPercentileDisplay(p99.value_ms, p99.reliable, 'duration_ms'),
        p99_reliable: p99.reliable,
        p99_reason: p99.reason,
        percentile_basis: 'observed_samples',
        observed_total_ms: smallWindow ? stats.exactDurations.slice() : null,
        observed_total_display: smallWindow
          ? stats.exactDurations.map((value) => formatOwnerDurationMs(value)).filter(Boolean)
          : null,
        observed_db_calls: smallWindow ? stats.exactDbCalls.slice() : null,
        observed_db_calls_display: smallWindow
          ? stats.exactDbCalls.map((value) => formatOwnerCount(value, 'calls')).filter(Boolean)
          : null,
        observed_waves: smallWindow ? stats.exactWaves.slice() : null,
        observed_waves_display: smallWindow
          ? stats.exactWaves.map((value) => formatOwnerCount(value, 'waves')).filter(Boolean)
          : null,
        error_rate: rateFromCounts(stats.errors, total),
        timeout_rate: rateFromCounts(stats.timeouts, total),
        avg_response_bytes: total > 0 ? Math.round(stats.bytes / total) : null,
        db_calls_p50: dbCallsP50.value_ms,
        db_calls_p50_display: formatOwnerPercentileDisplay(dbCallsP50.value_ms, dbCallsP50.reliable, 'calls'),
        db_calls_p50_reliable: dbCallsP50.reliable,
        sequential_waves_p50: wavesP50.value_ms,
        sequential_waves_p50_display: formatOwnerPercentileDisplay(wavesP50.value_ms, wavesP50.reliable, 'waves'),
        sequential_waves_p50_reliable: wavesP50.reliable,
        latest_breakdown: latest
          ? {
              total_ms: latest.total_ms,
              total_display: formatOwnerDurationMs(latest.total_ms),
              auth_ms: latest.auth_ms,
              auth_display: formatOwnerDurationMs(latest.auth_ms),
              session_ms: latest.session_ms,
              session_display: formatOwnerDurationMs(latest.session_ms),
              membership_ms: latest.membership_ms,
              membership_display: formatOwnerDurationMs(latest.membership_ms),
              rbac_ms: latest.rbac_ms,
              rbac_display: formatOwnerDurationMs(latest.rbac_ms),
              aggregate_ms: latest.aggregate_ms,
              aggregate_display: formatOwnerDurationMs(latest.aggregate_ms),
              db_calls: latest.db_calls,
              db_calls_display: formatOwnerCount(latest.db_calls, 'calls'),
              db_auth_calls: latest.db_auth_calls,
              db_auth_calls_display: formatOwnerCount(latest.db_auth_calls, 'calls'),
              db_rpc_calls: latest.db_rpc_calls,
              db_rpc_calls_display: formatOwnerCount(latest.db_rpc_calls, 'rpc'),
              db_postgrest_calls: latest.db_postgrest_calls,
              db_postgrest_calls_display: formatOwnerCount(latest.db_postgrest_calls, 'postgrest'),
              db_waves: latest.db_waves,
              db_waves_display: formatOwnerCount(latest.db_waves, 'waves'),
              db_parallel_max: latest.db_parallel_max,
              db_critical_path_ms: latest.db_critical_path_ms,
              db_critical_path_display: formatOwnerDurationMs(latest.db_critical_path_ms),
              db_sum_ms: latest.db_sum_ms,
              db_max_ms: latest.db_max_ms,
            }
          : null,
        read_count: stats.reads,
        write_count: stats.writes,
        cold_count: stats.cold,
        warm_count: Math.max(0, total - stats.cold),
        historical_count: stats.historical,
        working_count: stats.working,
        throughput_per_min:
          total > 0 ? Math.round((total / Math.max(1, (now.getTime() - windowStartedAt) / 60000)) * 100) / 100 : 0,
      };
    })
    .sort((a, b) => (b.p95_ms ?? 0) - (a.p95_ms ?? 0) || b.samples - a.samples);

  const rpc = [...rpcStats.entries()].map(([rpc_name, stats]) => {
    const total = stats.success + stats.fallback + stats.error;
    const durationP50 = percentileFromExactValues(stats.exactDurations, 50);
    const durationP95 = percentileFromExactValues(stats.exactDurations, 95);
    return {
      rpc_name,
      samples: total,
      success_count: stats.success,
      fallback_count: stats.fallback,
      error_count: stats.error,
      fallback_rate: rateFromCounts(stats.fallback, total),
      duration_p50_ms: durationP50.value_ms,
      duration_p50_display: formatOwnerPercentileDisplay(durationP50.value_ms, durationP50.reliable, 'duration_ms'),
      duration_p50_reliable: durationP50.reliable,
      duration_p95_ms: durationP95.value_ms,
      duration_p95_display: formatOwnerPercentileDisplay(durationP95.value_ms, durationP95.reliable, 'duration_ms'),
      duration_p95_reliable: durationP95.reliable,
      payload_bytes_p50: percentileFromHistogram(stats.payload, 50).value_ms,
      fallback_reasons: Object.entries(stats.reasons).map(([reason, count]) => ({ reason, count })),
    };
  });

  const disk = diskIoCache;
  const statementsAvailable = Boolean(
    disk?.facts && (disk.facts as { statements_available?: boolean }).statements_available,
  );
  const statementsReason =
    typeof (disk?.facts as { statements_reason?: unknown } | null | undefined)?.statements_reason === 'string'
      ? String((disk?.facts as { statements_reason?: string }).statements_reason)
      : null;
  const slowQueries = Array.isArray(disk?.facts?.slow_queries)
    ? (disk!.facts!.slow_queries as unknown[])
        .map((row) => sanitizeOwnerSlowQuery(row))
        .filter((row): row is Record<string, unknown> => Boolean(row))
        .map((row) => ({
          ...row,
          stats_reset_display:
            typeof disk?.facts?.stats_reset === 'string' ? disk.facts.stats_reset : null,
        }))
    : [];
  const nowMs = now.getTime();
  const runtimeFacts = runtimeCache?.status === 'included' ? runtimeCache.facts : null;
  const runtimeConnectionsRaw =
    runtimeFacts?.connections && typeof runtimeFacts.connections === 'object'
      ? (runtimeFacts.connections as Record<string, unknown>)
      : null;
  const diskConnectionsRaw =
    disk?.facts?.connections && typeof disk.facts.connections === 'object'
      ? (disk.facts.connections as Record<string, unknown>)
      : null;
  const connectionsRaw =
    runtimeConnectionsRaw || diskConnectionsRaw
      ? { ...(diskConnectionsRaw ?? {}), ...(runtimeConnectionsRaw ?? {}) }
      : null;
  const connections =
    connectionsRaw && connectionsRaw.available !== false && asNonNegativeNumber(connectionsRaw.total) != null
      ? connectionsRaw
      : null;
  const runtimeDatabase =
    runtimeFacts?.database && typeof runtimeFacts.database === 'object'
      ? (runtimeFacts.database as Record<string, unknown>)
      : null;
  const diskDatabase =
    disk?.facts?.database && typeof disk.facts.database === 'object'
      ? (disk.facts.database as Record<string, unknown>)
      : null;
  const database = runtimeDatabase ?? diskDatabase;
  const runtimeForMonitoring =
    runtimeFacts && runtimeDatabase
      ? { ...runtimeFacts, database: runtimeDatabase, wal: disk?.facts?.wal, table_io: disk?.facts?.table_io }
      : null;
  const monitoringCurrent = runtimeForMonitoring ?? disk?.facts ?? null;
  const monitoringPrevious =
    runtimePrevious?.facts && runtimeForMonitoring
      ? {
          ...runtimePrevious.facts,
          wal: diskIoPrevious?.facts?.wal ?? disk?.facts?.wal,
          table_io: diskIoPrevious?.facts?.table_io ?? disk?.facts?.table_io,
        }
      : diskIoPrevious?.facts ?? null;
  const monitoring = buildOwnerDiskIoMonitoring({
    currentFacts: monitoringCurrent,
    previousFacts: monitoringPrevious,
    currentAtMs: runtimeForMonitoring ? runtimeCache?.at ?? null : disk?.at ?? null,
    previousAtMs: runtimeForMonitoring ? runtimePrevious?.at ?? null : diskIoPrevious?.at ?? null,
  });
  const diagnosticFreshness = diagnosticSnapshotFreshness({
    capturedAtMs: disk?.facts ? disk.at : null,
    nowMs,
    ttlMs: DISK_IO_SUCCESS_INTERVAL_MS,
  });
  const runtimeFreshness = diagnosticSnapshotFreshness({
    capturedAtMs: runtimeFacts ? runtimeCache?.at ?? null : null,
    nowMs,
    ttlMs: RUNTIME_FACTS_INTERVAL_MS,
  });

  return {
    section_key: 'performance_infrastructure',
    section_label: 'Performance & Infrastructure',
    instrumentation_enabled: enabled,
    production_version: resolveApiDeployMarker(),
    last_updated_at: windowEndedAt,
    window_started_at: windowStartedIso,
    sample_count: samples.length,
    dropped_samples: dropped,
    retention_policy: {
      in_memory_samples: PERFORMANCE_SAMPLE_LIMIT,
      detailed_traces: PERFORMANCE_TRACE_LOG_LIMIT,
      duration: 'Current API process lifetime. Lost on restart. Not applied to business history.',
    },
    sources: [
      { source_key: 'in_process_histograms', ...source('included', 'Bounded RAM histograms for this API process.') },
      { source_key: 'server_timing', ...source('included', 'Existing Server-Timing header on every API response.') },
      {
        source_key: 'frontend_piggyback',
        ...source('included', 'Allowlisted FE timings piggybacked on the next API request. No per-click telemetry.'),
      },
      {
        source_key: 'render_provider_metrics',
        ...source('blocked', 'Render CPU/RAM/restart metrics API is not wired in this phase.'),
      },
      {
        source_key: 'supabase_disk_io_budget',
        ...source('blocked', 'Supabase Disk IO budget is a provider dashboard metric, not exposed via SQL.'),
      },
      {
        source_key: 'postgres_disk_io_stats',
        status: disk?.status ?? (diskIoLastError ? 'blocked' : 'not_included'),
        reason: diskIoLastError ?? disk?.reason ?? 'Waiting for Platform Owner diagnostics command.',
      },
      {
        source_key: 'pg_stat_statements',
        status: !disk?.facts
          ? 'not_included'
          : statementsAvailable
            ? 'included'
            : 'blocked',
        reason: !disk?.facts
          ? diskIoLastError ?? 'Waiting for Platform Owner diagnostics command.'
          : statementsAvailable
            ? 'queryid and IO stats only. Query text is not collected.'
            : statementsReason ?? 'pg_stat_statements is unavailable or not readable by service_role on this plan.',
      },
      {
        source_key: 'postgres_runtime_facts',
        status: runtimeCache?.status ?? 'not_included',
        reason: runtimeCache?.reason ?? 'Waiting for first independent runtime sample.',
      },
      {
        source_key: 'postgres_sessions',
        status: connections
          ? 'included'
          : runtimeCache?.status === 'included' || disk?.status === 'included'
            ? 'blocked'
            : 'not_included',
        reason: connections
          ? runtimeConnectionsRaw
            ? 'pg_stat_activity counts from the runtime snapshot. Query text is not collected.'
            : 'pg_stat_activity counts only. Query text is not collected.'
          : 'PostgreSQL session counts are not in the current snapshot.',
      },
      {
        source_key: 'postgres_locks',
        status: connections ? 'included' : disk?.status === 'included' ? 'blocked' : 'not_included',
        reason: connections
          ? 'Lock waits from pg_stat_activity; blockers from pg_blocking_pids. No lock details or SQL text.'
          : 'Lock counts are not in the current Disk IO sample.',
      },
      {
        source_key: 'render_region_plan',
        ...source('blocked', 'Render region and plan are provider-dashboard facts, not exposed by this API process.'),
      },
    ],
    process: {
      uptime_s: Math.round(uptime()),
      uptime_display: formatOwnerDurationMs(uptime() * 1000),
      rss_mb: Math.round(mem.rss / 1048576),
      heap_used_mb: Math.round(mem.heapUsed / 1048576),
      heap_total_mb: Math.round(mem.heapTotal / 1048576),
      cpu_pct: processCpuPct,
      cpu_pct_display: processCpuPct == null ? null : `${processCpuPct} %`,
      event_loop_lag_ms: eventLoopMs == null ? null : Math.round(eventLoopMs * 100) / 100,
      event_loop_lag_display: eventLoopMs == null ? null : formatOwnerDurationMs(eventLoopMs),
      active_requests: activeRequests,
      completed_requests: completedRequests,
      error_rate: rateFromCounts(failedRequests, completedRequests),
      error_rate_display:
        rateFromCounts(failedRequests, completedRequests) == null
          ? null
          : `${Math.round((rateFromCounts(failedRequests, completedRequests) ?? 0) * 10000) / 100} %`,
      cpu_source: 'node_process',
      render_cpu_ram: { status: 'blocked', reason: 'Render CPU/RAM/restart metrics API is not connected.' },
    },
    operations,
    slowest_operations: operations.slice(0, 8),
    rpc,
    disk_io: {
      status: diskIoLastError && !disk?.facts ? 'blocked' : disk?.status ?? 'not_included',
      reason: diskIoLastError
        ? diskIoLastError
        : diagnosticFreshness === 'stale'
          ? `Diagnostic snapshot is older than ${DISK_IO_SUCCESS_INTERVAL_MS / 60000} minutes and is not current.`
          : disk?.reason ?? 'Waiting for Platform Owner diagnostics command.',
      last_updated_at: disk ? new Date(disk.at).toISOString() : null,
      last_success_at: diskIoLastSuccessAt ? new Date(diskIoLastSuccessAt).toISOString() : null,
      last_attempt_at: diskIoLastAttemptAt ? new Date(diskIoLastAttemptAt).toISOString() : null,
      last_error: diskIoLastError,
      diagnostic_freshness: diagnosticFreshness,
      diagnostic_freshness_display:
        diagnosticFreshness === 'current'
          ? 'current'
          : diagnosticFreshness === 'stale'
            ? 'stale — not current'
            : 'missing',
      runtime_freshness: runtimeFreshness,
      runtime_freshness_display:
        runtimeFreshness === 'current'
          ? 'current'
          : runtimeFreshness === 'stale'
            ? 'stale — not current'
            : 'missing',
      runtime_last_updated_at: runtimeCache ? new Date(runtimeCache.at).toISOString() : null,
      runtime_last_success_at: runtimeLastSuccessAt ? new Date(runtimeLastSuccessAt).toISOString() : null,
      runtime_last_error: runtimeLastError,
      facts: disk?.facts ?? null,
      actions: {
        refresh_diagnostics: {
          command: 'refresh_performance_diagnostics',
          label: 'Run diagnostics',
          enabled: !diskIoInFlightPromise,
          in_flight: Boolean(diskIoInFlightPromise),
        },
      },
      monitoring,
      postgres_sessions: connections
        ? {
            total_display: formatOwnerCount(asNonNegativeNumber(connections.total), 'sessions'),
            active_display: formatOwnerCount(asNonNegativeNumber(connections.active), 'active'),
            idle_display: formatOwnerCount(asNonNegativeNumber(connections.idle), 'idle'),
            idle_in_transaction_display: formatOwnerCount(
              asNonNegativeNumber(connections.idle_in_transaction),
              'idle_in_transaction',
            ),
            waiting_on_lock_display: formatOwnerCount(
              asNonNegativeNumber(connections.waiting_on_lock),
              'waiting_on_lock',
            ),
            blocked_sessions_display: formatOwnerCount(asNonNegativeNumber(connections.blocked_sessions), 'blocked'),
            blocking_sessions_display: formatOwnerCount(asNonNegativeNumber(connections.blocking_sessions), 'blocking'),
            long_running_active_30s_display: formatOwnerCount(
              asNonNegativeNumber(connections.long_running_active_30s),
              'active_over_30s',
            ),
            max_connections_display: formatOwnerCount(asNonNegativeNumber(connections.max_connections), 'max'),
            deadlocks_display: formatOwnerCount(asNonNegativeNumber(database?.deadlocks), 'deadlocks'),
            conflicts_display: formatOwnerCount(asNonNegativeNumber(database?.conflicts), 'conflicts'),
          }
        : null,
      provider_budget: {
        status: 'blocked',
        reason: 'Supabase Disk IO budget is a dashboard metric for the FREE NANO plan and is not queryable via SQL.',
      },
    },
    slow_queries: slowQueries,
    budgets: buildBudgetRows(operations),
  };
}

function buildBudgetRows(
  operations: Array<{
    operation_key: string;
    p95_ms: number | null;
    p95_display?: string | null;
    p95_reliable: boolean;
    samples: number;
  }>,
) {
  return Object.entries(PERFORMANCE_BUDGETS).map(([operation_key, budget]) => {
    const row = operations.find((item) => item.operation_key === operation_key);
    return {
      operation_key,
      label: budget.label,
      target_p95_ms: budget.p95_ms,
      target_p95_display: formatOwnerDurationMs(budget.p95_ms),
      local_ms: budget.local_ms ?? null,
      measured_p95_ms: row?.p95_ms ?? null,
      measured_p95_display: row?.p95_display ?? formatOwnerDurationMs(row?.p95_ms ?? null),
      samples: row?.samples ?? 0,
      reliable: row?.p95_reliable ?? false,
      status:
        row == null || row.samples === 0
          ? 'insufficient_samples'
          : !row.p95_reliable
            ? 'insufficient_samples'
            : row.p95_ms != null && row.p95_ms > budget.p95_ms
              ? 'over_budget'
              : 'within_budget',
    };
  });
}

