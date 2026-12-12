export const BACKUP_AUTO_ATTEMPTS_MAX = 3;
export const BACKUP_CLAIM_STALE_MS = 4 * 60 * 60 * 1000;
export const BACKUP_DAILY_AT = '02:30';
export const BACKUP_DAILY_TIMEZONE = 'Asia/Jerusalem';
/** Render Cron is UTC. 00:30 UTC = 02:30 IST (winter) and 03:30 IDT (summer). One automatic dump per day. */
export const BACKUP_CRON_SCHEDULE = '30 0 * * *';

export function parseDailyAt(value) {
  const raw = String(value ?? '').trim();
  const match = raw.match(/^([01]\d|2[0-3]):([0-5]\d)/);
  if (!match) return null;
  return `${match[1]}:${match[2]}`;
}

export function isDailyWindowOpen(input) {
  const dailyAt = parseDailyAt(input.dailyAt) ?? BACKUP_DAILY_AT;
  const [hour, minute] = dailyAt.split(':').map((part) => Number(part));
  const now = input.now instanceof Date ? input.now : new Date(input.now);
  const offsetMin = Number(input.timezoneOffsetMinutes ?? 120);
  const localMs = now.getTime() + offsetMin * 60_000;
  const local = new Date(localMs);
  const windowStart = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), hour, minute, 0, 0);
  return localMs >= windowStart;
}

export function isBackupMissed(input) {
  const maxAgeMs = Number(input.maxAgeMs ?? 36 * 60 * 60 * 1000);
  const now = input.now instanceof Date ? input.now.getTime() : Number(input.now);
  if (!input.lastCompleteAt) return false;
  const last = Date.parse(input.lastCompleteAt);
  if (!Number.isFinite(last)) return false;
  return now - last > maxAgeMs;
}

export function decideRenderCronTrigger(input) {
  if (input.activeRun) return 'queue_only';
  if (input.wantImmediate) return 'trigger';
  return 'queue_only';
}

export function isAutomaticBackupRun(row) {
  if (String(row?.error_text ?? '') === 'MISSED_BACKUP_WINDOW') return false;
  const trigger = String(row?.trigger ?? '');
  if (trigger === 'manual' || trigger === 'notice') return false;
  if (trigger === 'automatic') return true;
  return !row?.job_id;
}

export function decideAutomaticBackupCycle(input) {
  const max = BACKUP_AUTO_ATTEMPTS_MAX;
  const finished = (input.autoRunsToday ?? []).filter((row) => ['COMPLETE', 'PARTIAL', 'FAILED'].includes(String(row.status)));
  const jobAttempt = Number(input.autoJob?.attempt ?? 0);
  const attempts = Math.max(finished.length, jobAttempt, 0);
  if (finished.length > 0) {
    return { action: 'skip', reason: 'cycle_closed', attempt: finished.length, cycle_closed: true, notify_exhausted: false };
  }
  if (input.pendingManualCreate) {
    return { action: 'skip', reason: 'manual_pending', attempt: attempts, cycle_closed: false, notify_exhausted: false };
  }
  const job = input.autoJob;
  if (job?.status === 'queued') {
    return { action: 'claim_existing', reason: 'queued', attempt: Math.max(jobAttempt, 1), cycle_closed: false, notify_exhausted: false };
  }
  if (job?.status === 'claimed') {
    const claimedAt = Date.parse(String(job.claimed_at ?? ''));
    const nowMs = input.now instanceof Date ? input.now.getTime() : Number(input.now ?? Date.now());
    const staleNow = Number.isFinite(claimedAt) && nowMs - claimedAt > (input.staleMs ?? BACKUP_CLAIM_STALE_MS);
    if (!staleNow) {
      return { action: 'skip', reason: 'running', attempt: Math.max(jobAttempt, 1), cycle_closed: false, notify_exhausted: false };
    }
    const nextAttempt = Math.max(jobAttempt, 1) + 1;
    if (nextAttempt > max) {
      return { action: 'skip', reason: 'attempts_exhausted', attempt: max, cycle_closed: true, notify_exhausted: true };
    }
    return { action: 'requeue', reason: 'stale_claimed', attempt: nextAttempt, cycle_closed: false, notify_exhausted: false };
  }
  if (job?.status === 'done' || job?.status === 'failed' || job?.status === 'expired') {
    return { action: 'skip', reason: 'cycle_closed', attempt: Math.max(attempts, 1), cycle_closed: true, notify_exhausted: false };
  }
  if (attempts >= max) {
    return { action: 'skip', reason: 'attempts_exhausted', attempt: attempts, cycle_closed: true, notify_exhausted: true };
  }
  if (!isDailyWindowOpen(input)) {
    return { action: 'skip', reason: 'window_closed', attempt: attempts, cycle_closed: false, notify_exhausted: false };
  }
  return { action: 'enqueue', reason: 'daily_due', attempt: 1, cycle_closed: false, notify_exhausted: false };
}
