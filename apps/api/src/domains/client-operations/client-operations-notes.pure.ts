/**
 * Client Operations הערות cell — Excel text only.
 * Types, reminder_at, and date/time are not shown. History rows stay in DB.
 * Period text reuses custom-column forward inheritance (no copies of future months).
 */

import {
  inheritCustomColumnPeriodValue,
  isMeaningfulTypedValue,
} from './client-operations-user-columns-periods.pure.js';

export type OperationalNoteAggregateRow = {
  body: string;
  reminder_at: string | null;
  updated_at: string;
  type_code?: string | null;
  operational_period_key?: string | null;
};

export type NotesCellTooltip = {
  body: string;
};

export type NotesCellDisplay = {
  count: number;
  cell_text_he: string | null;
  cell_label_key: string | null;
  tooltip: NotesCellTooltip | null;
};

export function notesCellTextEquals(left: string, right: string): boolean {
  return left === right;
}

const PERIOD_KEY_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

function latestLegacyBody(notes: readonly OperationalNoteAggregateRow[]): string | null {
  const legacy = notes.filter((note) => !PERIOD_KEY_RE.test(String(note.operational_period_key ?? '').trim()));
  if (!legacy.length) return null;
  const sorted = [...legacy].sort(
    (a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime(),
  );
  const body = String(sorted[0]?.body ?? '');
  return body === '' ? null : body;
}

/**
 * Exact period row wins, including explicit empty (stops forward inheritance).
 * Later tabs inherit the latest earlier meaningful body. No copies.
 * A period pin at or before the selected tab — including empty — never falls
 * back to legacy NULL-period notes. Legacy fills only tabs with no pin yet.
 */
export function resolveNotesCellTextForPeriod(input: {
  selectedPeriodKey: string;
  notes: readonly OperationalNoteAggregateRow[];
}): string | null {
  const selected = String(input.selectedPeriodKey ?? '').trim();
  const periodRows = input.notes
    .filter((note) => PERIOD_KEY_RE.test(String(note.operational_period_key ?? '').trim()))
    .slice()
    .sort((a, b) => new Date(a.updated_at).getTime() - new Date(b.updated_at).getTime())
    .map((note) => ({
      operational_period_key: String(note.operational_period_key).trim(),
      value_text: String(note.body ?? ''),
      value_number: null,
      value_date: null,
      value_bool: null,
    }));
  const inherited = inheritCustomColumnPeriodValue({
    selectedPeriodKey: selected,
    autoExtendToFuture: true,
    autoExtendFromPeriodKey: null,
    columnVisibleInSelectedPeriod: true,
    rows: periodRows,
  });
  const exact = periodRows.some((row) => row.operational_period_key === selected);
  if (exact) {
    const text = inherited?.value_text ?? '';
    return text === '' ? null : text;
  }
  if (inherited && isMeaningfulTypedValue(inherited)) {
    const text = String(inherited.value_text ?? '');
    return text === '' ? null : text;
  }
  const periodPinAtOrBefore = periodRows.some((row) => row.operational_period_key <= selected);
  if (periodPinAtOrBefore) return null;
  return latestLegacyBody(input.notes);
}

/** Registry cell: period-aware body. Empty is empty — never a dash. */
export function buildNotesCellDisplayHe(
  notes: readonly OperationalNoteAggregateRow[],
  selectedPeriodKey?: string | null,
): NotesCellDisplay {
  const periodKey = String(selectedPeriodKey ?? '').trim();
  const body = PERIOD_KEY_RE.test(periodKey)
    ? resolveNotesCellTextForPeriod({ selectedPeriodKey: periodKey, notes })
    : latestLegacyBody(notes);
  if (!notes.length && !body) {
    return { count: 0, cell_text_he: null, cell_label_key: null, tooltip: null };
  }
  if (body == null || body === '') {
    return { count: notes.length, cell_text_he: null, cell_label_key: null, tooltip: null };
  }
  return {
    count: notes.length,
    cell_text_he: body,
    cell_label_key: null,
    tooltip: { body },
  };
}
