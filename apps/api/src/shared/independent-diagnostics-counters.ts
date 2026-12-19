let lastCommandDbCalls: number | null = null;
let authFailureCount = 0;
let refreshFailureCount = 0;
let schedulerLastAt: number | null = null;
let schedulerLastOk: boolean | null = null;
let workerLastAt: number | null = null;
let workerLastOk: boolean | null = null;
let backupLastAt: number | null = null;
let backupLastOk: boolean | null = null;

export function noteCommandDbCalls(count: number): void {
  if (Number.isFinite(count) && count >= 0) lastCommandDbCalls = count;
}

export function noteAuthFailure(): void {
  authFailureCount += 1;
}

export function noteRefreshFailure(): void {
  refreshFailureCount += 1;
}

export function noteSchedulerActivity(ok: boolean): void {
  schedulerLastAt = Date.now();
  schedulerLastOk = ok;
}

export function noteWorkerActivity(ok: boolean): void {
  workerLastAt = Date.now();
  workerLastOk = ok;
}

export function noteBackupActivity(ok: boolean): void {
  backupLastAt = Date.now();
  backupLastOk = ok;
}

export function readDiagnosticCounters(): {
  lastCommandDbCalls: number | null;
  authFailureCount: number;
  refreshFailureCount: number;
  schedulerLastAt: number | null;
  schedulerLastOk: boolean | null;
  workerLastAt: number | null;
  workerLastOk: boolean | null;
  backupLastAt: number | null;
  backupLastOk: boolean | null;
} {
  return {
    lastCommandDbCalls,
    authFailureCount,
    refreshFailureCount,
    schedulerLastAt,
    schedulerLastOk,
    workerLastAt,
    workerLastOk,
    backupLastAt,
    backupLastOk,
  };
}
