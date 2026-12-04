import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  allowlistedMetricRecord,
  classifyDbCallKind,
  classifyOperationKey,
  countSequentialWaves,
  emptyHistogram,
  looksLikeForbiddenTelemetry,
  observeHistogram,
  percentileFromHistogram,
  sanitizeFePerfPayload,
  toRouteTemplate,
} from '../../src/shared/performance-observability.pure.js';
import {
  configurePerformanceObservability,
  recordPerformanceSample,
  recordRpcOutcome,
  resetPerformanceObservabilityForTests,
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
