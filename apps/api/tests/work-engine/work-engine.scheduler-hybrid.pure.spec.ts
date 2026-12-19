import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  composeSchedulerPublicMetrics,
  formatSchedulerCursor,
  isDailyReconciliationDue,
  jerusalemCalendarParts,
  mergeUniqueOrgIds,
  orgHasRetryableUnmappedEvents,
  parseSchedulerCursor,
  recurringSendFollowupStillDue,
  rotateOrgIds,
  schedulerEmptyDueSet,
  schedulerTriggerFromContext,
  selectDueWorkItemIds,
  workItemHasUnperformedDueAction,
  type DueClaimObligation,
  type DueClaimReminderCandidate,
  type DueClaimReminderWorkflow,
  type DueClaimWorkItem,
} from '../../src/domains/work-engine/work-engine.scheduler.pure.js';

test('jerusalem DST: 03:00 stays on Asia/Jerusalem wall clock', () => {
  const winter = jerusalemCalendarParts(new Date('2026-01-15T01:00:00.000Z'));
  assert.equal(winter.date, '2026-01-15');
  assert.equal(winter.hour, 3);
  const summer = jerusalemCalendarParts(new Date('2026-07-15T00:00:00.000Z'));
  assert.equal(summer.date, '2026-07-15');
  assert.equal(summer.hour, 3);
});

test('daily catch-up runs after a missed day even before 03:00', () => {
  const now = new Date('2026-12-19T23:30:00.000Z');
  assert.equal(
    isDailyReconciliationDue({ now, lastDailyJerusalemDate: '2026-12-17' }),
    true,
  );
  assert.equal(
    isDailyReconciliationDue({ now: new Date('2026-12-19T00:30:00.000Z'), lastDailyJerusalemDate: '2026-12-18' }),
    false,
  );
  assert.equal(isDailyReconciliationDue({ now: new Date('2026-12-19T01:05:00.000Z'), lastDailyJerusalemDate: '2026-12-18' }), true);
  assert.equal(isDailyReconciliationDue({ now: new Date('2026-12-19T01:05:00.000Z'), lastDailyJerusalemDate: '2026-12-19' }), false);
  assert.equal(isDailyReconciliationDue({ now: new Date('2026-12-19T01:05:00.000Z'), lastDailyJerusalemDate: null }), true);
});

test('cursor JSON preserves org fairness and daily date', () => {
  const encoded = formatSchedulerCursor({ last_org: 'org-b', last_daily_jerusalem_date: '2026-12-19' });
  assert.deepEqual(parseSchedulerCursor(encoded), {
    last_org: 'org-b',
    last_daily_jerusalem_date: '2026-12-19',
  });
  assert.deepEqual(parseSchedulerCursor('org-a'), {
    last_org: 'org-a',
    last_daily_jerusalem_date: null,
  });
  assert.deepEqual(rotateOrgIds(['org-a', 'org-b'], parseSchedulerCursor(encoded).last_org), ['org-a', 'org-b']);
});

test('public metrics do not alias processed to scanned profiles', () => {
  const metrics = composeSchedulerPublicMetrics({
    scanned: 44,
    claimed: 0,
    succeeded: 0,
    failed: 0,
    noOp: 44,
    skipped: false,
    pending: 0,
    startedAtMs: 0,
    completedAtMs: 137881,
    dbRequestCount: 3,
    oldestDueAtIso: null,
    nowMs: 137881,
  });
  assert.equal(metrics.processed, 0);
  assert.equal(metrics.succeeded, 0);
  assert.equal(metrics.no_op, 44);
  assert.equal(metrics.duration_ms, 137881);
  assert.equal(schedulerEmptyDueSet(metrics), true);
  assert.equal(schedulerTriggerFromContext('github_actions'), 'github_actions');
  assert.equal(schedulerTriggerFromContext('scheduler:work_engine'), 'http_cron');
});

test('scheduler uses due-claim, one Country Pack load per org, and honest metrics', () => {
  const scheduler = readFileSync(
    new URL('../../src/domains/work-engine/work-engine.scheduler.service.ts', import.meta.url),
    'utf8',
  );
  assert.match(scheduler, /work_engine_scheduler_due_org_ids/);
  assert.match(scheduler, /work_engine_scheduler_due_work_item_ids/);
  assert.match(scheduler, /loadReminderCandidateIndex/);
  assert.match(scheduler, /resolveOperationalCommunicationPolicies/);
  assert.match(scheduler, /orgAllowsNewIncomeSideEffects/);
  assert.match(scheduler, /allowNewIncome && \(dailyDue \|\| overdueInvoiceOrgSet.has\(orgId\)\)/);
  assert.match(scheduler, /listDueWorkItemIdsForOrg/);
  assert.match(scheduler, /listDueSchedulerOrgIds/);
  assert.match(scheduler, /listOverdueInvoiceSchedulerOrgIds/);
  assert.match(scheduler, /composeCollectibleAfterCredit/);
  assert.match(scheduler, /accounting_payment_allocations/);
  assert.match(scheduler, /income_document_credit_links/);
  assert.match(scheduler, /remaining_receivable > 0\.005/);
  assert.match(scheduler, /mergeUniqueOrgIds/);
  assert.match(scheduler, /scanAndEmitIncomeInvoiceOverdueForOrg/);
  assert.match(scheduler, /overdueInvoiceOrgSet.has\(orgId\)/);
  assert.doesNotMatch(scheduler, /listActiveWorkItemIdsForOrg/);
  assert.doesNotMatch(scheduler, /work_engine_scheduler_org_ids/);
  assert.match(scheduler, /composeSchedulerPublicMetrics/);
  assert.deepEqual(mergeUniqueOrgIds(['b', 'a'], ['a', 'c']), ['a', 'b', 'c']);
  const metricsIdx = scheduler.indexOf('const publicMetrics = composeSchedulerPublicMetrics');
  const auditIdx = scheduler.indexOf('action: AUDIT_ACTIONS.WORK_ENGINE_SCHEDULER_RUN');
  assert.ok(metricsIdx > 0 && auditIdx > metricsIdx);
  assert.match(scheduler, /if \(!dryRun\) \{\s*await writeAudit/);
  assert.doesNotMatch(scheduler, /if \(!dryRun && orgIds\.length > 0\)/);
});

test('due-claim SQL is set-based unperformed action-time, not a per-item scalar', () => {
  const sql = readFileSync(
    new URL('../../../../supabase/migrations/294_work_engine_scheduler_due_claim.sql', import.meta.url),
    'utf8',
  );
  assert.match(sql, /work_engine_scheduler_due_org_ids/);
  assert.match(sql, /work_engine_scheduler_due_work_item_ids/);
  assert.match(sql, /work_engine_scheduler_due_item_rows/);
  assert.match(sql, /drop function if exists public\.work_engine_scheduler_item_has_unperformed_action/);
  assert.doesNotMatch(sql, /create or replace function public\.work_engine_scheduler_item_has_unperformed_action/);
  assert.doesNotMatch(sql, /has_unperformed_action\(wi/);
  assert.match(sql, /from public\.work_sla_obligations o/);
  assert.match(sql, /from public\.organization_country_settings s/);
  assert.match(sql, /from public\.work_reminder_candidates c/);
  assert.match(sql, /idx_work_items_org_open_sla/);
  assert.match(sql, /idx_work_items_org_breached_open/);
  assert.match(sql, /wi\.sla_status not in \('overdue', 'breached'\)/);
  assert.match(sql, /wi\.sla_status not in \('due_soon', 'overdue', 'breached'\)/);
  assert.match(sql, /wi\.work_state not in \('escalated', 'done', 'archived'\)/);
  assert.match(sql, /due_soon_threshold_minutes/);
  assert.match(sql, /lv\.value_key = 'comm\.reminder\.policy'/);
  assert.match(sql, /rs\.effective_from/);
  assert.match(sql, /v\.effective_from/);
  assert.match(sql, /wf ->> 'workflow_type' = 'response_sla' and o\.kind = 'response'/);
  assert.match(sql, /processing_outcome = 'accepted_pending_mapping'/);
  assert.match(sql, /recurring_document_send_followup/);
  assert.match(sql, /stale_priority/);
  assert.match(sql, /snoozed_until <= p_now/);
  assert.match(sql, /advance_days/);
  assert.match(sql, /idx_work_items_due_at_active/);
  assert.match(sql, /service_role/);
  assert.doesNotMatch(sql, /interval '30 days'/);
  assert.doesNotMatch(sql, /due_at <= p_now \+ p_look_ahead/);
  assert.doesNotMatch(sql, /unknown_event_mapping/);
  assert.doesNotMatch(sql, /missing_period_key/);
  assert.doesNotMatch(sql, /from public\.work_items wi\s+where wi\.work_state not in \('done', 'archived'\)\s+and public\./);
});

test('migration 295 adds overdue tax-invoice orgs to due_org_ids and is service_role only', () => {
  const sql = readFileSync(
    new URL('../../../../supabase/migrations/295_work_engine_scheduler_overdue_invoice_orgs.sql', import.meta.url),
    'utf8',
  );
  assert.match(sql, /idx_income_documents_overdue_invoice_org/);
  assert.match(sql, /document_type = 'tax_invoice'/);
  assert.match(sql, /due_date < \(\(p_now at time zone 'Asia\/Jerusalem'\)::date\)/);
  assert.match(sql, /accounting_base_income_invoice_original_amount/);
  assert.match(sql, /accounting_payment_allocations/);
  assert.match(sql, /income_document_credit_links/);
  assert.match(sql, /reversal_of_allocation_id is null/);
  assert.match(sql, /l\.status = 'issued'/);
  assert.match(sql, /> 0\.005/);
  assert.match(sql, /work_engine_scheduler_due_org_ids/);
  assert.match(sql, /grant execute on function public\.work_engine_scheduler_due_org_ids/);
  assert.match(sql, /revoke all on function public\.work_engine_scheduler_due_org_ids/);
  assert.doesNotMatch(sql, /grant execute[^\n]+to authenticated/);
});

const nowMs = Date.parse('2026-12-19T16:00:00.000Z');

const responseWorkflow: DueClaimReminderWorkflow = {
  workflow_type: 'response_sla',
  enabled: true,
  anchor: 'obligation_starts_at',
  cadence_steps: [{ step_key: 'response_t0', offset_minutes: 0 }],
};

function overdueItem(overrides: Partial<DueClaimWorkItem> = {}): DueClaimWorkItem {
  return {
    id: 'item-overdue',
    work_state: 'assigned',
    sla_status: 'on_track',
    due_at: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

function overdueObligation(overrides: Partial<DueClaimObligation> = {}): DueClaimObligation {
  return {
    work_item_id: 'item-overdue',
    kind: 'response',
    status: 'active',
    paused_at: null,
    starts_at: '2026-11-01T10:00:00.000Z',
    due_at: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

test('overdue unclosed item is claimed until arrived actions complete, then not reprocessed', () => {
  const item = overdueItem();
  const obligation = overdueObligation();
  const claim = (state: {
    item: DueClaimWorkItem;
    obligations: DueClaimObligation[];
    candidates: DueClaimReminderCandidate[];
  }) =>
    workItemHasUnperformedDueAction({
      nowMs,
      item: state.item,
      obligations: state.obligations,
      reminderPolicyEffective: true,
      reminderWorkflows: [responseWorkflow],
      reminderCandidates: state.candidates,
    });

  assert.equal(
    claim({ item, obligations: [obligation], candidates: [] }),
    true,
    'overdue item with open SLA/reminder actions is due',
  );

  const afterActions = {
    item: overdueItem({ sla_status: 'breached', work_state: 'escalated' }),
    obligations: [overdueObligation({ status: 'breached' })],
    candidates: [
      {
        work_item_id: 'item-overdue',
        workflow_type: 'response_sla',
        step_key: 'response_t0',
        status: 'pending_review',
        snoozed_until: null,
      },
    ],
  };
  for (const run of [1, 2, 3]) {
    assert.equal(
      claim(afterActions),
      false,
      `scheduler run ${run} must not reprocess unchanged overdue item`,
    );
  }
});

test('new due task is claimed while completed overdue items stay out of the batch', () => {
  const completedOverdue: DueClaimWorkItem[] = Array.from({ length: 60 }, (_, i) =>
    overdueItem({
      id: `old-${String(i).padStart(2, '0')}`,
      sla_status: 'breached',
      work_state: 'escalated',
    }),
  );
  const completedObligations: DueClaimObligation[] = completedOverdue.map((item) =>
    overdueObligation({ work_item_id: item.id, status: 'breached' }),
  );
  const completedCandidates: DueClaimReminderCandidate[] = completedOverdue.map((item) => ({
    work_item_id: item.id,
    workflow_type: 'response_sla',
    step_key: 'response_t0',
    status: 'pending_review',
    snoozed_until: null,
  }));
  const fresh: DueClaimWorkItem = {
    id: 'item-new-due',
    work_state: 'assigned',
    sla_status: 'on_track',
    due_at: '2026-12-19T16:30:00.000Z',
  };
  const freshObligation: DueClaimObligation = {
    work_item_id: 'item-new-due',
    kind: 'response',
    status: 'active',
    paused_at: null,
    starts_at: '2026-12-19T15:30:00.000Z',
    due_at: '2026-12-19T16:30:00.000Z',
  };

  const selected = selectDueWorkItemIds({
    nowMs,
    items: [...completedOverdue, fresh],
    obligations: [...completedObligations, freshObligation],
    reminderPolicyEffective: true,
    reminderWorkflows: [responseWorkflow],
    reminderCandidates: completedCandidates,
    limit: 50,
  });
  assert.deepEqual(selected, ['item-new-due']);
});

test('large idle active set with no arrived actions yields an empty due batch', () => {
  const idle: DueClaimWorkItem[] = Array.from({ length: 400 }, (_, i) => ({
    id: `idle-${String(i).padStart(3, '0')}`,
    work_state: 'assigned',
    sla_status: 'on_track',
    due_at: '2026-12-21T10:00:00.000Z',
  }));
  const idleObligations: DueClaimObligation[] = idle.map((item) => ({
    work_item_id: item.id,
    kind: 'response',
    status: 'active',
    paused_at: null,
    starts_at: '2026-12-19T10:00:00.000Z',
    due_at: '2026-12-21T10:00:00.000Z',
  }));
  const selected = selectDueWorkItemIds({
    nowMs,
    items: idle,
    obligations: idleObligations,
    reminderPolicyEffective: false,
    reminderWorkflows: [],
    reminderCandidates: [],
    limit: 50,
  });
  assert.deepEqual(selected, []);
});

test('inapplicable Country Pack workflow does not keep claiming a work item', () => {
  const item = overdueItem({
    sla_status: 'breached',
    work_state: 'escalated',
    due_at: '2026-12-19T18:00:00.000Z',
  });
  const reviewOnly: DueClaimReminderWorkflow = {
    workflow_type: 'review_sla',
    enabled: true,
    anchor: 'obligation_starts_at',
    cadence_steps: [{ step_key: 'review_t0', offset_minutes: 0 }],
  };
  assert.equal(
    workItemHasUnperformedDueAction({
      nowMs,
      item,
      obligations: [overdueObligation({ status: 'active', due_at: '2026-12-20T10:00:00.000Z' })],
      reminderPolicyEffective: true,
      reminderWorkflows: [reviewOnly],
      reminderCandidates: [],
    }),
    false,
  );
});

test('due-soon is not reclaimed after sla_status already moved', () => {
  const item: DueClaimWorkItem = {
    id: 'item-soon',
    work_state: 'assigned',
    sla_status: 'due_soon',
    due_at: '2026-12-19T16:30:00.000Z',
  };
  const obligation: DueClaimObligation = {
    work_item_id: 'item-soon',
    kind: 'response',
    status: 'active',
    paused_at: null,
    starts_at: '2026-12-19T16:00:00.000Z',
    due_at: '2026-12-19T16:30:00.000Z',
  };
  assert.equal(
    workItemHasUnperformedDueAction({
      nowMs,
      item,
      obligations: [obligation],
      reminderPolicyEffective: false,
      reminderWorkflows: [],
      reminderCandidates: [],
    }),
    false,
  );
});

test('permanent mapping failures are not due-set retryable; followup drops after action markers', () => {
  assert.equal(orgHasRetryableUnmappedEvents(['unknown_event_mapping', 'missing_period_key']), false);
  assert.equal(orgHasRetryableUnmappedEvents(['accepted_pending_mapping']), true);
  assert.equal(
    recurringSendFollowupStillDue({
      approvedAtMs: nowMs - 3 * 86_400_000,
      nowMs,
      delayDays: 2,
      hasFollowupWorkItem: true,
      hasDeliveryRecord: false,
    }),
    false,
  );
  assert.equal(
    recurringSendFollowupStillDue({
      approvedAtMs: nowMs - 3 * 86_400_000,
      nowMs,
      delayDays: 2,
      hasFollowupWorkItem: false,
      hasDeliveryRecord: true,
    }),
    false,
  );
  assert.equal(
    recurringSendFollowupStillDue({
      approvedAtMs: nowMs - 3 * 86_400_000,
      nowMs,
      delayDays: 2,
      hasFollowupWorkItem: false,
      hasDeliveryRecord: false,
    }),
    true,
  );
});

