/**
 * HTTP / probe deadlines from RESILIENCE-00 measurements after the 17 Dec 2026
 * owner restart. Not root-cause elimination. Not guessed 3/8/12 without a source.
 *
 * Measured (origin Render, 17 Dec 09:53–09:54 Asia/Jerusalem):
 * - GET /api/v1/health db Server-Timing: 360–982 ms (n=5)
 * - same path via www.nodexpro.com rewrite: 2920 ms total, db 2462 ms
 * - public i18n overlay: 3510 ms, 5 PostgREST calls
 *
 * Registry / command p95 were not captured. Those classes use a ceiling of
 * ~4× the slowest measured overlay, labelled as ceiling not target.
 * Unmeasured metrics must stay `unavailable` at the probe layer.
 */

export const RESILIENCE_DEADLINE_SOURCE =
  'RESILIENCE-00 17 Dec 2026 09:53–09:54 Asia/Jerusalem origin health db 360–982ms n=5; www health 2920ms db 2462ms; i18n 3510ms';

export type ResilienceDeadlineClass =
  | 'auth'
  | 'health_probe'
  | 'interactive_get'
  | 'command'
  | 'background'
  | 'document';

/** ~4× origin health p95 982 ms. Auth must fail before a SPA overlay budget. */
export const AUTH_HTTP_DEADLINE_MS = 4_000;

/** Wall clock for GET /auth/session after the process is listening. Rate-bucket overlaps getUser, then Core RPCs. */
export const AUTH_SESSION_REQUEST_DEADLINE_MS = 8_000;

/** ~2.5× origin health p95. Readiness probe is origin-side, not the Vercel hop. */
export const HEALTH_PROBE_DEADLINE_MS = 2_500;

/** ~4× measured i18n 3510 ms. Registry p95 unknown — ceiling, not a target. */
export const INTERACTIVE_GET_DEADLINE_MS = 15_000;

/** Command p95 not captured. Ceiling so a stall cannot hold a worker forever. */
export const COMMAND_DEADLINE_MS = 20_000;

/** Background must yield to interactive. Below command ceiling. */
export const BACKGROUND_DEADLINE_MS = 8_000;

/** Existing document worker window is 15–60 s; cap a single Storage/DB call. */
export const DOCUMENT_DEADLINE_MS = 45_000;

/**
 * PostgREST default pool ~15 (00A). Auth/superuser reserve ~3.
 * Concurrent SQL budget ≈ 12. In-process bulkhead cannot coordinate Render
 * replicas; each instance takes floor(12 / instanceCount).
 */
export const POSTGREST_SQL_BUDGET = 12;
export const DEFAULT_API_INSTANCE_COUNT = 1;

export function resilienceAdmissionLimits(instanceCount = DEFAULT_API_INSTANCE_COUNT): {
  global: number;
  tenant: number;
  background: number;
} {
  const instances = Math.max(1, Math.floor(instanceCount));
  const global = Math.max(2, Math.floor(POSTGREST_SQL_BUDGET / instances));
  return {
    global,
    tenant: Math.max(1, Math.floor(global / 2)),
    background: Math.min(2, Math.max(1, Math.floor(global / 4))),
  };
}

const ADMISSION = resilienceAdmissionLimits(
  Number.parseInt(String(process.env.RESILIENCE_API_INSTANCE_COUNT ?? '1'), 10) || 1,
);
export const GLOBAL_IN_FLIGHT_LIMIT = ADMISSION.global;
export const TENANT_IN_FLIGHT_LIMIT = ADMISSION.tenant;
export const BACKGROUND_IN_FLIGHT_LIMIT = ADMISSION.background;
export const QUEUE_LIMIT = 8;
export const QUEUE_WAIT_MS = 1_000;

export const CIRCUIT_FAILURE_THRESHOLD = 5;
/** ~15× origin health p95: retry recovery soon without hammering a mute data plane. */
export const CIRCUIT_OPEN_MS = 15_000;
export const CIRCUIT_HALF_OPEN_MAX = 1;

export const DIAGNOSTIC_INTERVAL_MS = 60_000;
export const DIAGNOSTIC_PROBE_DEADLINE_MS = HEALTH_PROBE_DEADLINE_MS;
export const OWNER_DEGRADATION_ALERT_COOLDOWN_MS = 15 * 60_000;

export const DEADLINE_BY_CLASS: Record<ResilienceDeadlineClass, number> = {
  auth: AUTH_HTTP_DEADLINE_MS,
  health_probe: HEALTH_PROBE_DEADLINE_MS,
  interactive_get: INTERACTIVE_GET_DEADLINE_MS,
  command: COMMAND_DEADLINE_MS,
  background: BACKGROUND_DEADLINE_MS,
  document: DOCUMENT_DEADLINE_MS,
};

export function deadlineClassForRequest(input: {
  method: string;
  path: string;
}): ResilienceDeadlineClass {
  const method = String(input.method ?? 'GET').toUpperCase();
  const path = String(input.path ?? '').split('?')[0] ?? '';
  if (path === '/api/v1/health' || path === '/api/v1/ready' || path === '/api/v1/live') {
    return 'health_probe';
  }
  if (path.includes('/auth/') && (path.includes('/login') || path.includes('/session') || path.endsWith('/me'))) {
    return method === 'GET' ? 'auth' : 'command';
  }
  if (path.includes('/internal/') || path.includes('/work-engine/internal')) return 'background';
  if (path.includes('/documents') && method !== 'GET') return 'document';
  if (method === 'GET' || method === 'HEAD') return 'interactive_get';
  return 'command';
}

export function deadlineMsForClass(klass: ResilienceDeadlineClass): number {
  return DEADLINE_BY_CLASS[klass];
}

export function deadlineMsForUrl(url: string, requestClass: ResilienceDeadlineClass): number {
  const value = String(url ?? '');
  if (/\/auth\/v1\//i.test(value)) return AUTH_HTTP_DEADLINE_MS;
  if (requestClass === 'health_probe') return HEALTH_PROBE_DEADLINE_MS;
  return deadlineMsForClass(requestClass);
}

export function isFinancialCommandPath(method: string, path: string): boolean {
  const m = String(method ?? '').toUpperCase();
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return false;
  const value = String(path ?? '');
  return /\/(fees|payroll|income|accounting-base|payments|billing)\b/i.test(value);
}

export function jitteredBackoffMs(attempt: number, baseMs = 400, capMs = 8_000): number {
  const exp = Math.min(capMs, baseMs * 2 ** Math.max(0, attempt));
  const jitter = Math.floor(Math.random() * Math.max(1, Math.floor(exp * 0.2)));
  return Math.min(capMs, exp - Math.floor(exp * 0.1) + jitter);
}
