import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from '../../api/client';
import { useI18n } from '../../i18n/I18nProvider';
import {
  diffHistoricalSheetMutations,
  historicalSheetRowsEqual,
  parseHistoricalTsvGrid,
  sanitizeHistoricalSheetCellText,
  type ClientOperationsHistoricalSheetAggregate,
  type ClientOperationsHistoricalSheetMutation,
  type ClientOperationsHistoricalSheetRow,
} from '../../lib/client-operations-historical-sheet.pure';

type SaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'error' | 'conflict';

type Props = {
  sheet: ClientOperationsHistoricalSheetAggregate;
  canEdit: boolean;
  disabled?: boolean;
  onSave: (input: {
    expected_sheet_revision: number;
    mutations: ClientOperationsHistoricalSheetMutation[];
  }) => Promise<ClientOperationsHistoricalSheetAggregate | null>;
  onUndo: (expectedSheetRevision: number) => Promise<ClientOperationsHistoricalSheetAggregate | null>;
  onRegisterFlush?: (flush: () => Promise<void>) => void;
};

const DEBOUNCE_MS = 450;

function newRowId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const n = (Math.random() * 16) | 0;
    return (ch === 'x' ? n : (n & 0x3) | 0x8).toString(16);
  });
}

function cloneRows(rows: ClientOperationsHistoricalSheetRow[]): ClientOperationsHistoricalSheetRow[] {
  return rows.map((row) => ({ ...row, cells: { ...row.cells } }));
}

export function ClientOperationsHistoricalSheetGrid(props: Props) {
  const { sheet, canEdit, disabled, onSave, onUndo, onRegisterFlush } = props;
  const { t } = useI18n();
  const columns = useMemo(
    () => sheet.columns.filter((column) => column.visible !== false),
    [sheet.columns],
  );
  const [rows, setRows] = useState<ClientOperationsHistoricalSheetRow[]>(() => cloneRows(sheet.rows));
  const [revision, setRevision] = useState(sheet.sheet_revision);
  const [active, setActive] = useState<{ rowId: string; columnKey: string } | null>(null);
  const [status, setStatus] = useState<SaveStatus>('idle');
  const baselineRef = useRef(cloneRows(sheet.rows));
  const rowsRef = useRef(rows);
  const revisionRef = useRef(revision);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveChainRef = useRef(Promise.resolve());

  useEffect(() => {
    baselineRef.current = cloneRows(sheet.rows);
    rowsRef.current = cloneRows(sheet.rows);
    revisionRef.current = sheet.sheet_revision;
    setRows(cloneRows(sheet.rows));
    setRevision(sheet.sheet_revision);
    setStatus('idle');
  }, [sheet.operational_period_key]);

  useEffect(() => {
    const pending = diffHistoricalSheetMutations({
      baseline: baselineRef.current,
      next: rowsRef.current,
    });
    if (pending.length) return;
    baselineRef.current = cloneRows(sheet.rows);
    rowsRef.current = cloneRows(sheet.rows);
    revisionRef.current = sheet.sheet_revision;
    setRows(cloneRows(sheet.rows));
    setRevision(sheet.sheet_revision);
  }, [sheet.sheet_revision, sheet.rows]);

  const applyServerSheet = useCallback((next: ClientOperationsHistoricalSheetAggregate) => {
    baselineRef.current = cloneRows(next.rows);
    rowsRef.current = cloneRows(next.rows);
    revisionRef.current = next.sheet_revision;
    setRows(cloneRows(next.rows));
    setRevision(next.sheet_revision);
  }, []);

  const flush = useCallback(async () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const mutations = diffHistoricalSheetMutations({
      baseline: baselineRef.current,
      next: rowsRef.current,
    });
    if (!mutations.length) {
      setStatus((current) => (current === 'pending' ? 'idle' : current));
      return;
    }
    setStatus('saving');
    try {
      const saved = await onSave({
        expected_sheet_revision: revisionRef.current,
        mutations,
      });
      if (saved) applyServerSheet(saved);
      setStatus('saved');
    } catch (error) {
      if (error instanceof ApiError && error.code === 'HISTORICAL_SHEET_REVISION_CONFLICT') {
        const current = error.details?.historical_sheet as ClientOperationsHistoricalSheetAggregate | undefined;
        if (current && typeof current.sheet_revision === 'number') {
          const localRows = cloneRows(rowsRef.current);
          baselineRef.current = cloneRows(current.rows);
          revisionRef.current = current.sheet_revision;
          setRevision(current.sheet_revision);
          rowsRef.current = localRows;
          setRows(localRows);
          const retryMutations = diffHistoricalSheetMutations({
            baseline: baselineRef.current,
            next: localRows,
          });
          if (retryMutations.length) {
            try {
              const retried = await onSave({
                expected_sheet_revision: current.sheet_revision,
                mutations: retryMutations,
              });
              if (retried) applyServerSheet(retried);
              setStatus('saved');
              return;
            } catch (retryError) {
              if (retryError instanceof ApiError && retryError.code === 'HISTORICAL_SHEET_REVISION_CONFLICT') {
                setStatus('conflict');
                return;
              }
              setStatus('error');
              throw retryError;
            }
          }
        }
        setStatus('conflict');
        return;
      }
      setStatus('error');
      throw error;
    }
  }, [applyServerSheet, onSave]);

  useEffect(() => {
    onRegisterFlush?.(() => saveChainRef.current.then(() => flush()));
  }, [flush, onRegisterFlush]);

  const scheduleSave = useCallback(() => {
    if (!canEdit || disabled) return;
    setStatus('pending');
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      saveChainRef.current = saveChainRef.current.then(() => flush()).catch(() => undefined);
    }, DEBOUNCE_MS);
  }, [canEdit, disabled, flush]);

  const commitRows = useCallback(
    (next: ClientOperationsHistoricalSheetRow[]) => {
      rowsRef.current = next;
      setRows(next);
      scheduleSave();
    },
    [scheduleSave],
  );

  const setCell = (rowId: string, columnKey: string, value: string) => {
    const text = sanitizeHistoricalSheetCellText(value);
    commitRows(
      rowsRef.current.map((row) =>
        row.row_id === rowId ? { ...row, cells: { ...row.cells, [columnKey]: text } } : row,
      ),
    );
  };

  const addRow = () => {
    if (!canEdit || disabled) return;
    const next: ClientOperationsHistoricalSheetRow = {
      row_id: newRowId(),
      sort_index: rowsRef.current.length,
      cells: {},
    };
    commitRows([...rowsRef.current, next]);
    setActive({ rowId: next.row_id, columnKey: columns[0]?.key ?? 'client_name' });
  };

  const deleteActiveRow = () => {
    if (!canEdit || disabled || !active) return;
    commitRows(rowsRef.current.filter((row) => row.row_id !== active.rowId));
    setActive(null);
  };

  const clearRange = (rowIds: string[], columnKeys: string[]) => {
    commitRows(
      rowsRef.current.map((row) => {
        if (!rowIds.includes(row.row_id)) return row;
        const cells = { ...row.cells };
        for (const key of columnKeys) cells[key] = '';
        return { ...row, cells };
      }),
    );
  };

  const pasteAt = (startRowId: string, startColumnKey: string, text: string) => {
    const grid = parseHistoricalTsvGrid(text);
    if (!grid.length) return;
    const startRowIndex = rowsRef.current.findIndex((row) => row.row_id === startRowId);
    const startColIndex = columns.findIndex((column) => column.key === startColumnKey);
    if (startRowIndex < 0 || startColIndex < 0) return;
    const next = cloneRows(rowsRef.current);
    for (let r = 0; r < grid.length; r += 1) {
      const targetIndex = startRowIndex + r;
      if (!next[targetIndex]) {
        next.push({ row_id: newRowId(), sort_index: next.length, cells: {} });
      }
      const row = next[targetIndex]!;
      for (let c = 0; c < grid[r]!.length; c += 1) {
        const column = columns[startColIndex + c];
        if (!column) continue;
        row.cells = { ...row.cells, [column.key]: grid[r]![c] ?? '' };
      }
    }
    commitRows(next.map((row, index) => ({ ...row, sort_index: index })));
  };

  const moveActive = (rowDelta: number, colDelta: number) => {
    if (!active) return;
    const rowIndex = rows.findIndex((row) => row.row_id === active.rowId);
    const colIndex = columns.findIndex((column) => column.key === active.columnKey);
    const nextRow = rows[rowIndex + rowDelta];
    const nextCol = columns[colIndex + colDelta];
    if (!nextRow || !nextCol) return;
    setActive({ rowId: nextRow.row_id, columnKey: nextCol.key });
  };

  const copySelection = async () => {
    if (!active) return;
    const row = rows.find((item) => item.row_id === active.rowId);
    const value = row?.cells[active.columnKey] ?? '';
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      /* ignore */
    }
  };

  const statusLabel =
    status === 'saving' || status === 'pending'
      ? t('clientOperations.historical.saving')
      : status === 'saved'
        ? t('clientOperations.historical.saved')
        : status === 'error'
          ? t('clientOperations.historical.saveError')
          : status === 'conflict'
            ? t('clientOperations.historical.saveConflict')
            : '';

  return (
    <div className="nx-co-sheet__historical" data-testid="client-operations-historical-sheet">
      <div className="nx-co-sheet__historical-toolbar">
        <p className="nx-co-sheet__historical-hint">{t('clientOperations.historical.modeHint')}</p>
        <div className="nx-co-sheet__historical-actions">
          <button
            type="button"
            className="nx-btn nx-btn-taxes-compact"
            disabled={!canEdit || disabled}
            onClick={addRow}
          >
            {t('clientOperations.historical.addRow')}
          </button>
          <button
            type="button"
            className="nx-btn nx-btn-taxes-compact"
            disabled={!canEdit || disabled || !active}
            onClick={deleteActiveRow}
          >
            {t('clientOperations.historical.deleteRow')}
          </button>
          <button
            type="button"
            className="nx-btn nx-btn-taxes-compact"
            disabled={!canEdit || disabled || revision <= 0}
            onClick={() => {
              void onUndo(revisionRef.current)
                .then((saved) => {
                  if (saved) applyServerSheet(saved);
                  setStatus('saved');
                })
                .catch((error) => {
                  if (error instanceof ApiError && error.code === 'HISTORICAL_SHEET_REVISION_CONFLICT') {
                    const current = error.details?.historical_sheet as
                      | ClientOperationsHistoricalSheetAggregate
                      | undefined;
                    const pending = diffHistoricalSheetMutations({
                      baseline: baselineRef.current,
                      next: rowsRef.current,
                    });
                    if (current && !pending.length) applyServerSheet(current);
                    else if (current && typeof current.sheet_revision === 'number') {
                      baselineRef.current = cloneRows(current.rows);
                      revisionRef.current = current.sheet_revision;
                      setRevision(current.sheet_revision);
                    }
                    setStatus('conflict');
                    return;
                  }
                  setStatus('error');
                });
            }}
          >
            {t('clientOperations.historical.undo')}
          </button>
          {statusLabel ? (
            <span
              className={`nx-co-sheet__historical-status is-${status}`}
              role="status"
              aria-live="polite"
              data-testid="client-operations-historical-save-status"
            >
              {statusLabel}
            </span>
          ) : null}
        </div>
      </div>
      <div className="nx-co-sheet__canvas" tabIndex={0}>
        <table className="nx-co-sheet__table">
          <thead>
            <tr>
              {columns.map((column) => (
                <th key={column.key} style={{ textAlign: column.align }}>
                  {column.label_key ? t(column.label_key) : column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={Math.max(1, columns.length)} className="nx-co-sheet__historical-empty">
                  {t('clientOperations.historical.empty')}
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr key={row.row_id}>
                  {columns.map((column) => {
                    const focused = active?.rowId === row.row_id && active.columnKey === column.key;
                    return (
                      <td key={column.key} data-col={column.key}>
                        <input
                          className="nx-co-sheet__historical-input"
                          value={row.cells[column.key] ?? ''}
                          disabled={!canEdit || disabled}
                          aria-label={column.label_key ? t(column.label_key) : column.label}
                          onFocus={() => setActive({ rowId: row.row_id, columnKey: column.key })}
                          onChange={(event) => setCell(row.row_id, column.key, event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.preventDefault();
                              moveActive(1, 0);
                            } else if (event.key === 'Tab') {
                              event.preventDefault();
                              moveActive(0, event.shiftKey ? -1 : 1);
                            } else if (event.key === 'ArrowDown') {
                              event.preventDefault();
                              moveActive(1, 0);
                            } else if (event.key === 'ArrowUp') {
                              event.preventDefault();
                              moveActive(-1, 0);
                            } else if (event.key === 'ArrowRight' && event.ctrlKey) {
                              event.preventDefault();
                              moveActive(0, 1);
                            } else if (event.key === 'ArrowLeft' && event.ctrlKey) {
                              event.preventDefault();
                              moveActive(0, -1);
                            } else if (event.key === 'Delete' && event.ctrlKey) {
                              event.preventDefault();
                              clearRange([row.row_id], [column.key]);
                            }
                          }}
                          onPaste={(event) => {
                            const text = event.clipboardData.getData('text/plain');
                            if (!text.includes('\t') && !text.includes('\n')) return;
                            event.preventDefault();
                            pasteAt(row.row_id, column.key, text);
                          }}
                          onCopy={() => {
                            void copySelection();
                          }}
                          data-focused={focused ? 'true' : 'false'}
                        />
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function historicalSheetHasUnsavedChanges(
  baseline: ClientOperationsHistoricalSheetRow[],
  next: ClientOperationsHistoricalSheetRow[],
): boolean {
  return !historicalSheetRowsEqual(baseline, next);
}
