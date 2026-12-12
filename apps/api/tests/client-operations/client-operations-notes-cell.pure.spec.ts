import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildNotesCellDisplayHe,
  isOperationalNoteReminderDue,
  operationalNoteReminderDueWindow,
} from '../../src/domains/client-operations/client-operations-notes.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));

test('notes cell shows only the existing type name, not body or clock', () => {
  const cell = buildNotesCellDisplayHe([
    {
      type_code: 'reminder',
      body: 'להתקשר לגבי מקדמות אחרי הצהריים ולבדוק מסמכים',
      reminder_at: '2026-12-12T20:30:00.000Z',
      updated_at: '2026-12-12T18:00:00.000Z',
    },
  ]);
  assert.equal(cell.cell_text_he, 'תזכורת');
  assert.equal(cell.cell_label_key, 'clientOperations.notes.reminder');
  assert.doesNotMatch(cell.cell_text_he ?? '', /להתקשר/);
  assert.doesNotMatch(cell.cell_text_he ?? '', /20:30/);
  assert.equal(cell.tooltip?.type_he, 'תזכורת');
  assert.equal(cell.tooltip?.body, 'להתקשר לגבי מקדמות אחרי הצהריים ולבדוק מסמכים');
  assert.equal(cell.tooltip?.at_iso, '2026-12-12T20:30:00.000Z');
  assert.equal(cell.tooltip?.date_he, '12.12.2026');
  assert.equal(cell.tooltip?.time_he, '22:30');
});

test('call type uses שיחה; latest updated note wins', () => {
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
  assert.equal(cell.cell_text_he, 'שיחה');
  assert.equal(cell.count, 2);
});

test('Jerusalem due window is 2 minutes back and 5 seconds forward; misses are not due', () => {
  const now = Date.parse('2026-12-12T20:00:00.000Z');
  const { start, end } = operationalNoteReminderDueWindow(now);
  assert.equal(start.toISOString(), '2026-12-12T19:58:00.000Z');
  assert.equal(end.toISOString(), '2026-12-12T20:00:05.000Z');
  assert.equal(isOperationalNoteReminderDue(now, '2026-12-12T19:59:30.000Z'), true);
  assert.equal(isOperationalNoteReminderDue(now, '2026-12-12T19:57:00.000Z'), false);
  assert.equal(isOperationalNoteReminderDue(now, '2026-12-12T20:01:00.000Z'), false);
});

test('near-future reminder is due only inside the 2-minute lookback; missed after the window', () => {
  const createdAt = Date.parse('2026-12-12T20:00:00.000Z');
  const dueAt = new Date(createdAt + 15_000).toISOString();
  assert.equal(isOperationalNoteReminderDue(createdAt, dueAt), false, 'not due at save time');
  assert.equal(isOperationalNoteReminderDue(createdAt + 15_000, dueAt), true, 'due at scheduled instant');
  assert.equal(
    isOperationalNoteReminderDue(createdAt + 15_000 + 121_000, dueAt),
    false,
    'missed if login is more than 2 minutes late',
  );
});

test('CO note reminders are a one-shot toast GET, not Work Engine scheduler', () => {
  const toasts = readFileSync(join(dir, '../../../web/src/components/ReminderToasts.tsx'), 'utf8');
  const scheduler = readFileSync(
    join(dir, '../../src/domains/work-engine/work-engine.scheduler.service.ts'),
    'utf8',
  );
  const mapping = readFileSync(
    join(dir, '../../src/domains/work-engine/work-engine.event-mapping.service.ts'),
    'utf8',
  );
  const notes = readFileSync(
    join(dir, '../../src/domains/client-operations/client-operations-notes.service.ts'),
    'utf8',
  );
  const view = readFileSync(
    join(dir, '../../../web/src/components/client-operations/ClientOperationsRegistryView.tsx'),
    'utf8',
  );
  const css = readFileSync(
    join(dir, '../../../web/src/styles/nx-client-operations-spreadsheet.css'),
    'utf8',
  );
  assert.match(toasts, /INITIAL_FETCH_DELAY_MS = 4000/);
  assert.match(toasts, /Single due fetch/);
  assert.doesNotMatch(toasts, /setInterval/);
  assert.doesNotMatch(scheduler, /client_operational_notes/);
  assert.doesNotMatch(mapping, /operational_note_reminder/);
  assert.match(notes, /getDueReminders/);
  assert.match(notes, /TEMPORARY_WORK_ENGINE_REMINDER_PENDING/);
  assert.match(notes, /operationalNoteReminderDueWindow/);
  assert.doesNotMatch(notes, /intakeWorkEvent/);
  assert.match(view, /notes_cell_tooltip/);
  assert.match(view, /nx-co-sheet__notes-tip/);
  assert.match(view, /openNotesModal\(r\)/);
  assert.doesNotMatch(view, /moduleClientOperationsRemindersDue/);
  assert.match(css, /\.nx-co-sheet__notes-label/);
  assert.match(css, /white-space:\s*nowrap/);
  assert.match(css, /\.nx-co-sheet__notes-tip/);
  assert.match(css, /#eef6ff/);
});
