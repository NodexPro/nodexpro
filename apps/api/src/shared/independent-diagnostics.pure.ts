import { metricOrUnavailable, unavailableMetric } from './resilience-circuit.pure.js';

export type ProbeStatus = 'ok' | 'degraded' | 'down' | 'unavailable';

export type ComponentProbe = {
  name: 'web' | 'api' | 'postgres' | 'auth' | 'storage' | 'scheduler' | 'workers' | 'backup_engine';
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
  storage: ComponentProbe;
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
  circuit_lanes: Record<
    string,
    { state: string; failures: number }
  >;
};

export function componentProbe(
  name: ComponentProbe['name'],
  input: {
    ok?: boolean | null;
    latencyMs?: number | null;
    detail?: string | null;
    skipped?: boolean;
    status?: ProbeStatus;
  },
): ComponentProbe {
  if (input.skipped) {
    return { name, status: 'unavailable', latency_ms: unavailableMetric(), detail: 'unavailable' };
  }
  if (input.status) {
    return {
      name,
      status: input.status,
      latency_ms: metricOrUnavailable(input.latencyMs),
      detail: input.detail?.trim() || input.status,
    };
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

export function diagnosticDatabasePingPlan(circuitState: string): {
  ping: boolean;
  ok: boolean | null;
  skipped: boolean;
} {
  if (circuitState === 'closed') return { ping: true, ok: null, skipped: false };
  if (circuitState === 'open') return { ping: false, ok: false, skipped: false };
  return { ping: false, ok: null, skipped: true };
}

export function ownerInternalDownReasons(input: {
  postgres: ProbeStatus;
  auth: ProbeStatus;
  api?: ProbeStatus;
  storage?: ProbeStatus;
  scheduler?: ProbeStatus;
  workers?: ProbeStatus;
  backup_engine?: ProbeStatus;
}): string[] {
  const reasons: string[] = [];
  if (input.postgres === 'down') reasons.push('postgres');
  if (input.auth === 'down') reasons.push('auth');
  if (input.api === 'down') reasons.push('api');
  if (input.storage === 'down') reasons.push('storage');
  if (input.scheduler === 'down') reasons.push('scheduler');
  if (input.workers === 'down') reasons.push('workers');
  if (input.backup_engine === 'down') reasons.push('backup_engine');
  return reasons;
}

export function classifyStorageGateway(status: number | null): {
  status: ProbeStatus;
  detail: string;
} {
  if (status == null || status === 0) return { status: 'down', detail: 'gateway_unreachable' };
  if (status >= 200 && status < 300) return { status: 'ok', detail: 'ok' };
  if (status >= 500) return { status: 'down', detail: `gateway_${status}` };
  return { status: 'degraded', detail: `gateway_${status}` };
}

export function heartbeatActivity(input: {
  at: number | null;
  ok: boolean | null;
  staleMs: number;
  now: number;
}): { skipped: true } | { ok: boolean; latencyMs: number; detail: string } {
  if (input.at == null || input.ok == null) return { skipped: true };
  if (input.now - input.at > input.staleMs) {
    return { ok: false, latencyMs: input.now - input.at, detail: 'stale' };
  }
  return { ok: input.ok, latencyMs: input.now - input.at, detail: input.ok ? 'ok' : 'down' };
}

export function recoveryAlertReasons(input: {
  kind: 'accident' | 'recovery' | 'digest' | 'none';
  current: string[];
  lastDown: string[];
}): string[] {
  if (input.kind === 'recovery') return input.lastDown.length ? input.lastDown : [];
  return input.current;
}

export function platformHealthFromIndependentProbe(probe: ComponentProbe | null | undefined): {
  status: 'healthy' | 'degraded' | 'critical' | 'not_monitored';
  problem: string | null;
  severity: 'none' | 'warning' | 'critical' | 'info';
} {
  if (!probe || probe.status === 'unavailable') {
    return { status: 'not_monitored', problem: null, severity: 'info' };
  }
  if (probe.status === 'ok') return { status: 'healthy', problem: null, severity: 'none' };
  if (probe.status === 'degraded') {
    return {
      status: 'degraded',
      problem: probe.detail === 'unavailable' ? 'degraded' : String(probe.detail),
      severity: 'warning',
    };
  }
  const detail = String(probe.detail ?? '');
  if (detail === 'probe_timeout' || detail === 'timeout' || detail === 'unreachable') {
    return {
      status: 'degraded',
      problem: 'Probe timeout',
      severity: 'warning',
    };
  }
  return {
    status: 'critical',
    problem: detail === 'stale' ? 'Heartbeat stale' : 'Probe down',
    severity: 'critical',
  };
}

export function shouldAlertOwner(input: {
  postgres: ProbeStatus;
  auth: ProbeStatus;
  api: ProbeStatus;
  web?: ProbeStatus;
  storage?: ProbeStatus;
  scheduler?: ProbeStatus;
  workers?: ProbeStatus;
  backup_engine?: ProbeStatus;
  previousAlertAt: number | null;
  now: number;
  cooldownMs: number;
}): boolean {
  const down =
    input.postgres === 'down' ||
    input.auth === 'down' ||
    input.api === 'down' ||
    input.web === 'down' ||
    input.storage === 'down' ||
    input.scheduler === 'down' ||
    input.workers === 'down' ||
    input.backup_engine === 'down';
  if (!down) return false;
  if (input.previousAlertAt == null) return true;
  return input.now - input.previousAlertAt >= input.cooldownMs;
}

export function sanitizeDiagnosticSample(sample: IndependentDiagnosticSample): IndependentDiagnosticSample {
  return sample;
}
