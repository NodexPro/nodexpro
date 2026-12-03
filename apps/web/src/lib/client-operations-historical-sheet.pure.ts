/** Historical Excel presentation helpers. Literal text only — never executed. */

export const HISTORICAL_SHEET_MAX_CELL_CHARS = 4000;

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

export type ClientOperationsHistoricalSheetColumn = {
  key: string;
  label: string;
  label_key?: string;
  cell_kind: 'text';
  editable: boolean;
  visible: boolean;
  align: 'right' | 'center' | 'left';
  freeze_default: boolean;
  default_width_px?: number;
};

export type ClientOperationsHistoricalSheetAggregate = {
  operational_period_key: string;
  sheet_revision: number;
  can_edit: boolean;
  columns: ClientOperationsHistoricalSheetColumn[];
  rows: ClientOperationsHistoricalSheetRow[];
};

export type ClientOperationsHistoricalSheetMutation =
  | { op: 'upsert_cells'; row_id: string; cells: Record<string, string> }
  | { op: 'insert_row'; row_id: string; sort_index: number; cells: Record<string, string> }
  | { op: 'delete_row'; row_id: string };

export function sanitizeHistoricalSheetCellText(raw: unknown): string {
  if (raw == null) return '';
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return '';
    return String(raw).slice(0, HISTORICAL_SHEET_MAX_CELL_CHARS);
  }
  if (typeof raw === 'boolean') return raw ? 'true' : 'false';
  if (typeof raw !== 'string') return '';
  return raw.replace(/\u0000/g, '').slice(0, HISTORICAL_SHEET_MAX_CELL_CHARS);
}

export function parseHistoricalTsvGrid(text: string): string[][] {
  const normalized = String(text ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!normalized) return [];
  return normalized
    .replace(/\n$/, '')
    .split('\n')
    .map((line) => line.split('\t').map((cell) => sanitizeHistoricalSheetCellText(cell)));
}

export function historicalSheetRowsEqual(
  left: ClientOperationsHistoricalSheetRow[],
  right: ClientOperationsHistoricalSheetRow[],
): boolean {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    if (left[i]!.row_id !== right[i]!.row_id || left[i]!.sort_index !== right[i]!.sort_index) {
      return false;
    }
    const a = left[i]!.cells;
    const b = right[i]!.cells;
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const key of keys) {
      if ((a[key] ?? '') !== (b[key] ?? '')) return false;
    }
  }
  return true;
}

export function cloneHistoricalSheetRows(
  rows: ClientOperationsHistoricalSheetRow[],
): ClientOperationsHistoricalSheetRow[] {
  return rows.map((row) => ({ ...row, cells: { ...row.cells } }));
}

export function diffHistoricalSheetMutations(input: {
  baseline: ClientOperationsHistoricalSheetRow[];
  next: ClientOperationsHistoricalSheetRow[];
}): ClientOperationsHistoricalSheetMutation[] {
  const baselineById = new Map(input.baseline.map((row) => [row.row_id, row]));
  const nextIds = new Set(input.next.map((row) => row.row_id));
  const mutations: ClientOperationsHistoricalSheetMutation[] = [];
  for (const row of input.baseline) {
    if (!nextIds.has(row.row_id)) mutations.push({ op: 'delete_row', row_id: row.row_id });
  }
  for (const row of input.next) {
    const previous = baselineById.get(row.row_id);
    if (!previous) {
      mutations.push({
        op: 'insert_row',
        row_id: row.row_id,
        sort_index: row.sort_index,
        cells: { ...row.cells },
      });
      continue;
    }
    const cells: Record<string, string> = {};
    const keys = new Set([...Object.keys(previous.cells), ...Object.keys(row.cells)]);
    for (const key of keys) {
      if ((previous.cells[key] ?? '') !== (row.cells[key] ?? '')) {
        cells[key] = row.cells[key] ?? '';
      }
    }
    if (Object.keys(cells).length) {
      mutations.push({ op: 'upsert_cells', row_id: row.row_id, cells });
    }
  }
  return mutations;
}

export function historicalSheetMutationCellKeys(
  mutations: ClientOperationsHistoricalSheetMutation[],
): Set<string> {
  const keys = new Set<string>();
  for (const mutation of mutations) {
    if (mutation.op === 'delete_row' || mutation.op === 'insert_row') {
      keys.add(`${mutation.row_id}:*`);
      continue;
    }
    for (const columnKey of Object.keys(mutation.cells)) {
      keys.add(`${mutation.row_id}:${columnKey}`);
    }
  }
  return keys;
}

function historicalSheetMutationKeysOverlap(left: Set<string>, right: Set<string>): string[] {
  const overlapping: string[] = [];
  for (const key of left) {
    const rowId = key.slice(0, key.lastIndexOf(':'));
    const columnKey = key.slice(key.lastIndexOf(':') + 1);
    if (right.has(key) || right.has(`${rowId}:*`)) {
      overlapping.push(key);
      continue;
    }
    if (columnKey === '*') {
      for (const other of right) {
        if (other === key || other.startsWith(`${rowId}:`)) overlapping.push(other);
      }
    }
  }
  return [...new Set(overlapping)];
}

export function applyHistoricalSheetMutations(
  rows: ClientOperationsHistoricalSheetRow[],
  mutations: ClientOperationsHistoricalSheetMutation[],
): ClientOperationsHistoricalSheetRow[] {
  let next = cloneHistoricalSheetRows(rows);
  for (const mutation of mutations) {
    if (mutation.op === 'delete_row') {
      next = next.filter((row) => row.row_id !== mutation.row_id);
      continue;
    }
    if (mutation.op === 'insert_row') {
      if (!next.some((row) => row.row_id === mutation.row_id)) {
        next.push({
          row_id: mutation.row_id,
          sort_index: mutation.sort_index,
          cells: { ...mutation.cells },
        });
      }
      continue;
    }
    const index = next.findIndex((row) => row.row_id === mutation.row_id);
    if (index < 0) {
      next.push({
        row_id: mutation.row_id,
        sort_index: next.length,
        cells: { ...mutation.cells },
      });
      continue;
    }
    const current = next[index]!;
    next[index] = { ...current, cells: { ...current.cells, ...mutation.cells } };
  }
  return next.map((row, index) => ({ ...row, sort_index: index }));
}

/**
 * Rebase local edits made after `sentRows` onto the latest server rows.
 * Overlapping cell keys are a real multi-editor conflict — caller must not last-write-wins.
 */
export function threeWayHistoricalSheetMerge(input: {
  sentRows: ClientOperationsHistoricalSheetRow[];
  localRows: ClientOperationsHistoricalSheetRow[];
  serverRows: ClientOperationsHistoricalSheetRow[];
}): {
  rows: ClientOperationsHistoricalSheetRow[];
  hasUnsentEdits: boolean;
  overlappingKeys: string[];
} {
  const unsent = diffHistoricalSheetMutations({
    baseline: input.sentRows,
    next: input.localRows,
  });
  const theirs = diffHistoricalSheetMutations({
    baseline: input.sentRows,
    next: input.serverRows,
  });
  const overlappingKeys = historicalSheetMutationKeysOverlap(
    historicalSheetMutationCellKeys(unsent),
    historicalSheetMutationCellKeys(theirs),
  );
  if (!unsent.length) {
    return {
      rows: cloneHistoricalSheetRows(input.serverRows),
      hasUnsentEdits: false,
      overlappingKeys: [],
    };
  }
  if (overlappingKeys.length) {
    return {
      rows: cloneHistoricalSheetRows(input.localRows),
      hasUnsentEdits: true,
      overlappingKeys,
    };
  }
  return {
    rows: applyHistoricalSheetMutations(input.serverRows, unsent),
    hasUnsentEdits: true,
    overlappingKeys: [],
  };
}

export function shouldAcceptIncomingHistoricalSheet(input: {
  incomingPeriodKey: string;
  incomingRevision: number;
  currentPeriodKey: string;
  currentRevision: number;
  hasLocalDraft: boolean;
}): boolean {
  if (input.incomingPeriodKey !== input.currentPeriodKey) return true;
  if (input.hasLocalDraft) return false;
  return input.incomingRevision >= input.currentRevision;
}
