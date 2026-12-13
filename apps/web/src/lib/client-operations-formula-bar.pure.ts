/**
 * Formula Bar eligibility — custom/user columns and Excel הערות.
 * System reporting, obligations, KPI, status and identity cells stay inactive.
 */

export function isClientOperationsFormulaBarColumn(column: {
  cell_kind?: string | null;
  custom_column_id?: string | null;
}): boolean {
  if (column.cell_kind === 'notes') return true;
  return column.cell_kind === 'custom' && Boolean(String(column.custom_column_id ?? '').trim());
}

export function isClientOperationsFormulaBarEditable(input: {
  column: {
    cell_kind?: string | null;
    custom_column_id?: string | null;
    editable?: boolean | null;
  };
  canEdit: boolean;
}): boolean {
  if (!input.canEdit || !isClientOperationsFormulaBarColumn(input.column)) return false;
  if (input.column.cell_kind === 'notes') return input.column.editable !== false;
  return input.column.editable === true;
}
