/**
 * Printable Client Operations reports — presentation and include/exclude meaning.
 * Raw rows come from RPC/loaders. Does not write, create obligations, or invent filings.
 */
import { calendarDaysDiffUtcYmd } from './client-annual-report-tab.pure.js';
import { formatOperationalDateDisplayHe } from './client-operations-annual-capital-operational.pure.js';
import { isOperationalPeriodKey } from './client-operations-operational-period.pure.js';
import { parseIsoDateOnly } from '../../shared/business-time.js';

export const PRINTABLE_REPORT_TYPES = ['annual_to_handle', 'capital_to_handle', 'submitted'] as const;
export type PrintableReportType = (typeof PRINTABLE_REPORT_TYPES)[number];

export type PrintableReportLang = 'he' | 'en' | 'ru';

export type PrintableReportClient = {
  id: string;
  display_name: string;
  tax_id: string;
};

export type PrintableReportAnnualInstance = {
  id: string;
  client_id: string;
  tax_year: number;
  operational_target_date: string | null;
  status: string;
};

export type PrintableReportCapitalInstance = {
  id: string;
  client_id: string;
  tax_year: number | null;
  operational_target_date: string | null;
  status: string;
  sequence_no: number | null;
};

export type PrintableReportSubmission = {
  id: string;
  client_id: string;
  tax_year: number | null;
  submitted_on: string | null;
  tab_scope: 'annual_report' | 'capital_declaration' | string;
  capital_declaration_instance_id: string | null;
};

export type PrintableReportDocumentRow = {
  client_id: string;
  tab_scope: string;
  tax_year: number | null;
  source_type: string;
  system_key: string | null;
  document_name_he: string;
  required: boolean;
  received: boolean;
  file_asset_id: string | null;
};

export type PrintableReportFilingTabEvent = {
  entity_id: string;
  action: string;
  operational_period_key: string | null;
  client_id: string | null;
  tax_year: string | null;
  instance_id: string | null;
};

export type MissingDocumentsPresentation = {
  kind: 'unknown' | 'none' | 'list';
  text: string;
  names: string[];
};

export type HandleReportRow = {
  row_id: string;
  client_id: string;
  client_name: string;
  tax_id: string;
  due_date: string;
  due_date_display: string;
  days_remaining: number;
  days_remaining_display: string;
  overdue: boolean;
  missing_documents: MissingDocumentsPresentation;
};

export type SubmittedReportRow = {
  row_id: string;
  client_id: string;
  identity_display: string;
  submitted_on_display: string;
  tax_year_display: string | null;
  filing_tab_display: string;
  filing_tab_known: boolean;
};

const COPY: Record<PrintableReportLang, Record<string, string>> = {
  he: {
    reports: 'דוחות',
    annual_to_handle: 'דוחות שנתיים לטיפול',
    capital_to_handle: 'הצהרת הון לטיפול',
    submitted: 'דוחות שהוגשו',
    annual_submitted: 'דוחות שנתיים',
    capital_submitted: 'הצהרות הון',
    client_name: 'שם הלקוח',
    tax_id: 'ת.ז.',
    due_date: 'מועד הגשה',
    days_remaining: 'ימים שנותרו',
    missing_documents: 'מסמכים חסרים',
    identity: 'לקוח / ת.ז.',
    filed_on_tax_year: 'תאריך הגשה / שנת מס',
    filed_on: 'תאריך הגשה',
    filing_tab: 'חודש סימון',
    no_missing: 'אין מסמכים חסרים',
    no_data: 'אין נתונים',
    empty: 'אין רשומות להצגה',
    generated_on: 'תאריך הפקה',
    working_year: 'שנת עבודה',
    records: 'רשומות',
    print: 'הדפסה',
    save_pdf: 'שמירה כ-PDF',
    close: 'סגירה',
    continued: 'המשך',
    limitation_filing_tab:
      'חודש הסימון מוצג רק כשהוא שמור באירוע ההגשה. בלי רשומה שמורה מוצג «אין נתונים» — בלי להמציא היסטוריה.',
  },
  en: {
    reports: 'Reports',
    annual_to_handle: 'Annual Returns to Handle',
    capital_to_handle: 'Capital Declarations to Handle',
    submitted: 'Submitted Reports',
    annual_submitted: 'Annual returns',
    capital_submitted: 'Capital declarations',
    client_name: 'Client name',
    tax_id: 'ID no.',
    due_date: 'Filing due date',
    days_remaining: 'Days remaining',
    missing_documents: 'Missing documents',
    identity: 'Client / ID no.',
    filed_on_tax_year: 'Filed on / tax year',
    filed_on: 'Filed on',
    filing_tab: 'Marked in month',
    no_missing: 'No missing documents',
    no_data: 'No data',
    empty: 'No rows to display',
    generated_on: 'Generated on',
    working_year: 'Working year',
    records: 'records',
    print: 'Print',
    save_pdf: 'Save as PDF',
    close: 'Close',
    continued: 'Continued',
    limitation_filing_tab:
      'The filing month is shown only when stored on the filing event. If it was not stored, the report shows “No data” and does not invent history.',
  },
  ru: {
    reports: 'Отчёты',
    annual_to_handle: 'Годовые отчёты в работе',
    capital_to_handle: 'Декларации капитала в работе',
    submitted: 'Поданные отчёты',
    annual_submitted: 'Годовые отчёты',
    capital_submitted: 'Декларации капитала',
    client_name: 'Имя клиента',
    tax_id: '№ удостоверения',
    due_date: 'Срок подачи',
    days_remaining: 'Осталось дней',
    missing_documents: 'Недостающие документы',
    identity: 'Клиент / № удостоверения',
    filed_on_tax_year: 'Дата подачи / налоговый год',
    filed_on: 'Дата подачи',
    filing_tab: 'Месячная вкладка',
    no_missing: 'Нет недостающих документов',
    no_data: 'Нет данных',
    empty: 'Нет записей для отображения',
    generated_on: 'Дата формирования',
    working_year: 'Рабочий год',
    records: 'записей',
    print: 'Печать',
    save_pdf: 'Сохранить в PDF',
    close: 'Закрыть',
    continued: 'Продолжение',
    limitation_filing_tab:
      'Месяц отметки показывается только если он сохранён в событии подачи. Если записи нет, отображается «Нет данных» — история не выдумывается.',
  },
};

export function parsePrintableReportType(value: unknown): PrintableReportType | null {
  const raw = String(value ?? '').trim();
  return (PRINTABLE_REPORT_TYPES as readonly string[]).includes(raw)
    ? (raw as PrintableReportType)
    : null;
}

export function printableReportLang(value: unknown): PrintableReportLang {
  const raw = String(value ?? '').trim().toLowerCase();
  if (raw === 'he' || raw === 'en' || raw === 'ru') return raw;
  return 'he';
}

export function printableReportCopy(lang: PrintableReportLang, key: string): string {
  return COPY[lang][key] ?? COPY.en[key] ?? key;
}

export function formatPrintableReportPeriodTab(periodKey: string | null | undefined): string {
  const key = String(periodKey ?? '').trim();
  if (!isOperationalPeriodKey(key)) return '';
  return `${key.slice(5)}.${key.slice(2, 4)}`;
}

/** Same 4-way status as the annual tab. Completed = received and a file is attached. */
export function annualChecklistRowStatus(
  received: boolean,
  fileAssetId: string | null | undefined,
): 'missing' | 'checked_only' | 'attached_only' | 'completed' {
  const hasFile = Boolean(String(fileAssetId ?? '').trim());
  if (received && hasFile) return 'completed';
  if (received && !hasFile) return 'checked_only';
  if (!received && hasFile) return 'attached_only';
  return 'missing';
}

export function daysRemainingUntilDue(input: {
  dueDate: string;
  todayYmd: string;
}): number {
  const due = parseIsoDateOnly(input.dueDate);
  const today = parseIsoDateOnly(input.todayYmd);
  if (!due || !today) return 0;
  return calendarDaysDiffUtcYmd(today, due);
}

export function sortHandleReportRows(rows: readonly HandleReportRow[]): HandleReportRow[] {
  return [...rows].sort((a, b) => {
    if (a.due_date !== b.due_date) return a.due_date < b.due_date ? -1 : 1;
    const byName = a.client_name.localeCompare(b.client_name, 'he');
    if (byName !== 0) return byName;
    return a.row_id.localeCompare(b.row_id);
  });
}

export function sortSubmittedReportRows(rows: readonly SubmittedReportRow[]): SubmittedReportRow[] {
  return [...rows].sort((a, b) => {
    const aTab = a.filing_tab_known ? a.filing_tab_display : '￿';
    const bTab = b.filing_tab_known ? b.filing_tab_display : '￿';
    if (aTab !== bTab) return aTab.localeCompare(bTab, 'he');
    if (a.submitted_on_display !== b.submitted_on_display) {
      return a.submitted_on_display < b.submitted_on_display ? -1 : 1;
    }
    const byName = a.identity_display.localeCompare(b.identity_display, 'he');
    if (byName !== 0) return byName;
    return a.row_id.localeCompare(b.row_id);
  });
}

export function isAnnualInstanceToHandle(input: {
  operational_target_date: string | null | undefined;
  status: string | null | undefined;
  submitted_on: string | null | undefined;
}): boolean {
  const due = parseIsoDateOnly(input.operational_target_date);
  if (!due) return false;
  if (String(input.status ?? '').trim() === 'completed') return false;
  if (parseIsoDateOnly(input.submitted_on)) return false;
  return true;
}

export function isCapitalInstanceToHandle(input: {
  operational_target_date: string | null | undefined;
  status: string | null | undefined;
  submitted_on: string | null | undefined;
}): boolean {
  const due = parseIsoDateOnly(input.operational_target_date);
  if (!due) return false;
  if (String(input.status ?? '').trim() === 'completed') return false;
  if (parseIsoDateOnly(input.submitted_on)) return false;
  return true;
}

export function presentMissingDocuments(input: {
  lang: PrintableReportLang;
  persistedCount: number;
  missingNames: string[];
  allComplete: boolean;
}): MissingDocumentsPresentation {
  const noData = printableReportCopy(input.lang, 'no_data');
  const noMissing = printableReportCopy(input.lang, 'no_missing');
  if (input.persistedCount <= 0) {
    return { kind: 'unknown', text: noData, names: [] };
  }
  if (input.allComplete) {
    return { kind: 'none', text: noMissing, names: [] };
  }
  const names = input.missingNames.map((name) => String(name ?? '').trim()).filter(Boolean);
  if (!names.length) {
    return { kind: 'unknown', text: noData, names: [] };
  }
  return { kind: 'list', text: names.join(', '), names };
}

export function buildHandleReportRow(input: {
  lang: PrintableReportLang;
  rowId: string;
  client: PrintableReportClient;
  dueDate: string;
  todayYmd: string;
  missing: MissingDocumentsPresentation;
}): HandleReportRow {
  const days = daysRemainingUntilDue({ dueDate: input.dueDate, todayYmd: input.todayYmd });
  return {
    row_id: input.rowId,
    client_id: input.client.id,
    client_name: input.client.display_name,
    tax_id: input.client.tax_id || '—',
    due_date: input.dueDate,
    due_date_display: formatOperationalDateDisplayHe(input.dueDate),
    days_remaining: days,
    days_remaining_display: String(days),
    overdue: days < 0,
    missing_documents: input.missing,
  };
}

export function identityDisplay(client: PrintableReportClient): string {
  const name = client.display_name.trim() || '—';
  const tax = client.tax_id.trim();
  return tax ? `${name} · ${tax}` : name;
}

export function filingTabBySubmissionId(
  events: readonly PrintableReportFilingTabEvent[],
): Map<string, string> {
  const out = new Map<string, string>();
  for (const event of events) {
    const entityId = String(event.entity_id ?? '').trim();
    const period = String(event.operational_period_key ?? '').trim();
    if (!entityId || !isOperationalPeriodKey(period)) continue;
    if (!out.has(entityId)) out.set(entityId, period);
  }
  return out;
}

export function submittedOnByAnnualKey(
  submissions: readonly PrintableReportSubmission[],
): Map<string, { submission_id: string; submitted_on: string }> {
  const out = new Map<string, { submission_id: string; submitted_on: string }>();
  for (const row of submissions) {
    if (row.tab_scope === 'capital_declaration') continue;
    const submittedOn = parseIsoDateOnly(row.submitted_on);
    if (!submittedOn || !Number.isInteger(row.tax_year)) continue;
    const key = `${row.client_id}:${row.tax_year}`;
    const current = out.get(key);
    if (!current || submittedOn > current.submitted_on) {
      out.set(key, { submission_id: row.id, submitted_on: submittedOn });
    }
  }
  return out;
}

export function submittedOnByCapitalInstance(
  submissions: readonly PrintableReportSubmission[],
): Map<string, { submission_id: string; submitted_on: string }> {
  const out = new Map<string, { submission_id: string; submitted_on: string }>();
  for (const row of submissions) {
    if (row.tab_scope !== 'capital_declaration') continue;
    const instanceId = String(row.capital_declaration_instance_id ?? '').trim();
    const submittedOn = parseIsoDateOnly(row.submitted_on);
    if (!instanceId || !submittedOn) continue;
    const current = out.get(instanceId);
    if (!current || submittedOn > current.submitted_on) {
      out.set(instanceId, { submission_id: row.id, submitted_on: submittedOn });
    }
  }
  return out;
}

export function belongsToWorkYear(input: {
  filingPeriodKey: string | null;
  workYearPeriodKeys: readonly string[];
}): boolean {
  const period = String(input.filingPeriodKey ?? '').trim();
  if (!isOperationalPeriodKey(period)) return false;
  return input.workYearPeriodKeys.includes(period);
}
