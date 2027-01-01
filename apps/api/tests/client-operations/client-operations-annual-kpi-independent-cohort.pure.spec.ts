/**
 * Annual KPI cube — independent yearly cohort.
 * Fails on month-coupled inactivity / monthly activeSafe population.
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

test('43 November filings plus 2 December filings are 45 unique 2025 clients', () => {
  const seeds: AnnualKpiPopulationSeed[] = [
    ...Array.from({ length: 80 }, (_, i) => ({
      client_id: `c${i + 1}`,
      created_at: '2026-01-01T00:00:00.000Z',
      business_opened_on: null,
    })),
    { client_id: 'c81', created_at: '2026-12-23T00:00:00.000Z', business_opened_on: null },
    { client_id: 'c82', created_at: '2026-12-23T00:00:00.000Z', business_opened_on: null },
  ];
  const facts = [
    ...Array.from({ length: 43 }, (_, i) => ({
      client_id: `c${i + 1}`,
      tax_year: 2025,
      submitted_on: '2026-11-15',
      tab_scope: 'annual_report' as const,
      filed_in_operational_period_key: '2026-11',
    })),
    {
      client_id: 'c81',
      tax_year: 2025,
      submitted_on: '2026-12-01',
      tab_scope: 'annual_report' as const,
      filed_in_operational_period_key: '2026-12',
    },
    {
      client_id: 'c82',
      tax_year: 2025,
      submitted_on: '2026-12-13',
      tab_scope: 'annual_report' as const,
      filed_in_operational_period_key: '2026-12',
    },
  ];
  const pairs = annualKpiSubmittedPairsFromFacts(facts);
  assert.equal(uniqueAnnualKpiSubmittedClientIds({ taxYear: 2025, pairs }).size, 45);
  const nov = annualCard(seeds, pairs);
  const dec = annualCard(seeds, pairs);
  assert.equal(nov?.submitted_count, 45);
  assert.equal(dec?.submitted_count, 45);
  assert.equal(nov?.total_count, dec?.total_count);
  assert.ok((nov?.total_count ?? 0) >= 45);
});

test('annual KPI is identical on every monthly tab including later inactivity', () => {
  const seeds: AnnualKpiPopulationSeed[] = [
    { client_id: 'filed-then-inactive', created_at: '2026-01-01T00:00:00.000Z', business_opened_on: null, office_inactive: true },
    { client_id: 'active-filed', created_at: '2026-01-01T00:00:00.000Z', business_opened_on: null, office_inactive: false },
    { client_id: 'active-open', created_at: '2026-01-01T00:00:00.000Z', business_opened_on: null, office_inactive: false },
  ];
  const pairs = annualKpiSubmittedPairsFromFacts([
    { client_id: 'filed-then-inactive', tax_year: 2025, submitted_on: '2026-11-20', tab_scope: 'annual_report' },
    { client_id: 'active-filed', tax_year: 2025, submitted_on: '2026-12-01', tab_scope: 'annual_report' },
  ]);
  const nov = annualCard(seeds.map((s) => ({ ...s, office_inactive: s.client_id === 'filed-then-inactive' ? false : s.office_inactive })), pairs);
  const dec = annualCard(seeds, pairs);
  assert.deepEqual(
    { submitted: nov?.submitted_count, total: nov?.total_count },
    { submitted: dec?.submitted_count, total: dec?.total_count },
  );
  assert.equal(nov?.submitted_count, 2);
  assert.equal(nov?.total_count, 3);
});

test('changing monthly office inactivity does not drop an already submitted annual report', () => {
  const seed: AnnualKpiPopulationSeed = {
    client_id: 'filed',
    created_at: '2026-01-01T00:00:00.000Z',
    business_opened_on: null,
    office_inactive: true,
  };
  const pairs = [{ client_id: 'filed', tax_year: 2025 }];
  const card = annualCard([seed], pairs);
  assert.equal(card?.submitted_count, 1);
  assert.equal(card?.total_count, 1);
});

test('a new filing increases the 2025 counter by 1; unmark decreases by 1', () => {
  const seeds: AnnualKpiPopulationSeed[] = [
    { client_id: 'a', created_at: '2026-01-01T00:00:00.000Z', business_opened_on: null },
    { client_id: 'b', created_at: '2026-01-01T00:00:00.000Z', business_opened_on: null },
  ];
  const before = annualCard(seeds, [{ client_id: 'a', tax_year: 2025 }]);
  const afterFile = annualCard(seeds, [
    { client_id: 'a', tax_year: 2025 },
    { client_id: 'b', tax_year: 2025 },
  ]);
  const afterUnfile = annualCard(seeds, [{ client_id: 'a', tax_year: 2025 }]);
  assert.equal(before?.submitted_count, 1);
  assert.equal(afterFile?.submitted_count, 2);
  assert.equal(afterUnfile?.submitted_count, 1);
  assert.equal(before?.total_count, afterFile?.total_count);
  assert.equal(afterFile?.total_count, afterUnfile?.total_count);
});

test('duplicate submission rows for the same client and year count once', () => {
  const pairs = annualKpiSubmittedPairsFromFacts([
    { client_id: 'dup', tax_year: 2025, submitted_on: '2026-11-01', tab_scope: 'annual_report' },
    { client_id: 'dup', tax_year: 2025, submitted_on: '2026-11-02', tab_scope: 'annual_report' },
  ]);
  assert.equal(pairs.length, 1);
  const card = annualCard(
    [{ client_id: 'dup', created_at: '2026-01-01T00:00:00.000Z', business_opened_on: null }],
    pairs,
  );
  assert.equal(card?.submitted_count, 1);
});

test('another tax year does not change the selected year counter', () => {
  const seeds: AnnualKpiPopulationSeed[] = [
    { client_id: 'y2025', created_at: '2026-01-01T00:00:00.000Z', business_opened_on: null },
    { client_id: 'y2026', created_at: '2026-01-01T00:00:00.000Z', business_opened_on: null },
  ];
  const pairs = [
    { client_id: 'y2025', tax_year: 2025 },
    { client_id: 'y2026', tax_year: 2026 },
  ];
  const kpi2025 = annualCard(seeds, pairs, 2025);
  const kpi2026 = annualCard(seeds, pairs, 2026);
  assert.equal(kpi2025?.submitted_count, 1);
  assert.equal(kpi2026?.submitted_count, 1);
});

test('הצהרת הון is not counted in the annual KPI', () => {
  const pairs = annualKpiSubmittedPairsFromFacts([
    { client_id: 'annual', tax_year: 2025, submitted_on: '2026-11-01', tab_scope: 'annual_report' },
    { client_id: 'capital', tax_year: 2025, submitted_on: '2026-11-01', tab_scope: 'capital_declaration' },
  ]);
  assert.deepEqual(pairs, [{ client_id: 'annual', tax_year: 2025 }]);
  const card = annualCard(
    [
      { client_id: 'annual', created_at: '2026-01-01T00:00:00.000Z', business_opened_on: null },
      { client_id: 'capital', created_at: '2026-01-01T00:00:00.000Z', business_opened_on: null },
    ],
    pairs,
  );
  assert.equal(card?.submitted_count, 1);
});

test('historical dashboard still uses the independent annual cohort', () => {
  const rows = buildAnnualKpiRowInputs({
    taxYear: 2025,
    seeds: [{ client_id: 'h', created_at: '2026-01-01T00:00:00.000Z', business_opened_on: null }],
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

test('registry GET and command refresh share one independent annual loader', () => {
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
  assert.doesNotMatch(loaderBody, /buildClientOperationsRowWorkPresentation/);
  assert.doesNotMatch(loaderBody, /loadClientOfficeInactivityIntervals/);
  assert.match(loaderBody, /eq\('organization_id', input\.orgId\)/);
  assert.match(loaderBody, /authorizedClientIds/);
  assert.match(registry, /annual_rows: annualKpiRows/);
});
