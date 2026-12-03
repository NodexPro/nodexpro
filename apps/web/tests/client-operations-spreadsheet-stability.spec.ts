import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const cssSource = readFileSync(join(dir, '../src/styles/nx-client-operations-spreadsheet.css'), 'utf8');
const viewSource = readFileSync(
  join(dir, '../src/components/client-operations/ClientOperationsRegistryView.tsx'),
  'utf8',
);

test('spreadsheet table width is the sum of columns, not min-width 100%', () => {
  const tableBlock = cssSource.slice(cssSource.indexOf('.nx-co-sheet__table {'));
  const rule = tableBlock.slice(0, tableBlock.indexOf('.nx-co-sheet__table td'));
  assert.match(rule, /--nx-co-sheet-table-width/);
  assert.doesNotMatch(rule, /min-width:\s*100%/);
  assert.match(viewSource, /sumClientOperationsSpreadsheetColumnWidths/);
  assert.match(viewSource, /--nx-co-sheet-table-width/);
});

test('cells clip overflow instead of expanding min-width from text', () => {
  assert.match(cssSource, /\.nx-co-sheet__table th,\s*\.nx-co-sheet__table td \{[\s\S]*?min-width:\s*0/s);
  assert.match(cssSource, /\.nx-co-sheet__table td \{\s*overflow:\s*hidden/);
});
