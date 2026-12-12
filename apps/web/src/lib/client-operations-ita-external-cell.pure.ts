/** Registry מ״ה cell: grey inactive square when backend marks טיפול חיצוני. */

export function registryIncomeTaxAdvanceShowsExternalSquare(row: {
  material_cells?: { income_tax_advance?: { handling?: string | null } | null } | null;
  cell_label_keys?: Record<string, string> | null;
}): boolean {
  if (row.material_cells?.income_tax_advance?.handling === 'external') return true;
  return row.cell_label_keys?.income_tax_advance === 'clientOperations.incomeTaxAdvancesExternalHandling';
}
