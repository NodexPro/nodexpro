import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isClientOperationsFormulaBarColumn,
  isClientOperationsFormulaBarEditable,
} from '../src/lib/client-operations-formula-bar.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const viewSource = readFileSync(
  join(dir, '../src/components/client-operations/ClientOperationsRegistryView.tsx'),
  'utf8',
);
const he = readFileSync(join(dir, '../src/i18n/he.json'), 'utf8');
const en = readFileSync(join(dir, '../src/i18n/en.json'), 'utf8');
const ru = readFileSync(join(dir, '../src/i18n/ru.json'), 'utf8');

test('formula bar is custom-column and notes only', () => {
  assert.equal(
    isClientOperationsFormulaBarColumn({ cell_kind: 'custom', custom_column_id: 'col-1' }),
    true,
  );
  assert.equal(
    isClientOperationsFormulaBarColumn({ cell_kind: 'notes' }),
    true,
  );
  assert.equal(
    isClientOperationsFormulaBarColumn({ cell_kind: 'text', custom_column_id: 'col-1' }),
    false,
  );
  assert.equal(
    isClientOperationsFormulaBarColumn({ cell_kind: 'custom', custom_column_id: '' }),
    false,
  );
  assert.equal(
    isClientOperationsFormulaBarEditable({
      canEdit: true,
      column: { cell_kind: 'custom', custom_column_id: 'col-1', editable: true },
    }),
    true,
  );
  assert.equal(
    isClientOperationsFormulaBarEditable({
      canEdit: true,
      column: { cell_kind: 'custom', custom_column_id: 'col-1', editable: false },
    }),
    false,
  );
  assert.equal(
    isClientOperationsFormulaBarEditable({
      canEdit: true,
      column: { cell_kind: 'notes', editable: true },
    }),
    true,
  );
});

test('formula bar lives on the existing toolbar and shares custom-cell save', () => {
  assert.match(viewSource, /nx-co-sheet__formula-bar/);
  assert.match(viewSource, /client-operations-formula-bar/);
  assert.match(viewSource, /scheduleCustomCellAutosave\(formulaRow, formulaColumn, next\)/);
  assert.match(viewSource, /commitCustomCellEdit\(formulaRow, formulaColumn, next\)/);
  assert.match(viewSource, /cancelCustomCellEdit\(formulaRow, formulaColumn\)/);
  assert.match(viewSource, /formulaColumn.cell_kind === 'notes'/);
  assert.match(viewSource, /commitNotesCellEdit\(formulaRow, formulaColumn, next\)/);
  assert.match(viewSource, /cancelNotesCellEdit\(formulaRow, formulaColumn\)/);
  assert.match(viewSource, /notesDraftOverlay/);
  assert.doesNotMatch(viewSource, /localStorage|sessionStorage|indexedDB/i);
});

test('formula bar i18n exists in he/en/ru', () => {
  assert.match(he, /"formulaBar":\s*"תוכן התא"/);
  assert.match(en, /"formulaBar":\s*"Cell contents"/);
  assert.match(ru, /"formulaBar":\s*"Содержимое ячейки"/);
});
