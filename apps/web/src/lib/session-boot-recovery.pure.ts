/**
 * Session bootstrap recovery. Does not decide rights, MFA, or membership.
 * Temporary unavailability must not logout. Financial commands are out of scope.
 */

const RETRYABLE_SESSION_CODES = new Set([
  'SECURITY_FACTS_UNAVAILABLE',
  'AUTH_UNAVAILABLE',
  'CIRCUIT_OPEN',
  'USER_LOOKUP_UNAVAILABLE',
  'MFA_FACTS_UNAVAILABLE',
  'RATE_LIMIT_UNAVAILABLE',
  'TOO_MANY_REQUESTS',
]);

export const SESSION_BOOT_RETRY_BASE_MS = 1_000;
/** After several failures the local exponential interval sits in the 30–60s band. */
export const SESSION_BOOT_RETRY_CAP_MS = 45_000;
export const SESSION_BOOT_RETRY_MAX = 10;
/** setTimeout overflow is ~24.8 days; keep well below signed 32-bit ms. */
export const SESSION_BOOT_TIMER_MAX_MS = 2_147_000_000;
/** Reject values that overflow Number. Valid server Retry-After is kept in full. */
export const SESSION_BOOT_RETRY_AFTER_MAX_SECONDS = Math.floor(Number.MAX_SAFE_INTEGER / 1_000);

export function isRetryableSessionBootFailure(error: unknown): boolean {
  if (!error || typeof error !== 'object') return true;
  const status =
    'status' in error && typeof (error as { status: unknown }).status === 'number'
      ? (error as { status: number }).status
      : undefined;
  const code =
    'code' in error && typeof (error as { code: unknown }).code === 'string'
      ? (error as { code: string }).code
      : undefined;
  if (code && RETRYABLE_SESSION_CODES.has(code)) return true;
  if (status === 503 || status === 504 || status === 429) return true;
  if (status === 401 || status === 403) return false;
  return status == null || status >= 500;
}

export function parseRetryAfterValue(raw: unknown, now = Date.now()): number | undefined {
  if (raw == null) return undefined;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return undefined;
    return Math.min(SESSION_BOOT_RETRY_AFTER_MAX_SECONDS, Math.floor(raw));
  }
  const text = String(raw).trim();
  if (!text) return undefined;
  if (/^\d+(\.\d+)?$/.test(text)) {
    const n = Number(text);
    if (!Number.isFinite(n) || n <= 0) return undefined;
    return Math.min(SESSION_BOOT_RETRY_AFTER_MAX_SECONDS, Math.floor(n));
  }
  const parsed = Date.parse(text);
  if (!Number.isFinite(parsed)) return undefined;
  const seconds = Math.ceil((parsed - now) / 1000);
  if (seconds <= 0) return undefined;
  return Math.min(SESSION_BOOT_RETRY_AFTER_MAX_SECONDS, seconds);
}

export function retryAfterSecondsFromSources(input: {
  jsonRetryAfter?: unknown;
  headerRetryAfter?: unknown;
  now?: number;
}): number | undefined {
  const now = input.now ?? Date.now();
  const json = parseRetryAfterValue(input.jsonRetryAfter, now);
  const header = parseRetryAfterValue(input.headerRetryAfter, now);
  if (json == null) return header;
  if (header == null) return json;
  return Math.max(json, header);
}

export function retryAfterSecondsFromSessionError(error: unknown, now = Date.now()): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const row = error as {
    details?: { retry_after?: unknown; retryAfter?: unknown };
    retry_after?: unknown;
    headers?: { get?: (name: string) => string | null } | Record<string, unknown>;
  };
  const header =
    row.headers && typeof row.headers.get === 'function'
      ? row.headers.get('Retry-After') ?? row.headers.get('retry-after')
      : row.headers && typeof row.headers === 'object'
        ? (row.headers as Record<string, unknown>)['Retry-After'] ??
          (row.headers as Record<string, unknown>)['retry-after']
        : undefined;
  return retryAfterSecondsFromSources({
    jsonRetryAfter: row.details?.retry_after ?? row.details?.retryAfter ?? row.retry_after,
    headerRetryAfter: header,
    now,
  });
}

export function sessionBootRetryDelayMs(
  attempt: number,
  retryAfterSeconds?: number,
  random = Math.random(),
): number {
  const exp = Math.min(SESSION_BOOT_RETRY_MAX, Math.max(0, Math.floor(attempt)));
  const base = Math.min(SESSION_BOOT_RETRY_CAP_MS, SESSION_BOOT_RETRY_BASE_MS * 2 ** exp);
  const jitter = Math.floor(base * 0.3 * Math.min(1, Math.max(0, random)));
  const exponential = Math.min(SESSION_BOOT_RETRY_CAP_MS + jitter, base + jitter);
  const retryAfterMs =
    retryAfterSeconds != null && retryAfterSeconds > 0 ? retryAfterSeconds * 1_000 : 0;
  const delay = Math.max(exponential, retryAfterMs);
  return Math.min(SESSION_BOOT_TIMER_MAX_MS, delay);
}

export function sessionBootNotBeforeMs(input: {
  now: number;
  delayMs: number;
  retryAfterSeconds?: number;
}): number {
  const retryAfterMs =
    input.retryAfterSeconds != null && input.retryAfterSeconds > 0
      ? input.retryAfterSeconds * 1_000
      : 0;
  return input.now + Math.max(input.delayMs, retryAfterMs);
}

export type SessionAutoRetryEvent =
  | 'retryable_failure'
  | 'final_access_denied'
  | 'success'
  | 'logout'
  | 'identity_change';

export function nextSessionAutoRetryAllowed(event: SessionAutoRetryEvent): boolean {
  return event === 'retryable_failure';
}

export function shouldContinueSessionBootRetry(attempt: number): boolean {
  return Number.isFinite(attempt) && attempt >= 0;
}

export function shouldPauseSessionBootRetry(input: {
  hidden?: boolean;
  online?: boolean;
}): boolean {
  if (input.hidden === true) return true;
  if (input.online === false) return true;
  return false;
}

export type SessionBootAttemptDecision =
  | { action: 'skip' }
  | { action: 'wait' }
  | { action: 'schedule'; delayMs: number }
  | { action: 'run' };

export function decideSessionBootAttempt(input: {
  hidden?: boolean;
  online?: boolean;
  inFlight: boolean;
  timerPending: boolean;
  notBeforeMs: number;
  now: number;
  retryAllowed?: boolean;
}): SessionBootAttemptDecision {
  if (input.retryAllowed === false) return { action: 'skip' };
  if (input.inFlight) return { action: 'skip' };
  if (shouldPauseSessionBootRetry({ hidden: input.hidden, online: input.online })) {
    return { action: 'wait' };
  }
  const remaining = Math.max(0, Math.floor(input.notBeforeMs - input.now));
  if (remaining > 0) {
    if (input.timerPending) return { action: 'skip' };
    return { action: 'schedule', delayMs: Math.min(SESSION_BOOT_TIMER_MAX_MS, remaining) };
  }
  return { action: 'run' };
}

/**
 * One wake after visibility/online. Skip if a fetch or timer is already running
 * so reconnect does not start a second recovery loop.
 */
export function coalesceSessionBootWake(input: {
  inFlight: boolean;
  timerPending: boolean;
  paused: boolean;
}): 'skip' | 'wait' | 'run' {
  if (input.inFlight || input.timerPending) return 'skip';
  if (input.paused) return 'wait';
  return 'run';
}
