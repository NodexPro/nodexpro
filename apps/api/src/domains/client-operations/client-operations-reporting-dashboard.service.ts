/**
 * Client Operations reporting dashboard — load existing filing facts + calendar due dates
 * and attach backend-owned presentation to registry rows.
 */

import { supabaseAdmin } from '../../db/client.js';
import { businessYmd } from '../../shared/business-time.js';
import { AppError } from '../../shared/errors.js';
import { resolveOrganizationActiveRuleset } from '../country-pack/organization-country.service.js';
import { resolveReportingDueDatesBatch } from '../country-pack/reporting-calendar-resolver.service.js';
import { REPORTING_OBLIGATION_KEYS } from '../country-pack/reporting-calendar.pure.js';
import { expandVatCalendarLookupPeriodKeys } from './client-operations-reporting-due.pure.js';
import {
  loadTaxObligationPaymentFactsForClients,
} from '../accounting-base/accounting-base-tax-obligation-payment.service.js';
import { evidenceForCanonical, type FilingEvidenceRow } from './client-operations-filing-evidence.pure.js';
import { reportingCanonicalAliasesForEvidence } from './client-operations-reporting-period-identity.pure.js';
import { canonicalVatFromBusinessType } from './vat-divuach.js';
import { isIncomeTaxAdvanceExternalHandling } from './client-operations-income-tax-advance-handling.pure.js';
import { officeResponsibleForReportingFamilyInPeriod } from './client-operations-office-responsibility.pure.js';
import {
  isOfficeWorkInactiveInOperationalPeriod,
  type OfficeInactivityInterval,
} from './client-operations-office-status.pure.js';
import {
  paymentClassificationIsOutstanding,
  type AccountingTaxObligationPaymentFact,
} from '../accounting-base/accounting-base-tax-obligation-payment.pure.js';
import {
  applyOfficeInactiveReportingPresentation,
  buildReportingCellInputFromFacts,
  buildReportingRowPresentation,
  buildPreviousIncompletePeriods,
  emptyReportingKpiClientFacts,
  buildSelfEmployedNiOperations,
  calendarDueMapKey,
  incomeTaxAdvancesCalendarKey,
  incomeTaxDeductionsCalendarKey,
  isFilingNotApplicableStatus,
  isFilingSubmittedStatus,
  obligationFactIsActive,
  previousPeriodReportingFamilyApplicable,
  isAuthoritativeLegalOverdue,
  lookupCalendarDueDate,
  resolvePreviousPeriodVatCalendarDue,
  resolveVatCalendarLookupPeriodKey,
  resolveVatCalendarObligationKey,
  pickVatObligationFactForFrequency,
  payrollWorkflowCountsAsSubmitted,
  nationalInsuranceDeductionsPeriodicDueDate,
  nationalInsuranceDeductionsPeriodicSubmitted,
  operationalReportingFilterFacetFromReporting,
  type ClientOperationsPreviousPeriodFact,
  type ClientOperationsReportingFilingFact,
  type ClientOperationsReportingPreviousPeriods,
  type ClientOperationsReportingRowPresentation,
  type ClientOperationsSelfEmployedNiOperations,
  type PaymentsOutstandingPeriodFact,
  type ReportingKpiClientFacts,
  type SelfEmployedNiMonthSettingInput,
} from './client-operations-reporting-dashboard.pure.js';
import type { PeriodApplicabilitySnapshotRow } from './client-operations-operational-period.service.js';
import {
  buildClientObligationsRegistryOrFilter,
  expandOperationalPeriodKeysForObligationLoad,
  shouldKeepObligationFactForRegistryDashboard,
} from './client-operations-registry-load.pure.js';
import { incomeTaxDeductionsObligationCoversOperationalPeriod } from './client-operations-income-tax-deductions-handling.pure.js';
import { deductionFileClosedForPeriod } from './client-operations-deduction-file-closure.pure.js';
import {
  shouldSkipVatOfficeWorkForHandling,
  type VatHandlingRevision,
} from './client-operations-vat-handling.pure.js';
import {
  CLIENT_OPERATIONS_OPERATIONAL_REPORTING_FILTER_COLUMN_KEYS,
  type ClientOperationsOperationalReportingFilterColumnKey,
  type ClientOperationsRegistryRowFilterFacets,
} from './client-operations-registry-filters.pure.js';

function assertQueryError(error: { message?: string } | null, description: string): void {
  if (error) throw new AppError(500, error.message || description, 'SUPABASE_ERROR');
}

export type ReportingDashboardTaxSettings = {
  vat_type: string | null;
  vat_due_type: string | null;
  vat_frequency: string | null;
  income_tax_advance_enabled: boolean;
  income_tax_advance_handling?: string | null;
  income_tax_deductions_handling?: string | null;
};

export type ReportingDashboardLoad = {
  factsByClient: Map<string, ClientOperationsReportingFilingFact[]>;
  paymentFactsByClient: Map<string, AccountingTaxObligationPaymentFact[]>;
  calendarDueByKey: Map<string, string>;
  previousSnapshots: Array<PeriodApplicabilitySnapshotRow & { operational_period_key: string }>;
  itdReportedByClientPeriod: Map<string, { reported: boolean; not_relevant: boolean }>;
  niDedByClientPeriod: Map<string, { reported_102: boolean; reported_100: boolean; not_relevant: boolean }>;
  today: string;
};

function clientPeriodKey(clientId: string, periodKey: string): string {
  return `${clientId}::${periodKey}`;
}

export type ReportingDashboardPreloadedFacts = {
  obligationRows?: Array<{
    id: string;
    client_id: string;
    obligation_type: string;
    period_key: string;
    status: string | null;
    due_date: string | null;
    last_reported_at: string | null;
    is_active: boolean | null;
  }>;
  previousSnapshots?: ReportingDashboardLoad['previousSnapshots'];
  itdRows?: Array<{ client_id: string; period_key: string; reported: boolean; not_relevant: boolean }>;
  niRows?: Array<{
    client_id: string;
    period_key: string;
    reported_102: boolean;
    reported_100: boolean;
    not_relevant: boolean;
  }>;
  calendarDueByKey?: Map<string, string>;
  paymentFactsByClient?: Map<string, AccountingTaxObligationPaymentFact[]>;
};

export async function resolveReportingCalendarDueByKey(input: {
  organizationId: string;
  selectedPeriodKey: string;
  previousPeriodKeys: string[];
  preloadedRuleset?: { country_code: string; ruleset_id: string | null };
}): Promise<Map<string, string>> {
  const today = businessYmd(new Date());
  const periodKeys = [...new Set([input.selectedPeriodKey, ...input.previousPeriodKeys])];
  const calendarLookups: Array<{ obligation_key: string; reporting_period_key: string }> = [];
  for (const periodKey of expandVatCalendarLookupPeriodKeys(periodKeys)) {
    for (const obligationKey of REPORTING_OBLIGATION_KEYS) {
      calendarLookups.push({ obligation_key: obligationKey, reporting_period_key: periodKey });
    }
  }
  const ruleset =
    input.preloadedRuleset ?? (await resolveOrganizationActiveRuleset(input.organizationId, today));
  const calendarResolved = await resolveReportingDueDatesBatch({
    country_code: ruleset.country_code,
    country_pack_ruleset_id: ruleset.ruleset_id,
    lookups: calendarLookups,
  });
  const calendarDueByKey = new Map<string, string>();
  for (const [key, resolution] of calendarResolved) {
    if (resolution.resolved && resolution.filing_due_date) {
      calendarDueByKey.set(key, resolution.filing_due_date.slice(0, 10));
    }
  }
  return calendarDueByKey;
}

export async function loadClientOperationsReportingDashboardInputs(input: {
  organizationId: string;
  clientIds: string[];
  selectedPeriodKey: string;
  previousPeriodKeys: string[];
  knownWorkingPeriodKeys?: string[];
  preloaded?: ReportingDashboardPreloadedFacts;
}): Promise<ReportingDashboardLoad> {
  const today = businessYmd(new Date());
  const empty: ReportingDashboardLoad = {
    factsByClient: new Map(),
    paymentFactsByClient: new Map(),
    calendarDueByKey: new Map(),
    previousSnapshots: [],
    itdReportedByClientPeriod: new Map(),
    niDedByClientPeriod: new Map(),
    today,
  };
  if (!input.clientIds.length) return empty;

  const periodKeys = [...new Set([input.selectedPeriodKey, ...input.previousPeriodKeys])];
  const obligationMonthKeys = [
    ...new Set([
      ...expandOperationalPeriodKeysForObligationLoad(periodKeys),
      ...(input.knownWorkingPeriodKeys ?? []),
    ]),
  ].sort();
  const calendarLookups: Array<{ obligation_key: string; reporting_period_key: string }> = [];
  for (const periodKey of expandVatCalendarLookupPeriodKeys(periodKeys)) {
    for (const obligationKey of REPORTING_OBLIGATION_KEYS) {
      calendarLookups.push({ obligation_key: obligationKey, reporting_period_key: periodKey });
    }
  }
  const rulesetPromise = input.preloaded?.calendarDueByKey
    ? Promise.resolve(null)
    : resolveOrganizationActiveRuleset(input.organizationId, today);
  const calendarPromise = input.preloaded?.calendarDueByKey
    ? Promise.resolve(null)
    : Promise.resolve(rulesetPromise).then((ruleset) =>
        ruleset
          ? resolveReportingDueDatesBatch({
              country_code: ruleset.country_code,
              country_pack_ruleset_id: ruleset.ruleset_id,
              lookups: calendarLookups,
            })
          : Promise.resolve(new Map()),
      );
  const obligationOr = buildClientObligationsRegistryOrFilter(obligationMonthKeys);
  const matchingIdSet = new Set(input.clientIds);
  const periodKeySet = new Set(periodKeys);
  const previousKeySet = new Set(input.previousPeriodKeys);
  const [factsResult, , previousSnapshotsResult, itdResult, niResult, paymentFactsByClient, calendarResolved] =
    await Promise.all([
    input.preloaded?.obligationRows
      ? Promise.resolve({
          data: input.preloaded.obligationRows.filter((row) => matchingIdSet.has(row.client_id)),
          error: null,
        })
      : supabaseAdmin
      .from('client_obligations')
      .select('id, client_id, obligation_type, period_key, status, due_date, last_reported_at, is_active')
      .eq('organization_id', input.organizationId)
      .in('client_id', input.clientIds)
      .or(obligationOr),
    rulesetPromise,
    input.preloaded?.previousSnapshots
      ? Promise.resolve({
          data: input.preloaded.previousSnapshots.filter(
            (row) => matchingIdSet.has(row.client_id) && previousKeySet.has(row.operational_period_key),
          ),
          error: null,
        })
      : input.previousPeriodKeys.length
      ? supabaseAdmin
          .from('client_operations_period_applicability_snapshots')
          .select(
            'client_id, operational_period_key, vat_applicable, payroll_applicable, income_tax_advance_applicable, income_tax_advance_enabled, income_tax_advance_frequency, income_tax_deductions_applicable, national_insurance_applicable, national_insurance_deductions_applicable, vat_frequency',
          )
          .eq('organization_id', input.organizationId)
          .in('client_id', input.clientIds)
          .in('operational_period_key', input.previousPeriodKeys)
      : Promise.resolve({ data: [], error: null }),
    input.preloaded?.itdRows
      ? Promise.resolve({
          data: input.preloaded.itdRows.filter(
            (row) => matchingIdSet.has(row.client_id) && periodKeySet.has(row.period_key),
          ),
          error: null,
        })
      : supabaseAdmin
      .from('client_income_tax_deductions_period')
      .select('client_id, period_key, reported, not_relevant')
      .eq('organization_id', input.organizationId)
      .in('client_id', input.clientIds)
      .in('period_key', periodKeys),
    input.preloaded?.niRows
      ? Promise.resolve({
          data: input.preloaded.niRows.filter(
            (row) => matchingIdSet.has(row.client_id) && periodKeySet.has(row.period_key),
          ),
          error: null,
        })
      : supabaseAdmin
      .from('client_ni_deductions_period')
      .select('client_id, period_key, reported_102, reported_100, not_relevant')
      .eq('organization_id', input.organizationId)
      .in('client_id', input.clientIds)
      .in('period_key', periodKeys),
    input.preloaded?.paymentFactsByClient
      ? Promise.resolve(input.preloaded.paymentFactsByClient)
      : loadTaxObligationPaymentFactsForClients({
      organizationId: input.organizationId,
      clientIds: input.clientIds,
    }),
    input.preloaded?.calendarDueByKey
      ? Promise.resolve(null)
      : calendarPromise,
  ]);

  assertQueryError(factsResult.error, 'Failed to load client obligations for reporting dashboard');
  assertQueryError(previousSnapshotsResult.error, 'Failed to load previous-period snapshots');
  assertQueryError(itdResult.error, 'Failed to load income-tax deductions period facts');
  assertQueryError(niResult.error, 'Failed to load NI deductions period facts');

  const factsByClient = new Map<string, ClientOperationsReportingFilingFact[]>();
  const loadPeriodKeys = new Set(obligationMonthKeys);
  for (const row of (factsResult.data ?? []) as Array<{
    id: string;
    client_id: string;
    obligation_type: string;
    period_key: string;
    status: string | null;
    due_date: string | null;
    last_reported_at: string | null;
    is_active: boolean | null;
  }>) {
    if (
      !shouldKeepObligationFactForRegistryDashboard({
        obligation_type: row.obligation_type,
        period_key: String(row.period_key),
        status: row.status,
        monthPeriodKeys: loadPeriodKeys,
      })
    ) {
      continue;
    }
    const list = factsByClient.get(row.client_id) ?? [];
    list.push({
      obligation_id: row.id,
      obligation_type: row.obligation_type,
      period_key: String(row.period_key),
      status: row.status,
      due_date: row.due_date ? String(row.due_date).slice(0, 10) : null,
      last_reported_at: row.last_reported_at,
      is_active: row.is_active,
    });
    factsByClient.set(row.client_id, list);
  }

  const calendarDueByKey = input.preloaded?.calendarDueByKey
    ? new Map(input.preloaded.calendarDueByKey)
    : new Map<string, string>();
  if (!input.preloaded?.calendarDueByKey && calendarResolved) {
    for (const [key, resolution] of calendarResolved) {
      if (resolution.resolved && resolution.filing_due_date) {
        calendarDueByKey.set(key, resolution.filing_due_date.slice(0, 10));
      }
    }
  }

  const itdReportedByClientPeriod = new Map<string, { reported: boolean; not_relevant: boolean }>();
  for (const row of (itdResult.data ?? []) as Array<{
    client_id: string;
    period_key: string;
    reported: boolean | null;
    not_relevant: boolean | null;
  }>) {
    itdReportedByClientPeriod.set(clientPeriodKey(row.client_id, row.period_key), {
      reported: Boolean(row.reported),
      not_relevant: Boolean(row.not_relevant),
    });
  }

  const niDedByClientPeriod = new Map<
    string,
    { reported_102: boolean; reported_100: boolean; not_relevant: boolean }
  >();
  for (const row of (niResult.data ?? []) as Array<{
    client_id: string;
    period_key: string;
    reported_102: boolean | null;
    reported_100: boolean | null;
    not_relevant: boolean | null;
  }>) {
    niDedByClientPeriod.set(clientPeriodKey(row.client_id, row.period_key), {
      reported_102: Boolean(row.reported_102),
      reported_100: Boolean(row.reported_100),
      not_relevant: Boolean(row.not_relevant),
    });
  }

  return {
    factsByClient,
    paymentFactsByClient,
    calendarDueByKey,
    previousSnapshots: (previousSnapshotsResult.data ?? []) as ReportingDashboardLoad['previousSnapshots'],
    itdReportedByClientPeriod,
    niDedByClientPeriod,
    today,
  };
}

export function outstandingPaymentPeriodFactsFromLoad(
  load: ReportingDashboardLoad,
): PaymentsOutstandingPeriodFact[] {
  const out: PaymentsOutstandingPeriodFact[] = [];
  for (const facts of load.paymentFactsByClient.values()) {
    for (const fact of facts) {
      if (!paymentClassificationIsOutstanding(fact.payment_classification)) continue;
      out.push({
        period_key: fact.operational_period_key,
        canonical_id: fact.obligation_canonical_id,
      });
    }
  }
  return out;
}

function paymentFactForCanonical(
  facts: readonly AccountingTaxObligationPaymentFact[] | undefined,
  canonicalId: string | readonly string[],
): AccountingTaxObligationPaymentFact | null {
  if (!facts?.length) return null;
  const ids = new Set(
    (Array.isArray(canonicalId) ? canonicalId : [canonicalId])
      .map((value) => String(value ?? '').trim())
      .filter(Boolean),
  );
  return facts.find((f) => ids.has(f.obligation_canonical_id)) ?? null;
}

type RegistryReportingRow = {
  business_type?: string | null;
  vat_status?: string | null;
  income_tax_advance_status?: string | null;
  work_cells_enabled?: boolean;
  row_work_state?: string | null;
  period_applicability?: {
    vat_applicable: boolean;
    payroll_applicable: boolean;
    income_tax_advance_applicable: boolean;
    income_tax_advance_handling?: string | null;
    income_tax_deductions_applicable: boolean;
    national_insurance_applicable: boolean;
    national_insurance_deductions_applicable: boolean;
  };
  material_cells?: {
    vat?: { handling?: string | null };
    income_tax_advance?: { handling?: string | null };
  };
  national_insurance_deductions_cell?: {
    applicable?: boolean;
    items?: Record<string, { completed?: boolean | null }>;
  };
  income_tax_deductions_cell?: {
    applicable?: boolean;
    configured?: boolean;
    completed?: boolean | null;
  };
  reporting?: ClientOperationsReportingRowPresentation;
  reporting_kpi?: ReportingKpiClientFacts;
  filter_facets?: ClientOperationsRegistryRowFilterFacets;
};

export type PayrollWorkflowKpiState = {
  sent_to_employer: boolean;
  no_salaries_this_month: boolean;
  not_relevant: boolean;
};

export function attachReportingPresentationToRegistryRow<T extends RegistryReportingRow>(input: {
  row: T;
  tax: ReportingDashboardTaxSettings | null | undefined;
  facts: readonly ClientOperationsReportingFilingFact[];
  paymentFacts?: readonly AccountingTaxObligationPaymentFact[];
  calendarDueByKey: ReadonlyMap<string, string>;
  selectedPeriodKey: string;
  today: string;
  payrollWorkflow?: PayrollWorkflowKpiState | null;
  reportingKpi?: ReportingKpiClientFacts | null;
  niApplicable?: boolean;
  niStandingOrderUntil?: string | null;
  niMonthSettings?: readonly SelfEmployedNiMonthSettingInput[] | null;
  evidenceRows?: readonly FilingEvidenceRow[];
}): T & {
  reporting: ClientOperationsReportingRowPresentation;
  reporting_kpi: ReportingKpiClientFacts;
  national_insurance_operations: ClientOperationsSelfEmployedNiOperations;
} {
  const canonicalVat = canonicalVatFromBusinessType({
    business_type: input.row.business_type,
    vat_type: input.tax?.vat_type ?? null,
    vat_frequency: input.tax?.vat_frequency ?? null,
  });
  const itaHandling =
    input.row.period_applicability?.income_tax_advance_handling ??
    input.row.material_cells?.income_tax_advance?.handling ??
    input.tax?.income_tax_advance_handling;
  const vatLookup = resolveVatCalendarLookupPeriodKey({
    vat_frequency: canonicalVat.vat_frequency,
    operational_period_key: input.selectedPeriodKey,
  });
  const vatCalendarKey = resolveVatCalendarObligationKey({
    vat_type: canonicalVat.vat_type,
    vat_due_type: canonicalVat.vat_type === 'patur' ? 'not_relevant' : input.tax?.vat_due_type ?? null,
  });
  const vatDue = lookupCalendarDueDate(input.calendarDueByKey, vatCalendarKey, vatLookup);
  const advancesDue = lookupCalendarDueDate(
    input.calendarDueByKey,
    incomeTaxAdvancesCalendarKey(),
    input.selectedPeriodKey,
  );
  const itdDue = lookupCalendarDueDate(
    input.calendarDueByKey,
    incomeTaxDeductionsCalendarKey(),
    input.selectedPeriodKey,
  );

  const niDedCell = input.row.national_insurance_deductions_cell;
  const niDedApplicable = Boolean(niDedCell?.applicable ?? input.row.period_applicability?.national_insurance_deductions_applicable);
  const niDedSubmitted = nationalInsuranceDeductionsPeriodicSubmitted({
    reported_102: niDedCell?.items?.['102']?.completed,
    reported_100: niDedCell?.items?.['100']?.completed,
  });
  const itdCell = input.row.income_tax_deductions_cell;
  const itdApplicable = Boolean(itdCell?.applicable ?? input.row.period_applicability?.income_tax_deductions_applicable);
  const payrollApplicable = Boolean(input.row.period_applicability?.payroll_applicable);
  const payrollSubmitted = payrollWorkflowCountsAsSubmitted(input.payrollWorkflow ?? {});
  const annualFact = input.facts.find((f) => f.obligation_type === 'annual_report') ?? null;
  const annualDue = annualFact?.due_date ?? null;

  const aliasesForCell = (
    kind: ReturnType<typeof buildReportingCellInputFromFacts>['kind'],
    canonicalId: string,
  ) => {
    const obligationPeriodKey = canonicalId.includes('::')
      ? canonicalId.slice(canonicalId.indexOf('::') + 2)
      : null;
    if (kind === 'vat') {
      return reportingCanonicalAliasesForEvidence({
        kind: 'vat',
        canonicalId,
        operationalPeriodKey: input.selectedPeriodKey,
        vatFrequency: canonicalVat.vat_frequency,
        vatType: canonicalVat.vat_type,
        obligationPeriodKey,
      });
    }
    if (kind === 'income_tax_advance') {
      return reportingCanonicalAliasesForEvidence({
        kind: 'income_tax_advance',
        canonicalId,
        operationalPeriodKey: input.selectedPeriodKey,
        obligationPeriodKey,
      });
    }
    if (kind === 'income_tax_deductions') {
      return reportingCanonicalAliasesForEvidence({
        kind: 'income_tax_deductions',
        canonicalId,
        operationalPeriodKey: input.selectedPeriodKey,
        obligationPeriodKey,
      });
    }
    if (kind === 'annual') {
      return reportingCanonicalAliasesForEvidence({
        kind: 'annual',
        canonicalId,
        operationalPeriodKey: input.selectedPeriodKey,
        obligationPeriodKey,
      });
    }
    return [canonicalId];
  };
  const withPayment = (
    cellInput: ReturnType<typeof buildReportingCellInputFromFacts>,
  ): ReturnType<typeof buildReportingCellInputFromFacts> => {
    const payment = paymentFactForCanonical(
      input.paymentFacts,
      aliasesForCell(cellInput.kind, cellInput.canonical_id),
    );
    return {
      ...cellInput,
      payment_classification: payment?.payment_classification ?? cellInput.payment_classification ?? null,
      payment_due_date: payment?.payment_due_date ?? cellInput.payment_due_date ?? null,
    };
  };

  const cells = [
    withPayment(
      buildReportingCellInputFromFacts({
        kind: 'vat',
        applicable: Boolean(input.row.period_applicability?.vat_applicable),
        configured: Boolean(input.row.vat_status) || Boolean(input.row.period_applicability?.vat_applicable),
        operationalPeriodKey: input.selectedPeriodKey,
        vatFrequency: canonicalVat.vat_frequency,
        vatType: canonicalVat.vat_type,
        facts: input.facts,
        calendarDueDate: vatDue,
        kpi_counts:
          input.row.material_cells?.vat?.handling !== 'external' &&
          input.row.work_cells_enabled !== false,
      }),
    ),
    withPayment(
      buildReportingCellInputFromFacts({
        kind: 'income_tax_advance',
        applicable: Boolean(input.row.period_applicability?.income_tax_advance_applicable),
        configured:
          isIncomeTaxAdvanceExternalHandling(itaHandling) ||
          Boolean(input.row.income_tax_advance_status) ||
          Boolean(input.row.period_applicability?.income_tax_advance_applicable),
        operationalPeriodKey: input.selectedPeriodKey,
        facts: input.facts,
        calendarDueDate: advancesDue,
        kpi_counts:
          !isIncomeTaxAdvanceExternalHandling(itaHandling) &&
          input.row.work_cells_enabled !== false,
      }),
    ),
    withPayment(
      buildReportingCellInputFromFacts({
        kind: 'payroll',
        applicable: payrollApplicable,
        submittedOverride: payrollSubmitted,
        operationalPeriodKey: input.selectedPeriodKey,
        facts: input.facts,
        calendarDueDate: null,
      }),
    ),
    withPayment(
      buildReportingCellInputFromFacts({
        kind: 'national_insurance',
        applicable: Boolean(input.row.period_applicability?.national_insurance_applicable),
        operationalPeriodKey: input.selectedPeriodKey,
        facts: input.facts,
        calendarDueDate: null,
      }),
    ),
    withPayment(
      buildReportingCellInputFromFacts({
        kind: 'income_tax_deductions',
        applicable: itdApplicable,
        configured: Boolean(itdCell?.configured) || itdApplicable,
        submittedOverride: itdCell?.completed ?? false,
        operationalPeriodKey: input.selectedPeriodKey,
        facts: input.facts,
        calendarDueDate: itdDue,
      }),
    ),
    withPayment(
      buildReportingCellInputFromFacts({
        kind: 'national_insurance_deductions',
        applicable: niDedApplicable,
        submittedOverride: niDedSubmitted,
        operationalPeriodKey: input.selectedPeriodKey,
        facts: input.facts,
        calendarDueDate: niDedApplicable
          ? nationalInsuranceDeductionsPeriodicDueDate(input.selectedPeriodKey)
          : null,
      }),
    ),
    withPayment(
      buildReportingCellInputFromFacts({
        kind: 'annual',
        applicable: Boolean(annualDue && annualDue.slice(0, 7) === input.selectedPeriodKey),
        operationalPeriodKey: input.selectedPeriodKey,
        facts: input.facts,
        calendarDueDate: null,
      }),
    ),
  ];

  const officeInactive = input.row.work_cells_enabled === false || input.row.row_work_state === 'inactive';
  const cellsWithEvidence = cells.map((cell) => ({
    ...cell,
    kpi_counts: officeInactive ? false : cell.kpi_counts,
    evidence: evidenceForCanonical(
      input.evidenceRows ?? [],
      aliasesForCell(cell.kind, cell.canonical_id),
    ),
  }));
  const reporting: ClientOperationsReportingRowPresentation = applyOfficeInactiveReportingPresentation(
    buildReportingRowPresentation(cellsWithEvidence, input.today),
    officeInactive,
  );
  const reporting_kpi: ReportingKpiClientFacts = officeInactive
    ? emptyReportingKpiClientFacts()
    : input.reportingKpi ?? emptyReportingKpiClientFacts();
  const niFact =
    input.facts.find(
      (fact) =>
        fact.obligation_type === 'national_insurance_self_employed_payment' &&
        fact.period_key === input.selectedPeriodKey,
    ) ?? null;
  const national_insurance_operations = buildSelfEmployedNiOperations({
    applicable: Boolean(input.niApplicable),
    standingOrderUntil: input.niStandingOrderUntil ?? null,
    periodKey: input.selectedPeriodKey,
    today: input.today,
    obligationStatus: niFact?.status ?? null,
    monthSettings: input.niMonthSettings ?? [],
  });
  const operationalFacet = operationalReportingFilterFacetFromReporting(reporting);
  const allowedReportingColumns = new Set<string>(CLIENT_OPERATIONS_OPERATIONAL_REPORTING_FILTER_COLUMN_KEYS);
  const filter_facets = input.row.filter_facets
    ? {
        ...input.row.filter_facets,
        operational_reporting: operationalFacet.status,
        operational_reporting_participating_columns: operationalFacet.participating_columns.filter(
          (key): key is ClientOperationsOperationalReportingFilterColumnKey =>
            allowedReportingColumns.has(key),
        ),
      }
    : input.row.filter_facets;
  return { ...input.row, reporting, reporting_kpi, national_insurance_operations, filter_facets };
}

export function buildPreviousPeriodFactsFromLoad(input: {
  selectedPeriodKey: string;
  /** Current open Client Operations work period (default tab), not the selected tab. */
  openPeriodKey: string;
  previousPeriodKeys: string[];
  load: ReportingDashboardLoad;
  today: string;
  taxByClient?: ReadonlyMap<string, ReportingDashboardTaxSettings>;
  officeByClient?: ReadonlyMap<
    string,
    {
      status?: string | null;
      ended_at?: string | null;
      intervals?: readonly OfficeInactivityInterval[];
    }
  >;
  /** Already-loaded תיק ניכויים לא פעיל intervals — no extra query. */
  deductionFileClosureByClient?: ReadonlyMap<
    string,
    {
      income_tax_deductions?: readonly OfficeInactivityInterval[];
      national_insurance_deductions?: readonly OfficeInactivityInterval[];
    }
  >;
  /** Already-loaded VAT טיפול חיצוני revisions — no extra query. */
  vatHandlingByClient?: ReadonlyMap<string, readonly VatHandlingRevision[]>;
}): ClientOperationsReportingPreviousPeriods {
  const openPeriodKey = input.openPeriodKey;
  const facts: ClientOperationsPreviousPeriodFact[] = [];
  for (const snap of input.load.previousSnapshots) {
    const periodKey = snap.operational_period_key;
    const office = input.officeByClient?.get(snap.client_id);
    if (
      isOfficeWorkInactiveInOperationalPeriod({
        operationalPeriodKey: periodKey,
        intervals: office?.intervals,
        ended_at: office?.ended_at,
        status: office?.status,
      })
    ) {
      continue;
    }
    const clientFacts = input.load.factsByClient.get(snap.client_id) ?? [];
    const itd = input.load.itdReportedByClientPeriod.get(clientPeriodKey(snap.client_id, periodKey));
    const niDed = input.load.niDedByClientPeriod.get(clientPeriodKey(snap.client_id, periodKey));
    const tax = input.taxByClient?.get(snap.client_id) ?? null;
    const closures = input.deductionFileClosureByClient?.get(snap.client_id);
    const itdFileClosed = deductionFileClosedForPeriod(
      periodKey,
      closures?.income_tax_deductions ?? [],
    );
    const niFileClosed = deductionFileClosedForPeriod(
      periodKey,
      closures?.national_insurance_deductions ?? [],
    );
    const checks: Array<{ applicable: boolean; submitted: boolean; due: string | null }> = [];

    const vatFreq = (snap as { vat_frequency?: string | null }).vat_frequency ?? tax?.vat_frequency ?? null;
    const vatDue = resolvePreviousPeriodVatCalendarDue({
      vat_frequency: vatFreq,
      vat_type: tax?.vat_type ?? null,
      vat_due_type: tax?.vat_due_type ?? null,
      operational_period_key: periodKey,
      calendarDueByKey: input.load.calendarDueByKey,
    });
    const vatFact = pickVatObligationFactForFrequency(
      clientFacts,
      periodKey,
      vatFreq,
      tax?.vat_type ?? null,
    );
    const vatRevisions = input.vatHandlingByClient?.get(snap.client_id) ?? [];
    const vatOfficeSkipped =
      shouldSkipVatOfficeWorkForHandling({
        periodKey,
        revisions: vatRevisions,
      }) ||
      !officeResponsibleForReportingFamilyInPeriod({
        family: 'vat',
        periodKey,
        openPeriodKey,
        vatRevisions,
      });
    checks.push({
      applicable: previousPeriodReportingFamilyApplicable({
        snapshotApplicable: Boolean(snap.vat_applicable),
        notRelevant: isFilingNotApplicableStatus(vatFact?.status) || vatOfficeSkipped,
      }),
      submitted: isFilingSubmittedStatus(vatFact?.status),
      due: vatDue,
    });

    const itaFact = clientFacts.find((f) => f.obligation_type === 'income_tax_advance' && f.period_key === periodKey);
    const itaSnap = snap as {
      income_tax_advance_enabled?: boolean | null;
      income_tax_advance_frequency?: string | null;
      income_tax_advance_applicable?: boolean | null;
    };
    const itaConfigured =
      itaSnap.income_tax_advance_applicable != null ||
      itaSnap.income_tax_advance_enabled === true ||
      Boolean(tax?.income_tax_advance_enabled);
    const itaOfficeSkipped = !officeResponsibleForReportingFamilyInPeriod({
      family: 'income_tax_advance',
      periodKey,
      openPeriodKey,
      incomeTaxAdvance: {
        liveHandling: tax?.income_tax_advance_handling,
        snapshotApplicable: itaSnap.income_tax_advance_applicable,
        configured: itaConfigured,
        frequencyDue: true,
      },
    });
    checks.push({
      applicable: previousPeriodReportingFamilyApplicable({
        snapshotApplicable: Boolean(snap.income_tax_advance_applicable),
        notRelevant: isFilingNotApplicableStatus(itaFact?.status) || itaOfficeSkipped,
      }),
      submitted: isFilingSubmittedStatus(itaFact?.status),
      due: input.load.calendarDueByKey.get(calendarDueMapKey(incomeTaxAdvancesCalendarKey(), periodKey)) ?? null,
    });

    const itdFact = clientFacts.find(
      (fact) =>
        fact.obligation_type === 'income_tax_deductions' &&
        incomeTaxDeductionsObligationCoversOperationalPeriod({
          obligationPeriodKey: fact.period_key,
          operationalPeriodKey: periodKey,
        }),
    );
    const itdOfficeSkipped = !officeResponsibleForReportingFamilyInPeriod({
      family: 'income_tax_deductions',
      periodKey,
      openPeriodKey,
      incomeTaxDeductionsLiveHandling: tax?.income_tax_deductions_handling,
    });
    const itdApplicablePrev = previousPeriodReportingFamilyApplicable({
      snapshotApplicable: Boolean(snap.income_tax_deductions_applicable),
      notRelevant: Boolean(itd?.not_relevant) || itdOfficeSkipped,
      obligationIsActive: obligationFactIsActive(itdFact?.is_active),
      fileClosedForPeriod: itdFileClosed,
    });
    checks.push({
      applicable: itdApplicablePrev,
      submitted: Boolean(itd?.reported),
      due: input.load.calendarDueByKey.get(calendarDueMapKey(incomeTaxDeductionsCalendarKey(), periodKey)) ?? null,
    });
    const niDedApplicablePrev = previousPeriodReportingFamilyApplicable({
      snapshotApplicable: Boolean(snap.national_insurance_deductions_applicable),
      notRelevant: niDed?.not_relevant,
      fileClosedForPeriod: niFileClosed,
    });
    checks.push({
      applicable: niDedApplicablePrev,
      submitted: Boolean(niDed?.reported_102 && niDed?.reported_100),
      due: niDedApplicablePrev ? nationalInsuranceDeductionsPeriodicDueDate(periodKey) : null,
    });

    const incomplete = checks.filter((c) => c.applicable && !c.submitted);
    if (!incomplete.length) continue;
    const overdue = incomplete.some((c) => isAuthoritativeLegalOverdue(c.due, input.today));
    facts.push({
      period_key: periodKey,
      navigate_period_key: periodKey,
      kind: 'month',
      applicable_incomplete: true,
      overdue,
    });
  }

  for (const [clientId, clientFacts] of input.load.factsByClient) {
    const office = input.officeByClient?.get(clientId);
    for (const fact of clientFacts) {
      if (fact.obligation_type !== 'annual_report') continue;
      if (isFilingSubmittedStatus(fact.status) || isFilingNotApplicableStatus(fact.status)) continue;
      const due = fact.due_date;
      const navigate = due ? due.slice(0, 7) : input.previousPeriodKeys[input.previousPeriodKeys.length - 1] ?? input.selectedPeriodKey;
      if (
        isOfficeWorkInactiveInOperationalPeriod({
          operationalPeriodKey: navigate,
          intervals: office?.intervals,
          ended_at: office?.ended_at,
          status: office?.status,
        })
      ) {
        continue;
      }
      facts.push({
        period_key: fact.period_key,
        navigate_period_key: navigate,
        kind: 'year',
        applicable_incomplete: true,
        overdue: false,
      });
    }
  }

  return buildPreviousIncompletePeriods({
    selected_period_key: input.selectedPeriodKey,
    facts,
  });
}
