/**
 * Client Operations reporting-status dashboard — backend-owned presentation.
 *
 * VIEW over existing filing truth (client_obligations + ITD/NI period facts)
 * and Country Pack Reporting Calendar due dates. Not a second reporting domain.
 *
 * 4-day yellow is a CO product warning, not a legal due-date change.
 * DocFlow delivery is not government filing proof.
 */

import { canManuallyConfirmFiling, filingMaterialWarning, type FilingEvidenceRow } from './client-operations-filing-evidence.pure.js';
import {
  officeServedAnnualKpiTaxYear,
  type OfficeInactivityInterval,
} from './client-operations-office-status.pure.js';
import { CO_UI } from './client-operations-ui-labels.pure.js';
import { businessYmd, parseIsoDateOnly } from '../../shared/business-time.js';
import {
  incomeTaxAdvancesObligationKey,
  incomeTaxDeductionsObligationKey,
  parseReportingPeriodKey,
  resolveVatObligationKeyFromClientTaxSettings,
} from '../country-pack/reporting-calendar.pure.js';
import { type TaxObligationPaymentClassification } from '../accounting-base/accounting-base-tax-obligation-payment.pure.js';
import {
  exemptDeclarationInventWithoutFact,
  isVatPaturApplicableForOperationalPeriod,
  osekPaturDeclarationTaxYear,
} from './client-operations-operational-period.pure.js';

/** Product warning window (calendar days). Does not change statutory due dates. */
export const CLIENT_OPERATIONS_REPORTING_WARNING_DAYS = 4;

/** Filing KPI cards: one count per client, never canonical_id-only collapse. */
export const CLIENT_OPERATIONS_REPORTING_KPI_IDS = [
  'vat',
  'income_tax',
  'income_tax_deductions',
  'national_insurance_deductions',
  'payroll',
  'annual',
  'capital_declaration',
] as const;

/** First tax year the annual KPI cube can select. Older stored filings stay untouched. */
export const ANNUAL_KPI_FIRST_TAX_YEAR = 2025;
/** NodexPro starter years: created_at does not restrict annual KPI membership. */
export const ANNUAL_KPI_STARTER_TAX_YEARS = [2025, 2026] as const;

export type ClientOperationsReportingKpiId = (typeof CLIENT_OPERATIONS_REPORTING_KPI_IDS)[number];

/** RTL header order after ניהול לקוחות: payroll → VAT → income tax → NI deductions → ITA deductions → annual → capital. */
export const CLIENT_OPERATIONS_REPORTING_KPI_DISPLAY_ORDER: readonly ClientOperationsReportingKpiId[] = [
  'payroll',
  'vat',
  'income_tax',
  'national_insurance_deductions',
  'income_tax_deductions',
  'annual',
  'capital_declaration',
];

export const CLIENT_OPERATIONS_PAYMENTS_OUTSTANDING_KPI_ID = 'payments_outstanding' as const;

/** Legacy `withholding` remains a table filter alias for both deduction kinds. */
export const CLIENT_OPERATIONS_REPORTING_FILTER_IDS = [
  ...CLIENT_OPERATIONS_REPORTING_KPI_IDS,
  'withholding',
  CLIENT_OPERATIONS_PAYMENTS_OUTSTANDING_KPI_ID,
] as const;

export type ClientOperationsReportingFilterId =
  (typeof CLIENT_OPERATIONS_REPORTING_FILTER_IDS)[number];

export const CLIENT_OPERATIONS_REPORTING_OBLIGATION_KINDS = [
  'vat',
  'income_tax_advance',
  'payroll',
  'national_insurance',
  'income_tax_deductions',
  'national_insurance_deductions',
  'annual',
] as const;

export type ClientOperationsReportingObligationKind =
  (typeof CLIENT_OPERATIONS_REPORTING_OBLIGATION_KINDS)[number];

export type ClientOperationsReportingCellTone =
  | 'not_applicable'
  | 'unknown'
  | 'neutral_open'
  | 'warning'
  | 'urgent'
  | 'overdue'
  | 'submitted'
  | 'payment_outstanding'
  | 'payment_unknown';

export type ClientOperationsReportingRowTone =
  | 'none'
  | 'neutral'
  | 'warning'
  | 'urgent'
  | 'overdue'
  | 'payment_outstanding'
  | 'complete';

export type ClientOperationsReportingPaymentState =
  | 'not_applicable'
  | 'unfiled'
  | 'unknown'
  | 'outstanding'
  | 'partially_paid'
  | 'paid_in_full'
  | 'not_required';

export type ClientOperationsReportingDisplayIcon =
  | 'none'
  | 'check'
  | 'bang_overdue'
  | 'bang_payment'
  | 'unknown';

export type ClientOperationsReportingAllowedAction =
  | 'confirm_filing'
  | 'unfile'
  | 'update_payment';

export type ClientOperationsReportingPaymentOption = {
  id: TaxObligationPaymentClassification;
  label_key: string;
};

export type ClientOperationsReportingPaymentModal = {
  mode: 'file_with_payment' | 'update_payment';
  title_key: string;
  options: ClientOperationsReportingPaymentOption[];
  confirm_key: string;
  cancel_key: string;
};

export type ClientOperationsReportingSortId = 'priority' | 'client_name' | 'period_created';

const PERIOD_KEY_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
/** TEMPORARY_COUNTRY_PACK_PENDING: internal office reminder, not a statutory NI deadline. */
const SELF_EMPLOYED_NI_OFFICE_REMINDER_DAY = 15;
const YEAR_KEY_RE = /^(\d{4})$/;
const BIMONTHLY_VAT_PERIOD_RE = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|1[0-2])$/;

const SUBMITTED_STATUSES = new Set([
  'reported',
  'reported_late',
  'reported_and_paid',
  'paid_on_time',
  'paid_late',
]);

const NOT_APPLICABLE_STATUSES = new Set(['not_relevant']);

const READY_TO_MARK_STATUSES = new Set(['ready_to_report', 'ready_to_process']);

export const REPORTING_KPI_LABEL_KEYS: Record<ClientOperationsReportingKpiId, string> = {
  vat: CO_UI.reporting.kpi.vat,
  income_tax: CO_UI.reporting.kpi.incomeTax,
  income_tax_deductions: CO_UI.reporting.kpi.incomeTaxDeductions,
  national_insurance_deductions: CO_UI.reporting.kpi.nationalInsuranceDeductions,
  payroll: CO_UI.reporting.kpi.payroll,
  annual: CO_UI.reporting.kpi.annual,
  capital_declaration: CO_UI.reporting.kpi.capitalDeclaration,
};

export const REPORTING_CELL_TONE_LABEL_KEYS: Record<ClientOperationsReportingCellTone, string> = {
  not_applicable: CO_UI.reporting.cell.notApplicable,
  unknown: CO_UI.reporting.cell.unknown,
  neutral_open: CO_UI.reporting.cell.open,
  warning: CO_UI.reporting.cell.warning,
  urgent: CO_UI.reporting.cell.urgent,
  overdue: CO_UI.reporting.cell.overdue,
  submitted: CO_UI.reporting.cell.submitted,
  payment_outstanding: CO_UI.reporting.cell.paymentOutstanding,
  payment_unknown: CO_UI.reporting.cell.paymentUnknown,
};

export const REPORTING_ROW_TONE_LABEL_KEYS: Record<ClientOperationsReportingRowTone, string> = {
  none: CO_UI.reporting.row.none,
  neutral: CO_UI.reporting.row.neutral,
  warning: CO_UI.reporting.row.warning,
  urgent: CO_UI.reporting.row.urgent,
  overdue: CO_UI.reporting.row.overdue,
  payment_outstanding: CO_UI.reporting.row.paymentOutstanding,
  complete: CO_UI.reporting.row.complete,
};

export const REPORTING_KIND_COLUMN_KEY: Record<ClientOperationsReportingObligationKind, string> = {
  vat: 'vat',
  income_tax_advance: 'income_tax_advance',
  payroll: 'payroll',
  national_insurance: 'national_insurance',
  income_tax_deductions: 'income_tax_deductions',
  national_insurance_deductions: 'national_insurance_deductions',
  annual: 'annual_report',
};

export const REPORTING_KPI_KINDS: Record<
  ClientOperationsReportingKpiId,
  readonly ClientOperationsReportingObligationKind[]
> = {
  vat: ['vat'],
  income_tax: ['income_tax_advance'],
  income_tax_deductions: ['income_tax_deductions'],
  national_insurance_deductions: ['national_insurance_deductions'],
  payroll: ['payroll'],
  annual: [],
  capital_declaration: [],
};

const ROW_TONE_PRIORITY: Record<ClientOperationsReportingRowTone, number> = {
  overdue: 0,
  urgent: 1,
  warning: 2,
  payment_outstanding: 3,
  neutral: 4,
  complete: 5,
  none: 6,
};

const REPORTING_OVERLAY_KINDS = new Set<ClientOperationsReportingObligationKind>([
  'vat',
  'income_tax_advance',
  'annual',
]);

/**
 * TEMPORARY_COUNTRY_PACK_PENDING — Country Pack / Reporting Calendar has no
 * payment_required flag yet. Only VAT / ITA / annual overlay have tax-payment
 * attestation. Payroll and withholding filings keep their own submitted truth
 * and must not inherit VAT/ITA payment_unknown as a row-tone blocker.
 */
export function paymentAppliesForReportingKind(
  kind: ClientOperationsReportingObligationKind,
): boolean {
  return kind === 'vat' || kind === 'income_tax_advance' || kind === 'annual';
}

/** Self-employed NI is an amount display; payroll KPI is a כן count, not a filing driver. */
export function reportingKindIsInformational(
  kind: ClientOperationsReportingObligationKind,
): boolean {
  return kind === 'national_insurance' || kind === 'payroll';
}

export function reportingKpiValueKind(
  id: ClientOperationsReportingKpiId,
): ClientOperationsReportingKpiValueKind {
  return id === 'payroll' ? 'count' : 'ratio';
}

/**
 * Selected-period row wash follows filing cells: VAT, ITA, ITD, NI deductions.
 * Payroll overlay is off (שכר is standing כן/לא); KPI is informational unique-כן.
 * Annual / capital / עצמאי never gate the reporting block.
 */
export function reportingKindAffectsRowTone(
  kind: ClientOperationsReportingObligationKind,
): boolean {
  return (
    !reportingKindIsInformational(kind) &&
    kind !== 'annual' &&
    kind !== 'payroll'
  );
}

/**
 * Pale-green complete fill is limited to the selected-period reporting block
 * ending at מ״ה ניכויים. Annual / capital / handler / frozen identity columns
 * are not painted by row_tone complete.
 */
export const REPORTING_ROW_TONE_PAINT_COLUMN_KEYS = [
  'payroll',
  'material_brought',
  'pcn',
  'vat',
  'vat_due',
  'income_tax_advance',
  'national_insurance',
  'national_insurance_deductions',
  'income_tax_deductions',
] as const;

export function reportingKindAffectsFilingKpi(
  kind: ClientOperationsReportingObligationKind,
): boolean {
  return !reportingKindIsInformational(kind);
}

/** Backend-owned annual / capital KPI facts — not derived from obligation canonical_id. */
export type ReportingKpiClientFacts = {
  annual_required: boolean;
  annual_submitted: boolean;
  capital_required: boolean;
  capital_submitted: boolean;
};

export type ReportingKpiRowInput = {
  client_id?: string | null;
  reporting?: ClientOperationsReportingRowPresentation | null;
  reporting_kpi?: ReportingKpiClientFacts | null;
  work_cells_enabled?: boolean;
  row_work_state?: string | null;
};

export function reportingKpiClientKey(row: { client_id?: string | null }, fallback: string): string {
  const id = String(row.client_id ?? '').trim();
  return id || fallback;
}

/** Payroll processing complete — not material receipt. */
export function payrollWorkflowCountsAsSubmitted(input: {
  sent_to_employer?: boolean | null;
  no_salaries_this_month?: boolean | null;
}): boolean {
  return Boolean(input.sent_to_employer) || Boolean(input.no_salaries_this_month);
}

export function payrollWorkflowIsNotRelevant(input: { not_relevant?: boolean | null }): boolean {
  return Boolean(input.not_relevant);
}

/**
 * Monthly NI deductions KPI uses periodic 102 + 100 only.
 * Form 126 is H1/annual and must not add extra clients or monthly completion.
 */
export function nationalInsuranceDeductionsPeriodicSubmitted(input: {
  reported_102?: boolean | null;
  reported_100?: boolean | null;
}): boolean {
  return Boolean(input.reported_102) && Boolean(input.reported_100);
}

export function calendarYearInBusinessTz(now: Date = new Date()): number {
  return Number(businessYmd(now).slice(0, 4));
}

export function buildAnnualKpiTaxYearContract(input?: { now?: Date }): {
  available_tax_years: number[];
  default_tax_year: number;
} {
  const current = calendarYearInBusinessTz(input?.now);
  const last = Math.max(ANNUAL_KPI_FIRST_TAX_YEAR, current);
  const available_tax_years: number[] = [];
  for (let year = ANNUAL_KPI_FIRST_TAX_YEAR; year <= last; year += 1) {
    available_tax_years.push(year);
  }
  const previous = current - 1;
  const default_tax_year =
    previous >= ANNUAL_KPI_FIRST_TAX_YEAR ? previous : ANNUAL_KPI_FIRST_TAX_YEAR;
  return { available_tax_years, default_tax_year };
}

export function parseAnnualKpiTaxYearInput(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value)) return value;
  if (typeof value === 'string' && /^(19|20)\d{2}$/.test(value.trim())) return Number(value.trim());
  return null;
}

export function resolveSelectedAnnualKpiTaxYear(input: {
  requested: unknown;
  now?: Date;
}): number {
  const contract = buildAnnualKpiTaxYearContract({ now: input.now });
  const requested = parseAnnualKpiTaxYearInput(input.requested);
  if (requested != null && contract.available_tax_years.includes(requested)) return requested;
  return contract.default_tax_year;
}

export function createdCalendarYearForAnnualKpi(
  createdAt: string | Date | null | undefined,
): number | null {
  if (!createdAt) return null;
  const created = createdAt instanceof Date ? createdAt : new Date(createdAt);
  if (Number.isNaN(created.getTime())) return null;
  return Number(businessYmd(created).slice(0, 4));
}

export function businessOpenedCalendarYearForAnnualKpi(
  businessOpenedOn: string | null | undefined,
): number | null {
  const iso = parseIsoDateOnly(businessOpenedOn);
  if (!iso) return null;
  return Number(iso.slice(0, 4));
}

export function isAnnualKpiStarterTaxYear(taxYear: number): boolean {
  return (ANNUAL_KPI_STARTER_TAX_YEARS as readonly number[]).includes(taxYear);
}

export function clientCountsTowardAnnualKpi(input: {
  taxYear: number;
  is_archived?: boolean;
  /** Live inactive is not an annual KPI exclusion. Kept for call-site compat. */
  office_inactive?: boolean;
  office_status?: string | null;
  ended_at?: string | null;
  inactivity_intervals?: readonly OfficeInactivityInterval[];
  created_at?: string | Date | null;
  business_opened_on?: string | null;
}): boolean {
  void input.office_inactive;
  if (input.is_archived) return false;
  if (
    !officeServedAnnualKpiTaxYear({
      taxYear: input.taxYear,
      intervals: input.inactivity_intervals,
      ended_at: input.ended_at,
      status: input.office_status,
    })
  ) {
    return false;
  }
  const openedYear = businessOpenedCalendarYearForAnnualKpi(input.business_opened_on);
  if (openedYear != null && openedYear > input.taxYear) return false;
  const createdYear = createdCalendarYearForAnnualKpi(input.created_at);
  if (createdYear != null && createdYear > input.taxYear) {
    const starterLateJoin =
      isAnnualKpiStarterTaxYear(input.taxYear) && createdYear <= 2026;
    if (!starterLateJoin) return false;
  }
  return true;
}

export type AnnualKpiPopulationSeed = {
  client_id: string;
  created_at: string | null;
  business_opened_on: string | null;
  is_archived?: boolean;
  office_status?: string | null;
  ended_at?: string | null;
  inactivity_intervals?: readonly OfficeInactivityInterval[];
  /** Ignored for annual population. Live inactive is not an automatic exclusion. */
  office_inactive?: boolean;
};

export function annualKpiSubmittedPairsFromFacts(
  rows: ReadonlyArray<{
    client_id: string;
    tax_year: number | string;
    submitted_on?: string | null;
    tab_scope?: string | null;
    status?: string | null;
  }>,
): Array<{ client_id: string; tax_year: number }> {
  const pairs: Array<{ client_id: string; tax_year: number }> = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const scope = String(row.tab_scope ?? 'annual_report').trim() || 'annual_report';
    if (scope !== 'annual_report') continue;
    if (!row.submitted_on) continue;
    const status = String(row.status ?? 'submitted').trim() || 'submitted';
    if (status !== 'submitted') continue;
    const taxYear = Number(row.tax_year);
    const clientId = String(row.client_id ?? '').trim();
    if (!clientId || !Number.isInteger(taxYear)) continue;
    const key = `${clientId}:${taxYear}`;
    if (seen.has(key)) continue;
    seen.add(key);
    pairs.push({ client_id: clientId, tax_year: taxYear });
  }
  return pairs;
}

export function uniqueAnnualKpiSubmittedClientIds(input: {
  taxYear: number;
  pairs: ReadonlyArray<{ client_id: string; tax_year: number }>;
}): Set<string> {
  const ids = new Set<string>();
  for (const row of input.pairs) {
    if (row.tax_year !== input.taxYear) continue;
    const clientId = String(row.client_id ?? '').trim();
    if (clientId) ids.add(clientId);
  }
  return ids;
}

export function buildAnnualKpiRowInputs(input: {
  taxYear: number;
  seeds: readonly AnnualKpiPopulationSeed[];
  submittedClientIds: ReadonlySet<string>;
}): ReportingKpiRowInput[] {
  const seen = new Set<string>();
  const rows: ReportingKpiRowInput[] = [];
  for (const seed of input.seeds) {
    const clientId = String(seed.client_id ?? '').trim();
    if (!clientId || seen.has(clientId)) continue;
    seen.add(clientId);
    const hasSubmission = input.submittedClientIds.has(clientId);
    const inApplicableActive = clientCountsTowardAnnualKpi({
      taxYear: input.taxYear,
      is_archived: seed.is_archived === true,
      office_status: seed.office_status,
      ended_at: seed.ended_at,
      inactivity_intervals: seed.inactivity_intervals,
      created_at: seed.created_at,
      business_opened_on: seed.business_opened_on,
    });
    const required = inApplicableActive || hasSubmission;
    rows.push({
      client_id: clientId,
      work_cells_enabled: true,
      row_work_state: 'active' as const,
      reporting_kpi: {
        annual_required: required,
        annual_submitted: hasSubmission,
        capital_required: false,
        capital_submitted: false,
      },
    });
  }
  return rows;
}

export function resolveAnnualReportKpiFact(input: {
  hasSubmissionForTaxYear: boolean;
  countsTowardAnnualKpi?: boolean;
}): {
  required: boolean;
  submitted: boolean;
} {
  const required = input.countsTowardAnnualKpi !== false;
  return { required, submitted: required && Boolean(input.hasSubmissionForTaxYear) };
}

export function resolveCapitalDeclarationKpiFact(input: {
  open: { operational_target_date: string | null; status: string } | null;
  datedCompleted: ReadonlyArray<{ operational_target_date: string | null; status: string }>;
}): { required: boolean; submitted: boolean } {
  const openDate = String(input.open?.operational_target_date ?? '').trim();
  if (input.open && openDate) {
    return { required: true, submitted: input.open.status === 'completed' };
  }
  const completed = input.datedCompleted.find(
    (row) => String(row.operational_target_date ?? '').trim() && row.status === 'completed',
  );
  if (completed) return { required: true, submitted: true };
  return { required: false, submitted: false };
}

export type ClientOperationsReportingFilingFact = {
  obligation_id: string | null;
  obligation_type: string;
  period_key: string;
  status: string | null;
  due_date: string | null;
  last_reported_at: string | null;
  /** Historical deactivated rows remain readable; they are not a new-filing target. */
  is_active?: boolean | null;
};

export type ClientOperationsFrequencyCellChrome =
  | 'pending'
  | 'action_required'
  | 'filed_unpaid'
  | 'filed_paid'
  | 'not_applicable';

export type ClientOperationsDeclarationMark = {
  visible: boolean;
  chrome: 'empty' | 'filed';
  interactive: boolean;
  tooltip_key: string;
  /** Square replaces the פטור identity; never render both. */
  show_identity: boolean;
};

export type ClientOperationsFilingDetail = {
  openable: boolean;
  chrome: ClientOperationsFrequencyCellChrome;
  declaration_mark: ClientOperationsDeclarationMark | null;
  period_key: string;
  period_display: string;
  filing_status_key: string;
  filed_on_display: string | null;
  submission_reference: string | null;
  payment_classification: TaxObligationPaymentClassification | null;
  payment_state: ClientOperationsReportingPaymentState;
  payment_applies: boolean;
  can_confirm_filing: boolean;
  can_clear_filing: boolean;
  can_record_payment: boolean;
  can_report: boolean;
  can_report_and_pay: boolean;
  can_mark_paid: boolean;
  report_disabled_reason_key: string | null;
  report_and_pay_disabled_reason_key: string | null;
  paid_disabled_reason_key: string | null;
  material_warning_key: string | null;
  attachment_notice_key: string;
  evidence: FilingEvidenceRow[];
  report_key: string;
  report_and_paid_key: string;
  paid_key: string;
  title_key: string;
  client_key: string;
  period_label_key: string;
  frequency_key: string;
  status_key: string;
  confirm_action_key: string;
  filed_on_key: string;
  reference_key: string;
  payment_status_key: string;
  not_recorded_key: string;
  save_key: string;
  cancel_key: string;
};

export const SELF_EMPLOYED_NI_HANDLING_METHODS = [
  'standing_order',
  'client_pays',
  'manual_monthly',
] as const;

export type SelfEmployedNiHandlingMethod = (typeof SELF_EMPLOYED_NI_HANDLING_METHODS)[number];
export type SelfEmployedNiHandlingMethodSource =
  | 'explicit'
  | 'inherited'
  | 'standing_until'
  | 'unresolved';

export type SelfEmployedNiMonthSettingInput = {
  period_key: string;
  handling_method: string | null;
};

export type ClientOperationsSelfEmployedNiHandlingOption = {
  id: SelfEmployedNiHandlingMethod;
  label_key: string;
  selected: boolean;
};

export type ClientOperationsSelfEmployedNiOperations = {
  applicable: boolean;
  openable: boolean;
  period_key: string;
  period_display: string;
  handling_method: SelfEmployedNiHandlingMethod | null;
  handling_method_source: SelfEmployedNiHandlingMethodSource;
  legacy_standing_until_ambiguous: boolean;
  january_confirmation_required: boolean;
  ni_indicator_alert: boolean;
  handling_options: ClientOperationsSelfEmployedNiHandlingOption[];
  standing_order_active: boolean;
  standing_order_status_key: string;
  standing_order_provenance: 'office_recorded';
  bank_verified: false;
  authority_verified: false;
  statutory_deadline: false;
  office_reminder: boolean;
  reminder_day: number;
  action_resolved: boolean;
  action_status_key: string;
  can_set_standing_order: boolean;
  can_set_handling_method: boolean;
  can_confirm_manual_resolution: boolean;
  can_confirm_month_handled: boolean;
  title_key: string;
  client_details_key: string;
  client_key: string;
  month_key: string;
  amount_key: string;
  handling_title_key: string;
  office_note_key: string;
  resolution_key: string;
  confirm_resolution_key: string;
  month_handled_key: string;
  save_key: string;
  cancel_key: string;
};

export type ClientOperationsReportingCellInput = {
  kind: ClientOperationsReportingObligationKind;
  applicable: boolean;
  /** Configured for this client even when this tab is not a filing month. */
  configured?: boolean;
  submitted: boolean;
  not_applicable_terminal: boolean;
  due_date: string | null;
  canonical_id: string;
  obligation_id: string | null;
  obligation_status?: string | null;
  can_mark_submitted: boolean;
  can_mark_not_submitted: boolean;
  last_reported_at: string | null;
  operational_period_key?: string | null;
  payment_classification?: TaxObligationPaymentClassification | null;
  payment_due_date?: string | null;
  payment_applies?: boolean;
  /** Backend warning: material/income is missing. Does not block manual filing. */
  material_warning?: boolean;
  evidence?: readonly FilingEvidenceRow[];
  vat_type?: string | null;
  declaration_square?: 'none' | 'active' | 'filed_inactive' | 'historical_inactive';
  kpi_counts?: boolean;
};

export type ClientOperationsReportingCellPresentation = {
  kind: ClientOperationsReportingObligationKind;
  column_key: string;
  canonical_id: string;
  tone: ClientOperationsReportingCellTone;
  tone_label_key: string;
  tooltip_key: string;
  applicable: boolean;
  /** Frequency/type is set on the client; false → dash, not a grey inactive month. */
  configured: boolean;
  /** VAT KPI uses this; historical preserved squares do not count. */
  kpi_counts: boolean;
  submitted: boolean;
  overdue: boolean;
  due_date: string | null;
  days_until_due: number | null;
  obligation_id: string | null;
  can_mark_submitted: boolean;
  can_mark_not_submitted: boolean;
  last_reported_at: string | null;
  submitted_indicator: boolean;
  display_dash: boolean;
  overlay_visible: boolean;
  display_icon: ClientOperationsReportingDisplayIcon;
  filing_state: 'not_applicable' | 'unfiled' | 'filed';
  payment_applies: boolean;
  payment_question_visible: boolean;
  payment_state: ClientOperationsReportingPaymentState;
  payment_due_date: string | null;
  payment_due_known: boolean;
  payment_overdue: boolean;
  payment_provenance: 'user_attested' | null;
  bank_verified: false;
  allowed_actions: ClientOperationsReportingAllowedAction[];
  payment_modal: ClientOperationsReportingPaymentModal | null;
  filing_detail: ClientOperationsFilingDetail | null;
  evidence_attachment?: {
    notice_key: string;
    filing_label_key: string;
    period_key: string;
    period_display: string;
    evidence: FilingEvidenceRow[];
  };
};

export type ClientOperationsReportingRowPresentation = {
  row_tone: ClientOperationsReportingRowTone;
  row_tone_label_key: string;
  row_tone_paint_column_keys: readonly string[];
  priority_rank: number;
  earliest_open_due_date: string | null;
  open_overdue_count: number;
  open_urgent_count: number;
  open_warning_count: number;
  open_neutral_count: number;
  open_payment_outstanding_count: number;
  applicable_count: number;
  submitted_count: number;
  cells: Record<string, ClientOperationsReportingCellPresentation>;
};

export type ClientOperationsReportingKpiValueKind = 'ratio' | 'count';

export type ClientOperationsReportingKpiCard = {
  id: ClientOperationsReportingKpiId;
  label_key: string;
  submitted_count: number;
  total_count: number;
  remaining_count: number;
  remaining_tone: 'neutral' | 'warning' | 'urgent' | 'overdue';
  /** `count` = one number (payroll כן clients). `ratio` = submitted / total. */
  value_kind: ClientOperationsReportingKpiValueKind;
  /** Present only on the annual cube — backend-owned year picker. */
  annual_tax_year?: number;
  annual_tax_year_options?: number[];
  annual_tax_year_default?: number;
};

export type ClientOperationsReportingPreviousPeriodItem = {
  period_key: string;
  navigate_period_key: string;
  display_label: string;
  kind: 'month' | 'year';
  incomplete: true;
  overdue: boolean;
};

export type ClientOperationsReportingPreviousPeriods = {
  incomplete_count: number;
  overdue_count: number;
  periods: ClientOperationsReportingPreviousPeriodItem[];
};

export type ClientOperationsPaymentsOutstandingKpi = {
  id: typeof CLIENT_OPERATIONS_PAYMENTS_OUTSTANDING_KPI_ID;
  label_key: string;
  count: number;
  remaining_tone: 'payment_outstanding';
  tooltip_key: string;
  tooltip_periods: Array<{ period_key: string; display_label: string }>;
};

export type ClientOperationsReportingDashboard = {
  kpi_cards: ClientOperationsReportingKpiCard[];
  payments_outstanding_kpi: ClientOperationsPaymentsOutstandingKpi;
  previous_periods: ClientOperationsReportingPreviousPeriods;
  sort_options: Array<{ id: ClientOperationsReportingSortId; label_key: string }>;
  active_sort: ClientOperationsReportingSortId;
  active_kpi_filter: ClientOperationsReportingFilterId | null;
};

export type ClientOperationsReportingCalendarDue = {
  obligation_key: string;
  reporting_period_key: string;
  filing_due_date: string;
};

export function isClientOperationsReportingKpiId(
  value: string | null | undefined,
): value is ClientOperationsReportingKpiId {
  return (CLIENT_OPERATIONS_REPORTING_KPI_IDS as readonly string[]).includes(String(value ?? ''));
}

export function isClientOperationsReportingFilterId(
  value: string | null | undefined,
): value is ClientOperationsReportingFilterId {
  return (CLIENT_OPERATIONS_REPORTING_FILTER_IDS as readonly string[]).includes(String(value ?? ''));
}

export function isFilingSubmittedStatus(status: string | null | undefined): boolean {
  return SUBMITTED_STATUSES.has(String(status ?? '').trim());
}

/** Missing/null is treated as active so legacy facts stay fileable. `false` is history-only. */
export function obligationFactIsActive(isActive: boolean | null | undefined): boolean {
  return isActive !== false;
}

export function isFilingNotApplicableStatus(status: string | null | undefined): boolean {
  return NOT_APPLICABLE_STATUSES.has(String(status ?? '').trim());
}

/**
 * Previous-period reporting-debt gate only. Snapshot family composition is
 * necessary but not sufficient: selected-period לא פעיל / not_relevant /
 * inactive obligation / closed תיק drop the family from debts immediately.
 * Does not change KPI, cadence, filing status, snapshots, or file-closure writes.
 */
export function previousPeriodReportingFamilyApplicable(input: {
  snapshotApplicable: boolean;
  notRelevant?: boolean | null;
  obligationIsActive?: boolean | null;
  fileClosedForPeriod?: boolean;
}): boolean {
  if (!input.snapshotApplicable) return false;
  if (Boolean(input.notRelevant)) return false;
  if (!obligationFactIsActive(input.obligationIsActive)) return false;
  if (Boolean(input.fileClosedForPeriod)) return false;
  return true;
}

export function canMarkObligationSubmitted(status: string | null | undefined): boolean {
  return READY_TO_MARK_STATUSES.has(String(status ?? '').trim());
}

export function calendarDaysUntilDue(dueDate: string, today: string): number | null {
  const due = dueDate.slice(0, 10);
  const now = today.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due) || !/^\d{4}-\d{2}-\d{2}$/.test(now)) return null;
  const dueUtc = Date.UTC(Number(due.slice(0, 4)), Number(due.slice(5, 7)) - 1, Number(due.slice(8, 10)));
  const nowUtc = Date.UTC(Number(now.slice(0, 4)), Number(now.slice(5, 7)) - 1, Number(now.slice(8, 10)));
  return Math.round((dueUtc - nowUtc) / 86_400_000);
}

export function resolveReportingCellTone(input: {
  applicable: boolean;
  submitted: boolean;
  not_applicable_terminal?: boolean;
  due_date: string | null;
  today: string;
  /** VAT/ITA/ITD keep the 4-day product warning. NI 100/102 do not. */
  skip_product_warning_window?: boolean;
}): ClientOperationsReportingCellTone {
  if (input.not_applicable_terminal || !input.applicable) return 'not_applicable';
  if (input.submitted) return 'submitted';
  const due = String(input.due_date ?? '').slice(0, 10);
  if (!due) return 'unknown';
  const days = calendarDaysUntilDue(due, input.today);
  if (days == null) return 'unknown';
  if (days < 0) return 'overdue';
  if (input.skip_product_warning_window) {
    if (days === 0) return 'overdue';
    return 'unknown';
  }
  if (days <= 1) return 'urgent';
  if (days <= CLIENT_OPERATIONS_REPORTING_WARNING_DAYS) return 'warning';
  return 'neutral_open';
}

export function resolveReportingPaymentState(input: {
  applicable: boolean;
  submitted: boolean;
  payment_applies: boolean;
  payment_classification: TaxObligationPaymentClassification | null | undefined;
}): ClientOperationsReportingPaymentState {
  if (!input.applicable || !input.payment_applies) return 'not_applicable';
  if (!input.submitted) return 'unfiled';
  if (input.payment_classification === 'paid_in_full') return 'paid_in_full';
  if (input.payment_classification === 'outstanding') return 'outstanding';
  if (input.payment_classification === 'partially_paid') return 'partially_paid';
  if (input.payment_classification === 'not_required') return 'not_required';
  return 'unknown';
}

function paymentOptions(): ClientOperationsReportingPaymentOption[] {
  return [
    { id: 'paid_in_full', label_key: CO_UI.reporting.payment.paidInFull },
    { id: 'outstanding', label_key: CO_UI.reporting.payment.outstanding },
    { id: 'partially_paid', label_key: CO_UI.reporting.payment.partiallyPaid },
    { id: 'not_required', label_key: CO_UI.reporting.payment.notRequired },
  ];
}

function paymentModalFor(
  mode: ClientOperationsReportingPaymentModal['mode'],
): ClientOperationsReportingPaymentModal {
  return {
    mode,
    title_key:
      mode === 'update_payment' ? CO_UI.reporting.payment.updateTitle : CO_UI.reporting.payment.question,
    options: paymentOptions(),
    confirm_key: CO_UI.reporting.payment.confirm,
    cancel_key: CO_UI.reporting.payment.cancel,
  };
}

function cellPaymentComplete(cell: {
  payment_applies: boolean;
  payment_state: ClientOperationsReportingPaymentState;
}): boolean {
  if (!cell.payment_applies) return true;
  return cell.payment_state === 'paid_in_full' || cell.payment_state === 'not_required';
}

export function buildReportingCellPresentation(
  input: ClientOperationsReportingCellInput,
  today: string,
): ClientOperationsReportingCellPresentation {
  const informational = reportingKindIsInformational(input.kind);
  const historicalSquare = input.declaration_square === 'historical_inactive';
  const paymentApplies = informational
    ? false
    : input.payment_applies != null
      ? input.payment_applies
      : paymentAppliesForReportingKind(input.kind);
  const filingTone = resolveReportingCellTone({
    applicable: input.applicable,
    submitted: informational ? false : input.submitted,
    not_applicable_terminal: input.not_applicable_terminal,
    due_date: informational || historicalSquare ? null : input.due_date,
    today,
    skip_product_warning_window: input.kind === 'national_insurance_deductions',
  });
  const applicable = input.applicable && !input.not_applicable_terminal;
  const kpiCounts = input.kpi_counts != null ? input.kpi_counts : applicable;
  const paymentState = resolveReportingPaymentState({
    applicable,
    submitted: input.submitted,
    payment_applies: paymentApplies,
    payment_classification: input.payment_classification ?? null,
  });
  let tone: ClientOperationsReportingCellTone = informational
    ? applicable
      ? 'neutral_open'
      : 'not_applicable'
    : filingTone;
  if (!informational && applicable && input.submitted && paymentApplies) {
    if (paymentState === 'outstanding' || paymentState === 'partially_paid') tone = 'payment_outstanding';
    else if (paymentState === 'unknown') tone = 'payment_unknown';
    else tone = 'submitted';
  }
  const days =
    informational ||
    tone === 'not_applicable' ||
    tone === 'submitted' ||
    tone === 'payment_outstanding' ||
    tone === 'payment_unknown' ||
    !input.due_date
      ? null
      : calendarDaysUntilDue(input.due_date, today);
  const paymentDueKnown = Boolean(input.payment_due_date);
  const overlayVisible = !informational && REPORTING_OVERLAY_KINDS.has(input.kind);
  const paymentQuestionVisible = Boolean(applicable && paymentApplies && overlayVisible);
  const allowed_actions: ClientOperationsReportingAllowedAction[] = [];
  if (!informational && input.can_mark_submitted) allowed_actions.push('confirm_filing');
  if (!informational && input.can_mark_not_submitted) allowed_actions.push('unfile');
  if (!informational && applicable && input.submitted && paymentApplies && overlayVisible) {
    allowed_actions.push('update_payment');
  }
  let displayIcon: ClientOperationsReportingDisplayIcon = 'none';
  if (tone === 'submitted') displayIcon = 'check';
  else if (tone === 'overdue') displayIcon = 'bang_overdue';
  else if (tone === 'payment_outstanding') displayIcon = 'bang_payment';
  else if (tone === 'payment_unknown') displayIcon = 'unknown';
  let tooltipKey = informational && applicable ? CO_UI.reporting.cell.informational : REPORTING_CELL_TONE_LABEL_KEYS[tone];
  if (tone === 'payment_outstanding' && paymentState === 'partially_paid') {
    tooltipKey = CO_UI.reporting.cell.paymentPartial;
  }
  const paymentModal =
    paymentQuestionVisible && (input.can_mark_submitted || allowed_actions.includes('update_payment'))
      ? paymentModalFor(input.can_mark_submitted ? 'file_with_payment' : 'update_payment')
      : null;
  const filing_detail = buildFilingDetail({
    kind: input.kind,
    applicable,
    submitted: input.submitted,
    tone,
    periodKey: input.canonical_id?.includes('::')
      ? input.canonical_id.slice(input.canonical_id.indexOf('::') + 2)
      : (input.operational_period_key ?? ''),
    lastReportedAt: input.last_reported_at,
    paymentClassification: input.payment_classification ?? null,
    paymentState,
    paymentApplies,
    canConfirmFiling: Boolean(!informational && input.can_mark_submitted),
    canClearFiling: Boolean(!informational && input.can_mark_not_submitted),
    obligationId: informational ? null : input.obligation_id,
    obligationStatus: informational ? null : input.obligation_status ?? null,
    materialWarning: Boolean(input.material_warning),
    evidence: input.evidence ?? [],
    vatType: input.vat_type ?? null,
    declarationSquare: input.declaration_square ?? 'none',
  });
  const chromeTooltip = vatFilingChromeTooltipKey(filing_detail?.chrome);
  if (chromeTooltip && !filing_detail?.declaration_mark?.visible) tooltipKey = chromeTooltip;
  if (filing_detail?.declaration_mark?.visible) {
    tooltipKey = filing_detail.declaration_mark.tooltip_key;
  }
  return {
    kind: input.kind,
    column_key: REPORTING_KIND_COLUMN_KEY[input.kind],
    canonical_id: input.canonical_id,
    tone,
    tone_label_key: REPORTING_CELL_TONE_LABEL_KEYS[tone],
    tooltip_key: tooltipKey,
    applicable,
    configured: Boolean(input.configured ?? input.applicable),
    kpi_counts: kpiCounts && !informational,
    submitted: input.submitted,
    overdue: !informational && !historicalSquare && tone === 'overdue',
    due_date: informational ? null : input.due_date,
    days_until_due: days,
    obligation_id: informational ? null : input.obligation_id,
    can_mark_submitted: informational ? false : input.can_mark_submitted,
    can_mark_not_submitted: informational ? false : input.can_mark_not_submitted,
    last_reported_at: input.last_reported_at,
    submitted_indicator: tone === 'submitted',
    display_dash: !(input.configured ?? input.applicable),
    overlay_visible: overlayVisible,
    display_icon: displayIcon,
    filing_state: !applicable ? 'not_applicable' : input.submitted ? 'filed' : 'unfiled',
    payment_applies: paymentApplies,
    payment_question_visible: paymentQuestionVisible,
    payment_state: paymentState,
    payment_due_date: paymentDueKnown ? String(input.payment_due_date).slice(0, 10) : null,
    payment_due_known: paymentDueKnown,
    payment_overdue: false,
    payment_provenance: input.payment_classification ? 'user_attested' : null,
    bank_verified: false,
    allowed_actions,
    payment_modal: paymentModal,
    evidence_attachment:
      (input.kind === 'national_insurance_deductions' || input.kind === 'income_tax_deductions') && applicable
        ? {
            notice_key: CO_UI.reporting.filing.attachmentNotice,
            filing_label_key:
              input.kind === 'income_tax_deductions' ? CO_UI.columns.incomeTaxDeductions : CO_UI.columns.niDeductions,
            period_key: input.operational_period_key ?? '',
            period_display: input.operational_period_key
              ? formatReportingPeriodDisplayLabel(input.operational_period_key)
              : '',
            evidence: [...(input.evidence ?? [])],
          }
        : undefined,
    filing_detail,
  };
}

export function reportingRowToneIncompleteCells(
  cells: readonly ClientOperationsReportingCellPresentation[],
): Array<{
  kind: ClientOperationsReportingObligationKind;
  submitted: boolean;
  payment_state: ClientOperationsReportingPaymentState;
  tone: ClientOperationsReportingCellTone;
}> {
  return cells
    .filter((c) => c.applicable && reportingKindAffectsRowTone(c.kind) && !(c.submitted && cellPaymentComplete(c)))
    .map((c) => ({
      kind: c.kind,
      submitted: c.submitted,
      payment_state: c.payment_state,
      tone: c.tone,
    }));
}

export function resolveReportingRowTone(
  cells: readonly ClientOperationsReportingCellPresentation[],
): ClientOperationsReportingRowTone {
  const applicable = cells.filter((c) => c.applicable && reportingKindAffectsRowTone(c.kind));
  if (applicable.length === 0) return 'none';
  const rowComplete = applicable.every((c) => c.submitted && cellPaymentComplete(c));
  if (rowComplete) return 'complete';
  if (applicable.some((c) => c.tone === 'overdue')) return 'overdue';
  if (applicable.some((c) => c.tone === 'urgent')) return 'urgent';
  if (applicable.some((c) => c.tone === 'warning')) return 'warning';
  if (applicable.some((c) => c.tone === 'payment_outstanding')) return 'payment_outstanding';
  return 'neutral';
}

export function buildReportingRowPresentation(
  cellInputs: readonly ClientOperationsReportingCellInput[],
  today: string,
): ClientOperationsReportingRowPresentation {
  const cells: Record<string, ClientOperationsReportingCellPresentation> = {};
  for (const input of cellInputs) {
    const cell = buildReportingCellPresentation(input, today);
    cells[cell.column_key] = cell;
  }
  const list = Object.values(cells);
  const applicable = list.filter((c) => c.applicable && reportingKindAffectsRowTone(c.kind));
  const rowTone = resolveReportingRowTone(list);
  const open = applicable.filter((c) => !c.submitted);
  const earliest = open
    .map((c) => c.due_date)
    .filter((d): d is string => Boolean(d))
    .sort()[0] ?? null;
  return {
    row_tone: rowTone,
    row_tone_label_key: REPORTING_ROW_TONE_LABEL_KEYS[rowTone],
    row_tone_paint_column_keys: [...REPORTING_ROW_TONE_PAINT_COLUMN_KEYS],
    priority_rank: ROW_TONE_PRIORITY[rowTone],
    earliest_open_due_date: earliest,
    open_overdue_count: open.filter((c) => c.tone === 'overdue').length,
    open_urgent_count: open.filter((c) => c.tone === 'urgent').length,
    open_warning_count: open.filter((c) => c.tone === 'warning').length,
    open_neutral_count: open.filter((c) => c.tone === 'neutral_open' || c.tone === 'unknown' || c.tone === 'payment_unknown').length,
    open_payment_outstanding_count: applicable.filter((c) => c.tone === 'payment_outstanding').length,
    applicable_count: applicable.length,
    submitted_count: applicable.filter((c) => c.submitted).length,
    cells,
  };
}

/**
 * דיווח filter (דווח / לא דווח) — selected-tab filing applicability + submitted
 * counts already computed by buildReportingRowPresentation.
 *
 * Not row_tone (due window / payment wash), not Excel paint tokens, not
 * previous-period debts, not informational עצמאי.
 */
export function operationalReportingFilterFacetFromReporting(
  reporting: {
    applicable_count: number;
    submitted_count: number;
    cells?: Record<
      string,
      {
        column_key?: string;
        kind: ClientOperationsReportingObligationKind;
        applicable: boolean;
      }
    >;
  } | null | undefined,
): {
  status: 'reported' | 'not_reported' | 'not_applicable';
  participating_columns: string[];
} {
  const applicableCount = Number(reporting?.applicable_count ?? 0);
  const submittedCount = Number(reporting?.submitted_count ?? 0);
  const participating = Object.values(reporting?.cells ?? {})
    .filter((cell) => cell.applicable && reportingKindAffectsRowTone(cell.kind))
    .map((cell) => cell.column_key ?? REPORTING_KIND_COLUMN_KEY[cell.kind]);
  if (applicableCount <= 0) {
    return { status: 'not_applicable', participating_columns: [] };
  }
  return {
    status: submittedCount >= applicableCount ? 'reported' : 'not_reported',
    participating_columns: participating,
  };
}

/**
 * Office-inactive rows keep historical cells but must not carry a reporting wash.
 * Aggregate owns the final row chrome — CSS must not arbitrate grey vs overdue/warning.
 */
export function applyOfficeInactiveReportingPresentation(
  reporting: ClientOperationsReportingRowPresentation,
  officeInactive: boolean,
): ClientOperationsReportingRowPresentation {
  if (!officeInactive) return reporting;
  return {
    ...reporting,
    row_tone: 'none',
    row_tone_label_key: REPORTING_ROW_TONE_LABEL_KEYS.none,
    row_tone_paint_column_keys: [],
    priority_rank: ROW_TONE_PRIORITY.none,
    earliest_open_due_date: null,
    open_overdue_count: 0,
    open_urgent_count: 0,
    open_warning_count: 0,
    open_neutral_count: 0,
    open_payment_outstanding_count: 0,
    applicable_count: 0,
    submitted_count: 0,
  };
}

export function compareReportingPriorityRows(
  a: {
    client_id: string;
    client_name: string | null;
    reporting?: ClientOperationsReportingRowPresentation | null;
  },
  b: {
    client_id: string;
    client_name: string | null;
    reporting?: ClientOperationsReportingRowPresentation | null;
  },
): number {
  const ar = a.reporting;
  const br = b.reporting;
  const aRank = ar?.priority_rank ?? ROW_TONE_PRIORITY.none;
  const bRank = br?.priority_rank ?? ROW_TONE_PRIORITY.none;
  if (aRank !== bRank) return aRank - bRank;
  const urgencyCount = (row: ClientOperationsReportingRowPresentation | null | undefined, tone: ClientOperationsReportingRowTone) => {
    if (!row) return 0;
    if (tone === 'overdue') return row.open_overdue_count;
    if (tone === 'urgent') return row.open_urgent_count;
    if (tone === 'warning') return row.open_warning_count;
    if (tone === 'payment_outstanding') return row.open_payment_outstanding_count;
    if (tone === 'neutral') return row.open_neutral_count;
    return 0;
  };
  const tone = ar?.row_tone ?? 'none';
  const byCount = urgencyCount(br, tone) - urgencyCount(ar, tone);
  if (byCount !== 0) return byCount;
  const aDue = ar?.earliest_open_due_date ?? '9999-12-31';
  const bDue = br?.earliest_open_due_date ?? '9999-12-31';
  if (aDue !== bDue) return aDue.localeCompare(bDue);
  const byName = String(a.client_name ?? '').localeCompare(String(b.client_name ?? ''), 'he');
  if (byName !== 0) return byName;
  return a.client_id.localeCompare(b.client_id);
}

function applyUnsubmittedCellTone(
  remainingTone: ClientOperationsReportingKpiCard['remaining_tone'],
  tone: ClientOperationsReportingCellPresentation['tone'] | undefined,
): ClientOperationsReportingKpiCard['remaining_tone'] {
  if (tone === 'overdue') return 'overdue';
  if (tone === 'urgent' && remainingTone !== 'overdue') return 'urgent';
  if (tone === 'warning' && remainingTone === 'neutral') return 'warning';
  return remainingTone;
}

function reportingKpiRowIsOfficeInactive(row: ReportingKpiRowInput): boolean {
  if (row.work_cells_enabled === false) return true;
  return row.row_work_state === 'inactive';
}

export function emptyReportingKpiClientFacts(): ReportingKpiClientFacts {
  return {
    annual_required: false,
    annual_submitted: false,
    capital_required: false,
    capital_submitted: false,
  };
}

function reportingKpiCellCounts(cell: { kpi_counts?: boolean; applicable?: boolean } | null | undefined): boolean {
  return cell?.kpi_counts === true;
}

export function buildReportingKpiCards(
  rows: ReportingKpiRowInput[],
  options?: {
    annualRows?: ReportingKpiRowInput[];
    annualTaxYear?: number;
    annualTaxYearOptions?: readonly number[];
    annualTaxYearDefault?: number;
  },
): ClientOperationsReportingKpiCard[] {
  const cards: ClientOperationsReportingKpiCard[] = [];
  for (const id of CLIENT_OPERATIONS_REPORTING_KPI_DISPLAY_ORDER) {
    let submitted = 0;
    let total = 0;
    let remainingTone: ClientOperationsReportingKpiCard['remaining_tone'] = 'neutral';
    const seen = new Set<string>();
    const valueKind = reportingKpiValueKind(id);
    const sourceRows = id === 'annual' && options?.annualRows ? options.annualRows : rows;

    if (id === 'payroll') {
      for (const [index, row] of sourceRows.entries()) {
        if (reportingKpiRowIsOfficeInactive(row)) continue;
        const cell = row.reporting?.cells?.payroll;
        if (!cell?.applicable) continue;
        const clientKey = reportingKpiClientKey(row, `__row_${index}`);
        if (seen.has(clientKey)) continue;
        seen.add(clientKey);
        total += 1;
      }
      cards.push({
        id,
        label_key: REPORTING_KPI_LABEL_KEYS[id],
        submitted_count: total,
        total_count: total,
        remaining_count: 0,
        remaining_tone: 'neutral',
        value_kind: valueKind,
      });
      continue;
    }

    if (id === 'annual' || id === 'capital_declaration') {
      for (const [index, row] of sourceRows.entries()) {
        if (reportingKpiRowIsOfficeInactive(row)) continue;
        const facts = row.reporting_kpi;
        const required = id === 'annual' ? Boolean(facts?.annual_required) : Boolean(facts?.capital_required);
        const done = id === 'annual' ? Boolean(facts?.annual_submitted) : Boolean(facts?.capital_submitted);
        if (!required) continue;
        const clientKey = reportingKpiClientKey(row, `__row_${index}`);
        if (seen.has(clientKey)) continue;
        seen.add(clientKey);
        total += 1;
        if (done) submitted += 1;
      }
    } else {
      const kinds = REPORTING_KPI_KINDS[id].filter((kind) => reportingKindAffectsFilingKpi(kind));
      for (const [index, row] of sourceRows.entries()) {
        if (reportingKpiRowIsOfficeInactive(row)) continue;
        const cells = row.reporting?.cells;
        if (!cells) continue;
        const clientKey = reportingKpiClientKey(row, `__row_${index}`);
        if (seen.has(clientKey)) continue;
        let matched = false;
        let rowSubmitted = true;
        for (const kind of kinds) {
          const cell = cells[REPORTING_KIND_COLUMN_KEY[kind]];
          if (!reportingKpiCellCounts(cell)) continue;
          matched = true;
          if (!cell.submitted) {
            rowSubmitted = false;
            remainingTone = applyUnsubmittedCellTone(remainingTone, cell.tone);
          }
        }
        if (!matched) continue;
        seen.add(clientKey);
        total += 1;
        if (rowSubmitted) submitted += 1;
      }
    }

    cards.push({
      id,
      label_key: REPORTING_KPI_LABEL_KEYS[id],
      submitted_count: submitted,
      total_count: total,
      remaining_count: Math.max(0, total - submitted),
      remaining_tone: remainingTone,
      value_kind: valueKind,
      ...(id === 'annual' && options?.annualTaxYear != null
        ? {
            annual_tax_year: options.annualTaxYear,
            annual_tax_year_options: [...(options.annualTaxYearOptions ?? [])],
            annual_tax_year_default: options.annualTaxYearDefault ?? options.annualTaxYear,
          }
        : {}),
    });
  }
  return cards;
}

export function cellHasPaymentOutstanding(
  cell: ClientOperationsReportingCellPresentation | null | undefined,
): boolean {
  if (!cell?.applicable || cell.payment_applies === false) return false;
  if (cell.payment_state === 'paid_in_full' || cell.payment_state === 'not_required') return false;
  if (cell.filing_detail?.chrome === 'filed_unpaid') return true;
  if (cell.payment_state === 'outstanding' || cell.payment_state === 'partially_paid') return true;
  // דווח without שולם: payment stays unknown until a payment command.
  return Boolean(cell.submitted && cell.payment_state === 'unknown');
}

export function rowMatchesReportingKpiFilter(
  row: ReportingKpiRowInput,
  kpiId: ClientOperationsReportingFilterId | null,
): boolean {
  if (!kpiId) return true;
  if (reportingKpiRowIsOfficeInactive(row)) return false;
  if (kpiId === 'annual') return Boolean(row.reporting_kpi?.annual_required);
  if (kpiId === 'capital_declaration') return Boolean(row.reporting_kpi?.capital_required);
  const cells = row.reporting?.cells;
  if (!cells) return false;
  if (kpiId === 'payroll') return Boolean(cells.payroll?.applicable);
  if (kpiId === CLIENT_OPERATIONS_PAYMENTS_OUTSTANDING_KPI_ID) {
    return Object.values(cells).some((cell) => cellHasPaymentOutstanding(cell));
  }
  const kinds =
    kpiId === 'withholding'
      ? (['income_tax_deductions', 'national_insurance_deductions'] as const)
      : isClientOperationsReportingKpiId(kpiId)
        ? REPORTING_KPI_KINDS[kpiId]
        : [];
  return kinds.some((kind) => {
    const cell = cells[REPORTING_KIND_COLUMN_KEY[kind]];
    return reportingKpiCellCounts(cell);
  });
}

export type PaymentsOutstandingPeriodFact = {
  period_key: string;
  canonical_id: string;
};

/**
 * Selected-period count of filed-unpaid VAT / income-tax-advance obligations.
 * A zero count means this period has none: unfiled overdue cells and kinds
 * without payment (payroll, NI, deductions) are excluded. Previous-period
 * facts fill the tooltip only and do not increment the count.
 */
export function buildPaymentsOutstandingKpi(input: {
  rows: ReportingKpiRowInput[];
  outstanding_period_facts: readonly PaymentsOutstandingPeriodFact[];
  selected_period_key: string;
}): ClientOperationsPaymentsOutstandingKpi {
  const seen = new Set<string>();
  let count = 0;
  for (const row of input.rows) {
    if (reportingKpiRowIsOfficeInactive(row)) continue;
    const cells = row.reporting?.cells;
    if (!cells) continue;
    const clientKey = reportingKpiClientKey(row, '');
    for (const cell of Object.values(cells)) {
      if (!cellHasPaymentOutstanding(cell)) continue;
      const obligation = String(cell.canonical_id || cell.obligation_id || cell.kind || '').trim();
      const identity = clientKey ? `${clientKey}::${obligation}` : obligation;
      if (!identity || seen.has(identity)) continue;
      seen.add(identity);
      count += 1;
    }
  }
  const periodKeys = new Set<string>();
  if (count > 0) periodKeys.add(input.selected_period_key);
  for (const fact of input.outstanding_period_facts) {
    if (
      fact.period_key === input.selected_period_key ||
      isOperationalPeriodKeyBefore(fact.period_key, input.selected_period_key)
    ) {
      periodKeys.add(fact.period_key);
    }
  }
  const tooltip_periods = [...periodKeys]
    .sort((a, b) => a.localeCompare(b))
    .map((period_key) => ({
      period_key,
      display_label: formatReportingPeriodDisplayLabel(period_key),
    }));
  return {
    id: CLIENT_OPERATIONS_PAYMENTS_OUTSTANDING_KPI_ID,
    label_key: CO_UI.reporting.kpi.paymentsOutstanding,
    count,
    remaining_tone: 'payment_outstanding',
    tooltip_key: CO_UI.reporting.kpi.paymentsOutstandingTooltip,
    tooltip_periods,
  };
}

export function formatReportingPeriodDisplayLabel(periodKey: string): string {
  const month = PERIOD_KEY_RE.exec(periodKey.trim());
  if (month) return `${month[2]}.${month[1]!.slice(2)}`;
  const pair = BIMONTHLY_VAT_PERIOD_RE.exec(periodKey.trim());
  if (pair) return `${pair[2]}.${pair[1]!.slice(2)}–${pair[3]}.${pair[1]!.slice(2)}`;
  const year = YEAR_KEY_RE.exec(periodKey.trim());
  if (year) return year[1]!;
  return periodKey;
}

function formatReportedOnDisplay(iso: string | null): string | null {
  if (!iso) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return match ? `${match[3]}.${match[2]}.${match[1]}` : null;
}

function filingPaymentSettled(state: ClientOperationsReportingPaymentState): boolean {
  return state === 'paid_in_full' || state === 'not_required';
}

/** Cell tooltip follows the three filing buttons: דווח / דווח ושולם. */
export function vatFilingChromeTooltipKey(
  chrome: ClientOperationsFrequencyCellChrome | null | undefined,
): string | null {
  if (chrome === 'filed_unpaid') return CO_UI.reporting.filing.report;
  if (chrome === 'filed_paid') return CO_UI.reporting.filing.reportAndPaid;
  return null;
}

export function filingKindAllowsCreateOnReport(
  kind: ClientOperationsReportingObligationKind,
): boolean {
  return kind === 'vat' || kind === 'income_tax_advance';
}

export function filingActionDisabledReasonKeys(input: {
  applicable: boolean;
  submitted: boolean;
  paid: boolean;
  can_report: boolean;
  can_report_and_pay: boolean;
  can_mark_paid: boolean;
}): {
  report_disabled_reason_key: string | null;
  report_and_pay_disabled_reason_key: string | null;
  paid_disabled_reason_key: string | null;
} {
  if (!input.applicable) {
    const key = CO_UI.reporting.filing.notApplicable;
    return {
      report_disabled_reason_key: key,
      report_and_pay_disabled_reason_key: key,
      paid_disabled_reason_key: key,
    };
  }
  return {
    report_disabled_reason_key: input.can_report
      ? null
      : input.submitted
        ? CO_UI.reporting.filing.alreadyFiled
        : CO_UI.reporting.filing.notReady,
    report_and_pay_disabled_reason_key: input.can_report_and_pay
      ? null
      : input.submitted
        ? CO_UI.reporting.filing.alreadyFiled
        : CO_UI.reporting.filing.notReady,
    paid_disabled_reason_key: input.can_mark_paid
      ? null
      : input.submitted
        ? CO_UI.reporting.filing.alreadyCompleted
        : CO_UI.reporting.filing.payRequiresFiling,
  };
}

function buildFilingDetail(input: {
  kind: ClientOperationsReportingObligationKind;
  applicable: boolean;
  submitted: boolean;
  tone: ClientOperationsReportingCellTone;
  periodKey: string;
  lastReportedAt: string | null;
  paymentClassification: TaxObligationPaymentClassification | null;
  paymentState: ClientOperationsReportingPaymentState;
  paymentApplies: boolean;
  canConfirmFiling: boolean;
  canClearFiling: boolean;
  obligationId?: string | null;
  obligationStatus?: string | null;
  materialWarning?: boolean;
  evidence?: readonly FilingEvidenceRow[];
  vatType?: string | null;
  declarationSquare?: 'none' | 'active' | 'filed_inactive' | 'historical_inactive';
}): ClientOperationsFilingDetail | null {
  if (input.kind !== 'vat' && input.kind !== 'income_tax_advance') return null;
  const paid = !input.paymentApplies || filingPaymentSettled(input.paymentState);
  const chrome: ClientOperationsFrequencyCellChrome = !input.applicable
    ? 'not_applicable'
    : !input.submitted
      ? input.tone === 'overdue'
        ? 'action_required'
        : 'pending'
      : paid
        ? 'filed_paid'
        : 'filed_unpaid';
  const canReport = selectedPeriodCanReport({
    kind: input.kind,
    applicable: input.applicable,
    submitted: input.submitted || input.declarationSquare === 'historical_inactive',
    obligation_id: input.obligationId ?? null,
    status: input.obligationStatus ?? null,
    canConfirmFiling: input.canConfirmFiling,
  });
  const canReportAndPay = canReport && input.paymentApplies;
  const canMarkPaid = input.applicable && input.submitted && input.paymentApplies && !paid;
  const disabledReasons = filingActionDisabledReasonKeys({
    applicable: input.applicable,
    submitted: input.submitted,
    paid,
    can_report: canReport,
    can_report_and_pay: canReportAndPay,
    can_mark_paid: canMarkPaid,
  });
  const patur = String(input.vatType ?? '').trim().toLowerCase() === 'patur';
  const square = input.declarationSquare ?? 'none';
  const declaration_mark: ClientOperationsDeclarationMark | null =
    patur && square !== 'none'
      ? {
          visible: true,
          chrome: square === 'filed_inactive' ? 'filed' : 'empty',
          interactive: square === 'active' && canReport,
          tooltip_key: CO_UI.reporting.cell.exemptDeclaration,
          show_identity: false,
        }
      : null;
  return {
    openable: declaration_mark ? declaration_mark.interactive : input.applicable,
    chrome,
    declaration_mark,
    period_key: input.periodKey,
    period_display: input.periodKey ? formatReportingPeriodDisplayLabel(input.periodKey) : '',
    filing_status_key: !input.applicable
      ? CO_UI.reporting.cell.notApplicable
      : input.submitted
        ? CO_UI.reporting.cell.submitted
        : CO_UI.reporting.cell.open,
    filed_on_display: input.submitted ? formatReportedOnDisplay(input.lastReportedAt) : null,
    submission_reference: null,
    payment_classification: input.paymentClassification,
    payment_state: input.paymentState,
    payment_applies: input.paymentApplies,
    can_confirm_filing: input.applicable && input.canConfirmFiling,
    can_clear_filing: input.applicable && input.canClearFiling,
    can_record_payment: input.applicable && input.paymentApplies && input.submitted && !paid,
    can_report: canReport,
    can_report_and_pay: canReportAndPay,
    can_mark_paid: canMarkPaid,
    report_disabled_reason_key: disabledReasons.report_disabled_reason_key,
    report_and_pay_disabled_reason_key: disabledReasons.report_and_pay_disabled_reason_key,
    paid_disabled_reason_key: disabledReasons.paid_disabled_reason_key,
    material_warning_key: input.materialWarning && input.applicable && !input.submitted
      ? CO_UI.reporting.filing.materialWarning
      : null,
    attachment_notice_key: CO_UI.reporting.filing.attachmentNotice,
    evidence: [...(input.evidence ?? [])],
    report_key: CO_UI.reporting.filing.report,
    report_and_paid_key: CO_UI.reporting.filing.reportAndPaid,
    paid_key: CO_UI.reporting.filing.paid,
    title_key: CO_UI.reporting.filing.title,
    client_key: CO_UI.reporting.filing.client,
    period_label_key: CO_UI.reporting.filing.period,
    frequency_key: CO_UI.reporting.filing.frequency,
    status_key: CO_UI.reporting.filing.status,
    confirm_action_key: CO_UI.reporting.filing.confirmAction,
    filed_on_key: CO_UI.reporting.filing.filedOn,
    reference_key: CO_UI.reporting.filing.reference,
    payment_status_key: CO_UI.reporting.filing.paymentStatus,
    not_recorded_key: CO_UI.reporting.filing.notRecorded,
    save_key: CO_UI.reporting.filing.save,
    cancel_key: CO_UI.reporting.filing.cancel,
  };
}

const NI_ACTION_RESOLVED_STATUSES = new Set([
  'paid_on_time',
  'paid_late',
  'reported_and_paid',
  'not_relevant',
]);

export function standingOrderCoversOperationalMonth(
  until: string | null | undefined,
  periodKey: string,
): boolean {
  const end = String(until ?? '').slice(0, 10);
  const period = String(periodKey ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(end) || !PERIOD_KEY_RE.test(period)) return false;
  const monthStart = `${period}-01`;
  const yearStart = `${end.slice(0, 4)}-01-01`;
  return monthStart >= yearStart && monthStart <= end;
}

export function parseSelfEmployedNiHandlingMethod(value: unknown): SelfEmployedNiHandlingMethod | null {
  const raw = String(value ?? '').trim();
  return (SELF_EMPLOYED_NI_HANDLING_METHODS as readonly string[]).includes(raw)
    ? (raw as SelfEmployedNiHandlingMethod)
    : null;
}

export function operationalPeriodYear(periodKey: string): number | null {
  const match = PERIOD_KEY_RE.exec(String(periodKey ?? '').trim());
  return match ? Number(match[1]) : null;
}

export function operationalPeriodMonth(periodKey: string): number | null {
  const match = PERIOD_KEY_RE.exec(String(periodKey ?? '').trim());
  return match ? Number(match[2]) : null;
}

export function isSelfEmployedNiJanuaryPeriod(periodKey: string): boolean {
  return operationalPeriodMonth(periodKey) === 1;
}

export function selfEmployedNiMethodInheritableToPeriod(
  sourcePeriodKey: string,
  targetPeriodKey: string,
): boolean {
  const sourceYear = operationalPeriodYear(sourcePeriodKey);
  const targetYear = operationalPeriodYear(targetPeriodKey);
  return sourceYear != null && targetYear != null && sourceYear === targetYear;
}

export function selfEmployedNiStandingOrderInheritableToPeriod(
  sourcePeriodKey: string,
  targetPeriodKey: string,
): boolean {
  return selfEmployedNiMethodInheritableToPeriod(sourcePeriodKey, targetPeriodKey);
}

function monthSettingPeriodKey(value: unknown): string | null {
  const period = String(value ?? '').trim();
  return PERIOD_KEY_RE.test(period) ? period : null;
}

export function resolveSelfEmployedNiHandlingMethod(input: {
  periodKey: string;
  standingOrderUntil?: string | null;
  monthSettings?: readonly SelfEmployedNiMonthSettingInput[] | null;
}): {
  method: SelfEmployedNiHandlingMethod | null;
  source: SelfEmployedNiHandlingMethodSource;
  standing_order_active: boolean;
  legacy_standing_until_ambiguous: boolean;
  january_confirmation_required: boolean;
} {
  const period = String(input.periodKey ?? '').trim();
  const unresolved = {
    method: null,
    source: 'unresolved' as const,
    standing_order_active: false,
    legacy_standing_until_ambiguous: false,
    january_confirmation_required: false,
  };
  if (!PERIOD_KEY_RE.test(period)) return unresolved;

  const settings = Array.isArray(input.monthSettings) ? input.monthSettings : [];
  const byPeriod = new Map<string, SelfEmployedNiHandlingMethod | null>();
  for (const row of settings) {
    const key = monthSettingPeriodKey(row?.period_key);
    if (!key) continue;
    byPeriod.set(key, parseSelfEmployedNiHandlingMethod(row.handling_method));
  }

  if (byPeriod.has(period)) {
    const explicit = byPeriod.get(period) ?? null;
    return {
      method: explicit,
      source: 'explicit',
      standing_order_active: explicit === 'standing_order',
      legacy_standing_until_ambiguous: false,
      january_confirmation_required: false,
    };
  }

  const year = operationalPeriodYear(period);
  const earlier = [...byPeriod.keys()].filter((key) => key < period).sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
  const sameYearEarlier = earlier.filter((key) => operationalPeriodYear(key) === year);
  for (const previousKey of sameYearEarlier) {
    const previousMethod = byPeriod.get(previousKey) ?? null;
    return {
      method: previousMethod,
      source: 'inherited',
      standing_order_active: previousMethod === 'standing_order',
      legacy_standing_until_ambiguous: false,
      january_confirmation_required: false,
    };
  }

  if (isSelfEmployedNiJanuaryPeriod(period)) {
    let suggested: SelfEmployedNiHandlingMethod | null = null;
    let source: SelfEmployedNiHandlingMethodSource = 'unresolved';
    for (const previousKey of earlier) {
      suggested = byPeriod.get(previousKey) ?? null;
      source = 'inherited';
      break;
    }
    const untilCovers = standingOrderCoversOperationalMonth(input.standingOrderUntil, period);
    if (suggested == null && untilCovers) {
      suggested = 'standing_order';
      source = 'standing_until';
    }
    return {
      method: suggested,
      source,
      standing_order_active: suggested === 'standing_order',
      legacy_standing_until_ambiguous: source === 'standing_until',
      january_confirmation_required: true,
    };
  }

  if (standingOrderCoversOperationalMonth(input.standingOrderUntil, period)) {
    return {
      method: 'standing_order',
      source: 'standing_until',
      standing_order_active: true,
      legacy_standing_until_ambiguous: true,
      january_confirmation_required: false,
    };
  }
  return unresolved;
}

function selfEmployedNiMonthlyStatusKey(
  method: SelfEmployedNiHandlingMethod | null,
  resolved: boolean,
): string {
  if (!method) return CO_UI.reporting.ni.methodUnresolved;
  if (method === 'standing_order') return CO_UI.reporting.ni.standingActive;
  if (method === 'client_pays') return CO_UI.reporting.ni.clientPays;
  return resolved ? CO_UI.reporting.ni.resolutionDone : CO_UI.reporting.ni.resolutionOpen;
}

function selfEmployedNiHandlingLabelKey(method: SelfEmployedNiHandlingMethod): string {
  if (method === 'standing_order') return CO_UI.reporting.ni.standingActive;
  if (method === 'client_pays') return CO_UI.reporting.ni.clientPays;
  return CO_UI.reporting.ni.manualMonthly;
}

export function selfEmployedNiActionResolved(status: string | null | undefined): boolean {
  return NI_ACTION_RESOLVED_STATUSES.has(String(status ?? '').trim());
}

export function selfEmployedNiOfficeReminderActive(input: {
  applicable: boolean;
  standingOrderUntil?: string | null;
  periodKey: string;
  today: string;
  obligationStatus: string | null | undefined;
  monthSettings?: readonly SelfEmployedNiMonthSettingInput[] | null;
}): boolean {
  if (!input.applicable) return false;
  const handling = resolveSelfEmployedNiHandlingMethod({
    periodKey: input.periodKey,
    standingOrderUntil: input.standingOrderUntil,
    monthSettings: input.monthSettings,
  });
  if (handling.january_confirmation_required) return false;
  if (handling.method === 'standing_order' || handling.method === 'client_pays') return false;
  if (selfEmployedNiActionResolved(input.obligationStatus)) return false;
  const period = String(input.periodKey ?? '').trim();
  const today = String(input.today ?? '').slice(0, 10);
  if (!PERIOD_KEY_RE.test(period) || !/^\d{4}-\d{2}-\d{2}$/.test(today)) return false;
  const threshold = `${period}-${String(SELF_EMPLOYED_NI_OFFICE_REMINDER_DAY).padStart(2, '0')}`;
  return today >= threshold;
}

export function selfEmployedNiStorageDate(periodKey: string): string | null {
  const match = PERIOD_KEY_RE.exec(String(periodKey ?? '').trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${match[1]}-${match[2]}-${String(last).padStart(2, '0')}`;
}

export function buildSelfEmployedNiOperations(input: {
  applicable: boolean;
  standingOrderUntil?: string | null;
  periodKey: string;
  today: string;
  obligationStatus: string | null | undefined;
  monthSettings?: readonly SelfEmployedNiMonthSettingInput[] | null;
}): ClientOperationsSelfEmployedNiOperations {
  const applicable = input.applicable;
  const handling = resolveSelfEmployedNiHandlingMethod({
    periodKey: input.periodKey,
    standingOrderUntil: input.standingOrderUntil,
    monthSettings: input.monthSettings,
  });
  const resolved = selfEmployedNiActionResolved(input.obligationStatus);
  const canConfirmMonthHandled =
    applicable && handling.method === 'manual_monthly' && !resolved && !handling.january_confirmation_required;
  const officeReminder = selfEmployedNiOfficeReminderActive(input);
  return {
    applicable,
    openable: applicable,
    period_key: input.periodKey,
    period_display: input.periodKey ? formatReportingPeriodDisplayLabel(input.periodKey) : '',
    handling_method: handling.method,
    handling_method_source: handling.source,
    legacy_standing_until_ambiguous: handling.legacy_standing_until_ambiguous,
    january_confirmation_required: handling.january_confirmation_required,
    ni_indicator_alert: handling.january_confirmation_required || officeReminder,
    handling_options: SELF_EMPLOYED_NI_HANDLING_METHODS.map((id) => ({
      id,
      label_key: selfEmployedNiHandlingLabelKey(id),
      selected: handling.method === id,
    })),
    standing_order_active: handling.standing_order_active,
    standing_order_status_key: handling.standing_order_active
      ? CO_UI.reporting.ni.standingActive
      : handling.method
        ? selfEmployedNiHandlingLabelKey(handling.method)
        : CO_UI.reporting.ni.methodUnresolved,
    standing_order_provenance: 'office_recorded',
    bank_verified: false,
    authority_verified: false,
    statutory_deadline: false,
    office_reminder: officeReminder,
    reminder_day: SELF_EMPLOYED_NI_OFFICE_REMINDER_DAY,
    action_resolved: resolved,
    action_status_key: selfEmployedNiMonthlyStatusKey(handling.method, resolved),
    can_set_standing_order: applicable,
    can_set_handling_method: applicable,
    can_confirm_manual_resolution: canConfirmMonthHandled,
    can_confirm_month_handled: canConfirmMonthHandled,
    title_key: CO_UI.reporting.ni.title,
    client_details_key: CO_UI.reporting.ni.clientDetails,
    client_key: CO_UI.reporting.ni.client,
    month_key: CO_UI.reporting.ni.month,
    amount_key: CO_UI.reporting.ni.amount,
    handling_title_key: CO_UI.reporting.ni.handlingTitle,
    office_note_key: CO_UI.reporting.ni.standingOffice,
    resolution_key: CO_UI.reporting.ni.resolution,
    confirm_resolution_key: CO_UI.reporting.ni.monthHandled,
    month_handled_key: CO_UI.reporting.ni.monthHandled,
    save_key: CO_UI.reporting.ni.save,
    cancel_key: CO_UI.reporting.ni.cancel,
  };
}

export function isAuthoritativeLegalOverdue(dueDate: string | null | undefined, today: string): boolean {
  const due = String(dueDate ?? '').slice(0, 10);
  if (!due) return false;
  const days = calendarDaysUntilDue(due, today);
  return days != null && days < 0;
}

export function formatReportingCalendarDueDisplay(input: {
  vat_due_type: string | null | undefined;
  filing_due_date: string | null | undefined;
}): string | null {
  const dueType = String(input.vat_due_type ?? '')
    .trim()
    .toLowerCase();
  if (dueType === 'not_relevant' || dueType === '') return null;
  if (dueType === 'pcn') return 'PCN';
  const due = String(input.filing_due_date ?? '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) return null;
  return `${due.slice(8, 10)}.${due.slice(5, 7)}.${due.slice(0, 4)}`;
}

export function isOperationalPeriodKeyBefore(left: string, right: string): boolean {
  const a = left.trim();
  const b = right.trim();
  if (PERIOD_KEY_RE.test(a) && PERIOD_KEY_RE.test(b)) return a < b;
  if (YEAR_KEY_RE.test(a) && PERIOD_KEY_RE.test(b)) return a < b.slice(0, 4) || (a === b.slice(0, 4) && false);
  if (PERIOD_KEY_RE.test(a) && YEAR_KEY_RE.test(b)) return a.slice(0, 4) < b;
  return a < b;
}

export function vatBimonthlyObligationMatchesOperationalPeriod(
  obligationPeriodKey: string,
  operationalPeriodKey: string,
): boolean {
  const m = BIMONTHLY_VAT_PERIOD_RE.exec(obligationPeriodKey.trim());
  if (!m) return obligationPeriodKey === operationalPeriodKey;
  const endKey = `${m[1]}-${m[3]}`;
  return endKey === operationalPeriodKey;
}

/**
 * Period keys that may already exist in `client_obligations` for one operational tab.
 * Canonical pair `YYYY-MM-MM` first, then pair-end `YYYY-MM`, then Country Pack pair-start `YYYY-MM`.
 * Odd bimonthly months are not a VAT filing tab.
 */
export type ExemptDeclarationTabPresentation = {
  tax_year: number | null;
  applicable: boolean;
  square: 'none' | 'active' | 'filed_inactive' | 'historical_inactive';
  tooltip_key: string | null;
  kpi_counts: boolean;
};

/**
 * Selected-tab presentation for הצהרת עוסק פטור.
 * The square replaces identity פטור; backend never asks the UI to show both.
 * New obligation originates on December Y / January Y+1 only.
 * Other months show a square only when a real unfiled obligation fact exists.
 *
 * `last_reported_at` is the accountant clock (display only). It never owns the
 * operational tab and never cancels a confirmed filing status. Tab membership
 * is `operational_period_key` + obligation identity; submitted comes from
 * obligation status.
 */
export function resolveExemptDeclarationTabPresentation(input: {
  operational_period_key: string;
  submitted: boolean;
  has_obligation_fact: boolean;
  last_reported_at?: string | null | undefined;
}): ExemptDeclarationTabPresentation {
  const taxYear = osekPaturDeclarationTaxYear(input.operational_period_key);
  if (taxYear == null) {
    return { tax_year: null, applicable: false, square: 'none', tooltip_key: null, kpi_counts: false };
  }
  const tooltip_key = CO_UI.reporting.cell.exemptDeclaration;
  const originates = isVatPaturApplicableForOperationalPeriod(input.operational_period_key);
  const inWindow =
    originates || input.has_obligation_fact || exemptDeclarationInventWithoutFact(input.operational_period_key);
  if (!inWindow) {
    return { tax_year: taxYear, applicable: false, square: 'none', tooltip_key: null, kpi_counts: false };
  }
  if (input.submitted) {
    return { tax_year: taxYear, applicable: true, square: 'filed_inactive', tooltip_key, kpi_counts: true };
  }
  return { tax_year: taxYear, applicable: true, square: 'active', tooltip_key, kpi_counts: true };
}

export function vatObligationPeriodKeysForOperationalPeriod(
  vatFrequency: string | null | undefined,
  operationalPeriodKey: string,
  vatType?: string | null,
): string[] {
  const parsed = parseReportingPeriodKey(operationalPeriodKey);
  if (!parsed) return [];
  if (String(vatType ?? '').trim().toLowerCase() === 'patur') {
    const taxYear = osekPaturDeclarationTaxYear(operationalPeriodKey);
    if (taxYear == null) return [];
    return [String(taxYear), `${taxYear}-12`, `${taxYear + 1}-01`];
  }
  const freq = normalizeVatFrequency(vatFrequency);
  if (freq === 'monthly') return [operationalPeriodKey];
  const evenMonth = parsed.month % 2 === 0;
  if (freq === 'bi_monthly' && !evenMonth) return [];
  if (freq === 'bi_monthly') {
    const start = String(parsed.month - 1).padStart(2, '0');
    const end = String(parsed.month).padStart(2, '0');
    const pair = `${parsed.year}-${start}-${end}`;
    const pairStart = `${parsed.year}-${start}`;
    return [pair, operationalPeriodKey, pairStart];
  }
  return [operationalPeriodKey];
}

export function vatReportingCanonicalAliases(input: {
  canonicalId: string;
  vatFrequency?: string | null;
  vatType?: string | null;
  operationalPeriodKey: string;
  obligationPeriodKey?: string | null;
}): string[] {
  const ids = new Set<string>();
  const add = (value: string | null | undefined) => {
    const next = String(value ?? '').trim();
    if (next) ids.add(next);
  };
  add(input.canonicalId);
  if (input.obligationPeriodKey) add(`vat_report::${input.obligationPeriodKey}`);
  const patur = String(input.vatType ?? '').trim().toLowerCase() === 'patur';
  for (const key of vatObligationPeriodKeysForOperationalPeriod(
    input.vatFrequency,
    input.operationalPeriodKey,
    input.vatType,
  )) {
    add(`vat_report::${key}`);
    if (patur) {
      add(`exempt_declaration::${key}`);
      add(`osek_patur_declaration::${key}`);
    }
  }
  return [...ids];
}

export function obligationIdentityKey(obligationType: string, periodKey: string): string {
  return `${obligationType}::${periodKey}`;
}

/** Identities outside the current relevant set must remain untouched by recompute. */
export function historicalObligationIdentitiesToPreserve(input: {
  existingKeys: readonly string[];
  currentRelevantKeys: ReadonlySet<string>;
}): string[] {
  return input.existingKeys.filter((key) => !input.currentRelevantKeys.has(key));
}

/**
 * Selected filing-modal tab is independently fileable. An unfiled prior period
 * is never a gate. Missing obligation still allows דווח / דווח ושולם for kinds
 * that create-on-report (VAT, income-tax advance). Inactive unfiled rows are
 * fileable by that same command; submitted, paid, closed, and N/A stay preserved.
 */
export function selectedPeriodCanReport(input: {
  kind: ClientOperationsReportingObligationKind;
  applicable: boolean;
  submitted: boolean;
  obligation_id: string | null;
  status?: string | null;
  canConfirmFiling?: boolean;
}): boolean {
  if (input.applicable !== true || input.submitted === true) return false;
  if (isFilingNotApplicableStatus(input.status)) return false;
  if (input.canConfirmFiling === true) return true;
  if (!filingKindAllowsCreateOnReport(input.kind)) return false;
  if (!input.obligation_id) return true;
  return canManuallyConfirmFiling(input.status);
}

export function vatSelectedPeriodCanReport(input: {
  applicable: boolean;
  submitted: boolean;
  obligation_id: string | null;
  status?: string | null;
}): boolean {
  return selectedPeriodCanReport({
    kind: 'vat',
    applicable: input.applicable,
    submitted: input.submitted,
    obligation_id: input.obligation_id,
    status: input.status,
  });
}

export function vatSelectedPeriodCanReportWithoutObligation(input: {
  applicable: boolean;
  submitted: boolean;
  obligation_id: string | null;
}): boolean {
  return input.applicable === true && input.submitted !== true && !input.obligation_id;
}

export function normalizeVatFrequency(vatFrequency: string | null | undefined): 'monthly' | 'bi_monthly' | null {
  const freq = String(vatFrequency ?? '')
    .trim()
    .toLowerCase()
    .replace(/[־–—]/g, '-')
    .replace(/\s+/g, ' ');
  if (freq === 'monthly' || freq === 'חודשי') return 'monthly';
  if (
    freq === 'bi_monthly' ||
    freq === 'bimonthly' ||
    freq === 'bi-monthly' ||
    freq === 'דו חודשי' ||
    freq === 'דו-חודשי'
  ) {
    return 'bi_monthly';
  }
  return null;
}

export function pickVatObligationFactForFrequency<
  T extends {
    obligation_type: string;
    period_key: string;
    status?: string | null;
    is_active?: boolean | null;
  },
>(
  facts: readonly T[],
  operationalPeriodKey: string,
  vatFrequency?: string | null,
  vatType?: string | null,
): T | null {
  const keys = vatObligationPeriodKeysForOperationalPeriod(vatFrequency, operationalPeriodKey, vatType);
  if (!keys.length) return null;
  const rank = new Map(keys.map((key, index) => [key, index]));
  const patur = String(vatType ?? '').trim().toLowerCase() === 'patur';
  const taxYear = patur ? osekPaturDeclarationTaxYear(operationalPeriodKey) : null;
  const matches = facts.filter((f) => {
    if (patur) {
      if (taxYear == null) return false;
      const yearKey = String(taxYear);
      const aliases = f.period_key === yearKey || f.period_key === `${taxYear}-12` || f.period_key === `${taxYear + 1}-01`;
      if (f.obligation_type === 'exempt_declaration' || f.obligation_type === 'osek_patur_declaration') {
        return aliases;
      }
      // Year-identity leftover only. Monthly vat_report YYYY-MM is not the annual declaration.
      return f.obligation_type === 'vat_report' && f.period_key === yearKey;
    }
    return (
      (f.obligation_type === 'vat_report' ||
        f.obligation_type === 'exempt_declaration' ||
        f.obligation_type === 'osek_patur_declaration') &&
      rank.has(f.period_key)
    );
  });
  if (!matches.length) return null;
  return [...matches].sort((a, b) => {
    const submittedDelta =
      Number(isFilingSubmittedStatus(b.status)) - Number(isFilingSubmittedStatus(a.status));
    if (submittedDelta !== 0) return submittedDelta;
    const activeDelta = Number(obligationFactIsActive(b.is_active)) - Number(obligationFactIsActive(a.is_active));
    if (activeDelta !== 0) return activeDelta;
    return (rank.get(a.period_key) ?? 99) - (rank.get(b.period_key) ?? 99);
  })[0]!;
}

export function vatFilingPeriodIdentityForOperationalPeriod(input: {
  vat_frequency: string | null | undefined;
  operational_period_key: string;
  vat_type?: string | null | undefined;
}): { period_key: string } | null {
  if (String(input.vat_type ?? '').trim().toLowerCase() === 'patur') {
    const taxYear = osekPaturDeclarationTaxYear(input.operational_period_key);
    return taxYear == null ? null : { period_key: String(taxYear) };
  }
  const freq = normalizeVatFrequency(input.vat_frequency);
  const parsed = parseReportingPeriodKey(input.operational_period_key);
  if (!parsed || !freq) return null;
  if (freq === 'monthly') return { period_key: input.operational_period_key };
  if (parsed.month % 2 !== 0) return null;
  const startMonth = parsed.month - 1;
  return {
    period_key: `${parsed.year}-${String(startMonth).padStart(2, '0')}-${String(parsed.month).padStart(2, '0')}`,
  };
}

export function canonicalVatObligationId(input: {
  obligationPeriodKey: string | null;
  operationalPeriodKey: string;
  vatFrequency: string | null | undefined;
  vatType?: string | null | undefined;
}): string {
  if (String(input.vatType ?? '').trim().toLowerCase() === 'patur') {
    const taxYear = osekPaturDeclarationTaxYear(input.operationalPeriodKey);
    if (taxYear != null) return `exempt_declaration::${taxYear}`;
  }
  if (input.obligationPeriodKey && BIMONTHLY_VAT_PERIOD_RE.test(input.obligationPeriodKey)) {
    return `vat_report::${input.obligationPeriodKey}`;
  }
  const identity = vatFilingPeriodIdentityForOperationalPeriod({
    vat_frequency: input.vatFrequency,
    operational_period_key: input.operationalPeriodKey,
    vat_type: input.vatType,
  });
  if (identity) return `vat_report::${identity.period_key}`;
  return `vat_report::${input.operationalPeriodKey}`;
}

export function resolveVatCalendarLookupPeriodKey(input: {
  vat_frequency: string | null | undefined;
  operational_period_key: string;
}): string | null {
  const freq = normalizeVatFrequency(input.vat_frequency);
  if (freq === 'monthly') return input.operational_period_key;
  if (freq === 'bi_monthly') {
    const parsed = parseReportingPeriodKey(input.operational_period_key);
    if (!parsed || parsed.month % 2 !== 0) return null;
    return input.operational_period_key;
  }
  return null;
}

export function resolveVatCalendarObligationKey(input: {
  vat_type: string | null | undefined;
  vat_due_type: string | null | undefined;
}): string | null {
  return resolveVatObligationKeyFromClientTaxSettings({
    vat_type: input.vat_type,
    vat_due_type: input.vat_due_type,
  });
}

export function lookupCalendarDueDate(
  entries: ReadonlyMap<string, string>,
  obligationKey: string | null,
  reportingPeriodKey: string | null,
): string | null {
  if (!obligationKey || !reportingPeriodKey) return null;
  return entries.get(`${obligationKey}::${reportingPeriodKey}`) ?? null;
}

export function calendarDueMapKey(obligationKey: string, reportingPeriodKey: string): string {
  return `${obligationKey}::${reportingPeriodKey}`;
}

export function incomeTaxAdvancesCalendarKey(): string {
  return incomeTaxAdvancesObligationKey();
}

export function incomeTaxDeductionsCalendarKey(): string {
  return incomeTaxDeductionsObligationKey();
}

/**
 * Periodic 100/102 due day. Same cutoff already used for NI deductions
 * paid_on_time vs paid_late. Not Reporting Calendar (NI is refused there).
 */
export const NATIONAL_INSURANCE_DEDUCTIONS_PERIODIC_DUE_DAY = 15;

/** 15th of the month after the selected tab period (YYYY-MM), independent of Date.now(). */
export function nationalInsuranceDeductionsPeriodicDueDate(
  operationalPeriodKey: string,
): string | null {
  const match = PERIOD_KEY_RE.exec(String(operationalPeriodKey ?? '').trim());
  if (!match) return null;
  let year = Number(match[1]);
  let month = Number(match[2]) + 1;
  if (month > 12) {
    month = 1;
    year += 1;
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(NATIONAL_INSURANCE_DEDUCTIONS_PERIODIC_DUE_DAY).padStart(2, '0')}`;
}

export function annualAppliesToOperationalPeriod(input: {
  due_date: string | null;
  operational_period_key: string;
}): boolean {
  const due = String(input.due_date ?? '').slice(0, 7);
  return Boolean(due) && due === input.operational_period_key;
}

export function pickObligationForKind(
  facts: readonly ClientOperationsReportingFilingFact[],
  kind: ClientOperationsReportingObligationKind,
  operationalPeriodKey: string,
  vatFrequency?: string | null,
  vatType?: string | null,
): ClientOperationsReportingFilingFact | null {
  const types = obligationTypesForKind(kind);
  const matches = facts.filter((f) => types.includes(f.obligation_type));
  if (kind === 'vat') {
    return pickVatObligationFactForFrequency(matches, operationalPeriodKey, vatFrequency, vatType);
  }
  if (kind === 'annual') {
    return (
      matches.find((f) => annualAppliesToOperationalPeriod({ due_date: f.due_date, operational_period_key: operationalPeriodKey })) ??
      null
    );
  }
  return matches.find((f) => f.period_key === operationalPeriodKey) ?? null;
}

export function obligationTypesForKind(kind: ClientOperationsReportingObligationKind): string[] {
  switch (kind) {
    case 'vat':
      return ['vat_report', 'exempt_declaration', 'osek_patur_declaration'];
    case 'income_tax_advance':
      return ['income_tax_advance'];
    case 'payroll':
      return ['payroll_data', 'payroll_submission'];
    case 'national_insurance':
      return ['national_insurance_self_employed_payment'];
    case 'income_tax_deductions':
      return ['income_tax_deductions'];
    case 'national_insurance_deductions':
      return [];
    case 'annual':
      return ['annual_report'];
  }
}

export function buildReportingCellInputFromFacts(input: {
  kind: ClientOperationsReportingObligationKind;
  applicable: boolean;
  configured?: boolean;
  submittedOverride?: boolean | null;
  notApplicableOverride?: boolean;
  operationalPeriodKey: string;
  vatFrequency?: string | null;
  vatType?: string | null;
  facts: readonly ClientOperationsReportingFilingFact[];
  calendarDueDate: string | null;
  paymentClassification?: TaxObligationPaymentClassification | null;
  paymentDueDate?: string | null;
  kpi_counts?: boolean;
}): ClientOperationsReportingCellInput {
  const fact = pickObligationForKind(
    input.facts,
    input.kind,
    input.operationalPeriodKey,
    input.vatFrequency,
    input.vatType,
  );
  const notApplicable =
    input.notApplicableOverride === true || isFilingNotApplicableStatus(fact?.status);
  const patur = String(input.vatType ?? '').trim().toLowerCase() === 'patur' && input.kind === 'vat';
  const submittedRaw =
    input.submittedOverride != null
      ? Boolean(input.submittedOverride)
      : isFilingSubmittedStatus(fact?.status);
  const exemptTab = patur
    ? resolveExemptDeclarationTabPresentation({
        operational_period_key: input.operationalPeriodKey,
        submitted: submittedRaw,
        has_obligation_fact: Boolean(fact),
        last_reported_at: fact?.last_reported_at ?? null,
      })
    : null;
  const applicable = (exemptTab ? exemptTab.applicable : input.applicable) && !notApplicable;
  const submitted = exemptTab
    ? Boolean(applicable && exemptTab.square === 'filed_inactive')
    : Boolean(applicable && submittedRaw);
  const dueDate =
    reportingKindIsInformational(input.kind) || exemptTab?.square === 'historical_inactive'
      ? null
      : input.calendarDueDate
        ? String(input.calendarDueDate).slice(0, 10)
        : null;
  const canonicalId =
    input.kind === 'vat'
      ? canonicalVatObligationId({
          obligationPeriodKey: fact?.period_key ?? null,
          operationalPeriodKey: input.operationalPeriodKey,
          vatFrequency: input.vatFrequency,
          vatType: input.vatType,
        })
      : input.kind === 'annual'
        ? `annual_report::${(fact?.period_key || dueDate?.slice(0, 4) || input.operationalPeriodKey.slice(0, 4))}`
        : `${input.kind}::${input.operationalPeriodKey}`;
  return {
    kind: input.kind,
    applicable,
    configured: Boolean(input.configured ?? input.applicable),
    submitted,
    vat_type: input.vatType ?? null,
    declaration_square: exemptTab?.square,
    kpi_counts:
      input.kpi_counts === false
        ? false
        : exemptTab
          ? exemptTab.kpi_counts && applicable
          : applicable,
    not_applicable_terminal: notApplicable,
    due_date: applicable ? dueDate : null,
    canonical_id: canonicalId,
    obligation_id: fact?.obligation_id ?? null,
    obligation_status: fact?.status ?? null,
    can_mark_submitted: Boolean(
      applicable &&
        (!exemptTab || (exemptTab.square === 'active' && !submittedRaw)) &&
        fact?.obligation_id &&
        obligationFactIsActive(fact.is_active) &&
        !submitted &&
        (input.kind === 'vat' || input.kind === 'income_tax_advance'
          ? canManuallyConfirmFiling(fact.status)
          : canMarkObligationSubmitted(fact.status)),
    ),
    material_warning: Boolean(
      applicable &&
        (input.kind === 'vat' || input.kind === 'income_tax_advance') &&
        filingMaterialWarning(fact?.status),
    ),
    can_mark_not_submitted: Boolean(
      applicable && fact?.obligation_id && obligationFactIsActive(fact.is_active) && submitted,
    ),
    last_reported_at: fact?.last_reported_at ?? null,
    operational_period_key: input.operationalPeriodKey,
    payment_classification: input.paymentClassification ?? null,
    payment_due_date: input.paymentDueDate ?? null,
    payment_applies:
      paymentAppliesForReportingKind(input.kind) &&
      String(input.vatType ?? '').trim().toLowerCase() !== 'patur',
  };
}

export function resolvePreviousPeriodVatCalendarDue(input: {
  vat_frequency: string | null | undefined;
  vat_type: string | null | undefined;
  vat_due_type: string | null | undefined;
  operational_period_key: string;
  calendarDueByKey: ReadonlyMap<string, string>;
}): string | null {
  const lookup = resolveVatCalendarLookupPeriodKey({
    vat_frequency: input.vat_frequency,
    operational_period_key: input.operational_period_key,
  });
  const obligationKey = resolveVatCalendarObligationKey({
    vat_type: input.vat_type,
    vat_due_type: input.vat_due_type,
  });
  return lookupCalendarDueDate(input.calendarDueByKey, obligationKey, lookup);
}

export type ClientOperationsPreviousPeriodFact = {
  period_key: string;
  navigate_period_key: string;
  kind: 'month' | 'year';
  applicable_incomplete: boolean;
  overdue: boolean;
};

export function buildPreviousIncompletePeriods(input: {
  selected_period_key: string;
  facts: readonly ClientOperationsPreviousPeriodFact[];
}): ClientOperationsReportingPreviousPeriods {
  const byKey = new Map<string, ClientOperationsReportingPreviousPeriodItem>();
  for (const fact of input.facts) {
    if (!fact.applicable_incomplete) continue;
    if (!isOperationalPeriodKeyBefore(fact.period_key, input.selected_period_key) && fact.kind === 'month') {
      continue;
    }
    if (fact.kind === 'year') {
      const year = Number(fact.period_key);
      const selectedYear = Number(input.selected_period_key.slice(0, 4));
      if (!Number.isFinite(year) || year > selectedYear) continue;
      if (year === selectedYear && PERIOD_KEY_RE.test(input.selected_period_key)) {
        // Year-identity still open is previous only when its navigate month is before the selected tab.
        if (!isOperationalPeriodKeyBefore(fact.navigate_period_key, input.selected_period_key)) continue;
      }
    }
    const existing = byKey.get(fact.period_key);
    if (existing) {
      existing.overdue = existing.overdue || fact.overdue;
      continue;
    }
    byKey.set(fact.period_key, {
      period_key: fact.period_key,
      navigate_period_key: fact.navigate_period_key,
      display_label: formatReportingPeriodDisplayLabel(fact.period_key),
      kind: fact.kind,
      incomplete: true,
      overdue: fact.overdue,
    });
  }
  const periods = [...byKey.values()].sort((a, b) => {
    if (a.period_key === b.period_key) return 0;
    return a.period_key.localeCompare(b.period_key);
  });
  return {
    incomplete_count: periods.length,
    overdue_count: periods.filter((p) => p.overdue).length,
    periods,
  };
}

export function reportingSortIdFromQuery(sortBy: string | null | undefined): ClientOperationsReportingSortId {
  const raw = String(sortBy ?? '').trim();
  if (raw === 'client_name') return 'client_name';
  if (raw === 'period_created' || raw === 'folder') return 'period_created';
  return 'priority';
}

export function buildReportingSortOptions(): Array<{
  id: ClientOperationsReportingSortId;
  label_key: string;
}> {
  return [
    { id: 'priority', label_key: CO_UI.reporting.sortPriority },
    { id: 'client_name', label_key: CO_UI.reporting.sortClientName },
  ];
}

export function buildReportingDashboard(input: {
  rows: ReportingKpiRowInput[];
  previous_periods: ClientOperationsReportingPreviousPeriods;
  sort_by: string | null | undefined;
  kpi_filter: string | null | undefined;
  selected_period_key?: string | null;
  outstanding_period_facts?: readonly PaymentsOutstandingPeriodFact[];
  annual_rows?: ReportingKpiRowInput[];
  annual_tax_year?: number;
  annual_tax_year_options?: readonly number[];
  annual_tax_year_default?: number;
}): ClientOperationsReportingDashboard {
  return {
    kpi_cards: buildReportingKpiCards(input.rows, {
      annualRows: input.annual_rows,
      annualTaxYear: input.annual_tax_year,
      annualTaxYearOptions: input.annual_tax_year_options,
      annualTaxYearDefault: input.annual_tax_year_default,
    }),
    payments_outstanding_kpi: buildPaymentsOutstandingKpi({
      rows: input.rows,
      outstanding_period_facts: input.outstanding_period_facts ?? [],
      selected_period_key: input.selected_period_key ?? '',
    }),
    previous_periods: input.previous_periods,
    sort_options: buildReportingSortOptions(),
    active_sort: reportingSortIdFromQuery(input.sort_by),
    active_kpi_filter: isClientOperationsReportingFilterId(input.kpi_filter) ? input.kpi_filter : null,
  };
}
