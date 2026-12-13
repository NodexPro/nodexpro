/**
 * Presentation cache for annual-tab year snapshots.
 * Not business truth: keys are org + client + tax year + aggregate version.
 */

export type AnnualYearSnapshotKeyInput = {
  organizationId: string | null | undefined;
  clientId: string | null | undefined;
  taxYear: number;
  aggregateVersion: number;
};

export function buildAnnualYearSnapshotKey(input: AnnualYearSnapshotKeyInput): string {
  const org = String(input.organizationId ?? '').trim();
  const client = String(input.clientId ?? '').trim();
  const year = Number(input.taxYear);
  const version = Number(input.aggregateVersion);
  if (!org || !client || !Number.isInteger(year) || !Number.isFinite(version)) return '';
  return `${org}\u001f${client}\u001f${year}\u001f${version}`;
}

export function putAnnualYearSnapshot<T>(
  cache: Map<string, T>,
  input: AnnualYearSnapshotKeyInput,
  snapshot: T,
): void {
  const key = buildAnnualYearSnapshotKey(input);
  if (!key) return;
  cache.set(key, snapshot);
}

export function getAnnualYearSnapshot<T>(
  cache: Map<string, T>,
  input: AnnualYearSnapshotKeyInput,
): T | null {
  const key = buildAnnualYearSnapshotKey(input);
  if (!key) return null;
  return cache.get(key) ?? null;
}

export function invalidateAnnualYearSnapshotsForClient(
  cache: Map<string, unknown>,
  input: { organizationId: string | null | undefined; clientId: string | null | undefined },
): void {
  const org = String(input.organizationId ?? '').trim();
  const client = String(input.clientId ?? '').trim();
  if (!org || !client) return;
  const prefix = `${org}\u001f${client}\u001f`;
  for (const key of [...cache.keys()]) {
    if (key.startsWith(prefix)) cache.delete(key);
  }
}

/** Keep the user's selected tab; a late command must not move the tab to another year. */
export function resolveDisplayedAnnualTaxYear(input: {
  selectedYear: number | null | undefined;
  workingTaxYear: number | null | undefined;
  boardYears: readonly number[];
  extraYears?: readonly number[];
}): number | null {
  const board = input.boardYears.filter((year) => Number.isInteger(year));
  const extra = (input.extraYears ?? []).filter((year) => Number.isInteger(year) && !board.includes(year));
  const allowed = [...board, ...extra];
  if (allowed.includes(input.selectedYear as number)) return input.selectedYear as number;
  if (allowed.includes(input.workingTaxYear as number)) return input.workingTaxYear as number;
  return board[0] ?? extra[0] ?? null;
}

export function shouldApplyAnnualYearPersistResponse(input: {
  selectedYear?: number | null | undefined;
  persistedYear?: number | null | undefined;
  pendingYear?: number | null;
  persistGeneration: number;
  responseGeneration: number;
}): boolean {
  if (input.persistGeneration !== input.responseGeneration) return false;
  return true;
}

export function annualTabVersionFromCase(
  caseBody: {
    annual_tab?: { read_model_version?: number } | null;
    capital_declaration_tab?: { read_model_version?: number } | null;
  } | null | undefined,
  tabKey?: 'annual_report' | 'capital_declaration',
): number | null {
  const version =
    tabKey === 'capital_declaration'
      ? caseBody?.capital_declaration_tab?.read_model_version
      : tabKey === 'annual_report'
        ? caseBody?.annual_tab?.read_model_version
        : caseBody?.annual_tab?.read_model_version ?? caseBody?.capital_declaration_tab?.read_model_version;
  return typeof version === 'number' && Number.isFinite(version) ? version : null;
}

export function isAnnualVersionConflict(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const status = Number((error as { status?: number }).status ?? 0);
  const code = String((error as { code?: string }).code ?? '');
  return status === 409 && (code === 'CONFLICT' || code === 'VERSION_CONFLICT');
}

/**
 * Last-write-wins updates may retry once after a fresh aggregate/version.
 * Inserts, deletes, copy and filing confirmation must not auto-retry:
 * a concurrent success already wrote, and a second POST would duplicate
 * submissions, rows, links or audit events.
 */
const ANNUAL_VERSION_CONFLICT_RETRY_SAFE_COMMANDS = new Set<string>([
  'attach_annual_document_file',
  'attach_annual_submission_file',
  'complete_annual_document_direct_upload',
  'remove_annual_document_file',
  'toggle_annual_document_received',
  'update_annual_document_row',
  'update_annual_notes',
  'update_annual_submission_date',
  'select_annual_working_tax_year',
  'set_capital_declaration_operational_target_date',
]);

export function mayRetryAnnualCommandAfterVersionConflict(type: string): boolean {
  return ANNUAL_VERSION_CONFLICT_RETRY_SAFE_COMMANDS.has(String(type ?? '').trim());
}
