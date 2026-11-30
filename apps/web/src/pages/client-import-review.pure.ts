/**
 * Presentation helpers for /clients import problem review.
 * Does not validate rows; backend preview and import_clients own that.
 */

export type ImportReviewFilter = 'all' | 'duplicate' | 'error';
export type ImportRowDecision = 'include' | 'exclude';

export function visibleImportProblemRows<T extends { category: string; codes: string[] }>(
  rows: T[],
  filter: ImportReviewFilter,
): T[] {
  if (filter === 'duplicate') {
    return rows.filter(
      (row) => row.codes.includes('DUPLICATE_IN_FILE') || row.codes.includes('DUPLICATE_IN_ORGANIZATION'),
    );
  }
  if (filter === 'error') {
    return rows.filter(
      (row) =>
        row.category === 'error' ||
        row.codes.some((code) => code !== 'DUPLICATE_IN_FILE' && code !== 'DUPLICATE_IN_ORGANIZATION'),
    );
  }
  return rows;
}

export function importReviewDecisionsComplete(
  rows: Array<{ excel_row: number }>,
  decisions: Record<number, ImportRowDecision | undefined>,
): boolean {
  return rows.every((row) => decisions[row.excel_row] === 'include' || decisions[row.excel_row] === 'exclude');
}

export function importRowDecisionsPayload(
  decisions: Record<number, ImportRowDecision | undefined>,
): Array<{ excel_row: number; decision: ImportRowDecision }> {
  return Object.entries(decisions)
    .filter((entry): entry is [string, ImportRowDecision] => entry[1] === 'include' || entry[1] === 'exclude')
    .map(([excel_row, decision]) => ({ excel_row: Number(excel_row), decision }));
}
