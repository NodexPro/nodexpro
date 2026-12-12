import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildNotesCellDisplayHe,
  notesCellTextEquals,
} from '../../src/domains/client-operations/client-operations-notes.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));

test('notes cell shows latest body; empty is empty, never a dash', () => {
  const cell = buildNotesCellDisplayHe([
    {
      type_code: 'reminder',
      body: 'להתקשר לגבי מקדמות אחרי הצהריים ולבדוק מסמכים',
      reminder_at: '2026-12-12T20:30:00.000Z',
      updated_at: '2026-12-12T18:00:00.000Z',
    },
  ]);
  assert.equal(cell.cell_text_he, 'להתקשר לגבי מקדמות אחרי הצהריים ולבדוק מסמכים');
  assert.equal(cell.cell_label_key, null);
  assert.equal(cell.tooltip?.body, 'להתקשר לגבי מקדמות אחרי הצהריים ולבדוק מסמכים');
  assert.equal((cell.tooltip as { type_he?: string } | null)?.type_he, undefined);
});

test('latest updated note body wins; history count is preserved', () => {
  const cell = buildNotesCellDisplayHe([
    {
      type_code: 'reminder',
      body: 'ישן',
      reminder_at: null,
      updated_at: '2026-12-01T10:00:00.000Z',
    },
    {
      type_code: 'call',
      body: 'שיחה עם הלקוח',
      reminder_at: null,
      updated_at: '2026-12-12T10:00:00.000Z',
    },
  ]);
  assert.equal(cell.cell_text_he, 'שיחה עם הלקוח');
  assert.equal(cell.count, 2);
});

test('empty body is empty cell, not a dash', () => {
  const empty = buildNotesCellDisplayHe([]);
  assert.equal(empty.cell_text_he, null);
  assert.equal(empty.tooltip, null);
  const blank = buildNotesCellDisplayHe([
    { type_code: 'note_no_date', body: '', reminder_at: null, updated_at: '2026-12-12T10:00:00.000Z' },
  ]);
  assert.equal(blank.cell_text_he, null);
  assert.doesNotMatch(blank.cell_text_he ?? '', /—|-/);
});

test('unchanged text is equal so the command must skip the write', () => {
  assert.equal(notesCellTextEquals('same', 'same'), true);
  assert.equal(notesCellTextEquals('same', 'other'), false);
});

test('Excel notes cell uses existing custom-cell editor and one named command', () => {
  const view = readFileSync(
    join(dir, '../../../web/src/components/client-operations/ClientOperationsRegistryView.tsx'),
    'utf8',
  );
  const css = readFileSync(
    join(dir, '../../../web/src/styles/nx-client-operations-spreadsheet.css'),
    'utf8',
  );
  const notes = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-notes.service.ts'),
    'utf8',
  );
  const commands = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-registry-custom-columns.service.ts'),
    'utf8',
  );
  const incremental = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-registry-incremental.pure.ts'),
    'utf8',
  );
  const toasts = readFileSync(join(dir, '../../../web/src/components/ReminderToasts.tsx'), 'utf8');
  const scheduler = readFileSync(
    join(dir, '../../src/domains/work-engine/work-engine.scheduler.service.ts'),
    'utf8',
  );
  assert.match(view, /set_client_operations_notes_cell/);
  assert.match(view, /beginNotesCellEdit/);
  assert.match(view, /nx-co-sheet__custom-cell-input/);
  assert.doesNotMatch(view, /openNotesModal/);
  assert.doesNotMatch(view, /ClientNoteModal/);
  assert.doesNotMatch(view, /moduleClientOperationsCreateNote/);
  assert.doesNotMatch(view, /moduleClientOperationsOperationalNotes/);
  assert.match(commands, /set_client_operations_notes_cell/);
  assert.match(commands, /INACTIVE_BLOCKED_REGISTRY_COMMANDS/);
  assert.match(incremental, /set_client_operations_notes_cell/);
  assert.match(notes, /NOTES_CELL_INSERT_TYPE_CODE = 'note_no_date'/);
  assert.match(notes, /return \{ reminders: \[\] \}/);
  assert.doesNotMatch(notes, /intakeWorkEvent/);
  assert.doesNotMatch(toasts, /moduleClientOperationsRemindersDue/);
  assert.doesNotMatch(toasts, /setInterval/);
  assert.doesNotMatch(scheduler, /client_operational_notes/);
  assert.match(css, /\.nx-co-sheet__custom-cell[\s\S]*white-space:\s*nowrap/);
});
