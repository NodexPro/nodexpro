/**
 * Stage 10 Phase 3A — operational SLA obligations + sla_status recompute.
 * No reminders, escalation, scheduler, or legal deadlines.
 */

import { supabaseAdmin } from '../../db/client.js';
import { AUDIT_ACTIONS, writeAudit } from '../../shared/audit-events.js';
import { isSupabaseMissingRpcError } from '../../shared/supabase-errors.js';
import {
  DEFAULT_SLA_POLICY,
  type WorkTypeSlaPolicy,
  resolveWorkTypePoliciesBatch,
  resolveWorkTypeSlaPolicy,
  slaPolicyFromEngine,
} from './work-engine.policy.service.js';
import type { WorkItemRow } from './work-engine.types.js';
import type { SlaStatus, WorkEngineCommandType, WorkState } from './work-engine.types.js';
import {
  computeSlaStatusFromObligations,
  slaDueAtUnchanged,
  slaPersistNeeded,
  slaSideEffectsAfterPersist,
  type SlaPersistDecision,
} from './work-engine.sla.pure.js';

export const APPLY_WORK_ITEM_SLA_FIELDS_RPC = 'apply_work_item_sla_fields';
import {
  evaluateEscalationsForWorkItem,
  loadOrgMembersForAutoEscalation,
  type EvaluateEscalationsForWorkItemResult,
} from './work-engine.escalation.service.js';
import {
  evaluateRemindersForWorkItem,
  type EvaluateRemindersForWorkItemResult,
} from './work-engine.reminder.service.js';

export const SLA_OBLIGATION_KINDS = ['response', 'waiting_client', 'review'] as const;
export type SlaObligationKind = (typeof SLA_OBLIGATION_KINDS)[number];

export const SLA_OBLIGATION_STATUSES = ['active', 'met', 'breached', 'cancelled'] as const;
export type SlaObligationStatus = (typeof SLA_OBLIGATION_STATUSES)[number];

export type WorkSlaObligationRow = {
  id: string;
  org_id: string;
  work_item_id: string;
  kind: SlaObligationKind;
  policy_version_id: string | null;
  starts_at: string;
  due_at: string;
  paused_at: string | null;
  pause_reason: string | null;
  status: SlaObligationStatus;
  breached_at: string | null;
  source_transition_id: string | null;
  created_at: string;
  updated_at: string;
};

function addMinutes(iso: string, minutes: number): string {
  return new Date(new Date(iso).getTime() + minutes * 60_000).toISOString();
}

function obligationKindLabel(kind: SlaObligationKind): string {
  switch (kind) {
    case 'response':
      return 'Response';
    case 'waiting_client':
      return 'Client wait';
    case 'review':
      return 'Review';
    default:
      return kind;
  }
}

function obligationBadgeTone(
  status: SlaObligationStatus,
  dueAt: string,
  nowMs: number,
  dueSoonThresholdMinutes: number,
): 'neutral' | 'warn' | 'danger' {
  if (status === 'breached') return 'danger';
  if (status !== 'active') return 'neutral';
  const dueMs = new Date(dueAt).getTime();
  if (dueMs < nowMs) return 'danger';
  if (dueMs <= nowMs + dueSoonThresholdMinutes * 60_000) return 'warn';
  return 'neutral';
}

async function auditSla(
  orgId: string,
  actorUserId: string | null,
  workItemId: string,
  action: string,
  payload: Record<string, unknown>,
): Promise<void> {
  await writeAudit({
    organizationId: orgId,
    actorUserId,
    moduleCode: 'work_engine',
    entityType: 'work_item',
    entityId: workItemId,
    action,
    payload,
  });
}

async function cancelActiveObligation(
  orgId: string,
  workItemId: string,
  kind: SlaObligationKind,
  reason: string,
): Promise<void> {
  const { error } = await supabaseAdmin
    .from('work_sla_obligations')
    .update({
      status: 'cancelled',
      paused_at: null,
      pause_reason: null,
    })
    .eq('org_id', orgId)
    .eq('work_item_id', workItemId)
    .eq('kind', kind)
    .eq('status', 'active');
  if (error) throw error;
  void reason;
}

async function markActiveObligationMet(
  orgId: string,
  workItemId: string,
  kind: SlaObligationKind,
): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from('work_sla_obligations')
    .update({
      status: 'met',
      paused_at: null,
      pause_reason: null,
    })
    .eq('org_id', orgId)
    .eq('work_item_id', workItemId)
    .eq('kind', kind)
    .eq('status', 'active')
    .select('id');
  if (error) throw error;
  return (data?.length ?? 0) > 0;
}

export async function hasActiveObligation(
  orgId: string,
  workItemId: string,
  kind: SlaObligationKind,
): Promise<boolean> {
  const { count, error } = await supabaseAdmin
    .from('work_sla_obligations')
    .select('id', { count: 'exact', head: true })
    .eq('org_id', orgId)
    .eq('work_item_id', workItemId)
    .eq('kind', kind)
    .eq('status', 'active');
  if (error) throw error;
  return (count ?? 0) > 0;
}

/** Start response SLA only when none is active (idempotent for Start work / claim). */
export async function startResponseObligationIfAbsent(args: {
  orgId: string;
  workItemId: string;
  sourceTransitionId: string | null;
  actorUserId: string | null;
  workType: string;
}): Promise<boolean> {
  if (await hasActiveObligation(args.orgId, args.workItemId, 'response')) {
    return false;
  }
  const policy = await resolveWorkTypeSlaPolicy(args.orgId, args.workType);
  await startObligation({
    orgId: args.orgId,
    workItemId: args.workItemId,
    kind: 'response',
    durationMinutes: policy.response_sla_minutes,
    sourceTransitionId: args.sourceTransitionId,
    actorUserId: args.actorUserId,
    policy,
  });
  return true;
}

/**
 * INV-4B — start waiting_client SLA when intake creates items in waiting_client
 * (e.g. invoice_collection_followup). Idempotent; does not create reminder candidates.
 */
export async function startWaitingClientObligationIfAbsent(args: {
  orgId: string;
  workItemId: string;
  sourceTransitionId: string | null;
  actorUserId: string | null;
  workType: string;
}): Promise<boolean> {
  if (await hasActiveObligation(args.orgId, args.workItemId, 'waiting_client')) {
    return false;
  }
  const policy = await resolveWorkTypeSlaPolicy(args.orgId, args.workType);
  await startObligation({
    orgId: args.orgId,
    workItemId: args.workItemId,
    kind: 'waiting_client',
    durationMinutes: policy.waiting_client_timeout_minutes,
    sourceTransitionId: args.sourceTransitionId,
    actorUserId: args.actorUserId,
    policy,
  });
  return true;
}

async function startObligation(args: {
  orgId: string;
  workItemId: string;
  kind: SlaObligationKind;
  durationMinutes: number;
  sourceTransitionId: string | null;
  actorUserId: string | null;
  policy: WorkTypeSlaPolicy;
}): Promise<void> {
  await cancelActiveObligation(args.orgId, args.workItemId, args.kind, 'superseded');
  const startsAt = new Date().toISOString();
  const dueAt = addMinutes(startsAt, args.durationMinutes);
  const { data, error } = await supabaseAdmin
    .from('work_sla_obligations')
    .insert({
      org_id: args.orgId,
      work_item_id: args.workItemId,
      kind: args.kind,
      policy_version_id: null,
      starts_at: startsAt,
      due_at: dueAt,
      paused_at: null,
      pause_reason: null,
      status: 'active',
      breached_at: null,
      source_transition_id: args.sourceTransitionId,
    })
    .select('id')
    .single();
  if (error) throw error;
  await auditSla(args.orgId, args.actorUserId, args.workItemId, AUDIT_ACTIONS.WORK_ITEM_SLA_OBLIGATION_STARTED, {
    obligation_id: data.id,
    kind: args.kind,
    starts_at: startsAt,
    due_at: dueAt,
    duration_minutes: args.durationMinutes,
    response_sla_minutes: args.policy.response_sla_minutes,
    review_sla_minutes: args.policy.review_sla_minutes,
    waiting_client_timeout_minutes: args.policy.waiting_client_timeout_minutes,
  });
}

export async function loadActiveSlaObligationsForItems(
  orgId: string,
  workItemIds: string[],
): Promise<Map<string, WorkSlaObligationRow[]>> {
  const map = new Map<string, WorkSlaObligationRow[]>();
  if (workItemIds.length === 0) return map;
  const { data, error } = await supabaseAdmin
    .from('work_sla_obligations')
    .select('*')
    .eq('org_id', orgId)
    .in('work_item_id', workItemIds)
    .in('status', ['active', 'breached']);
  if (error) throw error;
  for (const row of (data ?? []) as WorkSlaObligationRow[]) {
    const list = map.get(row.work_item_id) ?? [];
    list.push(row);
    map.set(row.work_item_id, list);
  }
  return map;
}

export type QueueSlaPresentation = {
  sla_badges: Array<{ kind: string; label: string; tone: 'neutral' | 'warn' | 'danger' }>;
  primary_due_at_label: string | null;
};

/** Ready-to-render DUE column text: line 1 status label, line 2 date-only (YYYY-MM-DD). */
export function buildDueQueueCellText(
  slaStatus: SlaStatus,
  slaStatusLabel: string,
  primaryDueAtIso: string | null,
): string | null {
  if (slaStatus === 'none') return null;
  const dateLine = formatSlaDueDateOnly(primaryDueAtIso);
  if (dateLine) return `${slaStatusLabel}\n${dateLine}`;
  return slaStatusLabel;
}

/** UTC calendar date for queue DUE column (no time). */
export function formatSlaDueDateOnly(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export function buildQueueSlaPresentation(
  obligations: WorkSlaObligationRow[],
  slaStatus: SlaStatus,
  workItemDueAt: string | null,
  policy: WorkTypeSlaPolicy = DEFAULT_SLA_POLICY,
): QueueSlaPresentation {
  const nowMs = Date.now();
  const activeOrBreached = obligations.filter((o) => o.status === 'active' || o.status === 'breached');
  const sla_badges = activeOrBreached.map((o) => ({
    kind: o.kind,
    label: `${obligationKindLabel(o.kind)} · ${formatSlaDueLabel(o.due_at)}`,
    tone: obligationBadgeTone(o.status, o.due_at, nowMs, policy.due_soon_threshold_minutes),
  }));
  const primary =
    activeOrBreached.find((o) => o.kind === 'response') ??
    activeOrBreached.find((o) => o.kind === 'review') ??
    activeOrBreached[0];
  const primaryIso = primary?.due_at ?? workItemDueAt;
  const primary_due_at_label =
    primaryIso && slaStatus !== 'none' ? formatSlaDueLabel(primaryIso) : null;
  return { sla_badges, primary_due_at_label };
}

function formatSlaDueLabel(iso: string): string {
  const dateOnly = formatSlaDueDateOnly(iso);
  if (!dateOnly) return iso;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dateOnly} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
}

async function markDueActiveObligationsBreachedForWorkItems(
  orgId: string,
  workItemIds: string[],
  actorUserId: string | null,
): Promise<void> {
  if (workItemIds.length === 0) return;
  const nowIso = new Date().toISOString();
  const { data, error } = await supabaseAdmin
    .from('work_sla_obligations')
    .update({
      status: 'breached',
      breached_at: nowIso,
    })
    .eq('org_id', orgId)
    .in('work_item_id', workItemIds)
    .eq('status', 'active')
    .is('paused_at', null)
    .lt('due_at', nowIso)
    .select('id, kind, work_item_id');
  if (error) throw error;
  for (const row of data ?? []) {
    await auditSla(
      orgId,
      actorUserId,
      String((row as { work_item_id: string }).work_item_id),
      AUDIT_ACTIONS.WORK_ITEM_SLA_OBLIGATION_BREACHED,
      {
        obligation_id: String((row as { id: string }).id),
        kind: String((row as { kind: string }).kind),
        breached_at: nowIso,
      },
    );
  }
}

async function markDueActiveObligationsBreached(
  orgId: string,
  workItemId: string,
  actorUserId: string | null,
): Promise<void> {
  await markDueActiveObligationsBreachedForWorkItems(orgId, [workItemId], actorUserId);
}

async function persistWorkItemSlaFields(args: {
  orgId: string;
  workItemId: string;
  slaStatus: SlaStatus;
  dueAt: string | null;
  expectedVersion: number;
  observedStatus: string;
  observedDue: string | null;
}): Promise<boolean> {
  const { data, error } = await supabaseAdmin.rpc(APPLY_WORK_ITEM_SLA_FIELDS_RPC, {
    p_org_id: args.orgId,
    p_work_item_id: args.workItemId,
    p_sla_status: args.slaStatus,
    p_due_at: args.dueAt,
    p_expected_version: args.expectedVersion,
    p_observed_sla_status: args.observedStatus,
    p_observed_due_at: args.observedDue,
  });
  if (error) {
    if (!isSupabaseMissingRpcError(error, APPLY_WORK_ITEM_SLA_FIELDS_RPC)) throw error;
    const patch: Record<string, unknown> = { sla_status: args.slaStatus };
    if (args.dueAt != null) patch.due_at = args.dueAt;
    let query = supabaseAdmin
      .from('work_items')
      .update(patch, { count: 'exact' })
      .eq('id', args.workItemId)
      .eq('org_id', args.orgId)
      .eq('version', args.expectedVersion)
      .eq('sla_status', args.observedStatus);
    query = args.observedDue == null ? query.is('due_at', null) : query.eq('due_at', args.observedDue);
    const { error: updErr, count } = await query;
    if (updErr) throw updErr;
    return (count ?? 0) > 0;
  }
  const payload = data && typeof data === 'object' && !Array.isArray(data) ? (data as { updated?: boolean }) : null;
  return payload?.updated === true;
}

export type RecomputeWorkItemSlaStatusResult = {
  slaStatus: SlaStatus;
  reminders: EvaluateRemindersForWorkItemResult;
  escalation: EvaluateEscalationsForWorkItemResult;
};

const EMPTY_SLA_RESULT: RecomputeWorkItemSlaStatusResult = {
  slaStatus: 'none',
  reminders: { evaluated_steps: 0, created_candidate_ids: [], dedup_hits: 0 },
  escalation: {
    evaluated: false,
    created: false,
    skipped_reason: 'work_item_not_found',
    escalation_owner_id: null,
  },
};

type WorkItemSlaRecomputeOpts = {
  actorUserId?: string | null;
  auditOnStatusChange?: boolean;
  collectionDebtPrechecked?: boolean;
  reminderPolicies?: import('../country-pack/operational-communication-policy.service.js').ResolvedOperationalCommunicationPolicies;
  reminderCandidateIndex?: import('./work-engine.reminder.service.js').ReminderCandidateIndex;
};

async function finishWorkItemSlaRecompute(
  orgId: string,
  item: WorkItemRow,
  obligations: WorkSlaObligationRow[],
  policy: WorkTypeSlaPolicy,
  opts?: WorkItemSlaRecomputeOpts & {
    orgMembers?: Array<{ user_id: string; role_code: string }>;
  },
): Promise<RecomputeWorkItemSlaStatusResult> {
  const workItemId = item.id;
  const previousStatus = String(item.sla_status) as SlaStatus;
  const nextStatus = computeSlaStatusFromObligations(obligations, policy);
  const primaryDue =
    obligations.find((o) => o.status === 'active' && o.kind === 'response')?.due_at ??
    obligations.find((o) => o.status === 'active' && o.kind === 'review')?.due_at ??
    obligations.find((o) => o.status === 'active')?.due_at ??
    null;
  const currentDue = item.due_at ?? null;
  const expectedVersion = Number(item.version ?? 0);
  const dueUnchanged = slaDueAtUnchanged(currentDue, primaryDue);
  let persistDecision: SlaPersistDecision = 'skip_unchanged';
  if (slaPersistNeeded({ previousStatus, nextStatus, currentDue, primaryDue }) || nextStatus !== previousStatus || !dueUnchanged) {
    const updated = await persistWorkItemSlaFields({
      orgId,
      workItemId,
      slaStatus: nextStatus,
      dueAt: primaryDue,
      expectedVersion,
      observedStatus: previousStatus,
      observedDue: currentDue,
    });
    persistDecision = updated ? 'apply' : 'skip_stale';
  }

  const sideEffects = slaSideEffectsAfterPersist(persistDecision);
  if (opts?.auditOnStatusChange && sideEffects.auditStatusChange && nextStatus !== previousStatus) {
    await auditSla(orgId, opts.actorUserId ?? null, workItemId, AUDIT_ACTIONS.WORK_ITEM_SLA_STATUS_RECOMPUTED, {
      from_sla_status: previousStatus,
      to_sla_status: nextStatus,
    });
  }

  let workItemForSideEffects: WorkItemRow = item;
  if (persistDecision === 'apply') {
    workItemForSideEffects = {
      ...item,
      sla_status: nextStatus,
      due_at: primaryDue,
      version: expectedVersion + 1,
    };
  } else if (persistDecision === 'skip_stale') {
    const { data: fresh, error: freshErr } = await supabaseAdmin
      .from('work_items')
      .select('*')
      .eq('org_id', orgId)
      .eq('id', workItemId)
      .maybeSingle();
    if (freshErr) throw freshErr;
    if (fresh) workItemForSideEffects = fresh as WorkItemRow;
  }

  const reminders = await evaluateRemindersForWorkItem({
    orgId,
    workItemId,
    actorUserId: opts?.actorUserId ?? null,
    collectionDebtPrechecked: opts?.collectionDebtPrechecked === true,
    workItem: workItemForSideEffects,
    obligations: obligations.filter((row) => row.status === 'active'),
    reminderPolicies: opts?.reminderPolicies,
    reminderCandidateIndex: opts?.reminderCandidateIndex,
  });

  const escalation = await evaluateEscalationsForWorkItem({
    orgId,
    workItemId,
    actorUserId: opts?.actorUserId ?? null,
    workItem: workItemForSideEffects,
    obligations,
    orgMembers: opts?.orgMembers,
  });

  return { slaStatus: nextStatus, reminders, escalation };
}

export async function recomputeWorkItemsSlaStatusBatch(
  orgId: string,
  workItemIds: string[],
  opts?: WorkItemSlaRecomputeOpts,
): Promise<RecomputeWorkItemSlaStatusResult[]> {
  const ids = [...new Set(workItemIds.map((id) => String(id ?? '').trim()).filter(Boolean))];
  if (ids.length === 0) return [];

  const { data: items, error: itemErr } = await supabaseAdmin
    .from('work_items')
    .select('*')
    .eq('org_id', orgId)
    .in('id', ids);
  if (itemErr) throw itemErr;
  const found = (items ?? []) as WorkItemRow[];
  if (found.length === 0) return ids.map(() => EMPTY_SLA_RESULT);
  await markDueActiveObligationsBreachedForWorkItems(orgId, found.map((row) => row.id), opts?.actorUserId ?? null);

  const { data: rows, error: obErr } = await supabaseAdmin
    .from('work_sla_obligations')
    .select('*')
    .eq('org_id', orgId)
    .in('work_item_id', found.map((row) => row.id))
    .in('status', ['active', 'breached']);
  if (obErr) throw obErr;
  const obligationsByItem = new Map<string, WorkSlaObligationRow[]>();
  for (const row of (rows ?? []) as WorkSlaObligationRow[]) {
    const list = obligationsByItem.get(row.work_item_id) ?? [];
    list.push(row);
    obligationsByItem.set(row.work_item_id, list);
  }

  const enginePolicies = await resolveWorkTypePoliciesBatch(
    orgId,
    found.map((row) => String(row.work_type)),
  );
  const policyByType = new Map<string, WorkTypeSlaPolicy>();
  for (const [workType, engine] of enginePolicies) {
    policyByType.set(workType, slaPolicyFromEngine(engine));
  }
  const orgMembers = await loadOrgMembersForAutoEscalation(orgId);
  const byId = new Map(found.map((row) => [row.id, row]));
  const results: RecomputeWorkItemSlaStatusResult[] = [];
  for (const id of ids) {
    const item = byId.get(id);
    if (!item) {
      results.push(EMPTY_SLA_RESULT);
      continue;
    }
    const workType = String(item.work_type);
    results.push(
      await finishWorkItemSlaRecompute(
        orgId,
        item,
        obligationsByItem.get(id) ?? [],
        policyByType.get(workType) ?? DEFAULT_SLA_POLICY,
        { ...opts, orgMembers },
      ),
    );
  }
  return results;
}

export async function recomputeWorkItemSlaStatus(
  orgId: string,
  workItemId: string,
  opts?: WorkItemSlaRecomputeOpts,
): Promise<RecomputeWorkItemSlaStatusResult> {
  const [result] = await recomputeWorkItemsSlaStatusBatch(orgId, [workItemId], opts);
  return result ?? EMPTY_SLA_RESULT;
}

/** Command-time SLA obligation hooks (Phase 3A). */
export async function applySlaHooksForCommand(args: {
  orgId: string;
  workItemId: string;
  command: WorkEngineCommandType;
  transitionId: string | null;
  actorUserId: string | null;
  toState?: WorkState;
  workType: string;
}): Promise<void> {
  const policy = await resolveWorkTypeSlaPolicy(args.orgId, args.workType);

  switch (args.command) {
    case 'pick_up_unassigned':
    case 'assign_work_item': {
      await startObligation({
        orgId: args.orgId,
        workItemId: args.workItemId,
        kind: 'response',
        durationMinutes: policy.response_sla_minutes,
        sourceTransitionId: args.transitionId,
        actorUserId: args.actorUserId,
        policy,
      });
      break;
    }
    case 'claim_work_item': {
      await startResponseObligationIfAbsent({
        orgId: args.orgId,
        workItemId: args.workItemId,
        sourceTransitionId: args.transitionId,
        actorUserId: args.actorUserId,
        workType: args.workType,
      });
      break;
    }
    case 'request_review': {
      await cancelActiveObligation(args.orgId, args.workItemId, 'response', 'review_requested');
      await startObligation({
        orgId: args.orgId,
        workItemId: args.workItemId,
        kind: 'review',
        durationMinutes: policy.review_sla_minutes,
        sourceTransitionId: args.transitionId,
        actorUserId: args.actorUserId,
        policy,
      });
      break;
    }
    case 'approve_work_item':
    case 'reject_work_item': {
      const met = await markActiveObligationMet(args.orgId, args.workItemId, 'review');
      if (met) {
        await auditSla(
          args.orgId,
          args.actorUserId,
          args.workItemId,
          AUDIT_ACTIONS.WORK_ITEM_SLA_OBLIGATION_MET,
          { kind: 'review', command: args.command },
        );
      }
      await startObligation({
        orgId: args.orgId,
        workItemId: args.workItemId,
        kind: 'response',
        durationMinutes: policy.response_sla_minutes,
        sourceTransitionId: args.transitionId,
        actorUserId: args.actorUserId,
        policy,
      });
      break;
    }
    case 'change_work_state': {
      if (args.toState === 'waiting_client') {
        await cancelActiveObligation(args.orgId, args.workItemId, 'response', 'waiting_client');
        await startObligation({
          orgId: args.orgId,
          workItemId: args.workItemId,
          kind: 'waiting_client',
          durationMinutes: policy.waiting_client_timeout_minutes,
          sourceTransitionId: args.transitionId,
          actorUserId: args.actorUserId,
          policy,
        });
      }
      break;
    }
    default:
      break;
  }

  await recomputeWorkItemSlaStatus(args.orgId, args.workItemId, {
    actorUserId: args.actorUserId,
    auditOnStatusChange: true,
  });
}
