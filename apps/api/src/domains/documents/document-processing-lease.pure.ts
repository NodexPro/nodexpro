/** Fencing lease: a stale worker must not finish a job another worker already claimed. */

export function leaseOwnershipHeld(input: {
  callerLease: string | null | undefined;
  rowLease: string | null | undefined;
}): boolean {
  const caller = String(input.callerLease ?? '').trim();
  const row = String(input.rowLease ?? '').trim();
  return Boolean(caller) && caller === row;
}

export function terminalAttemptsReached(attempts: number, maxAttempts: number): boolean {
  return Number(attempts) >= Number(maxAttempts);
}
