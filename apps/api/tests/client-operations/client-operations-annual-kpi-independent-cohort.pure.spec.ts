/**
 * Annual KPI cube — independent yearly cohort (A ∪ B).
 * A = currently active non-archived clients matching annual applicability.
 * B = unique clients with a registered submitted annual report for the tax year.
 * Fails on month-coupled inactivity / monthly activeSafe / operational-period filing filters.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  annualKpiSubmittedPairsFromFacts,
  buildAnnualKpiRowInputs,
  buildReportingDashboard,
  buildReportingKpiCards,
  uniqueAnnualKpiSubmittedClientIds,
  type AnnualKpiPopulationSeed,
} from '../../src/domains/client-operations/client-operations-reporting-dashboard.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));

function annualCard(
  seeds: readonly AnnualKpiPopulationSeed[],
  pairs: ReadonlyArray<{ client_id: string; tax_year: number }>,
  taxYear = 2025,
) {
  const rows = buildAnnualKpiRowInputs({
    taxYear,
    seeds,
    submittedClientIds: uniqueAnnualKpiSubmittedClientIds({ taxYear, pairs }),
  });
  return buildReportingKpiCards([], { annualRows: rows, annualTaxYear: taxYear }).find((c) => c.id === 'annual');
}

function seed(input: {
  id: string;
  opened?: string | null;
  inactive?: boolean;
  archived?: boolean;
  created?: string;
}): AnnualKpiPopulationSeed {
  return {
    client_id: input.id,
    created_at: input.created ?? '2026-01-01T00:00:00.000Z',
    business_opened_on: input.opened === undefined ? '2025-06-01' : input.opened,
    office_inactive: input.inactive === true,
    is_archived: input.archived === true,
  };
}

function submittedFact(
  clientId: string,
  extra: {
    tax_year?: number;
    submitted_on?: string | null;
    tab_scope?: string | null;
    status?: string | null;
    filed_in_operational_period_key?: string;
  } = {},
) {
  return {
    client_id: clientId,
    tax_year: extra.tax_year ?? 2025,
    submitted_on: extra.submitted_on === undefined ? '2026-11-15' : extra.submitted_on,
    tab_scope: extra.tab_scope === undefined ? 'annual_report' : extra.tab_scope,
    status: extra.status === undefined ? 'submitted' : extra.status,
    filed_in_operational_period_key: extra.filed_in_operational_period_key,
  };
}

/** Synthetic office matching the locked 2025 A∪B shape: 78 applicable active ∪ 45 filers = 83/45. */
function locked2025Office() {
  const applicableActive = Array.from({ length: 78 }, (_, i) => seed({ id: `a${i + 1}` }));
  const openedAfterUnfiled = Array.from({ length: 5 }, (_, i) =>
    seed({ id: `late-open-${i + 1}`, opened: '2026-03-01' }),
  );
  const openedAfterFiled = Array.from({ length: 3 }, (_, i) =>
    seed({ id: `late-filed-${i + 1}`, opened: '2026-04-01' }),
  );
  const inactiveFiled = [seed({ id: 'inactive-filed-1', inactive: true }), seed({ id: 'inactive-filed-2', inactive: true })];
  const inactiveUnfiled = [
    seed({ id: 'inactive-open-1', inactive: true }),
    seed({ id: 'inactive-open-2', inactive: true }),
    seed({ id: 'inactive-open-3', inactive: true }),
  ];
  const seeds = [
    ...applicableActive,
    ...openedAfterUnfiled,
    ...openedAfterFiled,
    ...inactiveFiled,
    ...inactiveUnfiled,
  ];
  const filedClients = [
    ...applicableActive.slice(0, 40).map((row) => row.client_id),
    ...openedAfterFiled.map((row) => row.client_id),
    ...inactiveFiled.map((row) => row.client_id),
  ];
  const facts = [
    ...filedClients.slice(0, 43).map((id) =>
      submittedFact(id, { submitted_on: '2026-11-15', filed_in_operational_period_key: '2026-11' }),
    ),
    ...filedClients.slice(43).map((id) =>
      submittedFact(id, { submitted_on: '2026-12-13', filed_in_operational_period_key: '2026-12' }),
    ),
    submittedFact('other-year', { tax_year: 2024, submitted_on: '2025-11-01' }),
    submittedFact('capital-only', { tab_scope: 'capital_declaration' }),
  ];
  return { seeds, facts, pairs: annualKpiSubmittedPairsFromFacts(facts) };
}

test('locked 2025 cohort is 83/45 remaining 38; 43 November + 2 December filings are 45 unique clients', () => {
  const office = locked2025Office();
  assert.equal(uniqueAnnualKpiSubmittedClientIds({ taxYear: 2025, pairs: office.pairs }).size, 45);
  assert.equal(uniqueAnnualKpiSubmittedClientIds({ taxYear: 2024, pairs: office.pairs }).size, 1);
  assert.equal(uniqueAnnualKpiSubmittedClientIds({ taxYear: 2026, pairs: office.pairs }).size, 0);
  const nov = annualCard(office.seeds, office.pairs);
  const dec = annualCard(office.seeds, office.pairs);
  assert.equal(nov?.submitted_count, 45);
  assert.equal(nov?.total_count, 83);
  assert.equal(nov?.remaining_count, 38);
  assert.deepEqual(
    { submitted: nov?.submitted_count, total: nov?.total_count },
    { submitted: dec?.submitted_count, total: dec?.total_count },
  );
});

test('sequential 2025 regression: add / file / inactivate / unfile / switch month', () => {
  const office = locked2025Office();
  let seeds = [...office.seeds];
  let pairs = [...office.pairs];

  const start = annualCard(seeds, pairs);
  assert.equal(start?.total_count, 83);
  assert.equal(start?.submitted_count, 45);

  seeds = [...seeds, seed({ id: 'new-opened-2025', opened: '2025-08-01' })];
  const step1 = annualCard(seeds, pairs);
  assert.equal(step1?.total_count, 84);
  assert.equal(step1?.submitted_count, 45);

  seeds = [...seeds, seed({ id: 'new-opened-2026', opened: '2026-02-01' })];
  const step2 = annualCard(seeds, pairs);
  assert.equal(step2?.total_count, 84);
  assert.equal(step2?.submitted_count, 45);

  seeds = [...seeds, seed({ id: 'new-opened-2025-b', opened: '2025-09-15' })];
  const step3 = annualCard(seeds, pairs);
  assert.equal(step3?.total_count, 85);
  assert.equal(step3?.submitted_count, 45);

  pairs = [...pairs, { client_id: 'a41', tax_year: 2025 }];
  const step4 = annualCard(seeds, pairs);
  assert.equal(step4?.total_count, 85);
  assert.equal(step4?.submitted_count, 46);

  seeds = seeds.map((row) => (row.client_id === 'a1' ? { ...row, office_inactive: true } : row));
  const step5 = annualCard(seeds, pairs);
  assert.equal(step5?.total_count, 85);
  assert.equal(step5?.submitted_count, 46);

  seeds = seeds.map((row) => (row.client_id === 'a42' ? { ...row, office_inactive: true } : row));
  const step6 = annualCard(seeds, pairs);
  assert.equal(step6?.total_count, 84);
  assert.equal(step6?.submitted_count, 46);

  pairs = pairs.filter((row) => row.client_id !== 'a2');
  const step7 = annualCard(seeds, pairs);
  assert.equal(step7?.total_count, 84);
  assert.equal(step7?.submitted_count, 45);

  const novTab = annualCard(seeds, pairs);
  const decTab = annualCard(seeds, pairs);
  assert.deepEqual(
    { submitted: novTab?.submitted_count, total: novTab?.total_count },
    { submitted: decTab?.submitted_count, total: decTab?.total_count },
  );
  assert.equal(novTab?.total_count, 84);
  assert.equal(novTab?.submitted_count, 45);
});

test('unfiling an inactive client drops them from both counters', () => {
  const seeds = [
    seed({ id: 'active-open' }),
    seed({ id: 'inactive-filed', inactive: true }),
  ];
  const withFiling = annualCard(seeds, [{ client_id: 'inactive-filed', tax_year: 2025 }]);
  const afterUnfile = annualCard(seeds, []);
  assert.equal(withFiling?.total_count, 2);
  assert.equal(withFiling?.submitted_count, 1);
  assert.equal(afterUnfile?.total_count, 1);
  assert.equal(afterUnfile?.submitted_count, 0);
});

test('filing a client who opened after the tax year adds them to both counters', () => {
  const seeds = [seed({ id: 'applicable' }), seed({ id: 'opened-2026', opened: '2026-05-01' })];
  const before = annualCard(seeds, []);
  const after = annualCard(seeds, [{ client_id: 'opened-2026', tax_year: 2025 }]);
  assert.equal(before?.total_count, 1);
  assert.equal(before?.submitted_count, 0);
  assert.equal(after?.total_count, 2);
  assert.equal(after?.submitted_count, 1);
});

test('archiving a client with a filed report keeps the filing in both counters', () => {
  const live = [seed({ id: 'filed' }), seed({ id: 'open' })];
  const archived = [seed({ id: 'filed', archived: true }), seed({ id: 'open' })];
  const pairs = [{ client_id: 'filed', tax_year: 2025 }];
  const before = annualCard(live, pairs);
  const after = annualCard(archived, pairs);
  assert.equal(before?.submitted_count, 1);
  assert.equal(after?.submitted_count, 1);
  assert.equal(after?.total_count, 2);
});

test('pending and inactive unsubmitted clients are not in set A', () => {
  const card = annualCard(
    [
      seed({ id: 'active' }),
      seed({ id: 'inactive', inactive: true }),
      seed({ id: 'pending', inactive: true }),
    ],
    [],
  );
  assert.equal(card?.total_count, 1);
  assert.equal(card?.submitted_count, 0);
});

test('annual KPI is identical on every monthly tab including later inactivity', () => {
  const seeds: AnnualKpiPopulationSeed[] = [
    seed({ id: 'filed-then-inactive', inactive: true }),
    seed({ id: 'active-filed' }),
    seed({ id: 'active-open' }),
  ];
  const pairs = annualKpiSubmittedPairsFromFacts([
    submittedFact('filed-then-inactive'),
    submittedFact('active-filed', { submitted_on: '2026-12-01', filed_in_operational_period_key: '2026-12' }),
  ]);
  const nov = annualCard(
    seeds.map((row) => ({ ...row, office_inactive: row.client_id === 'filed-then-inactive' ? false : row.office_inactive })),
    pairs,
  );
  const dec = annualCard(seeds, pairs);
  assert.deepEqual(
    { submitted: nov?.submitted_count, total: nov?.total_count },
    { submitted: dec?.submitted_count, total: dec?.total_count },
  );
  assert.equal(nov?.submitted_count, 2);
  assert.equal(nov?.total_count, 3);
});

test('changing live office inactivity does not drop an already submitted annual report', () => {
  const card = annualCard([seed({ id: 'filed', inactive: true })], [{ client_id: 'filed', tax_year: 2025 }]);
  assert.equal(card?.submitted_count, 1);
  assert.equal(card?.total_count, 1);
});

test('a new filing increases the 2025 counter by 1; unmark decreases by 1', () => {
  const seeds = [seed({ id: 'a' }), seed({ id: 'b' })];
  const before = annualCard(seeds, [{ client_id: 'a', tax_year: 2025 }]);
  const afterFile = annualCard(seeds, [
    { client_id: 'a', tax_year: 2025 },
    { client_id: 'b', tax_year: 2025 },
  ]);
  const afterUnfile = annualCard(seeds, [{ client_id: 'a', tax_year: 2025 }]);
  assert.equal(before?.submitted_count, 1);
  assert.equal(afterFile?.submitted_count, 2);
  assert.equal(afterUnfile?.submitted_count, 1);
  assert.equal(before?.total_count, 2);
  assert.equal(afterFile?.total_count, 2);
});

test('duplicate submission rows for the same client and year count once', () => {
  const pairs = annualKpiSubmittedPairsFromFacts([
    submittedFact('dup', { submitted_on: '2026-11-01' }),
    submittedFact('dup', { submitted_on: '2026-11-02' }),
  ]);
  assert.equal(pairs.length, 1);
  const card = annualCard([seed({ id: 'dup' })], pairs);
  assert.equal(card?.submitted_count, 1);
  assert.equal(card?.total_count, 1);
});

test('another tax year and הצהרת הון do not change the selected year counter', () => {
  const seeds = [seed({ id: 'y2025' }), seed({ id: 'y2026' }), seed({ id: 'capital' })];
  const pairs = annualKpiSubmittedPairsFromFacts([
    submittedFact('y2025'),
    submittedFact('y2026', { tax_year: 2026 }),
    submittedFact('capital', { tab_scope: 'capital_declaration' }),
    submittedFact('y2025', { tax_year: 2024 }),
  ]);
  const kpi2025 = annualCard(seeds, pairs, 2025);
  const kpi2026 = annualCard(seeds, pairs, 2026);
  assert.equal(kpi2025?.submitted_count, 1);
  assert.equal(kpi2026?.submitted_count, 1);
  assert.equal(kpi2025?.total_count, 3);
});

test('rows without submitted_on or non-submitted status are not in the numerator', () => {
  const pairs = annualKpiSubmittedPairsFromFacts([
    submittedFact('ok'),
    submittedFact('no-date', { submitted_on: null }),
    submittedFact('draft', { status: 'draft' }),
    submittedFact('cancelled', { status: 'cancelled' }),
  ]);
  assert.deepEqual(pairs, [{ client_id: 'ok', tax_year: 2025 }]);
});

test('historical dashboard still uses the independent annual cohort', () => {
  const rows = buildAnnualKpiRowInputs({
    taxYear: 2025,
    seeds: [seed({ id: 'h' })],
    submittedClientIds: new Set(['h']),
  });
  const dashboard = buildReportingDashboard({
    rows: [],
    previous_periods: { incomplete_count: 0, overdue_count: 0, periods: [] },
    sort_by: null,
    kpi_filter: null,
    selected_period_key: '2024-01',
    annual_rows: rows,
    annual_tax_year: 2025,
  });
  const annual = dashboard.kpi_cards.find((c) => c.id === 'annual');
  assert.equal(annual?.submitted_count, 1);
  assert.equal(annual?.total_count, 1);
});

test('registry GET and command refresh share one independent annual loader with live office status', () => {
  const registry = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations.service.ts'),
    'utf8',
  );
  assert.match(registry, /export async function refreshClientOperationsRegistryAfterMutation/);
  assert.match(
    registry,
    /return listClientOperationsRegistry\(ctx, query, \{\s*mutatedClientId: options\?\.mutatedClientId \?\? null,/,
  );
  assert.match(registry, /const loadedAnnualKpi = await loadAnnualKpiPopulationInputs\(\{/);
  assert.doesNotMatch(registry, /annual_kpi_population_complete/);
  assert.doesNotMatch(registry, /operationalPeriodKey: input\.selectedPeriodKey/);
  const loader = registry.slice(registry.indexOf('async function loadAnnualKpiPopulationInputs'));
  const loaderBody = loader.slice(0, loader.indexOf('async function loadClientOfficeStatusFacts'));
  assert.doesNotMatch(loaderBody, /selectedPeriodKey/);
  assert.doesNotMatch(loaderBody, /filed_in_operational_period_key/);
  assert.doesNotMatch(loaderBody, /buildClientOperationsRowWorkPresentation/);
  assert.doesNotMatch(loaderBody, /loadClientOfficeInactivityIntervals/);
  assert.doesNotMatch(loaderBody, /\.eq\('is_archived',\s*false\)/);
  assert.match(loaderBody, /eq\('organization_id', input\.orgId\)/);
  assert.match(loaderBody, /authorizedClientIds/);
  assert.match(loaderBody, /normalizeClientOfficeWorkStatus\(row\.status\) !== 'active'/);
  assert.match(loaderBody, /eq\('organization_id', input\.organizationId\)/);
  assert.match(loaderBody, /tab_scope/);
  assert.match(loaderBody, /status/);
  assert.match(registry, /annual_rows: annualKpiRows/);
});
