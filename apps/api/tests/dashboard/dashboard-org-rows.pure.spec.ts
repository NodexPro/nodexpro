import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DASHBOARD_ORG_ROW_PAGE, planOrgRowFollowUpPages } from '../../src/domains/dashboard/dashboard-org-rows.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));

test('one short first page needs no follow-up requests', () => {
  assert.deepEqual(
    planOrgRowFollowUpPages({ pageSize: 500, firstPageLength: 12, totalCount: 12 }),
    { offsets: [], drainSequentially: false },
  );
});

test('exact count schedules remaining PostgREST pages in parallel, plus a drain page when the last page is full', () => {
  assert.deepEqual(
    planOrgRowFollowUpPages({ pageSize: 500, firstPageLength: 500, totalCount: 1200 }),
    { offsets: [500, 1000], drainSequentially: false },
  );
  assert.deepEqual(
    planOrgRowFollowUpPages({ pageSize: 500, firstPageLength: 500, totalCount: 1000 }),
    { offsets: [500, 1000], drainSequentially: false },
  );
});

test('missing count falls back to sequential drain instead of guessing page count', () => {
  assert.deepEqual(
    planOrgRowFollowUpPages({ pageSize: 500, firstPageLength: 500, totalCount: null }),
    { offsets: [500], drainSequentially: true },
  );
});

test('office scans share one paged helper and parallelize remaining pages', () => {
  const helper = readFileSync(join(dir, '../../src/domains/dashboard/dashboard-org-rows.ts'), 'utf8');
  const provider = readFileSync(
    join(dir, '../../src/domains/dashboard/providers/dashboard-office.provider.ts'),
    'utf8',
  );
  const lists = readFileSync(
    join(dir, '../../src/domains/dashboard/dashboard-office-lists.service.ts'),
    'utf8',
  );
  assert.equal(DASHBOARD_ORG_ROW_PAGE, 500);
  assert.match(helper, /count: 'exact'/);
  assert.match(helper, /Promise\.all\(/);
  assert.match(helper, /drainSequentially/);
  assert.match(provider, /fetchAllOrgRows/);
  assert.match(lists, /fetchAllOrgRows/);
  assert.doesNotMatch(provider, /async function fetchAllOrgRows/);
  assert.doesNotMatch(lists, /async function fetchAllOrgRows/);
});
