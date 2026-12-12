/** Display-only: office inactivity chrome from the registry aggregate. */

export function isClientOperationsOfficeInactiveRow(row: {
  work_cells_enabled?: boolean;
  row_tone?: string | null;
  row_work_state?: string | null;
}): boolean {
  return row.work_cells_enabled === false || row.row_tone === 'inactive' || row.row_work_state === 'inactive';
}

/**
 * One wash class from backend truth. Inactive rows are grey only —
 * reporting overdue/warning/payment must not share the tr.
 */
export function clientOperationsRegistryRowWashClass(row: {
  work_cells_enabled?: boolean;
  row_tone?: string | null;
  row_work_state?: string | null;
  reporting?: { row_tone?: string | null } | null;
}): string {
  if (isClientOperationsOfficeInactiveRow(row)) return 'is-office-inactive';
  const tone = row.reporting?.row_tone;
  if (!tone || tone === 'none') return '';
  return `is-reporting-row-${tone}`;
}
