export function refreshSessionMatchesCaller(input: {
  refreshedAuthUserId?: string | null;
  callerAuthUserId?: string | null;
  callerStatus?: string | null;
}): boolean {
  const refreshed = String(input.refreshedAuthUserId ?? '');
  const caller = String(input.callerAuthUserId ?? '');
  return Boolean(refreshed) && refreshed === caller && input.callerStatus === 'active';
}

/** Drive restore_session: GoTrue already bound the refresh token to one user. */
export function refreshTokenHolderIsActive(status?: string | null): boolean {
  return String(status ?? '').trim().toLowerCase() === 'active';
}
