import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  composeSchedulerPublicMetrics,
  formatSchedulerCursor,
  isDailyReconciliationDue,
  jerusalemCalendarParts,
  parseSchedulerCursor,
  rotateOrgIds,
  schedulerEmptyDueSet,
  schedulerTriggerFromContext,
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
  assert.match(scheduler, /dailyDue && allowNewIncome/);
  assert.match(scheduler, /composeSchedulerPublicMetrics/);
  assert.match(scheduler, /if \(!dryRun && orgIds\.length > 0\)/);
});

test('due-claim SQL is action-time, not a 30-day lookahead', () => {
  const sql = readFileSync(
    new URL('../../../../supabase/migrations/294_work_engine_scheduler_due_claim.sql', import.meta.url),
    'utf8',
  );
  assert.match(sql, /work_engine_scheduler_due_org_ids/);
  assert.match(sql, /work_engine_scheduler_due_work_item_ids/);
  assert.match(sql, /wi\.due_at <= p_now/);
  assert.match(sql, /o\.due_at <= p_now/);
  assert.match(sql, /due_soon_threshold_minutes/);
  assert.match(sql, /offset_minutes/);
  assert.match(sql, /not exists \(/);
  assert.match(sql, /snoozed_until <= p_now/);
  assert.match(sql, /advance_days/);
  assert.match(sql, /idx_work_items_due_at_active/);
  assert.match(sql, /service_role/);
  assert.doesNotMatch(sql, /interval '30 days'/);
  assert.doesNotMatch(sql, /due_at <= p_now \+ p_look_ahead/);
  assert.doesNotMatch(sql, /work_state not in \('done', 'archived'\)\s+union/);
});
