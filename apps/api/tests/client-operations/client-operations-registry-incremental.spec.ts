import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ensureMutatedClientsInRegistryRows,
  runExclusiveByKey,
  spliceClientRowIntoRegistryMaterialization,
  SINGLE_CLIENT_REGISTRY_REFRESH_COMMANDS,
} from '../../src/domains/client-operations/client-operations-registry-incremental.pure.js';
import {
  buildClientNeedingSetup,
  clientReportingSetupGaps,
} from '../../src/domains/client-operations/client-operations-reporting-setup-gaps.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(dir, rel), 'utf8');

type Row = { client_id: string; mark: number };

function mat(rows: Row[]) {
  return { built_rows: rows, stage_timings: {} as Record<string, number>, materialized_at_ms: 1 };
}

test('splice replaces the mutated row and keeps neighbors', () => {
  const cached = mat([
    { client_id: 'a', mark: 0 },
    { client_id: 'b', mark: 0 },
    { client_id: 'c', mark: 0 },
  ]);
  const rebuilt = mat([{ client_id: 'b', mark: 1 }]);
  const next = spliceClientRowIntoRegistryMaterialization(cached, rebuilt, 'b');
  assert.deepEqual(
    next.built_rows.map((r) => r.client_id),
    ['a', 'b', 'c'],
  );
  assert.equal(next.built_rows[1]?.mark, 1);
  assert.equal(next.stage_timings?.incremental_client_refresh, 1);
});

test('splice removes a row that the rebuilt aggregate filtered out', () => {
  const cached = mat([
    { client_id: 'a', mark: 1 },
    { client_id: 'b', mark: 0 },
  ]);
  const rebuilt = mat([]);
  const next = spliceClientRowIntoRegistryMaterialization(cached, rebuilt, 'a');
  assert.deepEqual(
    next.built_rows.map((r) => r.client_id),
    ['b'],
  );
});

test('splice refreshes clients_needing_setup for the mutated client only', () => {
  const emptyGap = clientReportingSetupGaps({
    business_type: null,
    vat_type: null,
    vat_frequency: null,
    vat_due_type: null,
  });
  const gapA = buildClientNeedingSetup({ client_id: 'a', display_name: 'A', gap: emptyGap });
  const gapB = buildClientNeedingSetup({ client_id: 'b', display_name: 'B', gap: emptyGap });
  const cached = {
    ...mat([
      { client_id: 'a', mark: 0 },
      { client_id: 'b', mark: 0 },
    ]),
    clients_needing_setup: [gapA, gapB],
  };
  const rebuilt = {
    ...mat([{ client_id: 'b', mark: 1 }]),
    clients_needing_setup: [] as typeof cached.clients_needing_setup,
  };
  const next = spliceClientRowIntoRegistryMaterialization(cached, rebuilt, 'b');
  assert.deepEqual(
    next.clients_needing_setup?.map((row) => row.client_id),
    ['a'],
  );
  assert.equal(next.clients_needing_setup?.[0]?.display_name, 'A');
  assert.match(next.clients_needing_setup?.[0]?.settings_href ?? '', /tab=taxes/);
  assert.ok((next.clients_needing_setup?.[0]?.missing_settings.length ?? 0) > 0);
});

test('splice inserts a newly matching client at the end', () => {
  const cached = mat([{ client_id: 'a', mark: 0 }]);
  const rebuilt = mat([{ client_id: 'z', mark: 1 }]);
  const next = spliceClientRowIntoRegistryMaterialization(cached, rebuilt, 'z');
  assert.deepEqual(
    next.built_rows.map((r) => r.client_id),
    ['a', 'z'],
  );
});

test('500-row splice stays well under a millisecond locally', () => {
  const cached = mat(Array.from({ length: 500 }, (_, i) => ({ client_id: `c${i}`, mark: 0 })));
  const rebuilt = mat([{ client_id: 'c250', mark: 1 }]);
  const started = Date.now();
  const next = spliceClientRowIntoRegistryMaterialization(cached, rebuilt, 'c250');
  const elapsed = Date.now() - started;
  assert.equal(next.built_rows[250]?.mark, 1);
  assert.equal(next.built_rows.length, 500);
  assert.ok(elapsed < 20, `splice of 500 rows took ${elapsed}ms`);
});

test('command path returns a full live aggregate without a process snapshot', () => {
  const custom = read('../../src/domains/client-operations/client-operations-registry-custom-columns.service.ts');
  const service = read('../../src/domains/client-operations/client-operations.service.ts');
  assert.match(custom, /refreshClientOperationsRegistryAfterMutation/);
  assert.match(custom, /mutatedClientId: incrementalRegistryClientId/);
  assert.match(custom, /SINGLE_CLIENT_REGISTRY_REFRESH_COMMANDS/);
  assert.match(service, /ensureMutatedClientsInRegistryRows/);
  assert.match(service, /buildReportingDashboard\(/);
  assert.match(service, /phase1EarlyPromise/);
  assert.match(service, /loadClientOperationsRegistryLiveRows/);
  assert.match(service, /spliceClientRowIntoRegistryMaterialization/);
  assert.doesNotMatch(service, /peekRegistryViewerSnapshot/);
  assert.doesNotMatch(service, /rememberRegistryViewerSnapshot/);
  assert.doesNotMatch(service, /reportingDashboardFromViewerSnapshot/);
  assert.doesNotMatch(service, /getOrBuild|materializationCache/);
  assert.doesNotMatch(custom, /invalidateClientOperationsRegistryMaterializationCache\(orgId\);\s*const responseQuery/);
  assert.ok(SINGLE_CLIENT_REGISTRY_REFRESH_COMMANDS.has('set_material_brought'));
  assert.ok(SINGLE_CLIENT_REGISTRY_REFRESH_COMMANDS.has('complete_ni_deductions_126_cycle'));
  assert.ok(SINGLE_CLIENT_REGISTRY_REFRESH_COMMANDS.has('mark_client_operations_obligation_reported'));
  assert.ok(SINGLE_CLIENT_REGISTRY_REFRESH_COMMANDS.has('confirm_client_operations_obligation_filed_with_payment'));
  assert.ok(SINGLE_CLIENT_REGISTRY_REFRESH_COMMANDS.has('confirm_client_operations_obligation_tax_payment'));
  assert.ok(SINGLE_CLIENT_REGISTRY_REFRESH_COMMANDS.has('attach_client_operations_filing_evidence'));
  assert.ok(SINGLE_CLIENT_REGISTRY_REFRESH_COMMANDS.has('save_client_operations_self_employed_ni'));
  assert.ok(SINGLE_CLIENT_REGISTRY_REFRESH_COMMANDS.has('ensure_client_operations_period_vat_obligation'));
  assert.ok(SINGLE_CLIENT_REGISTRY_REFRESH_COMMANDS.has('set_income_tax_deductions_file_inactive'));
  assert.ok(SINGLE_CLIENT_REGISTRY_REFRESH_COMMANDS.has('set_national_insurance_deductions_file_inactive'));
  assert.equal(SINGLE_CLIENT_REGISTRY_REFRESH_COMMANDS.has('copy_client_operations_user_period_data'), false);
});

test('mutated client stays in the command aggregate after search or KPI filter-out', () => {
  const service = read('../../src/domains/client-operations/client-operations.service.ts');
  assert.match(service, /ensureMutatedClientsInRegistryRows/);
  const filtered = [{ client_id: 'kept' }];
  const built = [{ client_id: 'kept' }, { client_id: 'test4' }];
  assert.deepEqual(
    ensureMutatedClientsInRegistryRows(filtered, built, ['test4']).map((row) => row.client_id),
    ['test4', 'kept'],
  );
});

test('command refresh prefers body.operational_period_key so the returned aggregate matches the write', () => {
  const custom = read('../../src/domains/client-operations/client-operations-registry-custom-columns.service.ts');
  assert.match(
    custom,
    /if \(typeof body\.operational_period_key === 'string' && body\.operational_period_key\.trim\(\)\)/,
  );
  assert.match(custom, /responseQuery\.operational_period_key = operationalPeriodKeyFrom\(body\.operational_period_key\)/);
});

test('no-op ensure slots still returns a live full registry aggregate', () => {
  const custom = read('../../src/domains/client-operations/client-operations-registry-custom-columns.service.ts');
  assert.match(custom, /listClientOperationsRegistry\(ctx, responseQuery\)/);
  assert.doesNotMatch(custom, /materializationCache: true/);
});

test('splicing a process snapshot can drop a concurrent staff write — live path uses Postgres rows', () => {
  const t0 = mat([
    { client_id: 'a', mark: 0 },
    { client_id: 'b', mark: 0 },
  ]);
  const lost = spliceClientRowIntoRegistryMaterialization(t0, mat([{ client_id: 'b', mark: 1 }]), 'b');
  assert.equal(
    lost.built_rows.find((r) => r.client_id === 'a')?.mark,
    0,
    'B splicing T0 would drop a concurrent A write if A had already updated a',
  );
  const service = read('../../src/domains/client-operations/client-operations.service.ts');
  assert.match(service, /spliceClientRowIntoRegistryMaterialization/);
  assert.match(service, /upsertClientOperationsRegistryLiveRow/);
  assert.doesNotMatch(service, /peekRegistryViewerSnapshot/);
});

test('runExclusiveByKey serializes writers on one key', async () => {
  const order: number[] = [];
  await Promise.all([
    runExclusiveByKey('k', async () => {
      await new Promise((r) => setTimeout(r, 15));
      order.push(1);
    }),
    runExclusiveByKey('k', async () => {
      order.push(2);
    }),
  ]);
  assert.deepEqual(order, [1, 2]);
});

test('command refresh is live listClientOperationsRegistry without a deleted materialization cache', () => {
  const service = read('../../src/domains/client-operations/client-operations.service.ts');
  assert.match(service, /refreshClientOperationsRegistryAfterMutation/);
  assert.match(service, /return listClientOperationsRegistry\(ctx, query/);
  assert.doesNotMatch(service, /runExclusiveByKey\(snapshotKey/);
  assert.doesNotMatch(service, /peekRegistryViewerSnapshot/);
  assert.doesNotMatch(service, /runExclusiveByKey\(cacheKey/);
  assert.doesNotMatch(service, /clientOperationsRegistryMaterializationCache\.peek/);
  assert.doesNotMatch(service, /getOrBuild|materializationCache/);
});

test('VAT due display reuses dashboard calendar facts after phase 2', () => {
  const service = read('../../src/domains/client-operations/client-operations.service.ts');
  const phase2 = service.indexOf("markStage('phase2_presentation_loads'");
  const vat = service.indexOf('vatDueDisplayHeFromCalendarDueMap({');
  assert.ok(phase2 > 0 && vat > phase2);
  assert.doesNotMatch(service, /resolveVatDueDisplayByClientForRegistry/);
  assert.doesNotMatch(service, /vatDuePromise/);
});
