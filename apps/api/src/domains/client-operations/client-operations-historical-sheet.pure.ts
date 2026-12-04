/**
 * Client Operations — historical Excel workspace (months before office work-start).
 *
 * Presentation-only table content. NOT Accounting Base. NOT Country Pack.
 * NOT Core clients, snapshots, obligations, KPI, Reporting Calendar, or Work Engine.
 */

import { CLIENT_OPERATIONS_REGISTRY_COLUMNS } from './client-operations-registry-presentation.pure.js';
import { isOperationalPeriodKey } from './client-operations-operational-period.pure.js';

export const SAVE_CLIENT_OPERATIONS_HISTORICAL_SHEET_COMMAND =
  'save_client_operations_historical_sheet';
export const UNDO_CLIENT_OPERATIONS_HISTORICAL_SHEET_COMMAND =
  'undo_client_operations_historical_sheet';
export const COMPLETE_CLIENT_OPERATIONS_INCOMPLETE_WORK_YEARS_COMMAND =
  'complete_client_operations_incomplete_work_years';

export const HISTORICAL_SHEET_MAX_ROWS = 2000;
export const HISTORICAL_SHEET_MAX_CELL_CHARS = 4000;
export const HISTORICAL_SHEET_MAX_MUTATIONS = 8000;

export type ClientOperationsPeriodSheetKind = 'working' | 'historical';

export type ClientOperationsPeriodSheetChrome = {
  operational_period_key: string;
  sheet_kind: ClientOperationsPeriodSheetKind;
};

export type ClientOperationsHistoricalSheetRow = {
  row_id: string;
  sort_index: number;
  cells: Record<string, string>;
};

export type ClientOperationsHistoricalSheetAggregate = {
  operational_period_key: string;
  sheet_revision: number;
  can_edit: boolean;
  columns: Array<{
    key: string;
    label: string;
    label_key?: string;
    cell_kind: 'text';
    editable: boolean;
    visible: boolean;
    align: 'right' | 'center' | 'left';
    freeze_default: boolean;
    default_width_px?: number;
  }>;
  rows: ClientOperationsHistoricalSheetRow[];
};

export type ClientOperationsHistoricalSheetMutation =
  | { op: 'upsert_cells'; row_id: string; cells: Record<string, string> }
  | { op: 'insert_row'; row_id: string; sort_index: number; cells: Record<string, string> }
  | { op: 'delete_row'; row_id: string };

export type ClientOperationsWorkStartDataProtection = {
  contradiction_period_keys: string[];
  message_key: 'clientOperations.periods.workStartContradiction';
  /** Period keys stay working tabs; the table banner is not shown. */
  banner_visible: false;
};

/**
 * Historical iff the office has a configured work-start AND the period is strictly
 * before that start AND the period is not protected by real working data.
 * Missing work-start never invents historical mode.
 */
export function resolveClientOperationsPeriodSheetKind(input: {
  periodKey: string;
  workStartPeriodKey: string | null | undefined;
  protectedWorkingPeriodKeys?: readonly string[];
}): ClientOperationsPeriodSheetKind {
  const periodKey = String(input.periodKey ?? '').trim();
  const workStart = String(input.workStartPeriodKey ?? '').trim();
  if (!isOperationalPeriodKey(periodKey)) return 'working';
  if (!isOperationalPeriodKey(workStart)) return 'working';
  if (periodKey >= workStart) return 'working';
  const protectedKeys = new Set(
    (input.protectedWorkingPeriodKeys ?? []).filter((key) => isOperationalPeriodKey(key)),
  );
  if (protectedKeys.has(periodKey)) return 'working';
  return 'historical';
}

export function listWorkStartContradictionPeriodKeys(input: {
  workStartPeriodKey: string | null | undefined;
  protectedWorkingPeriodKeys?: readonly string[];
}): string[] {
  const workStart = String(input.workStartPeriodKey ?? '').trim();
  if (!isOperationalPeriodKey(workStart)) return [];
  return [...new Set((input.protectedWorkingPeriodKeys ?? []).filter(isOperationalPeriodKey))]
    .filter((key) => key < workStart)
    .sort();
}

export function buildWorkStartDataProtection(input: {
  workStartPeriodKey: string | null | undefined;
  protectedWorkingPeriodKeys?: readonly string[];
}): ClientOperationsWorkStartDataProtection | null {
  const keys = listWorkStartContradictionPeriodKeys(input);
  if (!keys.length) return null;
  return {
    contradiction_period_keys: keys,
    message_key: 'clientOperations.periods.workStartContradiction',
    banner_visible: false,
  };
}

export function buildAvailablePeriodSheets(input: {
  periodKeys: readonly string[];
  workStartPeriodKey: string | null | undefined;
  protectedWorkingPeriodKeys?: readonly string[];
}): ClientOperationsPeriodSheetChrome[] {
  return [...new Set(input.periodKeys.filter(isOperationalPeriodKey))]
    .sort()
    .map((operational_period_key) => ({
      operational_period_key,
      sheet_kind: resolveClientOperationsPeriodSheetKind({
        periodKey: operational_period_key,
        workStartPeriodKey: input.workStartPeriodKey,
        protectedWorkingPeriodKeys: input.protectedWorkingPeriodKeys,
      }),
    }));
}

export function historicalSheetColumnKeys(): string[] {
  return CLIENT_OPERATIONS_REGISTRY_COLUMNS.map((column) => column.key).filter(
    (key) => key !== 'folder',
  );
}

export function isHistoricalSheetColumnKey(key: string): boolean {
  return historicalSheetColumnKeys().includes(key);
}

export function buildHistoricalSheetColumns(): ClientOperationsHistoricalSheetAggregate['columns'] {
  return CLIENT_OPERATIONS_REGISTRY_COLUMNS.filter((column) => column.key !== 'folder').map(
    (column) => ({
      key: column.key,
      label: column.label,
      label_key: column.label_key,
      cell_kind: 'text' as const,
      editable: true,
      visible: column.visible,
      align: column.align,
      freeze_default: column.freeze_default,
      default_width_px: column.default_width_px,
    }),
  );
}

/** Safe literal text. Never executed as formula / HTML / JS. */
export function sanitizeHistoricalSheetCellText(raw: unknown): string {
  if (raw == null) return '';
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return '';
    return String(raw).slice(0, HISTORICAL_SHEET_MAX_CELL_CHARS);
  }
  if (typeof raw === 'boolean') return raw ? 'true' : 'false';
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/\u0000/g, '')
    .replace(/[\u2028\u2029]/g, '\n')
    .slice(0, HISTORICAL_SHEET_MAX_CELL_CHARS);
}

export function sanitizeHistoricalSheetCells(
  cells: Record<string, unknown> | null | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cells || typeof cells !== 'object') return out;
  const allowed = new Set(historicalSheetColumnKeys());
  for (const [rawKey, rawValue] of Object.entries(cells)) {
    const key = String(rawKey ?? '').trim();
    if (!allowed.has(key)) continue;
    out[key] = sanitizeHistoricalSheetCellText(rawValue);
  }
  return out;
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
}

export function parseHistoricalSheetMutations(raw: unknown): ClientOperationsHistoricalSheetMutation[] {
  if (!Array.isArray(raw)) {
    throw new Error('HISTORICAL_SHEET_MUTATIONS_REQUIRED');
  }
  if (raw.length > HISTORICAL_SHEET_MAX_MUTATIONS) {
    throw new Error('HISTORICAL_SHEET_MUTATIONS_LIMIT');
  }
  const mutations: ClientOperationsHistoricalSheetMutation[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') {
      throw new Error('HISTORICAL_SHEET_MUTATION_INVALID');
    }
    const op = String((item as { op?: unknown }).op ?? '').trim();
    const rowId = String((item as { row_id?: unknown }).row_id ?? '').trim().toLowerCase();
    if (!isUuid(rowId)) {
      throw new Error('HISTORICAL_SHEET_ROW_ID_INVALID');
    }
    if (op === 'upsert_cells') {
      mutations.push({
        op,
        row_id: rowId,
        cells: sanitizeHistoricalSheetCells((item as { cells?: Record<string, unknown> }).cells),
      });
      continue;
    }
    if (op === 'insert_row') {
      const sortRaw = (item as { sort_index?: unknown }).sort_index;
      const sortIndex = typeof sortRaw === 'number' ? sortRaw : Number(sortRaw);
      if (!Number.isInteger(sortIndex) || sortIndex < 0 || sortIndex > HISTORICAL_SHEET_MAX_ROWS) {
        throw new Error('HISTORICAL_SHEET_SORT_INDEX_INVALID');
      }
      mutations.push({
        op,
        row_id: rowId,
        sort_index: sortIndex,
        cells: sanitizeHistoricalSheetCells((item as { cells?: Record<string, unknown> }).cells),
      });
      continue;
    }
    if (op === 'delete_row') {
      mutations.push({ op, row_id: rowId });
      continue;
    }
    throw new Error('HISTORICAL_SHEET_MUTATION_INVALID');
  }
  return mutations;
}

export function parseExpectedSheetRevision(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(String(raw ?? '').trim());
  if (!Number.isInteger(n) || n < 0) {
    throw new Error('HISTORICAL_SHEET_REVISION_INVALID');
  }
  return n;
}

export function parseTsvGrid(text: string): string[][] {
  const normalized = String(text ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!normalized) return [];
  return normalized
    .replace(/\n$/, '')
    .split('\n')
    .map((line) => line.split('\t').map((cell) => sanitizeHistoricalSheetCellText(cell)));
}

export function emptyHistoricalSheetAggregate(input: {
  operationalPeriodKey: string;
  canEdit: boolean;
  sheetRevision?: number;
}): ClientOperationsHistoricalSheetAggregate {
  return {
    operational_period_key: input.operationalPeriodKey,
    sheet_revision: input.sheetRevision ?? 0,
    can_edit: input.canEdit,
    columns: buildHistoricalSheetColumns(),
    rows: [],
  };
}
