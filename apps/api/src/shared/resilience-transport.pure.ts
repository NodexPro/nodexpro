/**
 * Classifies Render→Supabase transport failures for the circuit.
 * Does not treat CircuitOpenError, user abort, validation, or business errors as dependency loss.
 */

const TRANSPORT_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EAI_AGAIN',
  'ENOTFOUND',
  'EPIPE',
  'ECONNABORTED',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_CONNECT',
  'UND_ERR_DESTROYED',
  'CERT_HAS_EXPIRED',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'EPROTO',
  'ERR_SSL_WRONG_VERSION_NUMBER',
]);

export type ResilienceFailureClass =
  | 'pool_acquisition_timeout'
  | 'statement_timeout'
  | 'lock_timeout'
  | 'network_failure'
  | 'http_deadline'
  | 'circuit_open'
  | 'auth_unavailable'
  | 'security_facts_unavailable'
  | 'queue_timeout'
  | 'bulkhead_rejection'
  | 'http_unavailable'
  | 'user_cancel'
  | 'unknown';

type ErrorShape = {
  name?: unknown;
  code?: unknown;
  message?: unknown;
  cause?: unknown;
  errno?: unknown;
  errors?: unknown;
};

function asRecord(value: unknown): ErrorShape | null {
  if (!value || typeof value !== 'object') return null;
  return value as ErrorShape;
}

function codeOf(row: ErrorShape): string {
  const raw = row.code ?? row.errno;
  return raw == null ? '' : String(raw);
}

function nameOf(row: ErrorShape): string {
  return row.name == null ? '' : String(row.name);
}

function messageOf(row: ErrorShape): string {
  return row.message == null ? '' : String(row.message);
}

export function isLocalCircuitOpenErrorShape(error: unknown): boolean {
  const row = asRecord(error);
  if (!row) return false;
  return nameOf(row) === 'CircuitOpenError' || codeOf(row) === 'CIRCUIT_OPEN';
}

export function isUserCancellation(error: unknown): boolean {
  const row = asRecord(error);
  if (!row) return false;
  if (nameOf(row) === 'TimeoutError' || codeOf(row) === 'DEADLINE_EXCEEDED') return false;
  return nameOf(row) === 'AbortError' || codeOf(row) === 'ABORT_ERR' || codeOf(row) === '20';
}

function nodeHasTransportCode(row: ErrorShape): boolean {
  const code = codeOf(row);
  if (TRANSPORT_CODES.has(code)) return true;
  const text = `${code} ${nameOf(row)} ${messageOf(row)}`;
  if (/UND_ERR_(SOCKET|CONNECT_TIMEOUT|HEADERS_TIMEOUT|BODY_TIMEOUT|CONNECT|DESTROYED)/.test(text)) {
    return true;
  }
  return false;
}

function walkTransport(error: unknown, depth: number): boolean {
  if (depth > 6 || error == null) return false;
  const row = asRecord(error);
  if (!row) return false;
  if (isLocalCircuitOpenErrorShape(row)) return false;
  if (nameOf(row) === 'TimeoutError' || codeOf(row) === 'DEADLINE_EXCEEDED') return true;
  if (nodeHasTransportCode(row)) return true;
  const msg = messageOf(row).toLowerCase();
  if (
    /socket hang up|other side closed|econnrefused|econnreset|etimedout|enotfound|eai_again|connect timeout|tls|cert/.test(
      msg,
    )
  ) {
    return true;
  }
  if (walkTransport(row.cause, depth + 1)) return true;
  if (Array.isArray(row.errors)) {
    for (const nested of row.errors) {
      if (walkTransport(nested, depth + 1)) return true;
    }
  }
  return false;
}

/** True only for a real Render↔Supabase transport / deadline miss. */
export function isDependencyTransportFailure(error: unknown): boolean {
  if (isLocalCircuitOpenErrorShape(error)) return false;
  if (isUserCancellation(error)) return false;
  return walkTransport(error, 0);
}

export function classifyResilienceFailure(error: unknown): ResilienceFailureClass {
  if (isUserCancellation(error)) return 'user_cancel';
  if (isLocalCircuitOpenErrorShape(error)) return 'circuit_open';
  const row = asRecord(error);
  const code = row ? codeOf(row) : '';
  const name = row ? nameOf(row) : '';
  const text = `${code} ${name} ${row ? messageOf(row) : ''}`.toLowerCase();
  if (code === 'AUTH_UNAVAILABLE' || /auth_unavailable/.test(text)) return 'auth_unavailable';
  if (code === 'SECURITY_FACTS_UNAVAILABLE' || /security facts/.test(text)) {
    return 'security_facts_unavailable';
  }
  if (code === 'TOO_MANY_REQUESTS' || /bulkhead/.test(text)) return 'bulkhead_rejection';
  if (/queue_timeout|queue timeout/.test(text)) return 'queue_timeout';
  if (/57014|statement timeout|canceling statement due to statement timeout/.test(text)) {
    return 'statement_timeout';
  }
  if (/55p03|lock timeout|canceling statement due to lock timeout/.test(text)) return 'lock_timeout';
  if (
    /53300|remaining connection slots|too many clients|timeout acquiring|connection pool/.test(text)
  ) {
    return 'pool_acquisition_timeout';
  }
  if (name === 'TimeoutError' || code === 'DEADLINE_EXCEEDED' || /deadline exceeded/.test(text)) {
    return 'http_deadline';
  }
  if (isDependencyTransportFailure(error)) return 'network_failure';
  if (/503|502|504|unavailable/.test(text)) return 'http_unavailable';
  return 'unknown';
}
