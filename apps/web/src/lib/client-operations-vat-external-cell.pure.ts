/** Registry מע״מ cell: grey inactive square when backend marks טיפול חיצוני. */

export function registryVatShowsExternalSquare(row: {
  material_cells?: { vat?: { handling?: string | null } | null } | null;
  cell_label_keys?: Record<string, string> | null;
}): boolean {
  if (row.material_cells?.vat?.handling === 'external') return true;
  return row.cell_label_keys?.vat === 'clientOperations.vatExternalHandling';
}
