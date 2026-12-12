/**
 * Client Operations הערות cell + reminder due-window helpers.
 * Presentation only — Work Engine remains the owner of scheduler / follow-up.
 */
import { BUSINESS_TIME_ZONE } from '../../shared/business-time.js';

/** Existing note types from client_operational_note_types (033). */
export const OPERATIONAL_NOTE_TYPE_LABEL_HE: Record<string, string> = {
  call: 'שיחה',
  note_no_date: 'הערה ללא תאריך',
  reminder: 'תזכורת',
  congratulate: 'ברכה',
  action: 'פעולה',
};

export type OperationalNoteAggregateRow = {
  body: string;
  reminder_at: string | null;
  updated_at: string;
  type_code?: string | null;
};

export type NotesCellTooltip = {
  type_he: string;
  type_key: string | null;
  date_he: string;
  time_he: string;
  at_iso: string;
  body: string;
};

export type NotesCellDisplay = {
  count: number;
  cell_text_he: string | null;
  cell_label_key: string | null;
  tooltip: NotesCellTooltip | null;
};

export function operationalNoteTypeLabelKey(code: string | null | undefined): string | null {
  const value = String(code ?? '').trim();
  if (value === 'call') return 'clientOperations.notes.call';
  if (value === 'reminder') return 'clientOperations.notes.reminder';
  if (value === 'congratulate') return 'clientOperations.notes.greeting';
  if (value === 'note_no_date') return 'clientOperations.notes.undated';
  if (value === 'action') return 'clientOperations.notes.action';
  if (value === 'greeting') return 'clientOperations.notes.greeting';
  if (value === 'text') return 'clientOperations.notes.text';
  return null;
}

export function operationalNoteTypeLabelHe(code: string | null | undefined): string {
  const value = String(code ?? '').trim();
  return OPERATIONAL_NOTE_TYPE_LABEL_HE[value] ?? value;
}

export function operationalNoteReminderDueWindow(nowMs: number): { start: Date; end: Date } {
  return {
    start: new Date(nowMs - 120_000),
    end: new Date(nowMs + 5_000),
  };
}

export function isOperationalNoteReminderDue(nowMs: number, reminderAtIso: string | null | undefined): boolean {
  const raw = String(reminderAtIso ?? '').trim();
  if (!raw) return false;
  const at = new Date(raw).getTime();
  if (!Number.isFinite(at)) return false;
  const { start, end } = operationalNoteReminderDueWindow(nowMs);
  return at >= start.getTime() && at < end.getTime();
}

function formatJerusalemDateTime(iso: string): { date_he: string; time_he: string } {
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) {
    return { date_he: '', time_he: '' };
  }
  const date_he = new Intl.DateTimeFormat('he-IL', {
    timeZone: BUSINESS_TIME_ZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(instant);
  const time_he = new Intl.DateTimeFormat('he-IL', {
    timeZone: BUSINESS_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(instant);
  return { date_he, time_he };
}

/** Registry cell: type name only. Tooltip carries date/time/full text from the same aggregate note. */
export function buildNotesCellDisplayHe(notes: readonly OperationalNoteAggregateRow[]): NotesCellDisplay {
  if (!notes.length) {
    return { count: 0, cell_text_he: null, cell_label_key: null, tooltip: null };
  }
  const sorted = [...notes].sort(
    (a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime(),
  );
  const last = sorted[0];
  if (!last) {
    return { count: notes.length, cell_text_he: null, cell_label_key: null, tooltip: null };
  }
  const typeCode = String(last.type_code ?? '').trim();
  const type_he = operationalNoteTypeLabelHe(typeCode);
  const type_key = operationalNoteTypeLabelKey(typeCode);
  const clockIso = last.reminder_at || last.updated_at;
  const { date_he, time_he } = formatJerusalemDateTime(clockIso);
  return {
    count: notes.length,
    cell_text_he: type_he || null,
    cell_label_key: type_key,
    tooltip: {
      type_he,
      type_key,
      date_he,
      time_he,
      at_iso: clockIso,
      body: String(last.body ?? ''),
    },
  };
}
