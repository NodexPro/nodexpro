/**
 * Session-boot hygiene only. Does not decide user status or membership.
 * Backend remains the source of USER_NOT_ACTIVE / 401 on /auth/session.
 */

export function shouldClearLocalAuthSession(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const status =
    'status' in error && typeof (error as { status: unknown }).status === 'number'
      ? (error as { status: number }).status
      : undefined;
  const code =
    'code' in error && typeof (error as { code: unknown }).code === 'string'
      ? (error as { code: string }).code
      : undefined;
  if (code === 'USER_NOT_ACTIVE') return true;
  if (code === 'LOGIN_CHALLENGE_REQUIRED') return false;
  if (
    code === 'AUTH_UNAVAILABLE' ||
    code === 'MFA_FACTS_UNAVAILABLE' ||
    code === 'USER_LOOKUP_UNAVAILABLE' ||
    code === 'SECURITY_FACTS_UNAVAILABLE' ||
    code === 'CIRCUIT_OPEN' ||
    code === 'COMMAND_OUTCOME_UNKNOWN' ||
    code === 'COMMAND_TIMEOUT'
  ) {
    return false;
  }
  if (status === 503 || status === 504 || status === 429) return false;
  return status === 401;
}

export function sessionAccessTokenNeedsRefresh(
  expiresAtSeconds: number | null | undefined,
  nowMs: number,
  skewMs = 15_000,
): boolean {
  if (expiresAtSeconds == null || !Number.isFinite(expiresAtSeconds)) return false;
  return expiresAtSeconds * 1000 <= nowMs + skewMs;
}

export type UnauthorizedRetryDecision = 'retry' | 'clear_auth' | 'propagate' | 'transient_refresh';

/**
 * 401 during a live refresh is retryable once a new session exists.
 * Confirmed expiry / USER_NOT_ACTIVE still clear. MFA challenge is not logout.
 * A thrown refresh (network) is transient — not confirmed unauth.
 */
export function classifyUnauthorizedRetry(input: {
  status: number;
  code?: string | null;
  alreadyRetried: boolean;
  refreshReturnedSession: boolean;
  refreshFailedTransient?: boolean;
}): UnauthorizedRetryDecision {
  if (input.status === 503 || input.status === 504 || input.status === 429) return 'propagate';
  if (
    input.code === 'AUTH_UNAVAILABLE' ||
    input.code === 'MFA_FACTS_UNAVAILABLE' ||
    input.code === 'USER_LOOKUP_UNAVAILABLE' ||
    input.code === 'SECURITY_FACTS_UNAVAILABLE' ||
    input.code === 'CIRCUIT_OPEN' ||
    input.code === 'COMMAND_OUTCOME_UNKNOWN'
  ) {
    return 'propagate';
  }
  if (input.status !== 401) return 'propagate';
  if (input.code === 'LOGIN_CHALLENGE_REQUIRED') return 'propagate';
  if (input.code === 'USER_NOT_ACTIVE') return 'clear_auth';
  if (!input.alreadyRetried && input.refreshReturnedSession) return 'retry';
  if (!input.alreadyRetried && input.refreshFailedTransient) return 'transient_refresh';
  return 'clear_auth';
}

export function isStaleWorkspaceError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as { name?: unknown }).name === 'StaleWorkspaceError');
}

export function isTransientTokenRefreshError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as { name?: unknown }).name === 'TokenRefreshError');
}

export type WorkspaceApplyDecision = 'apply' | 'discard_stale';

export function classifyWorkspaceApplyDecision(input: {
  startedGeneration: number;
  currentGeneration: number;
}): WorkspaceApplyDecision {
  return input.startedGeneration === input.currentGeneration ? 'apply' : 'discard_stale';
}

export function classifyCommandResultApply(input: {
  startedGeneration: number;
  currentGeneration: number;
  commandUserId?: string | null;
  currentUserId?: string | null;
  commandOrganizationId?: string | null;
  currentOrganizationId?: string | null;
}): WorkspaceApplyDecision {
  if (classifyWorkspaceApplyDecision(input) === 'discard_stale') return 'discard_stale';
  const commandUser = String(input.commandUserId ?? '').trim();
  const currentUser = String(input.currentUserId ?? '').trim();
  if (commandUser && currentUser && commandUser !== currentUser) return 'discard_stale';
  const commandOrg = String(input.commandOrganizationId ?? '').trim();
  const currentOrg = String(input.currentOrganizationId ?? '').trim();
  if (commandOrg && currentOrg && commandOrg !== currentOrg) return 'discard_stale';
  return 'apply';
}

export function isFinancialCommandRequest(method: string, path: string): boolean {
  const m = String(method ?? '').toUpperCase();
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return false;
  return /\/(fees|payroll|income|accounting-base|payments|billing)\b/i.test(String(path ?? ''));
}

export function shouldRetryFailedRequest(input: {
  method: string;
  path: string;
  status: number;
  code?: string | null;
  alreadyRetried: boolean;
}): boolean {
  if (input.alreadyRetried) return false;
  if (input.code === 'COMMAND_OUTCOME_UNKNOWN') return false;
  if (isFinancialCommandRequest(input.method, input.path)) return false;
  if (input.status === 401) return true;
  return false;
}
