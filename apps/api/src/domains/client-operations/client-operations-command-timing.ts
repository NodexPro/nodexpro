/**
 * Safe Client Operations duration logs.
 * No PII, document names, file contents, or row payloads.
 */

import { getRequestTimingSnapshot } from '../../shared/request-timing.js';

export function logClientOperationsTiming(input: {
  event: string;
  command?: string | null;
  duration_ms: number;
  stage_timings?: Record<string, number> | null;
  organization_id?: string | null;
  result?: 'success' | 'failure';
  http_status?: number | null;
}): void {
  const db = getRequestTimingSnapshot();
  console.info('[client-operations-timing]', {
    event: input.event,
    command: input.command ?? null,
    duration_ms: input.duration_ms,
    stage_timings: input.stage_timings ?? null,
    organization_id: input.organization_id ?? null,
    result: input.result ?? 'success',
    http_status: input.http_status ?? null,
    db_calls: db?.calls ?? null,
    db_sum_ms: db ? Math.round(db.sum_ms) : null,
    db_max_ms: db ? Math.round(db.max_ms) : null,
    db_elapsed_ms: db ? Math.round(db.elapsed_ms) : null,
    db_rpc_calls: db?.rpc_calls ?? null,
    db_postgrest_calls: db?.postgrest_calls ?? null,
    db_auth_calls: db?.auth_calls ?? null,
    db_storage_calls: db?.storage_calls ?? null,
    db_sql_ms: db?.sql_ms == null ? null : Math.round(db.sql_ms),
    db_waves: db?.waves ?? null,
  });
}

export function clientOperationsStageTimer(): {
  mark: (name: string) => void;
  timings: () => Record<string, number>;
  elapsedMs: () => number;
} {
  const started = Date.now();
  const last = { ms: started };
  const stage_timings: Record<string, number> = {};
  return {
    mark(name: string) {
      const now = Date.now();
      stage_timings[name] = now - last.ms;
      last.ms = now;
    },
    timings() {
      return { ...stage_timings, total_ms: Date.now() - started };
    },
    elapsedMs() {
      return Date.now() - started;
    },
  };
}

export async function runCommandThenRefreshedCase<TWrite, T>(input: {
  event: string;
  command?: string | null;
  organizationId?: string | null;
  write: () => Promise<TWrite>;
  refresh: (written: TWrite) => Promise<T>;
}): Promise<T> {
  const timer = clientOperationsStageTimer();
  try {
    const written = await input.write();
    timer.mark('named_command');
    const out = await input.refresh(written);
    timer.mark('refreshed_aggregate');
    logClientOperationsTiming({
      event: input.event,
      command: input.command,
      duration_ms: timer.elapsedMs(),
      stage_timings: timer.timings(),
      organization_id: input.organizationId ?? null,
      result: 'success',
      http_status: 200,
    });
    return out;
  } catch (err) {
    logClientOperationsTiming({
      event: input.event,
      command: input.command,
      duration_ms: timer.elapsedMs(),
      stage_timings: timer.timings(),
      organization_id: input.organizationId ?? null,
      result: 'failure',
      http_status:
        (err as { statusCode?: number; status?: number } | undefined)?.statusCode ??
        (err as { status?: number } | undefined)?.status ??
        500,
    });
    throw err;
  }
}
