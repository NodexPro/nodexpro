import { toAbortSignalTimeoutMs } from './fetch-deadline.pure.js';
import { AUTH_HTTP_DEADLINE_MS, deadlineMsForUrl, type ResilienceDeadlineClass } from './resilience-deadlines.pure.js';

export { ABORT_SIGNAL_TIMEOUT_MAX_MS, toAbortSignalTimeoutMs } from './fetch-deadline.pure.js';

export class DeadlineExceededError extends Error {
  readonly code = 'DEADLINE_EXCEEDED';
  constructor(ms: number, url = '') {
    super(`Deadline exceeded after ${ms}ms${url ? ` (${url})` : ''}`);
    this.name = 'TimeoutError';
  }
}

export class CircuitOpenError extends Error {
  readonly code = 'CIRCUIT_OPEN';
  constructor() {
    super('Dependency circuit is open');
    this.name = 'CircuitOpenError';
  }
}

export function isLocalCircuitOpenError(error: unknown): boolean {
  if (error instanceof CircuitOpenError) return true;
  if (!error || typeof error !== 'object') return false;
  const row = error as { name?: string; code?: string };
  return row.name === 'CircuitOpenError' || row.code === 'CIRCUIT_OPEN';
}

export function mergeAbortSignals(signals: Array<AbortSignal | undefined | null>): AbortSignal {
  const live = signals.filter((signal): signal is AbortSignal => Boolean(signal));
  if (live.length === 0) {
    const controller = new AbortController();
    return controller.signal;
  }
  const anyFn = (AbortSignal as unknown as { any?: (input: AbortSignal[]) => AbortSignal }).any;
  if (typeof anyFn === 'function') return anyFn(live);
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  for (const signal of live) {
    if (signal.aborted) {
      controller.abort();
      return controller.signal;
    }
    signal.addEventListener('abort', onAbort, { once: true });
  }
  return controller.signal;
}

export async function fetchWithDeadline(
  input: Parameters<typeof fetch>[0],
  init: RequestInit | undefined,
  deadlineMs: number,
): Promise<Response> {
  const url =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.toString()
        : String((input as { url?: string }).url ?? '');
  const timeoutMs = toAbortSignalTimeoutMs(deadlineMs);
  if (timeoutMs == null) {
    throw new DeadlineExceededError(
      typeof deadlineMs === 'number' && Number.isFinite(deadlineMs) ? deadlineMs : 0,
      url,
    );
  }
  const timeout =
    typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(timeoutMs)
      : null;
  const controller = timeout ? null : new AbortController();
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    return await globalThis.fetch(input, {
      ...init,
      signal: mergeAbortSignals([init?.signal, timeout, controller?.signal]),
    });
  } catch (error) {
    const aborted = timeout?.aborted === true || controller?.signal.aborted === true;
    if (aborted) throw new DeadlineExceededError(deadlineMs, url);
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function authDeadlineMs(): number {
  return AUTH_HTTP_DEADLINE_MS;
}

export function urlDeadlineMs(url: string, requestClass: ResilienceDeadlineClass): number {
  return deadlineMsForUrl(url, requestClass);
}
