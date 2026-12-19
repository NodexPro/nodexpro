/**
 * Work Engine background scheduler (Stage 10 Phase 3D).
 * Processes Work Engine truth only — never scrapes other modules.
 *
 * Modules connect by emitting work_events via intake; this runner:
 *   A) reprocesses pending-mapped events
 *   B–E) SLA recompute + reminder + escalation evaluation per active work_item
 *   F) wakes expired snoozed reminder candidates
 *
 * No auto-send, no approve, no financial/legal computation.
 */

import { randomUUID } from 'node:crypto';
import { supabaseAdmin } from '../../db/client.js';
import { config } from '../../config.js';
import { AUDIT_ACTIONS, writeAudit } from '../../shared/audit-events.js';
import { AppError } from '../../shared/errors.js';
import { reprocessPendingWorkEventsForOrg } from './work-engine.event-intake.service.js';
import { scanAndEmitIncomeInvoiceOverdueForOrg } from '../income/income-work-engine-bridge.js';
import { resolveIncomeInvoiceOriginalAmount } from '../accounting-base/accounting-base-income-payment.pure.js';
import { composeCollectibleAfterCredit } from '../income/income-document-tax-invoice-credit.pure.js';
import { runWorkEngineRecurringDocumentScheduler } from './work-engine-invoice-retainer.scheduler.service.js';
import { scanRecurringDocumentSendFollowupsForOrg } from './work-engine-invoice-retainer-send-followup.scheduler.service.js';
import { scanCollectionReminderCandidatesForOrg } from './work-engine-collection-reminder.scheduler.service.js';
import type { RequestContext } from '../../shared/context.js';
import { wakeExpiredSnoozedReminderCandidates } from './work-engine.reminder-review.service.js';
import { recomputeWorkItemsSlaStatusBatch } from './work-engine.sla.service.js';
import { loadReminderCandidateIndex } from './work-engine.reminder.service.js';
import { resolveApiDeployMarker } from '../income/income-issue-diagnostic.js';
import { resolveCorrelationId } from '../../shared/observability.js';
import { isBackgroundLoadAllowed } from '../../shared/resilience-circuit.service.js';
import { noteSchedulerActivity } from '../../shared/independent-diagnostics-counters.js';
import {
  composeSchedulerPublicMetrics,
  formatSchedulerCursor,
  isDailyReconciliationDue,
  jerusalemCalendarParts,
  mergeUniqueOrgIds,
  parseSchedulerCursor,
  rotateOrgIds,
  schedulerTriggerFromContext,
  type SchedulerRunMode,
} from './work-engine.scheduler.pure.js';
import { shouldAbortSchedulerAfterLeaseRenew } from '../../shared/platform-job-lease.pure.js';
import { resolveOperationalCommunicationPolicies } from '../country-pack/operational-communication-policy.service.js';
import { getRequestTimingSnapshot } from '../../shared/request-timing.js';
import { businessYmd } from '../../shared/business-time.js';

const DEFAULT_BATCH_SIZE = 100;
const DEFAULT_MAX_WORK_ITEMS_PER_RUN = 500;
const DEFAULT_MAX_PENDING_EVENTS_PER_ORG = 50;

export type WorkEngineSchedulerRunParams = {
  /** Process a single org only (optional). */
  org_id?: string;
  batch_size?: number;
  max_work_items_per_run?: number;
  max_pending_events_per_org?: number;
  run_context_key?: string;
  dry_run?: boolean;
  /** due = indexed due-set; daily = catch-up; auto = due plus Jerusalem daily if overdue. */
  run_mode?: SchedulerRunMode;
  /** P11.5 — request correlation from HTTP layer. */
  correlation_id?: string;
};

export type WorkEngineSchedulerRunSummary = {
  ok: boolean;
  run_id: string;
  correlation_id: string;
  started_at: string;
  completed_at: string | null;
  run_context_key: string;
  dry_run: boolean;
  skipped: boolean;
  skipped_reason: string | null;
  scanned_orgs: number;
  scanned_work_items: number;
  work_events_reprocessed: number;
  work_events_resolved: number;
  recomputed_sla: number;
  reminders_created: number;
  escalations_created: number;
  snoozed_woken: number;
  recurring_profiles_scanned: number;
  recurring_profiles_due: number;
  recurring_drafts_created: number;
  recurring_failures: number;
  recurring_send_followups_emitted: number;
  collection_reminder_items_scanned: number;
  collection_reminders_created: number;
  scanned: number;
  claimed: number;
  processed: number;
  succeeded: number;
  failed: number;
  no_op: number;
  pending: number;
  duration_ms: number;
  db_request_count: number | null;
  oldest_due_age_ms: number | null;
  run_mode: SchedulerRunMode;
  daily_reconciliation: boolean;
  trigger_source: ReturnType<typeof schedulerTriggerFromContext>;
  errors: Array<{ org_id?: string; work_item_id?: string; work_event_id?: string; error: string }>;
};

type SchedulerRunLock = {
  runId: string;
  startedAt: number;
};

let activeSchedulerRun: SchedulerRunLock | null = null;

function asUuidList(data: unknown): string[] {
  if (!Array.isArray(data)) return [];
  return data.map((id) => String(id ?? '').trim()).filter(Boolean);
}

async function listDueSchedulerOrgIds(singleOrgId?: string): Promise<string[]> {
  if (singleOrgId?.trim()) return [singleOrgId.trim()];
  const { data, error } = await supabaseAdmin.rpc('work_engine_scheduler_due_org_ids');
  if (error) throw error;
  return asUuidList(data);
}

const OVERDUE_INVOICE_ORG_PAGE = 500;
const OVERDUE_INVOICE_ORG_MAX_PAGES = 40;

type OverdueInvoiceOrgScanRow = {
  organization_id?: string;
  id?: string;
  totals_snapshot_json?: Record<string, unknown> | null;
};

async function loadPostedAllocationTotalsByDocument(documentIds: string[]): Promise<Map<string, number>> {
  const paid = new Map<string, number>();
  for (const id of documentIds) paid.set(id, 0);
  if (documentIds.length === 0) return paid;
  const { data, error } = await supabaseAdmin
    .from('accounting_payment_allocations')
    .select('source_entity_id, allocated_amount')
    .eq('source_module', 'income')
    .eq('status', 'posted')
    .is('reversal_of_allocation_id', null)
    .in('source_entity_id', documentIds);
  if (error) throw error;
  for (const row of data ?? []) {
    const id = String((row as { source_entity_id?: string }).source_entity_id ?? '').trim();
    const amount = Number((row as { allocated_amount?: number }).allocated_amount);
    if (!id || !Number.isFinite(amount) || amount <= 0) continue;
    paid.set(id, Math.round(((paid.get(id) ?? 0) + amount) * 100) / 100);
  }
  return paid;
}

async function loadIssuedCreditTotalsByInvoice(documentIds: string[]): Promise<Map<string, number>> {
  const credited = new Map<string, number>();
  for (const id of documentIds) credited.set(id, 0);
  if (documentIds.length === 0) return credited;
  const { data, error } = await supabaseAdmin
    .from('income_document_credit_links')
    .select('source_invoice_id, credited_amount_reference')
    .eq('status', 'issued')
    .in('source_invoice_id', documentIds);
  if (error) throw error;
  for (const row of data ?? []) {
    const id = String((row as { source_invoice_id?: string }).source_invoice_id ?? '').trim();
    const amount = Number((row as { credited_amount_reference?: number }).credited_amount_reference);
    if (!id || !Number.isFinite(amount) || amount <= 0) continue;
    credited.set(id, Math.round(((credited.get(id) ?? 0) + amount) * 100) / 100);
  }
  return credited;
}

/**
 * Orgs with issued tax invoices past due_date and Accounting Base remaining > 0.
 * Paid and credit-closed invoices are excluded here so they do not keep an org
 * in the due-set. INV-4A remains the emit gate. Works without migration 295.
 */
async function listOverdueInvoiceSchedulerOrgIds(singleOrgId?: string): Promise<string[]> {
  if (singleOrgId?.trim()) return [singleOrgId.trim()];
  const todayIso = businessYmd(new Date());
  const seen = new Set<string>();
  for (let page = 0; page < OVERDUE_INVOICE_ORG_MAX_PAGES; page += 1) {
    const from = page * OVERDUE_INVOICE_ORG_PAGE;
    const to = from + OVERDUE_INVOICE_ORG_PAGE - 1;
    const { data, error } = await supabaseAdmin
      .from('income_documents')
      .select('organization_id, id, totals_snapshot_json')
      .eq('document_status', 'issued')
      .eq('document_type', 'tax_invoice')
      .not('represented_client_id', 'is', null)
      .not('due_date', 'is', null)
      .lt('due_date', todayIso)
      .order('organization_id', { ascending: true })
      .range(from, to);
    if (error) throw error;
    const rows = (data ?? []) as OverdueInvoiceOrgScanRow[];
    if (rows.length === 0) break;
    const ids = rows
      .map((row) => String(row.id ?? '').trim())
      .filter(Boolean);
    const [paidMap, creditedMap] = await Promise.all([
      loadPostedAllocationTotalsByDocument(ids),
      loadIssuedCreditTotalsByInvoice(ids),
    ]);
    for (const row of rows) {
      const orgId = String(row.organization_id ?? '').trim();
      const documentId = String(row.id ?? '').trim();
      if (!orgId || !documentId) continue;
      const collectible = composeCollectibleAfterCredit({
        originalAmount: resolveIncomeInvoiceOriginalAmount(row.totals_snapshot_json),
        creditedAmount: creditedMap.get(documentId) ?? 0,
        allocatedPayments: paidMap.get(documentId) ?? 0,
      });
      if (collectible.remaining_receivable > 0.005) seen.add(orgId);
    }
    if (rows.length < OVERDUE_INVOICE_ORG_PAGE) break;
  }
  return [...seen].sort();
}

async function listDueWorkItemIdsForOrg(orgId: string, limit: number): Promise<string[]> {
  const { data, error } = await supabaseAdmin.rpc('work_engine_scheduler_due_work_item_ids', {
    p_org_id: orgId,
    p_limit: limit,
  });
  if (error) throw error;
  return asUuidList(data);
}

async function orgAllowsNewIncomeSideEffects(orgId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from('organization_modules')
    .select('id, modules!inner(code, is_active)')
    .eq('organization_id', orgId)
    .eq('status', 'active');
  if (error) throw error;
  return (data ?? []).some((row) => {
    const joined = (row as { modules?: { code?: string; is_active?: boolean } | Array<{ code?: string; is_active?: boolean }> })
      .modules;
    const mod = Array.isArray(joined) ? joined[0] : joined;
    const code = String(mod?.code ?? '');
    return mod?.is_active !== false && (code === 'income' || code === 'invoice' || code === 'work_engine');
  });
}

async function pickSchedulerActorUserId(orgId: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin
    .from('organization_memberships')
    .select('user_id')
    .eq('organization_id', orgId)
    .eq('status', 'active')
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  const userId = (data as { user_id?: string } | null)?.user_id;
  return userId && String(userId).trim() ? String(userId) : null;
}

function buildSchedulerIncomeBridgeContext(orgId: string, userId: string): RequestContext {
  return {
    user: {
      id: userId,
      authUserId: userId,
      email: 'scheduler@internal',
      fullName: 'Work Engine Scheduler',
      status: 'active',
      uiLanguage: 'he',
    },
    membership: {
      organizationId: orgId,
      userId,
      roleId: 'scheduler',
      roleCode: 'owner',
      permissions: [],
    },
    organizationId: orgId,
  };
}

/**
 * Internal cron entry — guarded by X-Internal-Cron-Secret at the route layer.
 */
export async function runWorkEngineScheduler(
  params?: WorkEngineSchedulerRunParams,
): Promise<WorkEngineSchedulerRunSummary> {
  if (!config.internalCronSecret) {
    throw new AppError(503, 'INTERNAL_CRON_SECRET is not configured', 'CRON_MISCONFIGURED');
  }

  if (!isBackgroundLoadAllowed()) {
    noteSchedulerActivity(false);
    return emptySummary({
      skipped: true,
      skipped_reason: 'dependency_circuit_open',
      run_context_key: params?.run_context_key ?? 'scheduler:work_engine',
      dry_run: params?.dry_run === true,
      correlation_id: params?.correlation_id,
    });
  }

  if (activeSchedulerRun) {
    return emptySummary({
      skipped: true,
      skipped_reason: 'run_in_progress',
      run_context_key: params?.run_context_key ?? 'scheduler:work_engine',
      dry_run: params?.dry_run === true,
      correlation_id: params?.correlation_id,
    });
  }

  const runId = randomUUID();
  const leaseHolder = `work-engine:${runId}`;
  const { data: lease, error: leaseError } = await supabaseAdmin.rpc('platform_job_try_lease', {
    p_job_key: 'scheduler:work_engine',
    p_holder: leaseHolder,
    p_ttl_seconds: 900,
  });
  if (leaseError) throw leaseError;
  if (!(lease as { acquired?: boolean } | null)?.acquired) {
    return emptySummary({
      skipped: true,
      skipped_reason: 'run_in_progress',
      run_context_key: params?.run_context_key ?? 'scheduler:work_engine',
      dry_run: params?.dry_run === true,
      correlation_id: params?.correlation_id,
    });
  }
  const correlationId = resolveCorrelationId(params?.correlation_id ?? null);
  const startedAtIso = new Date().toISOString();
  const runContextKey = String(params?.run_context_key ?? 'scheduler:work_engine').trim();
  const dryRun = params?.dry_run === true;
  const batchSize = Math.min(
    Math.max(Number(params?.batch_size ?? DEFAULT_BATCH_SIZE) || DEFAULT_BATCH_SIZE, 1),
    500,
  );
  const maxWorkItems = Math.min(
    Math.max(
      Number(params?.max_work_items_per_run ?? DEFAULT_MAX_WORK_ITEMS_PER_RUN) ||
        DEFAULT_MAX_WORK_ITEMS_PER_RUN,
      1,
    ),
    5000,
  );
  const maxPendingEvents = Math.min(
    Math.max(
      Number(params?.max_pending_events_per_org ?? DEFAULT_MAX_PENDING_EVENTS_PER_ORG) ||
        DEFAULT_MAX_PENDING_EVENTS_PER_ORG,
      1,
    ),
    500,
  );

  activeSchedulerRun = { runId, startedAt: Date.now() };

  const summary: WorkEngineSchedulerRunSummary = {
    ok: true,
    run_id: runId,
    correlation_id: correlationId,
    started_at: startedAtIso,
    completed_at: null,
    run_context_key: runContextKey,
    dry_run: dryRun,
    skipped: false,
    skipped_reason: null,
    scanned_orgs: 0,
    scanned_work_items: 0,
    work_events_reprocessed: 0,
    work_events_resolved: 0,
    recomputed_sla: 0,
    reminders_created: 0,
    escalations_created: 0,
    snoozed_woken: 0,
    recurring_profiles_scanned: 0,
    recurring_profiles_due: 0,
    recurring_drafts_created: 0,
    recurring_failures: 0,
    recurring_send_followups_emitted: 0,
    collection_reminder_items_scanned: 0,
    collection_reminders_created: 0,
    scanned: 0,
    claimed: 0,
    processed: 0,
    succeeded: 0,
    failed: 0,
    no_op: 0,
    pending: 0,
    duration_ms: 0,
    db_request_count: null,
    oldest_due_age_ms: null,
    run_mode: 'auto',
    daily_reconciliation: false,
    trigger_source: schedulerTriggerFromContext(runContextKey),
    errors: [],
  };

  try {
    const cursor = parseSchedulerCursor(
      String((lease as { last_cursor?: string | null } | null)?.last_cursor ?? '').trim() || null,
    );
    const requestedMode: SchedulerRunMode =
      params?.run_mode === 'due' || params?.run_mode === 'daily' ? params.run_mode : 'auto';
    const dailyDue =
      requestedMode === 'daily' ||
      (requestedMode === 'auto' &&
        isDailyReconciliationDue({ now: new Date(), lastDailyJerusalemDate: cursor.last_daily_jerusalem_date }));
    summary.run_mode = requestedMode;
    summary.daily_reconciliation = dailyDue;
    summary.trigger_source = schedulerTriggerFromContext(runContextKey);

    const [dueOrgIds, overdueInvoiceOrgIds] = await Promise.all([
      listDueSchedulerOrgIds(params?.org_id),
      listOverdueInvoiceSchedulerOrgIds(params?.org_id),
    ]);
    const overdueInvoiceOrgSet = new Set(overdueInvoiceOrgIds);
    const dueOrgIdsMerged = mergeUniqueOrgIds(dueOrgIds, overdueInvoiceOrgIds);
    const orgIds = rotateOrgIds(dueOrgIdsMerged, cursor.last_org);
    summary.scanned_orgs = orgIds.length;
    summary.scanned = orgIds.length;
    let lastOrg: string | null = null;
    let oldestDueAt: string | null = null;
    let claimedItems = 0;
    let noOpItems = 0;

    let remainingWorkItemBudget = maxWorkItems;

    for (const orgId of orgIds) {
      if (remainingWorkItemBudget <= 0) break;
      lastOrg = orgId;

      try {
        const { data: renewed, error: renewError } = await supabaseAdmin.rpc('platform_job_renew_lease', {
          p_job_key: 'scheduler:work_engine',
          p_holder: leaseHolder,
          p_ttl_seconds: 900,
        });
        if (renewError) throw renewError;
        if (shouldAbortSchedulerAfterLeaseRenew(renewed as { renewed?: boolean } | null)) {
          summary.errors.push({ error: 'lease_lost' });
          break;
        }

        const pending = await reprocessPendingWorkEventsForOrg({
          orgId,
          limit: maxPendingEvents,
          dryRun,
        });
        summary.work_events_reprocessed += pending.scanned;
        summary.work_events_resolved += pending.resolved;
        if (pending.errors > 0) {
          summary.errors.push({
            org_id: orgId,
            error: `pending_event_reprocess_errors:${pending.errors}`,
          });
        }

        const orgWorkItemLimit = Math.min(batchSize, remainingWorkItemBudget);
        const workItemIds = await listDueWorkItemIdsForOrg(orgId, orgWorkItemLimit);
        summary.scanned_work_items += workItemIds.length;
        claimedItems += workItemIds.length;
        remainingWorkItemBudget -= workItemIds.length;

        if (workItemIds.length) {
          const { data: dueRows } = await supabaseAdmin
            .from('work_items')
            .select('due_at')
            .eq('org_id', orgId)
            .in('id', workItemIds)
            .not('due_at', 'is', null)
            .order('due_at', { ascending: true })
            .limit(1);
          const dueAt = (dueRows?.[0] as { due_at?: string } | undefined)?.due_at;
          if (dueAt && (!oldestDueAt || String(dueAt) < oldestDueAt)) oldestDueAt = String(dueAt);
        }

        if (!dryRun && workItemIds.length) {
          try {
            const reminderPolicies = await resolveOperationalCommunicationPolicies(
              orgId,
              businessYmd(new Date()),
            );
            const reminderCandidateIndex = await loadReminderCandidateIndex(orgId, workItemIds);
            const outcomes = await recomputeWorkItemsSlaStatusBatch(orgId, workItemIds, {
              actorUserId: null,
              auditOnStatusChange: true,
              reminderPolicies,
              reminderCandidateIndex,
            });
            summary.recomputed_sla += outcomes.length;
            for (const outcome of outcomes) {
              summary.reminders_created += outcome.reminders.created_candidate_ids.length;
              if (outcome.escalation.created) summary.escalations_created += 1;
              if (
                outcome.reminders.created_candidate_ids.length === 0 &&
                !outcome.escalation.created
              ) {
                noOpItems += 1;
              }
            }
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e ?? 'unknown_error');
            summary.errors.push({ org_id: orgId, error: msg });
          }
        } else if (workItemIds.length === 0) {
          noOpItems += 1;
        }

        const wake = await wakeExpiredSnoozedReminderCandidates({
          orgId,
          limit: batchSize,
          dryRun,
        });
        summary.snoozed_woken += wake.woken;

        if (!dryRun) {
          const { data: sideEffectRenewed, error: sideEffectRenewError } = await supabaseAdmin.rpc(
            'platform_job_renew_lease',
            {
              p_job_key: 'scheduler:work_engine',
              p_holder: leaseHolder,
              p_ttl_seconds: 900,
            },
          );
          if (sideEffectRenewError) throw sideEffectRenewError;
          if (shouldAbortSchedulerAfterLeaseRenew(sideEffectRenewed as { renewed?: boolean } | null)) {
            summary.errors.push({ error: 'lease_lost' });
            break;
          }
          const actorUserId = await pickSchedulerActorUserId(orgId);
          if (actorUserId) {
            const bridgeCtx = buildSchedulerIncomeBridgeContext(orgId, actorUserId);
            const allowNewIncome = await orgAllowsNewIncomeSideEffects(orgId);
            if (allowNewIncome && (dailyDue || overdueInvoiceOrgSet.has(orgId))) {
              await scanAndEmitIncomeInvoiceOverdueForOrg(orgId, bridgeCtx);
            }

            // Existing collection work items still evaluate (recovery), no client send.
            const collectionReminders = await scanCollectionReminderCandidatesForOrg({
              orgId,
              actorUserId,
              dryRun: false,
            });
            summary.collection_reminder_items_scanned += collectionReminders.work_items_scanned;
            summary.collection_reminders_created += collectionReminders.reminders_created;
            summary.reminders_created += collectionReminders.reminders_created;
            if (collectionReminders.errors > 0) {
              summary.errors.push({
                org_id: orgId,
                error: `collection_reminder_scan_errors:${collectionReminders.errors}`,
              });
            }

            if (allowNewIncome) {
              const recurring = await runWorkEngineRecurringDocumentScheduler({
                org_id: orgId,
                batch_size: batchSize,
                dry_run: false,
                scheduler_ctx: bridgeCtx,
              });
              summary.recurring_profiles_scanned += recurring.recurring_profiles_scanned;
              summary.recurring_profiles_due += recurring.recurring_profiles_due;
              summary.recurring_drafts_created += recurring.recurring_drafts_created;
              summary.recurring_failures += recurring.recurring_failures;
            }

            const sendFollowup = await scanRecurringDocumentSendFollowupsForOrg({
              orgId,
              dryRun: false,
              schedulerCtx: bridgeCtx,
            });
            summary.recurring_send_followups_emitted += sendFollowup.followups_emitted;
          }
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e ?? 'unknown_error');
        summary.errors.push({ org_id: orgId, error: msg });
      }
    }

    summary.completed_at = new Date().toISOString();
    summary.ok = summary.errors.length === 0;
    const timing = getRequestTimingSnapshot();
    const publicMetrics = composeSchedulerPublicMetrics({
      scanned: summary.scanned_orgs + summary.scanned_work_items,
      claimed: claimedItems,
      succeeded:
        summary.reminders_created +
        summary.escalations_created +
        summary.snoozed_woken +
        summary.recurring_drafts_created +
        summary.collection_reminders_created +
        summary.recurring_send_followups_emitted +
        summary.work_events_resolved,
      failed: summary.recurring_failures + summary.errors.length,
      noOp: noOpItems,
      skipped: summary.skipped,
      pending: Math.max(0, summary.work_events_reprocessed - summary.work_events_resolved),
      startedAtMs: Date.parse(startedAtIso),
      completedAtMs: Date.parse(summary.completed_at),
      dbRequestCount: timing?.calls ?? null,
      oldestDueAtIso: oldestDueAt,
      nowMs: Date.now(),
    });
    summary.scanned = publicMetrics.scanned;
    summary.claimed = publicMetrics.claimed;
    summary.processed = publicMetrics.processed;
    summary.succeeded = publicMetrics.succeeded;
    summary.failed = publicMetrics.failed;
    summary.no_op = publicMetrics.no_op;
    summary.pending = publicMetrics.pending;
    summary.duration_ms = publicMetrics.duration_ms;
    summary.db_request_count = publicMetrics.db_request_count;
    summary.oldest_due_age_ms = publicMetrics.oldest_due_age_ms;
    if (!dryRun) {
      await writeAudit({
        organizationId: params?.org_id ?? null,
        actorUserId: null,
        moduleCode: 'work_engine',
        entityType: 'scheduler_run',
        entityId: runId,
        action: AUDIT_ACTIONS.WORK_ENGINE_SCHEDULER_RUN,
        payload: { ...summary },
      });
    }
    console.info('[scheduler][result]', {
      correlation_id: summary.correlation_id,
      run_id: summary.run_id,
      started_at: summary.started_at,
      completed_at: summary.completed_at,
      scanned: summary.scanned,
      claimed: summary.claimed,
      processed: summary.processed,
      succeeded: summary.succeeded,
      failed: summary.failed,
      no_op: summary.no_op,
      skipped: summary.skipped,
      pending: summary.pending,
      duration_ms: summary.duration_ms,
      db_request_count: summary.db_request_count,
      oldest_due_age: summary.oldest_due_age_ms,
      run_mode: summary.run_mode,
      daily_reconciliation: summary.daily_reconciliation,
      trigger_source: summary.trigger_source,
      deploy_marker: resolveApiDeployMarker(),
    });

    const nextDaily = dailyDue
      ? jerusalemCalendarParts(new Date()).date
      : cursor.last_daily_jerusalem_date;
    await supabaseAdmin.rpc('platform_job_set_cursor', {
      p_job_key: 'scheduler:work_engine',
      p_holder: leaseHolder,
      p_last_cursor: formatSchedulerCursor({
        last_org: lastOrg ?? cursor.last_org,
        last_daily_jerusalem_date: nextDaily,
      }),
    });
    noteSchedulerActivity(summary.ok && summary.errors.length === 0);
    return summary;
  } finally {
    activeSchedulerRun = null;
    await supabaseAdmin.rpc('platform_job_release_lease', {
      p_job_key: 'scheduler:work_engine',
      p_holder: leaseHolder,
    });
  }
}

function emptySummary(opts: {
  skipped: boolean;
  skipped_reason: string;
  run_context_key: string;
  dry_run: boolean;
  correlation_id?: string;
}): WorkEngineSchedulerRunSummary {
  const now = new Date().toISOString();
  return {
    ok: true,
    run_id: randomUUID(),
    correlation_id: resolveCorrelationId(opts.correlation_id ?? null),
    started_at: now,
    completed_at: now,
    run_context_key: opts.run_context_key,
    dry_run: opts.dry_run,
    skipped: opts.skipped,
    skipped_reason: opts.skipped_reason,
    scanned_orgs: 0,
    scanned_work_items: 0,
    work_events_reprocessed: 0,
    work_events_resolved: 0,
    recomputed_sla: 0,
    reminders_created: 0,
    escalations_created: 0,
    snoozed_woken: 0,
    recurring_profiles_scanned: 0,
    recurring_profiles_due: 0,
    recurring_drafts_created: 0,
    recurring_failures: 0,
    recurring_send_followups_emitted: 0,
    collection_reminder_items_scanned: 0,
    collection_reminders_created: 0,
    scanned: 0,
    claimed: 0,
    processed: 0,
    succeeded: 0,
    failed: 0,
    no_op: 0,
    pending: 0,
    duration_ms: 0,
    db_request_count: null,
    oldest_due_age_ms: null,
    run_mode: 'auto',
    daily_reconciliation: false,
    trigger_source: schedulerTriggerFromContext(opts.run_context_key),
    errors: [],
  };
}
