/**
 * AbortSignal.timeout requires a 32-bit signed integer delay.
 * Remaining request budget is computed from performance.now() and is fractional.
 */

/** Node / libuv signed 32-bit timer cap. Not a request-budget increase. */
export const ABORT_SIGNAL_TIMEOUT_MAX_MS = 2_147_483_647;

/**
 * Convert remaining wall-clock milliseconds into a delay AbortSignal.timeout accepts.
 * Floors so the original deadline is never extended. Returns null when the wait
 * is already over or the value is not a finite positive duration.
 */
export function toAbortSignalTimeoutMs(ms: unknown): number | null {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return null;
  const integerMs = Math.floor(ms);
  if (integerMs <= 0) return null;
  return integerMs > ABORT_SIGNAL_TIMEOUT_MAX_MS ? ABORT_SIGNAL_TIMEOUT_MAX_MS : integerMs;
}
