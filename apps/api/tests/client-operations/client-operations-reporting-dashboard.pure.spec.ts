/**
 * Client Operations reporting dashboard — cell tones, row tones, KPI, priority sort, previous periods.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  annualAppliesToOperationalPeriod,
  buildPreviousIncompletePeriods,
  buildReportingCellInputFromFacts,
  buildReportingCellPresentation,
  buildPaymentsOutstandingKpi,
  buildReportingDashboard,
  buildReportingKpiCards,
  applyOfficeInactiveReportingPresentation,
  buildReportingRowPresentation,
  nationalInsuranceDeductionsPeriodicDueDate,
  nationalInsuranceDeductionsPeriodicSubmitted,
  NATIONAL_INSURANCE_DEDUCTIONS_PERIODIC_DUE_DAY,
  payrollWorkflowCountsAsSubmitted,
  resolveAnnualReportKpiFact,
  resolveCapitalDeclarationKpiFact,
  calendarDaysUntilDue,
  canonicalVatObligationId,
  CLIENT_OPERATIONS_REPORTING_WARNING_DAYS,
  compareReportingPriorityRows,
  formatReportingPeriodDisplayLabel,
  isFilingNotApplicableStatus,
  isFilingSubmittedStatus,
  paymentAppliesForReportingKind,
  formatReportingCalendarDueDisplay,
  isAuthoritativeLegalOverdue,
  obligationTypesForKind,
  pickObligationForKind,
  pickVatObligationFactForFrequency,
  obligationFactIsActive,
  previousPeriodReportingFamilyApplicable,
  historicalObligationIdentitiesToPreserve,
  obligationIdentityKey,
  reportingKindAffectsFilingKpi,
  reportingKindAffectsRowTone,
  reportingKindIsInformational,
  reportingKpiValueKind,
  reportingRowToneIncompleteCells,
  operationalReportingFilterFacetFromReporting,
  REPORTING_ROW_TONE_PAINT_COLUMN_KEYS,
  resolvePreviousPeriodVatCalendarDue,
  resolveReportingCellTone,
  resolveVatCalendarLookupPeriodKey,
  rowMatchesReportingKpiFilter,
  vatBimonthlyObligationMatchesOperationalPeriod,
  vatFilingPeriodIdentityForOperationalPeriod,
  vatObligationPeriodKeysForOperationalPeriod,
  vatReportingCanonicalAliases,
  resolveExemptDeclarationTabPresentation,
  vatSelectedPeriodCanReport,
  vatSelectedPeriodCanReportWithoutObligation,
  type ClientOperationsReportingCellInput,
  type ClientOperationsReportingFilingFact,
} from '../../src/domains/client-operations/client-operations-reporting-dashboard.pure.js';
import { applyRegistryQueryToRows } from '../../src/domains/client-operations/client-operations-registry-presentation.pure.js';
import { resolveAnnualReportTaxYearForOperationalPeriod } from '../../src/domains/client-operations/client-operations-annual-capital-operational.pure.js';

const TODAY = '2026-11-15';

function cell(overrides: Partial<ClientOperationsReportingCellInput> & Pick<ClientOperationsReportingCellInput, 'kind'>): ClientOperationsReportingCellInput {
  return {
    applicable: true,
    submitted: false,
    not_applicable_terminal: false,
    due_date: '2026-11-20',
    canonical_id: `${overrides.kind}::2026-10`,
    obligation_id: 'ob-1',
    can_mark_submitted: true,
    can_mark_not_submitted: false,
    last_reported_at: null,
    ...overrides,
  };
}

test('4-day product warning is not a legal due-date change', () => {
  assert.equal(CLIENT_OPERATIONS_REPORTING_WARNING_DAYS, 4);
});

test('calendar day windows: 5+ neutral, 4–2 yellow, 1/today red, past overdue', () => {
  assert.equal(calendarDaysUntilDue('2026-11-20', TODAY), 5);
  assert.equal(resolveReportingCellTone({ applicable: true, submitted: false, due_date: '2026-11-20', today: TODAY }), 'neutral_open');
  assert.equal(resolveReportingCellTone({ applicable: true, submitted: false, due_date: '2026-11-19', today: TODAY }), 'warning');
  assert.equal(resolveReportingCellTone({ applicable: true, submitted: false, due_date: '2026-11-17', today: TODAY }), 'warning');
  assert.equal(resolveReportingCellTone({ applicable: true, submitted: false, due_date: '2026-11-16', today: TODAY }), 'urgent');
  assert.equal(resolveReportingCellTone({ applicable: true, submitted: false, due_date: TODAY, today: TODAY }), 'urgent');
  assert.equal(resolveReportingCellTone({ applicable: true, submitted: false, due_date: '2026-11-14', today: TODAY }), 'overdue');
});

test('submitted / not applicable / unknown are distinct and unknown is not submitted', () => {
  assert.equal(resolveReportingCellTone({ applicable: true, submitted: true, due_date: '2026-11-01', today: TODAY }), 'submitted');
  assert.equal(resolveReportingCellTone({ applicable: false, submitted: false, due_date: '2026-11-16', today: TODAY }), 'not_applicable');
  assert.equal(resolveReportingCellTone({ applicable: true, submitted: false, due_date: null, today: TODAY }), 'unknown');
  assert.equal(isFilingSubmittedStatus('reported'), true);
  assert.equal(isFilingSubmittedStatus('reported_late'), true);
  assert.equal(isFilingSubmittedStatus('paid_on_time'), true);
  assert.equal(isFilingSubmittedStatus('ready_to_report'), false);
  assert.equal(isFilingNotApplicableStatus('not_relevant'), true);
});

test('previous-period debt drops families that the selected tab already treats as inapplicable', () => {
  assert.equal(
    previousPeriodReportingFamilyApplicable({ snapshotApplicable: true }),
    true,
  );
  assert.equal(
    previousPeriodReportingFamilyApplicable({
      snapshotApplicable: true,
      fileClosedForPeriod: true,
    }),
    false,
  );
  assert.equal(
    previousPeriodReportingFamilyApplicable({
      snapshotApplicable: true,
      notRelevant: true,
    }),
    false,
  );
  assert.equal(
    previousPeriodReportingFamilyApplicable({
      snapshotApplicable: true,
      obligationIsActive: false,
    }),
    false,
  );
  assert.equal(
    previousPeriodReportingFamilyApplicable({
      snapshotApplicable: false,
      fileClosedForPeriod: false,
    }),
    false,
  );
  assert.equal(
    previousPeriodReportingFamilyApplicable({
      snapshotApplicable: true,
      obligationIsActive: null,
      notRelevant: false,
      fileClosedForPeriod: false,
    }),
    true,
  );
});

test('row is green only when every applicable obligation is submitted and required payment is complete', () => {
  const complete = buildReportingRowPresentation(
    [
      cell({ kind: 'vat', submitted: true, due_date: '2026-11-19', payment_classification: 'paid_in_full' }),
      cell({ kind: 'income_tax_advance', applicable: false, submitted: false }),
    ],
    TODAY,
  );
  assert.equal(complete.row_tone, 'complete');
  const payrollComplete = buildReportingRowPresentation(
    [cell({ kind: 'payroll', submitted: true })],
    TODAY,
  );
  assert.equal(payrollComplete.row_tone, 'none');
  assert.equal(reportingKindAffectsRowTone('payroll'), false);
  const filedUnpaid = buildReportingRowPresentation(
    [cell({ kind: 'vat', submitted: true, payment_classification: 'outstanding' })],
    TODAY,
  );
  assert.equal(filedUnpaid.row_tone, 'payment_outstanding');
  assert.equal(filedUnpaid.cells.vat?.submitted, true);
  assert.equal(filedUnpaid.cells.vat?.tone, 'payment_outstanding');
  const open = buildReportingRowPresentation(
    [cell({ kind: 'vat', submitted: false, due_date: '2026-11-20' })],
    TODAY,
  );
  assert.equal(open.row_tone, 'neutral');
  const inactiveWash = applyOfficeInactiveReportingPresentation(open, true);
  assert.equal(inactiveWash.row_tone, 'none');
  assert.equal(inactiveWash.open_overdue_count, 0);
  assert.equal(inactiveWash.row_tone_paint_column_keys.length, 0);
  assert.equal(applyOfficeInactiveReportingPresentation(open, false).row_tone, 'neutral');
  const none = buildReportingRowPresentation(
    [cell({ kind: 'vat', applicable: false, submitted: false })],
    TODAY,
  );
  assert.equal(none.row_tone, 'none');
  const unknownBlocksGreen = buildReportingRowPresentation(
    [cell({ kind: 'vat', submitted: false, due_date: null })],
    TODAY,
  );
  assert.equal(unknownBlocksGreen.row_tone, 'neutral');
  const annualDoesNotBlock = buildReportingRowPresentation(
    [
      cell({ kind: 'vat', submitted: true, due_date: '2026-11-19', payment_classification: 'paid_in_full' }),
      cell({ kind: 'annual', submitted: false, due_date: '2026-05-31' }),
    ],
    TODAY,
  );
  assert.equal(annualDoesNotBlock.row_tone, 'complete');
  assert.equal(reportingKindAffectsRowTone('annual'), false);
  assert.deepEqual([...REPORTING_ROW_TONE_PAINT_COLUMN_KEYS], [
    'payroll',
    'material_brought',
    'pcn',
    'vat',
    'vat_due',
    'income_tax_advance',
    'national_insurance',
    'national_insurance_deductions',
    'income_tax_deductions',
  ]);
  assert.equal(annualDoesNotBlock.row_tone_paint_column_keys.includes('annual_report'), false);
  assert.equal(
    annualDoesNotBlock.row_tone_paint_column_keys[annualDoesNotBlock.row_tone_paint_column_keys.length - 1],
    'income_tax_deductions',
  );
});

test('דווח ושולם and דווח then שולם both return filed_paid and the same row_tone', () => {
  const reportAndPay = buildReportingRowPresentation(
    [
      cell({
        kind: 'vat',
        submitted: true,
        can_mark_submitted: false,
        payment_classification: 'paid_in_full',
      }),
    ],
    TODAY,
  );
  const reportThenPaid = buildReportingRowPresentation(
    [
      cell({
        kind: 'income_tax_advance',
        submitted: true,
        can_mark_submitted: false,
        payment_classification: 'paid_in_full',
      }),
    ],
    TODAY,
  );
  const reportOnly = buildReportingRowPresentation(
    [cell({ kind: 'vat', submitted: true, can_mark_submitted: false, payment_classification: null })],
    TODAY,
  );
  assert.equal(reportAndPay.cells.vat?.submitted, true);
  assert.equal(reportAndPay.cells.vat?.payment_state, 'paid_in_full');
  assert.equal(reportAndPay.cells.vat?.filing_detail?.chrome, 'filed_paid');
  assert.equal(reportAndPay.cells.vat?.filing_detail?.payment_applies, true);
  assert.equal(reportAndPay.cells.vat?.filing_detail?.can_record_payment, false);
  assert.equal(reportAndPay.row_tone, 'complete');
  assert.deepEqual(reportingRowToneIncompleteCells(Object.values(reportAndPay.cells)), []);
  assert.equal(reportThenPaid.cells.income_tax_advance?.submitted, true);
  assert.equal(reportThenPaid.cells.income_tax_advance?.payment_state, 'paid_in_full');
  assert.equal(reportThenPaid.cells.income_tax_advance?.filing_detail?.chrome, 'filed_paid');
  assert.equal(reportThenPaid.row_tone, 'complete');
  assert.equal(reportOnly.cells.vat?.filing_detail?.chrome, 'filed_unpaid');
  assert.equal(reportOnly.cells.vat?.payment_state, 'unknown');
  assert.equal(reportOnly.row_tone, 'neutral');
  assert.equal(reportOnly.cells.vat?.tone, 'payment_unknown');
});

test('green VAT/ITA cells do not paint the row when withholding filings are still open', () => {
  const vatPaid = cell({
    kind: 'vat',
    submitted: true,
    payment_classification: 'paid_in_full',
  });
  const itaPaid = cell({
    kind: 'income_tax_advance',
    submitted: true,
    payment_classification: 'paid_in_full',
  });
  const payrollOpen = buildReportingRowPresentation(
    [vatPaid, itaPaid, cell({ kind: 'payroll', submitted: false, due_date: null })],
    TODAY,
  );
  assert.equal(payrollOpen.cells.vat?.filing_detail?.chrome, 'filed_paid');
  assert.equal(payrollOpen.cells.income_tax_advance?.filing_detail?.chrome, 'filed_paid');
  assert.equal(payrollOpen.row_tone, 'complete');
  assert.deepEqual(reportingRowToneIncompleteCells(Object.values(payrollOpen.cells)), []);
  const itdOpen = buildReportingRowPresentation(
    [vatPaid, cell({ kind: 'income_tax_deductions', submitted: false, due_date: null })],
    TODAY,
  );
  assert.equal(itdOpen.row_tone, 'neutral');
  assert.equal(itdOpen.cells.income_tax_deductions?.overdue, false);
  assert.deepEqual(reportingRowToneIncompleteCells(Object.values(itdOpen.cells)), [
    { kind: 'income_tax_deductions', submitted: false, payment_state: 'not_applicable', tone: 'unknown' },
  ]);
  const niDedOpen = buildReportingRowPresentation(
    [vatPaid, cell({ kind: 'national_insurance_deductions', submitted: false, due_date: null })],
    TODAY,
  );
  assert.equal(niDedOpen.row_tone, 'neutral');
  assert.deepEqual(reportingRowToneIncompleteCells(Object.values(niDedOpen.cells)), [
    {
      kind: 'national_insurance_deductions',
      submitted: false,
      payment_state: 'not_applicable',
      tone: 'unknown',
    },
  ]);
});

test('fully closed selected-period filing cells paint complete even when payroll/annual/עצמאי stay open', () => {
  const row = buildReportingRowPresentation(
    [
      cell({
        kind: 'vat',
        submitted: true,
        payment_classification: 'paid_in_full',
      }),
      cell({
        kind: 'income_tax_advance',
        submitted: true,
        payment_classification: 'paid_in_full',
      }),
      cell({ kind: 'payroll', submitted: false, due_date: null }),
      cell({ kind: 'income_tax_deductions', submitted: true, due_date: null }),
      cell({ kind: 'national_insurance_deductions', submitted: true, due_date: null }),
      cell({ kind: 'national_insurance', submitted: false, due_date: null }),
      cell({ kind: 'annual', submitted: false, due_date: '2026-05-31' }),
    ],
    TODAY,
  );
  assert.equal(row.cells.vat?.filing_detail?.chrome, 'filed_paid');
  assert.equal(row.cells.income_tax_advance?.filing_detail?.chrome, 'filed_paid');
  assert.equal(row.row_tone, 'complete');
  assert.deepEqual(reportingRowToneIncompleteCells(Object.values(row.cells)), []);
  assert.equal(row.row_tone_paint_column_keys.includes('annual_report'), false);
  assert.equal(row.row_tone_paint_column_keys.includes('capital_declaration'), false);
  assert.equal(
    row.row_tone_paint_column_keys[row.row_tone_paint_column_keys.length - 1],
    'income_tax_deductions',
  );
});

test('withholding and payroll completion follow their own submitted truth, not VAT payment_unknown', () => {
  const vatPaid = cell({
    kind: 'vat',
    submitted: true,
    payment_classification: 'paid_in_full',
  });
  const closed = buildReportingRowPresentation(
    [
      vatPaid,
      cell({ kind: 'payroll', submitted: true, due_date: null }),
      cell({ kind: 'income_tax_deductions', submitted: true, due_date: null }),
      cell({ kind: 'national_insurance_deductions', submitted: true, due_date: null }),
      cell({ kind: 'national_insurance', submitted: false, due_date: null }),
    ],
    TODAY,
  );
  assert.equal(closed.cells.vat?.filing_detail?.chrome, 'filed_paid');
  assert.equal(closed.cells.income_tax_deductions?.payment_applies, false);
  assert.equal(closed.cells.national_insurance_deductions?.payment_applies, false);
  assert.equal(closed.cells.payroll?.payment_applies, false);
  assert.equal(closed.row_tone, 'complete');
  assert.deepEqual(reportingRowToneIncompleteCells(Object.values(closed.cells)), []);
  assert.equal(paymentAppliesForReportingKind('income_tax_deductions'), false);
  assert.equal(paymentAppliesForReportingKind('national_insurance_deductions'), false);
  assert.equal(paymentAppliesForReportingKind('payroll'), false);
});

test('row tone prefers overdue over urgent over warning', () => {
  const row = buildReportingRowPresentation(
    [
      cell({ kind: 'vat', due_date: '2026-11-14' }),
      cell({ kind: 'income_tax_deductions', due_date: TODAY }),
      cell({ kind: 'income_tax_advance', due_date: '2026-11-18' }),
    ],
    TODAY,
  );
  assert.equal(row.row_tone, 'overdue');
  assert.equal(row.open_overdue_count, 1);
  assert.equal(row.open_urgent_count, 1);
  assert.equal(row.open_warning_count, 1);
});

test('priority sort: overdue, urgent, warning, neutral, complete, then counts / due / name', () => {
  const overdue = {
    client_id: 'c-overdue',
    client_name: 'Beta',
    reporting: buildReportingRowPresentation([cell({ kind: 'vat', due_date: '2026-11-01' })], TODAY),
  };
  const urgent = {
    client_id: 'c-urgent',
    client_name: 'Alpha',
    reporting: buildReportingRowPresentation([cell({ kind: 'vat', due_date: TODAY })], TODAY),
  };
  const complete = {
    client_id: 'c-done',
    client_name: 'Aaa',
    reporting: buildReportingRowPresentation(
      [cell({ kind: 'vat', submitted: true, payment_classification: 'paid_in_full' })],
      TODAY,
    ),
  };
  const ordered = [complete, urgent, overdue].sort(compareReportingPriorityRows);
  assert.deepEqual(
    ordered.map((r) => r.client_id),
    ['c-overdue', 'c-urgent', 'c-done'],
  );
});

test('KPI counts each client once even when VAT canonical_ids collide', () => {
  const rows = [
    {
      client_id: 'c-bi-1',
      reporting: buildReportingRowPresentation(
        [
          cell({ kind: 'vat', submitted: true, canonical_id: 'vat_report::2026-09-10' }),
          cell({ kind: 'income_tax_advance', applicable: false }),
        ],
        TODAY,
      ),
    },
    {
      client_id: 'c-bi-2',
      reporting: buildReportingRowPresentation(
        [cell({ kind: 'vat', submitted: false, canonical_id: 'vat_report::2026-09-10' })],
        TODAY,
      ),
    },
    {
      client_id: 'c-month',
      reporting: buildReportingRowPresentation(
        [cell({ kind: 'vat', submitted: false, canonical_id: 'vat_report::2026-10' })],
        TODAY,
      ),
    },
  ];
  const cards = buildReportingKpiCards(rows);
  const vat = cards.find((c) => c.id === 'vat');
  assert.ok(vat);
  assert.equal(vat.submitted_count, 1);
  assert.equal(vat.total_count, 3);
  assert.equal(`${vat.submitted_count}/${vat.total_count}`, '1/3');
  assert.equal(cards.find((c) => c.id === 'income_tax')?.total_count, 0);
});

test('two monthly VAT clients share vat_report::2026-10 identity but count as 2', () => {
  const rows = [
    {
      client_id: 'm1',
      reporting: buildReportingRowPresentation(
        [cell({ kind: 'vat', submitted: true, canonical_id: 'vat_report::2026-10' })],
        TODAY,
      ),
    },
    {
      client_id: 'm2',
      reporting: buildReportingRowPresentation(
        [cell({ kind: 'vat', submitted: false, canonical_id: 'vat_report::2026-10' })],
        TODAY,
      ),
    },
  ];
  const vat = buildReportingKpiCards(rows).find((c) => c.id === 'vat');
  assert.equal(vat?.submitted_count, 1);
  assert.equal(vat?.total_count, 2);
  assert.equal(`${vat?.submitted_count}/${vat?.total_count}`, '1/2');
});

test('previous periods count distinct periods, not reports, and split overdue vs incomplete', () => {
  const built = buildPreviousIncompletePeriods({
    selected_period_key: '2026-11',
    facts: [
      { period_key: '2026-08', navigate_period_key: '2026-08', kind: 'month', applicable_incomplete: true, overdue: true },
      { period_key: '2026-08', navigate_period_key: '2026-08', kind: 'month', applicable_incomplete: true, overdue: false },
      { period_key: '2026-09', navigate_period_key: '2026-09', kind: 'month', applicable_incomplete: true, overdue: false },
      { period_key: '2026-10', navigate_period_key: '2026-10', kind: 'month', applicable_incomplete: true, overdue: false },
      { period_key: '2026-12', navigate_period_key: '2026-12', kind: 'month', applicable_incomplete: true, overdue: false },
      { period_key: '2025', navigate_period_key: '2026-05', kind: 'year', applicable_incomplete: true, overdue: true },
    ],
  });
  assert.equal(built.incomplete_count, 4);
  assert.equal(built.overdue_count, 2);
  assert.deepEqual(
    built.periods.map((p) => p.display_label),
    ['2025', '08.26', '09.26', '10.26'],
  );
});

test('annual identity is a year, not 12 monthly debts, and applies only on due month', () => {
  assert.equal(annualAppliesToOperationalPeriod({ due_date: '2026-05-31', operational_period_key: '2026-05' }), true);
  assert.equal(annualAppliesToOperationalPeriod({ due_date: '2026-05-31', operational_period_key: '2026-10' }), false);
  assert.equal(formatReportingPeriodDisplayLabel('2025'), '2025');
});

test('bimonthly VAT matches pair-end month once', () => {
  assert.equal(vatBimonthlyObligationMatchesOperationalPeriod('2026-09-10', '2026-10'), true);
  assert.equal(vatBimonthlyObligationMatchesOperationalPeriod('2026-09-10', '2026-09'), false);
  assert.equal(
    canonicalVatObligationId({
      obligationPeriodKey: '2026-09-10',
      operationalPeriodKey: '2026-10',
      vatFrequency: 'bi_monthly',
    }),
    'vat_report::2026-09-10',
  );
  assert.equal(formatReportingPeriodDisplayLabel('2026-09-10'), '09.26–10.26');
  assert.equal(resolveVatCalendarLookupPeriodKey({ vat_frequency: 'bi_monthly', operational_period_key: '2026-10' }), '2026-10');
  assert.equal(resolveVatCalendarLookupPeriodKey({ vat_frequency: 'bi_monthly', operational_period_key: '2026-09' }), null);
});

test('KPI filter and default priority sort are applied by registry query, not frontend', () => {
  const rows = [
    {
      client_id: 'done',
      client_name: 'Done',
      cells: { vat: 'monthly', client_name: 'Done' },
      reporting: buildReportingRowPresentation(
        [cell({ kind: 'vat', submitted: true, payment_classification: 'not_required' })],
        TODAY,
      ),
    },
    {
      client_id: 'open',
      client_name: 'Open',
      cells: { vat: 'monthly', client_name: 'Open' },
      reporting: buildReportingRowPresentation([cell({ kind: 'vat', due_date: '2026-11-01' })], TODAY),
    },
    {
      client_id: 'payroll-only',
      client_name: 'Pay',
      cells: { payroll: 'yes', client_name: 'Pay' },
      reporting: buildReportingRowPresentation(
        [cell({ kind: 'vat', applicable: false }), cell({ kind: 'payroll', due_date: '2026-11-20' })],
        TODAY,
      ),
    },
  ];
  const priority = applyRegistryQueryToRows(rows, { sort_by: 'priority' }).map((r) => r.client_id);
  assert.deepEqual(priority, ['open', 'done', 'payroll-only']);
  const vatOnly = applyRegistryQueryToRows(rows, { sort_by: 'priority', filter_reporting_kpi: 'vat' }).map(
    (r) => r.client_id,
  );
  assert.deepEqual(vatOnly, ['open', 'done']);
  assert.equal(rowMatchesReportingKpiFilter(rows[2]!, 'vat'), false);
  const byName = applyRegistryQueryToRows(rows, { sort_by: 'client_name' }).map((r) => r.client_id);
  assert.deepEqual(byName, ['done', 'open', 'payroll-only']);
  const defaultPriority = applyRegistryQueryToRows(rows, {}).map((r) => r.client_id);
  assert.deepEqual(defaultPriority, ['open', 'done', 'payroll-only']);
});

test('filing fact builder prefers calendar due date and does not invent N/A as submitted', () => {
  const facts: ClientOperationsReportingFilingFact[] = [
    {
      obligation_id: 'ob-vat',
      obligation_type: 'vat_report',
      period_key: '2026-10',
      status: 'ready_to_report',
      due_date: '2026-11-19',
      last_reported_at: null,
    },
  ];
  const built = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2026-10',
    facts,
    calendarDueDate: '2026-11-16',
  });
  assert.equal(built.due_date, '2026-11-16');
  assert.equal(built.submitted, false);
  assert.equal(built.can_mark_submitted, true);
  const na = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    notApplicableOverride: true,
    operationalPeriodKey: '2026-10',
    facts: [{ ...facts[0]!, status: 'not_relevant' }],
    calendarDueDate: '2026-11-16',
  });
  assert.equal(na.applicable, false);
  assert.equal(na.submitted, false);
});

test('dashboard contract echoes sort and kpi filter and always emits seven filing cards', () => {
  const dashboard = buildReportingDashboard({
    rows: [
      {
        client_id: 'c-pay',
        reporting: buildReportingRowPresentation(
          [cell({ kind: 'payroll', submitted: false, due_date: '2026-11-20' })],
          TODAY,
        ),
      },
    ],
    previous_periods: { incomplete_count: 0, overdue_count: 0, periods: [] },
    sort_by: null,
    kpi_filter: null,
  });
  assert.equal(dashboard.active_sort, 'priority');
  assert.deepEqual(
    dashboard.kpi_cards.map((c) => c.id),
    [
      'payroll',
      'vat',
      'income_tax',
      'national_insurance_deductions',
      'income_tax_deductions',
      'annual',
      'capital_declaration',
    ],
  );
  assert.equal(dashboard.kpi_cards.find((c) => c.id === 'payroll')?.total_count, 1);
  assert.equal(dashboard.sort_options[0]?.id, 'priority');
  assert.equal(dashboard.payments_outstanding_kpi.id, 'payments_outstanding');
  assert.equal(dashboard.payments_outstanding_kpi.count, 0);
});

test('filing and payment are independent; unknown payment is not green paid', () => {
  const filedUnknown = buildReportingRowPresentation(
    [cell({ kind: 'vat', submitted: true, can_mark_submitted: false, can_mark_not_submitted: true })],
    TODAY,
  ).cells.vat;
  assert.equal(filedUnknown?.submitted, true);
  assert.equal(filedUnknown?.tone, 'payment_unknown');
  assert.equal(filedUnknown?.display_icon, 'unknown');
  assert.equal(filedUnknown?.payment_due_known, false);
  assert.equal(filedUnknown?.payment_overdue, false);
  assert.equal(filedUnknown?.bank_verified, false);
  assert.equal(filedUnknown?.submitted_indicator, false);
  assert.ok(filedUnknown?.allowed_actions.includes('update_payment'));
  const paid = buildReportingRowPresentation(
    [cell({ kind: 'vat', submitted: true, payment_classification: 'paid_in_full' })],
    TODAY,
  ).cells.vat;
  assert.equal(paid?.tone, 'submitted');
  assert.equal(paid?.display_icon, 'check');
  const partial = buildReportingRowPresentation(
    [cell({ kind: 'vat', submitted: true, payment_classification: 'partially_paid' })],
    TODAY,
  ).cells.vat;
  assert.equal(partial?.tone, 'payment_outstanding');
  assert.equal(partial?.filing_detail?.chrome, 'filed_unpaid');
  assert.equal(partial?.tooltip_key.includes('filing.report'), true);
  assert.equal(partial?.tooltip_key.includes('paymentPartial'), false);
  assert.equal(paymentAppliesForReportingKind('payroll'), false);
  assert.equal(paymentAppliesForReportingKind('national_insurance'), false);
  assert.equal(paymentAppliesForReportingKind('income_tax_deductions'), false);
  assert.equal(paymentAppliesForReportingKind('national_insurance_deductions'), false);
  assert.equal(paymentAppliesForReportingKind('vat'), true);
  assert.equal(paymentAppliesForReportingKind('income_tax_advance'), true);
});

test('payments-outstanding KPI is zero unless the selected period has filed-unpaid VAT or income-tax advance', () => {
  const overdueUnfiled = buildPaymentsOutstandingKpi({
    rows: [
      {
        client_id: 'c-overdue',
        reporting: buildReportingRowPresentation(
          [cell({ kind: 'vat', submitted: false, due_date: '2026-10-01', canonical_id: 'vat_report::2026-10' })],
          TODAY,
        ),
      },
    ],
    selected_period_key: '2026-10',
    outstanding_period_facts: [],
  });
  assert.equal(overdueUnfiled.count, 0);
  const previousPeriodOnly = buildPaymentsOutstandingKpi({
    rows: [
      {
        client_id: 'c-overdue',
        reporting: buildReportingRowPresentation(
          [cell({ kind: 'vat', submitted: false, due_date: '2026-10-01', canonical_id: 'vat_report::2026-10' })],
          TODAY,
        ),
      },
    ],
    selected_period_key: '2026-10',
    outstanding_period_facts: [{ period_key: '2026-08', canonical_id: 'vat_report::2026-07-08' }],
  });
  assert.equal(previousPeriodOnly.count, 0);
  assert.deepEqual(
    previousPeriodOnly.tooltip_periods.map((period) => period.period_key),
    ['2026-08'],
  );
  const payrollSubmitted = buildPaymentsOutstandingKpi({
    rows: [
      {
        client_id: 'c-payroll',
        reporting: buildReportingRowPresentation(
          [cell({ kind: 'payroll', submitted: true, canonical_id: 'payroll::2026-10' })],
          TODAY,
        ),
      },
    ],
    selected_period_key: '2026-10',
    outstanding_period_facts: [],
  });
  assert.equal(payrollSubmitted.count, 0);
  assert.equal(paymentAppliesForReportingKind('payroll'), false);
  const filedUnpaidVat = buildReportingRowPresentation(
    [cell({ kind: 'vat', submitted: true, canonical_id: 'vat_report::2026-10' })],
    TODAY,
  );
  assert.equal(filedUnpaidVat.cells.vat?.filing_detail?.chrome, 'filed_unpaid');
  assert.equal(filedUnpaidVat.cells.vat?.payment_state, 'unknown');
  assert.equal(
    buildPaymentsOutstandingKpi({
      rows: [{ client_id: 'c-vat', reporting: filedUnpaidVat }],
      selected_period_key: '2026-10',
      outstanding_period_facts: [],
    }).count,
    1,
  );
});

test('payments-outstanding KPI counts דווח filed-unpaid VAT/ITA and drops after שולם', () => {
  const reported = buildReportingRowPresentation(
    [cell({ kind: 'vat', submitted: true, canonical_id: 'vat_report::2026-09-10' })],
    TODAY,
  ).cells.vat;
  assert.equal(reported?.payment_state, 'unknown');
  assert.equal(reported?.filing_detail?.chrome, 'filed_unpaid');
  assert.equal(
    buildPaymentsOutstandingKpi({
      rows: [
        {
          reporting: buildReportingRowPresentation(
            [cell({ kind: 'vat', submitted: true, canonical_id: 'vat_report::2026-09-10' })],
            TODAY,
          ),
        },
      ],
      selected_period_key: '2026-10',
      outstanding_period_facts: [],
    }).count,
    1,
  );
  assert.equal(
    buildPaymentsOutstandingKpi({
      rows: [
        {
          reporting: buildReportingRowPresentation(
            [
              cell({
                kind: 'income_tax_advance',
                submitted: true,
                canonical_id: 'income_tax_advance::2026-10',
                payment_classification: 'paid_in_full',
              }),
            ],
            TODAY,
          ),
        },
      ],
      selected_period_key: '2026-10',
      outstanding_period_facts: [],
    }).count,
    0,
  );
});

test('payments-outstanding KPI counts unique unpaid obligations of the selected period', () => {
  const unknownAfterReport = buildReportingRowPresentation(
    [cell({ kind: 'vat', submitted: true, canonical_id: 'vat_report::2026-10', payment_classification: null })],
    TODAY,
  );
  const paid = buildReportingRowPresentation(
    [cell({ kind: 'vat', submitted: true, canonical_id: 'vat_report::2026-10', payment_classification: 'paid_in_full' })],
    TODAY,
  );
  const twoClients = buildPaymentsOutstandingKpi({
    rows: [
      { client_id: 'c1', reporting: unknownAfterReport },
      { client_id: 'c2', reporting: unknownAfterReport },
      { client_id: 'c3', reporting: paid },
    ],
    selected_period_key: '2026-10',
    outstanding_period_facts: [],
  });
  assert.equal(unknownAfterReport.cells.vat?.filing_detail?.chrome, 'filed_unpaid');
  assert.equal(unknownAfterReport.cells.vat?.payment_state, 'unknown');
  assert.equal(twoClients.count, 2);
  const vatAndIta = buildPaymentsOutstandingKpi({
    rows: [
      {
        client_id: 'c1',
        reporting: buildReportingRowPresentation(
          [
            cell({ kind: 'vat', submitted: true, canonical_id: 'vat_report::2026-10', payment_classification: null }),
            cell({
              kind: 'income_tax_advance',
              submitted: true,
              canonical_id: 'income_tax_advance::2026-10',
              payment_classification: 'outstanding',
            }),
          ],
          TODAY,
        ),
      },
    ],
    selected_period_key: '2026-10',
    outstanding_period_facts: [],
  });
  assert.equal(vatAndIta.count, 2);
  const requiredCards = buildReportingKpiCards([
    { client_id: 'c1', reporting: unknownAfterReport },
  ]);
  const vatCard = requiredCards.find((card) => card.id === 'vat');
  assert.equal(vatCard?.remaining_count, 0);
  assert.equal(vatCard?.submitted_count, 1);
});

test('payments-outstanding KPI counts selected-period orange cells once and lists previous periods in tooltip', () => {
  const rows = [
    {
      reporting: buildReportingRowPresentation(
        [cell({ kind: 'vat', submitted: true, canonical_id: 'vat_report::2026-09-10', payment_classification: 'outstanding' })],
        TODAY,
      ),
    },
    {
      reporting: buildReportingRowPresentation(
        [cell({ kind: 'vat', submitted: true, canonical_id: 'vat_report::2026-09-10', payment_classification: 'outstanding' })],
        TODAY,
      ),
    },
    {
      reporting: buildReportingRowPresentation(
        [cell({ kind: 'payroll', submitted: true })],
        TODAY,
      ),
    },
  ];
  const kpi = buildPaymentsOutstandingKpi({
    rows,
    selected_period_key: '2026-10',
    outstanding_period_facts: [
      { period_key: '2026-08', canonical_id: 'vat_report::2026-07-08' },
      { period_key: '2026-10', canonical_id: 'vat_report::2026-09-10' },
    ],
  });
  assert.equal(kpi.count, 1);
  assert.deepEqual(
    kpi.tooltip_periods.map((p) => p.period_key),
    ['2026-08', '2026-10'],
  );
  const filtered = applyRegistryQueryToRows(
    [
      {
        client_id: 'orange',
        client_name: 'Orange',
        cells: { vat: 'monthly' },
        reporting: rows[0]!.reporting,
      },
      {
        client_id: 'payroll',
        client_name: 'Pay',
        cells: { payroll: 'yes' },
        reporting: rows[2]!.reporting,
      },
    ],
    { filter_reporting_kpi: 'payments_outstanding', sort_by: 'priority' },
  ).map((r) => r.client_id);
  assert.deepEqual(filtered, ['orange']);
});

test('priority sort places filed-unpaid after unfiled warning and before complete', () => {
  const warning = {
    client_id: 'c-warn',
    client_name: 'Warn',
    reporting: buildReportingRowPresentation([cell({ kind: 'vat', due_date: '2026-11-18' })], TODAY),
  };
  const unpaid = {
    client_id: 'c-unpaid',
    client_name: 'Unpaid',
    reporting: buildReportingRowPresentation(
      [cell({ kind: 'vat', submitted: true, payment_classification: 'outstanding' })],
      TODAY,
    ),
  };
  const done = {
    client_id: 'c-done',
    client_name: 'Done',
    reporting: buildReportingRowPresentation(
      [cell({ kind: 'payroll', submitted: true })],
      TODAY,
    ),
  };
  const ordered = [done, unpaid, warning].sort(compareReportingPriorityRows);
  assert.deepEqual(
    ordered.map((r) => r.client_id),
    ['c-warn', 'c-unpaid', 'c-done'],
  );
});

test('filed VAT still counts as submitted in the filing KPI when payment is outstanding', () => {
  const cards = buildReportingKpiCards([
    {
      reporting: buildReportingRowPresentation(
        [cell({ kind: 'vat', submitted: true, payment_classification: 'outstanding' })],
        TODAY,
      ),
    },
  ]);
  const vat = cards.find((c) => c.id === 'vat');
  assert.equal(vat?.submitted_count, 1);
  assert.equal(vat?.remaining_count, 0);
});

const OCT_TODAY = '2026-11-10';

test('monthly October VAT uses 2026-10 identity and calendar 2026-11-16, not overdue on 10 Nov', () => {
  assert.deepEqual(
    vatFilingPeriodIdentityForOperationalPeriod({ vat_frequency: 'monthly', operational_period_key: '2026-10' }),
    { period_key: '2026-10' },
  );
  assert.deepEqual(
    vatFilingPeriodIdentityForOperationalPeriod({ vat_frequency: 'חודשי', operational_period_key: '2026-10' }),
    { period_key: '2026-10' },
  );
  const built = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2026-10',
    vatFrequency: 'monthly',
    facts: [
      {
        obligation_id: 'ob-vat-oct',
        obligation_type: 'vat_report',
        period_key: '2026-10',
        status: 'ready_to_report',
        due_date: '2026-11-19',
        last_reported_at: null,
      },
    ],
    calendarDueDate: '2026-11-16',
  });
  assert.equal(built.due_date, '2026-11-16');
  assert.equal(built.canonical_id, 'vat_report::2026-10');
  const row = buildReportingRowPresentation([built], OCT_TODAY);
  assert.equal(row.cells.vat?.tone, 'neutral_open');
  assert.equal(row.row_tone, 'neutral');
  assert.equal(row.open_overdue_count, 0);
});

test('bimonthly September–October VAT files on 10.26 with canonical 2026-09-10', () => {
  assert.equal(
    vatFilingPeriodIdentityForOperationalPeriod({ vat_frequency: 'bi_monthly', operational_period_key: '2026-09' }),
    null,
  );
  assert.deepEqual(
    vatFilingPeriodIdentityForOperationalPeriod({ vat_frequency: 'bi_monthly', operational_period_key: '2026-10' }),
    { period_key: '2026-09-10' },
  );
  const facts: ClientOperationsReportingFilingFact[] = [
    {
      obligation_id: 'ob-old',
      obligation_type: 'vat_report',
      period_key: '2026-07-08',
      status: 'missing_data',
      due_date: '2026-09-19',
      last_reported_at: null,
    },
    {
      obligation_id: 'ob-current',
      obligation_type: 'vat_report',
      period_key: '2026-09-10',
      status: 'ready_to_report',
      due_date: '2026-11-19',
      last_reported_at: null,
    },
  ];
  const picked = pickObligationForKind(facts, 'vat', '2026-10', 'bi_monthly');
  assert.equal(picked?.obligation_id, 'ob-current');
  assert.equal(pickObligationForKind(facts, 'vat', '2026-09', 'bi_monthly'), null);
  const built = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2026-10',
    vatFrequency: 'bi_monthly',
    facts,
    calendarDueDate: '2026-11-16',
  });
  assert.equal(built.canonical_id, 'vat_report::2026-09-10');
  assert.equal(built.obligation_id, 'ob-current');
  assert.equal(built.can_mark_submitted, true);
});

test('selected-tab row highlighting ignores previous-pair VAT and self-employed NI', () => {
  const row = buildReportingRowPresentation(
    [
      buildReportingCellInputFromFacts({
        kind: 'vat',
        applicable: true,
        operationalPeriodKey: '2026-10',
        vatFrequency: 'bi_monthly',
        facts: [
          {
            obligation_id: 'ob-old',
            obligation_type: 'vat_report',
            period_key: '2026-07-08',
            status: 'missing_data',
            due_date: '2026-09-19',
            last_reported_at: null,
          },
        ],
        calendarDueDate: '2026-11-16',
      }),
      buildReportingCellInputFromFacts({
        kind: 'national_insurance',
        applicable: true,
        operationalPeriodKey: '2026-10',
        facts: [
          {
            obligation_id: 'ob-ni',
            obligation_type: 'national_insurance_self_employed_payment',
            period_key: '2026-10',
            status: 'not_paid',
            due_date: '2026-10-15',
            last_reported_at: null,
          },
        ],
        calendarDueDate: null,
      }),
    ],
    OCT_TODAY,
  );
  assert.equal(row.cells.vat?.tone, 'neutral_open');
  assert.equal(row.cells.national_insurance?.overdue, false);
  assert.equal(row.cells.national_insurance?.overlay_visible, false);
  assert.equal(row.cells.national_insurance?.due_date, null);
  assert.equal(row.row_tone, 'neutral');
  assert.equal(reportingKindIsInformational('national_insurance'), true);
  assert.equal(reportingKindIsInformational('payroll'), true);
  assert.equal(reportingKindAffectsFilingKpi('payroll'), false);
  assert.equal(reportingKpiValueKind('payroll'), 'count');
});

test('self-employed NI never drives overdue, row tone, filing KPI or payment overlay', () => {
  const row = buildReportingRowPresentation(
    [
      cell({
        kind: 'national_insurance',
        submitted: false,
        due_date: '2026-10-15',
        payment_classification: 'outstanding',
      }),
    ],
    OCT_TODAY,
  );
  assert.equal(row.row_tone, 'none');
  assert.equal(row.open_overdue_count, 0);
  assert.equal(row.cells.national_insurance?.overdue, false);
  assert.equal(row.cells.national_insurance?.overlay_visible, false);
  assert.equal(row.cells.national_insurance?.allowed_actions.length, 0);
  const cards = buildReportingKpiCards([{ reporting: row }]);
  assert.equal(cards.some((c) => c.id === 'national_insurance'), false);
});

test('unknown legal deadline never becomes overdue; payroll NI deductions stay on selected month', () => {
  assert.equal(isAuthoritativeLegalOverdue(null, OCT_TODAY), false);
  assert.equal(resolveReportingCellTone({ applicable: true, submitted: false, due_date: null, today: OCT_TODAY }), 'unknown');
  const niDed = buildReportingCellInputFromFacts({
    kind: 'national_insurance_deductions',
    applicable: true,
    submittedOverride: false,
    operationalPeriodKey: '2026-10',
    facts: [],
    calendarDueDate: null,
  });
  assert.equal(niDed.canonical_id, 'national_insurance_deductions::2026-10');
  assert.equal(niDed.due_date, null);
  const row = buildReportingRowPresentation([niDed], OCT_TODAY);
  assert.equal(row.cells.national_insurance_deductions?.tone, 'unknown');
  assert.equal(row.cells.national_insurance_deductions?.overdue, false);
  assert.equal(row.row_tone, 'neutral');
  const payroll = buildReportingCellInputFromFacts({
    kind: 'payroll',
    applicable: true,
    operationalPeriodKey: '2026-10',
    facts: [
      {
        obligation_id: 'ob-pay',
        obligation_type: 'payroll_data',
        period_key: '2026-10',
        status: 'missing_data',
        due_date: '2026-10-10',
        last_reported_at: null,
      },
    ],
    calendarDueDate: null,
  });
  assert.equal(payroll.due_date, null);
  assert.equal(buildReportingRowPresentation([payroll], OCT_TODAY).cells.payroll?.tone, 'neutral_open');
  assert.equal(buildReportingRowPresentation([payroll], OCT_TODAY).cells.payroll?.overdue, false);
});

test('הצהרת עוסק פטור: Dec and Jan share one annual identity; November is not due; unknown never overdue', () => {
  assert.deepEqual(vatObligationPeriodKeysForOperationalPeriod(null, '2026-12', 'patur'), [
    '2026',
    '2026-12',
    '2027-01',
  ]);
  assert.deepEqual(vatObligationPeriodKeysForOperationalPeriod(null, '2027-01', 'patur'), [
    '2026',
    '2026-12',
    '2027-01',
  ]);
  assert.deepEqual(vatObligationPeriodKeysForOperationalPeriod(null, '2026-11', 'patur'), [
    '2025',
    '2025-12',
    '2026-01',
  ]);
  assert.equal(
    canonicalVatObligationId({
      obligationPeriodKey: null,
      operationalPeriodKey: '2026-12',
      vatFrequency: 'not_relevant',
      vatType: 'patur',
    }),
    'exempt_declaration::2026',
  );
  assert.equal(
    canonicalVatObligationId({
      obligationPeriodKey: null,
      operationalPeriodKey: '2027-01',
      vatFrequency: 'not_relevant',
      vatType: 'patur',
    }),
    'exempt_declaration::2026',
  );
  const filed = {
    obligation_id: 'ob-exempt-2026',
    obligation_type: 'exempt_declaration',
    period_key: '2026',
    status: 'reported',
    due_date: null,
    last_reported_at: '2026-12-20',
  };
  const december = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2026-12',
    vatFrequency: 'not_relevant',
    vatType: 'patur',
    facts: [filed],
    calendarDueDate: null,
  });
  const january = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2027-01',
    vatFrequency: 'not_relevant',
    vatType: 'patur',
    facts: [filed],
    calendarDueDate: null,
  });
  assert.equal(december.canonical_id, 'exempt_declaration::2026');
  assert.equal(january.canonical_id, 'exempt_declaration::2026');
  assert.equal(december.submitted, true);
  assert.equal(january.submitted, true);
  assert.equal(december.payment_applies, false);
  assert.equal(january.payment_applies, false);
  const openDec = buildReportingCellPresentation(
    buildReportingCellInputFromFacts({
      kind: 'vat',
      applicable: true,
      operationalPeriodKey: '2026-12',
      vatFrequency: 'not_relevant',
      vatType: 'patur',
      facts: [],
      calendarDueDate: null,
    }),
    '2026-12-20',
  );
  assert.equal(openDec.overdue, false);
  assert.equal(openDec.filing_detail?.openable, true);
  assert.equal(openDec.filing_detail?.can_report, true);
  assert.equal(openDec.filing_detail?.can_report_and_pay, false);
  const november = buildReportingCellPresentation(
    buildReportingCellInputFromFacts({
      kind: 'vat',
      applicable: false,
      operationalPeriodKey: '2026-11',
      vatFrequency: 'not_relevant',
      vatType: 'patur',
      facts: [],
      calendarDueDate: null,
    }),
    '2026-12-01',
  );
  assert.equal(november.filing_detail?.openable, false);
  assert.equal(november.overdue, false);
  assert.deepEqual(vatObligationPeriodKeysForOperationalPeriod(null, '2026-10'), ['2026-10']);
});

test('הצהרת עוסק פטור: tab square, persist unfiled, historical inactive, overdue only from calendar', () => {
  const tooltip = 'clientOperations.registry.reporting.cell.exemptDeclaration';
  const octNoFact = resolveExemptDeclarationTabPresentation({
    operational_period_key: '2026-10',
    submitted: false,
    has_obligation_fact: false,
    last_reported_at: null,
  });
  assert.equal(octNoFact.square, 'none');
  assert.equal(octNoFact.applicable, false);
  assert.equal(octNoFact.kpi_counts, false);

  const novNoFact = resolveExemptDeclarationTabPresentation({
    operational_period_key: '2026-11',
    submitted: false,
    has_obligation_fact: false,
    last_reported_at: null,
  });
  assert.equal(novNoFact.square, 'none');
  assert.equal(novNoFact.applicable, false);

  const novUnfiledPrior = resolveExemptDeclarationTabPresentation({
    operational_period_key: '2026-11',
    submitted: false,
    has_obligation_fact: true,
    last_reported_at: null,
  });
  assert.equal(novUnfiledPrior.tax_year, 2025);
  assert.equal(novUnfiledPrior.square, 'active');
  assert.equal(novUnfiledPrior.tooltip_key, tooltip);

  const novFiledFromDecemberClock = resolveExemptDeclarationTabPresentation({
    operational_period_key: '2026-11',
    submitted: true,
    has_obligation_fact: true,
    last_reported_at: '2026-12-21T12:10:00.000Z',
  });
  assert.equal(novFiledFromDecemberClock.tax_year, 2025);
  assert.equal(novFiledFromDecemberClock.square, 'filed_inactive');
  assert.equal(novFiledFromDecemberClock.applicable, true);
  assert.equal(novFiledFromDecemberClock.kpi_counts, true);

  const decOpen = resolveExemptDeclarationTabPresentation({
    operational_period_key: '2026-12',
    submitted: false,
    has_obligation_fact: false,
    last_reported_at: null,
  });
  assert.equal(decOpen.tax_year, 2026);
  assert.equal(decOpen.square, 'active');
  assert.equal(decOpen.kpi_counts, true);

  const janSame = resolveExemptDeclarationTabPresentation({
    operational_period_key: '2027-01',
    submitted: false,
    has_obligation_fact: false,
    last_reported_at: null,
  });
  assert.equal(janSame.tax_year, 2026);
  assert.equal(janSame.square, 'active');

  const febUnfiledWithoutFact = resolveExemptDeclarationTabPresentation({
    operational_period_key: '2027-02',
    submitted: false,
    has_obligation_fact: false,
    last_reported_at: null,
  });
  assert.equal(febUnfiledWithoutFact.square, 'none');

  const febUnfiled = resolveExemptDeclarationTabPresentation({
    operational_period_key: '2027-02',
    submitted: false,
    has_obligation_fact: true,
    last_reported_at: null,
  });
  assert.equal(febUnfiled.tax_year, 2026);
  assert.equal(febUnfiled.square, 'active');

  const filedDec = resolveExemptDeclarationTabPresentation({
    operational_period_key: '2026-12',
    submitted: true,
    has_obligation_fact: true,
    last_reported_at: '2026-12-20',
  });
  assert.equal(filedDec.square, 'filed_inactive');
  assert.equal(filedDec.applicable, true);

  const janAfterDecFiling = resolveExemptDeclarationTabPresentation({
    operational_period_key: '2027-01',
    submitted: true,
    has_obligation_fact: true,
    last_reported_at: '2026-12-20',
  });
  assert.equal(janAfterDecFiling.square, 'filed_inactive');
  assert.equal(janAfterDecFiling.applicable, true);
  assert.equal(janAfterDecFiling.kpi_counts, true);

  const decAfterJanFiling = resolveExemptDeclarationTabPresentation({
    operational_period_key: '2026-12',
    submitted: true,
    has_obligation_fact: true,
    last_reported_at: '2027-01-15',
  });
  assert.equal(decAfterJanFiling.square, 'filed_inactive');
  assert.equal(decAfterJanFiling.kpi_counts, true);

  const febAfterJanFiling = resolveExemptDeclarationTabPresentation({
    operational_period_key: '2027-02',
    submitted: true,
    has_obligation_fact: true,
    last_reported_at: '2027-01-15',
  });
  assert.equal(febAfterJanFiling.square, 'filed_inactive');
  assert.equal(febAfterJanFiling.applicable, true);

  const nextCycle = resolveExemptDeclarationTabPresentation({
    operational_period_key: '2027-12',
    submitted: false,
    has_obligation_fact: false,
    last_reported_at: null,
  });
  assert.equal(nextCycle.tax_year, 2027);
  assert.equal(nextCycle.square, 'active');

  const priorYearStillOpenOnNewCycle = pickVatObligationFactForFrequency(
    [
      {
        obligation_id: 'ob-2026',
        obligation_type: 'exempt_declaration',
        period_key: '2026',
        status: 'ready_to_report',
        due_date: null,
        last_reported_at: null,
      },
      {
        obligation_id: 'ob-2027',
        obligation_type: 'exempt_declaration',
        period_key: '2027',
        status: 'ready_to_report',
        due_date: null,
        last_reported_at: null,
      },
    ],
    '2027-12',
    'not_relevant',
    'patur',
  );
  assert.equal(priorYearStillOpenOnNewCycle?.period_key, '2027');
  const priorOnHistoricalTab = pickVatObligationFactForFrequency(
    [
      {
        obligation_id: 'ob-2026',
        obligation_type: 'exempt_declaration',
        period_key: '2026',
        status: 'ready_to_report',
        due_date: null,
        last_reported_at: null,
      },
    ],
    '2027-02',
    'not_relevant',
    'patur',
  );
  assert.equal(priorOnHistoricalTab?.period_key, '2026');

  const unfiled2026: ClientOperationsReportingFilingFact = {
    obligation_id: 'ob-exempt-2026-open',
    obligation_type: 'exempt_declaration',
    period_key: '2026',
    status: 'ready_to_report',
    due_date: '2027-01-31',
    last_reported_at: null,
  };
  const overdue = buildReportingCellPresentation(
    buildReportingCellInputFromFacts({
      kind: 'vat',
      applicable: true,
      operationalPeriodKey: '2027-02',
      vatFrequency: 'not_relevant',
      vatType: 'patur',
      facts: [unfiled2026],
      calendarDueDate: '2027-01-31',
    }),
    '2027-02-15',
  );
  assert.equal(overdue.overdue, true);
  assert.equal(overdue.filing_detail?.declaration_mark?.visible, true);
  assert.equal(overdue.filing_detail?.declaration_mark?.tooltip_key, tooltip);

  const unknownDue = buildReportingCellPresentation(
    buildReportingCellInputFromFacts({
      kind: 'vat',
      applicable: true,
      operationalPeriodKey: '2027-02',
      vatFrequency: 'not_relevant',
      vatType: 'patur',
      facts: [],
      calendarDueDate: null,
    }),
    '2027-02-15',
  );
  assert.equal(unknownDue.overdue, false);

  const filedClearsOverdue = buildReportingCellPresentation(
    buildReportingCellInputFromFacts({
      kind: 'vat',
      applicable: true,
      operationalPeriodKey: '2026-12',
      vatFrequency: 'not_relevant',
      vatType: 'patur',
      facts: [
        {
          obligation_id: 'ob-exempt-2026',
          obligation_type: 'exempt_declaration',
          period_key: '2026',
          status: 'reported',
          due_date: '2027-01-31',
          last_reported_at: '2026-12-20',
        },
      ],
      calendarDueDate: '2027-01-31',
    }),
    '2027-02-15',
  );
  assert.equal(filedClearsOverdue.overdue, false);
  assert.equal(filedClearsOverdue.filing_detail?.declaration_mark?.chrome, 'filed');
  assert.equal(filedClearsOverdue.filing_detail?.openable, false);

  const overdueRow = buildReportingRowPresentation(
    [
      buildReportingCellInputFromFacts({
        kind: 'vat',
        applicable: true,
        operationalPeriodKey: '2027-02',
        vatFrequency: 'not_relevant',
        vatType: 'patur',
        facts: [unfiled2026],
        calendarDueDate: '2027-01-31',
      }),
    ],
    '2027-02-15',
  );
  const openRow = buildReportingRowPresentation(
    [
      buildReportingCellInputFromFacts({
        kind: 'vat',
        applicable: true,
        operationalPeriodKey: '2027-02',
        vatFrequency: 'not_relevant',
        vatType: 'patur',
        facts: [unfiled2026],
        calendarDueDate: null,
      }),
    ],
    '2027-02-15',
  );
  assert.equal(overdueRow.row_tone, 'overdue');
  assert.ok(
    compareReportingPriorityRows(
      { client_id: 'a', client_name: 'Beta', reporting: overdueRow },
      { client_id: 'b', client_name: 'Alpha', reporting: openRow },
    ) < 0,
  );
});

function paturVatCell(
  periodKey: string,
  facts: ClientOperationsReportingFilingFact[],
  today: string,
  calendarDueDate: string | null = null,
) {
  return buildReportingCellPresentation(
    buildReportingCellInputFromFacts({
      kind: 'vat',
      applicable: true,
      operationalPeriodKey: periodKey,
      vatFrequency: 'not_relevant',
      vatType: 'patur',
      facts,
      calendarDueDate,
    }),
    today,
  );
}

test('הצהרת עוסק פטור aggregate: Oct/Nov identity only; leftover monthly VAT is not the declaration', () => {
  const none: ClientOperationsReportingFilingFact[] = [];
  for (const period of ['2026-08', '2026-09', '2026-10', '2026-11'] as const) {
    const cell = paturVatCell(period, none, '2026-12-01');
    assert.equal(cell.applicable, false, period);
    assert.equal(cell.filing_detail?.declaration_mark, null, period);
    assert.equal(cell.kpi_counts, false, period);
    assert.equal(cell.overdue, false, period);
  }

  const leftoverJanuaryVat: ClientOperationsReportingFilingFact[] = [
    {
      obligation_id: 'ob-vat-jan',
      obligation_type: 'vat_report',
      period_key: '2026-01',
      status: 'ready_to_report',
      due_date: '2026-02-15',
      last_reported_at: null,
    },
  ];
  const novWithMonthlyLeftover = paturVatCell('2026-11', leftoverJanuaryVat, '2026-12-01');
  assert.equal(novWithMonthlyLeftover.filing_detail?.declaration_mark, null);
  assert.equal(pickVatObligationFactForFrequency(leftoverJanuaryVat, '2026-11', 'not_relevant', 'patur'), null);

  const realPrior: ClientOperationsReportingFilingFact[] = [
    {
      obligation_id: 'ob-2025',
      obligation_type: 'exempt_declaration',
      period_key: '2025',
      status: 'ready_to_report',
      due_date: null,
      last_reported_at: null,
    },
  ];
  const novCarry = paturVatCell('2026-11', realPrior, '2026-12-01');
  assert.equal(novCarry.filing_detail?.declaration_mark?.visible, true);
  assert.equal(novCarry.filing_detail?.declaration_mark?.chrome, 'empty');
  assert.equal(novCarry.filing_detail?.declaration_mark?.show_identity, false);
  assert.equal(novCarry.kpi_counts, true);
});

test('הצהרת עוסק פטור aggregate: Dec/Jan KPI, filing tabs, historical, NI unchanged', () => {
  const tooltip = 'clientOperations.registry.reporting.cell.exemptDeclaration';
  const decOpen = paturVatCell('2026-12', [], '2026-12-15');
  assert.equal(decOpen.applicable, true);
  assert.equal(decOpen.kpi_counts, true);
  assert.equal(decOpen.submitted, false);
  assert.equal(decOpen.overdue, false);
  assert.equal(decOpen.filing_detail?.declaration_mark?.chrome, 'empty');
  assert.equal(decOpen.filing_detail?.declaration_mark?.tooltip_key, tooltip);

  const janOpen = paturVatCell('2027-01', [], '2027-01-10');
  assert.equal(janOpen.kpi_counts, true);
  assert.equal(janOpen.canonical_id, 'exempt_declaration::2026');

  const filedDecFact: ClientOperationsReportingFilingFact[] = [
    {
      obligation_id: 'ob-2026',
      obligation_type: 'exempt_declaration',
      period_key: '2026',
      status: 'reported',
      due_date: '2027-01-31',
      last_reported_at: '2026-12-20',
    },
  ];
  const decFiled = paturVatCell('2026-12', filedDecFact, '2027-01-10', '2027-01-31');
  assert.equal(decFiled.submitted, true);
  assert.equal(decFiled.kpi_counts, true);
  assert.equal(decFiled.filing_detail?.declaration_mark?.chrome, 'filed');
  assert.equal(decFiled.filing_detail?.chrome, 'filed_paid');
  assert.equal(decFiled.filing_detail?.openable, false);
  const janAfterDec = paturVatCell('2027-01', filedDecFact, '2027-01-10', '2027-01-31');
  assert.equal(janAfterDec.applicable, true);
  assert.equal(janAfterDec.submitted, true);
  assert.equal(janAfterDec.kpi_counts, true);
  assert.equal(janAfterDec.filing_detail?.declaration_mark?.chrome, 'filed');
  assert.equal(janAfterDec.filing_detail?.chrome, 'filed_paid');

  const filedJanFact: ClientOperationsReportingFilingFact[] = [
    {
      obligation_id: 'ob-2026-jan',
      obligation_type: 'exempt_declaration',
      period_key: '2026',
      status: 'reported',
      due_date: '2027-01-31',
      last_reported_at: '2027-01-15',
    },
  ];
  const janFiled = paturVatCell('2027-01', filedJanFact, '2027-02-01', '2027-01-31');
  assert.equal(janFiled.filing_detail?.declaration_mark?.chrome, 'filed');
  const decHistorical = paturVatCell('2026-12', filedJanFact, '2027-02-01', '2027-01-31');
  assert.equal(decHistorical.filing_detail?.declaration_mark?.chrome, 'filed');
  assert.equal(decHistorical.filing_detail?.chrome, 'filed_paid');
  assert.equal(decHistorical.filing_detail?.openable, false);
  assert.equal(decHistorical.kpi_counts, true);
  assert.equal(decHistorical.overdue, false);
  const febAfterJan = paturVatCell('2027-02', filedJanFact, '2027-02-01');
  assert.equal(febAfterJan.filing_detail?.declaration_mark?.chrome, 'filed');
  assert.equal(febAfterJan.filing_detail?.chrome, 'filed_paid');

  const kpiDec = buildReportingKpiCards([
    { client_id: 'c1', reporting: buildReportingRowPresentation([
      buildReportingCellInputFromFacts({
        kind: 'vat',
        applicable: true,
        operationalPeriodKey: '2026-12',
        vatFrequency: 'not_relevant',
        vatType: 'patur',
        facts: [],
        calendarDueDate: null,
      }),
    ], '2026-12-15') },
  ]);
  const vatDec = kpiDec.find((c) => c.id === 'vat');
  assert.equal(vatDec?.total_count, 1);
  assert.equal(vatDec?.submitted_count, 0);

  const kpiOct = buildReportingKpiCards([
    { client_id: 'c1', reporting: buildReportingRowPresentation([
      buildReportingCellInputFromFacts({
        kind: 'vat',
        applicable: true,
        operationalPeriodKey: '2026-10',
        vatFrequency: 'not_relevant',
        vatType: 'patur',
        facts: [],
        calendarDueDate: null,
      }),
    ], '2026-12-01') },
  ]);
  assert.equal(kpiOct.find((c) => c.id === 'vat')?.total_count, 0);

  const monthlyOct = buildReportingCellPresentation(
    buildReportingCellInputFromFacts({
      kind: 'vat',
      applicable: true,
      operationalPeriodKey: '2026-10',
      vatFrequency: 'monthly',
      vatType: 'yes',
      facts: [
        {
          obligation_id: 'ob-monthly',
          obligation_type: 'vat_report',
          period_key: '2026-10',
          status: 'ready_to_report',
          due_date: '2026-11-15',
          last_reported_at: null,
        },
      ],
      calendarDueDate: '2026-11-15',
    }),
    '2026-10-20',
  );
  assert.equal(monthlyOct.applicable, true);
  assert.equal(monthlyOct.filing_detail?.declaration_mark, null);

  const ni = buildReportingCellPresentation(
    buildReportingCellInputFromFacts({
      kind: 'national_insurance',
      applicable: true,
      operationalPeriodKey: '2026-11',
      facts: [
        {
          obligation_id: 'ob-ni',
          obligation_type: 'national_insurance_self_employed_payment',
          period_key: '2026-11',
          status: 'ready_to_report',
          due_date: null,
          last_reported_at: null,
        },
      ],
      calendarDueDate: null,
    }),
    '2026-12-01',
  );
  assert.equal(ni.applicable, true);
  assert.equal(ni.filing_detail, null);
  assert.equal(ni.overdue, false);
});

test('accountant clock never owns monthly, bimonthly, annual or leftover reporting tabs', () => {
  const clock = '2026-12-21T12:10:00.000Z';
  const today = '2026-12-21';

  const monthlyVat = buildReportingCellPresentation(
    buildReportingCellInputFromFacts({
      kind: 'vat',
      applicable: true,
      operationalPeriodKey: '2026-11',
      vatFrequency: 'monthly',
      vatType: 'yes',
      facts: [
        {
          obligation_id: 'ob-vat-nov',
          obligation_type: 'vat_report',
          period_key: '2026-11',
          status: 'reported',
          due_date: '2026-12-15',
          last_reported_at: clock,
        },
      ],
      calendarDueDate: '2026-12-15',
    }),
    today,
  );
  assert.equal(monthlyVat.canonical_id, 'vat_report::2026-11');
  assert.equal(monthlyVat.submitted, true);
  assert.equal(monthlyVat.filing_detail?.chrome, 'filed_unpaid');
  assert.equal(monthlyVat.filing_detail?.can_report, false);

  const bimonthlyVat = buildReportingCellPresentation(
    buildReportingCellInputFromFacts({
      kind: 'vat',
      applicable: true,
      operationalPeriodKey: '2026-10',
      vatFrequency: 'bi_monthly',
      vatType: 'yes',
      facts: [
        {
          obligation_id: 'ob-vat-pair',
          obligation_type: 'vat_report',
          period_key: '2026-09-10',
          status: 'reported_and_paid',
          due_date: '2026-11-16',
          last_reported_at: clock,
        },
      ],
      calendarDueDate: '2026-11-16',
      paymentClassification: 'paid_in_full',
    }),
    today,
  );
  assert.equal(bimonthlyVat.canonical_id, 'vat_report::2026-09-10');
  assert.equal(bimonthlyVat.submitted, true);
  assert.equal(bimonthlyVat.filing_detail?.chrome, 'filed_paid');
  assert.equal(bimonthlyVat.filing_detail?.can_report, false);
  assert.equal(bimonthlyVat.filing_detail?.can_mark_paid, false);

  const ita = buildReportingCellPresentation(
    buildReportingCellInputFromFacts({
      kind: 'income_tax_advance',
      applicable: true,
      operationalPeriodKey: '2026-11',
      facts: [
        {
          obligation_id: 'ob-ita-nov',
          obligation_type: 'income_tax_advance',
          period_key: '2026-11',
          status: 'reported',
          due_date: '2026-12-15',
          last_reported_at: clock,
        },
      ],
      calendarDueDate: '2026-12-15',
    }),
    today,
  );
  assert.equal(ita.canonical_id, 'income_tax_advance::2026-11');
  assert.equal(ita.submitted, true);
  assert.equal(ita.filing_detail?.chrome, 'filed_unpaid');
  assert.equal(ita.filing_detail?.can_report, false);

  const itd = buildReportingCellPresentation(
    buildReportingCellInputFromFacts({
      kind: 'income_tax_deductions',
      applicable: true,
      operationalPeriodKey: '2026-11',
      facts: [
        {
          obligation_id: 'ob-itd-nov',
          obligation_type: 'income_tax_deductions',
          period_key: '2026-11',
          status: 'reported',
          due_date: null,
          last_reported_at: clock,
        },
      ],
      calendarDueDate: null,
    }),
    today,
  );
  assert.equal(itd.canonical_id, 'income_tax_deductions::2026-11');
  assert.equal(itd.submitted, true);

  const ni = buildReportingCellPresentation(
    buildReportingCellInputFromFacts({
      kind: 'national_insurance',
      applicable: true,
      operationalPeriodKey: '2026-11',
      facts: [
        {
          obligation_id: 'ob-ni-nov',
          obligation_type: 'national_insurance_self_employed_payment',
          period_key: '2026-11',
          status: 'reported',
          due_date: null,
          last_reported_at: clock,
        },
      ],
      calendarDueDate: null,
    }),
    today,
  );
  assert.equal(ni.submitted, true);
  assert.equal(ni.filing_detail, null);

  const payroll = buildReportingCellPresentation(
    buildReportingCellInputFromFacts({
      kind: 'payroll',
      applicable: true,
      operationalPeriodKey: '2026-11',
      facts: [
        {
          obligation_id: 'ob-pay-nov',
          obligation_type: 'payroll_data',
          period_key: '2026-11',
          status: 'reported',
          due_date: null,
          last_reported_at: clock,
        },
      ],
      calendarDueDate: null,
    }),
    today,
  );
  assert.equal(payroll.submitted, true);

  const annual = buildReportingCellPresentation(
    buildReportingCellInputFromFacts({
      kind: 'annual',
      applicable: true,
      operationalPeriodKey: '2026-05',
      facts: [
        {
          obligation_id: 'ob-annual-2025',
          obligation_type: 'annual_report',
          period_key: '2025',
          status: 'reported',
          due_date: '2026-05-31',
          last_reported_at: clock,
        },
      ],
      calendarDueDate: '2026-05-31',
    }),
    today,
  );
  assert.equal(annual.canonical_id, 'annual_report::2025');
  assert.equal(annual.submitted, true);
  assert.equal(annualAppliesToOperationalPeriod({ due_date: '2026-05-31', operational_period_key: '2026-05' }), true);
  assert.equal(annualAppliesToOperationalPeriod({ due_date: '2026-05-31', operational_period_key: '2026-11' }), false);

  const leftoverPatur = resolveExemptDeclarationTabPresentation({
    operational_period_key: '2026-11',
    submitted: true,
    has_obligation_fact: true,
    last_reported_at: clock,
  });
  const originDec = resolveExemptDeclarationTabPresentation({
    operational_period_key: '2026-12',
    submitted: true,
    has_obligation_fact: true,
    last_reported_at: clock,
  });
  const originJan = resolveExemptDeclarationTabPresentation({
    operational_period_key: '2027-01',
    submitted: true,
    has_obligation_fact: true,
    last_reported_at: '2026-12-20',
  });
  assert.equal(leftoverPatur.square, 'filed_inactive');
  assert.equal(originDec.square, 'filed_inactive');
  assert.equal(originJan.square, 'filed_inactive');
  assert.equal(payrollWorkflowCountsAsSubmitted({ sent_to_employer: true }), true);
  assert.equal(nationalInsuranceDeductionsPeriodicSubmitted({ reported_102: true, reported_100: true }), true);
});

test('דיווח on leftover 11.26 הצהרת עוסק פטור confirms from the 2025 identity after a December clock', () => {
  const cell = buildReportingCellPresentation(
    buildReportingCellInputFromFacts({
      kind: 'vat',
      applicable: false,
      operationalPeriodKey: '2026-11',
      vatFrequency: 'not_relevant',
      vatType: 'patur',
      facts: [
        {
          obligation_id: 'ob-exempt-2025',
          obligation_type: 'exempt_declaration',
          period_key: '2025',
          status: 'reported',
          due_date: null,
          last_reported_at: '2026-12-21T12:10:00.000Z',
        },
      ],
      calendarDueDate: null,
    }),
    '2026-12-21',
  );
  assert.equal(cell.canonical_id, 'exempt_declaration::2025');
  assert.equal(cell.submitted, true);
  assert.equal(cell.filing_detail?.period_key, '2025');
  assert.equal(cell.filing_detail?.chrome, 'filed_paid');
  assert.equal(cell.filing_detail?.declaration_mark?.chrome, 'filed');
  assert.equal(cell.filing_detail?.can_report, false);
  assert.equal(cell.filing_detail?.can_report_and_pay, false);
  assert.equal(cell.filing_detail?.can_mark_paid, false);
  assert.equal(cell.filing_detail?.openable, false);

  const monthlyVatNov = buildReportingCellPresentation(
    buildReportingCellInputFromFacts({
      kind: 'vat',
      applicable: true,
      operationalPeriodKey: '2026-11',
      vatFrequency: 'monthly',
      vatType: 'yes',
      facts: [
        {
          obligation_id: 'ob-vat-nov',
          obligation_type: 'vat_report',
          period_key: '2026-11',
          status: 'reported',
          due_date: '2026-12-15',
          last_reported_at: '2026-12-21T12:10:00.000Z',
        },
      ],
      calendarDueDate: '2026-12-15',
    }),
    '2026-12-21',
  );
  assert.equal(monthlyVatNov.canonical_id, 'vat_report::2026-11');
  assert.equal(monthlyVatNov.filing_detail?.chrome, 'filed_unpaid');
  assert.equal(monthlyVatNov.filing_detail?.can_report, false);
});

test('הצהרת עוסק פטור and דוח שנתי stay independent: same year key does not close the other', () => {
  assert.equal(obligationTypesForKind('vat').includes('annual_report'), false);
  assert.equal(obligationTypesForKind('annual').includes('exempt_declaration'), false);
  const mixed: ClientOperationsReportingFilingFact[] = [
    {
      obligation_id: 'ob-exempt-2025',
      obligation_type: 'exempt_declaration',
      period_key: '2025',
      status: 'reported',
      due_date: null,
      last_reported_at: '2026-01-15',
    },
    {
      obligation_id: 'ob-annual-2025',
      obligation_type: 'annual_report',
      period_key: '2025',
      status: 'ready_to_report',
      due_date: '2026-05-31',
      last_reported_at: null,
    },
  ];
  assert.equal(
    pickVatObligationFactForFrequency(mixed, '2026-11', 'not_relevant', 'patur')?.obligation_id,
    'ob-exempt-2025',
  );
  const annualFact = pickObligationForKind(mixed, 'annual', '2026-05');
  assert.equal(annualFact?.obligation_id, 'ob-annual-2025');
  assert.equal(annualFact?.status, 'ready_to_report');

  const vatAfterExemptFiled = paturVatCell('2026-11', mixed, '2026-12-01');
  const annualStillOpen = buildReportingCellPresentation(
    buildReportingCellInputFromFacts({
      kind: 'annual',
      applicable: true,
      operationalPeriodKey: '2026-05',
      facts: mixed,
      calendarDueDate: '2026-05-31',
    }),
    '2026-12-01',
  );
  assert.equal(annualStillOpen.submitted, false);
  assert.equal(annualStillOpen.canonical_id, 'annual_report::2025');
  assert.notEqual(vatAfterExemptFiled.canonical_id, annualStillOpen.canonical_id);

  const kpi = buildReportingKpiCards([
    {
      client_id: 'c-patur-annual',
      reporting: buildReportingRowPresentation(
        [
          buildReportingCellInputFromFacts({
            kind: 'vat',
            applicable: true,
            operationalPeriodKey: '2026-12',
            vatFrequency: 'not_relevant',
            vatType: 'patur',
            facts: mixed,
            calendarDueDate: null,
          }),
          buildReportingCellInputFromFacts({
            kind: 'annual',
            applicable: true,
            operationalPeriodKey: '2026-05',
            facts: mixed,
            calendarDueDate: '2026-05-31',
          }),
        ],
        '2026-12-01',
      ),
      reporting_kpi: {
        annual_required: true,
        annual_submitted: false,
        capital_required: false,
        capital_submitted: false,
      },
    },
  ]);
  assert.equal(kpi.find((c) => c.id === 'annual')?.total_count, 1);
  assert.equal(kpi.find((c) => c.id === 'annual')?.submitted_count, 0);
});

test('annual incomplete is not overdue without a calendar due date', () => {
  const built = buildPreviousIncompletePeriods({
    selected_period_key: '2026-10',
    facts: [
      { period_key: '2026', navigate_period_key: '2026-05', kind: 'year', applicable_incomplete: true, overdue: false },
      { period_key: '2026-08', navigate_period_key: '2026-08', kind: 'month', applicable_incomplete: true, overdue: true },
    ],
  });
  assert.equal(built.incomplete_count, 2);
  assert.equal(built.overdue_count, 1);
  const annual = built.periods.find((p) => p.kind === 'year');
  assert.equal(annual?.overdue, false);
  const annualCell = buildReportingCellInputFromFacts({
    kind: 'annual',
    applicable: true,
    operationalPeriodKey: '2026-05',
    facts: [
      {
        obligation_id: 'ob-annual',
        obligation_type: 'annual_report',
        period_key: '2026',
        status: 'ready_to_report',
        due_date: '2026-05-31',
        last_reported_at: null,
      },
    ],
    calendarDueDate: null,
  });
  assert.equal(annualCell.due_date, null);
  assert.equal(buildReportingRowPresentation([annualCell], OCT_TODAY).cells.annual_report?.tone, 'unknown');
});

test('previous-period VAT due uses the client VAT calendar family only', () => {
  const calendar = new Map<string, string>([
    ['vat_regular_income_tax_advances::2026-09', '2026-10-19'],
    ['vat_detailed::2026-09', '2026-10-26'],
  ]);
  assert.equal(
    resolvePreviousPeriodVatCalendarDue({
      vat_frequency: 'monthly',
      vat_type: 'yes',
      vat_due_type: 'regular',
      operational_period_key: '2026-09',
      calendarDueByKey: calendar,
    }),
    '2026-10-19',
  );
  assert.equal(
    resolvePreviousPeriodVatCalendarDue({
      vat_frequency: 'monthly',
      vat_type: 'yes',
      vat_due_type: 'pcn',
      operational_period_key: '2026-09',
      calendarDueByKey: calendar,
    }),
    '2026-10-26',
  );
  assert.equal(
    resolvePreviousPeriodVatCalendarDue({
      vat_frequency: 'monthly',
      vat_type: 'yes',
      vat_due_type: null,
      operational_period_key: '2026-09',
      calendarDueByKey: calendar,
    }),
    null,
  );
});

test('registry VAT due display uses calendar date, never invented 19/23', () => {
  assert.equal(
    formatReportingCalendarDueDisplay({ vat_due_type: 'regular', filing_due_date: '2026-11-16' }),
    '16.11.2026',
  );
  assert.equal(formatReportingCalendarDueDisplay({ vat_due_type: 'pcn', filing_due_date: '2026-11-23' }), 'PCN');
  assert.equal(formatReportingCalendarDueDisplay({ vat_due_type: 'regular', filing_due_date: null }), null);
});

test('obligation due_date fallback is not used for legal overdue', () => {
  const built = buildReportingCellInputFromFacts({
    kind: 'income_tax_advance',
    applicable: true,
    operationalPeriodKey: '2026-10',
    facts: [
      {
        obligation_id: 'ob-ita',
        obligation_type: 'income_tax_advance',
        period_key: '2026-10',
        status: 'missing_data',
        due_date: '2026-10-10',
        last_reported_at: null,
      },
    ],
    calendarDueDate: '2026-11-16',
  });
  assert.equal(built.due_date, '2026-11-16');
  const noCalendar = buildReportingCellInputFromFacts({
    kind: 'income_tax_advance',
    applicable: true,
    operationalPeriodKey: '2026-10',
    facts: [
      {
        obligation_id: 'ob-ita',
        obligation_type: 'income_tax_advance',
        period_key: '2026-10',
        status: 'missing_data',
        due_date: '2026-10-10',
        last_reported_at: null,
      },
    ],
    calendarDueDate: null,
  });
  assert.equal(noCalendar.due_date, null);
});

test('November recompute identity matches tab 10.26; stale Test/Test4 keys cannot confirm filing', () => {
  const previous = '2026-10';
  assert.deepEqual(
    vatFilingPeriodIdentityForOperationalPeriod({ vat_frequency: 'monthly', operational_period_key: previous }),
    { period_key: '2026-10' },
  );
  assert.deepEqual(
    vatFilingPeriodIdentityForOperationalPeriod({ vat_frequency: 'bi_monthly', operational_period_key: previous }),
    { period_key: '2026-09-10' },
  );

  const staleBimonthly = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2026-10',
    vatFrequency: 'bi_monthly',
    facts: [
      {
        obligation_id: 'ob-test-jul-aug',
        obligation_type: 'vat_report',
        period_key: '2026-07-08',
        status: 'ready_to_report',
        due_date: '2026-09-19',
        last_reported_at: null,
      },
    ],
    calendarDueDate: '2026-11-16',
  });
  assert.equal(staleBimonthly.obligation_id, null);
  assert.equal(staleBimonthly.can_mark_submitted, false);
  assert.equal(staleBimonthly.canonical_id, 'vat_report::2026-09-10');

  const currentBimonthly = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2026-10',
    vatFrequency: 'bi_monthly',
    facts: [
      {
        obligation_id: 'ob-test-sep-oct',
        obligation_type: 'vat_report',
        period_key: '2026-09-10',
        status: 'ready_to_report',
        due_date: '2026-11-19',
        last_reported_at: null,
      },
    ],
    calendarDueDate: '2026-11-16',
  });
  assert.equal(currentBimonthly.obligation_id, 'ob-test-sep-oct');
  assert.equal(currentBimonthly.can_mark_submitted, true);

  const staleMonthly = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2026-10',
    vatFrequency: 'monthly',
    facts: [
      {
        obligation_id: 'ob-test4-sep',
        obligation_type: 'vat_report',
        period_key: '2026-09',
        status: 'ready_to_report',
        due_date: '2026-10-19',
        last_reported_at: null,
      },
    ],
    calendarDueDate: '2026-11-16',
  });
  assert.equal(staleMonthly.obligation_id, null);
  assert.equal(staleMonthly.can_mark_submitted, false);
  assert.equal(staleMonthly.canonical_id, 'vat_report::2026-10');

  const missingMaterial = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2026-10',
    vatFrequency: 'monthly',
    facts: [
      {
        obligation_id: 'ob-test4-oct',
        obligation_type: 'vat_report',
        period_key: '2026-10',
        status: 'missing_data',
        due_date: '2026-11-16',
        last_reported_at: null,
      },
    ],
    calendarDueDate: '2026-11-16',
  });
  assert.equal(missingMaterial.obligation_id, 'ob-test4-oct');
  assert.equal(missingMaterial.can_mark_submitted, true);
  assert.equal(missingMaterial.material_warning, true);
  const missingDetail = buildReportingCellPresentation(missingMaterial, '2026-11-14').filing_detail;
  assert.equal(missingDetail?.can_report, true);
  assert.equal(missingDetail?.material_warning_key, 'clientOperations.registry.reporting.filing.materialWarning');
  assert.equal(missingDetail?.period_display, '10.26');
});

test('legacy UTC bimonthly helper in October kept Jul–Aug; operational October is Sep–Oct', () => {
  function legacyUtcBimonthly(now: Date): string {
    const curYear = now.getUTCFullYear();
    const curMonth = now.getUTCMonth() + 1;
    const prevMonth = curMonth === 1 ? 12 : curMonth - 1;
    const prevYear = curMonth === 1 ? curYear - 1 : curYear;
    const endMonth = prevMonth % 2 === 0 ? prevMonth : prevMonth === 1 ? 12 : prevMonth - 1;
    const endYear = prevMonth % 2 === 0 ? prevYear : prevMonth === 1 ? prevYear - 1 : prevYear;
    const startMonth = endMonth === 1 ? 12 : endMonth - 1;
    const startYear = endMonth === 1 ? endYear - 1 : endYear;
    return `${startYear}-${String(startMonth).padStart(2, '0')}-${String(endMonth).padStart(2, '0')}`;
  }
  assert.equal(legacyUtcBimonthly(new Date('2026-10-15T12:00:00Z')), '2026-07-08');
  assert.deepEqual(
    vatFilingPeriodIdentityForOperationalPeriod({ vat_frequency: 'bi_monthly', operational_period_key: '2026-10' }),
    { period_key: '2026-09-10' },
  );
});

test('historical previous-period overdue KPI does not change selected-tab row tone', () => {
  const row = buildReportingRowPresentation(
    [
      buildReportingCellInputFromFacts({
        kind: 'vat',
        applicable: true,
        operationalPeriodKey: '2026-10',
        vatFrequency: 'monthly',
        facts: [
          {
            obligation_id: 'ob-oct',
            obligation_type: 'vat_report',
            period_key: '2026-10',
            status: 'ready_to_report',
            due_date: '2026-11-16',
            last_reported_at: null,
          },
        ],
        calendarDueDate: '2026-11-16',
      }),
    ],
    OCT_TODAY,
  );
  const previous = buildPreviousIncompletePeriods({
    selected_period_key: '2026-10',
    facts: [
      { period_key: '2026-08', navigate_period_key: '2026-08', kind: 'month', applicable_incomplete: true, overdue: true },
      { period_key: '2026-09', navigate_period_key: '2026-09', kind: 'month', applicable_incomplete: true, overdue: true },
      { period_key: '2026', navigate_period_key: '2026-05', kind: 'year', applicable_incomplete: true, overdue: false },
    ],
  });
  assert.equal(previous.overdue_count, 2);
  assert.equal(row.row_tone, 'neutral');
  assert.equal(row.open_overdue_count, 0);
});

test('monthly and bimonthly VAT identities never collide for the selected tab', () => {
  const mixed: ClientOperationsReportingFilingFact[] = [
    {
      obligation_id: 'ob-bimonthly',
      obligation_type: 'vat_report',
      period_key: '2026-09-10',
      status: 'missing_data',
      due_date: '2026-11-16',
      last_reported_at: null,
    },
    {
      obligation_id: 'ob-monthly',
      obligation_type: 'vat_report',
      period_key: '2026-10',
      status: 'ready_to_report',
      due_date: '2026-11-16',
      last_reported_at: null,
    },
  ];
  assert.equal(pickVatObligationFactForFrequency(mixed, '2026-10', 'monthly')?.obligation_id, 'ob-monthly');
  assert.equal(pickVatObligationFactForFrequency(mixed, '2026-10', 'bi_monthly')?.obligation_id, 'ob-bimonthly');
  assert.equal(
    pickVatObligationFactForFrequency(
      [{ obligation_type: 'vat_report', period_key: '2026-10', obligation_id: 'ob-end-month' }],
      '2026-10',
      'bi_monthly',
    )?.obligation_id,
    'ob-end-month',
  );
  const monthlyCell = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2026-10',
    vatFrequency: 'monthly',
    facts: mixed,
    calendarDueDate: '2026-11-16',
  });
  assert.equal(monthlyCell.obligation_id, 'ob-monthly');
  assert.equal(monthlyCell.canonical_id, 'vat_report::2026-10');
  const bimonthlyCell = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2026-10',
    vatFrequency: 'bi_monthly',
    facts: mixed,
    calendarDueDate: '2026-11-16',
  });
  assert.equal(bimonthlyCell.obligation_id, 'ob-bimonthly');
  assert.equal(bimonthlyCell.canonical_id, 'vat_report::2026-09-10');
});

test('repeated recompute preserves older incomplete VAT and does not duplicate identities', () => {
  const existing = [
    obligationIdentityKey('vat_report', '2026-07-08'),
    obligationIdentityKey('vat_report', '2026-08'),
    obligationIdentityKey('vat_report', '2026-09-10'),
  ];
  const currentRelevant = new Set([
    obligationIdentityKey('vat_report', '2026-09-10'),
    obligationIdentityKey('payroll_data', '2026-10'),
  ]);
  const first = historicalObligationIdentitiesToPreserve({
    existingKeys: existing,
    currentRelevantKeys: currentRelevant,
  });
  assert.deepEqual(first, [
    'vat_report::2026-07-08',
    'vat_report::2026-08',
  ]);
  const afterUpsert = [
    ...existing,
    obligationIdentityKey('payroll_data', '2026-10'),
  ];
  const second = historicalObligationIdentitiesToPreserve({
    existingKeys: afterUpsert,
    currentRelevantKeys: currentRelevant,
  });
  assert.deepEqual(second, first);
  const frequencyChange = historicalObligationIdentitiesToPreserve({
    existingKeys: ['vat_report::2026-10', 'vat_report::2026-09-10'],
    currentRelevantKeys: new Set(['vat_report::2026-09-10']),
  });
  assert.deepEqual(frequencyChange, ['vat_report::2026-10']);
});

test('monthly VAT is applicable every month; bimonthly VAT is not counted on odd months', () => {
  const monthlySep = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2026-09',
    vatFrequency: 'monthly',
    facts: [],
    calendarDueDate: '2026-10-19',
  });
  const bimonthlySep = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: false,
    operationalPeriodKey: '2026-09',
    vatFrequency: 'bi_monthly',
    facts: [],
    calendarDueDate: null,
  });
  const bimonthlyOct = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2026-10',
    vatFrequency: 'bi_monthly',
    facts: [],
    calendarDueDate: '2026-11-16',
  });
  assert.equal(monthlySep.applicable, true);
  assert.equal(monthlySep.canonical_id, 'vat_report::2026-09');
  assert.equal(bimonthlySep.applicable, false);
  assert.equal(bimonthlyOct.applicable, true);
  assert.equal(bimonthlyOct.canonical_id, 'vat_report::2026-09-10');
  const sepCards = buildReportingKpiCards([
    { client_id: 'monthly', reporting: buildReportingRowPresentation([monthlySep], TODAY) },
    { client_id: 'bimonthly', reporting: buildReportingRowPresentation([bimonthlySep], TODAY) },
  ]);
  assert.equal(sepCards.find((c) => c.id === 'vat')?.total_count, 1);
  const octCards = buildReportingKpiCards([
    {
      client_id: 'bimonthly',
      reporting: buildReportingRowPresentation([bimonthlyOct], TODAY),
    },
  ]);
  assert.equal(octCards.find((c) => c.id === 'vat')?.total_count, 1);
});

test('two monthly VAT clients stay 0/2 when canonical_ids match', () => {
  const rows = [1, 2].map((n) => ({
    client_id: `c-month-${n}`,
    reporting: buildReportingRowPresentation(
      [cell({ kind: 'vat', submitted: false, canonical_id: 'vat_report::2026-10' })],
      TODAY,
    ),
  }));
  const vat = buildReportingKpiCards(rows).find((c) => c.id === 'vat');
  assert.equal(vat?.submitted_count, 0);
  assert.equal(vat?.total_count, 2);
});

test('missing obligation row still counts as required and not submitted', () => {
  const built = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2026-10',
    vatFrequency: 'monthly',
    facts: [],
    calendarDueDate: '2026-11-16',
  });
  assert.equal(built.obligation_id, null);
  assert.equal(built.submitted, false);
  const vat = buildReportingKpiCards([
    {
      client_id: 'c-missing',
      reporting: buildReportingRowPresentation([built], TODAY),
    },
  ]).find((c) => c.id === 'vat');
  assert.equal(vat?.submitted_count, 0);
  assert.equal(vat?.total_count, 1);
});

test('income-tax advances KPI counts applicable clients only', () => {
  const rows = [
    {
      client_id: 'c-ita',
      reporting: buildReportingRowPresentation(
        [cell({ kind: 'income_tax_advance', submitted: true })],
        TODAY,
      ),
    },
    {
      client_id: 'c-none',
      reporting: buildReportingRowPresentation(
        [cell({ kind: 'income_tax_advance', applicable: false })],
        TODAY,
      ),
    },
  ];
  const card = buildReportingKpiCards(rows).find((c) => c.id === 'income_tax');
  assert.equal(card?.submitted_count, 1);
  assert.equal(card?.total_count, 1);
});

test('income-tax deductions KPI is a separate client count', () => {
  const rows = [
    {
      client_id: 'c-itd',
      reporting: buildReportingRowPresentation(
        [cell({ kind: 'income_tax_deductions', submitted: false })],
        TODAY,
      ),
    },
    {
      client_id: 'c-itd-2',
      reporting: buildReportingRowPresentation(
        [cell({ kind: 'income_tax_deductions', submitted: true })],
        TODAY,
      ),
    },
  ];
  const card = buildReportingKpiCards(rows).find((c) => c.id === 'income_tax_deductions');
  assert.equal(card?.submitted_count, 1);
  assert.equal(card?.total_count, 2);
});

test('NI deductions monthly KPI counts each client once; 102/100/126 are not three clients', () => {
  assert.equal(
    nationalInsuranceDeductionsPeriodicSubmitted({ reported_102: true, reported_100: true }),
    true,
  );
  assert.equal(
    nationalInsuranceDeductionsPeriodicSubmitted({ reported_102: true, reported_100: false }),
    false,
  );
  const row = {
    client_id: 'c-ni',
    reporting: buildReportingRowPresentation(
      [
        cell({ kind: 'national_insurance_deductions', submitted: true }),
        cell({ kind: 'payroll', submitted: false }),
      ],
      TODAY,
    ),
  };
  const cards = buildReportingKpiCards([row]);
  assert.equal(cards.find((c) => c.id === 'national_insurance_deductions')?.total_count, 1);
  assert.equal(cards.find((c) => c.id === 'national_insurance_deductions')?.submitted_count, 1);
  assert.equal(cards.find((c) => c.id === 'payroll')?.total_count, 1);
});

test('payroll KPI uses workflow completion, not material receipt', () => {
  assert.equal(payrollWorkflowCountsAsSubmitted({ sent_to_employer: true }), true);
  assert.equal(payrollWorkflowCountsAsSubmitted({ no_salaries_this_month: true }), true);
  assert.equal(payrollWorkflowCountsAsSubmitted({ sent_to_employer: false }), false);
  const built = buildReportingCellInputFromFacts({
    kind: 'payroll',
    applicable: true,
    submittedOverride: false,
    operationalPeriodKey: '2026-10',
    facts: [],
    calendarDueDate: null,
  });
  assert.equal(built.submitted, false);
  const done = buildReportingCellInputFromFacts({
    kind: 'payroll',
    applicable: true,
    submittedOverride: true,
    operationalPeriodKey: '2026-10',
    facts: [],
    calendarDueDate: null,
  });
  assert.equal(done.submitted, true);
});

test('payroll KPI is an informational unique-כן count, not a filing fraction', () => {
  assert.equal(reportingKindIsInformational('payroll'), true);
  assert.equal(reportingKindAffectsFilingKpi('payroll'), false);
  assert.equal(reportingKindAffectsRowTone('payroll'), false);
  const yesOpenInput = buildReportingCellInputFromFacts({
    kind: 'payroll',
    applicable: true,
    submittedOverride: false,
    operationalPeriodKey: '2026-10',
    facts: [],
    calendarDueDate: null,
  });
  const yesOpen = buildReportingCellPresentation(yesOpenInput, TODAY);
  assert.equal(yesOpen.applicable, true);
  assert.equal(yesOpen.kpi_counts, false);
  assert.equal(yesOpen.overdue, false);
  assert.equal(yesOpen.due_date, null);
  assert.equal(yesOpen.tone, 'neutral_open');
  const yesSentInput = buildReportingCellInputFromFacts({
    kind: 'payroll',
    applicable: true,
    submittedOverride: true,
    operationalPeriodKey: '2026-10',
    facts: [],
    calendarDueDate: null,
  });
  const noInput = buildReportingCellInputFromFacts({
    kind: 'payroll',
    applicable: false,
    submittedOverride: false,
    operationalPeriodKey: '2026-10',
    facts: [],
    calendarDueDate: null,
  });
  const cards = buildReportingKpiCards([
    {
      client_id: 'c-yes-open',
      reporting: buildReportingRowPresentation([yesOpenInput], TODAY),
    },
    {
      client_id: 'c-yes-sent',
      reporting: buildReportingRowPresentation([yesSentInput], TODAY),
    },
    {
      client_id: 'c-no',
      reporting: buildReportingRowPresentation([noInput], TODAY),
    },
  ]);
  const payroll = cards.find((c) => c.id === 'payroll');
  assert.equal(payroll?.value_kind, 'count');
  assert.equal(payroll?.submitted_count, 2);
  assert.equal(payroll?.total_count, 2);
  assert.equal(payroll?.remaining_count, 0);
  assert.equal(payroll?.remaining_tone, 'neutral');
  assert.equal(
    rowMatchesReportingKpiFilter(
      { client_id: 'c-yes-open', reporting: buildReportingRowPresentation([yesOpenInput], TODAY) },
      'payroll',
    ),
    true,
  );
  assert.equal(
    rowMatchesReportingKpiFilter(
      { client_id: 'c-no', reporting: buildReportingRowPresentation([noInput], TODAY) },
      'payroll',
    ),
    false,
  );
});

test('annual KPI uses tax year Y-1 for operational 10.26 and counts all required clients', () => {
  assert.equal(resolveAnnualReportTaxYearForOperationalPeriod('2026-10'), 2025);
  assert.equal(annualAppliesToOperationalPeriod({ due_date: '2026-05-31', operational_period_key: '2026-10' }), false);
  const submitted = resolveAnnualReportKpiFact({ hasSubmissionForTaxYear: true });
  const open = resolveAnnualReportKpiFact({ hasSubmissionForTaxYear: false });
  assert.equal(submitted.required, true);
  assert.equal(open.required, true);
  const cards = buildReportingKpiCards([
    {
      client_id: 'a',
      reporting_kpi: {
        annual_required: true,
        annual_submitted: true,
        capital_required: false,
        capital_submitted: false,
      },
    },
    {
      client_id: 'b',
      reporting_kpi: {
        annual_required: true,
        annual_submitted: false,
        capital_required: false,
        capital_submitted: false,
      },
    },
  ]);
  const annual = cards.find((c) => c.id === 'annual');
  assert.equal(annual?.submitted_count, 1);
  assert.equal(annual?.total_count, 2);
});

test('capital declaration KPI requires a filing date and uses submission status', () => {
  assert.deepEqual(
    resolveCapitalDeclarationKpiFact({ open: { operational_target_date: null, status: 'open' }, datedCompleted: [] }),
    { required: false, submitted: false },
  );
  assert.deepEqual(
    resolveCapitalDeclarationKpiFact({
      open: { operational_target_date: '2026-11-30', status: 'open' },
      datedCompleted: [],
    }),
    { required: true, submitted: false },
  );
  assert.deepEqual(
    resolveCapitalDeclarationKpiFact({
      open: null,
      datedCompleted: [{ operational_target_date: '2026-03-01', status: 'completed' }],
    }),
    { required: true, submitted: true },
  );
});

test('previous-period VAT calendar family follows regular vs PCN client settings', () => {
  const calendar = new Map([
    ['vat_regular_income_tax_advances::2026-09', '2026-10-19'],
    ['vat_detailed::2026-09', '2026-10-26'],
  ]);
  assert.equal(
    resolvePreviousPeriodVatCalendarDue({
      vat_frequency: 'monthly',
      vat_type: 'yes',
      vat_due_type: 'regular',
      operational_period_key: '2026-09',
      calendarDueByKey: calendar,
    }),
    '2026-10-19',
  );
  assert.equal(
    resolvePreviousPeriodVatCalendarDue({
      vat_frequency: 'monthly',
      vat_type: 'yes',
      vat_due_type: 'pcn',
      operational_period_key: '2026-09',
      calendarDueByKey: calendar,
    }),
    '2026-10-26',
  );
});

test('business KPI filter keeps ITD and NI deductions separate; withholding remains an alias', () => {
  const itdRow = {
    client_id: 'c-itd',
    reporting: buildReportingRowPresentation([cell({ kind: 'income_tax_deductions' })], TODAY),
  };
  const niRow = {
    client_id: 'c-ni',
    reporting: buildReportingRowPresentation([cell({ kind: 'national_insurance_deductions' })], TODAY),
  };
  assert.equal(rowMatchesReportingKpiFilter(itdRow, 'income_tax_deductions'), true);
  assert.equal(rowMatchesReportingKpiFilter(niRow, 'income_tax_deductions'), false);
  assert.equal(rowMatchesReportingKpiFilter(niRow, 'national_insurance_deductions'), true);
  assert.equal(rowMatchesReportingKpiFilter(itdRow, 'withholding'), true);
  assert.equal(rowMatchesReportingKpiFilter(niRow, 'withholding'), true);
});

test('form 126 completion does not submit the monthly NI deductions KPI', () => {
  assert.equal(
    nationalInsuranceDeductionsPeriodicSubmitted({ reported_102: false, reported_100: false }),
    false,
  );
  const cards = buildReportingKpiCards([
    {
      client_id: 'c-126',
      reporting: buildReportingRowPresentation(
        [cell({ kind: 'national_insurance_deductions', submitted: false })],
        TODAY,
      ),
    },
  ]);
  const ni = cards.find((c) => c.id === 'national_insurance_deductions');
  assert.equal(ni?.submitted_count, 0);
  assert.equal(ni?.total_count, 1);
});

test('business filters change reporting KPI denominators via the filtered population', () => {
  const all = [
    {
      client_id: 'company',
      reporting: buildReportingRowPresentation([cell({ kind: 'vat', submitted: true })], TODAY),
    },
    {
      client_id: 'osek',
      reporting: buildReportingRowPresentation([cell({ kind: 'vat', submitted: false })], TODAY),
    },
  ];
  const allVat = buildReportingKpiCards(all).find((c) => c.id === 'vat');
  assert.equal(`${allVat?.submitted_count}/${allVat?.total_count}`, '1/2');
  const companyOnly = buildReportingKpiCards(all.filter((r) => r.client_id === 'company')).find(
    (c) => c.id === 'vat',
  );
  assert.equal(`${companyOnly?.submitted_count}/${companyOnly?.total_count}`, '1/1');
});

test('payroll KPI helpers ignore material receipt; annual KPI click uses reporting_kpi facts', () => {
  assert.equal(payrollWorkflowCountsAsSubmitted({ sent_to_employer: false, no_salaries_this_month: false }), false);
  const annualRow = {
    client_id: 'c-annual',
    reporting_kpi: {
      annual_required: true,
      annual_submitted: false,
      capital_required: false,
      capital_submitted: false,
    },
  };
  assert.equal(rowMatchesReportingKpiFilter(annualRow, 'annual'), true);
  assert.equal(rowMatchesReportingKpiFilter(annualRow, 'capital_declaration'), false);
  assert.equal(
    rowMatchesReportingKpiFilter(
      {
        client_id: 'c-cap',
        reporting_kpi: {
          annual_required: true,
          annual_submitted: false,
          capital_required: true,
          capital_submitted: false,
        },
      },
      'capital_declaration',
    ),
    true,
  );
});

test('reporting dashboard wiring stays presentation-owned: payroll workflow, taxByClient, no material KPI', () => {
  const dir = dirname(fileURLToPath(import.meta.url));
  const dashboardService = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-reporting-dashboard.service.ts'),
    'utf8',
  );
  const registryService = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations.service.ts'),
    'utf8',
  );
  assert.match(dashboardService, /payrollWorkflowCountsAsSubmitted/);
  assert.doesNotMatch(dashboardService, /payrollNotRelevant/);
  assert.doesNotMatch(dashboardService, /obligation_type === 'payroll_data'/);
  assert.doesNotMatch(dashboardService, /payroll_submission/);
  assert.match(dashboardService, /nationalInsuranceDeductionsPeriodicSubmitted/);
  assert.match(dashboardService, /nationalInsuranceDeductionsPeriodicDueDate/);
  assert.doesNotMatch(dashboardService, /resolveNationalInsuranceDeductionsDueDate/);
  assert.match(dashboardService, /taxByClient/);
  assert.match(dashboardService, /resolvePreviousPeriodVatCalendarDue/);
  assert.doesNotMatch(dashboardService, /material_brought/);
  assert.match(registryService, /loadPayrollPeriodWorkflowState/);
  assert.match(registryService, /row\.tax_year === annualReportTaxYear && row\.submitted_on/);
  assert.match(registryService, /loadCapitalDeclarationKpiInstances/);
  assert.match(registryService, /taxByClient:/);
  assert.doesNotMatch(dashboardService, /\.eq\('is_active', true\)/);
  assert.match(dashboardService, /reportingCanonicalAliasesForEvidence/);
  assert.match(dashboardService, /is_active: row\.is_active/);
  assert.doesNotMatch(dashboardService, /\.insert\(/);
  assert.doesNotMatch(dashboardService, /\.upsert\(/);
  const evidenceService = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-filing-evidence.service.ts'),
    'utf8',
  );
  assert.match(evidenceService, /resolveVatReportingPeriodIdentity/);
  assert.doesNotMatch(evidenceService, /obligationPeriodKey !== expected/);
  const obligationsCore = readFileSync(
    join(dir, '../../src/domains/client-operations/client-obligations-tasks-core.service.ts'),
    'utf8',
  );
  const markReported = obligationsCore.slice(
    obligationsCore.indexOf("case 'mark_obligation_reported'"),
    obligationsCore.indexOf("case 'mark_obligation_reported_and_paid'"),
  );
  assert.match(markReported, /select\('due_date,obligation_type,status,is_active,period_key'\)/);
  assert.match(markReported, /obRow\.is_active === false/);
});

test('VAT 10.26 monthly/bimonthly keeps obligation identity and only paints overdue red', () => {
  assert.equal(resolveVatCalendarLookupPeriodKey({ vat_frequency: 'דו-חודשי', operational_period_key: '2026-10' }), '2026-10');
  assert.equal(resolveVatCalendarLookupPeriodKey({ vat_frequency: 'bi-monthly', operational_period_key: '2026-10' }), '2026-10');
  assert.equal(resolveVatCalendarLookupPeriodKey({ vat_frequency: 'חודשי', operational_period_key: '2026-10' }), '2026-10');

  const waiting = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2026-10',
    vatFrequency: 'bi_monthly',
    facts: [
      {
        obligation_id: 'ob-sep-oct',
        obligation_type: 'vat_report',
        period_key: '2026-09-10',
        status: 'waiting_client_response',
        due_date: '2026-11-19',
        last_reported_at: null,
      },
    ],
    calendarDueDate: '2026-11-19',
  });
  assert.equal(waiting.obligation_id, 'ob-sep-oct');
  assert.equal(waiting.can_mark_submitted, true);
  const waitingDetail = buildReportingCellPresentation(waiting, '2026-11-15').filing_detail;
  assert.equal(waitingDetail?.can_report, true);
  assert.equal(waitingDetail?.can_report_and_pay, true);
  assert.equal(waitingDetail?.can_mark_paid, false);
  assert.equal(waitingDetail?.chrome, 'pending');

  const overdue = buildReportingCellPresentation(
    {
      ...waiting,
      due_date: '2026-11-01',
    },
    '2026-11-15',
  );
  assert.equal(overdue.tone, 'overdue');
  assert.equal(overdue.filing_detail?.chrome, 'action_required');
  const notYetDue = buildReportingCellPresentation(waiting, '2026-11-15');
  assert.notEqual(notYetDue.tone, 'overdue');
  assert.equal(notYetDue.filing_detail?.chrome, 'pending');
});

test('VAT identity aliases recover Country Pack pair-start rows without GET writes', () => {
  assert.deepEqual(vatObligationPeriodKeysForOperationalPeriod('monthly', '2026-10'), ['2026-10']);
  assert.deepEqual(vatObligationPeriodKeysForOperationalPeriod('חודשי', '2026-09'), ['2026-09']);
  assert.deepEqual(vatObligationPeriodKeysForOperationalPeriod('bi_monthly', '2026-10'), [
    '2026-09-10',
    '2026-10',
    '2026-09',
  ]);
  assert.deepEqual(vatObligationPeriodKeysForOperationalPeriod('דו-חודשי', '2026-09'), []);
  assert.equal(
    pickVatObligationFactForFrequency(
      [
        {
          obligation_id: 'ob-jul-aug',
          obligation_type: 'vat_report',
          period_key: '2026-07-08',
          status: 'reported',
        },
      ],
      '2026-10',
      'bi_monthly',
    ),
    null,
  );

  const countryPackPairStart = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2026-10',
    vatFrequency: 'דו-חודשי',
    facts: [
      {
        obligation_id: 'ob-test3-sep',
        obligation_type: 'vat_report',
        period_key: '2026-09',
        status: 'ready_to_report',
        due_date: '2026-11-19',
        last_reported_at: null,
      },
    ],
    calendarDueDate: '2026-11-19',
  });
  assert.equal(countryPackPairStart.obligation_id, 'ob-test3-sep');
  assert.equal(countryPackPairStart.can_mark_submitted, true);
  assert.equal(countryPackPairStart.submitted, false);
  assert.equal(buildReportingCellPresentation(countryPackPairStart, TODAY).filing_detail?.can_report, true);

  const filedPairStart = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2026-10',
    vatFrequency: 'bi_monthly',
    facts: [
      {
        obligation_id: 'ob-empty-pair',
        obligation_type: 'vat_report',
        period_key: '2026-09-10',
        status: 'waiting_client_response',
        due_date: '2026-11-19',
        last_reported_at: null,
      },
      {
        obligation_id: 'ob-filed-sep',
        obligation_type: 'vat_report',
        period_key: '2026-09',
        status: 'reported',
        due_date: '2026-11-19',
        last_reported_at: '2026-11-02T08:00:00.000Z',
      },
    ],
    calendarDueDate: '2026-11-19',
  });
  assert.equal(filedPairStart.obligation_id, 'ob-filed-sep');
  assert.equal(filedPairStart.submitted, true);
  assert.equal(filedPairStart.can_mark_submitted, false);
  assert.equal(buildReportingCellPresentation(filedPairStart, TODAY).filing_detail?.chrome, 'filed_unpaid');

  const paid = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2026-08',
    vatFrequency: 'bi_monthly',
    facts: [
      {
        obligation_id: 'ob-jul',
        obligation_type: 'vat_report',
        period_key: '2026-07',
        status: 'reported_and_paid',
        due_date: '2026-09-15',
        last_reported_at: '2026-09-10T08:00:00.000Z',
      },
    ],
    calendarDueDate: '2026-09-15',
    paymentClassification: 'paid_in_full',
  });
  assert.equal(paid.obligation_id, 'ob-jul');
  assert.equal(paid.submitted, true);
  assert.equal(buildReportingCellPresentation(paid, TODAY).filing_detail?.chrome, 'filed_paid');

  const monthlySeptember = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2026-09',
    vatFrequency: 'monthly',
    facts: [
      {
        obligation_id: 'ob-test4-sep',
        obligation_type: 'vat_report',
        period_key: '2026-09',
        status: 'waiting_client_response',
        due_date: '2026-10-19',
        last_reported_at: null,
      },
    ],
    calendarDueDate: '2026-10-19',
  });
  assert.equal(monthlySeptember.obligation_id, 'ob-test4-sep');
  assert.equal(monthlySeptember.can_mark_submitted, true);
  assert.equal(buildReportingCellPresentation(monthlySeptember, TODAY).filing_detail?.can_report, true);

  const missingCurrent = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2026-10',
    vatFrequency: 'monthly',
    facts: [],
    calendarDueDate: '2026-11-16',
  });
  assert.equal(missingCurrent.obligation_id, null);
  assert.equal(missingCurrent.can_mark_submitted, false);
  assert.equal(missingCurrent.canonical_id, 'vat_report::2026-10');

  assert.deepEqual(
    vatReportingCanonicalAliases({
      canonicalId: 'vat_report::2026-09-10',
      vatFrequency: 'bi_monthly',
      operationalPeriodKey: '2026-10',
      obligationPeriodKey: '2026-09',
    }).sort(),
    ['vat_report::2026-09', 'vat_report::2026-09-10', 'vat_report::2026-10'].sort(),
  );

  assert.equal(obligationFactIsActive(undefined), true);
  assert.equal(obligationFactIsActive(null), true);
  assert.equal(obligationFactIsActive(false), false);

  const inactiveHistory = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2026-10',
    vatFrequency: 'bi_monthly',
    facts: [
      {
        obligation_id: 'ob-inactive-filed',
        obligation_type: 'vat_report',
        period_key: '2026-09',
        status: 'reported',
        due_date: '2026-11-19',
        last_reported_at: '2026-11-02T08:00:00.000Z',
        is_active: false,
      },
      {
        obligation_id: 'ob-active-empty',
        obligation_type: 'vat_report',
        period_key: '2026-09-10',
        status: 'waiting_client_response',
        due_date: '2026-11-19',
        last_reported_at: null,
        is_active: true,
      },
    ],
    calendarDueDate: '2026-11-19',
    paymentClassification: 'paid_in_full',
  });
  assert.equal(inactiveHistory.obligation_id, 'ob-inactive-filed');
  assert.equal(inactiveHistory.submitted, true);
  assert.equal(inactiveHistory.can_mark_submitted, false);
  assert.equal(inactiveHistory.can_mark_not_submitted, false);
  assert.equal(buildReportingCellPresentation(inactiveHistory, TODAY).filing_detail?.chrome, 'filed_paid');
  assert.equal(buildReportingCellPresentation(inactiveHistory, TODAY).filing_detail?.can_report, false);

  const inactiveOpen = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2026-10',
    vatFrequency: 'bi_monthly',
    facts: [
      {
        obligation_id: 'ob-inactive-open',
        obligation_type: 'vat_report',
        period_key: '2026-09',
        status: 'ready_to_report',
        due_date: '2026-11-19',
        last_reported_at: null,
        is_active: false,
      },
    ],
    calendarDueDate: '2026-11-19',
  });
  assert.equal(inactiveOpen.obligation_id, 'ob-inactive-open');
  assert.equal(inactiveOpen.submitted, false);
  assert.equal(inactiveOpen.can_mark_submitted, false);
  assert.equal(buildReportingCellPresentation(inactiveOpen, TODAY).filing_detail?.can_report, true);
  assert.equal(buildReportingCellPresentation(inactiveOpen, TODAY).filing_detail?.can_report_and_pay, true);

  assert.equal(
    pickVatObligationFactForFrequency(
      [
        {
          obligation_id: 'ob-inactive-open',
          obligation_type: 'vat_report',
          period_key: '2026-09',
          status: 'ready_to_report',
          is_active: false,
        },
        {
          obligation_id: 'ob-active-pair',
          obligation_type: 'vat_report',
          period_key: '2026-09-10',
          status: 'waiting_client_response',
          is_active: true,
        },
      ],
      '2026-10',
      'bi_monthly',
    )?.obligation_id,
    'ob-active-pair',
  );
});

function vatFact(
  obligation_id: string,
  period_key: string,
  status = 'missing_data',
): ClientOperationsReportingFilingFact {
  return {
    obligation_id,
    obligation_type: 'vat_report',
    period_key,
    status,
    due_date: '2026-11-16',
    last_reported_at: null,
    is_active: true,
  };
}

test('monthly unfiled 08.26 does not block 09.26 or 10.26 can_report', () => {
  const augustUnfiled = vatFact('ob-aug', '2026-08');
  const septemberReady = vatFact('ob-sep', '2026-09', 'ready_to_report');
  const octoberReady = vatFact('ob-oct', '2026-10', 'ready_to_report');
  const sep = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2026-09',
    vatFrequency: 'monthly',
    facts: [augustUnfiled, septemberReady, octoberReady],
    calendarDueDate: '2026-10-19',
  });
  const oct = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2026-10',
    vatFrequency: 'monthly',
    facts: [augustUnfiled, septemberReady, octoberReady],
    calendarDueDate: '2026-11-16',
  });
  assert.equal(sep.obligation_id, 'ob-sep');
  assert.equal(sep.can_mark_submitted, true);
  assert.equal(oct.obligation_id, 'ob-oct');
  assert.equal(oct.can_mark_submitted, true);
  assert.equal(buildReportingRowPresentation([sep], OCT_TODAY).cells.vat?.filing_detail?.can_report, true);
  assert.equal(buildReportingRowPresentation([oct], OCT_TODAY).cells.vat?.filing_detail?.can_report, true);
});

test('monthly unfiled 09.26 does not block 10.26 can_report', () => {
  const septemberUnfiled = vatFact('ob-sep', '2026-09');
  const octoberReady = vatFact('ob-oct', '2026-10', 'ready_to_report');
  const oct = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2026-10',
    vatFrequency: 'monthly',
    facts: [septemberUnfiled, octoberReady],
    calendarDueDate: '2026-11-16',
  });
  assert.equal(oct.obligation_id, 'ob-oct');
  assert.equal(oct.can_mark_submitted, true);
  assert.equal(pickObligationForKind([septemberUnfiled], 'vat', '2026-10', 'monthly'), null);
});

test('bimonthly unfiled 07–08 does not block 09–10 can_report', () => {
  const julAugUnfiled = vatFact('ob-jul-aug', '2026-07-08');
  const sepOctReady = vatFact('ob-sep-oct', '2026-09-10', 'ready_to_report');
  const tab10 = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2026-10',
    vatFrequency: 'bi_monthly',
    facts: [julAugUnfiled, sepOctReady],
    calendarDueDate: '2026-11-16',
  });
  assert.equal(tab10.obligation_id, 'ob-sep-oct');
  assert.equal(tab10.can_mark_submitted, true);
  assert.equal(pickObligationForKind([julAugUnfiled], 'vat', '2026-10', 'bi_monthly'), null);
  assert.equal(
    vatFilingPeriodIdentityForOperationalPeriod({
      vat_frequency: 'bi_monthly',
      operational_period_key: '2026-08',
    })?.period_key,
    '2026-07-08',
  );
});

test('historical unfiled monthly 08.26 stays independently fileable after 10.26 exists', () => {
  const augustUnfiled = vatFact('ob-aug', '2026-08', 'ready_to_report');
  const octoberReady = vatFact('ob-oct', '2026-10', 'ready_to_report');
  const hist = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2026-08',
    vatFrequency: 'monthly',
    facts: [augustUnfiled, octoberReady],
    calendarDueDate: '2026-09-15',
  });
  assert.equal(hist.obligation_id, 'ob-aug');
  assert.equal(hist.can_mark_submitted, true);
  assert.equal(buildReportingRowPresentation([hist], OCT_TODAY).cells.vat?.filing_detail?.can_report, true);
});

test('applicable income-tax advance tab with no obligation stays טרם הוגש and can report independently', () => {
  const missing = buildReportingCellInputFromFacts({
    kind: 'income_tax_advance',
    applicable: true,
    operationalPeriodKey: '2026-09',
    facts: [],
    calendarDueDate: null,
  });
  assert.equal(missing.obligation_id, null);
  assert.equal(missing.can_mark_submitted, false);
  assert.equal(missing.submitted, false);
  const row = buildReportingRowPresentation([missing], OCT_TODAY);
  assert.equal(row.cells.income_tax_advance?.filing_detail?.openable, true);
  assert.equal(row.cells.income_tax_advance?.filing_detail?.can_report, true);
  assert.equal(row.cells.income_tax_advance?.filing_detail?.can_report_and_pay, true);
  assert.equal(row.cells.income_tax_advance?.filing_detail?.filing_status_key, 'clientOperations.registry.reporting.cell.open');
  const payroll = buildReportingCellPresentation(
    buildReportingCellInputFromFacts({
      kind: 'payroll',
      applicable: true,
      operationalPeriodKey: '2026-09',
      facts: [],
      calendarDueDate: null,
    }),
    OCT_TODAY,
  );
  assert.equal(payroll.overlay_visible, false);
  assert.equal(payroll.filing_detail, null);
});

test('applicable VAT tab with no obligation stays טרם הוגש and can report independently', () => {
  const missing = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2026-09',
    vatFrequency: 'monthly',
    facts: [],
    calendarDueDate: '2026-10-19',
  });
  assert.equal(missing.obligation_id, null);
  assert.equal(missing.can_mark_submitted, false);
  assert.equal(missing.submitted, false);
  const row = buildReportingRowPresentation([missing], OCT_TODAY);
  assert.equal(row.cells.vat?.filing_detail?.openable, true);
  assert.equal(row.cells.vat?.filing_detail?.can_report, true);
  assert.equal(row.cells.vat?.filing_detail?.can_report_and_pay, true);
  assert.equal(row.cells.vat?.filing_detail?.filing_status_key, 'clientOperations.registry.reporting.cell.open');
  assert.equal(
    vatSelectedPeriodCanReportWithoutObligation({
      applicable: true,
      submitted: false,
      obligation_id: null,
    }),
    true,
  );
  assert.equal(
    vatSelectedPeriodCanReportWithoutObligation({
      applicable: true,
      submitted: false,
      obligation_id: 'ob-inactive',
    }),
    false,
  );
  assert.equal(
    vatSelectedPeriodCanReport({
      applicable: true,
      submitted: false,
      obligation_id: 'ob-inactive',
      status: 'ready_to_report',
    }),
    true,
  );
});

test('missed monthly 08.26 with no obligation is independently reportable after 10.26 exists', () => {
  const octoberReady = vatFact('ob-oct', '2026-10', 'ready_to_report');
  const hist = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2026-08',
    vatFrequency: 'monthly',
    facts: [octoberReady],
    calendarDueDate: '2026-09-15',
  });
  assert.equal(hist.obligation_id, null);
  assert.equal(hist.can_mark_submitted, false);
  const row = buildReportingRowPresentation([hist], OCT_TODAY);
  assert.equal(row.cells.vat?.filing_detail?.can_report, true);
  assert.equal(row.cells.vat?.filing_detail?.can_report_and_pay, true);
});

test('missed bimonthly 08.26 with no obligation is independently reportable', () => {
  const laterPair = vatFact('ob-sep-oct', '2026-09-10', 'ready_to_report');
  const hist = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2026-08',
    vatFrequency: 'bi_monthly',
    facts: [laterPair],
    calendarDueDate: '2026-09-15',
  });
  assert.equal(hist.obligation_id, null);
  assert.equal(hist.can_mark_submitted, false);
  const row = buildReportingRowPresentation([hist], OCT_TODAY);
  assert.equal(row.cells.vat?.filing_detail?.can_report, true);
  assert.equal(row.cells.vat?.filing_detail?.can_report_and_pay, true);
});

test('missing calendar due date is not overdue and does not block report', () => {
  const missingDue = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2026-08',
    vatFrequency: 'monthly',
    facts: [],
    calendarDueDate: null,
  });
  assert.equal(missingDue.due_date, null);
  assert.equal(missingDue.obligation_id, null);
  const row = buildReportingRowPresentation([missingDue], OCT_TODAY);
  assert.equal(isAuthoritativeLegalOverdue(null, OCT_TODAY), false);
  assert.equal(row.cells.vat?.overdue, false);
  assert.equal(row.cells.vat?.filing_detail?.can_report, true);
  assert.equal(row.cells.vat?.filing_detail?.can_report_and_pay, true);
});

test('inactive unfiled historical VAT is reportable; submitted/paid/N/A stay preserved', () => {
  const inactive = buildReportingCellInputFromFacts({
    kind: 'vat',
    applicable: true,
    operationalPeriodKey: '2026-08',
    vatFrequency: 'monthly',
    facts: [
      {
        obligation_id: 'ob-inactive-aug',
        obligation_type: 'vat_report',
        period_key: '2026-08',
        status: 'ready_to_report',
        due_date: '2026-09-15',
        last_reported_at: null,
        is_active: false,
      },
    ],
    calendarDueDate: '2026-09-15',
  });
  assert.equal(inactive.obligation_id, 'ob-inactive-aug');
  assert.equal(inactive.can_mark_submitted, false);
  const row = buildReportingRowPresentation([inactive], OCT_TODAY);
  assert.equal(row.cells.vat?.filing_detail?.can_report, true);
  assert.equal(row.cells.vat?.filing_detail?.can_report_and_pay, true);
  assert.equal(
    vatSelectedPeriodCanReport({
      applicable: true,
      submitted: true,
      obligation_id: 'ob-filed',
      status: 'reported',
    }),
    false,
  );
  assert.equal(
    vatSelectedPeriodCanReport({
      applicable: true,
      submitted: false,
      obligation_id: 'ob-na',
      status: 'not_relevant',
    }),
    false,
  );
});

function niDedCell(input: {
  period: string;
  today: string;
  reported_102?: boolean;
  reported_100?: boolean;
  applicable?: boolean;
}): ReturnType<typeof buildReportingCellPresentation> {
  const applicable = input.applicable !== false;
  return buildReportingCellPresentation(
    buildReportingCellInputFromFacts({
      kind: 'national_insurance_deductions',
      applicable,
      submittedOverride: nationalInsuranceDeductionsPeriodicSubmitted({
        reported_102: input.reported_102 ?? false,
        reported_100: input.reported_100 ?? false,
      }),
      operationalPeriodKey: input.period,
      facts: [],
      calendarDueDate: applicable ? nationalInsuranceDeductionsPeriodicDueDate(input.period) : null,
    }),
    input.today,
  );
}

test('locked invariants: VAT windows, unknown deadline, ITD warning, NI 126, payroll, עצמאי', () => {
  assert.equal(CLIENT_OPERATIONS_REPORTING_WARNING_DAYS, 4);
  assert.equal(resolveReportingCellTone({ applicable: true, submitted: false, due_date: '2026-11-20', today: TODAY }), 'neutral_open');
  assert.equal(resolveReportingCellTone({ applicable: true, submitted: false, due_date: '2026-11-19', today: TODAY }), 'warning');
  assert.equal(resolveReportingCellTone({ applicable: true, submitted: false, due_date: '2026-11-16', today: TODAY }), 'urgent');
  assert.equal(resolveReportingCellTone({ applicable: true, submitted: false, due_date: TODAY, today: TODAY }), 'urgent');
  assert.equal(resolveReportingCellTone({ applicable: true, submitted: false, due_date: '2026-11-14', today: TODAY }), 'overdue');
  assert.equal(resolveReportingCellTone({ applicable: true, submitted: false, due_date: null, today: TODAY }), 'unknown');
  assert.equal(isAuthoritativeLegalOverdue(null, TODAY), false);
  assert.equal(reportingKindAffectsRowTone('payroll'), false);
  assert.equal(reportingKindIsInformational('national_insurance'), true);
  assert.equal(reportingKindIsInformational('payroll'), true);
  assert.equal(reportingKindAffectsFilingKpi('payroll'), false);
  assert.equal(nationalInsuranceDeductionsPeriodicSubmitted({ reported_102: false, reported_100: false }), false);
  const itdEve = buildReportingCellPresentation(
    buildReportingCellInputFromFacts({
      kind: 'income_tax_deductions',
      applicable: true,
      submittedOverride: false,
      operationalPeriodKey: '2026-11',
      facts: [],
      calendarDueDate: '2026-12-15',
    }),
    '2026-12-14',
  );
  assert.equal(itdEve.tone, 'urgent');
  assert.equal(itdEve.overdue, false);
});

test('NI 100/102 due is the 15th of the month after the selected tab, not Date.now() or Reporting Calendar', () => {
  assert.equal(NATIONAL_INSURANCE_DEDUCTIONS_PERIODIC_DUE_DAY, 15);
  assert.equal(nationalInsuranceDeductionsPeriodicDueDate('2026-10'), '2026-11-15');
  assert.equal(nationalInsuranceDeductionsPeriodicDueDate('2026-11'), '2026-12-15');
  assert.equal(nationalInsuranceDeductionsPeriodicDueDate('2026-12'), '2027-01-15');
  assert.equal(nationalInsuranceDeductionsPeriodicDueDate('2027-01'), '2027-02-15');
  assert.equal(nationalInsuranceDeductionsPeriodicDueDate('not-a-period'), null);
  const dir = dirname(fileURLToPath(import.meta.url));
  const dashboardService = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-reporting-dashboard.service.ts'),
    'utf8',
  );
  const calendarResolver = readFileSync(
    join(dir, '../../src/domains/country-pack/reporting-calendar-resolver.service.ts'),
    'utf8',
  );
  const tasksCore = readFileSync(
    join(dir, '../../src/domains/client-operations/client-obligations-tasks-core.service.ts'),
    'utf8',
  );
  assert.match(dashboardService, /nationalInsuranceDeductionsPeriodicDueDate/);
  assert.doesNotMatch(dashboardService, /resolveNationalInsuranceDeductionsDueDate/);
  assert.match(calendarResolver, /national_insurance_not_in_tax_authority_calendar/);
  assert.match(tasksCore, /doneDay <= 15/);
});

test('14.12 tab 11.26 empty 100/102 does not add a colour warning; 15.12 paints the row red', () => {
  const empty11 = buildReportingRowPresentation(
    [
      buildReportingCellInputFromFacts({
        kind: 'national_insurance_deductions',
        applicable: true,
        submittedOverride: false,
        operationalPeriodKey: '2026-11',
        facts: [],
        calendarDueDate: nationalInsuranceDeductionsPeriodicDueDate('2026-11'),
      }),
    ],
    '2026-12-11',
  );
  assert.equal(empty11.cells.national_insurance_deductions?.tone, 'unknown');
  assert.equal(empty11.row_tone, 'neutral');
  const empty14 = buildReportingRowPresentation(
    [
      buildReportingCellInputFromFacts({
        kind: 'national_insurance_deductions',
        applicable: true,
        submittedOverride: false,
        operationalPeriodKey: '2026-11',
        facts: [],
        calendarDueDate: nationalInsuranceDeductionsPeriodicDueDate('2026-11'),
      }),
    ],
    '2026-12-14',
  );
  assert.equal(empty14.cells.national_insurance_deductions?.tone, 'unknown');
  assert.equal(empty14.cells.national_insurance_deductions?.overdue, false);
  assert.equal(empty14.row_tone, 'neutral');
  const empty15 = buildReportingRowPresentation(
    [
      buildReportingCellInputFromFacts({
        kind: 'national_insurance_deductions',
        applicable: true,
        submittedOverride: false,
        operationalPeriodKey: '2026-11',
        facts: [],
        calendarDueDate: nationalInsuranceDeductionsPeriodicDueDate('2026-11'),
      }),
    ],
    '2026-12-15',
  );
  assert.equal(empty15.cells.national_insurance_deductions?.tone, 'overdue');
  assert.equal(empty15.row_tone, 'overdue');
  const only100 = niDedCell({ period: '2026-11', today: '2026-12-15', reported_100: true, reported_102: false });
  const only102 = niDedCell({ period: '2026-11', today: '2026-12-15', reported_100: false, reported_102: true });
  assert.equal(only100.tone, 'overdue');
  assert.equal(only102.tone, 'overdue');
  assert.equal(
    buildReportingRowPresentation(
      [
        buildReportingCellInputFromFacts({
          kind: 'national_insurance_deductions',
          applicable: true,
          submittedOverride: nationalInsuranceDeductionsPeriodicSubmitted({
            reported_102: false,
            reported_100: true,
          }),
          operationalPeriodKey: '2026-11',
          facts: [],
          calendarDueDate: nationalInsuranceDeductionsPeriodicDueDate('2026-11'),
        }),
      ],
      '2026-12-15',
    ).row_tone,
    'overdue',
  );
  assert.equal(
    buildReportingRowPresentation(
      [
        buildReportingCellInputFromFacts({
          kind: 'national_insurance_deductions',
          applicable: true,
          submittedOverride: nationalInsuranceDeductionsPeriodicSubmitted({
            reported_102: true,
            reported_100: false,
          }),
          operationalPeriodKey: '2026-11',
          facts: [],
          calendarDueDate: nationalInsuranceDeductionsPeriodicDueDate('2026-11'),
        }),
      ],
      '2026-12-15',
    ).row_tone,
    'overdue',
  );
});

test('both 100/102 marked: NI red cause clears; complete sinks; other overdue stays red', () => {
  const vatPaid = cell({
    kind: 'vat',
    submitted: true,
    payment_classification: 'paid_in_full',
  });
  const niClosed = buildReportingCellInputFromFacts({
    kind: 'national_insurance_deductions',
    applicable: true,
    submittedOverride: true,
    operationalPeriodKey: '2026-11',
    facts: [],
    calendarDueDate: nationalInsuranceDeductionsPeriodicDueDate('2026-11'),
  });
  const complete = buildReportingRowPresentation([vatPaid, niClosed], '2026-12-15');
  assert.equal(complete.cells.national_insurance_deductions?.tone, 'submitted');
  assert.equal(complete.row_tone, 'complete');
  const vatOverdue = cell({
    kind: 'vat',
    submitted: false,
    due_date: '2026-11-16',
  });
  const stillRed = buildReportingRowPresentation([vatOverdue, niClosed], '2026-12-15');
  assert.equal(stillRed.row_tone, 'overdue');
  const niOpen = buildReportingCellInputFromFacts({
    kind: 'national_insurance_deductions',
    applicable: true,
    submittedOverride: false,
    operationalPeriodKey: '2026-11',
    facts: [],
    calendarDueDate: nationalInsuranceDeductionsPeriodicDueDate('2026-11'),
  });
  const vatDoneNiOpen = buildReportingRowPresentation([vatPaid, niOpen], '2026-12-15');
  assert.equal(vatDoneNiOpen.cells.vat?.filing_detail?.chrome, 'filed_paid');
  assert.equal(vatDoneNiOpen.row_tone, 'overdue');
  const overdueRow = { client_id: 'overdue', client_name: 'א', reporting: vatDoneNiOpen };
  const completeRow = { client_id: 'done', client_name: 'ב', reporting: complete };
  const ordered = [completeRow, overdueRow].sort(compareReportingPriorityRows);
  assert.deepEqual(
    ordered.map((r) => r.client_id),
    ['overdue', 'done'],
  );
});

test('tab 12.26 is not red before 15.01; year rollover and tab independence hold', () => {
  const decBefore = buildReportingRowPresentation(
    [
      buildReportingCellInputFromFacts({
        kind: 'national_insurance_deductions',
        applicable: true,
        submittedOverride: false,
        operationalPeriodKey: '2026-12',
        facts: [],
        calendarDueDate: nationalInsuranceDeductionsPeriodicDueDate('2026-12'),
      }),
    ],
    '2026-12-22',
  );
  assert.equal(decBefore.row_tone, 'neutral');
  const decOnDue = buildReportingRowPresentation(
    [
      buildReportingCellInputFromFacts({
        kind: 'national_insurance_deductions',
        applicable: true,
        submittedOverride: false,
        operationalPeriodKey: '2026-12',
        facts: [],
        calendarDueDate: nationalInsuranceDeductionsPeriodicDueDate('2026-12'),
      }),
    ],
    '2027-01-15',
  );
  assert.equal(decOnDue.row_tone, 'overdue');
  const novOnDec15 = buildReportingRowPresentation(
    [
      buildReportingCellInputFromFacts({
        kind: 'national_insurance_deductions',
        applicable: true,
        submittedOverride: false,
        operationalPeriodKey: '2026-11',
        facts: [],
        calendarDueDate: nationalInsuranceDeductionsPeriodicDueDate('2026-11'),
      }),
    ],
    '2026-12-15',
  );
  const octOnDec15 = buildReportingRowPresentation(
    [
      buildReportingCellInputFromFacts({
        kind: 'national_insurance_deductions',
        applicable: true,
        submittedOverride: false,
        operationalPeriodKey: '2026-10',
        facts: [],
        calendarDueDate: nationalInsuranceDeductionsPeriodicDueDate('2026-10'),
      }),
    ],
    '2026-12-15',
  );
  assert.equal(novOnDec15.row_tone, 'overdue');
  assert.equal(octOnDec15.row_tone, 'overdue');
  assert.equal(decBefore.row_tone, 'neutral');
  const octClosed = buildReportingRowPresentation(
    [
      buildReportingCellInputFromFacts({
        kind: 'national_insurance_deductions',
        applicable: true,
        submittedOverride: true,
        operationalPeriodKey: '2026-10',
        facts: [],
        calendarDueDate: nationalInsuranceDeductionsPeriodicDueDate('2026-10'),
      }),
    ],
    '2026-12-15',
  );
  assert.equal(octClosed.row_tone, 'complete');
  assert.equal(novOnDec15.row_tone, 'overdue');
});

test('closed client and inapplicable 100/102 do not take the new NI red rule', () => {
  const open = buildReportingRowPresentation(
    [
      buildReportingCellInputFromFacts({
        kind: 'national_insurance_deductions',
        applicable: true,
        submittedOverride: false,
        operationalPeriodKey: '2026-11',
        facts: [],
        calendarDueDate: nationalInsuranceDeductionsPeriodicDueDate('2026-11'),
      }),
    ],
    '2026-12-15',
  );
  const closed = applyOfficeInactiveReportingPresentation(open, true);
  assert.equal(closed.row_tone, 'none');
  assert.equal(closed.open_overdue_count, 0);
  const na = niDedCell({ period: '2026-11', today: '2026-12-15', applicable: false });
  assert.equal(na.tone, 'not_applicable');
  assert.equal(buildReportingRowPresentation([na], '2026-12-15').row_tone, 'none');
});

test('unclosed 11.26 100/102 keep selected-tab red and feed existing previous-period debt', () => {
  const nov = buildReportingRowPresentation(
    [
      buildReportingCellInputFromFacts({
        kind: 'national_insurance_deductions',
        applicable: true,
        submittedOverride: false,
        operationalPeriodKey: '2026-11',
        facts: [],
        calendarDueDate: nationalInsuranceDeductionsPeriodicDueDate('2026-11'),
      }),
    ],
    '2026-12-16',
  );
  assert.equal(nov.row_tone, 'overdue');
  const previous = buildPreviousIncompletePeriods({
    selected_period_key: '2026-12',
    facts: [
      {
        period_key: '2026-11',
        navigate_period_key: '2026-11',
        kind: 'month',
        applicable_incomplete: true,
        overdue: isAuthoritativeLegalOverdue(nationalInsuranceDeductionsPeriodicDueDate('2026-11'), '2026-12-16'),
      },
      {
        period_key: '2026-10',
        navigate_period_key: '2026-10',
        kind: 'month',
        applicable_incomplete: true,
        overdue: isAuthoritativeLegalOverdue(nationalInsuranceDeductionsPeriodicDueDate('2026-10'), '2026-12-16'),
      },
    ],
  });
  assert.equal(previous.incomplete_count, 2);
  assert.equal(previous.overdue_count, 2);
  const onDueDay = isAuthoritativeLegalOverdue(nationalInsuranceDeductionsPeriodicDueDate('2026-11'), '2026-12-15');
  assert.equal(onDueDay, false);
  const settled = buildPreviousIncompletePeriods({
    selected_period_key: '2026-12',
    facts: [
      {
        period_key: '2026-11',
        navigate_period_key: '2026-11',
        kind: 'month',
        applicable_incomplete: false,
        overdue: false,
      },
    ],
  });
  assert.equal(settled.incomplete_count, 0);
  assert.equal(settled.overdue_count, 0);
});

test('דיווח filter uses reporting applicable/submitted counts, not row_tone or due dates', () => {
  const allDone = buildReportingRowPresentation(
    [
      cell({ kind: 'vat', submitted: true, payment_classification: 'paid_in_full' }),
      cell({ kind: 'income_tax_advance', submitted: true, payment_classification: 'paid_in_full' }),
    ],
    TODAY,
  );
  assert.equal(operationalReportingFilterFacetFromReporting(allDone).status, 'reported');
  assert.equal(allDone.row_tone, 'complete');

  const oneOpen = buildReportingRowPresentation(
    [
      cell({ kind: 'vat', submitted: true, payment_classification: 'paid_in_full' }),
      cell({ kind: 'income_tax_advance', submitted: false }),
    ],
    TODAY,
  );
  assert.equal(operationalReportingFilterFacetFromReporting(oneOpen).status, 'not_reported');

  const severalOpen = buildReportingRowPresentation(
    [
      cell({ kind: 'vat', submitted: false }),
      cell({ kind: 'income_tax_advance', submitted: false }),
      cell({ kind: 'income_tax_deductions', submitted: false, due_date: '2026-11-16' }),
    ],
    TODAY,
  );
  assert.equal(operationalReportingFilterFacetFromReporting(severalOpen).status, 'not_reported');

  const noneApplicable = buildReportingRowPresentation(
    [
      cell({ kind: 'payroll', submitted: false }),
      cell({ kind: 'national_insurance', submitted: false }),
      cell({ kind: 'vat', applicable: false, submitted: false }),
    ],
    TODAY,
  );
  assert.equal(noneApplicable.applicable_count, 0);
  assert.equal(operationalReportingFilterFacetFromReporting(noneApplicable).status, 'not_applicable');
  assert.deepEqual(operationalReportingFilterFacetFromReporting(noneApplicable).participating_columns, []);

  const filedUnpaid = buildReportingRowPresentation(
    [cell({ kind: 'vat', submitted: true, payment_classification: 'outstanding' })],
    TODAY,
  );
  assert.equal(filedUnpaid.row_tone, 'payment_outstanding');
  assert.equal(operationalReportingFilterFacetFromReporting(filedUnpaid).status, 'reported');

  const beforeDue = buildReportingRowPresentation(
    [cell({ kind: 'vat', submitted: false, due_date: '2026-11-20' })],
    TODAY,
  );
  assert.equal(beforeDue.row_tone, 'neutral');
  assert.equal(operationalReportingFilterFacetFromReporting(beforeDue).status, 'not_reported');
});

test('דיווח filter follows 100/102 monthly completion and ignores the 15th colour window', () => {
  const unmarked14 = buildReportingRowPresentation(
    [
      buildReportingCellInputFromFacts({
        kind: 'national_insurance_deductions',
        applicable: true,
        submittedOverride: false,
        operationalPeriodKey: '2026-11',
        facts: [],
        calendarDueDate: nationalInsuranceDeductionsPeriodicDueDate('2026-11'),
      }),
    ],
    '2026-12-14',
  );
  assert.equal(unmarked14.row_tone, 'neutral');
  assert.equal(operationalReportingFilterFacetFromReporting(unmarked14).status, 'not_reported');

  const unmarked15 = buildReportingRowPresentation(
    [
      buildReportingCellInputFromFacts({
        kind: 'national_insurance_deductions',
        applicable: true,
        submittedOverride: false,
        operationalPeriodKey: '2026-11',
        facts: [],
        calendarDueDate: nationalInsuranceDeductionsPeriodicDueDate('2026-11'),
      }),
    ],
    '2026-12-15',
  );
  assert.equal(unmarked15.row_tone, 'overdue');
  assert.equal(operationalReportingFilterFacetFromReporting(unmarked15).status, 'not_reported');

  const only100 = buildReportingRowPresentation(
    [
      buildReportingCellInputFromFacts({
        kind: 'national_insurance_deductions',
        applicable: true,
        submittedOverride: nationalInsuranceDeductionsPeriodicSubmitted({
          reported_102: false,
          reported_100: true,
        }),
        operationalPeriodKey: '2026-11',
        facts: [],
        calendarDueDate: nationalInsuranceDeductionsPeriodicDueDate('2026-11'),
      }),
    ],
    '2026-12-14',
  );
  assert.equal(operationalReportingFilterFacetFromReporting(only100).status, 'not_reported');

  const bothMarked = buildReportingRowPresentation(
    [
      buildReportingCellInputFromFacts({
        kind: 'national_insurance_deductions',
        applicable: true,
        submittedOverride: nationalInsuranceDeductionsPeriodicSubmitted({
          reported_102: true,
          reported_100: true,
        }),
        operationalPeriodKey: '2026-11',
        facts: [],
        calendarDueDate: nationalInsuranceDeductionsPeriodicDueDate('2026-11'),
      }),
    ],
    '2026-12-15',
  );
  assert.equal(operationalReportingFilterFacetFromReporting(bothMarked).status, 'reported');

  const inapplicableNi = buildReportingRowPresentation(
    [
      buildReportingCellInputFromFacts({
        kind: 'national_insurance_deductions',
        applicable: false,
        submittedOverride: false,
        operationalPeriodKey: '2026-11',
        facts: [],
        calendarDueDate: null,
      }),
    ],
    '2026-12-15',
  );
  assert.equal(operationalReportingFilterFacetFromReporting(inapplicableNi).status, 'not_applicable');
});

test('דיווח filter is selected-tab only: bimonthly gaps, tab independence, previous-period debts ignored', () => {
  const bimonthlyOdd = buildReportingRowPresentation(
    [
      buildReportingCellInputFromFacts({
        kind: 'vat',
        applicable: false,
        operationalPeriodKey: '2026-09',
        vatFrequency: 'bi_monthly',
        facts: [],
        calendarDueDate: null,
      }),
    ],
    TODAY,
  );
  assert.equal(operationalReportingFilterFacetFromReporting(bimonthlyOdd).status, 'not_applicable');

  const bimonthlyEvenOpen = buildReportingRowPresentation(
    [
      buildReportingCellInputFromFacts({
        kind: 'vat',
        applicable: true,
        submittedOverride: false,
        operationalPeriodKey: '2026-10',
        vatFrequency: 'bi_monthly',
        facts: [],
        calendarDueDate: '2026-11-16',
      }),
    ],
    TODAY,
  );
  assert.equal(operationalReportingFilterFacetFromReporting(bimonthlyEvenOpen).status, 'not_reported');

  const bimonthlyEvenFiled = buildReportingRowPresentation(
    [
      buildReportingCellInputFromFacts({
        kind: 'vat',
        applicable: true,
        submittedOverride: true,
        paymentClassification: 'paid_in_full',
        operationalPeriodKey: '2026-10',
        vatFrequency: 'bi_monthly',
        facts: [],
        calendarDueDate: '2026-11-16',
      }),
    ],
    TODAY,
  );
  assert.equal(operationalReportingFilterFacetFromReporting(bimonthlyEvenFiled).status, 'reported');

  const tab10 = buildReportingRowPresentation(
    [cell({ kind: 'vat', submitted: true, payment_classification: 'paid_in_full', canonical_id: 'vat::2026-10' })],
    TODAY,
  );
  const tab11 = buildReportingRowPresentation(
    [cell({ kind: 'vat', submitted: false, canonical_id: 'vat::2026-11' })],
    TODAY,
  );
  assert.equal(operationalReportingFilterFacetFromReporting(tab10).status, 'reported');
  assert.equal(operationalReportingFilterFacetFromReporting(tab11).status, 'not_reported');

  const currentFiled = buildReportingRowPresentation(
    [cell({ kind: 'vat', submitted: true, payment_classification: 'paid_in_full' })],
    TODAY,
  );
  const previous = buildPreviousIncompletePeriods({
    selected_period_key: '2026-12',
    facts: [
      {
        period_key: '2026-11',
        navigate_period_key: '2026-11',
        kind: 'month',
        applicable_incomplete: true,
        overdue: true,
      },
    ],
  });
  assert.equal(previous.incomplete_count, 1);
  assert.equal(operationalReportingFilterFacetFromReporting(currentFiled).status, 'reported');
});

test('דיווח filter attach overwrites paint-token facets from reporting facts', () => {
  const dir = dirname(fileURLToPath(import.meta.url));
  const dashboardService = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-reporting-dashboard.service.ts'),
    'utf8',
  );
  const filterPure = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-registry-filters.pure.ts'),
    'utf8',
  );
  const dashboardPure = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-reporting-dashboard.pure.ts'),
    'utf8',
  );
  const facetFn = dashboardPure.slice(
    dashboardPure.indexOf('export function operationalReportingFilterFacetFromReporting'),
    dashboardPure.indexOf('export function applyOfficeInactiveReportingPresentation'),
  );
  assert.match(dashboardService, /operationalReportingFilterFacetFromReporting/);
  assert.match(dashboardService, /operational_reporting: operationalFacet\.status/);
  assert.match(filterPure, /operationalReportingFilterFacetFromReporting/);
  assert.match(facetFn, /applicable_count/);
  assert.match(facetFn, /submitted_count/);
  assert.doesNotMatch(facetFn, /row_tone/);
  assert.doesNotMatch(facetFn, /due_date/);
  assert.doesNotMatch(facetFn, /manual_cell_statuses/);
  assert.doesNotMatch(facetFn, /previousPeriod|previous_period/);
});


