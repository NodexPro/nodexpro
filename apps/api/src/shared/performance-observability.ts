/**
 * Process-local performance observability.
 * Bounded RAM only. Never writes business DB. Failures never break requests.
 */

import { monitorEventLoopDelay } from 'node:perf_hooks';
import { cpuUsage, memoryUsage, uptime } from 'node:process';
import { resolveApiDeployMarker } from '../domains/income/income-issue-diagnostic.js';
import {
  PERFORMANCE_BUDGETS,
  PERFORMANCE_SAMPLE_LIMIT,
  PERFORMANCE_TRACE_LOG_LIMIT,
  RPC_NAMES,
  allowlistedMetricRecord,
  clampSampleRate,
  emptyHistogram,
  observeHistogram,
  percentileFromHistogram,
  rateFromCounts,
  ringPush,
  type FePerfSample,
  type Histogram,
  type OperationKey,
  type PerformanceSample,
  type RpcName,
} from './performance-observability.pure.js';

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
let diskIoLoader: (() => Promise<Record<string, unknown> | null>) | null = null;

eventLoop.enable();

function emptyOp(): OperationStats {
  return {
    histogram: emptyHistogram(),
    dbCalls: emptyHistogram(),
    waves: emptyHistogram(),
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

export function setDiskIoFactsLoader(loader: (() => Promise<Record<string, unknown> | null>) | null): void {
  diskIoLoader = loader;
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
    if (Number.isFinite(input.duration_ms)) stats.duration = observeHistogram(stats.duration, input.duration_ms);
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
    stats.dbCalls = observeHistogram(stats.dbCalls, sample.db_calls);
    stats.waves = observeHistogram(stats.waves, sample.db_waves);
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

export function startPerformanceObservabilityRuntime(): void {
  if (samplerTimer) return;
  refreshProcessCpu();
  samplerTimer = setInterval(() => {
    try {
      refreshProcessCpu();
      if (!enabled) return;
      void refreshDiskIoFacts(false);
    } catch {
      dropped += 1;
    }
  }, 60_000);
  samplerTimer.unref?.();
}

export async function refreshDiskIoFacts(force: boolean): Promise<void> {
  if (!enabled) return;
  if (!force && diskIoCache && Date.now() - diskIoCache.at < 60_000) return;
  if (!diskIoLoader) {
    diskIoCache = {
      at: Date.now(),
      facts: null,
      status: 'not_included',
      reason: 'Disk IO loader is not wired.',
    };
    return;
  }
  try {
    const facts = await diskIoLoader();
    diskIoCache = {
      at: Date.now(),
      facts,
      status: facts ? 'included' : 'blocked',
      reason: facts
        ? 'PostgreSQL statistics via service_role RPC.'
        : 'platform_observability_disk_io_facts RPC is unavailable (migration 241 pending or permission denied).',
    };
  } catch {
    diskIoCache = {
      at: Date.now(),
      facts: null,
      status: 'blocked',
      reason: 'Disk IO facts RPC failed. Business traffic was not affected.',
    };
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
      const p50 = percentileFromHistogram(stats.histogram, 50);
      const p95 = percentileFromHistogram(stats.histogram, 95);
      const p99 = percentileFromHistogram(stats.histogram, 99);
      const total = stats.histogram.count;
      return {
        operation_key,
        samples: total,
        window_started_at: windowStartedIso,
        window_ended_at: windowEndedAt,
        p50_ms: p50.value_ms,
        p50_reliable: p50.reliable,
        p50_reason: p50.reason,
        p95_ms: p95.value_ms,
        p95_reliable: p95.reliable,
        p95_reason: p95.reason,
        p99_ms: p99.value_ms,
        p99_reliable: p99.reliable,
        p99_reason: p99.reason,
        error_rate: rateFromCounts(stats.errors, total),
        timeout_rate: rateFromCounts(stats.timeouts, total),
        avg_response_bytes: total > 0 ? Math.round(stats.bytes / total) : null,
        db_calls_p50: percentileFromHistogram(stats.dbCalls, 50).value_ms,
        sequential_waves_p50: percentileFromHistogram(stats.waves, 50).value_ms,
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
    return {
      rpc_name,
      samples: total,
      success_count: stats.success,
      fallback_count: stats.fallback,
      error_count: stats.error,
      fallback_rate: rateFromCounts(stats.fallback, total),
      duration_p50_ms: percentileFromHistogram(stats.duration, 50).value_ms,
      duration_p95_ms: percentileFromHistogram(stats.duration, 95).value_ms,
      payload_bytes_p50: percentileFromHistogram(stats.payload, 50).value_ms,
      fallback_reasons: Object.entries(stats.reasons).map(([reason, count]) => ({ reason, count })),
    };
  });

  const disk = diskIoCache;
  const slowQueries = Array.isArray(disk?.facts?.slow_queries)
    ? (disk!.facts!.slow_queries as unknown[])
    : [];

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
        status: disk?.status ?? 'not_included',
        reason: disk?.reason ?? 'Not sampled yet.',
      },
      {
        source_key: 'pg_stat_statements',
        status: disk?.facts && (disk.facts as { statements_available?: boolean }).statements_available
          ? 'included'
          : 'blocked',
        reason:
          disk?.facts && (disk.facts as { statements_available?: boolean }).statements_available
            ? 'queryid and IO stats only. Query text is not collected.'
            : 'pg_stat_statements is unavailable or not granted on this plan.',
      },
    ],
    process: {
      uptime_s: Math.round(uptime()),
      rss_mb: Math.round(mem.rss / 1048576),
      heap_used_mb: Math.round(mem.heapUsed / 1048576),
      heap_total_mb: Math.round(mem.heapTotal / 1048576),
      cpu_pct: processCpuPct,
      event_loop_lag_ms: eventLoopMs == null ? null : Math.round(eventLoopMs * 100) / 100,
      active_requests: activeRequests,
      completed_requests: completedRequests,
      error_rate: rateFromCounts(failedRequests, completedRequests),
      cpu_source: 'node_process',
      render_cpu_ram: { status: 'blocked', reason: 'Render metrics API not connected.' },
    },
    operations,
    slowest_operations: operations.slice(0, 8),
    rpc,
    disk_io: {
      status: disk?.status ?? 'not_included',
      reason: disk?.reason ?? 'Waiting for first independent sample.',
      last_updated_at: disk ? new Date(disk.at).toISOString() : null,
      facts: disk?.facts ?? null,
      provider_budget: {
        status: 'blocked',
        reason: 'Supabase Disk IO budget is not queryable from the database API.',
      },
    },
    slow_queries: slowQueries,
    budgets: buildBudgetRows(operations),
  };
}

function buildBudgetRows(
  operations: Array<{ operation_key: string; p95_ms: number | null; p95_reliable: boolean; samples: number }>,
) {
  return Object.entries(PERFORMANCE_BUDGETS).map(([operation_key, budget]) => {
    const row = operations.find((item) => item.operation_key === operation_key);
    return {
      operation_key,
      label: budget.label,
      target_p95_ms: budget.p95_ms,
      local_ms: budget.local_ms ?? null,
      measured_p95_ms: row?.p95_ms ?? null,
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

