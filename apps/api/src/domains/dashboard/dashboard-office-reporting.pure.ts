/**
 * Dashboard reporting summary.
 *
 * VAT / advances / deductions / NI withholdings: unique clients with applicable,
 * unfiled Country Pack / Reporting Calendar legal due dates.
 *
 * Annual report / capital declaration: unique clients from Client Operations
 * canonical operational dates (`resolveAnnualOperationalDateForPeriod`) and
 * filing status. Those dates are accountant-managed office targets, not
 * Reporting Calendar legal due dates and not Work Engine SLA.
 *
 * Does not invent statutory days, zero deadlines, tax payment, or missing docs.
 * Does not treat ביטוח לאומי עצמאי as a legislative filing debt.
 */
import {
  REPORTING_OBLIGATION_KEYS,
  biMonthlyVatPairEndPeriodKey,
  buildReportingPeriodKey,
  formatFilingDueDateDisplay,
  hebrewMonthLabel,
  isFilingDueDateAfterReportingPeriodEnd,
  isNationalInsuranceObligationKey,
  isReportingObligationKey,
  isVatReportingPeriodApplicable,
  parseReportingPeriodKey,
  resolveVatObligationKeyFromClientTaxSettings,
  type ReportingObligationKey,
} from '../country-pack/reporting-calendar.pure.js';
import {
  isIncomeTaxFrequencyApplicableForOperationalPeriod,
  resolveIncomeTaxDeductionsApplicability,
} from '../client-operations/client-operations-operational-period.pure.js';
import {
  resolveAnnualOperationalDateForPeriod,
  type AnnualDateRevision,
} from '../client-operations/client-operations-annual-capital-operational.pure.js';
import { resolveVatOperationalCalendarLookupPeriodKey } from '../client-operations/client-operations-client-quick-profile.pure.js';
import { vatPeriodIdentityForSelectedPeriod } from '../client-operations/client-operations-reporting-due.pure.js';

export const DASHBOARD_REPORTING_UPCOMING_WINDOW_DAYS = 60;

export const DASHBOARD_REPORTING_CATEGORIES = [
  'vat',
  'income_tax_advances',
  'income_tax_deductions',
  'national_insurance_deductions',
  'annual_report',
  'capital_declaration',
] as const;

export type DashboardReportingCategory = (typeof DASHBOARD_REPORTING_CATEGORIES)[number];

export const DASHBOARD_UPCOMING_REPORTING_CATEGORIES: readonly DashboardReportingCategory[] =
  DASHBOARD_REPORTING_CATEGORIES;

export const DASHBOARD_OVERDUE_REPORTING_CATEGORIES: readonly DashboardReportingCategory[] =
  DASHBOARD_REPORTING_CATEGORIES;

const ANNUAL_CALENDAR_KEYS = new Set(['annual_report', 'capital_declaration']);
const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

export type DashboardReportingCalendarEntry = {
  obligation_key: string;
  reporting_period_key: string;
  filing_due_date: string;
};

export type DashboardReportingClientTax = {
  client_id: string;
  display_name: string;
  vat_type: string | null;
  vat_due_type: string | null;
  vat_frequency: string | null;
  income_tax_advance_enabled: boolean;
  income_tax_advance_frequency: string | null;
  income_tax_deductions_enabled: boolean;
  income_tax_deductions_frequency: string | null;
  income_tax_deductions_file_number?: string | null;
  income_tax_deductions_handling?: string | null;
  national_insurance_deductions_file_number?: string | null;
  created_at?: string | null;
  ended_at?: string | null;
};

export type DashboardReportingFiling = {
  client_id: string;
  category_key: DashboardReportingCategory;
  reporting_period_key: string;
};

/** Accountant-managed Client Operations control dates — not Reporting Calendar legal due dates. */
export type DashboardOfficeControlDeadline = {
  client_id: string;
  category_key: 'annual_report' | 'capital_declaration';
  operational_target_date: string | null;
  filed: boolean;
  tax_year?: number | null;
  instance_id?: string | null;
};

export type DashboardOfficeControlSourceRow = {
  client_id: string;
  category_key: 'annual_report' | 'capital_declaration';
  operational_target_date: string | null;
  status: string | null;
  tax_year?: number | null;
  instance_id?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
};

export type DashboardOfficeControlSubmission = {
  client_id: string;
  tab_scope: 'annual_report' | 'capital_declaration';
  tax_year?: number | null;
  instance_id?: string | null;
  submitted_on: string | null;
};

export type DashboardReportingLiveClient = {
  client_id: string;
  display_name: string;
};

export type DashboardReportingGroup = {
  obligation_key: ReportingObligationKey;
  reporting_period_key: string;
  filing_due_date: string;
  client_ids: string[];
};

export type DashboardReportingTiming = 'upcoming' | 'due_today' | 'overdue';

export type DashboardReportingObligationFact = {
  client_id: string;
  category_key: DashboardReportingCategory;
  reporting_period_key: string | null;
  filing_due_date: string;
  obligation_key: string;
  tax_year: number | null;
  instance_id: string | null;
  pair: boolean;
  /** Canonical Client Operations tab (even month for bi-monthly). Null for annual/capital. */
  operational_tab_key: string | null;
};

export type DashboardReportingCategorySummary = {
  category_key: DashboardReportingCategory;
  clients_count: number;
  client_ids: string[];
  nearest_filing_due_date: string | null;
  nearest_reporting_period_key: string | null;
  nearest_obligation_key: string | null;
  facts: DashboardReportingObligationFact[];
};

export type DashboardReportingSummaries = {
  upcoming: DashboardReportingCategorySummary[];
  overdue: DashboardReportingCategorySummary[];
};

const FILED_OBLIGATION_STATUSES = new Set([
  'reported',
  'reported_late',
  'reported_and_paid',
  'filed',
  'paid',
]);

export function addIsoDateDays(isoDate: string, days: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.slice(0, 10));
  if (!m) return '';
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

export function reportingTimingStatus(filingDueDate: string, today: string): DashboardReportingTiming {
  const due = filingDueDate.slice(0, 10);
  if (due < today) return 'overdue';
  if (due === today) return 'due_today';
  return 'upcoming';
}

export function isDashboardReportingCategory(value: string): value is DashboardReportingCategory {
  return (DASHBOARD_REPORTING_CATEGORIES as readonly string[]).includes(value);
}

export function dashboardReportingCategoryFromObligationType(
  obligationType: string | null | undefined,
): DashboardReportingCategory | null {
  const key = String(obligationType ?? '')
    .trim()
    .toLowerCase();
  if (key === 'vat_report' || key === 'vat') return 'vat';
  if (key === 'income_tax_advance') return 'income_tax_advances';
  if (key === 'income_tax_deductions') return 'income_tax_deductions';
  if (key === 'national_insurance_deductions' || key === 'ni_deductions' || key === 'bituach_leumi_deductions') {
    return 'national_insurance_deductions';
  }
  if (key === 'annual_report') return 'annual_report';
  if (key === 'capital_declaration') return 'capital_declaration';
  return null;
}

export function isFiledReportingObligationStatus(input: {
  last_reported_at?: string | null;
  status?: string | null;
}): boolean {
  if (String(input.last_reported_at ?? '').trim()) return true;
  return FILED_OBLIGATION_STATUSES.has(
    String(input.status ?? '')
      .trim()
      .toLowerCase(),
  );
}

/** Drill-down may list clients only for an ACTIVE stored upcoming calendar row. */
export function isActiveUpcomingReportingEntry(
  entry: {
    status: string;
    obligation_key: string;
    reporting_period_key: string;
    filing_due_date: string;
  } | null,
  requested: { obligation_key: string; reporting_period_key: string; filing_due_date: string },
  today: string,
): boolean {
  if (!entry) return false;
  if (String(entry.status).toLowerCase() !== 'active') return false;
  if (!isReportingObligationKey(entry.obligation_key) && !ANNUAL_CALENDAR_KEYS.has(entry.obligation_key)) {
    return false;
  }
  if (entry.obligation_key !== requested.obligation_key) return false;
  if (entry.reporting_period_key !== requested.reporting_period_key) return false;
  const due = String(entry.filing_due_date ?? '').slice(0, 10);
  const requestedDue = String(requested.filing_due_date ?? '').slice(0, 10);
  if (due !== requestedDue || !/^\d{4}-\d{2}-\d{2}$/.test(due)) return false;
  return due >= today.slice(0, 10);
}

function pairStartKeyForEvenPeriod(periodKey: string): string | null {
  const parsed = parseReportingPeriodKey(periodKey);
  if (!parsed || parsed.month % 2 !== 0) return null;
  return buildReportingPeriodKey(parsed.year, parsed.month - 1);
}

function vatFrequencyToken(value: string | null | undefined): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[־–—]/g, '-')
    .replace(/\s+/g, ' ');
}

function vatIsApplicable(client: DashboardReportingClientTax): boolean {
  const vatType = String(client.vat_type ?? '')
    .trim()
    .toLowerCase();
  return vatType === 'yes' || vatType === 'multiple' || vatType === 'mixed';
}

function vatCalendarKeysForClient(client: DashboardReportingClientTax): string[] {
  if (!vatIsApplicable(client)) return [];
  const resolved = resolveVatObligationKeyFromClientTaxSettings({
    vat_type: client.vat_type,
    vat_due_type: client.vat_due_type,
  });
  return resolved ? [resolved] : [];
}

function clientAppliesToVatCalendarPeriod(client: DashboardReportingClientTax, periodKey: string): boolean {
  const freq = vatFrequencyToken(client.vat_frequency);
  if (freq === 'monthly') {
    return isVatReportingPeriodApplicable({
      vat_frequency: 'monthly',
      reporting_period_key: periodKey,
    });
  }
  if (freq === 'bi_monthly' || freq === 'bimonthly' || freq === 'bi-monthly') {
    const startKey = pairStartKeyForEvenPeriod(periodKey);
    if (!startKey) return false;
    return biMonthlyVatPairEndPeriodKey(startKey) === periodKey;
  }
  return false;
}

function clientAppliesToAdvanceCalendarPeriod(
  client: DashboardReportingClientTax,
  periodKey: string,
): boolean {
  if (client.income_tax_advance_enabled !== true) return false;
  const freq = vatFrequencyToken(client.income_tax_advance_frequency);
  if (!freq) return false;
  const normalized = freq === 'bimonthly' || freq === 'bi-monthly' ? 'bi_monthly' : freq;
  return isIncomeTaxFrequencyApplicableForOperationalPeriod(normalized, periodKey);
}

function clientAppliesToDeductionsCalendarPeriod(
  client: DashboardReportingClientTax,
  periodKey: string,
): boolean {
  return resolveIncomeTaxDeductionsApplicability({
    file_number: client.income_tax_deductions_file_number,
    frequency: client.income_tax_deductions_frequency,
    operational_period_key: periodKey,
    handling: client.income_tax_deductions_handling,
  });
}

function clientAppliesToNiDeductionsCalendarPeriod(
  client: DashboardReportingClientTax,
  periodKey: string,
): boolean {
  if (!String(client.national_insurance_deductions_file_number ?? '').trim()) return false;
  if (!parseReportingPeriodKey(periodKey)) return false;
  return true;
}

function calendarCategory(entry: DashboardReportingCalendarEntry): DashboardReportingCategory | null {
  if (isNationalInsuranceObligationKey(entry.obligation_key)) return 'national_insurance_deductions';
  if (entry.obligation_key === 'income_tax_deductions') return 'income_tax_deductions';
  if (entry.obligation_key === 'annual_report') return 'annual_report';
  if (entry.obligation_key === 'capital_declaration') return 'capital_declaration';
  if (entry.obligation_key === 'vat_regular_income_tax_advances' || entry.obligation_key === 'vat_detailed') {
    return 'vat';
  }
  return null;
}

function clientAppliesToCategoryEntry(
  client: DashboardReportingClientTax,
  category: DashboardReportingCategory,
  entry: DashboardReportingCalendarEntry,
): boolean {
  if (category === 'vat') {
    if (!vatCalendarKeysForClient(client).includes(entry.obligation_key)) return false;
    return clientAppliesToVatCalendarPeriod(client, entry.reporting_period_key);
  }
  if (category === 'income_tax_advances') {
    if (entry.obligation_key !== 'vat_regular_income_tax_advances') return false;
    return clientAppliesToAdvanceCalendarPeriod(client, entry.reporting_period_key);
  }
  if (category === 'income_tax_deductions') {
    if (entry.obligation_key !== 'income_tax_deductions') return false;
    return clientAppliesToDeductionsCalendarPeriod(client, entry.reporting_period_key);
  }
  if (category === 'national_insurance_deductions') {
    if (!isNationalInsuranceObligationKey(entry.obligation_key)) return false;
    return clientAppliesToNiDeductionsCalendarPeriod(client, entry.reporting_period_key);
  }
  return false;
}

export function isDashboardOfficeControlIsoDate(value: string | null | undefined): boolean {
  const raw = String(value ?? '').slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < 1990 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() + 1 === month && dt.getUTCDate() === day;
}

export function isDashboardOfficeControlFiled(input: {
  status?: string | null;
  submitted_on?: string | null;
}): boolean {
  const status = String(input.status ?? '')
    .trim()
    .toLowerCase();
  if (status === 'completed') return true;
  return Boolean(String(input.submitted_on ?? '').trim());
}

export function dashboardOfficeControlSubmittedOn(input: {
  category_key: 'annual_report' | 'capital_declaration';
  client_id: string;
  tax_year?: number | null;
  instance_id?: string | null;
  submissions: readonly DashboardOfficeControlSubmission[];
}): string | null {
  for (const row of input.submissions) {
    if (row.tab_scope !== input.category_key) continue;
    if (String(row.client_id) !== input.client_id) continue;
    const submitted = String(row.submitted_on ?? '').trim();
    if (!submitted) continue;
    if (input.category_key === 'annual_report') {
      if (Number(row.tax_year) === Number(input.tax_year)) return submitted.slice(0, 10);
      continue;
    }
    if (input.instance_id && row.instance_id === input.instance_id) return submitted.slice(0, 10);
  }
  return null;
}

export function projectDashboardOfficeControlDeadlines(input: {
  instances: readonly DashboardOfficeControlSourceRow[];
  submissions?: readonly DashboardOfficeControlSubmission[];
  revisions?: readonly AnnualDateRevision[];
  todayPeriodKey?: string | null;
}): DashboardOfficeControlDeadline[] {
  const submissions = input.submissions ?? [];
  const revisions = input.revisions ?? [];
  const todayPeriod = String(input.todayPeriodKey ?? '').trim();
  const out: DashboardOfficeControlDeadline[] = [];
  for (const row of input.instances) {
    const status = String(row.status ?? '')
      .trim()
      .toLowerCase();
    if (status === 'cancelled') continue;
    const submitted_on = dashboardOfficeControlSubmittedOn({
      category_key: row.category_key,
      client_id: row.client_id,
      tax_year: row.tax_year,
      instance_id: row.instance_id,
      submissions,
    });
    let date = String(row.operational_target_date ?? '').slice(0, 10);
    if (row.category_key === 'annual_report' && row.instance_id && /^\d{4}-(0[1-9]|1[0-2])$/.test(todayPeriod)) {
      const resolved = resolveAnnualOperationalDateForPeriod({
        operationalPeriodKey: todayPeriod,
        instanceId: row.instance_id,
        revisions,
        instance: {
          operational_target_date: row.operational_target_date,
          created_at: row.created_at,
          updated_at: row.updated_at,
        },
      });
      date = String(resolved.operational_target_date ?? '').slice(0, 10);
    }
    out.push({
      client_id: row.client_id,
      category_key: row.category_key,
      operational_target_date: isDashboardOfficeControlIsoDate(date) ? date : null,
      filed: isDashboardOfficeControlFiled({ status, submitted_on }),
      tax_year: row.tax_year ?? null,
      instance_id: row.instance_id ?? null,
    });
  }
  return out;
}

export function officeControlDeadlineBucket(
  operationalTargetDate: string | null | undefined,
  today: string,
): 'upcoming' | 'overdue' | null {
  const date = String(operationalTargetDate ?? '').slice(0, 10);
  if (!isDashboardOfficeControlIsoDate(date)) return null;
  const day = today.slice(0, 10);
  if (date < day) return 'overdue';
  return 'upcoming';
}

export function clientAppliesToReportingEntry(
  client: DashboardReportingClientTax,
  entry: DashboardReportingCalendarEntry,
): boolean {
  const category = calendarCategory(entry);
  if (!category) return false;
  if (category === 'vat' || category === 'income_tax_deductions' || category === 'national_insurance_deductions') {
    return clientAppliesToCategoryEntry(client, category, entry);
  }
  if (entry.obligation_key === 'vat_regular_income_tax_advances') {
    return (
      clientAppliesToCategoryEntry(client, 'vat', entry) ||
      clientAppliesToCategoryEntry(client, 'income_tax_advances', entry)
    );
  }
  return false;
}

function filingKey(clientId: string, category: DashboardReportingCategory, periodKey: string): string {
  return `${clientId}::${category}::${periodKey}`;
}

function emptySummary(category: DashboardReportingCategory): DashboardReportingCategorySummary {
  return {
    category_key: category,
    clients_count: 0,
    client_ids: [],
    nearest_filing_due_date: null,
    nearest_reporting_period_key: null,
    nearest_obligation_key: null,
    facts: [],
  };
}

function isoMonth(value: string | null | undefined): string | null {
  const raw = String(value ?? '').slice(0, 7);
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(raw) ? raw : null;
}

function periodInScope(
  identity: string,
  lookup: string | null,
  known: ReadonlySet<string>,
  workStart: string | null,
): boolean {
  if (known.size > 0) {
    if (known.has(identity)) return true;
    if (lookup && known.has(lookup)) return true;
    return false;
  }
  if (workStart) {
    const floor = identity < (lookup ?? identity) ? identity : lookup ?? identity;
    return floor >= workStart;
  }
  return true;
}

function clientActiveForPeriod(client: DashboardReportingClientTax, periodKey: string): boolean {
  const created = isoMonth(client.created_at);
  const ended = isoMonth(client.ended_at);
  if (created && periodKey < created) return false;
  if (ended && periodKey > ended) return false;
  return true;
}

function periodFiled(
  filed: ReadonlySet<string>,
  clientId: string,
  category: DashboardReportingCategory,
  identity: string,
  lookup: string | null,
): boolean {
  if (filed.has(filingKey(clientId, category, identity))) return true;
  if (lookup && lookup !== identity && filed.has(filingKey(clientId, category, lookup))) return true;
  if (lookup && lookup !== identity) {
    const range = `${identity}_${lookup}`;
    if (filed.has(filingKey(clientId, category, range))) return true;
  }
  return false;
}

function vatIdentityForCalendarRow(frequency: string, calendarPeriodKey: string): string | null {
  const freq = vatFrequencyToken(frequency);
  if (freq === 'monthly') return calendarPeriodKey;
  if (freq === 'bi_monthly' || freq === 'bimonthly' || freq === 'bi-monthly') {
    return pairStartKeyForEvenPeriod(calendarPeriodKey);
  }
  return null;
}

function collectPeriodicFacts(
  category: DashboardReportingCategory,
  entries: DashboardReportingCalendarEntry[],
  clients: DashboardReportingClientTax[],
  filed: ReadonlySet<string>,
  known: ReadonlySet<string>,
  workStart: string | null,
): DashboardReportingObligationFact[] {
  const facts: DashboardReportingObligationFact[] = [];
  for (const entry of entries) {
    const due = String(entry.filing_due_date ?? '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) continue;
    const obligationOk =
      (category === 'vat' &&
        (entry.obligation_key === 'vat_regular_income_tax_advances' || entry.obligation_key === 'vat_detailed')) ||
      (category === 'income_tax_advances' && entry.obligation_key === 'vat_regular_income_tax_advances') ||
      (category === 'income_tax_deductions' && entry.obligation_key === 'income_tax_deductions') ||
      (category === 'national_insurance_deductions' && isNationalInsuranceObligationKey(entry.obligation_key));
    if (!obligationOk) continue;
    for (const client of clients) {
      if (!clientAppliesToCategoryEntry(client, category, entry)) continue;
      const identity =
        category === 'vat'
          ? vatIdentityForCalendarRow(client.vat_frequency ?? '', entry.reporting_period_key) ??
            entry.reporting_period_key
          : entry.reporting_period_key;
      const lookup =
        category === 'vat'
          ? resolveVatOperationalCalendarLookupPeriodKey({
              vat_frequency: client.vat_frequency,
              period_identity_key: identity,
            })
          : entry.reporting_period_key;
      if (lookup && lookup !== entry.reporting_period_key) continue;
      if (!isFilingDueDateAfterReportingPeriodEnd(due, lookup || entry.reporting_period_key)) continue;
      if (!periodInScope(identity, lookup, known, workStart)) continue;
      if (!clientActiveForPeriod(client, identity)) continue;
      if (periodFiled(filed, client.client_id, category, identity, lookup)) continue;
      const biMonthlyVat = category === 'vat' && vatFrequencyToken(client.vat_frequency) === 'bi_monthly';
      facts.push({
        client_id: client.client_id,
        category_key: category,
        reporting_period_key: identity,
        filing_due_date: due,
        obligation_key: entry.obligation_key,
        tax_year: null,
        instance_id: null,
        pair: biMonthlyVat,
        operational_tab_key: biMonthlyVat ? lookup || identity : identity,
      });
    }
  }
  return facts;
}

function collectOfficeControlFacts(
  category: 'annual_report' | 'capital_declaration',
  items: readonly DashboardOfficeControlDeadline[],
): DashboardReportingObligationFact[] {
  const facts: DashboardReportingObligationFact[] = [];
  for (const item of items) {
    if (item.category_key !== category) continue;
    if (item.filed === true) continue;
    const due = String(item.operational_target_date ?? '').slice(0, 10);
    if (!isDashboardOfficeControlIsoDate(due)) continue;
    facts.push({
      client_id: item.client_id,
      category_key: category,
      reporting_period_key: item.tax_year != null ? String(item.tax_year) : null,
      filing_due_date: due,
      obligation_key: category,
      tax_year: item.tax_year ?? null,
      instance_id: item.instance_id ?? null,
      pair: false,
      operational_tab_key: null,
    });
  }
  return facts;
}

function compareFacts(a: DashboardReportingObligationFact, b: DashboardReportingObligationFact): number {
  const due = a.filing_due_date.localeCompare(b.filing_due_date);
  if (due !== 0) return due;
  return String(a.operational_tab_key ?? a.reporting_period_key ?? '').localeCompare(
    String(b.operational_tab_key ?? b.reporting_period_key ?? ''),
  );
}

function uniqueClientSummary(
  category: DashboardReportingCategory,
  facts: DashboardReportingObligationFact[],
): DashboardReportingCategorySummary {
  const summary = emptySummary(category);
  summary.facts = [...facts].sort(compareFacts);
  const seen = new Set<string>();
  for (const fact of summary.facts) {
    if (seen.has(fact.client_id)) continue;
    seen.add(fact.client_id);
    summary.client_ids.push(fact.client_id);
    if (!summary.nearest_filing_due_date) {
      summary.nearest_filing_due_date = fact.filing_due_date;
      summary.nearest_reporting_period_key = fact.operational_tab_key ?? fact.reporting_period_key;
      summary.nearest_obligation_key = fact.obligation_key;
    }
  }
  summary.clients_count = summary.client_ids.length;
  return summary;
}

export function isDashboardReportingUpcomingWindow(due: string, today: string): boolean {
  const day = due.slice(0, 10);
  const now = today.slice(0, 10);
  if (day < now) return false;
  const end = addIsoDateDays(now, DASHBOARD_REPORTING_UPCOMING_WINDOW_DAYS);
  if (!end) return day >= now;
  return day <= end;
}

function factsOnNearestDue(facts: DashboardReportingObligationFact[]): DashboardReportingObligationFact[] {
  const nearestDue = [...facts].sort(compareFacts)[0]?.filing_due_date;
  return nearestDue ? facts.filter((fact) => fact.filing_due_date === nearestDue) : [];
}

function summarizeOfficeControlFacts(
  category: DashboardReportingCategory,
  facts: DashboardReportingObligationFact[],
  wanted: 'upcoming' | 'overdue',
  today: string,
): DashboardReportingCategorySummary {
  const inBucket = facts.filter((fact) => {
    const due = fact.filing_due_date.slice(0, 10);
    return wanted === 'overdue' ? due < today : due >= today;
  });
  return uniqueClientSummary(category, wanted === 'upcoming' ? factsOnNearestDue(inBucket) : inBucket);
}

/** One compact row per reporting category: nearest upcoming due, or all overdue facts. */
function summarizePeriodicFacts(
  category: DashboardReportingCategory,
  facts: DashboardReportingObligationFact[],
  wanted: 'upcoming' | 'overdue',
  today: string,
): DashboardReportingCategorySummary {
  const inBucket = facts.filter((fact) => {
    const due = fact.filing_due_date.slice(0, 10);
    return wanted === 'overdue' ? due < today : isDashboardReportingUpcomingWindow(due, today);
  });
  return uniqueClientSummary(category, wanted === 'upcoming' ? factsOnNearestDue(inBucket) : inBucket);
}

function sortReportingSummaries(
  rows: DashboardReportingCategorySummary[],
): DashboardReportingCategorySummary[] {
  return [...rows].sort((a, b) => {
    const due = String(a.nearest_filing_due_date ?? '').localeCompare(String(b.nearest_filing_due_date ?? ''));
    if (due !== 0) return due;
    const cat =
      DASHBOARD_REPORTING_CATEGORIES.indexOf(a.category_key) -
      DASHBOARD_REPORTING_CATEGORIES.indexOf(b.category_key);
    if (cat !== 0) return cat;
    return String(a.nearest_reporting_period_key ?? '').localeCompare(String(b.nearest_reporting_period_key ?? ''));
  });
}

export function buildDashboardReportingSummaries(input: {
  entries: DashboardReportingCalendarEntry[];
  clients: DashboardReportingClientTax[];
  filings?: readonly DashboardReportingFiling[];
  officeControlDeadlines?: readonly DashboardOfficeControlDeadline[];
  today: string;
  knownPeriodKeys?: readonly string[];
  workStartPeriodKey?: string | null;
}): DashboardReportingSummaries {
  const today = input.today.slice(0, 10);
  const filed = new Set(
    (input.filings ?? []).map((row) => filingKey(row.client_id, row.category_key, row.reporting_period_key)),
  );
  const known = new Set((input.knownPeriodKeys ?? []).filter((key) => /^\d{4}-(0[1-9]|1[0-2])$/.test(key)));
  const workStart = String(input.workStartPeriodKey ?? '').trim() || null;
  const officeItems = input.officeControlDeadlines ?? [];
  const upcoming: DashboardReportingCategorySummary[] = [];
  const overdue: DashboardReportingCategorySummary[] = [];
  for (const category of DASHBOARD_REPORTING_CATEGORIES) {
    const facts =
      category === 'annual_report' || category === 'capital_declaration'
        ? collectOfficeControlFacts(category, officeItems)
        : collectPeriodicFacts(category, input.entries, input.clients, filed, known, workStart);
    if (category === 'annual_report' || category === 'capital_declaration') {
      const up = summarizeOfficeControlFacts(category, facts, 'upcoming', today);
      const over = summarizeOfficeControlFacts(category, facts, 'overdue', today);
      if (up.clients_count > 0) upcoming.push(up);
      if (over.clients_count > 0) overdue.push(over);
      continue;
    }
    const up = summarizePeriodicFacts(category, facts, 'upcoming', today);
    const over = summarizePeriodicFacts(category, facts, 'overdue', today);
    if (up.clients_count > 0) upcoming.push(up);
    if (over.clients_count > 0) overdue.push(over);
  }
  return {
    upcoming: sortReportingSummaries(upcoming),
    overdue: sortReportingSummaries(overdue),
  };
}

export function groupUpcomingReportingObligations(input: {
  entries: DashboardReportingCalendarEntry[];
  clients: DashboardReportingClientTax[];
  today: string;
  limit: number;
}): DashboardReportingGroup[] {
  const today = input.today.slice(0, 10);
  const byKey = new Map<string, DashboardReportingGroup>();
  for (const entry of input.entries) {
    if (!isReportingObligationKey(entry.obligation_key)) continue;
    const due = String(entry.filing_due_date ?? '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(due) || due < today) continue;
    const mapKey = `${entry.obligation_key}::${due}::${entry.reporting_period_key}`;
    const existing = byKey.get(mapKey) ?? {
      obligation_key: entry.obligation_key,
      reporting_period_key: entry.reporting_period_key,
      filing_due_date: due,
      client_ids: [],
    };
    for (const client of input.clients) {
      if (existing.client_ids.includes(client.client_id)) continue;
      if (clientAppliesToReportingEntry(client, entry)) existing.client_ids.push(client.client_id);
    }
    byKey.set(mapKey, existing);
  }
  return [...byKey.values()]
    .filter((g) => g.client_ids.length > 0)
    .sort((a, b) => {
      const d = a.filing_due_date.localeCompare(b.filing_due_date);
      if (d !== 0) return d;
      return a.obligation_key.localeCompare(b.obligation_key);
    })
    .slice(0, Math.max(0, input.limit));
}

function monthLabel(month: number, locale: 'he' | 'en'): string {
  if (locale === 'he') return hebrewMonthLabel(month);
  return EN_MONTHS[month - 1] ?? String(month);
}

/** Canonical CO tab label: MM.YY. Dash when there is no operational month. */
export function formatDashboardOperationalTabDisplay(periodKey: string | null | undefined): string {
  const parsed = parseReportingPeriodKey(String(periodKey ?? ''));
  if (!parsed) return '—';
  return `${String(parsed.month).padStart(2, '0')}.${String(parsed.year).slice(-2)}`;
}

export function formatDashboardReportingPeriodDisplay(
  periodKey: string | null | undefined,
  locale: 'he' | 'en',
  pair = false,
): string {
  const parsed = parseReportingPeriodKey(String(periodKey ?? ''));
  if (!parsed) return String(periodKey ?? '').trim() || '—';
  if (!pair) {
    return locale === 'he'
      ? `${hebrewMonthLabel(parsed.month)} ${parsed.year}`
      : `${monthLabel(parsed.month, 'en')} ${parsed.year}`;
  }
  const endMonth = parsed.month === 12 ? 1 : parsed.month + 1;
  const endYear = parsed.month === 12 ? parsed.year + 1 : parsed.year;
  if (locale === 'he') {
    if (endYear !== parsed.year) {
      return `${hebrewMonthLabel(parsed.month)} ${parsed.year}–${hebrewMonthLabel(endMonth)} ${endYear}`;
    }
    return `${hebrewMonthLabel(parsed.month)}–${hebrewMonthLabel(endMonth)} ${parsed.year}`;
  }
  if (endYear !== parsed.year) {
    return `${monthLabel(parsed.month, 'en')} ${parsed.year}–${monthLabel(endMonth, 'en')} ${endYear}`;
  }
  return `${monthLabel(parsed.month, 'en')}–${monthLabel(endMonth, 'en')} ${parsed.year}`;
}

export function formatDashboardDueDateDisplay(iso: string | null | undefined, locale: 'he' | 'en'): string {
  if (!iso) return '—';
  const day = iso.slice(0, 10);
  if (locale === 'he') return formatFilingDueDateDisplay(day) ?? day;
  return day;
}

export function formatDashboardTaxYearDisplay(taxYear: number | null | undefined): string {
  if (taxYear == null || !Number.isFinite(Number(taxYear))) return '—';
  return String(taxYear);
}

export function paginateDashboardReportingFacts<
  T extends { client_id: string; display_name: string; filing_due_date: string; reporting_period_key: string | null },
>(
  facts: T[],
  query: { q?: string | null; page?: string | number | null; page_size?: string | number | null },
): {
  rows: T[];
  page: number;
  page_size: number;
  unique_clients: number;
  total_pages: number;
  q: string;
} {
  const q = String(query.q ?? '').trim();
  const qLower = q.toLowerCase();
  const filtered = qLower ? facts.filter((row) => row.display_name.toLowerCase().includes(qLower)) : facts;
  const clientOrder: string[] = [];
  const byClient = new Map<string, T[]>();
  const sortedFacts = [...filtered].sort((a, b) => {
    const name = a.display_name.localeCompare(b.display_name, 'he');
    if (name !== 0) return name;
    const due = a.filing_due_date.localeCompare(b.filing_due_date);
    if (due !== 0) return due;
    return String(a.reporting_period_key ?? '').localeCompare(String(b.reporting_period_key ?? ''));
  });
  for (const fact of sortedFacts) {
    const list = byClient.get(fact.client_id);
    if (!list) {
      byClient.set(fact.client_id, [fact]);
      clientOrder.push(fact.client_id);
    } else {
      list.push(fact);
    }
  }
  const unique_clients = clientOrder.length;
  const page_sizeRaw = Math.floor(Number(query.page_size));
  const page_size = page_sizeRaw === 50 ? 50 : 25;
  const total_pages = Math.max(1, Math.ceil(unique_clients / page_size));
  const pageRaw = Math.floor(Number(query.page));
  const page = Math.min(Number.isFinite(pageRaw) && pageRaw > 0 ? pageRaw : 1, total_pages);
  const start = (page - 1) * page_size;
  const pageClients = clientOrder.slice(start, start + page_size);
  const rows = pageClients.flatMap((id) => byClient.get(id) ?? []);
  return { rows, page, page_size, unique_clients, total_pages, q };
}

export function vatPeriodIdentityFromOperationalMonth(
  vatFrequency: string | null | undefined,
  selectedPeriodKey: string,
): string | null {
  return vatPeriodIdentityForSelectedPeriod(vatFrequency, selectedPeriodKey);
}

export const DASHBOARD_REPORTING_OBLIGATION_KEYS = REPORTING_OBLIGATION_KEYS;

export type { AnnualDateRevision };
