/**
 * Dashboard overview loads office SQL families in parallel instead of a waterfall.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const office = readFileSync(
  join(dir, '../../src/domains/dashboard/providers/dashboard-office.provider.ts'),
  'utf8',
);
const routes = readFileSync(join(dir, '../../src/domains/dashboard/dashboard.routes.ts'), 'utf8');
const dash = readFileSync(join(dir, '../../../web/src/pages/Dashboard.tsx'), 'utf8');

test('office overview fetches clients, fees, attention, and deadlines together', () => {
  assert.match(
    office,
    /const \[clients, feePack, attentionPack, reportingDeadlines\] = await Promise\.all\(/,
  );
  assert.match(office, /mappedClientsP\.then\(\(mapped\) => loadOfficeUpcomingDeadlines\(ctx, locale, today\.date, mapped\)\)/);
  assert.match(office, /countWorkItems\(\{ orgId, allowIds, listKey: 'overdue'/);
  assert.match(office, /client_fee_agreements/);
  assert.match(routes, /Server-Timing/);
  assert.match(routes, /timings\.join/);
});

test('reporting deadline SQL families and client-id chunks run in parallel', () => {
  const lists = readFileSync(
    join(dir, '../../src/domains/dashboard/dashboard-office-lists.service.ts'),
    'utf8',
  );
  assert.match(lists, /const taxRowsPromise = fetchOrgRowsForClientIds/);
  assert.match(lists, /const filingsPromise = loadFiledReportingObligations/);
  assert.match(lists, /const \[officeControlDeadlines, ruleset\] = await Promise\.all\(/);
  assert.match(lists, /const \[calendarPack, taxRows, filings\] = await Promise\.all\(/);
  assert.match(lists, /loadFiledReportingObligations/);
  assert.match(lists, /chunkIds\(liveClientIds, 80\)\.map\(async \(chunk\) => \{/);
  assert.match(lists, /chunkIds\(clientIds, 80\)\.map\(async \(chunk\) => \{/);
  assert.match(lists, /preloadedClients \?\? await authorizedClients\(ctx\)/);
});

test('Dashboard still reads one overview aggregate and does not stitch extra GETs', () => {
  assert.match(dash, /dashboardOverview\(\)/);
  assert.match(dash, /period=\$\{encodeURIComponent\(period\)\}/);
  assert.doesNotMatch(dash, /moduleClientOperationsCase|fetchWorkEngineQueueAggregate/);
  const fetchBlock = dash.slice(dash.indexOf('useEffect(() => {'), dash.indexOf('const office = overview'));
  assert.equal([...fetchBlock.matchAll(/dashboardOverview\(\)/g)].length, 1);
});
