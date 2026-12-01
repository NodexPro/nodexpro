/**
 * Periodic reporting tabs: מע״מ and מקדמות share even-tab דו-חודשי.
 * ניכויים keep their own existing even-tab operational cadence.
 * Aggregates are asserted, not source-string presence alone.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  computeOperationalPeriodApplicability,
  incomeTaxAdvanceFilingPeriodIdentity,
  isIncomeTaxDeductionsFrequencyApplicableForOperationalPeriod,
  isIncomeTaxFrequencyApplicableForOperationalPeriod,
  isVatBiMonthlyApplicableForOperationalPeriod,
  isVatMonthlyApplicableForOperationalPeriod,
  resolveNationalInsuranceApplicability,
  resolveRegistryObligationSemantics,
  type OperationalPeriodSnapshotInputs,
} from '../../src/domains/client-operations/client-operations-operational-period.pure.js';
import {
  buildReportingCellInputFromFacts,
  buildReportingCellPresentation,
  buildReportingKpiCards,
  buildReportingRowPresentation,
  resolveExemptDeclarationTabPresentation,
  type ClientOperationsReportingFilingFact,
} from '../../src/domains/client-operations/client-operations-reporting-dashboard.pure.js';
import { formatIncomeTaxAdvanceRegistryFrequencyDisplayHe } from '../../src/domains/client-operations/client-operations-registry-presentation.pure.js';
import { computeVatRegistryColumnDisplayHe } from '../../src/domains/client-operations/vat-divuach.js';

const dir = dirname(fileURLToPath(import.meta.url));
const TODAY = '2026-12-01';
const TABS = ['2026-11', '2026-12', '2027-01', '2027-02'] as const;

function liveTax(over: Partial<OperationalPeriodSnapshotInputs> = {}): OperationalPeriodSnapshotInputs {
  return {
    vat_type: 'yes',
    vat_frequency: 'monthly',
    payroll_flag: null,
    income_tax_advance_enabled: true,
    income_tax_advance_frequency: 'monthly',
    income_tax_deductions_enabled: null,
    income_tax_deductions_file_number: null,
    income_tax_deductions_frequency: null,
    national_insurance_type: null,
    national_insurance_monthly_amount: null,
    national_insurance_deductions_file_number: null,
    ...over,
  };
}

function semantics(periodKey: string, live: OperationalPeriodSnapshotInputs) {
  return resolveRegistryObligationSemantics({
    periodKey,
    openPeriodKey: '2026-11',
    live,
    snapshot: {},
  });
}

test('1 — מע״מ חודשי is due on every tab', () => {
  for (const period of TABS) {
    assert.equal(isVatMonthlyApplicableForOperationalPeriod(period), true);
    assert.equal(semantics(period, liveTax()).vat.due, true);
  }
});

test('2 — מע״מ דו-חודשי even tabs due, odd tabs configured inactive', () => {
  const live = liveTax({ vat_frequency: 'bi_monthly' });
  for (const period of TABS) {
    const even = isVatBiMonthlyApplicableForOperationalPeriod(period);
    const cells = semantics(period, live);
    assert.equal(cells.vat.configured, true, period);
    assert.equal(cells.vat.due, even, period);
    assert.equal(computeVatRegistryColumnDisplayHe('עוסק מורשה', 'yes', 'bi_monthly'), 'דו-חודשי');
  }
});

test('3 — מקדמות חודשי is due on every tab', () => {
  for (const period of TABS) {
    assert.equal(isIncomeTaxFrequencyApplicableForOperationalPeriod('monthly', period), true);
    assert.equal(semantics(period, liveTax()).income_tax_advance.due, true);
  }
});

test('4 — מקדמות דו-חודשי even tabs due, odd tabs configured inactive', () => {
  const live = liveTax({
    vat_frequency: 'not_relevant',
    vat_type: 'no',
    income_tax_advance_frequency: 'bi_monthly',
  });
  for (const period of TABS) {
    const even = isVatBiMonthlyApplicableForOperationalPeriod(period);
    const cells = semantics(period, live);
    assert.equal(cells.income_tax_advance.configured, true, period);
    assert.equal(cells.income_tax_advance.due, even, period);
    assert.equal(isIncomeTaxFrequencyApplicableForOperationalPeriod('bi_monthly', period), even, period);
    assert.equal(formatIncomeTaxAdvanceRegistryFrequencyDisplayHe({ enabled: true, frequency: 'bi_monthly' }), 'דו-חודשי');
  }
});

test('5+6 — דו-חודשי settings saved on 11.26 or 12.26 produce the same applicability', () => {
  const live = liveTax({
    vat_frequency: 'bi_monthly',
    income_tax_advance_frequency: 'bi_monthly',
  });
  const fromNov = TABS.map((period) => semantics(period, live));
  const fromDec = TABS.map((period) =>
    resolveRegistryObligationSemantics({
      periodKey: period,
      openPeriodKey: '2026-12',
      live,
      snapshot: {},
    }),
  );
  for (let i = 0; i < TABS.length; i += 1) {
    assert.equal(fromNov[i]!.vat.due, fromDec[i]!.vat.due, `vat ${TABS[i]}`);
    assert.equal(fromNov[i]!.income_tax_advance.due, fromDec[i]!.income_tax_advance.due, `ita ${TABS[i]}`);
  }
  assert.equal(fromNov[0]!.vat.due, false);
  assert.equal(fromNov[0]!.income_tax_advance.due, false);
  assert.equal(fromNov[1]!.vat.due, true);
  assert.equal(fromNov[1]!.income_tax_advance.due, true);
  assert.equal(fromNov[2]!.vat.due, false);
  assert.equal(fromNov[2]!.income_tax_advance.due, false);
  assert.equal(fromNov[3]!.vat.due, true);
  assert.equal(fromNov[3]!.income_tax_advance.due, true);
});

test('7 — חודשי → דו-חודשי flips odd tabs inactive without using save date', () => {
  const monthly = liveTax({
    vat_frequency: 'monthly',
    income_tax_advance_frequency: 'monthly',
  });
  const bimonthly = liveTax({
    vat_frequency: 'bi_monthly',
    income_tax_advance_frequency: 'bi_monthly',
  });
  assert.equal(semantics('2026-11', monthly).income_tax_advance.due, true);
  assert.equal(semantics('2026-11', bimonthly).income_tax_advance.due, false);
  assert.equal(semantics('2026-12', bimonthly).income_tax_advance.due, true);
  assert.equal(isIncomeTaxFrequencyApplicableForOperationalPeriod.length, 2);
});

test('8 — דו-חודשי → חודשי restores every tab', () => {
  const bimonthly = liveTax({ income_tax_advance_frequency: 'bi_monthly' });
  const monthly = liveTax({ income_tax_advance_frequency: 'monthly' });
  assert.equal(semantics('2026-11', bimonthly).income_tax_advance.due, false);
  assert.equal(semantics('2026-11', monthly).income_tax_advance.due, true);
  assert.equal(semantics('2026-12', monthly).income_tax_advance.due, true);
});

test('9 — 12.26 due, 01.27 inactive, 02.27 due', () => {
  const live = liveTax({
    vat_frequency: 'bi_monthly',
    income_tax_advance_frequency: 'bi_monthly',
  });
  assert.equal(semantics('2026-12', live).vat.due, true);
  assert.equal(semantics('2027-01', live).vat.due, false);
  assert.equal(semantics('2027-02', live).vat.due, true);
  assert.equal(semantics('2026-12', live).income_tax_advance.due, true);
  assert.equal(semantics('2027-01', live).income_tax_advance.due, false);
  assert.equal(semantics('2027-02', live).income_tax_advance.due, true);
});

test('10+11 — configured inactive cell keeps frequency, blocks actions and overdue', () => {
  const vatInactive = buildReportingCellPresentation(
    buildReportingCellInputFromFacts({
      kind: 'vat',
      applicable: false,
      configured: true,
      operationalPeriodKey: '2026-11',
      vatFrequency: 'bi_monthly',
      facts: [],
      calendarDueDate: null,
    }),
    TODAY,
  );
  const itaInactive = buildReportingCellPresentation(
    buildReportingCellInputFromFacts({
      kind: 'income_tax_advance',
      applicable: false,
      configured: true,
      operationalPeriodKey: '2026-11',
      facts: [],
      calendarDueDate: '2026-12-15',
    }),
    TODAY,
  );
  for (const cell of [vatInactive, itaInactive]) {
    assert.equal(cell.configured, true);
    assert.equal(cell.applicable, false);
    assert.equal(cell.display_dash, false);
    assert.equal(cell.overdue, false);
    assert.equal(cell.filing_detail?.openable, false);
    assert.equal(cell.filing_detail?.can_report, false);
    assert.equal(cell.kpi_counts, false);
  }
  const unconfigured = buildReportingCellPresentation(
    buildReportingCellInputFromFacts({
      kind: 'income_tax_advance',
      applicable: false,
      configured: false,
      operationalPeriodKey: '2026-11',
      facts: [],
      calendarDueDate: null,
    }),
    TODAY,
  );
  assert.equal(unconfigured.display_dash, true);
  assert.equal(incomeTaxAdvanceFilingPeriodIdentity({
    enabled: true,
    frequency: 'bi_monthly',
    operational_period_key: '2026-11',
  }), null);
});

test('12 — bimonthly VAT and advances stay out of odd-tab KPI', () => {
  const vat = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: false,
    configured: true,
    operationalPeriodKey: '2026-11',
    vatFrequency: 'bi_monthly',
    facts: [],
    calendarDueDate: null,
  });
  const ita = buildReportingCellInputFromFacts({
    kind: 'income_tax_advance',
    applicable: false,
    configured: true,
    operationalPeriodKey: '2026-11',
    facts: [],
    calendarDueDate: null,
  });
  const kpi = buildReportingKpiCards([
    {
      client_id: 'c-bi',
      reporting: buildReportingRowPresentation([vat, ita], TODAY),
    },
  ]);
  assert.equal(kpi.find((c) => c.id === 'vat')?.total_count, 0);
  assert.equal(kpi.find((c) => c.id === 'income_tax')?.total_count, 0);
});

test('13 — ניכויים keep existing even-tab operational cadence, not ITA odd-month leftovers', () => {
  assert.equal(isIncomeTaxDeductionsFrequencyApplicableForOperationalPeriod('bi_monthly', '2026-11'), false);
  assert.equal(isIncomeTaxDeductionsFrequencyApplicableForOperationalPeriod('bi_monthly', '2026-12'), true);
  const appl = computeOperationalPeriodApplicability(
    '2026-11',
    liveTax({
      income_tax_deductions_enabled: true,
      income_tax_deductions_file_number: '935',
      income_tax_deductions_frequency: 'bi_monthly',
    }),
  );
  assert.equal(appl.income_tax_deductions_applicable, false);
  assert.equal(
    computeOperationalPeriodApplicability(
      '2026-12',
      liveTax({
        income_tax_deductions_enabled: true,
        income_tax_deductions_file_number: '935',
        income_tax_deductions_frequency: 'bi_monthly',
      }),
    ).income_tax_deductions_applicable,
    true,
  );
});

test('14 — leftover odd-month ITA fact does not open the odd tab or rewrite identity', () => {
  const leftover: ClientOperationsReportingFilingFact = {
    obligation_id: 'ob-ita-2026-11',
    obligation_type: 'income_tax_advance',
    period_key: '2026-11',
    status: 'reported',
    due_date: null,
    last_reported_at: '2026-11-20',
    is_active: true,
  };
  const odd = buildReportingCellInputFromFacts({
    kind: 'income_tax_advance',
    applicable: false,
    configured: true,
    operationalPeriodKey: '2026-11',
    facts: [leftover],
    calendarDueDate: null,
  });
  const even = buildReportingCellInputFromFacts({
    kind: 'income_tax_advance',
    applicable: true,
    configured: true,
    operationalPeriodKey: '2026-12',
    facts: [leftover],
    calendarDueDate: null,
  });
  assert.equal(odd.applicable, false);
  assert.equal(odd.submitted, false);
  assert.equal(odd.obligation_id, leftover.obligation_id);
  assert.equal(even.applicable, true);
  assert.equal(even.submitted, false);
  assert.equal(even.obligation_id, null);
  assert.equal(leftover.status, 'reported');
});

test('15 — הצהרת עוסק פטור Nov/Oct stay identity-only; Dec/Jan invent unchanged', () => {
  assert.equal(resolveExemptDeclarationTabPresentation({
    operational_period_key: '2026-11',
    submitted: false,
    has_obligation_fact: false,
    last_reported_at: null,
  }).square, 'none');
  assert.equal(resolveExemptDeclarationTabPresentation({
    operational_period_key: '2026-12',
    submitted: false,
    has_obligation_fact: false,
    last_reported_at: null,
  }).square, 'active');
});

test('16 — ביטוח לאומי applicability is unchanged by ITA/VAT even-tab helper', () => {
  assert.equal(resolveNationalInsuranceApplicability('yes'), true);
  assert.equal(resolveNationalInsuranceApplicability('no'), false);
  const ni = computeOperationalPeriodApplicability(
    '2026-11',
    liveTax({
      vat_frequency: 'bi_monthly',
      income_tax_advance_frequency: 'bi_monthly',
      national_insurance_type: 'yes',
    }),
  );
  assert.equal(ni.national_insurance_applicable, true);
  const periodSrc = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-operational-period.pure.ts'),
    'utf8',
  );
  const itaFn = periodSrc.slice(
    periodSrc.indexOf('export function isIncomeTaxFrequencyApplicableForOperationalPeriod'),
    periodSrc.indexOf('export function incomeTaxAdvanceFilingPeriodIdentity'),
  );
  assert.doesNotMatch(itaFn, /national_insurance/);
});

test('17 — ITA file command stays org-scoped named command; GET still does not ensure', () => {
  const core = readFileSync(
    join(dir, '../../src/domains/client-operations/client-obligations-tasks-core.service.ts'),
    'utf8',
  );
  const fileFn = core.slice(
    core.indexOf('export async function fileClientOperationsPeriodIncomeTaxAdvanceObligation'),
    core.indexOf('export async function fileClientOperationsPeriodIncomeTaxAdvanceObligation') + 1800,
  );
  assert.match(fileFn, /assertOrg\(/);
  assert.match(fileFn, /incomeTaxAdvanceFilingPeriodIdentity/);
  const getRegistry = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations.service.ts'),
    'utf8',
  );
  assert.doesNotMatch(getRegistry, /ensureClientOperationsPeriodVatObligation/);
  const view = readFileSync(
    join(dir, '../../../web/src/components/client-operations/ClientOperationsRegistryView.tsx'),
    'utf8',
  );
  assert.doesNotMatch(view, /month\s*%\s*2/);
  assert.match(view, /reportingCell\.configured === false/);
  assert.match(view, /reportingCell\.applicable/);
});
