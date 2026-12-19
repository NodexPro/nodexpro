/** Serial in-tab writes so annual expected_version cannot 409 against the same user's next command. */

export function createSerialAsyncQueue(): <T>(fn: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return function enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = tail.then(fn, fn);
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
}

export function shouldSkipUnchangedReceivedToggle(current: boolean, next: boolean): boolean {
  return current === next;
}

export function shouldApplyAnnualCommandCase(input: {
  returnedVersion: number | null;
  currentVersion: number;
}): boolean {
  if (input.returnedVersion == null) return true;
  return input.returnedVersion >= input.currentVersion;
}

export function annualReceivedPeriodKey(input: {
  clientId: string;
  tabKey: string;
  taxYear: number | null;
}): string {
  return `${String(input.clientId ?? '').trim()}:${String(input.tabKey ?? '').trim()}:${input.taxYear ?? ''}`;
}

export function shouldApplyAnnualReturnedCase(input: {
  returnedClientId: string | null | undefined;
  viewedClientId: string;
  returnedVersion: number | null;
  currentVersion: number;
}): boolean {
  const viewed = String(input.viewedClientId ?? '').trim();
  const returned = String(input.returnedClientId ?? '').trim();
  if (!viewed || !returned || viewed !== returned) return false;
  return shouldApplyAnnualCommandCase({
    returnedVersion: input.returnedVersion,
    currentVersion: input.currentVersion,
  });
}

/** 4xx from the named command is a confirmed failure. Network / 5xx / abort stay unknown. */
export function isConfirmedAnnualCommandFailure(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const rec = err as { status?: unknown; code?: unknown; name?: unknown };
  if (rec.name === 'AbortError') return false;
  const status = typeof rec.status === 'number' ? rec.status : 0;
  if (status === 401 || status === 403 || status === 400 || status === 404 || status === 409 || status === 422) {
    return true;
  }
  const code = typeof rec.code === 'string' ? rec.code : '';
  return (
    code === 'FORBIDDEN' ||
    code === 'UNAUTHORIZED' ||
    code === 'CONFLICT' ||
    code === 'BAD_REQUEST' ||
    code === 'VERSION_CONFLICT'
  );
}

export function nextMonotonicAnnualVersion(current: number, incoming: number | null | undefined): number {
  if (incoming == null || !Number.isFinite(incoming)) return current;
  return incoming > current ? incoming : current;
}

export function isAnnualDocumentRowBusy(input: {
  uploadPending?: boolean;
  removePending?: boolean;
}): boolean {
  return Boolean(input.uploadPending || input.removePending);
}
