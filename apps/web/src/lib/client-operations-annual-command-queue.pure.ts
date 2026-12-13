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
