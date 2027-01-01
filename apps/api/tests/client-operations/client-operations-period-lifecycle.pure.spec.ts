/**
 * BUG-010 scope: מקדמות טיפול חיצוני must not rewrite earlier months.
 * Reporting Calendar cadence (חודשי / דו־חודשי) stays as previously approved.
 * BUG-004 inactivity remains command-calendar-month based.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  historicalPeriodUsesFrozenSnapshot,
  resolveIncomeTaxAdvancePeriodHandling,
  resolveRegistryObligationSemantics,
  type OperationalPeriodSnapshotInputs,
} from '../../src/domains/client-operations/client-operations-operational-period.pure.js';
import {
  buildClientOperationsRowWorkPresentation,
  closeOpenInactivityIntervals,
  isOfficeWorkInactiveInOperationalPeriod,
  nextOfficeInactivityIntervals,
  openInactivityInterval,
  type OfficeInactivityInterval,
} from '../../src/domains/client-operations/client-operations-office-status.pure.js';
import {
  applyOfficeInactiveReportingPresentation,
  buildReportingKpiCards,
  buildReportingRowPresentation,
  emptyReportingKpiClientFacts,
} from '../../src/domains/client-operations/client-operations-reporting-dashboard.pure.js';
import { applyRegistryQueryToRows } from '../../src/domains/client-operations/client-operations-registry-presentation.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));

function liveTax(over: Partial<OperationalPeriodSnapshotInputs> = {}): OperationalPeriodSnapshotInputs {
  return {
    vat_type: 'yes',
    vat_frequency: 'monthly',
    payroll_flag: false,
    income_tax_advance_enabled: true,
    income_tax_advance_frequency: 'monthly',
    income_tax_advance_handling: 'office',
    income_tax_deductions_enabled: true,
    income_tax_deductions_file_number: '935',
    income_tax_deductions_frequency: 'monthly',
    income_tax_deductions_handling: 'office',
    national_insurance_type: 'yes',
    national_insurance_monthly_amount: null,
    national_insurance_deductions_file_number: 'NI-1',
    ...over,
  };
}

function officeSnap(over: Record<string, unknown> = {}) {
  return {
    vat_type: 'yes',
    vat_frequency: 'monthly',
    income_tax_advance_enabled: true,
    income_tax_advance_frequency: 'monthly',
    income_tax_advance_applicable: true,
    income_tax_deductions_enabled: true,
    income_tax_deductions_frequency: 'monthly',
    national_insurance_type: 'yes',
    national_insurance_deductions_file_number: 'NI-1',
    ...over,
  };
}

function semantics(
  periodKey: string,
  openPeriodKey: string,
  live: OperationalPeriodSnapshotInputs,
  snapshot?: object | null,
) {
  return resolveRegistryObligationSemantics({
    periodKey,
    openPeriodKey,
    live,
    snapshot: snapshot === undefined ? null : snapshot,
  });
}

function assertReloadStable(
  periodKey: string,
  openPeriodKey: string,
  live: OperationalPeriodSnapshotInputs,
  snapshot: object | null,
) {
  const first = semantics(periodKey, openPeriodKey, live, snapshot);
  const reloaded = semantics(periodKey, openPeriodKey, live, snapshot);
  assert.deepEqual(reloaded, first, `reload ${periodKey}`);
}

test('ITA טיפול חיצוני in 11.26 leaves 10.26 office work and greys 11.26/12.26', () => {
  const before = liveTax();
  const octoberPinned = officeSnap();
  const octBefore = semantics('2026-10', '2026-11', before, octoberPinned);
  assert.equal(octBefore.income_tax_advance.handling, 'office');
  assert.equal(octBefore.income_tax_advance.due, true);
  assert.equal(octBefore.vat.due, true);

  const after = liveTax({
    income_tax_advance_handling: 'external',
    income_tax_advance_frequency: 'monthly',
    income_tax_advance_enabled: true,
  });
  const octAfter = semantics('2026-10', '2026-11', after, octoberPinned);
  const novAfter = semantics('2026-11', '2026-11', after, null);
  const decAfter = semantics('2026-12', '2026-11', after, null);

  assert.equal(octAfter.income_tax_advance.handling, 'office');
  assert.equal(octAfter.income_tax_advance.due, true);
  assert.equal(octAfter.vat.vat_frequency, 'monthly');
  assert.equal(octAfter.vat.due, true);
  assert.equal(novAfter.income_tax_advance.handling, 'external');
  assert.equal(novAfter.income_tax_advance.due, false);
  assert.equal(decAfter.income_tax_advance.handling, 'external');
  assert.equal(decAfter.income_tax_advance.due, false);
  assertReloadStable('2026-10', '2026-11', after, octoberPinned);
  assertReloadStable('2026-11', '2026-11', after, null);
  assertReloadStable('2026-12', '2026-11', after, null);
});

test('stale snapshot applicable=false does not paint live office ITA as טיפול חיצוני', () => {
  const novFrozen = officeSnap({
    income_tax_advance_applicable: false,
    income_tax_advance_frequency: 'monthly',
    income_tax_advance_enabled: true,
  });
  const liveDec = liveTax({
    income_tax_advance_handling: 'office',
    income_tax_advance_frequency: 'monthly',
  });
  const nov = semantics('2026-11', '2026-11', liveDec, novFrozen);
  const dec = semantics('2026-12', '2026-11', liveDec, null);
  assert.equal(nov.income_tax_advance.handling, 'office');
  assert.equal(nov.income_tax_advance.due, true);
  assert.equal(dec.income_tax_advance.handling, 'office');
  assert.equal(dec.income_tax_advance.due, true);
});

test('unpinned historical month keeps live חודשי/דו־חודשי cadence but not live ITA טיפול חיצוני', () => {
  const live = liveTax({
    income_tax_advance_handling: 'external',
    vat_frequency: 'bi_monthly',
  });
  const oct = semantics('2026-10', '2026-11', live, null);
  assert.equal(oct.vat.configured, true);
  assert.equal(oct.vat.vat_frequency, 'bi_monthly');
  assert.equal(oct.vat.due, true, 'VAT דו־חודשי even tab 10.26');
  assert.equal(oct.income_tax_advance.configured, true);
  assert.equal(oct.income_tax_advance.handling, 'office');
  assert.equal(oct.income_tax_advance.due, true);
  const nov = semantics('2026-11', '2026-11', live, null);
  assert.equal(nov.vat.due, false, 'VAT דו־חודשי odd tab 11.26');
  assert.equal(nov.income_tax_advance.handling, 'external');
});

function vatOnlySnap(over: Record<string, unknown> = {}) {
  return {
    vat_type: 'yes',
    vat_frequency: 'monthly',
    ...over,
  };
}

test('ITD settings on 11.26 do not add ניכויים squares to a frozen 10.26 tab', () => {
  const octoberFrozen = vatOnlySnap();
  assert.equal(historicalPeriodUsesFrozenSnapshot('2026-10', '2026-11', octoberFrozen), true);
  const before = liveTax();
  const octBefore = semantics('2026-10', '2026-11', before, octoberFrozen);
  assert.equal(octBefore.income_tax_deductions.configured, false);
  assert.equal(octBefore.income_tax_deductions.due, false);
  assert.equal(octBefore.vat.due, true);

  const after = liveTax({
    income_tax_deductions_enabled: true,
    income_tax_deductions_file_number: '935',
    income_tax_deductions_frequency: 'monthly',
  });
  const octAfter = semantics('2026-10', '2026-11', after, octoberFrozen);
  const novAfter = semantics('2026-11', '2026-11', after, null);
  const decAfter = semantics('2026-12', '2026-11', after, null);
  assert.equal(octAfter.income_tax_deductions.configured, false);
  assert.equal(octAfter.income_tax_deductions.due, false);
  assert.equal(octAfter.payroll.configured, false);
  assert.equal(octAfter.vat.due, true);
  assert.equal(novAfter.income_tax_deductions.configured, true);
  assert.equal(novAfter.income_tax_deductions.due, true);
  assert.equal(decAfter.income_tax_deductions.due, true);
  assertReloadStable('2026-10', '2026-11', after, octoberFrozen);
});

test('ITD דו־חודשי from 11.26 still uses even tabs forward; frozen 10.26 stays empty', () => {
  const octoberFrozen = vatOnlySnap();
  const live = liveTax({
    income_tax_deductions_enabled: true,
    income_tax_deductions_file_number: '935',
    income_tax_deductions_frequency: 'bi_monthly',
  });
  const oct = semantics('2026-10', '2026-11', live, octoberFrozen);
  const nov = semantics('2026-11', '2026-11', live, null);
  const dec = semantics('2026-12', '2026-11', live, null);
  assert.equal(oct.income_tax_deductions.configured, false);
  assert.equal(nov.income_tax_deductions.configured, true);
  assert.equal(nov.income_tax_deductions.due, false, 'odd tab 11.26 not due');
  assert.equal(dec.income_tax_deductions.due, true, 'even tab 12.26 due');
});

test('empty pre-setup snapshot still uses live חודשי/דו־חודשי cadence', () => {
  const live = liveTax({
    vat_frequency: 'bi_monthly',
    income_tax_deductions_enabled: true,
    income_tax_deductions_frequency: 'bi_monthly',
    income_tax_deductions_file_number: '935',
  });
  const oct = semantics('2026-10', '2026-11', live, {});
  assert.equal(historicalPeriodUsesFrozenSnapshot('2026-10', '2026-11', {}), false);
  assert.equal(oct.vat.configured, true);
  assert.equal(oct.vat.due, true);
  assert.equal(oct.income_tax_deductions.configured, true);
  assert.equal(oct.income_tax_deductions.due, true);
});

test('ITA handling helper: earlier months office, selected month forward external', () => {
  assert.equal(
    resolveIncomeTaxAdvancePeriodHandling({
      periodKey: '2026-10',
      openPeriodKey: '2026-11',
      liveHandling: 'external',
      configured: true,
      frequencyDue: true,
    }),
    'office',
  );
  assert.equal(
    resolveIncomeTaxAdvancePeriodHandling({
      periodKey: '2026-11',
      openPeriodKey: '2026-11',
      liveHandling: 'external',
      configured: true,
      frequencyDue: true,
    }),
    'external',
  );
  assert.equal(
    resolveIncomeTaxAdvancePeriodHandling({
      periodKey: '2026-12',
      openPeriodKey: '2026-11',
      liveHandling: 'external',
      configured: true,
      frequencyDue: true,
    }),
    'external',
  );
});

test('deactivate in December greys 12.26+ only; earlier tabs stay active; reactivation restores from June', () => {
  const now = new Date('2026-12-12T08:00:00.000Z');
  let intervals: OfficeInactivityInterval[] = nextOfficeInactivityIntervals({
    previousStatus: 'active',
    nextStatus: 'inactive',
    existingIntervals: [],
    commandPeriodKey: '2026-12',
  });
  assert.deepEqual(intervals, [{ from_period_key: '2026-12', to_period_key: null }]);
  for (const period of ['2026-10', '2026-11', '2026-12', '2027-01'] as const) {
    const row = buildClientOperationsRowWorkPresentation('inactive', {
      operationalPeriodKey: period,
      intervals,
      now,
    });
    const inactive = period >= '2026-12';
    assert.equal(row.work_cells_enabled, !inactive, period);
    assert.equal(row.row_tone, inactive ? 'inactive' : 'active', period);
  }

  intervals = [{ from_period_key: '2026-02', to_period_key: '2026-05' }];
  intervals = openInactivityInterval(intervals, '2026-09');
  intervals = closeOpenInactivityIntervals(intervals, '2026-12');
  const second = nextOfficeInactivityIntervals({
    previousStatus: 'active',
    nextStatus: 'inactive',
    existingIntervals: intervals,
    commandPeriodKey: '2027-03',
  });
  assert.deepEqual(second.at(-1), { from_period_key: '2027-03', to_period_key: null });
  assert.equal(
    isOfficeWorkInactiveInOperationalPeriod({
      operationalPeriodKey: '2026-04',
      intervals: second,
      status: 'inactive',
    }),
    true,
  );
  assert.equal(
    isOfficeWorkInactiveInOperationalPeriod({
      operationalPeriodKey: '2026-06',
      intervals: second,
      status: 'inactive',
    }),
    false,
  );
});

test('inactive month is excluded from KPI and sorts last; wash stays none', () => {
  const inactiveRow = {
    client_id: 'inactive',
    work_cells_enabled: false,
    row_work_state: 'inactive' as const,
    reporting: applyOfficeInactiveReportingPresentation(
      buildReportingRowPresentation([], '2026-12-12'),
      true,
    ),
    reporting_kpi: emptyReportingKpiClientFacts(),
  };
  const activeRow = {
    client_id: 'active',
    work_cells_enabled: true,
    row_work_state: 'active' as const,
    reporting: buildReportingRowPresentation([], '2026-12-12'),
    reporting_kpi: {
      annual_required: true,
      annual_submitted: false,
      capital_required: false,
      capital_submitted: false,
    },
  };
  const cards = buildReportingKpiCards([activeRow, inactiveRow]);
  const annual = cards.find((c) => c.id === 'annual');
  assert.equal(annual?.total_count, 1);
  assert.equal(inactiveRow.reporting.row_tone, 'none');
  const sorted = applyRegistryQueryToRows(
    [
      {
        client_id: 'inactive',
        client_name: 'א',
        work_cells_enabled: false,
        row_tone: 'inactive',
        cells: { client_name: 'א' },
      },
      {
        client_id: 'active',
        client_name: 'ב',
        work_cells_enabled: true,
        row_tone: 'active',
        cells: { client_name: 'ב' },
      },
    ],
    { sort_by: 'client_name', sort_dir: 'asc' },
  );
  assert.deepEqual(
    sorted.map((r) => r.client_id),
    ['active', 'inactive'],
  );
});

test('NodexPro §10 does not replace Reporting Calendar and is not a hotfix', () => {
  const rule = readFileSync(
    join(dir, '../../../../.cursor/rules/nodexpro-core-aggregate-ui.mdc'),
    'utf8',
  );
  assert.match(rule, /## 10\. Permanent rule — No automatic retroactive writes/);
  assert.match(rule, /Запрещены автоматические ретроактивные изменения/);
  assert.match(rule, /Reporting Calendar \/ Country Pack остаются источником периодичности/);
  assert.match(rule, /חודשי/);
  assert.match(rule, /דו־חודשי/);
  assert.match(rule, /טיפול חיצוני в מקדמות/);
  assert.match(rule, /ניכויים מס הכנסה/);
  assert.match(rule, /Asia\/Jerusalem/);
  assert.match(rule, /client-operations-period-lifecycle\.pure\.spec\.ts/);
  assert.doesNotMatch(rule, /BUG-010/);
  assert.match(rule, /новую модель отчётных периодов/);
});

test('source: ITA handling is not live-overlaid on earlier months; cadence helpers stay in place', () => {
  const periodPure = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-operational-period.pure.ts'),
    'utf8',
  );
  const periodSvc = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-operational-period.service.ts'),
    'utf8',
  );
  const taxCommands = readFileSync(
    join(dir, '../../src/domains/client-operations/client-tax-commands.service.ts'),
    'utf8',
  );
  const core = readFileSync(
    join(dir, '../../src/domains/client-operations/client-obligations-tasks-core.service.ts'),
    'utf8',
  );
  const reporting = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-reporting-dashboard.service.ts'),
    'utf8',
  );
  assert.match(periodPure, /resolveIncomeTaxAdvancePeriodHandling/);
  assert.match(periodPure, /historicalPeriodUsesFrozenSnapshot/);
  assert.match(periodPure, /isVatPaturApplicableForOperationalPeriod|resolveVatApplicabilityForOperationalPeriod/);
  assert.doesNotMatch(periodPure, /periodSettingsUseLiveTax/);
  assert.doesNotMatch(
    periodPure,
    /isIncomeTaxAdvanceExternalHandling\(liveAdvanceHandling\)\s*\? 'external'/,
  );
  assert.match(periodSvc, /selected < openPeriodKey/);
  assert.doesNotMatch(periodSvc, /input\.operationalPeriodKey < openPeriodKey/);
  assert.match(taxCommands, /operationalPeriodKey:\s*selectedPeriodKey/);
  assert.match(core, /officeExternalHandlingPeriodKey/);
  assert.match(reporting, /period_applicability\?\.income_tax_advance_handling/);
});
