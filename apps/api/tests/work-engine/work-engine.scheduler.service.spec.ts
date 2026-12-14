import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PENDING_MAPPING_PROCESSING_OUTCOMES } from '../../src/domains/work-engine/work-engine.event-mapping.service.js';
import { shouldAutoEscalateForSla } from '../../src/domains/work-engine/work-engine.escalation.logic.js';

test('PENDING_MAPPING_PROCESSING_OUTCOMES includes legacy umbrella string', () => {
  assert.ok(PENDING_MAPPING_PROCESSING_OUTCOMES.includes('accepted_pending_mapping'));
  assert.ok(PENDING_MAPPING_PROCESSING_OUTCOMES.includes('unknown_event_mapping'));
});

test('persistPendingWorkEventForScheduler writes the scheduler-retryable pending outcome', () => {
  const intakeSrc = readFileSync(
    new URL('../../src/domains/work-engine/work-engine.event-intake.service.ts', import.meta.url),
    'utf8',
  );
  assert.match(intakeSrc, /export async function persistPendingWorkEventForScheduler/);
  assert.match(
    intakeSrc,
    /insertIntakeEventRow\(v, null, 'accepted_pending_mapping'\)/,
  );
  assert.match(intakeSrc, /Callers must not swallow this error/);
  assert.match(intakeSrc, /export async function retractUnmappedPendingWorkEvent/);
  assert.match(intakeSrc, /\.is\('work_item_id', null\)/);
});

test('scheduler escalation hook predicate stays SLA-only for MVP', () => {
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
