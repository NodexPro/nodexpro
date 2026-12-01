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

export const OPEN_CLIENT_OPERATIONS_WORK_YEAR_COMMAND = 'open_client_operations_work_year';
export const SET_CLIENT_OPERATIONS_OFFICE_WORK_START_COMMAND =
  'set_client_operations_office_work_start';

export const WORK_YEAR_MIN = 2000;
export const WORK_YEAR_MAX = 2100;

export type ClientOperationsWorkYearPlusAction = 'set_office_work_start' | 'open_work_year';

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
  plus_action: ClientOperationsWorkYearPlusAction | null;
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
    }
  | {
      ok: false;
      code: 'WORK_START_INVALID' | 'WORK_START_IMMUTABLE' | 'OFFICE_ALREADY_HAS_PERIODS';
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
 * First work year months from the canonical office work-start period.
 * October 2026 → 2026-10, 2026-11, 2026-12. Does not invent January–September.
 * Does not clip a bimonthly identity: 10.26 remains October / Sep–Oct.
 */
export function listFirstWorkYearPeriodKeys(workStartPeriodKey: string): string[] {
  const start = parseOperationalPeriodKey(workStartPeriodKey);
  if (!start) return [];
  const keys: string[] = [];
  for (let month = start.month; month <= 12; month += 1) {
    keys.push(formatOperationalPeriodKey({ year: start.year, month }));
  }
  return keys;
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

export function resolveWorkYearLandingPeriodKey(input: {
  workYear: number;
  knownPeriodKeys: readonly string[];
  defaultPeriodKey: string;
}): string | null {
  const yearKeys = filterOperationalPeriodKeysForWorkYear(input.knownPeriodKeys, input.workYear);
  if (!yearKeys.length) return null;
  if (
    isOperationalPeriodKey(input.defaultPeriodKey) &&
    workYearFromOperationalPeriodKey(input.defaultPeriodKey) === input.workYear &&
    yearKeys.includes(input.defaultPeriodKey)
  ) {
    return input.defaultPeriodKey;
  }
  return yearKeys[0] ?? null;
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
  const plusAction: ClientOperationsWorkYearPlusAction | null = needsWorkStart
    ? 'set_office_work_start'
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
        }) ?? `${year}-01`,
    })),
    next_openable_year: needsWorkStart ? null : nextOpenable,
    can_open_next_year: !needsWorkStart && nextOpenable != null,
    work_start_period_key: workStart,
    work_start_configured: workStart != null,
    needs_work_start: needsWorkStart,
    plus_action: plusAction,
  };
}

export function previousIncompletePeriodKeys(input: {
  knownPeriodKeys: readonly string[];
  selectedPeriodKey: string;
}): string[] {
  return input.knownPeriodKeys
    .filter(isOperationalPeriodKey)
    .filter((key) => key < input.selectedPeriodKey)
    .sort();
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
      period_keys: [],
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
