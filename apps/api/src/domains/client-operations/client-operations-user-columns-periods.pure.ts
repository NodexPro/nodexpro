/**
 * Client Operations — user Excel columns × operational periods (pure).
 * No I/O. Backend owns eligibility / inheritance / blank display.
 */

export type PeriodTypedValue = {
  value_text: string | null;
  value_number: number | string | null;
  value_date: string | null;
  value_bool: boolean | null;
};

export function isMeaningfulTypedValue(value: PeriodTypedValue | null | undefined): boolean {
  if (!value) return false;
  if (value.value_text != null && String(value.value_text).trim() !== '') return true;
  if (value.value_number != null && value.value_number !== '') return true;
  if (value.value_date != null && String(value.value_date).trim() !== '') return true;
  if (value.value_bool === true || value.value_bool === false) return true;
  return false;
}

/** Empty user custom cells render blank — never em dash. */
export function formatUserCustomCellDisplayHe(
  dataType: 'text' | 'number' | 'date' | 'boolean',
  value: PeriodTypedValue | null | undefined,
): string {
  if (!isMeaningfulTypedValue(value)) return '';
  if (dataType === 'boolean') return value!.value_bool ? 'כן' : 'לא';
  if (dataType === 'number') {
    const n = typeof value!.value_number === 'number' ? value!.value_number : Number(value!.value_number);
    if (!Number.isFinite(n)) return '';
    return new Intl.NumberFormat('he-IL').format(n);
  }
  if (dataType === 'date') {
    const raw = String(value!.value_date ?? '');
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
    if (!m) return raw;
    return `${m[3]}.${m[2]}.${m[1]}`;
  }
  return String(value!.value_text ?? '').trim();
}

export function mergeUserCustomCellsIntoRowPeriodAware<T extends { client_id: string; cells: Record<string, string> }>(
  row: T,
  columns: Array<{ id: string; key: string; data_type: 'text' | 'number' | 'date' | 'boolean' }>,
  valuesByClientAndColumn: Map<string, PeriodTypedValue>,
): T {
  const cells = { ...row.cells };
  for (const column of columns) {
    const value = valuesByClientAndColumn.get(`${row.client_id}:${column.id}`);
    cells[column.key] = formatUserCustomCellDisplayHe(column.data_type, value);
  }
  return { ...row, cells };
}

export function shouldPrecheckAutoExtend(input: {
  auto_extend_to_future: boolean;
  auto_extend_from_period_key: string | null | undefined;
  operational_period_key: string;
}): boolean {
  if (!input.auto_extend_to_future) return false;
  const from = String(input.auto_extend_from_period_key ?? '').trim();
  if (!from) return false;
  return input.operational_period_key >= from;
}

const PERIOD_KEY_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Latest earlier period key among candidates strictly before target. */
export function latestEarlierPeriodKey(
  targetPeriodKey: string,
  candidatePeriodKeys: readonly string[],
): string | null {
  let best: string | null = null;
  for (const key of candidatePeriodKeys) {
    if (key < targetPeriodKey && (best === null || key > best)) best = key;
  }
  return best;
}

export type PeriodValueRow = PeriodTypedValue & { operational_period_key: string };

function asPeriodTypedValue(value: PeriodTypedValue): PeriodTypedValue {
  return {
    value_text: value.value_text,
    value_number: value.value_number,
    value_date: value.value_date,
    value_bool: value.value_bool,
  };
}

/**
 * Read-time value for one client/column/tab.
 * Exact period row wins (including an all-null explicit clear).
 * A visible period without an own row inherits the latest earlier meaningful
 * value until the next explicit change. Does not write copies.
 * auto_extend_from_period_key is the column visibility floor, not a source-data
 * floor — earlier stored values remain eligible to inherit into a later visible tab.
 */
export function inheritCustomColumnPeriodValue(input: {
  selectedPeriodKey: string;
  autoExtendToFuture: boolean;
  autoExtendFromPeriodKey: string | null;
  rows: ReadonlyArray<PeriodValueRow>;
  columnVisibleInSelectedPeriod?: boolean;
}): PeriodTypedValue | null {
  const selected = String(input.selectedPeriodKey ?? '').trim();
  if (!PERIOD_KEY_RE.test(selected)) return null;
  const byPeriod = new Map<string, PeriodTypedValue>();
  for (const row of input.rows) {
    const key = String(row.operational_period_key ?? '').trim();
    if (!PERIOD_KEY_RE.test(key)) continue;
    byPeriod.set(key, row);
  }
  const exact = byPeriod.get(selected);
  if (exact) return asPeriodTypedValue(exact);
  const visible = input.columnVisibleInSelectedPeriod === true;
  if (!visible && !input.autoExtendToFuture) return null;
  const from = String(input.autoExtendFromPeriodKey ?? '').trim();
  if (PERIOD_KEY_RE.test(from) && selected < from) return null;
  const earlier = [...byPeriod.keys()].filter((key) => key < selected);
  const latest = latestEarlierPeriodKey(selected, earlier);
  if (!latest) return null;
  const source = byPeriod.get(latest);
  if (!source || !isMeaningfulTypedValue(source)) return null;
  return asPeriodTypedValue(source);
}

export function earliestValidPeriodKey(periodKeys: readonly (string | null | undefined)[]): string | null {
  let best: string | null = null;
  for (const raw of periodKeys) {
    const key = String(raw ?? '').trim();
    if (!PERIOD_KEY_RE.test(key)) continue;
    if (best === null || key < best) best = key;
  }
  return best;
}

/**
 * First-time settings must not raise the start floor to the currently open tab
 * when the column already has earlier visibility or stored values.
 * An existing start remains user-controlled.
 */
export function resolveCustomColumnStartPeriodOnSave(input: {
  requestedStart: string | null | undefined;
  existingStart: string | null | undefined;
  selectedPeriodKey: string;
  existingVisibility: readonly string[];
  earliestMeaningfulValuePeriod: string | null | undefined;
}): string {
  const requested = String(input.requestedStart ?? '').trim();
  const existing = String(input.existingStart ?? '').trim();
  if (PERIOD_KEY_RE.test(existing)) {
    return PERIOD_KEY_RE.test(requested) ? requested : existing;
  }
  const inferred = earliestValidPeriodKey([
    requested,
    ...input.existingVisibility,
    input.earliestMeaningfulValuePeriod,
    input.selectedPeriodKey,
  ]);
  if (inferred) return inferred;
  if (PERIOD_KEY_RE.test(requested)) return requested;
  return String(input.selectedPeriodKey ?? '').trim();
}

/**
 * When start was previously unset, keep earlier visibility that the open-tab
 * default would have dropped. Later saves trust the requested checklist.
 */
export function resolveCustomColumnSelectedPeriodsOnSave(input: {
  requestedSelected: readonly string[];
  existingVisibility: readonly string[];
  startPeriodKey: string;
  existingStartWasNull: boolean;
}): string[] {
  const start = String(input.startPeriodKey ?? '').trim();
  const requested = [...new Set(input.requestedSelected.map((key) => String(key ?? '').trim()))]
    .filter((key) => PERIOD_KEY_RE.test(key) && (!PERIOD_KEY_RE.test(start) || key >= start))
    .sort();
  if (!input.existingStartWasNull) return requested;
  const preserved = input.existingVisibility
    .map((key) => String(key ?? '').trim())
    .filter((key) => PERIOD_KEY_RE.test(key) && (!PERIOD_KEY_RE.test(start) || key >= start));
  return [...new Set([...requested, ...preserved])].sort();
}

export type EligibleUserColumnForPeriodSetup = {
  column_id: string;
  label: string;
  key: string;
  preselected: boolean;
};

export function buildEligibleUserColumnsForPeriodSetup(input: {
  columns: Array<{
    id: string;
    key: string;
    label: string;
    auto_extend_to_future: boolean;
    auto_extend_from_period_key: string | null;
    has_meaningful_prior_data: boolean;
    legacy_baseline_completed: boolean;
  }>;
  operational_period_key: string;
}): EligibleUserColumnForPeriodSetup[] {
  const out: EligibleUserColumnForPeriodSetup[] = [];
  for (const column of input.columns) {
    if (!column.has_meaningful_prior_data) continue;
    // Legacy meaningful data must be baselined before period setup can offer the column.
    if (!column.legacy_baseline_completed && column.has_meaningful_prior_data) {
      // Still eligible only after baseline; skip until completed.
      // Caller sets has_meaningful_prior_data from period values OR (legacy meaningful AND baselined).
      continue;
    }
    out.push({
      column_id: column.id,
      label: String(column.label ?? '').trim() || column.key,
      key: column.key,
      preselected: shouldPrecheckAutoExtend({
        auto_extend_to_future: column.auto_extend_to_future,
        auto_extend_from_period_key: column.auto_extend_from_period_key,
        operational_period_key: input.operational_period_key,
      }),
    });
  }
  return out;
}

/**
 * Eligibility uses backend-provided has_meaningful_prior_data already filtered.
 * This helper only applies preselect + label shaping for columns already marked eligible.
 */
export function mapEligibleColumnsForPeriodSetupDialog(input: {
  eligible: Array<{
    id: string;
    key: string;
    label: string;
    auto_extend_to_future: boolean;
    auto_extend_from_period_key: string | null;
  }>;
  operational_period_key: string;
}): EligibleUserColumnForPeriodSetup[] {
  return input.eligible.map((column) => ({
    column_id: column.id,
    label: String(column.label ?? '').trim() || column.key,
    key: column.key,
    preselected: shouldPrecheckAutoExtend({
      auto_extend_to_future: column.auto_extend_to_future,
      auto_extend_from_period_key: column.auto_extend_from_period_key,
      operational_period_key: input.operational_period_key,
    }),
  }));
}

/** First operational month the custom column may appear. Hard floor — never show earlier tabs. */
export function customColumnStartPeriodKey(column: {
  auto_extend_from_period_key?: string | null;
  legacy_baseline_period_key?: string | null;
}): string | null {
  const from = String(column.auto_extend_from_period_key ?? '').trim();
  if (PERIOD_KEY_RE.test(from)) return from;
  const baseline = String(column.legacy_baseline_period_key ?? '').trim();
  if (PERIOD_KEY_RE.test(baseline)) return baseline;
  return null;
}

export function periodsOnOrAfterStart(periodKeys: readonly string[], startPeriodKey: string | null): string[] {
  if (!startPeriodKey) return [...periodKeys];
  return periodKeys.filter((key) => key >= startPeriodKey);
}

/**
 * Backend visibility for one operational tab.
 * Start period is a hard floor. Explicit visibility rows still apply after that floor.
 * Auto-extend does not resurrect months the user unchecked.
 */
export function isCustomColumnVisibleInPeriod(input: {
  columnVisible: boolean;
  startPeriodKey: string | null;
  operationalPeriodKey: string;
  hasVisibilityRow: boolean;
  needsLegacyBaseline: boolean;
  setupComplete: boolean;
  blankLabel: boolean;
}): boolean {
  if (!input.columnVisible) return false;
  if (input.startPeriodKey && input.operationalPeriodKey < input.startPeriodKey) return false;
  if (input.needsLegacyBaseline) return true;
  if (input.hasVisibilityRow) return true;
  if (!input.setupComplete && input.blankLabel) return true;
  return false;
}
