/**
 * Performance observability — pure helpers.
 * Technical metrics only. No business meaning, no tenant identifiers as labels.
 */

export const FE_PERF_HEADER = 'x-nx-fe-perf';
export const PERFORMANCE_SAMPLE_LIMIT = 1500;
export const PERFORMANCE_TRACE_LOG_LIMIT = 80;
export const PROCESS_SAMPLER_INTERVAL_MS = 60_000;
export const DISK_IO_SUCCESS_INTERVAL_MS = 15 * 60_000;
export const DISK_IO_BACKOFF_INITIAL_MS = 60_000;
export const DISK_IO_BACKOFF_MAX_MS = 15 * 60_000;
export const MIN_SAMPLES_P50 = 20;
export const MIN_SAMPLES_P95 = 50;
export const MIN_SAMPLES_P99 = 100;
export const RECENT_EXACT_SAMPLE_LIMIT = 100;
export const FE_PERF_HEADER_MAX_BYTES = 1024;
export const INTERVAL_CAP = 200;

export const DURATION_BUCKETS_MS = [
  1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 60000,
] as const;

export const OPERATION_KEYS = [
  'co.registry.read',
  'co.registry.command',
  'co.registry.search',
  'co.case.read',
  'co.case.command',
  'co.quick_profile.read',
  'co.accounting.modal.read',
  'co.accounting.command',
  'co.tax.command',
  'co.fees.command',
  'co.payroll.command',
  'co.documents.command',
  'co.notes.read',
  'co.notes.command',
  'co.todo.read',
  'co.todo.command',
  'co.annual.command',
  'co.history.command',
  'co.obligations.command',
  'co.secret.reveal',
  'owner.system_health.read',
  'api.other',
] as const;

export type OperationKey = (typeof OPERATION_KEYS)[number];

export const RPC_NAMES = [
  'client_operations_registry_facts',
  'client_operations_accounting_workspace_facts',
  'client_operations_payroll_tab_facts',
  'client_operations_fees_tab_facts',
  'client_operations_tax_settings_facts',
  'client_operations_user_columns_period_facts',
] as const;

export type RpcName = (typeof RPC_NAMES)[number];

const OPERATION_KEY_SET = new Set<string>(OPERATION_KEYS);
const RPC_NAME_SET = new Set<string>(RPC_NAMES);

export const METRIC_FIELD_ALLOWLIST = new Set([
  'operation_key',
  'method',
  'route_template',
  'result',
  'http_status',
  'total_ms',
  'auth_ms',
  'session_ms',
  'membership_ms',
  'rbac_ms',
  'tenant_ms',
  'domain_validation_ms',
  'db_read_ms',
  'db_write_ms',
  'encrypt_ms',
  'country_pack_ms',
  'work_engine_ms',
  'aggregate_ms',
  'serialize_ms',
  'response_bytes',
  'db_calls',
  'db_rpc_calls',
  'db_postgrest_calls',
  'db_auth_calls',
  'db_waves',
  'db_parallel_max',
  'db_sum_ms',
  'db_max_ms',
  'db_critical_path_ms',
  'db_sql_ms',
  'db_sql_available',
  'rpc_name',
  'rpc_result',
  'rpc_fallback_reason',
  'rpc_duration_ms',
  'rpc_payload_bytes',
  'extra_db_after_rpc',
  'fe_action_to_send_ms',
  'fe_api_wait_ms',
  'fe_apply_ms',
  'fe_render_ms',
  'fe_ready_ms',
  'fe_requests',
  'fe_cancelled',
  'fe_duplicate',
  'fe_long_tasks',
  'timeout',
  'retry_count',
  'cold',
  'write',
  'historical',
  'error',
  'instrumentation_overhead_ms',
  'samples',
  'window_started_at',
  'window_ended_at',
  'correlation_id',
]);

const FORBIDDEN_LABELS = new Set([
  'organization_id',
  'client_id',
  'user_id',
  'request_id',
  'email',
  'password',
  'token',
  'authorization',
  'cookie',
  'secret',
  'tax_id',
]);

export type Histogram = {
  counts: number[];
  sum: number;
  count: number;
  min: number | null;
  max: number | null;
};

export type CallInterval = { start: number; end: number };

export type DbCallKind = 'rpc' | 'postgrest' | 'auth' | 'storage' | 'other';

export type FePerfSample = {
  operation_key: OperationKey;
  fe_action_to_send_ms: number | null;
  fe_api_wait_ms: number | null;
  fe_apply_ms: number | null;
  fe_render_ms: number | null;
  fe_ready_ms: number | null;
  fe_requests: number;
  fe_cancelled: number;
  fe_duplicate: number;
  fe_long_tasks: number;
  correlation_id: string | null;
};

export type PerformanceSample = {
  operation_key: OperationKey;
  method: string;
  route_template: string;
  result: 'success' | 'failure';
  http_status: number;
  total_ms: number;
  auth_ms: number | null;
  session_ms: number | null;
  membership_ms: number | null;
  rbac_ms: number | null;
  tenant_ms: number | null;
  domain_validation_ms: number | null;
  db_read_ms: number | null;
  db_write_ms: number | null;
  encrypt_ms: number | null;
  country_pack_ms: number | null;
  work_engine_ms: number | null;
  aggregate_ms: number | null;
  serialize_ms: number | null;
  response_bytes: number | null;
  db_calls: number;
  db_rpc_calls: number;
  db_postgrest_calls: number;
  db_auth_calls: number;
  db_waves: number;
  db_parallel_max: number;
  db_sum_ms: number;
  db_max_ms: number;
  db_critical_path_ms: number;
  db_sql_ms: number | null;
  db_sql_available: boolean;
  timeout: boolean;
  retry_count: number;
  cold: boolean;
  write: boolean;
  historical: boolean;
  error: boolean;
  instrumentation_overhead_ms: number;
  recorded_at: number;
};

export type PercentileResult = {
  value_ms: number | null;
  samples: number;
  reliable: boolean;
  reason: string | null;
};

export const PERFORMANCE_BUDGETS: Record<
  string,
  { label: string; p95_ms: number; local_ms?: number }
> = {
  'co.registry.read': { label: 'Open registry / switch period', p95_ms: 1000 },
  'co.registry.command': { label: 'Registry save', p95_ms: 2000 },
  'co.case.read': { label: 'Open client card', p95_ms: 1000 },
  'co.case.command': { label: 'Client card save', p95_ms: 2000 },
  'co.accounting.modal.read': { label: 'Open accounting modal', p95_ms: 1000 },
  'co.accounting.command': { label: 'Save accounting modal', p95_ms: 2000 },
  'co.tax.command': { label: 'Save tax settings', p95_ms: 2000 },
  'co.local.ui': { label: 'Local UI reaction', p95_ms: 100, local_ms: 100 },
  'co.local.search': { label: 'Search in loaded aggregate', p95_ms: 100, local_ms: 100 },
};

export function emptyHistogram(): Histogram {
  return {
    counts: Array.from({ length: DURATION_BUCKETS_MS.length + 1 }, () => 0),
    sum: 0,
    count: 0,
    min: null,
    max: null,
  };
}

export function observeHistogram(histogram: Histogram, valueMs: number): Histogram {
  if (!Number.isFinite(valueMs) || valueMs < 0) return histogram;
  let index: number = DURATION_BUCKETS_MS.length;
  for (let i = 0; i < DURATION_BUCKETS_MS.length; i += 1) {
    if (valueMs <= DURATION_BUCKETS_MS[i]!) {
      index = i;
      break;
    }
  }
  const counts = histogram.counts.slice();
  counts[index] = (counts[index] ?? 0) + 1;
  return {
    counts,
    sum: histogram.sum + valueMs,
    count: histogram.count + 1,
    min: histogram.min == null ? valueMs : Math.min(histogram.min, valueMs),
    max: histogram.max == null ? valueMs : Math.max(histogram.max, valueMs),
  };
}

export function minSamplesForPercentile(percentile: 50 | 95 | 99): number {
  return percentile === 50 ? MIN_SAMPLES_P50 : percentile === 95 ? MIN_SAMPLES_P95 : MIN_SAMPLES_P99;
}

/** Exact order-statistic percentile. One sample → P50=P95=P99=that value. Never interpolates buckets. */
export function percentileFromExactValues(
  values: Array<number | null | undefined>,
  percentile: 50 | 95 | 99,
): PercentileResult {
  const minSamples = minSamplesForPercentile(percentile);
  const finite = values
    .map((value) => (typeof value === 'number' ? value : Number.NaN))
    .filter((value) => Number.isFinite(value) && value >= 0)
    .sort((a, b) => a - b);
  if (finite.length === 0) {
    return {
      value_ms: null,
      samples: 0,
      reliable: false,
      reason: 'No samples in the current window.',
    };
  }
  const rank = Math.min(finite.length - 1, Math.max(0, Math.ceil((percentile / 100) * finite.length) - 1));
  const reliable = finite.length >= minSamples;
  return {
    value_ms: Math.round(finite[rank]! * 100) / 100,
    samples: finite.length,
    reliable,
    reason: reliable
      ? null
      : `Need at least ${minSamples} samples for a reliable P${percentile}; have ${finite.length}. Showing the observed measurement.`,
  };
}

/** Ready-to-render duration. Never omits the unit. Values >= 1s also show seconds. */
export function formatOwnerDurationMs(valueMs: number | null | undefined): string | null {
  if (typeof valueMs !== 'number' || !Number.isFinite(valueMs) || valueMs < 0) return null;
  const rounded = Math.round(valueMs);
  if (rounded >= 1000) {
    const seconds = Math.round((valueMs / 1000) * 10) / 10;
    return `${rounded} ms (${seconds} s)`;
  }
  return `${rounded} ms`;
}

/** Ready-to-render count. Never uses duration buckets or a time unit. */
export function formatOwnerCount(value: number | null | undefined, unit: string): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return `${Math.round(value)} ${unit}`;
}

export function formatOwnerPercentileDisplay(
  value: number | null | undefined,
  reliable: boolean,
  kind: 'duration_ms' | 'calls' | 'waves',
): string | null {
  const formatted =
    kind === 'duration_ms' ? formatOwnerDurationMs(value) : formatOwnerCount(value, kind);
  if (formatted == null) return null;
  return reliable ? formatted : `${formatted} · insufficient_samples`;
}

export function percentileFromHistogram(histogram: Histogram, percentile: 50 | 95 | 99): PercentileResult {
  const minSamples = minSamplesForPercentile(percentile);
  if (histogram.count <= 0) {
    return {
      value_ms: null,
      samples: 0,
      reliable: false,
      reason: 'No samples in the current window.',
    };
  }
  if (histogram.count < minSamples) {
    const observed =
      histogram.count === 1 || histogram.min === histogram.max
        ? histogram.min
        : percentile === 50
          ? histogram.min
          : histogram.max;
    return {
      value_ms: observed == null ? null : Math.round(observed * 100) / 100,
      samples: histogram.count,
      reliable: false,
      reason: `Need at least ${minSamples} samples for a reliable P${percentile}; have ${histogram.count}. Showing the observed measurement.`,
    };
  }
  const target = (percentile / 100) * histogram.count;
  let cumulative = 0;
  let lower = 0;
  for (let i = 0; i < histogram.counts.length; i += 1) {
    const bucketCount = histogram.counts[i] ?? 0;
    const upper = i < DURATION_BUCKETS_MS.length ? DURATION_BUCKETS_MS[i]! : Math.max(histogram.max ?? 0, lower);
    if (cumulative + bucketCount >= target) {
      const into = target - cumulative;
      const ratio = bucketCount > 0 ? into / bucketCount : 0;
      const interpolated = lower + (upper - lower) * Math.min(1, Math.max(0, ratio));
      return {
        value_ms: Math.round(interpolated * 100) / 100,
        samples: histogram.count,
        reliable: histogram.count >= minSamples,
        reason:
          histogram.count >= minSamples
            ? null
            : `Need at least ${minSamples} samples for a reliable P${percentile}; have ${histogram.count}.`,
      };
    }
    cumulative += bucketCount;
    lower = upper;
  }
  return {
    value_ms: histogram.max,
    samples: histogram.count,
    reliable: histogram.count >= minSamples,
    reason:
      histogram.count >= minSamples
        ? null
        : `Need at least ${minSamples} samples for a reliable P${percentile}; have ${histogram.count}.`,
  };
}

export function countSequentialWaves(intervals: CallInterval[]): {
  waves: number;
  max_parallel: number;
  critical_path_ms: number;
  sum_ms: number;
} {
  if (intervals.length === 0) {
    return { waves: 0, max_parallel: 0, critical_path_ms: 0, sum_ms: 0 };
  }
  const sorted = intervals
    .filter((item) => Number.isFinite(item.start) && Number.isFinite(item.end) && item.end >= item.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  if (sorted.length === 0) {
    return { waves: 0, max_parallel: 0, critical_path_ms: 0, sum_ms: 0 };
  }
  let waves = 0;
  let waveEnd = -Infinity;
  let maxParallel = 0;
  let unionMs = 0;
  let sumMs = 0;
  let cursor = sorted[0]!.start;
  let unionEnd = sorted[0]!.start;
  const events: Array<{ at: number; delta: number }> = [];
  for (const interval of sorted) {
    sumMs += interval.end - interval.start;
    if (interval.start >= waveEnd - 0.0001) {
      waves += 1;
      waveEnd = interval.end;
    } else if (interval.end > waveEnd) {
      waveEnd = interval.end;
    }
    if (interval.start > unionEnd) {
      unionMs += unionEnd - cursor;
      cursor = interval.start;
      unionEnd = interval.end;
    } else if (interval.end > unionEnd) {
      unionEnd = interval.end;
    }
    events.push({ at: interval.start, delta: 1 }, { at: interval.end, delta: -1 });
  }
  unionMs += unionEnd - cursor;
  events.sort((a, b) => a.at - b.at || a.delta - b.delta);
  let inflight = 0;
  for (const event of events) {
    inflight += event.delta;
    if (inflight > maxParallel) maxParallel = inflight;
  }
  return {
    waves,
    max_parallel: maxParallel,
    critical_path_ms: Math.round(unionMs * 100) / 100,
    sum_ms: Math.round(sumMs * 100) / 100,
  };
}

export function classifyDbCallKind(url: string): DbCallKind {
  const value = String(url ?? '').toLowerCase();
  if (value.includes('/rest/v1/rpc/')) return 'rpc';
  if (value.includes('/storage/v1/')) return 'storage';
  if (value.includes('/auth/v1/')) return 'auth';
  if (value.includes('/rest/v1/')) return 'postgrest';
  return 'other';
}

export function toRouteTemplate(path: string): string {
  const raw = String(path ?? '').split('?')[0] ?? '';
  return raw
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gi, ':id')
    .replace(/\/\d+(?=\/|$)/g, '/:id');
}

export function classifyOperationKey(method: string, path: string): OperationKey {
  const verb = String(method ?? 'GET').toUpperCase();
  const route = toRouteTemplate(path);
  if (route.includes('/owner/system-health')) return 'owner.system_health.read';
  if (!route.includes('/client-operations')) return 'api.other';
  if (route.includes('/registry/client-search')) return 'co.registry.search';
  if (route.endsWith('/registry') || route.includes('/registry?')) return verb === 'GET' ? 'co.registry.read' : 'api.other';
  if (route.includes('/registry/commands')) return 'co.registry.command';
  if (route.includes('/quick-profile')) return 'co.quick_profile.read';
  if (route.includes('/todo')) return verb === 'GET' ? 'co.todo.read' : 'co.todo.command';
  if (route.includes('/operational-notes')) return verb === 'GET' ? 'co.notes.read' : 'co.notes.command';
  if (route.includes('/reveal-software-secret') || route.includes('/reveal-payment-secret')) return 'co.secret.reveal';
  if (route.includes('/accounting-settings') && verb === 'GET') return 'co.accounting.modal.read';
  if (route.includes('/accounting')) return verb === 'GET' ? 'co.accounting.modal.read' : 'co.accounting.command';
  if (route.includes('/tax')) return 'co.tax.command';
  if (route.includes('/fees')) return 'co.fees.command';
  if (route.includes('/payroll')) return 'co.payroll.command';
  if (route.includes('/documents')) return 'co.documents.command';
  if (route.includes('/annual')) return 'co.annual.command';
  if (route.includes('/history')) return 'co.history.command';
  if (route.includes('/obligations') || route.includes('/tasks')) return 'co.obligations.command';
  if (/\/clients\/:id$/.test(route) || /\/clients\/:id\/$/.test(route)) {
    return verb === 'GET' ? 'co.case.read' : 'co.case.command';
  }
  if (route.includes('/clients/') && verb !== 'GET') return 'co.case.command';
  return 'api.other';
}

export function isKnownRpcName(name: string): name is RpcName {
  return RPC_NAME_SET.has(name);
}

export function allowlistedMetricRecord(input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (!METRIC_FIELD_ALLOWLIST.has(key)) continue;
    if (FORBIDDEN_LABELS.has(key)) continue;
    if (key === 'correlation_id' && typeof value === 'string') {
      out[key] = value;
      continue;
    }
    out[key] = value;
  }
  return out;
}

const SECRET_VALUE_RE =
  /password|secret|token|authorization|bearer |cookie|api[_-]?key|refresh_token|encryption_key|tax[_-]?id/i;

export function looksLikeForbiddenTelemetry(value: unknown): boolean {
  if (value == null) return false;
  if (typeof value === 'string') return SECRET_VALUE_RE.test(value) || value.includes('@');
  if (typeof value === 'object') {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_LABELS.has(key) || SECRET_VALUE_RE.test(key)) return true;
      if (looksLikeForbiddenTelemetry(nested)) return true;
    }
  }
  return false;
}

export function sanitizeFePerfPayload(raw: unknown): FePerfSample | null {
  if (typeof raw === 'string') {
    if (raw.length > FE_PERF_HEADER_MAX_BYTES) return null;
    try {
      return sanitizeFePerfPayload(JSON.parse(raw) as unknown);
    } catch {
      return null;
    }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (looksLikeForbiddenTelemetry(row)) return null;
  const operation = String(row.operation_key ?? row.op ?? '');
  if (!OPERATION_KEY_SET.has(operation)) return null;
  const num = (value: unknown): number | null => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 120000) return null;
    return Math.round(value * 100) / 100;
  };
  const count = (value: unknown): number => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
    return Math.min(1000, Math.round(value));
  };
  const correlation = typeof row.correlation_id === 'string' && /^[0-9a-f-]{36}$/i.test(row.correlation_id)
    ? row.correlation_id
    : null;
  return {
    operation_key: operation as OperationKey,
    fe_action_to_send_ms: num(row.fe_action_to_send_ms ?? row.t_action_to_send_ms),
    fe_api_wait_ms: num(row.fe_api_wait_ms ?? row.t_api_wait_ms),
    fe_apply_ms: num(row.fe_apply_ms ?? row.t_apply_ms),
    fe_render_ms: num(row.fe_render_ms ?? row.t_render_ms),
    fe_ready_ms: num(row.fe_ready_ms ?? row.t_ready_ms),
    fe_requests: Math.max(0, count(row.fe_requests)),
    fe_cancelled: count(row.fe_cancelled),
    fe_duplicate: count(row.fe_duplicate),
    fe_long_tasks: count(row.fe_long_tasks),
    correlation_id: correlation,
  };
}

export function parseSqlDurationFromHeaders(headers: { get(name: string): string | null } | null | undefined): number | null {
  if (!headers || typeof headers.get !== 'function') return null;
  const serverTiming = headers.get('server-timing') ?? headers.get('Server-Timing');
  if (!serverTiming) return null;
  const match = /(?:^|,\s*)(?:query|sql|db);dur=([0-9.]+)/i.exec(serverTiming);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

export function isTimeoutStatus(status: number, totalMs: number): boolean {
  return status === 408 || status === 504 || totalMs >= 30000;
}

export function clampSampleRate(raw: unknown): number {
  const value = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(value)) return 0.05;
  return Math.min(1, Math.max(0, value));
}

export function nextDiskIoBackoffMs(consecutiveFailures: number): number {
  const failures = Math.max(1, Math.floor(consecutiveFailures));
  const ms = DISK_IO_BACKOFF_INITIAL_MS * 2 ** (failures - 1);
  return Math.min(DISK_IO_BACKOFF_MAX_MS, ms);
}

export function diskIoSampleIsDue(input: {
  nowMs: number;
  nextAtMs: number;
  inFlight: boolean;
  force: boolean;
}): boolean {
  if (input.inFlight) return false;
  if (input.force) return true;
  return input.nowMs >= input.nextAtMs;
}

export function ringPush<T>(buffer: T[], item: T, limit: number): T[] {
  if (limit <= 0) return [];
  if (buffer.length < limit) {
    buffer.push(item);
    return buffer;
  }
  buffer.shift();
  buffer.push(item);
  return buffer;
}

export function rateFromCounts(failures: number, total: number): number | null {
  if (total <= 0) return null;
  return Math.round((failures / total) * 10000) / 10000;
}
