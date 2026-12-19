import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  computeSlaStatusFromObligations,
  decideSlaPersist,
  slaDueAtUnchanged,
  slaPersistNeeded,
  slaSideEffectsAfterPersist,
} from '../../src/domains/work-engine/work-engine.sla.pure.js';
import { shouldAutoEscalateForSla } from '../../src/domains/work-engine/work-engine.escalation.logic.js';

const dir = dirname(fileURLToPath(import.meta.url));
const POLICY = { due_soon_threshold_minutes: 60 };
const NOW = Date.parse('2026-12-14T12:00:00.000Z');

test('SLA status math is unchanged for none / on_track / due_soon / overdue / breached', () => {
  assert.equal(computeSlaStatusFromObligations([], POLICY, NOW), 'none');
  assert.equal(
    computeSlaStatusFromObligations(
      [{ status: 'active', paused_at: null, due_at: '2026-12-14T18:00:00.000Z' }],
      POLICY,
      NOW,
    ),
    'on_track',
  );
  assert.equal(
    computeSlaStatusFromObligations(
      [{ status: 'active', paused_at: null, due_at: '2026-12-14T12:30:00.000Z' }],
      POLICY,
      NOW,
    ),
    'due_soon',
  );
  assert.equal(
    computeSlaStatusFromObligations(
      [{ status: 'active', paused_at: null, due_at: '2026-12-14T11:00:00.000Z' }],
      POLICY,
      NOW,
    ),
    'overdue',
  );
  assert.equal(
    computeSlaStatusFromObligations(
      [{ status: 'breached', paused_at: null, due_at: '2026-12-14T11:00:00.000Z' }],
      POLICY,
      NOW,
    ),
    'breached',
  );
});

test('identical sla_status and equivalent due_at do not need a persist', () => {
  assert.equal(
    slaDueAtUnchanged('2026-12-14T10:00:00+00:00', '2026-12-14T10:00:00.000Z'),
    true,
  );
  assert.equal(
    slaPersistNeeded({
      previousStatus: 'on_track',
      nextStatus: 'on_track',
      currentDue: '2026-12-14T10:00:00+00:00',
      primaryDue: '2026-12-14T10:00:00.000Z',
    }),
    false,
  );
});

test('status change or real due_at change still persists', () => {
  assert.equal(
    slaPersistNeeded({
      previousStatus: 'on_track',
      nextStatus: 'due_soon',
      currentDue: '2026-12-14T10:00:00.000Z',
      primaryDue: '2026-12-14T10:00:00.000Z',
    }),
    true,
  );
  assert.equal(
    slaPersistNeeded({
      previousStatus: 'on_track',
      nextStatus: 'on_track',
      currentDue: '2026-12-14T10:00:00.000Z',
      primaryDue: '2026-12-14T11:00:00.000Z',
    }),
    true,
  );
});

test('unchanged sla_status still evaluates reminders and escalation after persist skip', () => {
  const sla = readFileSync(join(dir, '../../src/domains/work-engine/work-engine.sla.service.ts'), 'utf8');
  assert.match(sla, /slaSideEffectsAfterPersist/);
  assert.match(sla, /apply_work_item_sla_fields/);
  assert.match(sla, /recomputeWorkItemsSlaStatusBatch/);
  assert.match(sla, /markDueActiveObligationsBreachedForWorkItems/);
  assert.deepEqual(slaSideEffectsAfterPersist('skip_unchanged'), {
    auditStatusChange: false,
    evaluateRemindersAndEscalation: true,
  });
  assert.match(sla, /sideEffects.auditStatusChange && nextStatus !== previousStatus/);
  const persistSkip = sla.indexOf('slaPersistNeeded');
  const remindersAt = sla.indexOf('await evaluateRemindersForWorkItem');
  const followupScan = readFileSync(
    join(dir, '../../src/domains/work-engine/work-engine.scheduler.service.ts'),
    'utf8',
  );
  assert.ok(remindersAt > persistSkip);
  assert.match(followupScan, /scanRecurringDocumentSendFollowupsForOrg/);
  assert.match(followupScan, /recomputeWorkItemsSlaStatusBatch/);
  assert.match(followupScan, /platform_job_renew_lease/);
  assert.equal(
    shouldAutoEscalateForSla({
      work_state: 'assigned',
      sla_status: 'breached',
      has_breached_obligation: false,
    }),
    true,
  );
  assert.equal(
    shouldAutoEscalateForSla({
      work_state: 'waiting_client',
      sla_status: 'on_track',
      has_breached_obligation: false,
    }),
    false,
  );
});

test('parallel SLA writes skip stale overwrite using version, sla_status, and due_at', () => {
  const due = '2026-12-14T10:00:00.000Z';
  const snapshot = { version: 3, status: 'on_track', due };
  const first = decideSlaPersist({
    persistNeeded: true,
    observedVersion: snapshot.version,
    rowVersion: snapshot.version,
    observedStatus: snapshot.status,
    rowStatus: snapshot.status,
    observedDue: snapshot.due,
    rowDue: snapshot.due,
  });
  assert.equal(first, 'apply');
  snapshot.status = 'due_soon';
  const second = decideSlaPersist({
    persistNeeded: true,
    observedVersion: 3,
    rowVersion: snapshot.version,
    observedStatus: 'on_track',
    rowStatus: snapshot.status,
    observedDue: due,
    rowDue: snapshot.due,
  });
  assert.equal(second, 'skip_stale');
  assert.equal(
    decideSlaPersist({
      persistNeeded: true,
      observedVersion: 3,
      rowVersion: 4,
      observedStatus: 'on_track',
      rowStatus: 'on_track',
      observedDue: due,
      rowDue: due,
    }),
    'skip_stale',
  );
  assert.equal(
    decideSlaPersist({
      persistNeeded: true,
      observedVersion: 3,
      rowVersion: 3,
      observedStatus: 'on_track',
      rowStatus: 'on_track',
      observedDue: due,
      rowDue: '2026-12-14T11:00:00.000Z',
    }),
    'skip_stale',
  );
  assert.equal(
    decideSlaPersist({
      persistNeeded: false,
      observedVersion: 3,
      rowVersion: 3,
      observedStatus: 'on_track',
      rowStatus: 'on_track',
      observedDue: due,
      rowDue: due,
    }),
    'skip_unchanged',
  );
});

test('skip_stale after a parallel command version bump still evaluates reminders, escalation, and follow-up', () => {
  const due = '2026-12-14T10:00:00.000Z';
  assert.equal(
    decideSlaPersist({
      persistNeeded: true,
      observedVersion: 5,
      rowVersion: 6,
      observedStatus: 'on_track',
      rowStatus: 'on_track',
      observedDue: due,
      rowDue: due,
    }),
    'skip_stale',
  );
  assert.deepEqual(slaSideEffectsAfterPersist('skip_stale'), {
    auditStatusChange: false,
    evaluateRemindersAndEscalation: true,
  });
  assert.deepEqual(slaSideEffectsAfterPersist('skip_unchanged'), {
    auditStatusChange: false,
    evaluateRemindersAndEscalation: true,
  });
  assert.deepEqual(slaSideEffectsAfterPersist('apply'), {
    auditStatusChange: true,
    evaluateRemindersAndEscalation: true,
  });
  const sla = readFileSync(join(dir, '../../src/domains/work-engine/work-engine.sla.service.ts'), 'utf8');
  const persistAt = sla.indexOf('persistDecision = updated');
  const remindersAt = sla.indexOf('await evaluateRemindersForWorkItem');
  const escalationAt = sla.indexOf('await evaluateEscalationsForWorkItem');
  assert.ok(persistAt > 0 && remindersAt > persistAt && escalationAt > remindersAt);
  assert.doesNotMatch(sla, /stale_sla_persist/);
  const reminder = readFileSync(join(dir, '../../src/domains/work-engine/work-engine.reminder.service.ts'), 'utf8');
  const escalation = readFileSync(join(dir, '../../src/domains/work-engine/work-engine.escalation.service.ts'), 'utf8');
  assert.match(reminder, /loadWorkItemForReminderEvaluation/);
  assert.match(reminder, /params\.workItem/);
  assert.match(escalation, /loadWorkItemForEscalation/);
  assert.match(escalation, /params\.workItem/);
  assert.match(sla, /resolveWorkTypePoliciesBatch/);
  assert.match(sla, /loadOrgMembersForAutoEscalation/);
  const scheduler = readFileSync(join(dir, '../../src/domains/work-engine/work-engine.scheduler.service.ts'), 'utf8');
  const slaCall = scheduler.indexOf('await recomputeWorkItemsSlaStatusBatch');
  const followupCall = scheduler.indexOf('await scanRecurringDocumentSendFollowupsForOrg');
  assert.ok(slaCall > 0 && followupCall > slaCall);
});

test('migration 267 updates only when values differ and stays service_role', () => {
  const sql = readFileSync(join(dir, '../../../../supabase/migrations/267_apply_work_item_sla_fields.sql'), 'utf8');
  const sla = readFileSync(join(dir, '../../src/domains/work-engine/work-engine.sla.service.ts'), 'utf8');
  assert.match(sql, /sla_status is distinct from p_sla_status/);
  assert.match(sql, /due_at is distinct from p_due_at/);
  assert.match(sql, /and org_id = p_org_id/);
  assert.match(sql, /and version = p_expected_version/);
  assert.match(sql, /sla_status is not distinct from p_observed_sla_status/);
  assert.match(sql, /due_at is not distinct from p_observed_due_at/);
  assert.match(sql, /grant execute on function public.apply_work_item_sla_fields/);
  assert.match(
    sql,
    /revoke all on function public.apply_work_item_sla_fields\(uuid, uuid, text, timestamptz, integer, text, timestamptz\) from anon, authenticated/i,
  );
  assert.doesNotMatch(sql, /version = version \+ 1/);
  assert.doesNotMatch(sql, /response_sla_minutes/);
  assert.doesNotMatch(sql, /due_soon_threshold/);
  assert.match(sla, /p_expected_version: args.expectedVersion/);
  assert.match(sla, /p_observed_sla_status: args.observedStatus/);
  assert.match(sla, /p_observed_due_at: args.observedDue/);
});

test('migrations 265-267 stay compatible with current production API', () => {
  const m265 = readFileSync(join(dir, '../../../../supabase/migrations/265_audit_log_action_indexes.sql'), 'utf8');
  const m266 = readFileSync(
    join(dir, '../../../../supabase/migrations/266_platform_observability_runtime_and_disk_io.sql'),
    'utf8',
  );
  const diskIo = readFileSync(join(dir, '../../src/shared/performance-disk-io.read.ts'), 'utf8');
  const sla = readFileSync(join(dir, '../../src/domains/work-engine/work-engine.sla.service.ts'), 'utf8');
  assert.match(m265, /create index if not exists/);
  assert.doesNotMatch(m265, /drop table/i);
  assert.match(m266, /create or replace function public.platform_observability_disk_io_facts\(\)/);
  assert.match(m266, /create or replace function public.platform_observability_runtime_facts\(\)/);
  assert.doesNotMatch(m266, /drop function public.platform_observability_disk_io_facts/);
  assert.match(diskIo, /isSupabaseMissingRpcError\(error, PLATFORM_OBSERVABILITY_DISK_IO_FACTS_RPC\)/);
  assert.match(diskIo, /isSupabaseMissingRpcError\(error, PLATFORM_OBSERVABILITY_RUNTIME_FACTS_RPC\)/);
  assert.match(sla, /isSupabaseMissingRpcError\(error, APPLY_WORK_ITEM_SLA_FIELDS_RPC\)/);
});
