import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ApiError } from '../../api/client';
import { useI18n } from '../../i18n/I18nProvider';
import {
  cloneHistoricalSheetRows,
  diffHistoricalSheetMutations,
  historicalSheetRowsEqual,
  parseHistoricalTsvGrid,
  sanitizeHistoricalSheetCellText,
  shouldAcceptIncomingHistoricalSheet,
  threeWayHistoricalSheetMerge,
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
const DISPLAY_MIN_ROWS = 24;

/** In-RAM drafts only — not a frontend aggregate cache and not a durable browser store. */
const historicalRamDrafts = new Map<string, ClientOperationsHistoricalSheetRow[]>();

/** Per-period command chain. Other sheets stay independent; navigation is not blocked. */
const historicalPeriodSaveChains = new Map<string, Promise<void>>();

function enqueueHistoricalPeriodSave(periodKey: string, task: () => Promise<void>): Promise<void> {
  const next = (historicalPeriodSaveChains.get(periodKey) ?? Promise.resolve()).then(task, task);
  historicalPeriodSaveChains.set(
    periodKey,
    next.catch(() => undefined),
  );
  return next;
}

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
  return cloneHistoricalSheetRows(rows);
}

function hasPendingHistoricalDraft(
  baseline: ClientOperationsHistoricalSheetRow[],
  next: ClientOperationsHistoricalSheetRow[],
  status: SaveStatus,
): boolean {
  if (status === 'saving' || status === 'pending') return true;
  return diffHistoricalSheetMutations({ baseline, next }).length > 0;
}

export function ClientOperationsHistoricalSheetGrid(props: Props) {
  const { sheet, canEdit, disabled, onSave, onUndo, onRegisterFlush } = props;
  const { t } = useI18n();
  const columns = useMemo(
    () => sheet.columns.filter((column) => column.visible !== false),
    [sheet.columns],
  );
  const [rows, setRows] = useState<ClientOperationsHistoricalSheetRow[]>(() =>
    cloneRows(historicalRamDrafts.get(sheet.operational_period_key) ?? sheet.rows),
  );
  const [revision, setRevision] = useState(sheet.sheet_revision);
  const [active, setActive] = useState<{ rowId: string; columnKey: string } | null>(null);
  const [fillerActive, setFillerActive] = useState<{ index: number; columnKey: string } | null>(null);
  const [status, setStatus] = useState<SaveStatus>('idle');
  const baselineRef = useRef(cloneRows(sheet.rows));
  const rowsRef = useRef(rows);
  const revisionRef = useRef(revision);
  const statusRef = useRef(status);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveChainRef = useRef(Promise.resolve());
  const flushingRef = useRef(false);
  const queuedFlushRef = useRef(false);
  const fillerInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    const draft = historicalRamDrafts.get(sheet.operational_period_key);
    baselineRef.current = cloneRows(sheet.rows);
    rowsRef.current = cloneRows(draft ?? sheet.rows);
    revisionRef.current = sheet.sheet_revision;
    setRows(cloneRows(draft ?? sheet.rows));
    setRevision(sheet.sheet_revision);
    setStatus('idle');
    setActive(null);
    setFillerActive(null);
  }, [sheet.operational_period_key]);

  useEffect(() => {
    const pending = diffHistoricalSheetMutations({
      baseline: baselineRef.current,
      next: rowsRef.current,
    });
    const accept = shouldAcceptIncomingHistoricalSheet({
      incomingPeriodKey: sheet.operational_period_key,
      incomingRevision: sheet.sheet_revision,
      currentPeriodKey: sheet.operational_period_key,
      currentRevision: revisionRef.current,
      hasLocalDraft: pending.length > 0 || statusRef.current === 'saving' || statusRef.current === 'pending',
    });
    if (!accept) return;
    baselineRef.current = cloneRows(sheet.rows);
    rowsRef.current = cloneRows(sheet.rows);
    revisionRef.current = sheet.sheet_revision;
    setRows(cloneRows(sheet.rows));
    setRevision(sheet.sheet_revision);
  }, [sheet.sheet_revision, sheet.rows, sheet.operational_period_key]);

  const persistRamDraft = useCallback(
    (next: ClientOperationsHistoricalSheetRow[]) => {
      const pending = diffHistoricalSheetMutations({
        baseline: baselineRef.current,
        next,
      });
      if (pending.length) historicalRamDrafts.set(sheet.operational_period_key, cloneRows(next));
      else historicalRamDrafts.delete(sheet.operational_period_key);
    },
    [sheet.operational_period_key],
  );

  const applyServerSheet = useCallback(
    (next: ClientOperationsHistoricalSheetAggregate) => {
      baselineRef.current = cloneRows(next.rows);
      rowsRef.current = cloneRows(next.rows);
      revisionRef.current = next.sheet_revision;
      historicalRamDrafts.delete(next.operational_period_key);
      setRows(cloneRows(next.rows));
      setRevision(next.sheet_revision);
    },
    [],
  );

  const flush = useCallback(async () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (flushingRef.current) {
      queuedFlushRef.current = true;
      return;
    }
    flushingRef.current = true;
    try {
      while (true) {
        queuedFlushRef.current = false;
        const sentRows = cloneRows(rowsRef.current);
        const mutations = diffHistoricalSheetMutations({
          baseline: baselineRef.current,
          next: sentRows,
        });
        if (!mutations.length) {
          setStatus((current) => (current === 'pending' || current === 'saving' ? 'idle' : current));
          if (!queuedFlushRef.current) break;
          continue;
        }
        setStatus('saving');
        try {
          const saved = await onSave({
            expected_sheet_revision: revisionRef.current,
            mutations,
          });
          const serverRows = saved ? cloneRows(saved.rows) : sentRows;
          const serverRevision = saved?.sheet_revision ?? revisionRef.current + 1;
          const merged = threeWayHistoricalSheetMerge({
            sentRows,
            localRows: rowsRef.current,
            serverRows,
          });
          baselineRef.current = serverRows;
          revisionRef.current = serverRevision;
          setRevision(serverRevision);
          if (!merged.hasUnsentEdits) {
            if (saved) applyServerSheet(saved);
            else {
              rowsRef.current = serverRows;
              persistRamDraft(serverRows);
              setRows(serverRows);
            }
            setStatus('saved');
            if (!queuedFlushRef.current) break;
            continue;
          }
          rowsRef.current = merged.rows;
          persistRamDraft(merged.rows);
          setRows(merged.rows);
          continue;
        } catch (error) {
          if (error instanceof ApiError && error.code === 'HISTORICAL_SHEET_REVISION_CONFLICT') {
            const current = error.details?.historical_sheet as
              | ClientOperationsHistoricalSheetAggregate
              | undefined;
            const localRows = cloneRows(rowsRef.current);
            persistRamDraft(localRows);
            if (!current || typeof current.sheet_revision !== 'number') {
              setStatus('conflict');
              break;
            }
            const merged = threeWayHistoricalSheetMerge({
              sentRows,
              localRows,
              serverRows: current.rows,
            });
            baselineRef.current = cloneRows(current.rows);
            revisionRef.current = current.sheet_revision;
            setRevision(current.sheet_revision);
            rowsRef.current = merged.rows;
            persistRamDraft(merged.rows);
            setRows(merged.rows);
            if (merged.overlappingKeys.length) {
              setStatus('conflict');
              break;
            }
            if (!merged.hasUnsentEdits) {
              applyServerSheet(current);
              setStatus('saved');
              break;
            }
            continue;
          }
          persistRamDraft(rowsRef.current);
          setStatus('error');
          throw error;
        }
      }
    } finally {
      flushingRef.current = false;
      if (queuedFlushRef.current) {
        queuedFlushRef.current = false;
        await flush();
      }
    }
  }, [applyServerSheet, onSave, persistRamDraft]);

  useEffect(() => {
    onRegisterFlush?.(() =>
      enqueueHistoricalPeriodSave(sheet.operational_period_key, () => flush()),
    );
  }, [flush, onRegisterFlush, sheet.operational_period_key]);

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!hasPendingHistoricalDraft(baselineRef.current, rowsRef.current, statusRef.current)) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  useEffect(
    () => () => {
      persistRamDraft(rowsRef.current);
    },
    [persistRamDraft],
  );

  const scheduleSave = useCallback(() => {
    if (!canEdit || disabled) return;
    setStatus('pending');
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      saveChainRef.current = enqueueHistoricalPeriodSave(sheet.operational_period_key, () =>
        flush().catch(() => undefined),
      );
    }, DEBOUNCE_MS);
  }, [canEdit, disabled, flush, sheet.operational_period_key]);

  useEffect(() => {
    const pending = diffHistoricalSheetMutations({
      baseline: baselineRef.current,
      next: rowsRef.current,
    });
    if (!pending.length) return;
    scheduleSave();
  }, [sheet.operational_period_key, scheduleSave]);

  const commitRows = useCallback(
    (next: ClientOperationsHistoricalSheetRow[]) => {
      rowsRef.current = next;
      persistRamDraft(next);
      setRows(next);
      scheduleSave();
    },
    [persistRamDraft, scheduleSave],
  );

  const setCell = (rowId: string, columnKey: string, value: string) => {
    const text = sanitizeHistoricalSheetCellText(value);
    commitRows(
      rowsRef.current.map((row) =>
        row.row_id === rowId ? { ...row, cells: { ...row.cells, [columnKey]: text } } : row,
      ),
    );
  };

  const materializeFillerRow = (columnKey: string, value = ''): string => {
    const next: ClientOperationsHistoricalSheetRow = {
      row_id: newRowId(),
      sort_index: rowsRef.current.length,
      cells: value ? { [columnKey]: sanitizeHistoricalSheetCellText(value) } : {},
    };
    commitRows([...rowsRef.current, next]);
    setFillerActive(null);
    setActive({ rowId: next.row_id, columnKey });
    return next.row_id;
  };

  const addRow = () => {
    if (!canEdit || disabled) return;
    materializeFillerRow(columns[0]?.key ?? 'client_name');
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

  const fillerCount = Math.max(0, DISPLAY_MIN_ROWS - rows.length);

  const moveActive = (rowDelta: number, colDelta: number) => {
    const colIndex = columns.findIndex(
      (column) => column.key === (active?.columnKey ?? fillerActive?.columnKey),
    );
    const nextCol = columns[colIndex + colDelta] ?? (colDelta === 0 ? columns[colIndex] : undefined);
    if (!nextCol) return;
    if (fillerActive) {
      const nextIndex = fillerActive.index + rowDelta;
      if (nextIndex < 0) {
        const last = rows[rows.length - 1];
        setFillerActive(null);
        if (last) setActive({ rowId: last.row_id, columnKey: nextCol.key });
        return;
      }
      if (nextIndex < fillerCount) setFillerActive({ index: nextIndex, columnKey: nextCol.key });
      return;
    }
    if (!active) return;
    const rowIndex = rows.findIndex((row) => row.row_id === active.rowId);
    const nextRow = rows[rowIndex + rowDelta];
    if (nextRow) {
      setFillerActive(null);
      setActive({ rowId: nextRow.row_id, columnKey: nextCol.key });
      return;
    }
    if (rowDelta > 0 && fillerCount > 0) {
      setActive(null);
      setFillerActive({ index: 0, columnKey: nextCol.key });
    }
  };

  useEffect(() => {
    if (!fillerActive) return;
    fillerInputRef.current?.focus();
  }, [fillerActive]);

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

  const onCellKeyDown = (
    event: KeyboardEvent<HTMLInputElement>,
    rowId: string | null,
    columnKey: string,
  ) => {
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
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      moveActive(0, 1);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      moveActive(0, -1);
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && rowId) {
      const target = event.currentTarget;
      const selectedAll =
        target.selectionStart === 0 && target.selectionEnd === target.value.length && target.value.length > 0;
      const caretOnly = target.selectionStart === target.selectionEnd;
      if (event.ctrlKey || selectedAll || (event.key === 'Delete' && caretOnly)) {
        event.preventDefault();
        clearRange([rowId], [columnKey]);
      }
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
                      persistRamDraft(rowsRef.current);
                    }
                    setStatus('conflict');
                    return;
                  }
                  persistRamDraft(rowsRef.current);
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
          <colgroup>
            {columns.map((column) => (
              <col
                key={column.key}
                style={
                  column.default_width_px
                    ? { width: `${column.default_width_px}px` }
                    : undefined
                }
              />
            ))}
          </colgroup>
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
            {rows.map((row) => (
              <tr key={row.row_id}>
                {columns.map((column) => {
                  const focused = active?.rowId === row.row_id && active.columnKey === column.key;
                  return (
                    <td
                      key={column.key}
                      data-col={column.key}
                      className={focused ? 'is-focused' : undefined}
                    >
                      <input
                        className="nx-co-sheet__historical-input"
                        value={row.cells[column.key] ?? ''}
                        disabled={!canEdit || disabled}
                        aria-label={column.label_key ? t(column.label_key) : column.label}
                        onFocus={(event) => {
                          setFillerActive(null);
                          setActive({ rowId: row.row_id, columnKey: column.key });
                          event.currentTarget.select();
                        }}
                        onChange={(event) => setCell(row.row_id, column.key, event.target.value)}
                        onKeyDown={(event) => onCellKeyDown(event, row.row_id, column.key)}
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
            ))}
            {Array.from({ length: fillerCount }, (_, fillerIndex) => (
              <tr key={`filler-${fillerIndex}`} className="nx-co-sheet__filler-row">
                {columns.map((column) => {
                  const focused =
                    fillerActive?.index === fillerIndex && fillerActive.columnKey === column.key;
                  return (
                    <td
                      key={column.key}
                      data-col={column.key}
                      className={focused ? 'is-focused' : undefined}
                    >
                      <input
                        ref={focused ? fillerInputRef : undefined}
                        className="nx-co-sheet__historical-input"
                        value=""
                        disabled={!canEdit || disabled}
                        aria-label={column.label_key ? t(column.label_key) : column.label}
                        data-filler-index={fillerIndex}
                        data-col={column.key}
                        onFocus={() => {
                          setActive(null);
                          setFillerActive({ index: fillerIndex, columnKey: column.key });
                        }}
                        onChange={(event) => {
                          const text = event.target.value;
                          if (!text) return;
                          materializeFillerRow(column.key, text);
                        }}
                        onKeyDown={(event) => onCellKeyDown(event, null, column.key)}
                        data-focused={focused ? 'true' : 'false'}
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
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
