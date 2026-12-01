/**
 * Client Operations annual workspace — period-management view over existing
 * operational_period_key identities. Not a reporting-calendar, not a new
 * financial/legal truth source, not Work Engine leftover control.
 *
 * Tab identity ≠ applicability snapshot. Opening a year must not freeze tax.
 */
import { formatOperationalPeriodKey, isOperationalPeriodKey, parseOperationalPeriodKey, } from './client-operations-operational-period.pure.js';
export const OPEN_CLIENT_OPERATIONS_WORK_YEAR_COMMAND = 'open_client_operations_work_year';
export const WORK_YEAR_MIN = 2000;
export const WORK_YEAR_MAX = 2100;
export function parseWorkYear(value) {
    const n = typeof value === 'number' ? value : Number(String(value ?? '').trim());
    if (!Number.isInteger(n) || n < WORK_YEAR_MIN || n > WORK_YEAR_MAX)
        return null;
    return n;
}
export function workYearFromOperationalPeriodKey(periodKey) {
    const parts = parseOperationalPeriodKey(periodKey);
    return parts?.year ?? null;
}
export function listCalendarYearPeriodKeys(workYear) {
    const year = parseWorkYear(workYear);
    if (year == null)
        return [];
    return Array.from({ length: 12 }, (_, i) => formatOperationalPeriodKey({ year, month: i + 1 }));
}
/**
 * First work year months from the canonical office work-start period.
 * October 2026 → 2026-10, 2026-11, 2026-12. Does not invent January–September.
 * Does not clip a bimonthly identity: 10.26 remains October / Sep–Oct.
 */
export function listFirstWorkYearPeriodKeys(workStartPeriodKey) {
    const start = parseOperationalPeriodKey(workStartPeriodKey);
    if (!start)
        return [];
    const keys = [];
    for (let month = start.month; month <= 12; month += 1) {
        keys.push(formatOperationalPeriodKey({ year: start.year, month }));
    }
    return keys;
}
export function listWorkYearPeriodKeysToOpen(input) {
    const year = parseWorkYear(input.workYear);
    if (year == null)
        return [];
    const start = input.workStartPeriodKey
        ? parseOperationalPeriodKey(input.workStartPeriodKey)
        : null;
    const isFirstOpenedYear = input.openedYears.length === 0;
    if (isFirstOpenedYear && start && start.year === year) {
        return listFirstWorkYearPeriodKeys(input.workStartPeriodKey);
    }
    return listCalendarYearPeriodKeys(year);
}
export function filterOperationalPeriodKeysForWorkYear(keys, workYear) {
    return keys.filter((key) => isOperationalPeriodKey(key) && key.startsWith(`${workYear}-`)).sort();
}
export function listOpenedWorkYears(keys) {
    const years = new Set();
    for (const key of keys) {
        const year = workYearFromOperationalPeriodKey(key);
        if (year != null)
            years.add(year);
    }
    return [...years].sort((a, b) => a - b);
}
export function resolveWorkYearLandingPeriodKey(input) {
    const yearKeys = filterOperationalPeriodKeysForWorkYear(input.knownPeriodKeys, input.workYear);
    if (!yearKeys.length)
        return null;
    if (isOperationalPeriodKey(input.defaultPeriodKey) &&
        workYearFromOperationalPeriodKey(input.defaultPeriodKey) === input.workYear &&
        yearKeys.includes(input.defaultPeriodKey)) {
        return input.defaultPeriodKey;
    }
    return yearKeys[0] ?? null;
}
export function buildClientOperationsWorkYearChrome(input) {
    const known = [...new Set(input.knownPeriodKeys.filter(isOperationalPeriodKey))].sort();
    const selectedYear = workYearFromOperationalPeriodKey(input.selectedPeriodKey) ??
        workYearFromOperationalPeriodKey(input.defaultPeriodKey) ??
        workYearFromOperationalPeriodKey(known[known.length - 1] ?? '') ??
        WORK_YEAR_MIN;
    const openedYears = listOpenedWorkYears(known);
    const maxOpened = openedYears.length ? openedYears[openedYears.length - 1] : null;
    const nextOpenable = maxOpened == null ? null : maxOpened >= WORK_YEAR_MAX ? null : maxOpened + 1;
    const workStart = input.workStartPeriodKey && isOperationalPeriodKey(input.workStartPeriodKey)
        ? input.workStartPeriodKey
        : null;
    return {
        selected_year: selectedYear,
        opened_years: openedYears.map((year) => ({
            year,
            landing_period_key: resolveWorkYearLandingPeriodKey({
                workYear: year,
                knownPeriodKeys: known,
                defaultPeriodKey: input.defaultPeriodKey,
            }) ?? `${year}-01`,
        })),
        next_openable_year: nextOpenable,
        can_open_next_year: nextOpenable != null,
        work_start_period_key: workStart,
        work_start_configured: workStart != null,
    };
}
export function previousIncompletePeriodKeys(input) {
    return input.knownPeriodKeys
        .filter(isOperationalPeriodKey)
        .filter((key) => key < input.selectedPeriodKey)
        .sort();
}
export function decideOpenClientOperationsWorkYear(input) {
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
    const workStart = input.workStartPeriodKey && isOperationalPeriodKey(input.workStartPeriodKey)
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
    const maxOpened = openedYears[openedYears.length - 1];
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
export function yearTabPeriodKeysForSelectedPeriod(input) {
    const year = workYearFromOperationalPeriodKey(input.selectedPeriodKey);
    if (year == null)
        return [];
    const yearKeys = filterOperationalPeriodKeysForWorkYear(input.knownPeriodKeys, year);
    if (isOperationalPeriodKey(input.selectedPeriodKey) && !yearKeys.includes(input.selectedPeriodKey)) {
        return [...yearKeys, input.selectedPeriodKey].sort();
    }
    return yearKeys;
}
