/**
 * Presentation helpers for /clients import problem review.
 * Does not validate rows; backend preview and import_clients own that.
 */

export type ImportRowDecision = 'include' | 'exclude';

export function importRowDecisionsPayload(
  decisions: Record<number, ImportRowDecision | undefined>,
): Array<{ excel_row: number; decision: ImportRowDecision }> {
  return Object.entries(decisions)
    .filter((entry): entry is [string, ImportRowDecision] => entry[1] === 'include' || entry[1] === 'exclude')
    .map(([excel_row, decision]) => ({ excel_row: Number(excel_row), decision }));
}

export function decisionsFromPreview(
  items: Array<{ excel_row: number; decision: ImportRowDecision }> | undefined,
): Record<number, ImportRowDecision> {
  const next: Record<number, ImportRowDecision> = {};
  for (const item of items ?? []) {
    if (item.decision === 'include' || item.decision === 'exclude') next[item.excel_row] = item.decision;
  }
  return next;
}

export function importSkippedResultCount(results: {
  unchanged_count?: number;
  skipped_count?: number;
}): number {
  return (results.unchanged_count ?? 0) + (results.skipped_count ?? 0);
}

export function importFailedResultCount(results: {
  rejected_count?: number;
  failed_count?: number;
}): number {
  return (results.rejected_count ?? 0) + (results.failed_count ?? 0);
}
