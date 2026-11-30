/**
 * Per-row client import accounting. Counts and codes only — UI copy lives in i18n.
 */

import type { ClientImportIssueCode } from './client-import-mapping.pure.js';

export const CLIENT_IMPORT_ROW_OUTCOMES = ['created', 'updated', 'unchanged', 'skipped', 'rejected', 'failed'] as const;

export type ClientImportRowOutcome = (typeof CLIENT_IMPORT_ROW_OUTCOMES)[number];

export type ClientImportRowDecision = 'include' | 'exclude' | 'auto';

export type ClientImportCompletion = 'success' | 'partial' | 'failed';

export type ClientImportRowResult = {
  excel_row: number;
  name: string;
  tax_id: string;
  outcome: ClientImportRowOutcome;
  decision: ClientImportRowDecision;
  reason_code?: ClientImportIssueCode;
  problem_fields: string[];
  source_value?: string;
};

export type ClientImportResultsSummary = {
  completion: ClientImportCompletion;
  reconciliation_ok: boolean;
  data_row_count: number;
  skipped_blank_count: number;
  header_excel_row: number;
  created_count: number;
  updated_count: number;
  unchanged_count: number;
  skipped_count: number;
  rejected_count: number;
  failed_count: number;
  file_duplicate_count: number;
  rows: ClientImportRowResult[];
};

export const CLIENT_IMPORT_REPORT_HEADERS = {
  en: ['Excel Row', 'Client Name', 'Tax ID', 'Decision', 'Status', 'Reason'] as const,
  he: ['שורת Excel', 'שם לקוח', 'ח.פ / מספר עוסק', 'החלטה', 'סטטוס', 'סיבה'] as const,
};

export const CLIENT_IMPORT_OUTCOME_LABELS: Record<'en' | 'he', Record<ClientImportRowOutcome, string>> = {
  en: {
    created: 'Created',
    updated: 'Updated',
    unchanged: 'Already exists',
    skipped: 'Skipped by user',
    rejected: 'Rejected',
    failed: 'Failed',
  },
  he: {
    created: 'נוצר',
    updated: 'עודכן',
    unchanged: 'כבר קיים',
    skipped: 'דולג לפי בחירת המשתמש',
    rejected: 'נדחה',
    failed: 'נכשל',
  },
};

export const CLIENT_IMPORT_DECISION_LABELS: Record<'en' | 'he', Record<ClientImportRowDecision, string>> = {
  en: {
    include: 'Include',
    exclude: 'Exclude',
    auto: 'Automatic',
  },
  he: {
    include: 'להכניס',
    exclude: 'לא להכניס',
    auto: 'אוטומטי',
  },
};

export function importIssueProblemFields(issues: ClientImportIssueCode[]): string[] {
  const fields: string[] = [];
  if (issues.includes('NAME_MISSING')) fields.push('name');
  if (
    issues.includes('TAX_ID_MISSING') ||
    issues.includes('TAX_ID_INVALID_FORMAT') ||
    issues.includes('DUPLICATE_IN_FILE') ||
    issues.includes('DUPLICATE_IN_ORGANIZATION')
  ) {
    fields.push('tax_id');
  }
  if (issues.includes('INVALID_EMAIL')) fields.push('email');
  if (issues.includes('BUSINESS_TYPE_UNMAPPED')) fields.push('business_type');
  return fields;
}

export function countImportOutcomes(rows: ClientImportRowResult[]): {
  created_count: number;
  updated_count: number;
  unchanged_count: number;
  skipped_count: number;
  rejected_count: number;
  failed_count: number;
} {
  let created_count = 0;
  let updated_count = 0;
  let unchanged_count = 0;
  let skipped_count = 0;
  let rejected_count = 0;
  let failed_count = 0;
  for (const row of rows) {
    if (row.outcome === 'created') created_count += 1;
    else if (row.outcome === 'updated') updated_count += 1;
    else if (row.outcome === 'unchanged') unchanged_count += 1;
    else if (row.outcome === 'skipped') skipped_count += 1;
    else if (row.outcome === 'rejected') rejected_count += 1;
    else failed_count += 1;
  }
  return { created_count, updated_count, unchanged_count, skipped_count, rejected_count, failed_count };
}

export function importCompletionStatus(
  counts: ReturnType<typeof countImportOutcomes>,
  reconciliation_ok: boolean,
): ClientImportCompletion {
  if (!reconciliation_ok) return counts.created_count + counts.updated_count > 0 ? 'partial' : 'failed';
  if (counts.failed_count > 0 && counts.created_count === 0 && counts.updated_count === 0) return 'failed';
  if (counts.rejected_count + counts.failed_count > 0) return 'partial';
  return 'success';
}

export function summarizeImportRowResults(
  rows: ClientImportRowResult[],
  extras?: {
    skipped_blank_count?: number;
    header_excel_row?: number;
    file_duplicate_count?: number;
    reconciliation_ok?: boolean;
  },
): ClientImportResultsSummary {
  const counts = countImportOutcomes(rows);
  const reconciliation_ok = extras?.reconciliation_ok !== false;
  return {
    completion: importCompletionStatus(counts, reconciliation_ok),
    reconciliation_ok,
    data_row_count: rows.length,
    skipped_blank_count: extras?.skipped_blank_count ?? 0,
    header_excel_row: extras?.header_excel_row ?? 1,
    ...counts,
    file_duplicate_count: extras?.file_duplicate_count ?? rows.filter((row) => row.reason_code === 'DUPLICATE_IN_FILE').length,
    rows,
  };
}

export function importResultsReportGrid(
  locale: 'he' | 'en',
  rows: ClientImportRowResult[],
  reasonLabel: (code: ClientImportIssueCode | undefined) => string,
): { headers: string[]; rows: string[][] } {
  const headers = [...CLIENT_IMPORT_REPORT_HEADERS[locale]];
  const outcomes = CLIENT_IMPORT_OUTCOME_LABELS[locale];
  const decisions = CLIENT_IMPORT_DECISION_LABELS[locale];
  return {
    headers,
    rows: rows.map((row) => {
      const reason = reasonLabel(row.reason_code);
      const withSource =
        row.source_value && reason ? `${reason}: ${row.source_value}` : reason || row.source_value || '';
      return [
        String(row.excel_row),
        row.name,
        row.tax_id,
        decisions[row.decision],
        outcomes[row.outcome],
        withSource,
      ];
    }),
  };
}
