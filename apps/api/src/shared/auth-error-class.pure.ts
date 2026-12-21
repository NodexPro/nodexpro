/**
 * Auth infrastructure failures must not be reported as 401.
 * 401 remains revoked / invalid / inactive. 503 is temporary unavailability.
 */

export type AuthGetUserClass = 'invalid' | 'unavailable';

export type AuthGetUserErrorShape = {
  message?: unknown;
  status?: unknown;
  name?: unknown;
  code?: unknown;
} | null | undefined;

function asStatus(error: AuthGetUserErrorShape): number | null {
  if (!error || typeof error !== 'object') return null;
  const status = error.status;
  if (typeof status === 'number' && Number.isFinite(status)) return status;
  return null;
}

function asText(error: AuthGetUserErrorShape): string {
  if (!error || typeof error !== 'object') return '';
  return `${String(error.name ?? '')} ${String(error.message ?? '')} ${String(error.code ?? '')}`.toLowerCase();
}

export function classifyAuthGetUserFailure(error: AuthGetUserErrorShape, user: unknown): AuthGetUserClass {
  if (user) return 'invalid';
  const status = asStatus(error);
  if (status === 401 || status === 403) return 'invalid';
  if (status === 429 || status === 408 || (status != null && status >= 500)) return 'unavailable';
  const text = asText(error);
  if (
    /timeout|abort|econnreset|enotfound|econnrefused|fetch failed|network|503|502|504|circuit|deadline|unavailable/.test(
      text,
    )
  ) {
    return 'unavailable';
  }
  if (!error) return 'invalid';
  if (status === 400 && /invalid.*(jwt|token|session)/.test(text)) return 'invalid';
  if (/invalid.*(jwt|token|session)|expired|not authenticated/.test(text)) return 'invalid';
  // Unknown Auth error: fail closed as unavailable so the SPA does not logout.
  return 'unavailable';
}

export function classifyUserLookupError(error: { message?: unknown; code?: unknown } | null | undefined): AuthGetUserClass {
  if (!error) return 'invalid';
  const code = String(error.code ?? '');
  if (code === 'PGRST116') return 'invalid';
  const text = `${code} ${String(error.message ?? '')}`.toLowerCase();
  if (/pgrst116|0 rows|contains 0 rows/.test(text)) return 'invalid';
  return 'unavailable';
}

export function classifyMfaFactsAvailability(listed: unknown, lookupFailed: boolean): 'known' | 'unavailable' {
  if (lookupFailed) return 'unavailable';
  if (listed == null) return 'unavailable';
  return 'known';
}

export type SecurityFactsFailureClass = 'permission' | 'circuit_open' | 'unavailable';

/** Maps security-facts throws. Permission stays fail-closed. Circuit is not a facts RPC miss. */
export function classifySecurityFactsFailure(error: unknown): SecurityFactsFailureClass {
  if (!error || typeof error !== 'object') return 'unavailable';
  const row = error as { name?: unknown; code?: unknown; message?: unknown };
  const name = String(row.name ?? '');
  const code = String(row.code ?? '');
  const text = `${name} ${code} ${String(row.message ?? '')}`;
  if (name === 'CircuitOpenError' || code === 'CIRCUIT_OPEN' || /dependency circuit is open/i.test(text)) {
    return 'circuit_open';
  }
  if (/permission|denied|42501/i.test(text)) return 'permission';
  return 'unavailable';
}
