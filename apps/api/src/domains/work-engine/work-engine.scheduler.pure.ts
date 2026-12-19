/**
 * Work Engine scheduler fairness and hybrid (due-time / daily) predicates.
 * Lease fencing predicate lives in shared/platform-job-lease.pure.ts.
 * No I/O. Time zone for daily catch-up is Asia/Jerusalem (DST-aware).
 */

export const SCHEDULER_TRIGGER_SOURCES = [
  'http_cron',
  'github_actions',
  'aws_eventbridge',
  'manual',
] as const;

export type SchedulerTriggerSource = (typeof SCHEDULER_TRIGGER_SOURCES)[number];

export const SCHEDULER_DAILY_HOUR_JERUSALEM = 3;
/** Action-time claim only. Not a lookahead window. */
export const SCHEDULER_DUE_LOOKAHEAD = '0 seconds';
export const SCHEDULER_JERUSALEM_TZ = 'Asia/Jerusalem';

export type SchedulerRunMode = 'due' | 'daily' | 'auto';

export type SchedulerCursor = {
  last_org: string | null;
  last_daily_jerusalem_date: string | null;
};

export type SchedulerPublicMetrics = {
  scanned: number;
  claimed: number;
  processed: number;
  succeeded: number;
  failed: number;
  no_op: number;
  skipped: boolean;
  pending: number;
  duration_ms: number;
  db_request_count: number | null;
  oldest_due_age_ms: number | null;
};

export function rotateOrgIds(orgIds: string[], cursor: string | null | undefined): string[] {
  if (!orgIds.length || !cursor) return orgIds;
  const idx = orgIds.indexOf(cursor);
  if (idx < 0) return orgIds;
  return [...orgIds.slice(idx + 1), ...orgIds.slice(0, idx + 1)];
}

export function schedulerTriggerFromContext(runContextKey: string | null | undefined): SchedulerTriggerSource {
  const key = String(runContextKey ?? '').trim().toLowerCase();
  if (key.includes('github') || key.includes('gha')) return 'github_actions';
  if (key.includes('eventbridge') || key.includes('aws')) return 'aws_eventbridge';
  if (key.includes('manual') || key.includes('dispatch')) return 'manual';
  return 'http_cron';
}

export function parseSchedulerCursor(raw: string | null | undefined): SchedulerCursor {
  const text = String(raw ?? '').trim();
  if (!text) return { last_org: null, last_daily_jerusalem_date: null };
  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text) as { last_org?: unknown; last_daily_jerusalem_date?: unknown };
      const lastOrg = typeof parsed.last_org === 'string' ? parsed.last_org.trim() : '';
      const daily =
        typeof parsed.last_daily_jerusalem_date === 'string' ? parsed.last_daily_jerusalem_date.trim() : '';
      return {
        last_org: lastOrg || null,
        last_daily_jerusalem_date: /^\d{4}-\d{2}-\d{2}$/.test(daily) ? daily : null,
      };
    } catch {
      return { last_org: null, last_daily_jerusalem_date: null };
    }
  }
  return { last_org: text, last_daily_jerusalem_date: null };
}

export function formatSchedulerCursor(cursor: SchedulerCursor): string {
  return JSON.stringify({
    last_org: cursor.last_org,
    last_daily_jerusalem_date: cursor.last_daily_jerusalem_date,
  });
}

export function jerusalemCalendarParts(
  now: Date,
  timeZone = SCHEDULER_JERUSALEM_TZ,
): { date: string; hour: number } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  const date = `${pick('year')}-${pick('month')}-${pick('day')}`;
  const hour = Number.parseInt(pick('hour'), 10);
  return { date, hour: Number.isFinite(hour) ? hour : 0 };
}

function addCalendarDays(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split('-').map((part) => Number(part));
  const utc = Date.UTC(year, (month ?? 1) - 1, day ?? 1);
  const next = new Date(utc + days * 86_400_000);
  const y = next.getUTCFullYear();
  const m = String(next.getUTCMonth() + 1).padStart(2, '0');
  const d = String(next.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Daily 03:00 Asia/Jerusalem. Missed days catch up immediately (do not wait until 03:00).
 * Same Jerusalem date already completed → skip.
 */
export function isDailyReconciliationDue(input: {
  now: Date;
  lastDailyJerusalemDate: string | null;
  dailyHour?: number;
}): boolean {
  const dailyHour = input.dailyHour ?? SCHEDULER_DAILY_HOUR_JERUSALEM;
  const { date, hour } = jerusalemCalendarParts(input.now);
  const last = input.lastDailyJerusalemDate;
  if (!last) return true;
  if (last >= date) return false;
  if (last < addCalendarDays(date, -1)) return true;
  return hour >= dailyHour;
}

export function composeSchedulerPublicMetrics(input: {
  scanned: number;
  claimed: number;
  succeeded: number;
  failed: number;
  noOp: number;
  skipped: boolean;
  pending: number;
  startedAtMs: number;
  completedAtMs: number;
  dbRequestCount: number | null;
  oldestDueAtIso: string | null;
  nowMs: number;
}): SchedulerPublicMetrics {
  const processed = Math.max(0, input.claimed);
  const duration = Math.max(0, input.completedAtMs - input.startedAtMs);
  let oldest: number | null = null;
  if (input.oldestDueAtIso) {
    const dueMs = Date.parse(input.oldestDueAtIso);
    if (Number.isFinite(dueMs)) oldest = Math.max(0, input.nowMs - dueMs);
  }
  return {
    scanned: Math.max(0, input.scanned),
    claimed: Math.max(0, input.claimed),
    processed,
    succeeded: Math.max(0, input.succeeded),
    failed: Math.max(0, input.failed),
    no_op: Math.max(0, input.noOp),
    skipped: input.skipped === true,
    pending: Math.max(0, input.pending),
    duration_ms: duration,
    db_request_count: input.dbRequestCount,
    oldest_due_age_ms: oldest,
  };
}

export function schedulerEmptyDueSet(metrics: SchedulerPublicMetrics): boolean {
  return !metrics.skipped && metrics.claimed === 0 && metrics.processed === 0;
}
