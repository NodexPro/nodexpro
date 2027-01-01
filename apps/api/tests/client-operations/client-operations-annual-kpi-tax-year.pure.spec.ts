/**
 * Annual KPI cube — independent tax year + population.
 * Cell/tab tax year (`resolveAnnualReportTaxYearForOperationalPeriod`) stays Y-1.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ANNUAL_KPI_FIRST_TAX_YEAR,
  ANNUAL_KPI_STARTER_TAX_YEARS,
  CLIENT_OPERATIONS_REPORTING_KPI_DISPLAY_ORDER,
  CLIENT_OPERATIONS_REPORTING_KPI_IDS,
  buildAnnualKpiRowInputs,
  buildAnnualKpiTaxYearContract,
  buildReportingDashboard,
  buildReportingKpiCards,
  clientCountsTowardAnnualKpi,
  resolveAnnualReportKpiFact,
  resolveSelectedAnnualKpiTaxYear,
  rowMatchesReportingKpiFilter,
} from '../../src/domains/client-operations/client-operations-reporting-dashboard.pure.js';
import { resolveAnnualReportTaxYearForOperationalPeriod } from '../../src/domains/client-operations/client-operations-annual-capital-operational.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));

test('annual KPI year list starts at 2025, grows on 1 Jan, defaults to previous calendar year', () => {
  const dec2026 = buildAnnualKpiTaxYearContract({ now: new Date('2026-12-30T12:00:00+02:00') });
  assert.deepEqual(dec2026.available_tax_years, [2025, 2026]);
  assert.equal(dec2026.default_tax_year, 2025);

  const jan2027 = buildAnnualKpiTaxYearContract({ now: new Date('2027-01-01T00:30:00+02:00') });
  assert.deepEqual(jan2027.available_tax_years, [2025, 2026, 2027]);
  assert.equal(jan2027.default_tax_year, 2026);

  const jan2028 = buildAnnualKpiTaxYearContract({ now: new Date('2028-01-01T00:00:00+02:00') });
  assert.ok(jan2028.available_tax_years.includes(2025));
  assert.ok(jan2028.available_tax_years.includes(2028));
  assert.equal(jan2028.default_tax_year, 2027);
  assert.equal(ANNUAL_KPI_FIRST_TAX_YEAR, 2025);
  assert.deepEqual([...ANNUAL_KPI_STARTER_TAX_YEARS], [2025, 2026]);
});

test('invalid or missing requested annual KPI year falls back to backend default', () => {
  const now = new Date('2026-12-30T12:00:00+02:00');
  assert.equal(resolveSelectedAnnualKpiTaxYear({ requested: null, now }), 2025);
  assert.equal(resolveSelectedAnnualKpiTaxYear({ requested: '2025', now }), 2025);
  assert.equal(resolveSelectedAnnualKpiTaxYear({ requested: 2026, now }), 2026);
  assert.equal(resolveSelectedAnnualKpiTaxYear({ requested: 2024, now }), 2025);
  assert.equal(resolveSelectedAnnualKpiTaxYear({ requested: 2099, now }), 2025);
});

test('tab cell tax year stays Y-1 and is independent of the KPI year picker', () => {
  assert.equal(resolveAnnualReportTaxYearForOperationalPeriod('2026-11'), 2025);
  assert.equal(resolveAnnualReportTaxYearForOperationalPeriod('2026-12'), 2025);
  assert.equal(resolveAnnualReportTaxYearForOperationalPeriod('2027-01'), 2026);
  const now = new Date('2026-12-30T12:00:00+02:00');
  assert.equal(resolveSelectedAnnualKpiTaxYear({ requested: 2026, now }), 2026);
  const annualSrc = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-annual-capital-operational.pure.ts'),
    'utf8',
  );
  assert.match(annualSrc, /return parts\.year - 1/);
  const serviceSrc = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-annual-capital-operational.service.ts'),
    'utf8',
  );
  assert.match(serviceSrc, /resolveAnnualReportTaxYearForOperationalPeriod\(input\.operationalPeriodKey\)/);
  assert.match(serviceSrc, /APPLY_ANNUAL_REPORT_FILED_ATOMIC_RPC/);
});

test('starter years ignore created_at; 2027+ include from creation calendar year only', () => {
  const late2026 = {
    office_inactive: false,
    created_at: '2026-12-20T10:00:00.000Z',
    business_opened_on: null,
  };
  assert.equal(clientCountsTowardAnnualKpi({ taxYear: 2025, ...late2026 }), true);
  assert.equal(clientCountsTowardAnnualKpi({ taxYear: 2026, ...late2026 }), true);

  const created2027 = {
    office_inactive: false,
    created_at: '2027-03-15T10:00:00.000Z',
    business_opened_on: null,
  };
  assert.equal(clientCountsTowardAnnualKpi({ taxYear: 2025, ...created2027 }), false);
  assert.equal(clientCountsTowardAnnualKpi({ taxYear: 2026, ...created2027 }), false);
  assert.equal(clientCountsTowardAnnualKpi({ taxYear: 2027, ...created2027 }), true);

  assert.equal(
    clientCountsTowardAnnualKpi({
      taxYear: 2027,
      office_inactive: false,
      created_at: '2028-01-10T10:00:00.000Z',
      business_opened_on: null,
    }),
    false,
  );
  assert.equal(
    clientCountsTowardAnnualKpi({
      taxYear: 2027,
      office_inactive: false,
      created_at: '2027-12-31T21:30:00.000Z',
      business_opened_on: null,
    }),
    true,
  );
  assert.equal(
    clientCountsTowardAnnualKpi({
      taxYear: 2027,
      office_inactive: false,
      created_at: '2027-12-31T22:00:00.000Z',
      business_opened_on: null,
    }),
    false,
  );
});

test('business_opened_on after the KPI year excludes; missing date does not', () => {
  assert.equal(
    clientCountsTowardAnnualKpi({
      taxYear: 2025,
      office_inactive: false,
      created_at: '2026-01-01T00:00:00.000Z',
      business_opened_on: '2026-11-01',
    }),
    false,
  );
  assert.equal(
    clientCountsTowardAnnualKpi({
      taxYear: 2026,
      office_inactive: false,
      created_at: '2026-01-01T00:00:00.000Z',
      business_opened_on: '2026-11-01',
    }),
    true,
  );
  assert.equal(
    clientCountsTowardAnnualKpi({
      taxYear: 2025,
      office_inactive: false,
      created_at: '2026-01-01T00:00:00.000Z',
      business_opened_on: null,
    }),
    true,
  );
});

test('set A uses office service years, not live inactive; archive without filing stays out pending owner rule', () => {
  // CHANGED: live office_inactive is ignored. Service years come from stored intervals / ended_at.
  assert.equal(
    clientCountsTowardAnnualKpi({
      taxYear: 2025,
      office_inactive: true,
      office_status: 'inactive',
      created_at: '2025-01-01T00:00:00.000Z',
      business_opened_on: null,
    }),
    true,
  );
  assert.equal(
    clientCountsTowardAnnualKpi({
      taxYear: 2027,
      office_status: 'inactive',
      ended_at: '2026-06-15',
      inactivity_intervals: [{ from_period_key: '2026-07', to_period_key: null }],
      created_at: '2025-01-01T00:00:00.000Z',
      business_opened_on: null,
    }),
    false,
  );
  assert.equal(
    clientCountsTowardAnnualKpi({
      taxYear: 2025,
      is_archived: true,
      office_inactive: false,
      created_at: '2025-01-01T00:00:00.000Z',
      business_opened_on: null,
    }),
    false,
  );
  assert.equal(
    clientCountsTowardAnnualKpi({
      taxYear: 2025,
      office_inactive: false,
      created_at: '2025-01-01T00:00:00.000Z',
      business_opened_on: null,
    }),
    true,
  );
});

test('annual KPI 84/42 accumulates to 86/47 without double-counting or 2024 filings', () => {
  const seeds = [
    ...Array.from({ length: 84 }, (_, i) => ({
      client_id: `c${i + 1}`,
      created_at: '2026-01-01T00:00:00.000Z',
      business_opened_on: null,
      office_inactive: false,
    })),
    {
      client_id: 'new-a',
      created_at: '2026-12-10T00:00:00.000Z',
      business_opened_on: null,
      office_inactive: false,
    },
    {
      client_id: 'new-b',
      created_at: '2026-12-12T00:00:00.000Z',
      business_opened_on: null,
      office_inactive: false,
    },
  ];
  const submitted = new Set<string>([
    ...Array.from({ length: 42 }, (_, i) => `c${i + 1}`),
    'c43',
    'c44',
    'c45',
    'c46',
    'c47',
  ]);
  const rows = buildAnnualKpiRowInputs({ taxYear: 2025, seeds, submittedClientIds: submitted });
  const annual = buildReportingKpiCards([], { annualRows: rows }).find((c) => c.id === 'annual');
  assert.equal(annual?.total_count, 86);
  assert.equal(annual?.submitted_count, 47);

  const duplicate = buildAnnualKpiRowInputs({
    taxYear: 2025,
    seeds: seeds.slice(0, 1),
    submittedClientIds: new Set(['c1']),
  });
  const once = buildReportingKpiCards([...duplicate, ...duplicate], { annualRows: [...duplicate, ...duplicate] }).find(
    (c) => c.id === 'annual',
  );
  assert.equal(once?.submitted_count, 1);
  assert.equal(once?.total_count, 1);
});

test('a 2024 filing does not increment 2025 or 2026 annual KPI', () => {
  const seeds = [
    {
      client_id: 'filed-2024',
      created_at: '2025-06-01T00:00:00.000Z',
      business_opened_on: null,
      office_inactive: false,
    },
  ];
  const empty = new Set<string>();
  const kpi2025 = buildReportingKpiCards([], {
    annualRows: buildAnnualKpiRowInputs({ taxYear: 2025, seeds, submittedClientIds: empty }),
  }).find((c) => c.id === 'annual');
  const kpi2026 = buildReportingKpiCards([], {
    annualRows: buildAnnualKpiRowInputs({ taxYear: 2026, seeds, submittedClientIds: empty }),
  }).find((c) => c.id === 'annual');
  assert.equal(kpi2025?.submitted_count, 0);
  assert.equal(kpi2025?.total_count, 1);
  assert.equal(kpi2026?.submitted_count, 0);
  assert.equal(kpi2026?.total_count, 1);
  assert.equal(
    resolveAnnualReportKpiFact({ hasSubmissionForTaxYear: true, countsTowardAnnualKpi: true }).submitted,
    true,
  );
});

test('denominator is A ∪ B: filings stay even when inactive, archived, or opened after the year', () => {
  const leftAfter2025 = [{ from_period_key: '2026-07', to_period_key: null }] as const;
  const seeds = [
    {
      client_id: 'in',
      created_at: '2026-01-01T00:00:00.000Z',
      business_opened_on: null,
    },
    {
      client_id: 'opened-late',
      created_at: '2026-01-01T00:00:00.000Z',
      business_opened_on: '2026-11-01',
    },
    {
      client_id: 'inactive-filed',
      created_at: '2026-01-01T00:00:00.000Z',
      business_opened_on: null,
      office_status: 'inactive',
      ended_at: '2026-06-15',
      inactivity_intervals: [...leftAfter2025],
    },
    {
      client_id: 'inactive-open',
      created_at: '2026-01-01T00:00:00.000Z',
      business_opened_on: null,
      office_status: 'inactive',
      ended_at: '2026-06-15',
      inactivity_intervals: [...leftAfter2025],
    },
    {
      client_id: 'left-before-year',
      created_at: '2024-01-01T00:00:00.000Z',
      business_opened_on: null,
      office_status: 'inactive',
      ended_at: '2024-12-31',
      inactivity_intervals: [{ from_period_key: '2025-01', to_period_key: null }],
    },
    {
      client_id: 'archived-filed',
      created_at: '2026-01-01T00:00:00.000Z',
      business_opened_on: null,
      is_archived: true,
    },
  ];
  const submitted = new Set(['in', 'opened-late', 'inactive-filed', 'archived-filed']);
  const rows = buildAnnualKpiRowInputs({ taxYear: 2025, seeds, submittedClientIds: submitted });
  const annual = buildReportingKpiCards([], { annualRows: rows }).find((c) => c.id === 'annual');
  // CHANGED: inactive-open served in 2025 stays in A even without a filing.
  assert.equal(annual?.total_count, 5);
  assert.equal(annual?.submitted_count, 4);
  assert.equal(rows.find((row) => row.client_id === 'opened-late')?.reporting_kpi?.annual_required, true);
  assert.equal(rows.find((row) => row.client_id === 'opened-late')?.reporting_kpi?.annual_submitted, true);
  assert.equal(rows.find((row) => row.client_id === 'inactive-filed')?.reporting_kpi?.annual_required, true);
  assert.equal(rows.find((row) => row.client_id === 'inactive-open')?.reporting_kpi?.annual_required, true);
  assert.equal(rows.find((row) => row.client_id === 'left-before-year')?.reporting_kpi?.annual_required, false);
  assert.equal(rows.find((row) => row.client_id === 'archived-filed')?.reporting_kpi?.annual_submitted, true);
});

test('switching KPI year changes only the annual card; other KPI ids keep tab rows', () => {
  const vatRow = {
    client_id: 'vat-client',
    reporting: {
      cells: {
        vat: { applicable: true, kpi_counts: true, submitted: true, tone: 'neutral' as const },
      },
    },
  };
  const annualRows2025 = buildAnnualKpiRowInputs({
    taxYear: 2025,
    seeds: [
      {
        client_id: 'annual-a',
        created_at: '2026-01-01T00:00:00.000Z',
        business_opened_on: null,
        office_inactive: false,
      },
      {
        client_id: 'annual-b',
        created_at: '2026-01-01T00:00:00.000Z',
        business_opened_on: null,
        office_inactive: false,
      },
    ],
    submittedClientIds: new Set(['annual-a']),
  });
  const cards = buildReportingKpiCards([vatRow], {
    annualRows: annualRows2025,
    annualTaxYear: 2025,
    annualTaxYearOptions: [2025, 2026],
    annualTaxYearDefault: 2025,
  });
  assert.deepEqual(
    cards.map((c) => c.id),
    [...CLIENT_OPERATIONS_REPORTING_KPI_DISPLAY_ORDER],
  );
  const annual = cards.find((c) => c.id === 'annual');
  const vat = cards.find((c) => c.id === 'vat');
  assert.equal(annual?.submitted_count, 1);
  assert.equal(annual?.total_count, 2);
  assert.equal(annual?.annual_tax_year, 2025);
  assert.deepEqual(annual?.annual_tax_year_options, [2025, 2026]);
  assert.equal(vat?.submitted_count, 1);
  assert.equal(vat?.total_count, 1);
});

test('annual KPI click still uses reporting_kpi.annual_required on the painted tab row', () => {
  const onTab = {
    client_id: 'tab',
    reporting_kpi: {
      annual_required: true,
      annual_submitted: false,
      capital_required: false,
      capital_submitted: false,
    },
  };
  const excluded = {
    client_id: 'opened-2026',
    reporting_kpi: {
      annual_required: false,
      annual_submitted: false,
      capital_required: false,
      capital_submitted: false,
    },
  };
  assert.equal(rowMatchesReportingKpiFilter(onTab, 'annual'), true);
  assert.equal(rowMatchesReportingKpiFilter(excluded, 'annual'), false);
});

test('registry aggregate uses the independent KPI year without rewriting filing commands', () => {
  const registry = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations.service.ts'),
    'utf8',
  );
  const filing = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-annual-capital-operational.service.ts'),
    'utf8',
  );
  assert.match(registry, /resolveSelectedAnnualKpiTaxYear\(\{ requested: query\.annual_kpi_tax_year \}\)/);
  assert.match(registry, /resolveAnnualReportTaxYearForOperationalPeriod\(selectedPeriodKey\)/);
  assert.match(registry, /clientCountsTowardAnnualKpi/);
  assert.match(registry, /buildAnnualKpiRowInputs/);
  assert.match(registry, /loadAnnualKpiPopulationInputs\(\{\s*orgId,\s*authorizedClientIds:/);
  assert.match(registry, /uniqueAnnualKpiSubmittedClientIds/);
  assert.doesNotMatch(registry, /annual_kpi_population_complete/);
  assert.match(registry, /row\.tax_year === annualReportTaxYear && row\.submitted_on/);
  assert.match(filing, /export async function fileClientOperationsAnnualReport/);
  assert.match(filing, /APPLY_ANNUAL_REPORT_FILED_ATOMIC_RPC/);
  assert.doesNotMatch(filing, /resolveSelectedAnnualKpiTaxYear/);
  const notes = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-notes.service.ts'),
    'utf8',
  );
  assert.match(notes, /annual_kpi_tax_year:/);
  const customColumns = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-registry-custom-columns.service.ts'),
    'utf8',
  );
  assert.match(customColumns, /annual_kpi_tax_year:/);
});

test('display order is a permutation of KPI ids; dashboard still emits seven filing cards', () => {
  assert.equal(CLIENT_OPERATIONS_REPORTING_KPI_DISPLAY_ORDER.length, CLIENT_OPERATIONS_REPORTING_KPI_IDS.length);
  assert.deepEqual(
    [...CLIENT_OPERATIONS_REPORTING_KPI_DISPLAY_ORDER].sort(),
    [...CLIENT_OPERATIONS_REPORTING_KPI_IDS].sort(),
  );
  const dashboard = buildReportingDashboard({
    rows: [],
    previous_periods: { incomplete_count: 0, overdue_count: 0, periods: [] },
    sort_by: null,
    kpi_filter: null,
    annual_tax_year: 2025,
    annual_tax_year_options: [2025, 2026],
    annual_tax_year_default: 2025,
  });
  assert.equal(dashboard.kpi_cards.length, 7);
  assert.equal(dashboard.kpi_cards[0]?.id, 'payroll');
  assert.equal(dashboard.kpi_cards.find((c) => c.id === 'annual')?.annual_tax_year, 2025);
});
