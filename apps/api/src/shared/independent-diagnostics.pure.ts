import { metricOrUnavailable, unavailableMetric } from './resilience-circuit.pure.js';

export type ProbeStatus = 'ok' | 'degraded' | 'down' | 'unavailable';

export type ComponentProbe = {
  name: 'web' | 'api' | 'postgres' | 'auth' | 'scheduler' | 'workers' | 'backup_engine';
  status: ProbeStatus;
  latency_ms: number | 'unavailable';
  detail: string | 'unavailable';
};

export type IndependentDiagnosticSample = {
  recorded_at: string;
  web: ComponentProbe;
  api: ComponentProbe;
  postgres: ComponentProbe;
  auth: ComponentProbe;
  in_flight_requests: number | 'unavailable';
  db_calls_last_command: number | 'unavailable';
  auth_failures: number | 'unavailable';
  refresh_failures: number | 'unavailable';
  pg_connections: number | 'unavailable';
  pg_locks: number | 'unavailable';
  pg_wait_events: string | 'unavailable';
  pg_temp_files: number | 'unavailable';
  pg_temp_bytes: number | 'unavailable';
  cpu_pct: number | 'unavailable';
  ram_bytes: number | 'unavailable';
  disk_io: string | 'unavailable';
  event_loop_lag_ms: number | 'unavailable';
  scheduler: ComponentProbe;
  workers: ComponentProbe;
  backup_engine: ComponentProbe;
  circuit_state: string | 'unavailable';
};

export function componentProbe(
  name: ComponentProbe['name'],
  input: { ok?: boolean | null; latencyMs?: number | null; detail?: string | null; skipped?: boolean },
): ComponentProbe {
  if (input.skipped) {
    return { name, status: 'unavailable', latency_ms: unavailableMetric(), detail: 'unavailable' };
  }
  if (input.ok == null) {
    return {
      name,
      status: 'unavailable',
      latency_ms: metricOrUnavailable(input.latencyMs),
      detail: input.detail?.trim() || 'unavailable',
    };
  }
  return {
    name,
    status: input.ok ? 'ok' : 'down',
    latency_ms: metricOrUnavailable(input.latencyMs),
    detail: input.detail?.trim() || (input.ok ? 'ok' : 'down'),
  };
}

export function resolveDiagnosticsWebUrl(env: {
  DIAGNOSTICS_WEB_URL?: string;
  CORS_ALLOWED_ORIGINS?: string;
}): string | null {
  const explicit = String(env.DIAGNOSTICS_WEB_URL ?? '').trim();
  if (explicit) return explicit.replace(/\/$/, '');
  const first = String(env.CORS_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((part) => part.trim())
    .find((part) => /^https?:\/\//i.test(part));
  return first ? first.replace(/\/$/, '') : null;
}

export function ownerInternalDownReasons(input: {
  postgres: ProbeStatus;
  auth: ProbeStatus;
}): string[] {
  const reasons: string[] = [];
  if (input.postgres === 'down') reasons.push('postgres');
  if (input.auth === 'down') reasons.push('auth');
  return reasons;
}

export function shouldAlertOwner(input: {
  postgres: ProbeStatus;
  auth: ProbeStatus;
  api: ProbeStatus;
  web?: ProbeStatus;
  previousAlertAt: number | null;
  now: number;
  cooldownMs: number;
}): boolean {
  const down =
    input.postgres === 'down' ||
    input.auth === 'down' ||
    input.api === 'down' ||
    input.web === 'down';
  if (!down) return false;
  if (input.previousAlertAt == null) return true;
  return input.now - input.previousAlertAt >= input.cooldownMs;
}

export function sanitizeDiagnosticSample(sample: IndependentDiagnosticSample): IndependentDiagnosticSample {
  return sample;
}
