import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rotateOrgIds } from '../../src/domains/work-engine/work-engine.scheduler.pure.js';
import { shouldAbortSchedulerAfterLeaseRenew } from '../../src/shared/platform-job-lease.pure.js';

test('rotateOrgIds starts after the cursor so a large office cannot starve the next org', () => {
  const orgs = ['large-office', 'small-a', 'small-b'];
  assert.deepEqual(rotateOrgIds(orgs, 'large-office'), ['small-a', 'small-b', 'large-office']);
  assert.deepEqual(rotateOrgIds(orgs, null), orgs);
  assert.deepEqual(rotateOrgIds(orgs, 'missing'), orgs);
  assert.deepEqual(rotateOrgIds([], 'large-office'), []);
});

test('stolen or expired lease aborts further scheduler side effects', () => {
  assert.equal(shouldAbortSchedulerAfterLeaseRenew({ renewed: true }), false);
  assert.equal(shouldAbortSchedulerAfterLeaseRenew({ renewed: false }), true);
  assert.equal(shouldAbortSchedulerAfterLeaseRenew({}), true);
  assert.equal(shouldAbortSchedulerAfterLeaseRenew(null), true);
});

test('Work Engine and DocFlow schedulers stop the org loop after a failed renew', () => {
  const we = readFileSync(
    new URL('../../src/domains/work-engine/work-engine.scheduler.service.ts', import.meta.url),
    'utf8',
  );
  const df = readFileSync(
    new URL('../../src/domains/docflow/docflow-communication-scheduler.service.ts', import.meta.url),
    'utf8',
  );
  assert.match(we, /shouldAbortSchedulerAfterLeaseRenew/);
  assert.match(we, /lease_lost/);
  assert.match(we, /platform_job_renew_lease/);
  assert.match(df, /shouldAbortSchedulerAfterLeaseRenew/);
  assert.match(df, /lease_lost/);
});
