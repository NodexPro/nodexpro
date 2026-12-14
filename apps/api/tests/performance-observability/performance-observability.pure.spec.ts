import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  DATABASE_AVAILABILITY_INTERVAL_MS,
  DISK_IO_BACKOFF_MAX_MS,
  DISK_IO_SUCCESS_INTERVAL_MS,
  RUNTIME_FACTS_INTERVAL_MS,
  allowlistedMetricRecord,
  classifyDbCallKind,
  classifyOperationKey,
  countSequentialWaves,
  diagnosticSnapshotFreshness,
  diskIoSampleIsDue,
  emptyHistogram,
  looksLikeForbiddenTelemetry,
  nextDiskIoBackoffMs,
  observeHistogram,
  formatOwnerCount,
  formatOwnerDurationMs,
  formatOwnerPercentileDisplay,
  formatOwnerBytes,
  formatOwnerByteRate,
  counterDelta,
  buildOwnerDiskIoMonitoring,
  sanitizeOwnerSlowQuery,
  percentileFromExactValues,
  percentileFromHistogram,
  sanitizeFePerfPayload,
  toRouteTemplate,
} from '../../src/shared/performance-observability.pure.js';
import {
  configurePerformanceObservability,
  recordPerformanceSample,
  recordRpcOutcome,
  refreshDiskIoFacts,
  refreshRuntimeFacts,
  resetPerformanceObservabilityForTests,
  setDiskIoFactsLoader,
  setRuntimeFactsLoader,
  buildOwnerPerformanceInfrastructureSlice,
} from '../../src/shared/performance-observability.js';
import { isSupabasePermissionDeniedError } from '../../src/shared/supabase-errors.js';

const dir = dirname(fileURLToPath(import.meta.url));

function sample(overrides: Record<string, unknown> = {}) {
  return {
    operation_key: 'co.registry.read' as const,
    method: 'GET',
    route_template: '/m/client-operations/registry',
    result: 'success' as const,
    http_status: 200,
    total_ms: 800,
    auth_ms: 40,
    session_ms: 20,
    membership_ms: 30,
    rbac_ms: 1,
    tenant_ms: null,
    domain_validation_ms: null,
    db_read_ms: 500,
    db_write_ms: null,
    encrypt_ms: null,
    country_pack_ms: 40,
    work_engine_ms: null,
    aggregate_ms: 80,
    serialize_ms: 5,
    response_bytes: 12000,
    db_calls: 12,
    db_rpc_calls: 1,
    db_postgrest_calls: 11,
    db_auth_calls: 1,
    db_waves: 4,
    db_parallel_max: 5,
    db_sum_ms: 1400,
    db_max_ms: 400,
    db_critical_path_ms: 500,
    db_sql_ms: null,
    db_sql_available: false,
    timeout: false,
    retry_count: 0,
    cold: false,
    write: false,
    historical: false,
    error: false,
    instrumentation_overhead_ms: 0.2,
    recorded_at: Date.now(),
    ...overrides,
  };
}

test('route templates strip client ids', () => {
  assert.equal(
    toRouteTemplate('/m/client-operations/clients/3fa85f64-5717-4562-b3fc-2c963f66afa6/tax/commands'),
    '/m/client-operations/clients/:id/tax/commands',
  );
});

test('parallel intervals are one wave and are not summed as duration', () => {
  const counted = countSequentialWaves([
    { start: 0, end: 100 },
    { start: 10, end: 80 },
    { start: 120, end: 150 },
  ]);
  assert.equal(counted.waves, 2);
  assert.equal(counted.max_parallel, 2);
  assert.equal(counted.critical_path_ms, 130);
  assert.equal(counted.sum_ms, 200);
});

test('percentile uses histogram samples, not averages of P95', () => {
  let histogram = emptyHistogram();
  for (let i = 0; i < 100; i += 1) histogram = observeHistogram(histogram, i < 95 ? 100 : 900);
  const p50 = percentileFromHistogram(histogram, 50);
  const p95 = percentileFromHistogram(histogram, 95);
  assert.equal(p50.reliable, true);
  assert.equal(p95.reliable, true);
  assert.ok((p50.value_ms ?? 0) <= 200);
  assert.ok((p95.value_ms ?? 0) >= 100);
});

test('P95 is not reliable with too few samples', () => {
  let histogram = emptyHistogram();
  histogram = observeHistogram(histogram, 40);
  histogram = observeHistogram(histogram, 50);
  const p95 = percentileFromHistogram(histogram, 95);
  assert.equal(p95.reliable, false);
  assert.match(p95.reason ?? '', /50 samples/);
  assert.equal(p95.value_ms, 50);
});

test('one sample does not interpolate wide duration buckets into split P50/P95/P99', () => {
  let histogram = emptyHistogram();
  histogram = observeHistogram(histogram, 40000);
  const p50 = percentileFromHistogram(histogram, 50);
  const p95 = percentileFromHistogram(histogram, 95);
  const p99 = percentileFromHistogram(histogram, 99);
  assert.equal(p50.value_ms, 40000);
  assert.equal(p95.value_ms, 40000);
  assert.equal(p99.value_ms, 40000);
  assert.equal(p50.reliable, false);
  assert.equal(p95.reliable, false);
  assert.equal(p99.reliable, false);
  const exact = percentileFromExactValues([40000], 95);
  assert.equal(exact.value_ms, 40000);
  assert.equal(exact.reliable, false);
});

test('owner duration and count displays keep units and never invent 75 from one sample', () => {
  assert.equal(formatOwnerDurationMs(40000), '40000 ms (40 s)');
  assert.equal(formatOwnerDurationMs(9750), '9750 ms (9.8 s)');
  assert.equal(formatOwnerDurationMs(40), '40 ms');
  assert.equal(formatOwnerCount(42, 'calls'), '42 calls');
  assert.equal(formatOwnerCount(12, 'waves'), '12 waves');
  assert.equal(
    formatOwnerPercentileDisplay(40000, false, 'duration_ms'),
    '40000 ms (40 s) · insufficient_samples',
  );
  assert.notEqual(formatOwnerCount(42, 'calls'), '75 calls');
});

test('db call and wave counts use exact samples instead of duration-bucket midpoints', () => {
  resetPerformanceObservabilityForTests();
  configurePerformanceObservability({ enabled: true, sampleRate: 1 });
  recordPerformanceSample(sample({ total_ms: 40000, db_calls: 42, db_waves: 12 }));
  const slice = buildOwnerPerformanceInfrastructureSlice() as {
    operations: Array<{
      samples: number;
      p50_ms: number | null;
      p95_ms: number | null;
      p99_ms: number | null;
      p50_display: string | null;
      p95_display: string | null;
      p99_display: string | null;
      p50_reliable: boolean;
      p95_reliable: boolean;
      db_calls_p50: number | null;
      sequential_waves_p50: number | null;
      db_calls_p50_display: string | null;
      sequential_waves_p50_display: string | null;
      db_calls_p50_reliable: boolean;
      sequential_waves_p50_reliable: boolean;
      observed_total_display: string[] | null;
      latest_breakdown: {
        db_calls: number;
        db_waves: number;
        total_display: string | null;
        db_calls_display: string | null;
        db_waves_display: string | null;
      } | null;
    }>;
  };
  const row = slice.operations[0];
  assert.equal(row?.samples, 1);
  assert.equal(row?.p50_ms, 40000);
  assert.equal(row?.p95_ms, 40000);
  assert.equal(row?.p99_ms, 40000);
  assert.equal(row?.p50_display, '40000 ms (40 s) · insufficient_samples');
  assert.equal(row?.p95_display, '40000 ms (40 s) · insufficient_samples');
  assert.equal(row?.p99_display, '40000 ms (40 s) · insufficient_samples');
  assert.equal(row?.p50_reliable, false);
  assert.equal(row?.p95_reliable, false);
  assert.equal(row?.db_calls_p50, 42);
  assert.equal(row?.sequential_waves_p50, 12);
  assert.equal(row?.db_calls_p50_display, '42 calls · insufficient_samples');
  assert.equal(row?.sequential_waves_p50_display, '12 waves · insufficient_samples');
  assert.equal(row?.db_calls_p50_reliable, false);
  assert.deepEqual(row?.observed_total_display, ['40000 ms (40 s)']);
  assert.equal(row?.latest_breakdown?.db_calls, 42);
  assert.equal(row?.latest_breakdown?.db_waves, 12);
  assert.equal(row?.latest_breakdown?.total_display, '40000 ms (40 s)');
  assert.equal(row?.latest_breakdown?.db_calls_display, '42 calls');
  assert.equal(row?.latest_breakdown?.db_waves_display, '12 waves');
  assert.doesNotMatch(JSON.stringify(row), /"75"/);
});

test('redaction allowlist drops credentials, emails, and ids used as labels', () => {
  const sanitized = allowlistedMetricRecord({
    operation_key: 'co.registry.read',
    password: 'secret',
    email: 'cpa.rita.kh@gmail.com',
    organization_id: 'org-1',
    client_id: 'client-1',
    total_ms: 12,
  });
  assert.deepEqual(sanitized, { operation_key: 'co.registry.read', total_ms: 12 });
  assert.equal(looksLikeForbiddenTelemetry({ password: 'x', username: 'cpa.rita.kh@gmail.com' }), true);
  assert.equal(
    sanitizeFePerfPayload({
      operation_key: 'co.registry.read',
      password: 'client-software-secret',
      fe_api_wait_ms: 10,
    }),
    null,
  );
});

test('permission errors never look like missing-RPC fallback', () => {
  assert.equal(isSupabasePermissionDeniedError({ code: '42501', message: 'permission denied' }), true);
  assert.equal(isSupabasePermissionDeniedError({ code: 'PGRST202', message: 'Could not find the function' }), false);
});

test('RPC and PostgREST calls are classified from URL, not treated as SQL time', () => {
  assert.equal(classifyDbCallKind('https://x.supabase.co/rest/v1/rpc/client_operations_registry_facts'), 'rpc');
  assert.equal(classifyDbCallKind('https://x.supabase.co/rest/v1/clients?select=id'), 'postgrest');
  assert.equal(classifyOperationKey('GET', '/api/v1/m/client-operations/registry'), 'co.registry.read');
  assert.equal(classifyOperationKey('POST', '/api/v1/m/client-operations/registry/commands'), 'co.registry.command');
});

test('disabled observability does not record samples', () => {
  resetPerformanceObservabilityForTests();
  configurePerformanceObservability({ enabled: false });
  recordPerformanceSample(sample());
  recordRpcOutcome({
    name: 'client_operations_registry_facts',
    result: 'success',
    reason: null,
    duration_ms: 12,
    payload_bytes: 100,
  });
  const slice = buildOwnerPerformanceInfrastructureSlice();
  assert.equal(slice.instrumentation_enabled, false);
  assert.equal((slice.operations as unknown[]).length, 0);
  configurePerformanceObservability({ enabled: true });
});

test('enabled observability records operation and RPC fallback separately', () => {
  resetPerformanceObservabilityForTests();
  configurePerformanceObservability({ enabled: true, sampleRate: 1 });
  for (let i = 0; i < 20; i += 1) recordPerformanceSample(sample({ total_ms: 200 + i }));
  recordRpcOutcome({
    name: 'client_operations_registry_facts',
    result: 'fallback',
    reason: 'missing_rpc',
    duration_ms: 8,
    payload_bytes: null,
  });
  const slice = buildOwnerPerformanceInfrastructureSlice() as {
    operations: Array<{ samples: number }>;
    rpc: Array<{ fallback_count: number; rpc_name: string }>;
  };
  assert.equal(slice.operations[0]?.samples, 20);
  assert.equal(slice.rpc.find((row) => row.rpc_name === 'client_operations_registry_facts')?.fallback_count, 1);
});

test('tab RPC permission errors must not disable fallback in source', () => {
  const source = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-tab-facts.rpc.ts'),
    'utf8',
  );
  assert.match(source, /isSupabasePermissionDeniedError/);
  assert.match(source, /reason: 'permission_denied'/);
  assert.doesNotMatch(source, /if \(isSupabasePermissionDeniedError\(error\)\) \{\s*rpcDisabled/);
});

test('disk IO backoff is exponential, capped, and never overlaps in-flight samples', () => {
  assert.equal(nextDiskIoBackoffMs(1), 60_000);
  assert.equal(nextDiskIoBackoffMs(2), 120_000);
  assert.equal(nextDiskIoBackoffMs(3), 240_000);
  assert.equal(nextDiskIoBackoffMs(10), DISK_IO_BACKOFF_MAX_MS);
  assert.equal(
    diskIoSampleIsDue({ nowMs: 10, nextAtMs: 20, inFlight: false, force: false }),
    false,
  );
  assert.equal(diskIoSampleIsDue({ nowMs: 10, nextAtMs: 20, inFlight: true, force: true }), false);
});

test('failed disk IO loader does not start a second in-flight sample', async () => {
  resetPerformanceObservabilityForTests();
  configurePerformanceObservability({ enabled: true });
  let calls = 0;
  let release: ((value: { ok: false; reason: string }) => void) | null = null;
  setDiskIoFactsLoader(
    () =>
      new Promise((resolve) => {
        calls += 1;
        release = resolve;
      }),
  );
  const first = refreshDiskIoFacts(true);
  const second = refreshDiskIoFacts(true);
  assert.equal(calls, 1);
  release!({ ok: false, reason: '42703: column idx_scan does not exist' });
  await first;
  await second;
  const slice = buildOwnerPerformanceInfrastructureSlice() as {
    disk_io: { status: string; facts: unknown; reason: string };
  };
  assert.equal(slice.disk_io.status, 'blocked');
  assert.equal(slice.disk_io.facts, null);
  assert.match(slice.disk_io.reason, /42703/);
});

test('migration 242 fixes idx_scan join and never returns query text', () => {
  const sql = readFileSync(
    join(dir, '../../../../supabase/migrations/242_platform_observability_disk_io_facts_pgcompat.sql'),
    'utf8',
  );
  assert.match(sql, /grant execute on function public.platform_observability_disk_io_facts\(\) to service_role/i);
  assert.match(sql, /left join pg_stat_user_indexes st/);
  assert.match(sql, /pg_stat_wal/);
  assert.match(sql, /stats_reset/);
  assert.match(sql, /wal_bytes/);
  assert.match(sql, /temp_blks_written/);
  assert.doesNotMatch(sql, /from pg_statio_user_indexes\s+where/);
  assert.doesNotMatch(sql, /s\.query[,\s]/);
});

test('migration 243 reads extensions.pg_stat_statements and never returns query text', () => {
  const sql = readFileSync(
    join(dir, '../../../../supabase/migrations/243_platform_observability_disk_io_facts_statements_schema.sql'),
    'utf8',
  );
  assert.match(sql, /search_path = public, extensions, pg_temp/);
  assert.match(sql, /from extensions\.pg_stat_statements s/);
  assert.match(sql, /from extensions\.pg_stat_statements_info s/);
  assert.match(sql, /statements_reason/);
  assert.match(sql, /blocked_sessions/);
  assert.match(sql, /blocking_sessions/);
  assert.match(sql, /platform_translation_keys/);
  assert.match(sql, /grant execute on function public.platform_observability_disk_io_facts\(\) to service_role/i);
  assert.match(sql, /revoke all on function public.platform_observability_disk_io_facts\(\) from anon, authenticated/i);
  assert.doesNotMatch(sql, /s\.query[,\s]/);
  assert.doesNotMatch(sql, /grant execute[^\n]+authenticated/i);
  const sql242 = readFileSync(
    join(dir, '../../../../supabase/migrations/242_platform_observability_disk_io_facts_pgcompat.sql'),
    'utf8',
  );
  assert.match(sql242, /from pg_stat_statements s/);
  assert.doesNotMatch(sql242, /from extensions\.pg_stat_statements/);
});

test('disk IO monitoring formats units and never invents zeros', () => {
  assert.equal(formatOwnerBytes(null), null);
  assert.equal(formatOwnerBytes(undefined), null);
  assert.match(formatOwnerBytes(1024 * 1024 * 1024 * 1024 * 1.44) ?? '', /TB/);
  assert.equal(formatOwnerByteRate(null, 60_000).per_min, null);
  assert.equal(formatOwnerByteRate(5 * 1024 * 1024, 500).per_min, null);
  assert.equal(counterDelta(10, 20, false), null);
  assert.equal(counterDelta(10, 5, true), null);
  assert.equal(counterDelta(12, 5, false), 7);
  const oneSample = buildOwnerDiskIoMonitoring({
    currentFacts: { stats_reset: '2026-02-12T00:00:00.000Z', database: { temp_bytes: 1000, temp_files: 2 } },
    previousFacts: null,
    currentAtMs: 2_000,
    previousAtMs: null,
  });
  assert.equal(oneSample.temp_growth_mb_per_min_display, null);
  assert.match(String(oneSample.growth_unavailable_reason), /two Disk IO samples/);
  const reset = buildOwnerDiskIoMonitoring({
    currentFacts: {
      stats_reset: '2026-12-04T00:00:00.000Z',
      database: { temp_bytes: 0, temp_files: 0 },
      wal: { available: true, wal_bytes: 1 },
    },
    previousFacts: {
      stats_reset: '2026-02-12T00:00:00.000Z',
      database: { temp_bytes: 1000, temp_files: 2 },
      wal: { available: true, wal_bytes: 10 },
    },
    currentAtMs: 120_000,
    previousAtMs: 60_000,
  });
  assert.equal(reset.temp_growth_mb_per_min_display, null);
  assert.match(String(reset.growth_unavailable_reason), /reset/);
  const grown = buildOwnerDiskIoMonitoring({
    currentFacts: {
      stats_reset: '2026-02-12T00:00:00.000Z',
      database: { temp_bytes: 20 * 1024 * 1024, temp_files: 4 },
      wal: { available: true, wal_bytes: 10 * 1024 * 1024 },
      table_io: [
        { table_name: 'work_items', n_tup_ins: 12, n_tup_upd: 40 },
        { table_name: 'platform_translation_keys', n_tup_ins: 1, n_tup_upd: 34333 },
      ],
    },
    previousFacts: {
      stats_reset: '2026-02-12T00:00:00.000Z',
      database: { temp_bytes: 10 * 1024 * 1024, temp_files: 2 },
      wal: { available: true, wal_bytes: 5 * 1024 * 1024 },
      table_io: [
        { table_name: 'work_items', n_tup_ins: 10, n_tup_upd: 30 },
        { table_name: 'platform_translation_keys', n_tup_ins: 1, n_tup_upd: 34330 },
      ],
    },
    currentAtMs: 120_000,
    previousAtMs: 60_000,
  });
  assert.equal(grown.temp_growth_mb_per_min_display, '10 MB/min');
  assert.equal(grown.work_items_updates_delta_display, '10 updates');
  assert.equal(grown.translation_keys_updates_delta_display, '3 updates');
  const leaked = sanitizeOwnerSlowQuery({
    queryid: '99',
    calls: 4,
    mean_ms: 12.5,
    total_ms: 50,
    temp_blks_read: 1,
    temp_blks_written: 2,
    shared_blks_read: 3,
    query: 'select * from clients where email = $1',
    query_params: ['secret'],
  });
  assert.equal(leaked?.queryid_display, '99');
  assert.equal(leaked?.query, undefined);
  assert.equal(leaked?.query_params, undefined);
  assert.doesNotMatch(JSON.stringify(leaked), /select \*/);
});

test('disk IO previous sample stays in RAM and GET does not invent growth zeros', async () => {
  resetPerformanceObservabilityForTests();
  configurePerformanceObservability({ enabled: true });
  const facts = (tempBytes: number) => ({
    stats_reset: '2026-02-12T00:00:00.000Z',
    statements_available: true,
    statements_reason: null,
    slow_queries: [{ queryid: '1', calls: 2, mean_ms: 10, total_ms: 20, temp_blks_read: 0, temp_blks_written: 3, shared_blks_read: 4, query: 'select 1' }],
    connections: { total: 8, active: 1, idle: 7, idle_in_transaction: 0, waiting_on_lock: 0, blocked_sessions: 0, blocking_sessions: 0, long_running_active_30s: 0, max_connections: 60 },
    database: { temp_bytes: tempBytes, temp_files: 2, deadlocks: 0, conflicts: 0 },
    wal: { available: true, wal_bytes: 1024 },
  });
  let n = 0;
  setDiskIoFactsLoader(async () => {
    n += 1;
    return { ok: true, facts: facts(n === 1 ? 10 * 1024 * 1024 : 25 * 1024 * 1024) };
  });
  await refreshDiskIoFacts(true);
  const first = buildOwnerPerformanceInfrastructureSlice() as {
    disk_io: { monitoring: { temp_growth_mb_per_min_display: string | null; growth_unavailable_reason: string | null } };
    slow_queries: Array<Record<string, unknown>>;
  };
  assert.equal(first.disk_io.monitoring.temp_growth_mb_per_min_display, null);
  assert.match(String(first.disk_io.monitoring.growth_unavailable_reason), /two Disk IO samples/);
  assert.equal(first.slow_queries[0]?.query, undefined);
  await new Promise((resolve) => setTimeout(resolve, 1100));
  await refreshDiskIoFacts(true);
  const second = buildOwnerPerformanceInfrastructureSlice() as {
    disk_io: {
      monitoring: { temp_growth_mb_per_min_display: string | null };
      postgres_sessions: { total_display: string | null };
    };
    sources: Array<{ source_key: string; status: string }>;
    slow_queries: Array<Record<string, unknown>>;
  };
  assert.match(String(second.disk_io.monitoring.temp_growth_mb_per_min_display), /MB\/min/);
  assert.equal(second.disk_io.postgres_sessions.total_display, '8 sessions');
  assert.equal(second.sources.find((row) => row.source_key === 'pg_stat_statements')?.status, 'included');
  assert.equal(second.slow_queries[0]?.query, undefined);
});

test('migration 241 is service_role only and never returns query text', () => {
  const sql = readFileSync(
    join(dir, '../../../../supabase/migrations/241_platform_observability_disk_io_facts.sql'),
    'utf8',
  );
  assert.match(sql, /grant execute on function public.platform_observability_disk_io_facts\(\) to service_role/i);
  assert.match(sql, /revoke all on function public.platform_observability_disk_io_facts\(\) from anon, authenticated/i);
  assert.doesNotMatch(sql, /s\.query[,\s]/);
  assert.match(sql, /buffer_hit_ratio_pct/);
  assert.match(sql, /temp_files/);
  assert.match(sql, /work_engine_tables/);
});

test('stale diagnostic snapshots are labeled stale, not current', () => {
  assert.equal(
    diagnosticSnapshotFreshness({ capturedAtMs: null, nowMs: 10_000, ttlMs: 1000 }),
    'missing',
  );
  assert.equal(
    diagnosticSnapshotFreshness({ capturedAtMs: 9_000, nowMs: 9_500, ttlMs: 1000 }),
    'current',
  );
  assert.equal(
    diagnosticSnapshotFreshness({ capturedAtMs: 1_000, nowMs: 10_000, ttlMs: 1000 }),
    'stale',
  );
});

test('runtime facts do not start a second in-flight sample', async () => {
  resetPerformanceObservabilityForTests();
  configurePerformanceObservability({ enabled: true });
  let calls = 0;
  let release: ((value: { ok: true; facts: Record<string, unknown> }) => void) | null = null;
  setRuntimeFactsLoader(
    () =>
      new Promise((resolve) => {
        calls += 1;
        release = resolve;
      }),
  );
  const first = refreshRuntimeFacts(true);
  const second = refreshRuntimeFacts(true);
  assert.equal(calls, 1);
  release!({
    ok: true,
    facts: {
      connections: { total: 4, active: 1, idle: 3, available: true },
      database: { temp_bytes: 1, temp_files: 0 },
    },
  });
  await first;
  await second;
  const slice = buildOwnerPerformanceInfrastructureSlice() as {
    disk_io: { runtime_freshness: string; postgres_sessions: { total_display: string | null } };
  };
  assert.equal(slice.disk_io.runtime_freshness, 'current');
  assert.equal(slice.disk_io.postgres_sessions.total_display, '4 sessions');
});

test('migration 266 keeps owner metrics, splits runtime, and never returns query text', () => {
  const sql = readFileSync(
    join(dir, '../../../../supabase/migrations/266_platform_observability_runtime_and_disk_io.sql'),
    'utf8',
  );
  assert.match(sql, /platform_observability_runtime_facts/);
  assert.match(sql, /count\(\*\) filter \(where datname = current_database\(\)\)/);
  assert.match(sql, /temp_blks_written > 0/);
  assert.match(sql, /slow_queries/);
  assert.match(sql, /blocking_sessions/);
  assert.match(sql, /work_engine_tables/);
  assert.match(sql, /grant execute on function public.platform_observability_runtime_facts\(\) to service_role/i);
  assert.match(sql, /revoke all on function public.platform_observability_runtime_facts\(\) from anon, authenticated/i);
  assert.doesNotMatch(sql, /s\.query[,\s]/);
  assert.doesNotMatch(sql, /insert into public\./i);
  assert.match(sql, /set_config\('work_mem', '16MB', true\)/);
  assert.doesNotMatch(sql, /alter system/i);
  assert.doesNotMatch(sql, /set work_mem/i);
});

test('monitoring cadence is availability 5m, runtime 15m, disk IO command-only', () => {
  assert.equal(DATABASE_AVAILABILITY_INTERVAL_MS, 5 * 60_000);
  assert.equal(RUNTIME_FACTS_INTERVAL_MS, 15 * 60_000);
  assert.equal(DISK_IO_SUCCESS_INTERVAL_MS, 60 * 60_000);
  const runtime = readFileSync(join(dir, '../../src/shared/performance-observability.ts'), 'utf8');
  assert.match(runtime, /tickCheapObservability/);
  assert.match(runtime, /refreshDatabaseAvailability\(false\)/);
  assert.match(runtime, /refreshRuntimeFacts\(false\)/);
  assert.doesNotMatch(runtime, /refreshDiskIoFacts\(false\)/);
  assert.match(runtime, /if \(!force\) return;/);
  assert.match(runtime, /await refreshDatabaseAvailability\(false\);\s*return;/);
  assert.match(runtime, /runtimeNextAt = Date\.now\(\) \+ RUNTIME_FACTS_INTERVAL_MS/);
});

test('automatic sampler never starts disk IO and does not retry a failed command sample', async () => {
  resetPerformanceObservabilityForTests();
  configurePerformanceObservability({ enabled: true });
  let calls = 0;
  setDiskIoFactsLoader(async () => {
    calls += 1;
    return { ok: false, reason: '57014: canceling statement due to statement timeout' };
  });
  await refreshDiskIoFacts(false);
  assert.equal(calls, 0);
  await refreshDiskIoFacts(true);
  assert.equal(calls, 1);
  await refreshDiskIoFacts(false);
  assert.equal(calls, 1);
  const slice = buildOwnerPerformanceInfrastructureSlice() as {
    disk_io: { last_error: string | null; last_success_at: string | null; reason: string };
  };
  assert.match(slice.disk_io.last_error ?? '', /57014/);
  assert.equal(slice.disk_io.last_success_at, null);
  assert.match(slice.disk_io.reason, /57014/);
});

test('failed diagnostics keep the last successful snapshot and surface the error', async () => {
  resetPerformanceObservabilityForTests();
  configurePerformanceObservability({ enabled: true });
  let n = 0;
  setDiskIoFactsLoader(async () => {
    n += 1;
    if (n === 1) {
      return {
        ok: true,
        facts: {
          stats_reset: '2026-02-12T00:00:00.000Z',
          database: { temp_bytes: 10 * 1024 * 1024, temp_files: 1 },
          connections: { total: 3, active: 1, idle: 2, available: true },
        },
      };
    }
    return { ok: false, reason: '57014: canceling statement due to statement timeout' };
  });
  await refreshDiskIoFacts(true);
  await refreshDiskIoFacts(true);
  const slice = buildOwnerPerformanceInfrastructureSlice() as {
    disk_io: {
      last_error: string | null;
      last_success_at: string | null;
      facts: { database?: { temp_bytes?: number } } | null;
    };
  };
  assert.match(slice.disk_io.last_error ?? '', /57014/);
  assert.equal(typeof slice.disk_io.last_success_at, 'string');
  assert.equal(slice.disk_io.facts?.database?.temp_bytes, 10 * 1024 * 1024);
});

test('migration 268 caps diagnostics, uses pg_blocking_pids, and never joins pg_locks', () => {
  const sql = readFileSync(
    join(dir, '../../../../supabase/migrations/268_platform_observability_disk_io_owner_command.sql'),
    'utf8',
  );
  assert.match(sql, /set statement_timeout = '8s'/);
  assert.match(sql, /set work_mem = '16MB'/);
  assert.match(sql, /pg_blocking_pids/);
  assert.doesNotMatch(sql, /set_config\('statement_timeout'/);
  assert.match(sql, /grant execute on function public.platform_observability_disk_io_facts\(\) to service_role/i);
  assert.match(sql, /revoke all on function public.platform_observability_disk_io_facts\(\) from anon, authenticated/i);
  assert.doesNotMatch(sql, /from pg_locks/);
  assert.doesNotMatch(sql, /join pg_locks/);
  assert.doesNotMatch(sql, /s\.query[,\s]/);
  assert.doesNotMatch(sql, /alter system/i);
});

test('security and backup alerts are not queued behind diagnostics', () => {
  const security = readFileSync(join(dir, '../../src/shared/security-alert-delivery.service.ts'), 'utf8');
  const events = readFileSync(join(dir, '../../src/shared/security-event.service.ts'), 'utf8');
  const backup = readFileSync(
    join(dir, '../../src/domains/owner-backup-recovery/owner-backup-recovery.service.ts'),
    'utf8',
  );
  assert.doesNotMatch(security, /refreshDiskIoFacts/);
  assert.doesNotMatch(security, /refreshRuntimeFacts/);
  assert.doesNotMatch(events, /refreshDiskIoFacts/);
  assert.doesNotMatch(backup, /refreshDiskIoFacts/);
  assert.doesNotMatch(backup, /platform_observability/);
});
