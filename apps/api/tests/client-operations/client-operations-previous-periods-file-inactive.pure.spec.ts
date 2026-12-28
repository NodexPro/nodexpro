/**
 * Previous-period reporting debts must follow selected-tab applicability.
 * תיק ניכויים לא פעיל hides squares on the working table; snapshot flags must
 * not keep that month overdue. KPI, cadence, filing status, snapshots, and
 * file-closure writes stay unchanged.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deductionFileClosedForPeriod } from '../../src/domains/client-operations/client-operations-deduction-file-closure.pure.js';
import { previousPeriodReportingFamilyApplicable } from '../../src/domains/client-operations/client-operations-reporting-dashboard.pure.js';
import { shouldSkipVatOfficeWorkForHandling } from '../../src/domains/client-operations/client-operations-vat-handling.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));

const TEST3_ITD_SNAPSHOT_APPLICABLE = true;
const TEST3_NI_SNAPSHOT_APPLICABLE = true;
const CLOSED_FROM_NOVEMBER = [{ from_period_key: '2026-11', to_period_key: null }];

function familyDebt(input: {
  snapshotApplicable: boolean;
  periodKey: string;
  intervals: readonly { from_period_key: string; to_period_key: string | null }[];
  notRelevant?: boolean;
  obligationIsActive?: boolean | null;
}): boolean {
  return previousPeriodReportingFamilyApplicable({
    snapshotApplicable: input.snapshotApplicable,
    notRelevant: input.notRelevant,
    obligationIsActive: input.obligationIsActive,
    fileClosedForPeriod: deductionFileClosedForPeriod(input.periodKey, input.intervals),
  });
}

test('BEFORE: Test3 snapshot-applicable unfiled ITD+NI 11.26 still count as debt without לא פעיל', () => {
  assert.equal(
    familyDebt({
      snapshotApplicable: TEST3_ITD_SNAPSHOT_APPLICABLE,
      periodKey: '2026-11',
      intervals: [],
      obligationIsActive: true,
    }),
    true,
  );
  assert.equal(
    familyDebt({
      snapshotApplicable: TEST3_NI_SNAPSHOT_APPLICABLE,
      periodKey: '2026-11',
      intervals: [],
    }),
    true,
  );
});

test('AFTER: תיק ניכויים לא פעיל from 11.26 drops ITD and NI 100/102 debts for that month', () => {
  assert.equal(deductionFileClosedForPeriod('2026-11', CLOSED_FROM_NOVEMBER), true);
  assert.equal(
    familyDebt({
      snapshotApplicable: TEST3_ITD_SNAPSHOT_APPLICABLE,
      periodKey: '2026-11',
      intervals: CLOSED_FROM_NOVEMBER,
      obligationIsActive: true,
    }),
    false,
  );
  assert.equal(
    familyDebt({
      snapshotApplicable: TEST3_NI_SNAPSHOT_APPLICABLE,
      periodKey: '2026-11',
      intervals: CLOSED_FROM_NOVEMBER,
    }),
    false,
  );
});

test('לא פעיל from 11.26 does not clear an earlier still-open 10.26 debt', () => {
  assert.equal(deductionFileClosedForPeriod('2026-10', CLOSED_FROM_NOVEMBER), false);
  assert.equal(
    familyDebt({
      snapshotApplicable: true,
      periodKey: '2026-10',
      intervals: CLOSED_FROM_NOVEMBER,
      obligationIsActive: true,
    }),
    true,
  );
});

test('waiting_for_salary_data is not a not_relevant / inactive gate; open file stays in debt', () => {
  assert.equal(
    familyDebt({
      snapshotApplicable: true,
      periodKey: '2026-11',
      intervals: [],
      obligationIsActive: true,
    }),
    true,
  );
});

test('VAT טיפול חיצוני from 11.26 drops previous VAT debt for that month; 10.26 stays', () => {
  const revisions = [{ effective_from_period_key: '2026-11', handling: 'external' as const }];
  assert.equal(shouldSkipVatOfficeWorkForHandling({ periodKey: '2026-11', revisions }), true);
  assert.equal(shouldSkipVatOfficeWorkForHandling({ periodKey: '2026-10', revisions }), false);
  assert.equal(
    previousPeriodReportingFamilyApplicable({
      snapshotApplicable: true,
      notRelevant: shouldSkipVatOfficeWorkForHandling({ periodKey: '2026-11', revisions }),
    }),
    false,
  );
  assert.equal(
    previousPeriodReportingFamilyApplicable({
      snapshotApplicable: true,
      notRelevant: shouldSkipVatOfficeWorkForHandling({ periodKey: '2026-10', revisions }),
    }),
    true,
  );
});

test('ITA snapshot-applicable 11.26 is still a debt; live handling is not applied retroactively', () => {
  assert.equal(previousPeriodReportingFamilyApplicable({ snapshotApplicable: true }), true);
});

test('12.26 previous-period widget keeps real unfiled 11.26 debts; snapshot applicable is not greenwashed', () => {
  assert.equal(
    previousPeriodReportingFamilyApplicable({
      snapshotApplicable: true,
      obligationIsActive: true,
    }),
    true,
  );
  assert.equal(
    previousPeriodReportingFamilyApplicable({
      snapshotApplicable: true,
      notRelevant: false,
      obligationIsActive: true,
      fileClosedForPeriod: false,
    }),
    true,
  );
});

test('previous debts reuse loaded closure intervals — no second query, KPI path untouched', () => {
  const registry = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations.service.ts'),
    'utf8',
  );
  const dashboardService = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-reporting-dashboard.service.ts'),
    'utf8',
  );
  const dashboardPure = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-reporting-dashboard.pure.ts'),
    'utf8',
  );
  const previousStart = registry.indexOf(
    'const reportingPreviousPeriods = buildPreviousPeriodFactsFromLoad',
  );
  const previousCall = registry.slice(previousStart, previousStart + 1600);
  assert.match(previousCall, /deductionFileClosureByClient/);
  assert.match(previousCall, /vatHandlingByClient/);
  assert.doesNotMatch(previousCall, /loadDeductionFileClosureIntervals/);
  assert.doesNotMatch(previousCall, /loadVatHandlingRevisionsForClients/);
  assert.match(dashboardService, /deductionFileClosedForPeriod/);
  assert.match(dashboardService, /previousPeriodReportingFamilyApplicable/);
  assert.match(dashboardService, /shouldSkipVatOfficeWorkForHandling/);
  assert.doesNotMatch(dashboardService, /loadDeductionFileClosureIntervals/);
  assert.doesNotMatch(dashboardService, /loadVatHandlingRevisionsForClients/);
  const attachFn = dashboardService.slice(
    dashboardService.indexOf('export function attachReportingPresentationToRegistryRow'),
    dashboardService.indexOf('export function buildPreviousPeriodFactsFromLoad'),
  );
  assert.doesNotMatch(attachFn, /previousPeriodReportingFamilyApplicable/);
  assert.doesNotMatch(attachFn, /deductionFileClosedForPeriod/);
  assert.match(dashboardPure, /Does not change KPI/);
});
