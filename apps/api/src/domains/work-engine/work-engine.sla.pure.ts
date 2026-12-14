/**
 * SLA status math and persist-skip predicates.
 * Does not change due-soon thresholds, obligation kinds, or reminder/escalation rules.
 */

export type SlaStatus = 'none' | 'on_track' | 'due_soon' | 'overdue' | 'breached';

export type SlaObligationForStatus = {
  status: string;
  paused_at: string | null;
  due_at: string;
};

export type WorkTypeSlaPolicyMinutes = {
  due_soon_threshold_minutes: number;
};

export function slaDueAtUnchanged(currentDue: string | null, primaryDue: string | null): boolean {
  if (primaryDue == null) return true;
  if (currentDue == null) return false;
  const currentMs = Date.parse(currentDue);
  const primaryMs = Date.parse(primaryDue);
  if (!Number.isFinite(currentMs) || !Number.isFinite(primaryMs)) {
    return currentDue === primaryDue;
  }
  return currentMs === primaryMs;
}

export function slaPersistNeeded(input: {
  previousStatus: string;
  nextStatus: string;
  currentDue: string | null;
  primaryDue: string | null;
}): boolean {
  return input.nextStatus !== input.previousStatus || !slaDueAtUnchanged(input.currentDue, input.primaryDue);
}

export type SlaPersistDecision = 'apply' | 'skip_unchanged' | 'skip_stale';

export function slaObservedDueMatches(observedDue: string | null, rowDue: string | null): boolean {
  if (observedDue == null && rowDue == null) return true;
  if (observedDue == null || rowDue == null) return false;
  return slaDueAtUnchanged(observedDue, rowDue);
}

export function decideSlaPersist(input: {
  persistNeeded: boolean;
  observedVersion: number;
  rowVersion: number;
  observedStatus: string;
  rowStatus: string;
  observedDue: string | null;
  rowDue: string | null;
}): SlaPersistDecision {
  if (!input.persistNeeded) return 'skip_unchanged';
  if (input.observedVersion !== input.rowVersion) return 'skip_stale';
  if (input.observedStatus !== input.rowStatus) return 'skip_stale';
  if (!slaObservedDueMatches(input.observedDue, input.rowDue)) return 'skip_stale';
  return 'apply';
}

export function slaSideEffectsAfterPersist(decision: SlaPersistDecision): {
  auditStatusChange: boolean;
  evaluateRemindersAndEscalation: boolean;
} {
  if (decision === 'apply') {
    return { auditStatusChange: true, evaluateRemindersAndEscalation: true };
  }
  return { auditStatusChange: false, evaluateRemindersAndEscalation: true };
}

export function computeSlaStatusFromObligations(
  obligations: SlaObligationForStatus[],
  policy: WorkTypeSlaPolicyMinutes,
  nowMs = Date.now(),
): SlaStatus {
  const active = obligations.filter((o) => o.status === 'active' && !o.paused_at);
  const breached = obligations.filter((o) => o.status === 'breached');
  if (active.length === 0 && breached.length === 0) return 'none';
  if (breached.length > 0) return 'breached';
  if (active.some((o) => new Date(o.due_at).getTime() < nowMs)) return 'overdue';
  const thresholdMs = policy.due_soon_threshold_minutes * 60_000;
  if (
    active.some((o) => {
      const dueMs = new Date(o.due_at).getTime();
      return dueMs >= nowMs && dueMs <= nowMs + thresholdMs;
    })
  ) {
    return 'due_soon';
  }
  return 'on_track';
}
