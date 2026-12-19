import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { leaseOwnershipHeld } from '../../src/domains/documents/document-processing-lease.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const sla = readFileSync(join(dir, '../../src/domains/work-engine/work-engine.sla.service.ts'), 'utf8');
const scheduler = readFileSync(join(dir, '../../src/domains/work-engine/work-engine.scheduler.service.ts'), 'utf8');

test('PERF-17 side effects use the persisted work item, not the pre-mutation row', () => {
  assert.match(sla, /persistDecision === 'apply'/);
  assert.match(sla, /sla_status: nextStatus/);
  assert.match(sla, /due_at: primaryDue/);
  assert.match(sla, /version: expectedVersion \+ 1/);
  assert.match(sla, /workItem: workItemForSideEffects/);
});

test('PERF-17 lease fencing: steal, expiry, and stale token fail closed', () => {
  const first = 'lease-worker-a';
  const stolen = 'lease-worker-b';
  assert.equal(leaseOwnershipHeld({ callerLease: first, rowLease: first }), true);
  assert.equal(leaseOwnershipHeld({ callerLease: first, rowLease: stolen }), false);
  assert.equal(leaseOwnershipHeld({ callerLease: first, rowLease: null }), false);
  assert.equal(leaseOwnershipHeld({ callerLease: null, rowLease: first }), false);
  assert.match(scheduler, /platform_job_renew_lease/);
  assert.match(scheduler, /leaseOwnershipHeld|renewed/);
});
