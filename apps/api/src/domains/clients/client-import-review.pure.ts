/**
 * Client import problem-row review. Uses existing validateImportRow / duplicate codes.
 * Does not invent extra legal checks. UI copy stays in i18n.
 */

import { taxIdDuplicateKey, type ClientImportIssueCode } from './client-import-mapping.pure.js';

export const IMPORT_ROW_DECISIONS = ['include', 'exclude'] as const;
export type ImportRowDecision = (typeof IMPORT_ROW_DECISIONS)[number];

export const IMPORT_PROBLEM_CATEGORIES = ['duplicate', 'error'] as const;
export type ImportProblemCategory = (typeof IMPORT_PROBLEM_CATEGORIES)[number];

export const CLASSIFIED_IMPORT_KINDS = ['new', 'org_duplicate', 'file_duplicate', 'problem'] as const;
export type ClassifiedImportKind = (typeof CLASSIFIED_IMPORT_KINDS)[number];

const VALIDATION_ISSUE_CODES: ReadonlySet<ClientImportIssueCode> = new Set([
  'NAME_MISSING',
  'TAX_ID_MISSING',
  'TAX_ID_INVALID_FORMAT',
  'INVALID_EMAIL',
  'BUSINESS_TYPE_UNMAPPED',
]);

/** Missing tax ID needs a decision but does not block include. Invalid non-empty tax ID still blocks. */
const REVIEW_WARNING_CODES: ReadonlySet<ClientImportIssueCode> = new Set(['TAX_ID_MISSING']);

export type ImportProblemMatch = {
  kind: 'excel_row' | 'organization_client';
  excel_row?: number;
  name: string;
  tax_id: string;
  email: string;
  phone: string;
  business_type: string;
};

export type ImportFieldComparison = {
  field: string;
  excel_value: string;
  match_value: string;
  same: boolean;
};

export type ImportMappedRowView = {
  excel_row: number;
  name: string;
  tax_id: string;
  email: string;
  phone: string;
  business_type: string;
  source_values: Record<string, string>;
};

export type ImportProblemRow = ImportMappedRowView & {
  category: ImportProblemCategory;
  codes: ClientImportIssueCode[];
  matches: ImportProblemMatch[];
  field_comparisons: ImportFieldComparison[];
  importable: boolean;
  can_import: boolean;
  blocking_reasons: ClientImportIssueCode[];
  review_required: boolean;
  decision: ImportRowDecision | null;
  review_status: 'pending' | 'confirmed' | 'excluded';
};

export function collectImportRowCodes(
  issues: ClientImportIssueCode[],
  fileDuplicate: boolean,
  orgDuplicate: boolean,
): ClientImportIssueCode[] {
  const codes = [...issues];
  if (fileDuplicate && !codes.includes('DUPLICATE_IN_FILE')) codes.push('DUPLICATE_IN_FILE');
  if (orgDuplicate && !codes.includes('DUPLICATE_IN_ORGANIZATION')) codes.push('DUPLICATE_IN_ORGANIZATION');
  return codes;
}

/**
 * Org/file duplicates auto-skip. Empty tax_id is never a duplicate.
 * Name match is not a duplicate signal.
 */
export function classifyClientImportRow(input: {
  issues: ClientImportIssueCode[];
  hasTaxId: boolean;
  orgDuplicate: boolean;
  fileDuplicate: boolean;
}): { kind: ClassifiedImportKind; codes: ClientImportIssueCode[] } {
  const orgDuplicate = Boolean(input.hasTaxId && input.orgDuplicate);
  const fileDuplicate = Boolean(input.hasTaxId && input.fileDuplicate);
  const codes = collectImportRowCodes(input.issues, fileDuplicate, orgDuplicate);
  if (orgDuplicate) return { kind: 'org_duplicate', codes };
  if (fileDuplicate) return { kind: 'file_duplicate', codes };
  if (input.issues.length) return { kind: 'problem', codes };
  return { kind: 'new', codes };
}

export function importProblemCategory(codes: ClientImportIssueCode[]): ImportProblemCategory {
  return codes.some((code) => VALIDATION_ISSUE_CODES.has(code)) ? 'error' : 'duplicate';
}

export function staticBlockingReasons(codes: ClientImportIssueCode[]): ClientImportIssueCode[] {
  return codes.filter((code) => !REVIEW_WARNING_CODES.has(code) && VALIDATION_ISSUE_CODES.has(code));
}

export function importRowIsImportable(codes: ClientImportIssueCode[]): boolean {
  return staticBlockingReasons(codes).length === 0;
}

export function compareImportFields(
  excel: Record<string, string>,
  match: Record<string, string>,
): ImportFieldComparison[] {
  return ['name', 'tax_id', 'email', 'phone', 'business_type'].map((field) => {
    const excel_value = String(excel[field] ?? '');
    const match_value = String(match[field] ?? '');
    return { field, excel_value, match_value, same: excel_value === match_value };
  });
}

export function buildImportProblemRow(
  view: ImportMappedRowView,
  codes: ClientImportIssueCode[],
  matches: ImportProblemMatch[] = [],
): ImportProblemRow {
  const primary = matches[0];
  const field_comparisons = primary
    ? compareImportFields(view.source_values, {
        name: primary.name,
        tax_id: primary.tax_id,
        email: primary.email,
        phone: primary.phone,
        business_type: primary.business_type,
      })
    : [];
  const blocking_reasons = staticBlockingReasons(codes);
  const can_import = blocking_reasons.length === 0;
  return {
    ...view,
    category: importProblemCategory(codes),
    codes,
    matches,
    field_comparisons,
    importable: can_import,
    can_import,
    blocking_reasons,
    review_required: true,
    decision: null,
    review_status: 'pending',
  };
}

function reviewStatusForDecision(
  decision: ImportRowDecision | undefined,
  can_import: boolean,
): { review_required: boolean; review_status: ImportProblemRow['review_status']; decision: ImportRowDecision | null } {
  if (decision === 'exclude') {
    return { review_required: false, review_status: 'excluded', decision: 'exclude' };
  }
  if (decision === 'include' && can_import) {
    return { review_required: false, review_status: 'confirmed', decision: 'include' };
  }
  return { review_required: true, review_status: 'pending', decision: decision === 'include' ? 'include' : null };
}

export function applyImportReviewDecisions(
  problemRows: ImportProblemRow[],
  decisions: Map<number, ImportRowDecision>,
): {
  problem_rows: ImportProblemRow[];
  pending_problem_rows: ImportProblemRow[];
  confirmed_count: number;
  excluded_count: number;
  review_ready: boolean;
} {
  const claimer = new Map<string, number>();
  const includeOrder = [...problemRows]
    .filter((row) => decisions.get(row.excel_row) === 'include' && staticBlockingReasons(row.codes).length === 0)
    .sort((a, b) => a.excel_row - b.excel_row);
  for (const row of includeOrder) {
    const key = taxIdDuplicateKey(row.tax_id);
    if (!row.tax_id || claimer.has(key)) continue;
    claimer.set(key, row.excel_row);
  }

  const problem_rows = problemRows.map((row) => {
    const blocking_reasons = staticBlockingReasons(row.codes);
    const key = row.tax_id ? taxIdDuplicateKey(row.tax_id) : '';
    const claimedBy = key ? claimer.get(key) : undefined;
    if (claimedBy != null && claimedBy !== row.excel_row && !blocking_reasons.includes('DUPLICATE_IN_FILE')) {
      blocking_reasons.push('DUPLICATE_IN_FILE');
    }
    const can_import = blocking_reasons.length === 0;
    const status = reviewStatusForDecision(decisions.get(row.excel_row), can_import);
    return {
      ...row,
      can_import,
      importable: can_import,
      blocking_reasons,
      ...status,
    };
  });

  const pending_problem_rows = problem_rows.filter((row) => row.review_required);
  return {
    problem_rows,
    pending_problem_rows,
    confirmed_count: problem_rows.filter((row) => row.review_status === 'confirmed').length,
    excluded_count: problem_rows.filter((row) => row.review_status === 'excluded').length,
    review_ready: pending_problem_rows.length === 0,
  };
}

export function parseImportRowDecisions(raw: unknown): Map<number, ImportRowDecision> {
  const decisions = new Map<number, ImportRowDecision>();
  if (!Array.isArray(raw)) return decisions;
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const excel_row = Number(rec.excel_row);
    const decision = rec.decision;
    if (!Number.isInteger(excel_row) || excel_row < 1) continue;
    if (decision !== 'include' && decision !== 'exclude') continue;
    decisions.set(excel_row, decision);
  }
  return decisions;
}

export function serializeImportRowDecisions(
  decisions: Map<number, ImportRowDecision>,
): Array<{ excel_row: number; decision: ImportRowDecision }> {
  return [...decisions.entries()]
    .sort(([a], [b]) => a - b)
    .map(([excel_row, decision]) => ({ excel_row, decision }));
}

export function missingImportReviewRows(
  problemRows: Array<{ excel_row: number; review_required?: boolean }>,
  decisions: Map<number, ImportRowDecision>,
): number[] {
  return problemRows
    .filter((row) => row.review_required !== false && !decisions.has(row.excel_row))
    .map((row) => row.excel_row);
}
