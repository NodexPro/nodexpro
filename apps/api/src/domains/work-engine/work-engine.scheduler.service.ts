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
import { runWorkEngineRecurringDocumentScheduler } from './work-engine-invoice-retainer.scheduler.service.js';
import { scanRecurringDocumentSendFollowupsForOrg } from './work-engine-invoice-retainer-send-followup.scheduler.service.js';
import { scanCollectionReminderCandidatesForOrg } from './work-engine-collection-reminder.scheduler.service.js';
import type { RequestContext } from '../../shared/context.js';
import { wakeExpiredSnoozedReminderCandidates } from './work-engine.reminder-review.service.js';
import { recomputeWorkItemsSlaStatusBatch } from './work-engine.sla.service.js';
import { resolveApiDeployMarker } from '../income/income-issue-diagnostic.js';
import { resolveCorrelationId } from '../../shared/observability.js';
import { isBackgroundLoadAllowed } from '../../shared/resilience-circuit.service.js';
import { noteSchedulerActivity } from '../../shared/independent-diagnostics-counters.js';
import { rotateOrgIds } from './work-engine.scheduler.pure.js';
import { shouldAbortSchedulerAfterLeaseRenew } from '../../shared/platform-job-lease.pure.js';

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
  errors: Array<{ org_id?: string; work_item_id?: string; work_event_id?: string; error: string }>;
};

type SchedulerRunLock = {
  runId: string;
  startedAt: number;
};

let activeSchedulerRun: SchedulerRunLock | null = null;

async function listSchedulerOrgIds(singleOrgId?: string): Promise<string[]> {
  if (singleOrgId?.trim()) return [singleOrgId.trim()];

  const { data, error } = await supabaseAdmin.rpc('work_engine_scheduler_org_ids');
  if (error) throw error;
  if (Array.isArray(data)) {
    return data.map((id) => String(id ?? '').trim()).filter(Boolean);
  }
  return [];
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

async function listActiveWorkItemIdsForOrg(
  orgId: string,
  limit: number,
): Promise<string[]> {
  const { data, error } = await supabaseAdmin
    .from('work_items')
    .select('id')
    .eq('org_id', orgId)
    .not('work_state', 'in', '(done,archived)')
    .order('updated_at', { ascending: true })
    .limit(limit);
  if (error) throw error;
  return (data ?? []).map((r) => String((r as { id: string }).id));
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
    errors: [],
  };

  try {
    const orgIds = rotateOrgIds(
      await listSchedulerOrgIds(params?.org_id),
      String((lease as { last_cursor?: string | null } | null)?.last_cursor ?? '').trim() || null,
    );
    summary.scanned_orgs = orgIds.length;
    let lastOrg: string | null = null;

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
        const workItemIds = await listActiveWorkItemIdsForOrg(orgId, orgWorkItemLimit);
        summary.scanned_work_items += workItemIds.length;
        remainingWorkItemBudget -= workItemIds.length;

        if (!dryRun && workItemIds.length) {
          try {
            const outcomes = await recomputeWorkItemsSlaStatusBatch(orgId, workItemIds, {
              actorUserId: null,
              auditOnStatusChange: true,
            });
            summary.recomputed_sla += outcomes.length;
            for (const outcome of outcomes) {
              summary.reminders_created += outcome.reminders.created_candidate_ids.length;
              if (outcome.escalation.created) summary.escalations_created += 1;
            }
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e ?? 'unknown_error');
            summary.errors.push({ org_id: orgId, error: msg });
          }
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
            await scanAndEmitIncomeInvoiceOverdueForOrg(orgId, bridgeCtx);

            // INV-4B — after intake, evaluate collection follow-up reminder candidates
            // with batched Accounting Base debt truth (no send).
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

    summary.completed_at = new Date().toISOString();
    summary.ok = summary.errors.length === 0;
    console.info('[scheduler][result]', {
      correlation_id: summary.correlation_id,
      run_id: summary.run_id,
      started_at: summary.started_at,
      completed_at: summary.completed_at,
      processed: summary.scanned_work_items + summary.recurring_profiles_scanned,
      succeeded: summary.recurring_drafts_created,
      failed: summary.recurring_failures + summary.errors.length,
      skipped: summary.skipped,
      deploy_marker: resolveApiDeployMarker(),
    });

    if (lastOrg) {
      await supabaseAdmin.rpc('platform_job_set_cursor', {
        p_job_key: 'scheduler:work_engine',
        p_holder: leaseHolder,
        p_last_cursor: lastOrg,
      });
    }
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
    errors: [],
  };
}
