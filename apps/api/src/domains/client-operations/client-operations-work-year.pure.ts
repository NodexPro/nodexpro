/**
 * Client Operations annual workspace — period-management view over existing
 * operational_period_key identities. Not a reporting-calendar, not a new
 * financial/legal truth source, not Work Engine leftover control.
 *
 * Tab identity ≠ applicability snapshot. Opening a year must not freeze tax.
 */

import {
  formatOperationalPeriodKey,
  isOperationalPeriodKey,
  parseOperationalPeriodKey,
} from './client-operations-operational-period.pure.js';
import {
  COMPLETE_CLIENT_OPERATIONS_INCOMPLETE_WORK_YEARS_COMMAND,
  resolveClientOperationsPeriodSheetKind,
  type ClientOperationsPeriodSheetKind,
} from './client-operations-historical-sheet.pure.js';

export const OPEN_CLIENT_OPERATIONS_WORK_YEAR_COMMAND = 'open_client_operations_work_year';
export const SET_CLIENT_OPERATIONS_OFFICE_WORK_START_COMMAND =
  'set_client_operations_office_work_start';
export { COMPLETE_CLIENT_OPERATIONS_INCOMPLETE_WORK_YEARS_COMMAND };

export const WORK_YEAR_MIN = 2000;
export const WORK_YEAR_MAX = 2100;

export type ClientOperationsWorkYearPlusAction =
  | 'set_office_work_start'
  | 'confirm_legacy_work_start'
  | 'complete_work_year'
  | 'open_work_year';

export type ClientOperationsWorkYearOption = {
  year: number;
  landing_period_key: string;
};

export type ClientOperationsWorkYearChrome = {
  selected_year: number;
  opened_years: ClientOperationsWorkYearOption[];
  next_openable_year: number | null;
  can_open_next_year: boolean;
  work_start_period_key: string | null;
  work_start_configured: boolean;
  needs_work_start: boolean;
  complete_work_year: number | null;
  plus_action: ClientOperationsWorkYearPlusAction | null;
  /** True when an already-opened year is missing calendar-month identities. */
  needs_identity_completion: boolean;
  /**
   * Legacy office already has periods, work-start is null, and the first year is not a
   * contiguous suffix through December. Owner/Admin must confirm work-start before
   * missing working months are created. Existing working months are never converted.
   */
  needs_legacy_work_start_confirmation: boolean;
  /** First opened work year that the confirmation applies to; null when not required. */
  legacy_work_start_year: number | null;
  /** Owner/Admin only — set by the registry aggregate, not by the pure chrome builder. */
  can_confirm_legacy_work_start?: boolean;
};

export type OpenWorkYearDecision =
  | {
      ok: true;
      already_open: boolean;
      work_year: number;
      period_keys: string[];
    }
  | {
      ok: false;
      code:
        | 'WORK_YEAR_INVALID'
        | 'WORK_YEAR_SKIP_NOT_ALLOWED'
        | 'WORK_YEAR_BEFORE_START'
        | 'WORK_START_NOT_CONFIGURED';
      work_year: number | null;
    };

export type SetOfficeWorkStartDecision =
  | {
      ok: true;
      already_set: boolean;
      work_start_period_key: string;
      work_year: number;
      period_keys: string[];
      legacy_confirm?: boolean;
    }
  | {
      ok: false;
      code:
        | 'WORK_START_INVALID'
        | 'WORK_START_IMMUTABLE'
        | 'OFFICE_ALREADY_HAS_PERIODS'
        | 'LEGACY_WORK_START_NOT_AMBIGUOUS'
        | 'LEGACY_WORK_START_YEAR_MISMATCH';
      work_start_period_key: string | null;
    };

export function parseWorkYear(value: unknown): number | null {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').trim());
  if (!Number.isInteger(n) || n < WORK_YEAR_MIN || n > WORK_YEAR_MAX) return null;
  return n;
}

export function workYearFromOperationalPeriodKey(periodKey: string): number | null {
  const parts = parseOperationalPeriodKey(periodKey);
  return parts?.year ?? null;
}

export function listCalendarYearPeriodKeys(workYear: number): string[] {
  const year = parseWorkYear(workYear);
  if (year == null) return [];
  return Array.from({ length: 12 }, (_, i) =>
    formatOperationalPeriodKey({ year, month: i + 1 }),
  );
}

/**
 * Working months of the first office year (from work-start through December).
 * October 2026 → 2026-10, 2026-11, 2026-12. Months before work-start are historical.
 */
export function listFirstWorkYearWorkingPeriodKeys(workStartPeriodKey: string): string[] {
  const start = parseOperationalPeriodKey(workStartPeriodKey);
  if (!start) return [];
  const keys: string[] = [];
  for (let month = start.month; month <= 12; month += 1) {
    keys.push(formatOperationalPeriodKey({ year: start.year, month }));
  }
  return keys;
}

/**
 * All 12 calendar months of the first office year. Months before work-start are
 * historical Excel identities; months from work-start through December are working.
 * October 2026 → 2026-01 … 2026-12.
 */
export function listFirstWorkYearPeriodKeys(workStartPeriodKey: string): string[] {
  const start = parseOperationalPeriodKey(workStartPeriodKey);
  if (!start) return [];
  return listCalendarYearPeriodKeys(start.year);
}

export function listWorkYearPeriodKeysToOpen(input: {
  workYear: number;
  workStartPeriodKey: string | null;
  openedYears: readonly number[];
}): string[] {
  const year = parseWorkYear(input.workYear);
  if (year == null) return [];
  const start = input.workStartPeriodKey
    ? parseOperationalPeriodKey(input.workStartPeriodKey)
    : null;
  const isFirstOpenedYear = input.openedYears.length === 0;
  if (isFirstOpenedYear && start && start.year === year) {
    return listFirstWorkYearPeriodKeys(input.workStartPeriodKey!);
  }
  return listCalendarYearPeriodKeys(year);
}

export function filterOperationalPeriodKeysForWorkYear(
  keys: readonly string[],
  workYear: number,
): string[] {
  return keys.filter((key) => isOperationalPeriodKey(key) && key.startsWith(`${workYear}-`)).sort();
}

export function listOpenedWorkYears(keys: readonly string[]): number[] {
  const years = new Set<number>();
  for (const key of keys) {
    const year = workYearFromOperationalPeriodKey(key);
    if (year != null) years.add(year);
  }
  return [...years].sort((a, b) => a - b);
}

/**
 * Earliest existing operational period already present for the office.
 * This is observed working data, not a guessed calendar date.
 */
export function resolveObservedFirstWorkingPeriodKey(
  knownPeriodKeys: readonly string[],
): string | null {
  const keys = [...new Set(knownPeriodKeys.filter(isOperationalPeriodKey))].sort();
  return keys[0] ?? null;
}

/**
 * First-year months strictly before the observed/persisted work-start.
 * These become historical Excel identities. Never invents working months
 * after the first existing working period (02+05 does not grow into 03–12).
 */
export function listMissingFirstYearHistoricalPeriodKeys(input: {
  workYear: number;
  knownPeriodKeys: readonly string[];
  workStartPeriodKey?: string | null;
}): string[] {
  const year = parseWorkYear(input.workYear);
  if (year == null) return [];
  const existing = filterOperationalPeriodKeysForWorkYear(input.knownPeriodKeys, year);
  if (!existing.length) return [];
  const persisted =
    input.workStartPeriodKey &&
    workYearFromOperationalPeriodKey(input.workStartPeriodKey) === year
      ? input.workStartPeriodKey
      : null;
  const boundary = persisted ?? existing[0]!;
  return listCalendarYearPeriodKeys(year).filter(
    (key) => key < boundary && !existing.includes(key),
  );
}

/**
 * Unambiguous legacy work-start: the earliest existing month of the first opened year,
 * and every month from that month through December already exists. August–December
 * 2026 qualifies (work-start = 2026-08). 02+05 or a lone 08 does not.
 */
export function resolveUnambiguousFirstYearWorkStartPeriodKey(
  knownPeriodKeys: readonly string[],
): string | null {
  const firstYear = listOpenedWorkYears(knownPeriodKeys)[0];
  if (firstYear == null) return null;
  const existing = filterOperationalPeriodKeysForWorkYear(knownPeriodKeys, firstYear);
  if (!existing.length) return null;
  const min = existing[0]!;
  const start = parseOperationalPeriodKey(min);
  if (!start) return null;
  for (let month = start.month; month <= 12; month += 1) {
    const key = formatOperationalPeriodKey({ year: start.year, month });
    if (!existing.includes(key)) return null;
  }
  return min;
}

export function legacyWorkStartNeedsAdminConfirmation(input: {
  knownPeriodKeys: readonly string[];
  workStartPeriodKey?: string | null;
}): boolean {
  const workStart =
    input.workStartPeriodKey && isOperationalPeriodKey(input.workStartPeriodKey)
      ? input.workStartPeriodKey
      : null;
  if (workStart) return false;
  const known = input.knownPeriodKeys.filter(isOperationalPeriodKey);
  if (!known.length) return false;
  return resolveUnambiguousFirstYearWorkStartPeriodKey(known) == null;
}

/**
 * Tab identities still missing for an already-opened year.
 * Subsequent years always complete to 12 working months (01.27 → Feb–Dec).
 * First year with a confirmed/unambiguous work-start completes to all 12 calendar
 * months (historical before start, working from start). Ambiguous legacy first years
 * wait for Owner/Admin confirmation and do not invent working months.
 */
export function listMissingSubsequentWorkYearPeriodKeys(input: {
  workYear: number;
  knownPeriodKeys: readonly string[];
  workStartPeriodKey?: string | null;
}): string[] {
  const year = parseWorkYear(input.workYear);
  if (year == null) return [];
  const existing = filterOperationalPeriodKeysForWorkYear(input.knownPeriodKeys, year);
  if (!existing.length) return [];
  const openedYears = listOpenedWorkYears(input.knownPeriodKeys);
  const earliest = openedYears[0];
  if (earliest === year) {
    const workStart =
      input.workStartPeriodKey && isOperationalPeriodKey(input.workStartPeriodKey)
        ? input.workStartPeriodKey
        : null;
    if (workStart) {
      return listCalendarYearPeriodKeys(year).filter((key) => !existing.includes(key));
    }
    const unambiguous = resolveUnambiguousFirstYearWorkStartPeriodKey(input.knownPeriodKeys);
    if (unambiguous) {
      return listMissingFirstYearHistoricalPeriodKeys({
        ...input,
        workStartPeriodKey: unambiguous,
      });
    }
    return [];
  }
  return listCalendarYearPeriodKeys(year).filter((key) => !existing.includes(key));
}

export function listIncompleteOpenedWorkYearIdentityGroups(input: {
  knownPeriodKeys: readonly string[];
  workStartPeriodKey?: string | null;
}): Array<{ work_year: number; period_keys: string[] }> {
  return listOpenedWorkYears(input.knownPeriodKeys)
    .map((work_year) => ({
      work_year,
      period_keys: listMissingSubsequentWorkYearPeriodKeys({
        workYear: work_year,
        knownPeriodKeys: input.knownPeriodKeys,
        workStartPeriodKey: input.workStartPeriodKey ?? null,
      }),
    }))
    .filter((group) => group.period_keys.length > 0);
}

export function resolveIncompleteSubsequentWorkYear(input: {
  knownPeriodKeys: readonly string[];
  workStartPeriodKey?: string | null;
  selectedPeriodKey?: string;
}): number | null {
  const openedYears = listOpenedWorkYears(input.knownPeriodKeys);
  const incomplete = openedYears.filter(
    (year) =>
      listMissingSubsequentWorkYearPeriodKeys({
        workYear: year,
        knownPeriodKeys: input.knownPeriodKeys,
        workStartPeriodKey: input.workStartPeriodKey ?? null,
      }).length > 0,
  );
  if (!incomplete.length) return null;
  const selectedYear = input.selectedPeriodKey
    ? workYearFromOperationalPeriodKey(input.selectedPeriodKey)
    : null;
  if (selectedYear != null && incomplete.includes(selectedYear)) return selectedYear;
  return incomplete[0] ?? null;
}

export function resolveWorkYearLandingPeriodKey(input: {
  workYear: number;
  knownPeriodKeys: readonly string[];
  defaultPeriodKey: string;
  workStartPeriodKey?: string | null;
}): string | null {
  const yearKeys = filterOperationalPeriodKeysForWorkYear(input.knownPeriodKeys, input.workYear);
  if (!yearKeys.length) return null;
  const workingKeys = yearKeys.filter(
    (key) =>
      resolveClientOperationsPeriodSheetKind({
        periodKey: key,
        workStartPeriodKey: input.workStartPeriodKey ?? null,
      }) === 'working',
  );
  const preferred = workingKeys.length ? workingKeys : yearKeys;
  if (
    isOperationalPeriodKey(input.defaultPeriodKey) &&
    workYearFromOperationalPeriodKey(input.defaultPeriodKey) === input.workYear &&
    preferred.includes(input.defaultPeriodKey)
  ) {
    return input.defaultPeriodKey;
  }
  return preferred[0] ?? null;
}

export function resolveNeedsOfficeWorkStart(input: {
  workStartPeriodKey: string | null;
  persistedPeriodKeys: readonly string[];
}): boolean {
  if (input.workStartPeriodKey && isOperationalPeriodKey(input.workStartPeriodKey)) return false;
  return input.persistedPeriodKeys.filter(isOperationalPeriodKey).length === 0;
}

export function decideSetOfficeWorkStart(input: {
  workStartPeriodKey: unknown;
  persistedPeriodKeys: readonly string[];
  existingWorkStartPeriodKey: string | null;
}): SetOfficeWorkStartDecision {
  const requested =
    typeof input.workStartPeriodKey === 'string' && isOperationalPeriodKey(input.workStartPeriodKey)
      ? input.workStartPeriodKey
      : null;
  if (!requested) {
    return { ok: false, code: 'WORK_START_INVALID', work_start_period_key: null };
  }
  const existing =
    input.existingWorkStartPeriodKey && isOperationalPeriodKey(input.existingWorkStartPeriodKey)
      ? input.existingWorkStartPeriodKey
      : null;
  if (existing) {
    if (existing !== requested) {
      return { ok: false, code: 'WORK_START_IMMUTABLE', work_start_period_key: existing };
    }
    const year = workYearFromOperationalPeriodKey(existing);
    return {
      ok: true,
      already_set: true,
      work_start_period_key: existing,
      work_year: year ?? WORK_YEAR_MIN,
      period_keys: listFirstWorkYearPeriodKeys(existing),
    };
  }
  const persisted = input.persistedPeriodKeys.filter(isOperationalPeriodKey);
  if (persisted.length) {
    return { ok: false, code: 'OFFICE_ALREADY_HAS_PERIODS', work_start_period_key: null };
  }
  const year = workYearFromOperationalPeriodKey(requested);
  return {
    ok: true,
    already_set: false,
    work_start_period_key: requested,
    work_year: year ?? WORK_YEAR_MIN,
    period_keys: listFirstWorkYearPeriodKeys(requested),
  };
}

/**
 * Owner/Admin confirmation for a legacy office whose first year is not a contiguous
 * suffix through December. Persists write-once work-start and returns the missing
 * first-year identities so the year can reach 12 tabs. Existing months are kept.
 */
export function decideConfirmLegacyOfficeWorkStart(input: {
  workStartPeriodKey: unknown;
  persistedPeriodKeys: readonly string[];
  existingWorkStartPeriodKey: string | null;
}): SetOfficeWorkStartDecision {
  const requested =
    typeof input.workStartPeriodKey === 'string' && isOperationalPeriodKey(input.workStartPeriodKey)
      ? input.workStartPeriodKey
      : null;
  if (!requested) {
    return { ok: false, code: 'WORK_START_INVALID', work_start_period_key: null };
  }
  const existing =
    input.existingWorkStartPeriodKey && isOperationalPeriodKey(input.existingWorkStartPeriodKey)
      ? input.existingWorkStartPeriodKey
      : null;
  const persisted = input.persistedPeriodKeys.filter(isOperationalPeriodKey);
  const firstYear = listOpenedWorkYears(persisted)[0];
  if (existing) {
    if (existing !== requested) {
      return { ok: false, code: 'WORK_START_IMMUTABLE', work_start_period_key: existing };
    }
    const year = workYearFromOperationalPeriodKey(existing) ?? firstYear ?? WORK_YEAR_MIN;
    return {
      ok: true,
      already_set: true,
      legacy_confirm: true,
      work_start_period_key: existing,
      work_year: year,
      period_keys: listCalendarYearPeriodKeys(year).filter((key) => !persisted.includes(key)),
    };
  }
  if (!persisted.length || firstYear == null) {
    return { ok: false, code: 'WORK_START_INVALID', work_start_period_key: null };
  }
  if (resolveUnambiguousFirstYearWorkStartPeriodKey(persisted)) {
    return { ok: false, code: 'LEGACY_WORK_START_NOT_AMBIGUOUS', work_start_period_key: null };
  }
  const requestedYear = workYearFromOperationalPeriodKey(requested);
  if (requestedYear !== firstYear) {
    return { ok: false, code: 'LEGACY_WORK_START_YEAR_MISMATCH', work_start_period_key: requested };
  }
  return {
    ok: true,
    already_set: false,
    legacy_confirm: true,
    work_start_period_key: requested,
    work_year: firstYear,
    period_keys: listCalendarYearPeriodKeys(firstYear).filter((key) => !persisted.includes(key)),
  };
}

export function buildClientOperationsWorkYearChrome(input: {
  knownPeriodKeys: readonly string[];
  selectedPeriodKey: string;
  defaultPeriodKey: string;
  workStartPeriodKey?: string | null;
  persistedPeriodKeys?: readonly string[];
}): ClientOperationsWorkYearChrome {
  const known = [...new Set(input.knownPeriodKeys.filter(isOperationalPeriodKey))].sort();
  const persisted = [
    ...new Set((input.persistedPeriodKeys ?? known).filter(isOperationalPeriodKey)),
  ].sort();
  const selectedYear =
    workYearFromOperationalPeriodKey(input.selectedPeriodKey) ??
    workYearFromOperationalPeriodKey(input.defaultPeriodKey) ??
    workYearFromOperationalPeriodKey(known[known.length - 1] ?? '') ??
    WORK_YEAR_MIN;
  const openedYears = listOpenedWorkYears(known);
  const maxOpened = openedYears.length ? openedYears[openedYears.length - 1]! : null;
  const nextOpenable = maxOpened == null ? null : maxOpened >= WORK_YEAR_MAX ? null : maxOpened + 1;
  const workStart =
    input.workStartPeriodKey && isOperationalPeriodKey(input.workStartPeriodKey)
      ? input.workStartPeriodKey
      : null;
  const needsWorkStart = resolveNeedsOfficeWorkStart({
    workStartPeriodKey: workStart,
    persistedPeriodKeys: persisted,
  });
  const needsLegacyConfirm =
    !needsWorkStart &&
    legacyWorkStartNeedsAdminConfirmation({
      knownPeriodKeys: known,
      workStartPeriodKey: workStart,
    });
  const incompleteGroups = needsWorkStart
    ? []
    : listIncompleteOpenedWorkYearIdentityGroups({
        knownPeriodKeys: known,
        workStartPeriodKey: workStart,
      });
  const earliestOpenedYear = openedYears[0] ?? null;
  const subsequentIncompleteYears = incompleteGroups
    .map((group) => group.work_year)
    .filter((year) => earliestOpenedYear != null && year !== earliestOpenedYear);
  const selectedIncompleteYear = workYearFromOperationalPeriodKey(input.selectedPeriodKey);
  const completeWorkYear =
    subsequentIncompleteYears.length === 0
      ? null
      : selectedIncompleteYear != null && subsequentIncompleteYears.includes(selectedIncompleteYear)
        ? selectedIncompleteYear
        : subsequentIncompleteYears[0]!;
  const plusAction: ClientOperationsWorkYearPlusAction | null = needsWorkStart
    ? 'set_office_work_start'
    : needsLegacyConfirm
      ? 'confirm_legacy_work_start'
      : completeWorkYear != null
        ? 'complete_work_year'
        : nextOpenable != null
          ? 'open_work_year'
          : null;
  return {
    selected_year: selectedYear,
    opened_years: openedYears.map((year) => ({
      year,
      landing_period_key:
        resolveWorkYearLandingPeriodKey({
          workYear: year,
          knownPeriodKeys: known,
          defaultPeriodKey: input.defaultPeriodKey,
          workStartPeriodKey: workStart,
        }) ?? `${year}-01`,
    })),
    next_openable_year:
      needsWorkStart || needsLegacyConfirm || completeWorkYear != null ? null : nextOpenable,
    can_open_next_year:
      !needsWorkStart &&
      !needsLegacyConfirm &&
      completeWorkYear == null &&
      nextOpenable != null,
    work_start_period_key: workStart,
    work_start_configured: workStart != null,
    needs_work_start: needsWorkStart,
    complete_work_year: completeWorkYear,
    plus_action: plusAction,
    needs_identity_completion: incompleteGroups.length > 0,
    needs_legacy_work_start_confirmation: needsLegacyConfirm,
    legacy_work_start_year: needsLegacyConfirm ? earliestOpenedYear : null,
  };
}

export function previousIncompletePeriodKeys(input: {
  knownPeriodKeys: readonly string[];
  selectedPeriodKey: string;
  workStartPeriodKey?: string | null;
  protectedWorkingPeriodKeys?: readonly string[];
}): string[] {
  return input.knownPeriodKeys
    .filter(isOperationalPeriodKey)
    .filter((key) => key < input.selectedPeriodKey)
    .filter(
      (key) =>
        resolveClientOperationsPeriodSheetKind({
          periodKey: key,
          workStartPeriodKey: input.workStartPeriodKey ?? null,
          protectedWorkingPeriodKeys: input.protectedWorkingPeriodKeys,
        }) === 'working',
    )
    .sort();
}

export function resolveSelectedPeriodSheetKind(input: {
  periodKey: string;
  workStartPeriodKey: string | null | undefined;
  protectedWorkingPeriodKeys?: readonly string[];
}): ClientOperationsPeriodSheetKind {
  return resolveClientOperationsPeriodSheetKind(input);
}

export function decideOpenClientOperationsWorkYear(input: {
  requestedYear: unknown;
  knownPeriodKeys: readonly string[];
  workStartPeriodKey?: string | null;
}): OpenWorkYearDecision {
  const requested = parseWorkYear(input.requestedYear);
  if (requested == null) {
    return { ok: false, code: 'WORK_YEAR_INVALID', work_year: null };
  }
  const openedYears = listOpenedWorkYears(input.knownPeriodKeys);
  if (openedYears.includes(requested)) {
    return {
      ok: true,
      already_open: true,
      work_year: requested,
      period_keys: listMissingSubsequentWorkYearPeriodKeys({
        workYear: requested,
        knownPeriodKeys: input.knownPeriodKeys,
        workStartPeriodKey: input.workStartPeriodKey ?? null,
      }),
    };
  }
  const workStart =
    input.workStartPeriodKey && isOperationalPeriodKey(input.workStartPeriodKey)
      ? input.workStartPeriodKey
      : null;
  if (openedYears.length === 0) {
    if (!workStart) {
      return { ok: false, code: 'WORK_START_NOT_CONFIGURED', work_year: requested };
    }
    const startYear = workYearFromOperationalPeriodKey(workStart);
    if (startYear != null && requested < startYear) {
      return { ok: false, code: 'WORK_YEAR_BEFORE_START', work_year: requested };
    }
    if (startYear != null && requested !== startYear) {
      return { ok: false, code: 'WORK_YEAR_SKIP_NOT_ALLOWED', work_year: requested };
    }
    return {
      ok: true,
      already_open: false,
      work_year: requested,
      period_keys: listWorkYearPeriodKeysToOpen({
        workYear: requested,
        workStartPeriodKey: workStart,
        openedYears,
      }),
    };
  }
  const maxOpened = openedYears[openedYears.length - 1]!;
  if (!workStart && resolveUnambiguousFirstYearWorkStartPeriodKey(input.knownPeriodKeys) == null) {
    return { ok: false, code: 'WORK_START_NOT_CONFIGURED', work_year: requested };
  }
  if (requested !== maxOpened + 1) {
    return { ok: false, code: 'WORK_YEAR_SKIP_NOT_ALLOWED', work_year: requested };
  }
  return {
    ok: true,
    already_open: false,
    work_year: requested,
    period_keys: listWorkYearPeriodKeysToOpen({
      workYear: requested,
      workStartPeriodKey: workStart,
      openedYears,
    }),
  };
}

export function yearTabPeriodKeysForSelectedPeriod(input: {
  knownPeriodKeys: readonly string[];
  selectedPeriodKey: string;
}): string[] {
  const year = workYearFromOperationalPeriodKey(input.selectedPeriodKey);
  if (year == null) return [];
  const yearKeys = filterOperationalPeriodKeysForWorkYear(input.knownPeriodKeys, year);
  if (isOperationalPeriodKey(input.selectedPeriodKey) && !yearKeys.includes(input.selectedPeriodKey)) {
    return [...yearKeys, input.selectedPeriodKey].sort();
  }
  return yearKeys;
}
