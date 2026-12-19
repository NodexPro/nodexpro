import { cpuUsage, memoryUsage } from 'node:process';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { config } from '../config.js';
import {
  DIAGNOSTIC_INTERVAL_MS,
  DIAGNOSTIC_PROBE_DEADLINE_MS,
  OWNER_DEGRADATION_ALERT_COOLDOWN_MS,
} from './resilience-deadlines.pure.js';
import { fetchWithDeadline } from './fetch-deadline.js';
import {
  circuitLoadSnapshot,
  isCircuitOpen,
  recordDependencyFailure,
  recordDependencySuccess,
} from './resilience-circuit.service.js';
import {
  classifyStorageGateway,
  componentProbe,
  heartbeatActivity,
  ownerInternalDownReasons,
  recoveryAlertReasons,
  resolveDiagnosticsWebUrl,
  type IndependentDiagnosticSample,
} from './independent-diagnostics.pure.js';
import {
  applyOwnerAlertSendResult,
  decideOwnerAlertTransition,
  planOwnerAlertSend,
  type OwnerAlertKind,
  type OwnerAlertPendingKind,
} from './owner-resilience-alert.pure.js';
import { sendOwnerResilienceAlertEmail } from './owner-resilience-alert.service.js';
import { readDiagnosticCounters } from './independent-diagnostics-counters.js';
import { peekCachedRuntimePgMetrics } from './performance-observability.js';
import { parseDiagnosticsR2Config, putDiagnosticsObject } from './diagnostics-r2.js';

const eventLoop = monitorEventLoopDelay({ resolution: 20 });
eventLoop.enable();

let lastCpu = cpuUsage();
let lastCpuAt = Date.now();
let timer: ReturnType<typeof setInterval> | null = null;
let inFlight = false;
let lastAlertAt: number | null = null;
let lastAlertKind: OwnerAlertKind | null = null;
let pendingUnsentKind: OwnerAlertPendingKind | null = null;
let pendingAttempts = 0;
let previousInternalDown: boolean | null = null;
let lastDownReasons: string[] = [];
let lastSample: IndependentDiagnosticSample | null = null;
let persistWarned = false;

export {
  noteAuthFailure,
  noteBackupActivity,
  noteCommandDbCalls,
  noteRefreshFailure,
  noteSchedulerActivity,
  noteWorkerActivity,
} from './independent-diagnostics-counters.js';

function processCpuPct(): number | null {
  const now = Date.now();
  const usage = cpuUsage(lastCpu);
  const elapsed = Math.max(1, now - lastCpuAt) * 1000;
  lastCpu = cpuUsage();
  lastCpuAt = now;
  const pct = ((usage.user + usage.system) / elapsed) * 100;
  return Number.isFinite(pct) ? Math.round(pct * 10) / 10 : null;
}

async function probeHttp(
  url: string,
  headers: Record<string, string>,
): Promise<{ ok: boolean; status: number; latencyMs: number }> {
  const started = performance.now();
  const response = await fetchWithDeadline(url, { method: 'GET', headers }, DIAGNOSTIC_PROBE_DEADLINE_MS);
  return { ok: response.ok, status: response.status, latencyMs: Math.round(performance.now() - started) };
}

async function persistSample(sample: IndependentDiagnosticSample): Promise<void> {
  const cfg = parseDiagnosticsR2Config(process.env);
  if ('unavailable' in cfg) {
    if (!persistWarned) {
      persistWarned = true;
      console.error('[resilience] diagnostic history unavailable; DIAGNOSTICS_R2_* required', cfg.unavailable);
    }
    return;
  }
  const stamp = sample.recorded_at.replace(/[:.]/g, '-');
  const instance = String(process.env.RENDER_INSTANCE_ID ?? process.env.HOSTNAME ?? 'api').replace(
    /[^a-zA-Z0-9._-]+/g,
    '_',
  );
  await putDiagnosticsObject(cfg, `${stamp}-${instance}.json`, JSON.stringify(sample));
}

async function notifyOwnerEmail(input: {
  kind: Exclude<OwnerAlertKind, 'none'>;
  reasons: string[];
  sample: IndependentDiagnosticSample;
}): Promise<{ sent: boolean }> {
  const details = [
    `postgres=${input.sample.postgres.status}`,
    `auth=${input.sample.auth.status}`,
    `storage=${input.sample.storage.status}`,
    `web=${input.sample.web.status}`,
    `circuit=${input.sample.circuit_state}`,
  ].join('\n');
  const result = await sendOwnerResilienceAlertEmail({
    kind: input.kind,
    reasons: input.reasons,
    recordedAt: input.sample.recorded_at,
    details,
  });
  if (!result.sent) {
    console.error('[resilience] owner email skipped', { skipped: result.skipped, kind: input.kind });
  }
  return { sent: result.sent };
}

export async function collectIndependentDiagnosticSample(opts?: {
  pingDatabase?: () => Promise<{ ok: boolean }>;
}): Promise<IndependentDiagnosticSample> {
  const circuit = circuitLoadSnapshot();
  const cpu = processCpuPct();
  const ram = memoryUsage().rss;
  const loopMs = eventLoop.count > 0 ? eventLoop.mean / 1e6 : null;
  const now = Date.now();
  const activity = (at: number | null, ok: boolean | null, staleMs: number) =>
    heartbeatActivity({ at, ok, staleMs, now });

  const authUrl = `${config.supabaseUrl.replace(/\/$/, '')}/auth/v1/health`;
  const storageUrl = `${config.supabaseUrl.replace(/\/$/, '')}/storage/v1/bucket`;
  const webUrl = resolveDiagnosticsWebUrl(process.env);

  const postgresProbe = (async (): Promise<{ ok: boolean | null; ms: number | null }> => {
    if (isCircuitOpen()) return { ok: false, ms: null };
    if (!opts?.pingDatabase) return { ok: null, ms: null };
    const started = performance.now();
    try {
      const result = await opts.pingDatabase();
      const ms = Math.round(performance.now() - started);
      if (result.ok) recordDependencySuccess();
      else recordDependencyFailure();
      return { ok: result.ok, ms };
    } catch {
      recordDependencyFailure();
      return { ok: false, ms: Math.round(performance.now() - started) };
    }
  })();

  const authProbe = (async (): Promise<{ ok: boolean | null; ms: number | null }> => {
    try {
      const probe = await probeHttp(authUrl, { apikey: config.supabaseAnonKey });
      return { ok: probe.ok, ms: probe.latencyMs };
    } catch {
      return { ok: false, ms: null };
    }
  })();

  const storageProbe = (async (): Promise<{ status: number | null; ms: number | null }> => {
    try {
      const probe = await probeHttp(storageUrl, { apikey: config.supabaseAnonKey });
      return { status: probe.status, ms: probe.latencyMs };
    } catch {
      return { status: 0, ms: null };
    }
  })();

  const webProbe = (async (): Promise<{ ok: boolean | null; ms: number | null }> => {
    if (!webUrl) return { ok: null, ms: null };
    try {
      const probe = await probeHttp(webUrl, {});
      return { ok: probe.ok, ms: probe.latencyMs };
    } catch {
      return { ok: false, ms: null };
    }
  })();

  const [postgres, auth] = await Promise.all([postgresProbe, authProbe]);
  const [storage, web] = await Promise.all([storageProbe, webProbe]);
  const postgresOk = postgres.ok;
  const postgresMs = postgres.ms;
  const authOk = auth.ok;
  const authMs = auth.ms;
  const storageStatus = storage.status;
  const storageMs = storage.ms;
  const storageClassified = classifyStorageGateway(storageStatus);
  const webOk = web.ok;
  const webMs = web.ms;

  const counters = readDiagnosticCounters();
  const pg = peekCachedRuntimePgMetrics();
  const sample: IndependentDiagnosticSample = {
    recorded_at: new Date().toISOString(),
    web: componentProbe('web', {
      ok: webOk,
      latencyMs: webMs,
      detail: webUrl ? (webOk ? 'ok' : 'down') : 'unavailable',
      skipped: !webUrl,
    }),
    api: componentProbe('api', {
      ok: circuit.state !== 'open',
      latencyMs: 0,
      detail: circuit.state === 'open' ? 'circuit_open' : 'process_up',
    }),
    postgres: componentProbe('postgres', {
      ok: postgresOk,
      latencyMs: postgresMs,
      detail: postgresOk == null ? 'unavailable' : postgresOk ? 'ok' : 'down',
      skipped: postgresOk == null && !opts?.pingDatabase,
    }),
    auth: componentProbe('auth', { ok: authOk, latencyMs: authMs, detail: authOk ? 'ok' : 'down' }),
    storage: componentProbe('storage', {
      status: storageClassified.status,
      latencyMs: storageMs,
      detail: storageClassified.detail,
    }),
    in_flight_requests: circuit.global_in_flight,
    db_calls_last_command: counters.lastCommandDbCalls ?? 'unavailable',
    auth_failures: counters.authFailureCount,
    refresh_failures: counters.refreshFailureCount,
    pg_connections: pg.connections ?? 'unavailable',
    pg_locks: pg.locks ?? 'unavailable',
    pg_wait_events: pg.wait_events ?? 'unavailable',
    pg_temp_files: pg.temp_files ?? 'unavailable',
    pg_temp_bytes: pg.temp_bytes ?? 'unavailable',
    cpu_pct: cpu ?? 'unavailable',
    ram_bytes: ram,
    disk_io: 'unavailable',
    event_loop_lag_ms: loopMs == null ? 'unavailable' : Math.round(loopMs * 100) / 100,
    scheduler: componentProbe('scheduler', activity(counters.schedulerLastAt, counters.schedulerLastOk, 45 * 60_000)),
    workers: componentProbe('workers', activity(counters.workerLastAt, counters.workerLastOk, 10 * 60_000)),
    backup_engine: componentProbe(
      'backup_engine',
      activity(counters.backupLastAt, counters.backupLastOk, 36 * 60 * 60_000),
    ),
    circuit_state: circuit.state,
  };
  lastSample = sample;
  return sample;
}

export function getLastIndependentDiagnosticSample(): IndependentDiagnosticSample | null {
  return lastSample;
}

export async function runIndependentDiagnosticTick(pingDatabase?: () => Promise<{ ok: boolean }>): Promise<void> {
  if (inFlight) return;
  inFlight = true;
  try {
    const sample = await collectIndependentDiagnosticSample({ pingDatabase });
    await persistSample(sample).catch((error) => {
      const message = error instanceof Error ? error.message : 'put_failed';
      console.error('[resilience] diagnostic history persist failed', message.replace(/AKIA[A-Z0-9]+|Bearer\s+\S+/g, '[redacted]'));
    });
    const now = Date.now();
    const internalReasons = ownerInternalDownReasons({
      postgres: sample.postgres.status,
      auth: sample.auth.status,
      api: sample.api.status,
      storage: sample.storage.status,
      scheduler: sample.scheduler.status,
      workers: sample.workers.status,
      backup_engine: sample.backup_engine.status,
    });
    const internalDown = internalReasons.length > 0;
    if (internalDown) lastDownReasons = internalReasons;
    const kind = decideOwnerAlertTransition({
      down: internalDown,
      previousDown: previousInternalDown,
      lastKind: lastAlertKind,
      lastAt: lastAlertAt,
      now,
      minIntervalMs: OWNER_DEGRADATION_ALERT_COOLDOWN_MS,
    });
    previousInternalDown = internalDown;
    const plan = planOwnerAlertSend({
      kind,
      pendingKind: pendingUnsentKind,
      pendingAttempts,
    });
    pendingUnsentKind = plan.pendingKind;
    pendingAttempts = plan.pendingAttempts;
    if (plan.toSend) {
      const reasons = recoveryAlertReasons({
        kind: plan.toSend,
        current: internalReasons,
        lastDown: lastDownReasons,
      });
      let sent = false;
      try {
        const result = await notifyOwnerEmail({ kind: plan.toSend, reasons, sample });
        sent = result.sent;
      } catch (error) {
        console.error('[resilience] owner alert failed', error instanceof Error ? error.message : error);
      }
      const next = applyOwnerAlertSendResult({
        pendingKind: pendingUnsentKind,
        pendingAttempts,
        lastKind: lastAlertKind,
        lastAt: lastAlertAt,
        toSend: plan.toSend,
        sent,
        now,
      });
      pendingUnsentKind = next.pendingKind;
      pendingAttempts = next.pendingAttempts;
      lastAlertKind = next.lastKind;
      lastAlertAt = next.lastAt;
    }
  } finally {
    inFlight = false;
  }
}

export function startIndependentDiagnostics(pingDatabase?: () => Promise<{ ok: boolean }>): void {
  if (timer) return;
  void runIndependentDiagnosticTick(pingDatabase);
  timer = setInterval(() => {
    void runIndependentDiagnosticTick(pingDatabase);
  }, DIAGNOSTIC_INTERVAL_MS);
  timer.unref?.();
}

export function stopIndependentDiagnosticsForTests(): void {
  if (timer) clearInterval(timer);
  timer = null;
  inFlight = false;
  lastAlertAt = null;
  lastAlertKind = null;
  pendingUnsentKind = null;
  pendingAttempts = 0;
  previousInternalDown = null;
  lastDownReasons = [];
}
