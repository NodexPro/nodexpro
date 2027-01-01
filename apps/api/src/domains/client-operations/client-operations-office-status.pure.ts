/**
 * Client Operations office status on the registry.
 *
 * Core `clients.status` (active | inactive | pending) plus `clients.is_archived`.
 * Inactive is not archive. Archived clients are excluded from the work table.
 *
 * Period greying uses persisted inactivity intervals. The command freezes the
 * Asia/Jerusalem calendar month at write time — never the selected work tab,
 * never client created_at, never a GET-time "today" rewrite.
 *
 * - Deactivate without ended_at: interval.from = calendar month of the command.
 * - Deactivate with ended_at: last active month is ended_at's calendar month
 *   (inclusive); interval.from is the next month. Never invent ended_at.
 * - Reactivate: close the open interval at the month before the command calendar
 *   month. Closed intervals stay so prior inactive months remain grey.
 *
 * Core activity_timeline / audit_log are timestamped events, not operational
 * periods. They are not reused as period membership.
 */

import { businessMonthKey } from '../../shared/business-time.js';
import { isOperationalPeriodKey, parseOperationalPeriodKey } from './client-operations-operational-period.pure.js';

export type ClientOfficeWorkStatus = 'active' | 'inactive' | 'pending';

export type OfficeInactivityInterval = {
  from_period_key: string;
  to_period_key: string | null;
};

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

/** YYYY-MM from stored ended_at. Never invents a date. */
export function operationalMonthKeyFromEndedAt(endedAt: string | null | undefined): string | null {
  const raw = String(endedAt ?? '').trim();
  if (!raw) return null;
  const match = /^(\d{4})-(0[1-9]|1[0-2])/.exec(raw);
  if (!match) return null;
  return `${match[1]}-${match[2]}`;
}

export function previousOperationalPeriodKey(periodKey: string): string | null {
  const parts = parseOperationalPeriodKey(periodKey);
  if (!parts) return null;
  if (parts.month === 1) return `${parts.year - 1}-12`;
  return `${parts.year}-${String(parts.month - 1).padStart(2, '0')}`;
}

export function nextOperationalPeriodKey(periodKey: string): string | null {
  const parts = parseOperationalPeriodKey(periodKey);
  if (!parts) return null;
  if (parts.month === 12) return `${parts.year + 1}-01`;
  return `${parts.year}-${String(parts.month + 1).padStart(2, '0')}`;
}

/** Asia/Jerusalem YYYY-MM at command time. Never the selected registry tab. */
export function officeWorkCommandPeriodKey(now: Date = new Date()): string {
  return businessMonthKey(now);
}

/** Start of inactivity: next month after ended_at, else the command calendar month. */
export function resolveInactivityFromPeriod(input: {
  commandPeriodKey: string;
  ended_at?: string | null;
}): string | null {
  const endedMonth = operationalMonthKeyFromEndedAt(input.ended_at);
  if (endedMonth) return nextOperationalPeriodKey(endedMonth);
  return isOperationalPeriodKey(input.commandPeriodKey) ? input.commandPeriodKey : null;
}

/** Read-only: interval.from disagrees with the Jerusalem month of the audit/command instant. */
export function inactivityFromPeriodDisagreesWithCommandCalendar(input: {
  from_period_key: string;
  commandAt: Date;
}): boolean {
  const frozen = String(input.from_period_key ?? '').trim();
  if (!isOperationalPeriodKey(frozen)) return false;
  return frozen !== officeWorkCommandPeriodKey(input.commandAt);
}

/**
 * Annual KPI set A: tax year intersects office service, including the cessation year
 * regardless of the month service stopped (January included; the next year is not).
 * Live clients.status=inactive is not an automatic exclusion.
 * Does not invent ended_at. Unknown history (no intervals, no ended_at) does not exclude.
 * Monthly inactivity greying stays on periodCoveredByInactivity — this helper is annual membership only.
 */
export function officeServedAnnualKpiTaxYear(input: {
  taxYear: number;
  intervals?: readonly OfficeInactivityInterval[];
  ended_at?: string | null;
  status?: string | null;
}): boolean {
  const year = input.taxYear;
  if (!Number.isInteger(year) || year < 1) return false;
  const yearToken = String(year);
  const intervals = input.intervals ?? [];
  if (intervals.length > 0) {
    for (let month = 1; month <= 12; month += 1) {
      const key = `${yearToken}-${String(month).padStart(2, '0')}`;
      if (!periodCoveredByInactivity(key, intervals)) return true;
    }
    const lastActiveMonth = operationalMonthKeyFromEndedAt(input.ended_at);
    if (lastActiveMonth) {
      return year <= Number(lastActiveMonth.slice(0, 4));
    }
    return intervals.some((interval) => {
      const from = String(interval.from_period_key ?? '').trim();
      return isOperationalPeriodKey(from) && from.slice(0, 4) === yearToken;
    });
  }
  const lastActiveMonth = operationalMonthKeyFromEndedAt(input.ended_at);
  if (lastActiveMonth && normalizeClientOfficeWorkStatus(input.status) === 'inactive') {
    return year <= Number(lastActiveMonth.slice(0, 4));
  }
  return true;
}

export function periodCoveredByInactivity(
  periodKey: string,
  intervals: readonly OfficeInactivityInterval[],
): boolean {
  if (!isOperationalPeriodKey(periodKey)) return false;
  return intervals.some((interval) => {
    if (!isOperationalPeriodKey(interval.from_period_key)) return false;
    if (periodKey < interval.from_period_key) return false;
    if (interval.to_period_key == null || interval.to_period_key === '') return true;
    if (!isOperationalPeriodKey(interval.to_period_key)) return false;
    return periodKey <= interval.to_period_key;
  });
}

export function closeOpenInactivityIntervals(
  intervals: readonly OfficeInactivityInterval[],
  commandPeriodKey: string,
): OfficeInactivityInterval[] {
  const toPeriod = previousOperationalPeriodKey(commandPeriodKey);
  const next: OfficeInactivityInterval[] = [];
  for (const interval of intervals) {
    if (interval.to_period_key != null && interval.to_period_key !== '') {
      next.push(interval);
      continue;
    }
    if (!toPeriod || toPeriod < interval.from_period_key) continue;
    next.push({ from_period_key: interval.from_period_key, to_period_key: toPeriod });
  }
  return next;
}

export function openInactivityInterval(
  intervals: readonly OfficeInactivityInterval[],
  fromPeriodKey: string,
): OfficeInactivityInterval[] {
  if (!isOperationalPeriodKey(fromPeriodKey)) return [...intervals];
  if (intervals.some((interval) => interval.to_period_key == null || interval.to_period_key === '')) {
    return [...intervals];
  }
  return [...intervals, { from_period_key: fromPeriodKey, to_period_key: null }];
}

export function officeInactivityIntervalsEqual(
  a: readonly OfficeInactivityInterval[],
  b: readonly OfficeInactivityInterval[],
): boolean {
  if (a.length !== b.length) return false;
  return a.every(
    (interval, index) =>
      interval.from_period_key === b[index]?.from_period_key &&
      (interval.to_period_key ?? null) === (b[index]?.to_period_key ?? null),
  );
}

/**
 * Next persisted intervals for a named office-status command.
 * Re-saving already-inactive clients that still have no intervals does not invent a start period.
 */
export function nextOfficeInactivityIntervals(input: {
  previousStatus: string | null | undefined;
  nextStatus: string;
  existingIntervals: readonly OfficeInactivityInterval[];
  commandPeriodKey: string;
  ended_at?: string | null;
}): OfficeInactivityInterval[] {
  const nextStatus = normalizeClientOfficeWorkStatus(input.nextStatus);
  if (nextStatus === 'inactive') {
    if (
      normalizeClientOfficeWorkStatus(input.previousStatus) === 'inactive' &&
      input.existingIntervals.length === 0
    ) {
      return [];
    }
    const fromPeriod = resolveInactivityFromPeriod({
      commandPeriodKey: input.commandPeriodKey,
      ended_at: input.ended_at,
    });
    if (!fromPeriod) return [...input.existingIntervals];
    return openInactivityInterval(input.existingIntervals, fromPeriod);
  }
  return closeOpenInactivityIntervals(input.existingIntervals, input.commandPeriodKey);
}

function operationalKeysFromObligationPeriodKey(periodKey: string): string[] {
  const raw = String(periodKey ?? '').trim();
  if (isOperationalPeriodKey(raw)) return [raw];
  const range = /^(\d{4}-(?:0[1-9]|1[0-2]))_(\d{4}-(?:0[1-9]|1[0-2]))$/.exec(raw);
  if (range) return [range[1]!, range[2]!];
  return [];
}

/** Skip creating a new work obligation when its YYYY-MM period is office-inactive. */
export function shouldSkipNewOfficeWorkForPeriod(input: {
  periodKey: string;
  intervals?: readonly OfficeInactivityInterval[];
  ended_at?: string | null;
  status?: string | null;
}): boolean {
  const keys = operationalKeysFromObligationPeriodKey(input.periodKey);
  if (!keys.length) return false;
  return keys.some((operationalPeriodKey) =>
    isOfficeWorkInactiveInOperationalPeriod({
      operationalPeriodKey,
      intervals: input.intervals,
      ended_at: input.ended_at,
      status: input.status,
    }),
  );
}

export function isOfficeWorkInactiveInOperationalPeriod(input: {
  operationalPeriodKey: string;
  intervals?: readonly OfficeInactivityInterval[];
  ended_at?: string | null;
  status?: string | null;
  now?: Date;
}): boolean {
  if (!isOperationalPeriodKey(input.operationalPeriodKey)) return false;
  const intervals = input.intervals ?? [];
  if (periodCoveredByInactivity(input.operationalPeriodKey, intervals)) return true;
  if (intervals.length > 0) return false;
  if (normalizeClientOfficeWorkStatus(input.status) !== 'inactive') return false;
  const lastActiveMonth = operationalMonthKeyFromEndedAt(input.ended_at);
  if (lastActiveMonth) return input.operationalPeriodKey > lastActiveMonth;
  // Legacy inactive with no intervals: never paint earlier months from live Core status.
  return input.operationalPeriodKey >= officeWorkCommandPeriodKey(input.now);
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
  options?: {
    ended_at?: string | null;
    operationalPeriodKey?: string | null;
    intervals?: readonly OfficeInactivityInterval[];
    now?: Date;
  },
): ClientOperationsRowWorkPresentation {
  const coreStatus = normalizeClientOfficeWorkStatus(status);
  const periodKey = options?.operationalPeriodKey ?? null;
  const inactive = periodKey
    ? isOfficeWorkInactiveInOperationalPeriod({
        status: coreStatus,
        ended_at: options?.ended_at,
        operationalPeriodKey: periodKey,
        intervals: options?.intervals,
        now: options?.now,
      })
    : coreStatus === 'inactive';
  return {
    office_status: inactive ? 'inactive' : coreStatus === 'pending' ? 'pending' : 'active',
    row_work_state: inactive ? 'inactive' : 'active',
    work_cells_enabled: !inactive,
    folder_enabled: true,
    row_tone: inactive ? 'inactive' : 'active',
  };
}

function isRowWorkInactive<T extends {
  office_status?: string | null;
  row_work_state?: string | null;
  row_tone?: string | null;
  work_cells_enabled?: boolean;
}>(row: T): boolean {
  if (row.row_work_state === 'inactive' || row.row_tone === 'inactive') return true;
  if (row.work_cells_enabled === false) return true;
  return isInactiveOfficeClient(row.office_status);
}

/** Inactive clients always sort after every active/pending client. */
export function compareInactiveOfficeClientsLast<
  T extends {
    office_status?: string | null;
    row_work_state?: string | null;
    row_tone?: string | null;
    work_cells_enabled?: boolean;
  },
>(a: T, b: T): number {
  const aIn = isRowWorkInactive(a);
  const bIn = isRowWorkInactive(b);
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
