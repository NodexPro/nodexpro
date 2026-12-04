import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  diffHistoricalSheetMutations,
  parseHistoricalTsvGrid,
  sanitizeHistoricalSheetCellText,
  shouldAcceptIncomingHistoricalSheet,
  threeWayHistoricalSheetMerge,
} from '../src/lib/client-operations-historical-sheet.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));

test('historical sheet paste is TSV text and never executes formulas', () => {
  assert.equal(sanitizeHistoricalSheetCellText('=SUM(A1)'), '=SUM(A1)');
  assert.deepEqual(parseHistoricalTsvGrid('Name\tVAT\r\nA\tB'), [
    ['Name', 'VAT'],
    ['A', 'B'],
  ]);
  const mutations = diffHistoricalSheetMutations({
    baseline: [{ row_id: 'r1', sort_index: 0, cells: { client_name: '' } }],
    next: [{ row_id: 'r1', sort_index: 0, cells: { client_name: 'Office' } }],
  });
  assert.deepEqual(mutations, [
    { op: 'upsert_cells', row_id: 'r1', cells: { client_name: 'Office' } },
  ]);
});

test('historical UI is backend sheet_kind, grey tabs, named-command autosave, no extra GET', () => {
  const tabs = readFileSync(
    join(dir, '../src/components/client-operations/ClientOperationsPeriodSheetTabs.tsx'),
    'utf8',
  );
  const view = readFileSync(
    join(dir, '../src/components/client-operations/ClientOperationsRegistryView.tsx'),
    'utf8',
  );
  const page = readFileSync(join(dir, '../src/pages/ClientOperationsRegistry.tsx'), 'utf8');
  const css = readFileSync(join(dir, '../src/styles/nx-client-operations-spreadsheet.css'), 'utf8');
  const grid = readFileSync(
    join(dir, '../src/components/client-operations/ClientOperationsHistoricalSheetGrid.tsx'),
    'utf8',
  );
  assert.match(tabs, /data-sheet-kind/);
  assert.match(tabs, /is-historical/);
  assert.match(tabs, /confirm_legacy_work_start/);
  assert.match(tabs, /useState\(needsWorkStart\)/);
  assert.doesNotMatch(tabs, /workStartPeriodKey\s*</);
  assert.match(css, /\.nx-co-sheet__period-tab \{[\s\S]*flex:\s*1 1 0;/);
  assert.match(css, /\.nx-co-sheet__period-tab--plus \{[\s\S]*flex:\s*0 0 auto;/);
  assert.match(css, /\.nx-co-sheet__period-tab\.is-historical/);
  assert.match(view, /selected_sheet_kind === 'historical'/);
  assert.match(view, /save_client_operations_historical_sheet/);
  assert.match(page, /complete_client_operations_incomplete_work_years/);
  assert.match(page, /historical_sheet/);
  assert.doesNotMatch(grid, /localStorage|sessionStorage|indexedDB/i);
  assert.doesNotMatch(page, /localStorage\.setItem|sessionStorage\.setItem/);
  assert.match(grid, /DEBOUNCE_MS/);
  assert.match(grid, /onPaste/);
  assert.match(grid, /threeWayHistoricalSheetMerge/);
  assert.match(grid, /enqueueHistoricalPeriodSave/);
  assert.match(grid, /const localRows = cloneRows\(rowsRef\.current\)/);
  assert.match(grid, /DISPLAY_MIN_ROWS/);
  assert.match(grid, /nx-co-sheet__filler-row/);
  assert.match(grid, /<colgroup>/);
  assert.match(grid, /event\.key === 'ArrowLeft'/);
  assert.match(grid, /event\.key === 'ArrowRight'/);
  assert.doesNotMatch(grid, /event\.key === 'ArrowRight' && event\.ctrlKey/);
  assert.match(grid, /beforeunload/);
  assert.match(grid, /historicalRamDrafts/);
  assert.doesNotMatch(grid, /localStorage|sessionStorage|indexedDB/i);
});

test('same-sheet sequential rebase keeps later deletes and does not revert another editor', () => {
  const sent = [{ row_id: 'r1', sort_index: 0, cells: { client_name: 'Office' } }];
  const localCleared = [{ row_id: 'r1', sort_index: 0, cells: { client_name: '' } }];
  const serverSaved = [{ row_id: 'r1', sort_index: 0, cells: { client_name: 'Office' } }];
  const afterOwnSave = threeWayHistoricalSheetMerge({
    sentRows: sent,
    localRows: localCleared,
    serverRows: serverSaved,
  });
  assert.equal(afterOwnSave.hasUnsentEdits, true);
  assert.equal(afterOwnSave.overlappingKeys.length, 0);
  assert.equal(afterOwnSave.rows[0]?.cells.client_name, '');

  const otherEditor = [{ row_id: 'r1', sort_index: 0, cells: { client_name: 'Other office' } }];
  const realConflict = threeWayHistoricalSheetMerge({
    sentRows: sent,
    localRows: localCleared,
    serverRows: otherEditor,
  });
  assert.ok(realConflict.overlappingKeys.length > 0);
  assert.equal(realConflict.rows[0]?.cells.client_name, '');
  assert.equal(
    shouldAcceptIncomingHistoricalSheet({
      incomingPeriodKey: '2025-01',
      incomingRevision: 3,
      currentPeriodKey: '2025-01',
      currentRevision: 4,
      hasLocalDraft: false,
    }),
    false,
  );
  assert.equal(
    shouldAcceptIncomingHistoricalSheet({
      incomingPeriodKey: '2025-01',
      incomingRevision: 5,
      currentPeriodKey: '2025-01',
      currentRevision: 4,
      hasLocalDraft: true,
    }),
    false,
  );
});

test('historical focused cell uses a single 1px program border without nested input chrome', () => {
  const css = readFileSync(join(dir, '../src/styles/nx-client-operations-spreadsheet.css'), 'utf8');
  const grid = readFileSync(
    join(dir, '../src/components/client-operations/ClientOperationsHistoricalSheetGrid.tsx'),
    'utf8',
  );
  assert.match(css, /\.nx-co-sheet__historical \.nx-co-sheet__table td\.is-focused \{[^}]*outline:\s*none/);
  assert.match(css, /\.nx-co-sheet__historical \.nx-co-sheet__table td\.is-focused \{[^}]*border-color:\s*var\(--nx-co-brand\)/);
  assert.match(css, /\.nx-co-sheet__historical \.nx-co-sheet__table td\.is-focused \{[^}]*box-shadow:\s*none/);
  assert.doesNotMatch(css, /\.nx-co-sheet__historical \.nx-co-sheet__table td\.is-focused \{[^}]*outline:\s*1px solid/);
  assert.match(css, /\.nx-co-sheet__historical \.nx-co-sheet__historical-input:focus[\s\S]*outline:\s*0 !important/);
  assert.match(grid, /event\.currentTarget\.select\(\)/);
  assert.match(grid, /event\.key === 'Delete' \|\| event\.key === 'Backspace'/);
});

test('historical grid is display-only filler until a cell is typed', () => {
  const grid = readFileSync(
    join(dir, '../src/components/client-operations/ClientOperationsHistoricalSheetGrid.tsx'),
    'utf8',
  );
  assert.match(grid, /materializeFillerRow/);
  assert.match(grid, /data-filler-index/);
  assert.doesNotMatch(grid, /colSpan=\{Math\.max\(1, columns\.length\)\}/);
});

test('טיפול חיצוני is localized for he, en, and ru', () => {
  const he = JSON.parse(readFileSync(join(dir, '../src/i18n/he.json'), 'utf8')) as {
    clientOperations: { incomeTaxDeductionsExternalHandling?: string; taxes?: { frequency?: { external?: string } } };
  };
  const en = JSON.parse(readFileSync(join(dir, '../src/i18n/en.json'), 'utf8')) as {
    clientOperations: { incomeTaxDeductionsExternalHandling?: string; taxes?: { frequency?: { external?: string } } };
  };
  const ru = JSON.parse(readFileSync(join(dir, '../src/i18n/ru.json'), 'utf8')) as {
    clientOperations: { incomeTaxDeductionsExternalHandling?: string; taxes?: { frequency?: { external?: string } } };
  };
  assert.equal(he.clientOperations.incomeTaxDeductionsExternalHandling, 'טיפול חיצוני');
  assert.equal(he.clientOperations.taxes?.frequency?.external, 'טיפול חיצוני');
  assert.equal(en.clientOperations.incomeTaxDeductionsExternalHandling, 'External handling');
  assert.equal(en.clientOperations.taxes?.frequency?.external, 'External handling');
  assert.equal(ru.clientOperations.incomeTaxDeductionsExternalHandling, 'Внешнее обслуживание');
  assert.equal(ru.clientOperations.taxes?.frequency?.external, 'Внешнее обслуживание');
});
