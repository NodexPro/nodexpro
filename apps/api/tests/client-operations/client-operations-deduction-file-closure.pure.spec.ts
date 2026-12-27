import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertCanonicalZentaxMigrationMatchesRepo,
  assertRepoMigrationCheckedIn,
  canonicalZentaxMigrationCheckSkip,
} from '../helpers/canonical-zentax-migrations.js';
import {
  applyIncomeTaxDeductionsFileClosureCell,
  applyNiDeductionsFileClosureCell,
  deductionFileClosedForPeriod,
  deductionFileWasActiveDuring126Cycle,
  filterDerivedNiDeductions126CyclesForClosure,
  latestActiveDeductionFilePeriodKey,
  deductionFileClosureEarlierPeriodsUnchanged,
  nextDeductionFileClosureIntervals,
  niDeductions126RemainsAfterFileClosure,
  resolvePayrollApplicabilityWithDeductionFileClosure,
  SET_INCOME_TAX_DEDUCTIONS_FILE_INACTIVE_COMMAND,
  SET_NATIONAL_INSURANCE_DEDUCTIONS_FILE_INACTIVE_COMMAND,
} from '../../src/domains/client-operations/client-operations-deduction-file-closure.pure.js';
import { buildNiDeductionsRegistryCell } from '../../src/domains/client-operations/client-operations-ni-deductions-126.pure.js';
import { buildIncomeTaxDeductionsRegistryCell } from '../../src/domains/client-operations/client-operations-operational-period.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));

test('close from selected 11.26 does not rewrite 09.26 or 10.26; 11.26+ stay closed', () => {
  const intervals = nextDeductionFileClosureIntervals({
    inactive: true,
    existing: [],
    selectedPeriodKey: '2026-11',
  });
  assert.deepEqual(intervals, [{ from_period_key: '2026-11', to_period_key: null }]);
  assert.equal(deductionFileClosedForPeriod('2026-09', intervals), false);
  assert.equal(deductionFileClosedForPeriod('2026-10', intervals), false);
  assert.equal(deductionFileClosedForPeriod('2026-11', intervals), true);
  assert.equal(deductionFileClosedForPeriod('2026-12', intervals), true);
  assert.equal(deductionFileClosedForPeriod('2027-01', intervals), true);
});

test('reactivate from 02.27 keeps 11.26–01.27 closed and restores 02.27+', () => {
  const closed = nextDeductionFileClosureIntervals({
    inactive: true,
    existing: [],
    selectedPeriodKey: '2026-11',
  });
  const reopened = nextDeductionFileClosureIntervals({
    inactive: false,
    existing: closed,
    selectedPeriodKey: '2027-02',
  });
  assert.deepEqual(reopened, [{ from_period_key: '2026-11', to_period_key: '2027-01' }]);
  assert.equal(deductionFileClosedForPeriod('2026-11', reopened), true);
  assert.equal(deductionFileClosedForPeriod('2026-12', reopened), true);
  assert.equal(deductionFileClosedForPeriod('2027-01', reopened), true);
  assert.equal(deductionFileClosedForPeriod('2027-02', reopened), false);
  assert.equal(deductionFileClosedForPeriod('2027-03', reopened), false);
});

test('multiple close/reopen cycles keep earlier closed ranges', () => {
  let intervals = nextDeductionFileClosureIntervals({
    inactive: true,
    existing: [],
    selectedPeriodKey: '2026-11',
  });
  intervals = nextDeductionFileClosureIntervals({
    inactive: false,
    existing: intervals,
    selectedPeriodKey: '2027-02',
  });
  intervals = nextDeductionFileClosureIntervals({
    inactive: true,
    existing: intervals,
    selectedPeriodKey: '2027-06',
  });
  assert.deepEqual(intervals, [
    { from_period_key: '2026-11', to_period_key: '2027-01' },
    { from_period_key: '2027-06', to_period_key: null },
  ]);
  assert.equal(deductionFileClosedForPeriod('2027-02', intervals), false);
  assert.equal(deductionFileClosedForPeriod('2027-05', intervals), false);
  assert.equal(deductionFileClosedForPeriod('2027-06', intervals), true);
});

test('close and reopen never change periods before the selected tab, including repeated cycles', () => {
  const steps: Array<{ inactive: boolean; selectedPeriodKey: string }> = [
    { inactive: true, selectedPeriodKey: '2026-11' },
    { inactive: false, selectedPeriodKey: '2027-02' },
    { inactive: true, selectedPeriodKey: '2027-06' },
    { inactive: false, selectedPeriodKey: '2027-09' },
    { inactive: true, selectedPeriodKey: '2028-01' },
  ];
  let existing: Array<{ from_period_key: string; to_period_key: string | null }> = [];
  for (const step of steps) {
    const next = nextDeductionFileClosureIntervals({
      inactive: step.inactive,
      existing,
      selectedPeriodKey: step.selectedPeriodKey,
    });
    assert.equal(
      deductionFileClosureEarlierPeriodsUnchanged({
        existing,
        next,
        selectedPeriodKey: step.selectedPeriodKey,
      }),
      true,
      `earlier periods changed at ${step.selectedPeriodKey}`,
    );
    existing = next;
  }
});

test('stale snapshot replace would reopen 11.26; applying against current rows does not', () => {
  const fromA = nextDeductionFileClosureIntervals({
    inactive: true,
    existing: [],
    selectedPeriodKey: '2026-11',
  });
  const staleB = nextDeductionFileClosureIntervals({
    inactive: true,
    existing: [],
    selectedPeriodKey: '2026-12',
  });
  assert.equal(deductionFileClosedForPeriod('2026-11', staleB), false);
  assert.equal(
    deductionFileClosureEarlierPeriodsUnchanged({
      existing: fromA,
      next: staleB,
      selectedPeriodKey: '2026-12',
    }),
    false,
  );
  const freshB = nextDeductionFileClosureIntervals({
    inactive: true,
    existing: fromA,
    selectedPeriodKey: '2026-12',
  });
  assert.deepEqual(freshB, fromA);
  assert.equal(deductionFileClosedForPeriod('2026-11', freshB), true);
});

test('reactivation inside a completed closed interval starts from the selected tab', () => {
  const completed = [{ from_period_key: '2026-11', to_period_key: '2027-06' }];
  const reopened = nextDeductionFileClosureIntervals({
    inactive: false,
    existing: completed,
    selectedPeriodKey: '2027-02',
  });
  assert.deepEqual(reopened, [{ from_period_key: '2026-11', to_period_key: '2027-01' }]);
  assert.equal(deductionFileClosedForPeriod('2026-11', reopened), true);
  assert.equal(deductionFileClosedForPeriod('2027-01', reopened), true);
  assert.equal(deductionFileClosedForPeriod('2027-02', reopened), false);
  assert.equal(deductionFileClosedForPeriod('2027-06', reopened), false);
  assert.equal(deductionFileClosedForPeriod('2027-07', reopened), false);
  assert.equal(
    deductionFileClosureEarlierPeriodsUnchanged({
      existing: completed,
      next: reopened,
      selectedPeriodKey: '2027-02',
    }),
    true,
  );
});

test('reactivation inside a completed interval keeps a later explicit closed range', () => {
  const existing = [
    { from_period_key: '2026-11', to_period_key: '2027-06' },
    { from_period_key: '2027-09', to_period_key: null },
  ];
  const reopened = nextDeductionFileClosureIntervals({
    inactive: false,
    existing,
    selectedPeriodKey: '2027-02',
  });
  assert.deepEqual(reopened, [
    { from_period_key: '2026-11', to_period_key: '2027-01' },
    { from_period_key: '2027-09', to_period_key: null },
  ]);
  assert.equal(deductionFileClosedForPeriod('2027-06', reopened), false);
  assert.equal(deductionFileClosedForPeriod('2027-08', reopened), false);
  assert.equal(deductionFileClosedForPeriod('2027-09', reopened), true);
});

test('closure before a future closed interval is not ignored', () => {
  const futureOpen = [{ from_period_key: '2027-06', to_period_key: null }];
  const closed = nextDeductionFileClosureIntervals({
    inactive: true,
    existing: futureOpen,
    selectedPeriodKey: '2026-11',
  });
  assert.deepEqual(closed, [{ from_period_key: '2026-11', to_period_key: null }]);
  assert.equal(deductionFileClosedForPeriod('2026-10', closed), false);
  assert.equal(deductionFileClosedForPeriod('2026-11', closed), true);
  assert.equal(deductionFileClosedForPeriod('2027-05', closed), true);
  assert.equal(deductionFileClosedForPeriod('2027-06', closed), true);
  assert.equal(
    deductionFileClosureEarlierPeriodsUnchanged({
      existing: futureOpen,
      next: closed,
      selectedPeriodKey: '2026-11',
    }),
    true,
  );
});

test('closure before a completed future interval fills until that explicit state', () => {
  const futureClosed = [{ from_period_key: '2027-06', to_period_key: '2027-09' }];
  const closed = nextDeductionFileClosureIntervals({
    inactive: true,
    existing: futureClosed,
    selectedPeriodKey: '2026-11',
  });
  assert.deepEqual(closed, [{ from_period_key: '2026-11', to_period_key: '2027-09' }]);
  assert.equal(deductionFileClosedForPeriod('2026-10', closed), false);
  assert.equal(deductionFileClosedForPeriod('2027-05', closed), true);
  assert.equal(deductionFileClosedForPeriod('2027-09', closed), true);
  assert.equal(deductionFileClosedForPeriod('2027-10', closed), false);
});

test('closure in an open gap before a later interval keeps earlier completed months', () => {
  const existing = [
    { from_period_key: '2026-11', to_period_key: '2027-01' },
    { from_period_key: '2027-06', to_period_key: null },
  ];
  const closed = nextDeductionFileClosureIntervals({
    inactive: true,
    existing,
    selectedPeriodKey: '2027-03',
  });
  assert.deepEqual(closed, [
    { from_period_key: '2026-11', to_period_key: '2027-01' },
    { from_period_key: '2027-03', to_period_key: null },
  ]);
  assert.equal(deductionFileClosedForPeriod('2027-02', closed), false);
  assert.equal(deductionFileClosedForPeriod('2027-03', closed), true);
  assert.equal(deductionFileClosedForPeriod('2027-05', closed), true);
  assert.equal(
    deductionFileClosureEarlierPeriodsUnchanged({
      existing,
      next: closed,
      selectedPeriodKey: '2027-03',
    }),
    true,
  );
});

test('re-checking an already closed tab does not rewrite the start month', () => {
  const first = nextDeductionFileClosureIntervals({
    inactive: true,
    existing: [],
    selectedPeriodKey: '2026-11',
  });
  const again = nextDeductionFileClosureIntervals({
    inactive: true,
    existing: first,
    selectedPeriodKey: '2026-12',
  });
  assert.deepEqual(again, first);
});

test('שכר stays כן when only one of two files is closed (existing OR rule)', () => {
  assert.equal(
    resolvePayrollApplicabilityWithDeductionFileClosure({
      income_tax_deductions_file_number: '123',
      national_insurance_deductions_file_number: '456',
      incomeTaxDeductionsClosed: true,
      nationalInsuranceDeductionsClosed: false,
    }),
    true,
  );
  assert.equal(
    resolvePayrollApplicabilityWithDeductionFileClosure({
      income_tax_deductions_file_number: '123',
      national_insurance_deductions_file_number: '456',
      incomeTaxDeductionsClosed: false,
      nationalInsuranceDeductionsClosed: true,
    }),
    true,
  );
  assert.equal(
    resolvePayrollApplicabilityWithDeductionFileClosure({
      income_tax_deductions_file_number: '123',
      national_insurance_deductions_file_number: '456',
      incomeTaxDeductionsClosed: true,
      nationalInsuranceDeductionsClosed: true,
    }),
    false,
  );
});

test('closed ITD cell drops the square without keeping a disabled checkbox', () => {
  const open = buildIncomeTaxDeductionsRegistryCell({
    configured: true,
    due: true,
    completed: false,
  });
  const closed = applyIncomeTaxDeductionsFileClosureCell(open, true);
  assert.equal(closed.configured, false);
  assert.equal(closed.applicable, false);
  assert.equal(applyIncomeTaxDeductionsFileClosureCell(open, false).configured, true);
});

test('closed NI file removes 100/102 and keeps 126 through year-end and outstanding annual', () => {
  const open = buildNiDeductionsRegistryCell({
    configured: true,
    due: true,
    reported102: false,
    reported100: false,
    outstanding126: [{ reporting_year: 2026, cycle_type: 'h1' }],
  });
  const closed = applyNiDeductionsFileClosureCell({
    cell: open,
    closedThisPeriod: true,
    keep126: true,
    outstanding126Count: 1,
  });
  assert.equal(closed.items['102'].configured, false);
  assert.equal(closed.items['100'].configured, false);
  assert.equal(closed.items['126'].configured, true);
  assert.equal(closed.items['126'].applicable, true);
});

test('126 is not derived for years after the file was last active', () => {
  const intervals = nextDeductionFileClosureIntervals({
    inactive: true,
    existing: [],
    selectedPeriodKey: '2026-11',
  });
  assert.equal(
    deductionFileWasActiveDuring126Cycle({ reporting_year: 2026, cycle_type: 'annual' }, intervals),
    true,
  );
  assert.equal(
    deductionFileWasActiveDuring126Cycle({ reporting_year: 2026, cycle_type: 'h1' }, intervals),
    true,
  );
  assert.equal(
    deductionFileWasActiveDuring126Cycle({ reporting_year: 2027, cycle_type: 'annual' }, intervals),
    false,
  );
  assert.equal(
    deductionFileWasActiveDuring126Cycle({ reporting_year: 2027, cycle_type: 'h1' }, intervals),
    false,
  );
  const filtered = filterDerivedNiDeductions126CyclesForClosure(
    [
      { reporting_year: 2026, cycle_type: 'annual' },
      { reporting_year: 2027, cycle_type: 'h1' },
    ],
    intervals,
  );
  assert.deepEqual(filtered, [{ reporting_year: 2026, cycle_type: 'annual' }]);
});

test('126 square remains in 11.26/12.26 after mid-year close; 01.27 keeps outstanding only', () => {
  const intervals = nextDeductionFileClosureIntervals({
    inactive: true,
    existing: [],
    selectedPeriodKey: '2026-11',
  });
  const lastActive = latestActiveDeductionFilePeriodKey('2026-11', intervals);
  assert.equal(lastActive, '2026-10');
  assert.equal(
    niDeductions126RemainsAfterFileClosure({
      filePresent: true,
      closedThisPeriod: true,
      periodKey: '2026-11',
      lastActivePeriodKey: lastActive,
      outstanding126Count: 0,
    }),
    true,
  );
  assert.equal(
    niDeductions126RemainsAfterFileClosure({
      filePresent: true,
      closedThisPeriod: true,
      periodKey: '2026-12',
      lastActivePeriodKey: lastActive,
      outstanding126Count: 0,
    }),
    true,
  );
  assert.equal(
    niDeductions126RemainsAfterFileClosure({
      filePresent: true,
      closedThisPeriod: true,
      periodKey: '2027-01',
      lastActivePeriodKey: lastActive,
      outstanding126Count: 0,
    }),
    false,
  );
  assert.equal(
    niDeductions126RemainsAfterFileClosure({
      filePresent: true,
      closedThisPeriod: true,
      periodKey: '2027-01',
      lastActivePeriodKey: lastActive,
      outstanding126Count: 1,
    }),
    true,
  );
});

test('selected tab is the freeze point — not Date.now or businessMonthKey', () => {
  const src = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-deduction-file-closure.pure.ts'),
    'utf8',
  );
  assert.match(src, /selectedPeriodKey/);
  assert.doesNotMatch(src, /businessMonthKey|Date\.now|new Date\(/);
  assert.match(src, /SET_INCOME_TAX_DEDUCTIONS_FILE_INACTIVE_COMMAND/);
  assert.match(src, /SET_NATIONAL_INSURANCE_DEDUCTIONS_FILE_INACTIVE_COMMAND/);
  assert.equal(SET_INCOME_TAX_DEDUCTIONS_FILE_INACTIVE_COMMAND, 'set_income_tax_deductions_file_inactive');
  assert.equal(
    SET_NATIONAL_INSURANCE_DEDUCTIONS_FILE_INACTIVE_COMMAND,
    'set_national_insurance_deductions_file_inactive',
  );
});

test('שכר source is the existing deductions-file OR, not a new payroll rule', () => {
  const payrollSrc = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-operational-period.pure.ts'),
    'utf8',
  );
  assert.match(payrollSrc, /export function resolvePayrollApplicabilityFromDeductionsFiles/);
  const closureSrc = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-deduction-file-closure.pure.ts'),
    'utf8',
  );
  assert.match(closureSrc, /resolvePayrollApplicabilityFromDeductionsFiles/);
});

test('named commands overlay aggregate, tax tab checkboxes, and skip WE monthly work', () => {
  const registry = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations.service.ts'),
    'utf8',
  );
  const taxCmd = readFileSync(
    join(dir, '../../src/domains/client-operations/client-tax-commands.service.ts'),
    'utf8',
  );
  const taxTab = readFileSync(
    join(dir, '../../src/domains/client-operations/client-tax-tab-read-model.service.ts'),
    'utf8',
  );
  const we = readFileSync(
    join(dir, '../../src/domains/client-operations/client-obligations-tasks-core.service.ts'),
    'utf8',
  );
  const taxesUi = readFileSync(
    join(dir, '../../../web/src/components/ClientTaxesTab.tsx'),
    'utf8',
  );
  assert.match(registry, /loadDeductionFileClosureIntervals/);
  assert.match(registry, /buildPreviousPeriodFactsFromLoad\(\{[\s\S]*deductionFileClosureByClient/);
  assert.match(registry, /resolvePayrollApplicabilityWithDeductionFileClosure/);
  assert.match(registry, /applyNiDeductionsFileClosureCell/);
  assert.match(registry, /applyIncomeTaxDeductionsFileClosureCell/);
  assert.match(taxCmd, /set_income_tax_deductions_file_inactive/);
  assert.match(taxCmd, /set_national_insurance_deductions_file_inactive/);
  assert.match(taxCmd, /setClientOperationsDeductionFileInactiveFromCommand/);
  assert.doesNotMatch(taxCmd, /updateClientTaxSettings\(ctx, clientId, partial[\s\S]*set_income_tax_deductions_file_inactive/);
  assert.match(taxTab, /ded_file_inactive/);
  assert.match(taxTab, /ni_deductions_file_inactive/);
  assert.match(taxTab, /לא פעיל/);
  assert.match(taxTab, /row_key: 'ni_type'/);
  assert.doesNotMatch(taxTab, /row_key: 'ni_type'[\s\S]{0,180}inactive_checkbox/);
  assert.match(we, /client_operations_deduction_file_closure_periods/);
  assert.match(we, /!itdClosedThisMonth/);
  assert.match(we, /!niDedClosedThisPeriod/);
  assert.match(taxesUi, /onDeductionFileInactiveChange/);
  assert.match(taxesUi, /inactive_checkbox/);
});

test('migration 262 is additive, tenant-isolated, and does not rewrite reporting calendar', () => {
  const migration = readFileSync(
    join(dir, '../../../../supabase/migrations/262_client_operations_deduction_file_closure_periods.sql'),
    'utf8',
  );
  const calendar170 = readFileSync(
    join(dir, '../../../../supabase/migrations/170_country_reporting_calendar.sql'),
    'utf8',
  );
  assert.match(migration, /client_operations_deduction_file_closure_periods/);
  assert.match(migration, /file_kind in \('income_tax_deductions', 'national_insurance_deductions'\)/);
  assert.match(migration, /enable row level security/);
  assert.match(migration, /force row level security/);
  assert.match(
    migration,
    /revoke all on table public\.client_operations_deduction_file_closure_periods from authenticated/,
  );
  assert.doesNotMatch(migration, /^create policy /im);
  assert.match(migration, /apply_client_operations_deduction_file_closure/);
  assert.match(migration, /pg_advisory_xact_lock/);
  assert.match(migration, /for update/i);
  assert.match(migration, /p_selected_period_key/);
  assert.match(migration, /p_inactive boolean/);
  assert.match(migration, /cannot rewrite periods before the selected tab/);
  assert.doesNotMatch(migration, /p_intervals jsonb/);
  assert.match(migration, /next explicit state/);
  assert.doesNotMatch(migration, /v_has_open/);
  const service = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-deduction-file-closure.service.ts'),
    'utf8',
  );
  assert.match(service, /p_selected_period_key/);
  assert.match(service, /p_inactive: params\.inactive/);
  assert.doesNotMatch(service, /p_intervals/);
  assert.match(migration, /grant execute on function public\.apply_client_operations_deduction_file_closure/);
  assert.match(migration, /revoke all on function public\.apply_client_operations_deduction_file_closure[\s\S]*from anon, authenticated/);
  assert.doesNotMatch(
    migration,
    /insert into public\.client_operations_deduction_file_closure_periods[\s\S]*from public\.clients/,
  );
  assert.doesNotMatch(migration, /reporting_calendar|owner_legal|due_date/);
  assert.match(calendar170, /country_reporting_calendar_entries/);
});

test('262 file is checked into the repository migrations folder', () => {
  assertRepoMigrationCheckedIn('262_client_operations_deduction_file_closure_periods.sql');
});

test('262 file is also expected in the canonical Zentax migrations folder', {
  skip: canonicalZentaxMigrationCheckSkip(),
}, () => {
  assertCanonicalZentaxMigrationMatchesRepo(
    '262_client_operations_deduction_file_closure_periods.sql',
  );
});
