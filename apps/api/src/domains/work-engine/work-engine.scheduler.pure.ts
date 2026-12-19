/**
 * Work Engine scheduler fairness and hybrid (due-time / daily) predicates.
 * Lease fencing predicate lives in shared/platform-job-lease.pure.ts.
 * No I/O. Time zone for daily catch-up is Asia/Jerusalem (DST-aware).
 */

import { shouldAutoEscalateForSla } from './work-engine.escalation.logic.js';
import {
  isCadenceStepEligible,
  resolveActiveObligationForWorkflow,
  resolveCadenceAnchorIso,
  shouldEvaluateReminderWorkflow,
  type ReminderObligationSnapshot,
} from './work-engine.reminder.logic.js';
import type { ReminderCadenceAnchor, ReminderWorkflowType } from '../country-pack/operational-communication-owner-payload.js';
import type { WorkState } from './work-engine.types.js';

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

export function mergeUniqueOrgIds(...lists: Array<readonly string[] | string[]>): string[] {
  const seen = new Set<string>();
  for (const list of lists) {
    for (const id of list) {
      const trimmed = String(id ?? '').trim();
      if (trimmed) seen.add(trimmed);
    }
  }
  return [...seen].sort();
}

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

export const DEFAULT_DUE_SOON_THRESHOLD_MINUTES = 60;
export const DUE_CLAIM_PENDING_MAPPING_OUTCOMES = ['accepted_pending_mapping'] as const;

export type DueClaimWorkItem = {
  id: string;
  work_state: string;
  sla_status: string;
  due_at: string | null;
};

export type DueClaimObligation = ReminderObligationSnapshot & {
  work_item_id: string;
};

export type DueClaimReminderCandidate = {
  work_item_id: string;
  workflow_type: string;
  step_key: string;
  status: string;
  snoozed_until: string | null;
};

export type DueClaimReminderWorkflow = {
  workflow_type: ReminderWorkflowType;
  enabled: boolean;
  anchor: ReminderCadenceAnchor;
  cadence_steps: Array<{ step_key: string; offset_minutes: number }>;
};

function obligationDueMs(dueAt: string): number {
  return new Date(dueAt).getTime();
}

export function dueClaimSlaTransitionPending(input: {
  nowMs: number;
  slaStatus: string;
  obligations: DueClaimObligation[];
  dueSoonThresholdMinutes?: number;
}): boolean {
  const thresholdMs = (input.dueSoonThresholdMinutes ?? DEFAULT_DUE_SOON_THRESHOLD_MINUTES) * 60_000;
  const status = input.slaStatus;
  const active = input.obligations.filter((row) => row.status === 'active' && !row.paused_at);
  if (active.some((row) => obligationDueMs(row.due_at) <= input.nowMs) && status !== 'overdue' && status !== 'breached') {
    return true;
  }
  if (
    status !== 'due_soon' &&
    status !== 'overdue' &&
    status !== 'breached' &&
    active.some((row) => {
      const dueMs = obligationDueMs(row.due_at);
      return dueMs > input.nowMs && dueMs <= input.nowMs + thresholdMs;
    })
  ) {
    return true;
  }
  if (input.obligations.some((row) => row.status === 'breached') && status !== 'breached') {
    return true;
  }
  return false;
}

export function dueClaimEscalationPending(input: {
  workState: string;
  slaStatus: string;
  obligations: DueClaimObligation[];
}): boolean {
  return shouldAutoEscalateForSla({
    work_state: input.workState as WorkState,
    sla_status: input.slaStatus,
    has_breached_obligation: input.obligations.some((row) => row.status === 'breached'),
  });
}

export function dueClaimReminderPending(input: {
  nowMs: number;
  workState: string;
  itemId: string;
  obligations: DueClaimObligation[];
  reminderPolicyEffective: boolean;
  workflows: DueClaimReminderWorkflow[];
  candidates: DueClaimReminderCandidate[];
}): boolean {
  if (!input.reminderPolicyEffective) return false;
  const snapshots: ReminderObligationSnapshot[] = input.obligations.map((row) => ({
    kind: row.kind,
    starts_at: row.starts_at,
    due_at: row.due_at,
    status: row.status,
    paused_at: row.paused_at,
  }));
  for (const workflow of input.workflows) {
    if (!workflow.enabled) continue;
    if (
      !shouldEvaluateReminderWorkflow({
        workflowType: workflow.workflow_type,
        workState: input.workState,
        obligations: snapshots,
      })
    ) {
      continue;
    }
    const obligation = resolveActiveObligationForWorkflow(workflow.workflow_type, snapshots);
    if (!obligation) continue;
    const anchorIso = resolveCadenceAnchorIso(workflow.anchor, obligation);
    for (const step of workflow.cadence_steps) {
      if (!isCadenceStepEligible(input.nowMs, anchorIso, step.offset_minutes)) continue;
      const exists = input.candidates.some(
        (candidate) =>
          candidate.work_item_id === input.itemId &&
          candidate.workflow_type === workflow.workflow_type &&
          candidate.step_key === step.step_key,
      );
      if (!exists) return true;
    }
  }
  return false;
}

export function dueClaimSnoozePending(input: {
  nowMs: number;
  itemId: string;
  candidates: DueClaimReminderCandidate[];
}): boolean {
  return input.candidates.some((candidate) => {
    if (candidate.work_item_id !== input.itemId || candidate.status !== 'snoozed' || !candidate.snoozed_until) {
      return false;
    }
    const untilMs = new Date(candidate.snoozed_until).getTime();
    return Number.isFinite(untilMs) && untilMs <= input.nowMs;
  });
}

export function workItemHasUnperformedDueAction(input: {
  nowMs: number;
  item: DueClaimWorkItem;
  obligations: DueClaimObligation[];
  dueSoonThresholdMinutes?: number;
  reminderPolicyEffective: boolean;
  reminderWorkflows: DueClaimReminderWorkflow[];
  reminderCandidates: DueClaimReminderCandidate[];
}): boolean {
  if (input.item.work_state === 'done' || input.item.work_state === 'archived') return false;
  const obligations = input.obligations.filter((row) => row.work_item_id === input.item.id);
  const candidates = input.reminderCandidates.filter((row) => row.work_item_id === input.item.id);
  if (
    dueClaimSlaTransitionPending({
      nowMs: input.nowMs,
      slaStatus: input.item.sla_status,
      obligations,
      dueSoonThresholdMinutes: input.dueSoonThresholdMinutes,
    })
  ) {
    return true;
  }
  if (
    dueClaimEscalationPending({
      workState: input.item.work_state,
      slaStatus: input.item.sla_status,
      obligations,
    })
  ) {
    return true;
  }
  if (
    dueClaimReminderPending({
      nowMs: input.nowMs,
      workState: input.item.work_state,
      itemId: input.item.id,
      obligations,
      reminderPolicyEffective: input.reminderPolicyEffective,
      workflows: input.reminderWorkflows,
      candidates,
    })
  ) {
    return true;
  }
  return dueClaimSnoozePending({ nowMs: input.nowMs, itemId: input.item.id, candidates });
}

export function dueClaimBatchPriority(slaStatus: string): number {
  return slaStatus === 'overdue' || slaStatus === 'breached' ? 1 : 0;
}

export function selectDueWorkItemIds(input: {
  nowMs: number;
  items: DueClaimWorkItem[];
  obligations: DueClaimObligation[];
  dueSoonThresholdMinutes?: number;
  reminderPolicyEffective: boolean;
  reminderWorkflows: DueClaimReminderWorkflow[];
  reminderCandidates: DueClaimReminderCandidate[];
  limit: number;
}): string[] {
  const due = input.items
    .filter((item) =>
      workItemHasUnperformedDueAction({
        nowMs: input.nowMs,
        item,
        obligations: input.obligations,
        dueSoonThresholdMinutes: input.dueSoonThresholdMinutes,
        reminderPolicyEffective: input.reminderPolicyEffective,
        reminderWorkflows: input.reminderWorkflows,
        reminderCandidates: input.reminderCandidates,
      }),
    )
    .sort((a, b) => {
      const priority = dueClaimBatchPriority(a.sla_status) - dueClaimBatchPriority(b.sla_status);
      if (priority !== 0) return priority;
      const aDue = a.due_at ? Date.parse(a.due_at) : Number.POSITIVE_INFINITY;
      const bDue = b.due_at ? Date.parse(b.due_at) : Number.POSITIVE_INFINITY;
      if (aDue !== bDue) return aDue - bDue;
      return a.id.localeCompare(b.id);
    });
  const cap = Math.max(Math.min(input.limit, 5000), 1);
  return due.slice(0, cap).map((item) => item.id);
}

export function orgHasRetryableUnmappedEvents(outcomes: string[]): boolean {
  return outcomes.some((outcome) =>
    (DUE_CLAIM_PENDING_MAPPING_OUTCOMES as readonly string[]).includes(outcome),
  );
}

export function recurringSendFollowupStillDue(input: {
  approvedAtMs: number;
  nowMs: number;
  delayDays: number;
  hasFollowupWorkItem: boolean;
  hasDeliveryRecord: boolean;
}): boolean {
  if (input.hasFollowupWorkItem || input.hasDeliveryRecord) return false;
  return input.nowMs >= input.approvedAtMs + input.delayDays * 86_400_000;
}
