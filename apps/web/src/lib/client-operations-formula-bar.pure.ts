/**
 * Formula Bar eligibility — custom/user columns only.
 * System reporting, obligations, KPI, status and identity cells stay inactive.
 */

export function isClientOperationsFormulaBarColumn(column: {
  cell_kind?: string | null;
  custom_column_id?: string | null;
}): boolean {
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
  return input.canEdit && input.column.editable === true && isClientOperationsFormulaBarColumn(input.column);
}
