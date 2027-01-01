import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyRegistryQueryToRows,
  compareRegistryRowsForOperationalPeriod,
} from '../../src/domains/client-operations/client-operations-registry-presentation.pure.js';
import {
  applyOfficeInactiveReportingPresentation,
  buildPaymentsOutstandingKpi,
  buildReportingKpiCards,
  emptyReportingKpiClientFacts,
} from '../../src/domains/client-operations/client-operations-reporting-dashboard.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
import {
  buildClientOperationsRowWorkPresentation,
  closeOpenInactivityIntervals,
  compareInactiveOfficeClientsLast,
  inactivityFromPeriodDisagreesWithCommandCalendar,
  isInactiveOfficeClient,
  isOfficeWorkInactiveInOperationalPeriod,
  nextOfficeInactivityIntervals,
  officeWorkCommandPeriodKey,
  openInactivityInterval,
  officeServedAnnualKpiTaxYear,
  operationalMonthKeyFromEndedAt,
  resolveInactivityFromPeriod,
  shouldSkipNewOfficeWorkForPeriod,
} from '../../src/domains/client-operations/client-operations-office-status.pure.js';

test('inactive is not archive and disables work cells while folder stays on', () => {
  const inactive = buildClientOperationsRowWorkPresentation('inactive');
  assert.equal(inactive.office_status, 'inactive');
  assert.equal(inactive.work_cells_enabled, false);
  assert.equal(inactive.folder_enabled, true);
  assert.equal(inactive.row_tone, 'inactive');
  assert.equal(buildClientOperationsRowWorkPresentation('active').work_cells_enabled, true);
  assert.equal(isInactiveOfficeClient('pending'), false);
});

test('ended_at month is last active work month; later periods are inactive', () => {
  assert.equal(operationalMonthKeyFromEndedAt('2026-11-30'), '2026-11');
  assert.equal(operationalMonthKeyFromEndedAt('2026-11-30T00:00:00.000Z'), '2026-11');
  assert.equal(operationalMonthKeyFromEndedAt(null), null);
  assert.equal(resolveInactivityFromPeriod({ commandPeriodKey: '2026-12', ended_at: '2026-11-30' }), '2026-12');

  const november = buildClientOperationsRowWorkPresentation('inactive', {
    ended_at: '2026-11-30',
    operationalPeriodKey: '2026-11',
  });
  assert.equal(november.work_cells_enabled, true);
  assert.equal(november.office_status, 'active');
  assert.equal(november.row_tone, 'active');

  const december = buildClientOperationsRowWorkPresentation('inactive', {
    ended_at: '2026-11-30',
    operationalPeriodKey: '2026-12',
  });
  assert.equal(december.work_cells_enabled, false);
  assert.equal(december.office_status, 'inactive');
  assert.equal(december.folder_enabled, true);

  const january = buildClientOperationsRowWorkPresentation('inactive', {
    ended_at: '2026-11-30',
    operationalPeriodKey: '2027-01',
  });
  assert.equal(january.work_cells_enabled, false);
});

test('legacy inactive clients without intervals do not paint earlier months from live Core status', () => {
  const now = new Date('2026-12-12T08:00:00.000Z');
  const november = buildClientOperationsRowWorkPresentation('inactive', {
    ended_at: null,
    operationalPeriodKey: '2026-11',
    intervals: [],
    now,
  });
  assert.equal(november.office_status, 'active');
  assert.equal(november.work_cells_enabled, true);
  const december = buildClientOperationsRowWorkPresentation('inactive', {
    ended_at: null,
    operationalPeriodKey: '2026-12',
    intervals: [],
    now,
  });
  assert.equal(december.office_status, 'inactive');
  assert.equal(december.work_cells_enabled, false);
  assert.equal(december.folder_enabled, true);
  assert.deepEqual(
    nextOfficeInactivityIntervals({
      previousStatus: 'inactive',
      nextStatus: 'inactive',
      existingIntervals: [],
      commandPeriodKey: '2026-12',
      ended_at: null,
    }),
    [],
  );
});

test('annual KPI service year uses stored inactivity intervals, not live status or a selected tab', () => {
  const leftJune2026 = [{ from_period_key: '2026-07', to_period_key: null }];
  assert.equal(
    officeServedAnnualKpiTaxYear({ taxYear: 2025, intervals: leftJune2026, status: 'inactive', ended_at: '2026-06-15' }),
    true,
  );
  assert.equal(
    officeServedAnnualKpiTaxYear({ taxYear: 2026, intervals: leftJune2026, status: 'inactive', ended_at: '2026-06-15' }),
    true,
  );
  assert.equal(
    officeServedAnnualKpiTaxYear({ taxYear: 2027, intervals: leftJune2026, status: 'inactive', ended_at: '2026-06-15' }),
    false,
  );
  assert.equal(
    officeServedAnnualKpiTaxYear({ taxYear: 2027, intervals: [], status: 'inactive', ended_at: null }),
    true,
  );
  const resumed = [{ from_period_key: '2026-07', to_period_key: '2027-03' }];
  assert.equal(officeServedAnnualKpiTaxYear({ taxYear: 2027, intervals: resumed, status: 'active' }), true);
  const leftJanuary2027 = [{ from_period_key: '2027-01', to_period_key: null }];
  assert.equal(
    officeServedAnnualKpiTaxYear({ taxYear: 2026, intervals: leftJanuary2027, status: 'inactive' }),
    true,
  );
  assert.equal(
    officeServedAnnualKpiTaxYear({ taxYear: 2027, intervals: leftJanuary2027, status: 'inactive' }),
    true,
  );
  assert.equal(
    officeServedAnnualKpiTaxYear({ taxYear: 2028, intervals: leftJanuary2027, status: 'inactive' }),
    false,
  );
});

test('deactivate without ended_at freezes the Jerusalem calendar month of the command, not the selected tab', () => {
  assert.equal(
    officeWorkCommandPeriodKey(new Date('2026-12-12T08:00:00.000Z')),
    '2026-12',
  );
  assert.equal(resolveInactivityFromPeriod({ commandPeriodKey: '2026-12', ended_at: null }), '2026-12');
  for (const viewedTab of ['2026-10', '2026-11', '2026-12'] as const) {
    const intervals = nextOfficeInactivityIntervals({
      previousStatus: 'active',
      nextStatus: 'inactive',
      existingIntervals: [],
      commandPeriodKey: '2026-12',
      ended_at: null,
    });
    assert.deepEqual(intervals, [{ from_period_key: '2026-12', to_period_key: null }], viewedTab);
    assert.equal(
      isOfficeWorkInactiveInOperationalPeriod({
        status: 'inactive',
        ended_at: null,
        operationalPeriodKey: viewedTab,
        intervals,
      }),
      viewedTab >= '2026-12',
      viewedTab,
    );
  }
  const intervals = openInactivityInterval([], '2026-12');
  assert.equal(
    isOfficeWorkInactiveInOperationalPeriod({
      status: 'inactive',
      ended_at: null,
      operationalPeriodKey: '2026-11',
      intervals,
    }),
    false,
  );
  assert.equal(
    isOfficeWorkInactiveInOperationalPeriod({
      status: 'inactive',
      ended_at: null,
      operationalPeriodKey: '2026-12',
      intervals,
    }),
    true,
  );
  assert.equal(
    isOfficeWorkInactiveInOperationalPeriod({
      status: 'inactive',
      ended_at: null,
      operationalPeriodKey: '2027-01',
      intervals,
    }),
    true,
  );
});

test('reactivation keeps prior inactive months and opens later months', () => {
  const opened = nextOfficeInactivityIntervals({
    previousStatus: 'active',
    nextStatus: 'inactive',
    existingIntervals: [],
    commandPeriodKey: '2026-12',
    ended_at: null,
  });
  assert.deepEqual(opened, [{ from_period_key: '2026-12', to_period_key: null }]);
  assert.deepEqual(
    nextOfficeInactivityIntervals({
      previousStatus: 'inactive',
      nextStatus: 'inactive',
      existingIntervals: opened,
      commandPeriodKey: '2026-10',
      ended_at: null,
    }),
    opened,
  );
  const closed = closeOpenInactivityIntervals(opened, '2027-02');
  assert.deepEqual(closed, [{ from_period_key: '2026-12', to_period_key: '2027-01' }]);

  const november = buildClientOperationsRowWorkPresentation('active', {
    operationalPeriodKey: '2026-11',
    intervals: closed,
  });
  const december = buildClientOperationsRowWorkPresentation('active', {
    operationalPeriodKey: '2026-12',
    intervals: closed,
  });
  const january = buildClientOperationsRowWorkPresentation('active', {
    operationalPeriodKey: '2027-01',
    intervals: closed,
  });
  const february = buildClientOperationsRowWorkPresentation('active', {
    operationalPeriodKey: '2027-02',
    intervals: closed,
  });
  assert.equal(november.row_tone, 'active');
  assert.equal(november.work_cells_enabled, true);
  assert.equal(december.row_tone, 'inactive');
  assert.equal(december.work_cells_enabled, false);
  assert.equal(december.folder_enabled, true);
  assert.equal(january.row_tone, 'inactive');
  assert.equal(january.work_cells_enabled, false);
  assert.equal(february.row_tone, 'active');
  assert.equal(february.work_cells_enabled, true);

  const mixed = [
    { client_id: 'active-peer', office_status: 'active', work_cells_enabled: true },
    { client_id: 'inactive-dec', office_status: december.office_status, work_cells_enabled: december.work_cells_enabled, row_tone: december.row_tone },
  ];
  const sorted = [...mixed].sort(compareInactiveOfficeClientsLast);
  assert.equal(sorted[0]?.client_id, 'active-peer');
  assert.equal(sorted[1]?.client_id, 'inactive-dec');
});

test('inactive clients sort after every active client for any comparator', () => {
  const rows = [
    { client_id: 'b', client_name: 'ב', office_status: 'inactive', cells: { client_name: 'ב' } },
    { client_id: 'a', client_name: 'א', office_status: 'active', cells: { client_name: 'א' } },
    { client_id: 'c', client_name: 'ג', office_status: 'inactive', cells: { client_name: 'ג' } },
    { client_id: 'd', client_name: 'ד', office_status: 'active', cells: { client_name: 'ד' } },
  ];
  const byName = [...rows].sort((a, b) => {
    const status = compareInactiveOfficeClientsLast(a, b);
    if (status !== 0) return status;
    return compareRegistryRowsForOperationalPeriod(a, b, '2026-12');
  });
  assert.deepEqual(
    byName.map((r) => r.client_id),
    ['a', 'd', 'b', 'c'],
  );
  const applied = applyRegistryQueryToRows(rows, { sort_by: 'client_name', sort_dir: 'asc' });
  assert.deepEqual(
    applied.map((r) => r.office_status),
    ['active', 'active', 'inactive', 'inactive'],
  );
  assert.equal(applied.at(-1)?.client_id, 'c');
});

test('period-inactive rows stay last even when Core status is already active again', () => {
  const rows = [
    {
      client_id: 'inactive-month',
      client_name: 'א',
      office_status: 'active',
      work_cells_enabled: false,
      row_tone: 'inactive',
      cells: { client_name: 'א' },
    },
    {
      client_id: 'active-peer',
      client_name: 'ב',
      office_status: 'active',
      work_cells_enabled: true,
      row_tone: 'active',
      cells: { client_name: 'ב' },
    },
  ];
  const applied = applyRegistryQueryToRows(rows, { sort_by: 'client_name', sort_dir: 'asc' });
  assert.deepEqual(
    applied.map((r) => r.client_id),
    ['active-peer', 'inactive-month'],
  );
});

test('office-inactive aggregate wash is none even when cells are overdue', () => {
  const overdue = applyOfficeInactiveReportingPresentation(
    {
      row_tone: 'overdue',
      row_tone_label_key: 'x',
      row_tone_paint_column_keys: ['vat'],
      priority_rank: 0,
      earliest_open_due_date: '2026-11-14',
      open_overdue_count: 1,
      open_urgent_count: 0,
      open_warning_count: 0,
      open_neutral_count: 0,
      open_payment_outstanding_count: 0,
      applicable_count: 1,
      submitted_count: 0,
      cells: {},
    },
    true,
  );
  assert.equal(overdue.row_tone, 'none');
  assert.equal(overdue.open_overdue_count, 0);
  assert.deepEqual(overdue.row_tone_paint_column_keys, []);
});

function officeKpiRow(input: {
  client_id: string;
  inactive: boolean;
  submitted?: boolean;
  paymentOutstanding?: boolean;
}) {
  const counts = !input.inactive;
  const submitted = Boolean(input.submitted);
  const cell = {
    kpi_counts: counts,
    applicable: true,
    submitted,
    tone: submitted ? 'submitted' : 'neutral_open',
    payment_applies: false,
    payment_state: submitted ? 'not_required' : 'unfiled',
  };
  return {
    client_id: input.client_id,
    work_cells_enabled: counts,
    row_work_state: input.inactive ? ('inactive' as const) : ('active' as const),
    reporting: {
      cells: {
        vat: {
          ...cell,
          kind: 'vat',
          canonical_id: `vat::${input.client_id}`,
          payment_applies: true,
          payment_state: input.paymentOutstanding ? 'outstanding' : submitted ? 'paid_in_full' : 'unfiled',
          tone: input.paymentOutstanding ? 'payment_outstanding' : cell.tone,
        },
        income_tax_advance: { ...cell, kind: 'income_tax_advance', canonical_id: `ita::${input.client_id}` },
        income_tax_deductions: { ...cell, kind: 'income_tax_deductions', canonical_id: `itd::${input.client_id}` },
        national_insurance_deductions: {
          ...cell,
          kind: 'national_insurance_deductions',
          canonical_id: `nid::${input.client_id}`,
        },
        payroll: { ...cell, kind: 'payroll', canonical_id: `payroll::${input.client_id}` },
      },
    } as never,
    reporting_kpi: input.inactive
      ? emptyReportingKpiClientFacts()
      : {
          annual_required: true,
          annual_submitted: submitted,
          capital_required: true,
          capital_submitted: submitted,
        },
  };
}

test('inactive office rows are excluded from KPI numerator and denominator', () => {
  const cards = buildReportingKpiCards([
    {
      client_id: 'active',
      work_cells_enabled: true,
      reporting: {
        cells: {
          vat: { kpi_counts: true, applicable: true, submitted: true, tone: 'submitted' },
        },
      } as never,
    },
    {
      client_id: 'inactive',
      work_cells_enabled: false,
      row_work_state: 'inactive',
      reporting: {
        cells: {
          vat: { kpi_counts: true, applicable: true, submitted: false, tone: 'overdue' },
        },
      } as never,
      reporting_kpi: { annual_required: true, annual_submitted: false, capital_required: true, capital_submitted: false },
    },
  ]);
  const vat = cards.find((c) => c.id === 'vat');
  assert.equal(vat?.total_count, 1);
  assert.equal(vat?.submitted_count, 1);
  const annual = cards.find((c) => c.id === 'annual');
  assert.equal(annual?.total_count, 0);
});

test('KPI exclusion follows command calendar months, not the open tab; reactivation restores later months', () => {
  const deactivated = nextOfficeInactivityIntervals({
    previousStatus: 'active',
    nextStatus: 'inactive',
    existingIntervals: [],
    commandPeriodKey: '2026-02',
    ended_at: null,
  });
  assert.deepEqual(deactivated, [{ from_period_key: '2026-02', to_period_key: null }]);
  const reactivated = nextOfficeInactivityIntervals({
    previousStatus: 'inactive',
    nextStatus: 'active',
    existingIntervals: deactivated,
    commandPeriodKey: '2026-06',
    ended_at: null,
  });
  assert.deepEqual(reactivated, [{ from_period_key: '2026-02', to_period_key: '2026-05' }]);

  const secondOff = nextOfficeInactivityIntervals({
    previousStatus: 'active',
    nextStatus: 'inactive',
    existingIntervals: reactivated,
    commandPeriodKey: '2026-09',
    ended_at: null,
  });
  assert.deepEqual(secondOff, [
    { from_period_key: '2026-02', to_period_key: '2026-05' },
    { from_period_key: '2026-09', to_period_key: null },
  ]);

  const expectedInactive = new Set(['2026-02', '2026-03', '2026-04', '2026-05']);
  for (const period of ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07'] as const) {
    const inactive = isOfficeWorkInactiveInOperationalPeriod({
      status: 'active',
      ended_at: null,
      operationalPeriodKey: period,
      intervals: reactivated,
    });
    assert.equal(inactive, expectedInactive.has(period), period);
    const work = buildClientOperationsRowWorkPresentation('active', {
      operationalPeriodKey: period,
      intervals: reactivated,
    });
    const cards = buildReportingKpiCards([
      officeKpiRow({ client_id: 'peer', inactive: false, submitted: true }),
      officeKpiRow({ client_id: 'cycled', inactive: work.work_cells_enabled === false, submitted: true }),
    ]);
    const expectedTotal = inactive ? 1 : 2;
    for (const id of [
      'vat',
      'income_tax',
      'income_tax_deductions',
      'national_insurance_deductions',
      'payroll',
      'annual',
      'capital_declaration',
    ] as const) {
      const card = cards.find((c) => c.id === id);
      assert.equal(card?.total_count, expectedTotal, `${period} ${id} total`);
      assert.equal(card?.submitted_count, expectedTotal, `${period} ${id} submitted`);
    }
    const payments = buildPaymentsOutstandingKpi({
      rows: [
        officeKpiRow({ client_id: 'peer', inactive: false, submitted: true, paymentOutstanding: true }),
        officeKpiRow({
          client_id: 'cycled',
          inactive: work.work_cells_enabled === false,
          submitted: true,
          paymentOutstanding: true,
        }),
      ],
      outstanding_period_facts: [],
      selected_period_key: period,
    });
    assert.equal(payments.count, inactive ? 1 : 2, `${period} payments`);
  }
});

test('deactivate in December from an October/November tab still starts inactivity in December', () => {
  for (const viewedTab of ['2026-10', '2026-11', '2026-12'] as const) {
    const intervals = nextOfficeInactivityIntervals({
      previousStatus: 'active',
      nextStatus: 'inactive',
      existingIntervals: [],
      commandPeriodKey: '2026-12',
      ended_at: null,
    });
    void viewedTab;
    const nov = buildClientOperationsRowWorkPresentation('inactive', {
      operationalPeriodKey: '2026-11',
      intervals,
    });
    const dec = buildClientOperationsRowWorkPresentation('inactive', {
      operationalPeriodKey: '2026-12',
      intervals,
    });
    const jan = buildClientOperationsRowWorkPresentation('inactive', {
      operationalPeriodKey: '2027-01',
      intervals,
    });
    assert.equal(nov.work_cells_enabled, true);
    assert.equal(dec.work_cells_enabled, false);
    assert.equal(jan.work_cells_enabled, false);
    const novCards = buildReportingKpiCards([
      officeKpiRow({ client_id: 'c', inactive: nov.work_cells_enabled === false }),
    ]);
    const decCards = buildReportingKpiCards([
      officeKpiRow({ client_id: 'c', inactive: dec.work_cells_enabled === false }),
    ]);
    assert.equal(novCards.find((c) => c.id === 'annual')?.total_count, 1);
    assert.equal(decCards.find((c) => c.id === 'annual')?.total_count, 0);
    assert.equal(novCards.find((c) => c.id === 'vat')?.total_count, 1);
    assert.equal(decCards.find((c) => c.id === 'vat')?.total_count, 0);
  }
});

test('inactive status save returns registry and archived clients stay excluded', () => {
  const commands = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-commands.service.ts'),
    'utf8',
  );
  const routes = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations.routes.ts'),
    'utf8',
  );
  const registry = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations.service.ts'),
    'utf8',
  );
  const view = readFileSync(
    join(dir, '../../../web/src/components/client-operations/ClientOperationsRegistryView.tsx'),
    'utf8',
  );
  const workspace = readFileSync(
    join(dir, '../../../web/src/components/ClientWorkspacePanel.tsx'),
    'utf8',
  );
  const endpoints = readFileSync(join(dir, '../../../web/src/api/endpoints.ts'), 'utf8');
  assert.match(commands, /update_client_office_status/);
  assert.match(commands, /updateClientOperationsClientOfficeStatus/);
  assert.match(commands, /refreshClientOperationsRegistryAfterMutation/);
  const officeCommand = commands.slice(
    commands.indexOf("if (command === 'update_client_office_status')"),
    commands.indexOf("if (command === 'assign_client_handler')"),
  );
  assert.doesNotMatch(officeCommand, /operational_period_key: registryQuery/);
  assert.match(commands, /client_operations_registry/);
  assert.match(routes, /profile\/commands\/update_client_office_status/);
  assert.match(endpoints, /update_client_office_status/);
  assert.match(workspace, /moduleClientOperationsUpdateClientOfficeStatus/);
  assert.match(workspace, /commitOfficeStatusFields/);
  const officeCommit = workspace.slice(
    workspace.indexOf('const commitOfficeStatusFields'),
    workspace.indexOf('const requestWorkspaceClose'),
  );
  assert.match(officeCommit, /setLocalWorkspace\(updated\)/);
  assert.doesNotMatch(officeCommit, /\.\.\.prev\.client/);
  assert.doesNotMatch(
    workspace,
    /onChange=\{\(e\) => applyDraftPatch\(\(s\) => \(\{ \.\.\.s, status: e\.target\.value \}\)\)\}/,
  );
  assert.match(registry, /\.eq\('is_archived', false\)/);
  const createClient = readFileSync(
    join(dir, '../../src/domains/clients/clients.service.ts'),
    'utf8',
  );
  assert.match(createClient, /assertContactMethod/);
  assert.match(registry, /if \(!businessType\) throw badRequest/);
  assert.match(registry, /if \(!newPhone && !newEmail\)/);
  assert.match(registry, /client_operations_office_inactivity_periods/);
  assert.match(registry, /apply_client_operations_office_status/);
  assert.match(registry, /isSupabaseMissingRpcError/);
  assert.match(registry, /CLIENT_OFFICE_STATUS_RPC_UNAVAILABLE/);
  assert.doesNotMatch(registry, /applyClientOperationsOfficeStatusSequential/);
  assert.doesNotMatch(registry, /persistOfficeInactivityIntervals/);
  assert.match(registry, /officeWorkCommandPeriodKey/);
  assert.match(registry, /command_period_key: commandPeriodKey/);
  assert.match(registry, /officeByClient/);
  assert.doesNotMatch(registry, /selectedPeriodKey: selectedPeriod/);
  const officeStatusFn = registry.slice(
    registry.indexOf('export async function updateClientOperationsClientOfficeStatus'),
    registry.indexOf('async function upsertAssignedHandler'),
  );
  assert.match(officeStatusFn, /officeWorkCommandPeriodKey\(new Date\(\)\)/);
  assert.doesNotMatch(officeStatusFn, /body\.operational_period_key/);
  const customColumns = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-registry-custom-columns.service.ts'),
    'utf8',
  );
  assert.match(customColumns, /set_client_operations_manual_row_cell_value/);
  assert.match(customColumns, /ensure_client_operations_period_vat_obligation/);
  assert.match(customColumns, /assertClientOfficeWorkAllowed/);
  const reportingDash = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-reporting-dashboard.service.ts'),
    'utf8',
  );
  assert.match(reportingDash, /isOfficeWorkInactiveInOperationalPeriod/);
  assert.match(reportingDash, /applyOfficeInactiveReportingPresentation/);
  assert.match(
    readFileSync(join(dir, '../../src/domains/client-operations/client-operations-office-status.pure.ts'), 'utf8'),
    /businessMonthKey\(now/,
  );
  assert.equal(
    inactivityFromPeriodDisagreesWithCommandCalendar({
      from_period_key: '2026-11',
      commandAt: new Date('2026-12-12T08:00:00.000Z'),
    }),
    true,
  );
  assert.equal(
    shouldSkipNewOfficeWorkForPeriod({
      periodKey: '2026-12',
      status: 'inactive',
      intervals: [{ from_period_key: '2026-12', to_period_key: null }],
    }),
    true,
  );
  assert.equal(
    shouldSkipNewOfficeWorkForPeriod({
      periodKey: '2026-11',
      status: 'inactive',
      intervals: [{ from_period_key: '2026-12', to_period_key: null }],
    }),
    false,
  );
  assert.match(view, /onClientProfileSaved[\s\S]*onApplyAggregate/);
  assert.match(view, /clientOperationsRegistryRowWashClass\(row\)/);
  assert.match(
    readFileSync(join(dir, '../../../web/src/lib/client-operations-office-inactive-row.pure.ts'), 'utf8'),
    /is-office-inactive/,
  );
  assert.match(workspace, /onClientProfileSavedRef\.current/);

  const migration = readFileSync(
    join(dir, '../../../../supabase/migrations/260_client_operations_office_inactivity_periods.sql'),
    'utf8',
  );
  assert.match(migration, /enable row level security/);
  assert.match(migration, /organizations_for_current_auth_user/);
  assert.match(migration, /co_office_inactivity_no_overlap/);
  assert.match(migration, /exclude using gist/);
  assert.match(migration, /idx_co_office_inactivity_one_open/);
  assert.match(migration, /apply_client_operations_office_status/);
  assert.match(migration, /grant execute on function public\.apply_client_operations_office_status/);
  assert.match(migration, /revoke all on function public\.apply_client_operations_office_status[\s\S]*from anon, authenticated/);
  assert.doesNotMatch(migration, /insert into public\.client_operations_office_inactivity_periods[\s\S]*select[\s\S]*from public\.clients/);
});
