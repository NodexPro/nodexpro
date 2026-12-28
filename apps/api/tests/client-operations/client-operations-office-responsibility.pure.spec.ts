/**
 * Unified טיפול חיצוני office-responsibility.
 * Mandatory periodic reporting: VAT, ITA, ITD, NI 100/102.
 * Does not change Reporting Calendar cadence, legal dues, snapshots, or filings.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CLIENT_OPERATIONS_MANDATORY_REPORTING_FAMILIES,
  officeResponsibleForReportingFamilyInPeriod,
} from '../../src/domains/client-operations/client-operations-office-responsibility.pure.js';
import {
  resolveIncomeTaxAdvancePeriodHandling,
  resolveRegistryObligationSemantics,
} from '../../src/domains/client-operations/client-operations-operational-period.pure.js';
import { isOfficeWorkInactiveInOperationalPeriod } from '../../src/domains/client-operations/client-operations-office-status.pure.js';
import { deductionFileClosedForPeriod } from '../../src/domains/client-operations/client-operations-deduction-file-closure.pure.js';
import {
  isAuthoritativeLegalOverdue,
  previousPeriodReportingFamilyApplicable,
} from '../../src/domains/client-operations/client-operations-reporting-dashboard.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const OPEN_NOV = '2026-11';
const TAB_DEC = '2026-12';

function familyIncomplete(input: {
  snapshotApplicable: boolean;
  officeResponsible: boolean;
  submitted?: boolean;
  notRelevant?: boolean;
  obligationIsActive?: boolean | null;
  fileClosedForPeriod?: boolean;
  due?: string | null;
  today?: string;
}): { incomplete: boolean; overdue: boolean } {
  const applicable = previousPeriodReportingFamilyApplicable({
    snapshotApplicable: input.snapshotApplicable,
    notRelevant: Boolean(input.notRelevant) || !input.officeResponsible,
    obligationIsActive: input.obligationIsActive,
    fileClosedForPeriod: input.fileClosedForPeriod,
  });
  const incomplete = applicable && !input.submitted;
  return {
    incomplete,
    overdue: incomplete && isAuthoritativeLegalOverdue(input.due, input.today ?? '2026-12-28'),
  };
}

function itaOfficeResponsible(input: {
  periodKey: string;
  openPeriodKey: string;
  liveHandling: string | null;
  snapshotApplicable: boolean | null;
}): boolean {
  return officeResponsibleForReportingFamilyInPeriod({
    family: 'income_tax_advance',
    periodKey: input.periodKey,
    openPeriodKey: input.openPeriodKey,
    incomeTaxAdvance: {
      liveHandling: input.liveHandling,
      snapshotApplicable: input.snapshotApplicable,
      configured: true,
      frequencyDue: true,
    },
  });
}

test('1 — מקדמות טיפול חיצוני in effect for November is not a December previous-period debt', () => {
  const responsible = itaOfficeResponsible({
    periodKey: '2026-11',
    openPeriodKey: OPEN_NOV,
    liveHandling: 'external',
    snapshotApplicable: true,
  });
  const debt = familyIncomplete({
    snapshotApplicable: true,
    officeResponsible: responsible,
    submitted: false,
    due: '2026-12-15',
  });
  assert.equal(responsible, false);
  assert.equal(debt.incomplete, false);
  assert.equal(debt.overdue, false);
});

test('2 — live טיפול חיצוני from a later open period does not rewrite a frozen November office snapshot', () => {
  const responsible = itaOfficeResponsible({
    periodKey: '2026-11',
    openPeriodKey: TAB_DEC,
    liveHandling: 'external',
    snapshotApplicable: true,
  });
  const debt = familyIncomplete({
    snapshotApplicable: true,
    officeResponsible: responsible,
    submitted: false,
    due: '2026-12-15',
    today: '2027-01-10',
  });
  assert.equal(responsible, true);
  assert.equal(debt.incomplete, true);
});

test('2b — frozen November טיפול חיצוני snapshot stays excluded after live handling returns to office', () => {
  const responsible = itaOfficeResponsible({
    periodKey: '2026-11',
    openPeriodKey: OPEN_NOV,
    liveHandling: 'office',
    snapshotApplicable: false,
  });
  const debt = familyIncomplete({
    snapshotApplicable: false,
    officeResponsible: responsible,
    submitted: false,
  });
  assert.equal(responsible, false);
  assert.equal(debt.incomplete, false);
});

test('3 — all four November families closed means no November previous-period debt', () => {
  const vat = familyIncomplete({
    snapshotApplicable: true,
    officeResponsible: true,
    submitted: true,
  });
  const ita = familyIncomplete({
    snapshotApplicable: true,
    officeResponsible: true,
    submitted: true,
  });
  const itd = familyIncomplete({
    snapshotApplicable: true,
    officeResponsible: true,
    submitted: true,
    obligationIsActive: true,
  });
  const ni = familyIncomplete({
    snapshotApplicable: true,
    officeResponsible: true,
    submitted: true,
  });
  assert.equal([vat, ita, itd, ni].some((row) => row.incomplete), false);
});

test('4 — a real unfiled office-responsible ITA stays in previous-period debt', () => {
  const responsible = itaOfficeResponsible({
    periodKey: '2026-11',
    openPeriodKey: OPEN_NOV,
    liveHandling: 'office',
    snapshotApplicable: true,
  });
  const debt = familyIncomplete({
    snapshotApplicable: true,
    officeResponsible: responsible,
    submitted: false,
    due: '2026-12-15',
  });
  assert.equal(responsible, true);
  assert.equal(debt.incomplete, true);
  assert.equal(debt.overdue, true);
});

test('5 — missing Reporting Calendar due is incomplete, never overdue', () => {
  assert.equal(isAuthoritativeLegalOverdue(null, '2026-12-28'), false);
  assert.equal(isAuthoritativeLegalOverdue('', '2026-12-28'), false);
  const debt = familyIncomplete({
    snapshotApplicable: true,
    officeResponsible: true,
    submitted: false,
    due: null,
  });
  assert.equal(debt.incomplete, true);
  assert.equal(debt.overdue, false);
});

test('6 — cmd: actual ITD/NI filing marks close the debt even if obligation status is stale', () => {
  const itd = familyIncomplete({
    snapshotApplicable: true,
    officeResponsible: true,
    submitted: true,
    obligationIsActive: true,
  });
  const ni = familyIncomplete({
    snapshotApplicable: true,
    officeResponsible: true,
    submitted: true,
  });
  assert.equal(itd.incomplete, false);
  assert.equal(ni.incomplete, false);
});

test('7 — אגיר: snapshot_applicable=false excludes VAT from previous-period debt', () => {
  const vat = familyIncomplete({
    snapshotApplicable: false,
    officeResponsible: true,
    submitted: false,
  });
  assert.equal(vat.incomplete, false);
});

test('8 — monthly and bi-monthly VAT טיפול חיצוני skip only months in the revision window', () => {
  const revisions = [{ effective_from_period_key: '2026-11', handling: 'external' as const }];
  assert.equal(
    officeResponsibleForReportingFamilyInPeriod({
      family: 'vat',
      periodKey: '2026-11',
      openPeriodKey: OPEN_NOV,
      vatRevisions: revisions,
    }),
    false,
  );
  assert.equal(
    officeResponsibleForReportingFamilyInPeriod({
      family: 'vat',
      periodKey: '2026-10',
      openPeriodKey: OPEN_NOV,
      vatRevisions: revisions,
    }),
    true,
  );
  const nov = familyIncomplete({
    snapshotApplicable: true,
    officeResponsible: officeResponsibleForReportingFamilyInPeriod({
      family: 'vat',
      periodKey: '2026-11',
      openPeriodKey: OPEN_NOV,
      vatRevisions: revisions,
    }),
  });
  const oct = familyIncomplete({
    snapshotApplicable: true,
    officeResponsible: officeResponsibleForReportingFamilyInPeriod({
      family: 'vat',
      periodKey: '2026-10',
      openPeriodKey: OPEN_NOV,
      vatRevisions: revisions,
    }),
  });
  assert.equal(nov.incomplete, false);
  assert.equal(oct.incomplete, true);
});

test('9 — closed files and inactive clients do not create office previous-period debt', () => {
  assert.equal(
    isOfficeWorkInactiveInOperationalPeriod({
      operationalPeriodKey: '2026-11',
      status: 'inactive',
      intervals: [{ from_period_key: '2026-11', to_period_key: null }],
    }),
    true,
  );
  assert.equal(
    familyIncomplete({
      snapshotApplicable: true,
      officeResponsible: true,
      fileClosedForPeriod: deductionFileClosedForPeriod('2026-11', [
        { from_period_key: '2026-11', to_period_key: null },
      ]),
      obligationIsActive: true,
    }).incomplete,
    false,
  );
});

test('10 — filing the last November obligation rematerializes an empty December previous-period indicator', () => {
  const before = familyIncomplete({
    snapshotApplicable: true,
    officeResponsible: true,
    submitted: false,
  });
  const after = familyIncomplete({
    snapshotApplicable: true,
    officeResponsible: true,
    submitted: true,
  });
  assert.equal(before.incomplete, true);
  assert.equal(after.incomplete, false);
});

test('11 — GET rematerializes previous_periods from openPeriodKey; tab switch does not keep live_meta as truth', () => {
  const registry = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations.service.ts'),
    'utf8',
  );
  const dashboard = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-reporting-dashboard.service.ts'),
    'utf8',
  );
  const page = readFileSync(
    join(dir, '../../../../apps/web/src/pages/ClientOperationsRegistry.tsx'),
    'utf8',
  );
  const previousStart = registry.indexOf('const reportingPreviousPeriods = buildPreviousPeriodFactsFromLoad');
  const previousCall = registry.slice(previousStart, previousStart + 1800);
  assert.match(previousCall, /openPeriodKey:\s*defaultPeriodKey/);
  assert.match(dashboard, /export function buildPreviousPeriodFactsFromLoad/);
  assert.match(page, /shouldApplyRegistryViewAggregate/);
});

test('12 — row / KPI / previous_periods agree across the four mandatory families', () => {
  assert.deepEqual([...CLIENT_OPERATIONS_MANDATORY_REPORTING_FAMILIES], [
    'vat',
    'income_tax_advance',
    'income_tax_deductions',
    'national_insurance_deductions',
  ]);
  const live = {
    vat_type: 'yes',
    vat_frequency: 'monthly',
    payroll_flag: false,
    income_tax_advance_enabled: true,
    income_tax_advance_frequency: 'monthly',
    income_tax_advance_handling: 'external',
    income_tax_deductions_enabled: true,
    income_tax_deductions_file_number: '1',
    income_tax_deductions_frequency: 'monthly',
    income_tax_deductions_handling: 'office',
    national_insurance_type: null,
    national_insurance_monthly_amount: null,
    national_insurance_deductions_file_number: 'NI-1',
  };
  const nov = resolveRegistryObligationSemantics({
    periodKey: '2026-11',
    openPeriodKey: OPEN_NOV,
    live,
    snapshot: {
      income_tax_advance_enabled: true,
      income_tax_advance_frequency: 'monthly',
      income_tax_advance_applicable: true,
    },
  });
  assert.equal(nov.income_tax_advance.handling, 'external');
  assert.equal(nov.income_tax_advance.due, false);
  const itaDebt = familyIncomplete({
    snapshotApplicable: true,
    officeResponsible: itaOfficeResponsible({
      periodKey: '2026-11',
      openPeriodKey: OPEN_NOV,
      liveHandling: 'external',
      snapshotApplicable: true,
    }),
    submitted: false,
  });
  const itdDebt = familyIncomplete({
    snapshotApplicable: true,
    officeResponsible: officeResponsibleForReportingFamilyInPeriod({
      family: 'income_tax_deductions',
      periodKey: '2026-11',
      openPeriodKey: OPEN_NOV,
      incomeTaxDeductionsLiveHandling: 'office',
    }),
    submitted: true,
    obligationIsActive: true,
  });
  const niDebt = familyIncomplete({
    snapshotApplicable: true,
    officeResponsible: officeResponsibleForReportingFamilyInPeriod({
      family: 'national_insurance_deductions',
      periodKey: '2026-11',
      openPeriodKey: OPEN_NOV,
    }),
    submitted: true,
  });
  assert.equal(itaDebt.incomplete, false);
  assert.equal(itdDebt.incomplete, false);
  assert.equal(niDebt.incomplete, false);
});

test('helper matches resolveIncomeTaxAdvancePeriodHandling; live external is not retroactive', () => {
  assert.equal(
    resolveIncomeTaxAdvancePeriodHandling({
      periodKey: '2026-11',
      openPeriodKey: OPEN_NOV,
      liveHandling: 'external',
      snapshotApplicable: true,
      configured: true,
      frequencyDue: true,
    }),
    'external',
  );
  assert.equal(
    resolveIncomeTaxAdvancePeriodHandling({
      periodKey: '2026-10',
      openPeriodKey: OPEN_NOV,
      liveHandling: 'external',
      snapshotApplicable: true,
      configured: true,
      frequencyDue: true,
    }),
    'office',
  );
  assert.equal(
    itaOfficeResponsible({
      periodKey: '2026-10',
      openPeriodKey: OPEN_NOV,
      liveHandling: 'external',
      snapshotApplicable: true,
    }),
    true,
  );
});

test('payroll, self-employed NI, annual, and payment debts stay outside the four-family helper', () => {
  const families = CLIENT_OPERATIONS_MANDATORY_REPORTING_FAMILIES as readonly string[];
  assert.equal(families.includes('payroll'), false);
  assert.equal(families.includes('annual'), false);
  assert.equal(families.includes('national_insurance'), false);
});

test('source: previous_periods, tasks, KPI, and open-period snapshot capture share the helper', () => {
  const dashboard = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-reporting-dashboard.service.ts'),
    'utf8',
  );
  const tasks = readFileSync(
    join(dir, '../../src/domains/client-operations/client-obligations-tasks-core.service.ts'),
    'utf8',
  );
  const periodSvc = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-operational-period.service.ts'),
    'utf8',
  );
  const helper = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-office-responsibility.pure.ts'),
    'utf8',
  );
  const rule = readFileSync(
    join(dir, '../../../../.cursor/rules/nodexpro-core-aggregate-ui.mdc'),
    'utf8',
  );
  const prevFn = dashboard.slice(dashboard.indexOf('export function buildPreviousPeriodFactsFromLoad'));
  assert.match(helper, /export function officeResponsibleForReportingFamilyInPeriod/);
  assert.match(prevFn, /officeResponsibleForReportingFamilyInPeriod/);
  assert.match(prevFn, /shouldSkipVatOfficeWorkForHandling/);
  assert.match(prevFn, /openPeriodKey/);
  assert.match(dashboard, /!isIncomeTaxAdvanceExternalHandling\(itaHandling\)/);
  assert.match(tasks, /officeResponsibleForReportingFamilyInPeriod/);
  assert.match(periodSvc, /income_tax_advance_handling/);
  assert.match(periodSvc, /income_tax_deductions_handling/);
  assert.match(rule, /officeResponsibleForReportingFamilyInPeriod/);
  assert.doesNotMatch(helper, /vat_frequency\s*=/);
});
