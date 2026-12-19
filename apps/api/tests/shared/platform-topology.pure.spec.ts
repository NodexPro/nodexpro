import test from 'node:test';
import assert from 'node:assert/strict';
import { PLATFORM_TOPOLOGY, awsColocationPlan } from '../../src/shared/platform-topology.pure.js';

test('recorded topology does not invent the API compute region or authorize a move', () => {
  assert.equal(PLATFORM_TOPOLOGY.web_edge, 'fra1');
  assert.equal(PLATFORM_TOPOLOGY.supabase_pooler, 'aws-0-eu-central-1');
  assert.equal(PLATFORM_TOPOLOGY.api_compute_region, 'unconfirmed');
  assert.equal(PLATFORM_TOPOLOGY.monthly_budget_usd, 55);
  assert.equal(PLATFORM_TOPOLOGY.target_cloud, 'aws');
  const plan = awsColocationPlan();
  assert.equal(plan.requires_agreement, true);
  assert.equal(plan.monthly_budget_usd, 55);
  assert.ok(plan.colocate.includes('api_compute'));
});
