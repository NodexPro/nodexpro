import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  diffHistoricalSheetMutations,
  parseHistoricalTsvGrid,
  sanitizeHistoricalSheetCellText,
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
  assert.doesNotMatch(tabs, /workStartPeriodKey\s*</);
  assert.match(css, /\.nx-co-sheet__period-tab\.is-historical/);
  assert.match(view, /selected_sheet_kind === 'historical'/);
  assert.match(view, /save_client_operations_historical_sheet/);
  assert.match(page, /complete_client_operations_incomplete_work_years/);
  assert.match(page, /historical_sheet/);
  assert.doesNotMatch(grid, /localStorage|sessionStorage|indexedDB/i);
  assert.doesNotMatch(page, /localStorage\.setItem|sessionStorage\.setItem/);
  assert.match(grid, /DEBOUNCE_MS/);
  assert.match(grid, /onPaste/);
});
