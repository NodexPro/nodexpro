/**
 * Client Operations office status on the registry.
 * Source of truth: Core `clients.status` (active | inactive | pending)
 * plus `clients.is_archived`. Inactive is not archive.
 */

export type ClientOfficeWorkStatus = 'active' | 'inactive' | 'pending';

export function normalizeClientOfficeWorkStatus(
  raw: string | null | undefined,
): ClientOfficeWorkStatus {
  const value = String(raw ?? '').trim();
  if (value === 'inactive' || value === 'pending') return value;
  return 'active';
}

export function isInactiveOfficeClient(raw: string | null | undefined): boolean {
  return normalizeClientOfficeWorkStatus(raw) === 'inactive';
}

export type ClientOperationsRowWorkPresentation = {
  office_status: ClientOfficeWorkStatus;
  row_work_state: 'active' | 'inactive';
  work_cells_enabled: boolean;
  folder_enabled: boolean;
  row_tone: 'active' | 'inactive';
};

export function buildClientOperationsRowWorkPresentation(
  status: string | null | undefined,
): ClientOperationsRowWorkPresentation {
  const office_status = normalizeClientOfficeWorkStatus(status);
  const inactive = office_status === 'inactive';
  return {
    office_status,
    row_work_state: inactive ? 'inactive' : 'active',
    work_cells_enabled: !inactive,
    folder_enabled: true,
    row_tone: inactive ? 'inactive' : 'active',
  };
}

/** Inactive clients always sort after every active/pending client. */
export function compareInactiveOfficeClientsLast<
  T extends { office_status?: string | null; row_work_state?: string | null },
>(a: T, b: T): number {
  const aIn = isInactiveOfficeClient(a.office_status ?? a.row_work_state);
  const bIn = isInactiveOfficeClient(b.office_status ?? b.row_work_state);
  if (aIn !== bIn) return aIn ? 1 : -1;
  return 0;
}

export function disableWorkCellWhenInactive<T extends object>(
  cell: T,
  workCellsEnabled: boolean,
): T {
  if (workCellsEnabled) return cell;
  return { ...cell, editable: false } as T;
}
