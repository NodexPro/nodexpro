/**
 * Client Operations הערות cell — Excel text only.
 * Types, reminder_at, and date/time are not shown. History rows stay in DB.
 */

export type OperationalNoteAggregateRow = {
  body: string;
  reminder_at: string | null;
  updated_at: string;
  type_code?: string | null;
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

/** Registry cell: latest note body. Empty is empty — never a dash. */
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
  const body = String(last.body ?? '');
  if (body === '') {
    return { count: notes.length, cell_text_he: null, cell_label_key: null, tooltip: null };
  }
  return {
    count: notes.length,
    cell_text_he: body,
    cell_label_key: null,
    tooltip: { body },
  };
}
