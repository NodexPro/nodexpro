/**
 * Client Operations — close / reopen תיק ניכויים from the selected operational tab.
 *
 * Reuses office-inactivity interval helpers (from/to YYYY-MM, one open range,
 * multiple cycles). Start of close/reactivate is the selected operational_period_key,
 * never today, never the server calendar month, never client created_at.
 *
 * Two files are independent: income_tax_deductions and national_insurance_deductions.
 * שכר keeps the existing OR of remaining active files — closing one file does not
 * invent a new payroll rule.
 */

import {
  coverageEndPeriodKeyForNiDeductions126Cycle,
  type NiDeductions126CycleRef,
  type NiDeductionsRegistryCell,
} from './client-operations-ni-deductions-126.pure.js';
import {
  nextOperationalPeriodKey,
  periodCoveredByInactivity,
  previousOperationalPeriodKey,
  type OfficeInactivityInterval,
} from './client-operations-office-status.pure.js';
import {
  isOperationalPeriodKey,
  parseOperationalPeriodKey,
  resolvePayrollApplicabilityFromDeductionsFiles,
  type IncomeTaxDeductionsRegistryCell,
} from './client-operations-operational-period.pure.js';

export const DEDUCTION_FILE_KINDS = [
  'income_tax_deductions',
  'national_insurance_deductions',
] as const;

export type DeductionFileKind = (typeof DEDUCTION_FILE_KINDS)[number];

export type DeductionFileClosureInterval = OfficeInactivityInterval;

export function isDeductionFileKind(value: string | null | undefined): value is DeductionFileKind {
  return value === 'income_tax_deductions' || value === 'national_insurance_deductions';
}

export function deductionFileClosedForPeriod(
  periodKey: string,
  intervals: readonly DeductionFileClosureInterval[],
): boolean {
  return periodCoveredByInactivity(periodKey, intervals);
}

function isOpenEndedTo(toPeriodKey: string | null | undefined): boolean {
  return toPeriodKey == null || toPeriodKey === '';
}

function sortClosureIntervals(
  intervals: readonly DeductionFileClosureInterval[],
): DeductionFileClosureInterval[] {
  return [...intervals].sort((a, b) =>
    a.from_period_key < b.from_period_key ? -1 : a.from_period_key > b.from_period_key ? 1 : 0,
  );
}

function laterToPeriodKey(a: string | null, b: string | null): string | null {
  if (isOpenEndedTo(a) || isOpenEndedTo(b)) return null;
  return a! >= b! ? a : b;
}

/** Adjacent or overlapping closed ranges become one interval. */
function mergeAdjacentDeductionFileClosureIntervals(
  intervals: readonly DeductionFileClosureInterval[],
): DeductionFileClosureInterval[] {
  const out: DeductionFileClosureInterval[] = [];
  for (const interval of sortClosureIntervals(intervals)) {
    const from = interval.from_period_key;
    const to = isOpenEndedTo(interval.to_period_key) ? null : interval.to_period_key;
    const last = out[out.length - 1];
    if (!last) {
      out.push({ from_period_key: from, to_period_key: to });
      continue;
    }
    if (isOpenEndedTo(last.to_period_key)) continue;
    const lastEndNext = nextOperationalPeriodKey(last.to_period_key!);
    if (lastEndNext && lastEndNext >= from) {
      last.to_period_key = laterToPeriodKey(last.to_period_key, to);
      continue;
    }
    out.push({ from_period_key: from, to_period_key: to });
  }
  return out;
}

function coveringDeductionFileClosureInterval(
  periodKey: string,
  intervals: readonly DeductionFileClosureInterval[],
): DeductionFileClosureInterval | null {
  return intervals.find((interval) => periodCoveredByInactivity(periodKey, [interval])) ?? null;
}

/**
 * Close from the selected tab until the next explicit closed range (or open-ended).
 * Previous months stay as they were. A later completed interval is merged when
 * it is the next explicit state, not skipped.
 */
function closeDeductionFileFromSelected(
  existing: readonly DeductionFileClosureInterval[],
  selected: string,
): DeductionFileClosureInterval[] {
  const before: DeductionFileClosureInterval[] = [];
  const later: DeductionFileClosureInterval[] = [];
  for (const interval of sortClosureIntervals(existing)) {
    if (!isOpenEndedTo(interval.to_period_key) && interval.to_period_key! < selected) {
      before.push(interval);
    } else if (interval.from_period_key > selected) {
      later.push(interval);
    }
  }
  const next = later[0];
  const closed: DeductionFileClosureInterval = {
    from_period_key: selected,
    to_period_key: next ? (isOpenEndedTo(next.to_period_key) ? null : next.to_period_key) : null,
  };
  const rest = next ? later.slice(1) : [];
  return mergeAdjacentDeductionFileClosureIntervals([...before, closed, ...rest]);
}

/**
 * Reopen from the selected tab until the next explicit state (end of the covering
 * closed range). Works inside a completed interval, not only an open tail.
 */
function reopenDeductionFileFromSelected(
  existing: readonly DeductionFileClosureInterval[],
  selected: string,
): DeductionFileClosureInterval[] {
  const covering = coveringDeductionFileClosureInterval(selected, existing);
  if (!covering) return sortClosureIntervals(existing);
  const prefixTo = previousOperationalPeriodKey(selected);
  const next: DeductionFileClosureInterval[] = [];
  for (const interval of existing) {
    const sameRange =
      interval.from_period_key === covering.from_period_key &&
      (interval.to_period_key ?? null) === (covering.to_period_key ?? null);
    if (!sameRange) {
      next.push(interval);
      continue;
    }
    if (
      covering.from_period_key < selected &&
      prefixTo &&
      prefixTo >= covering.from_period_key
    ) {
      next.push({ from_period_key: covering.from_period_key, to_period_key: prefixTo });
    }
  }
  return mergeAdjacentDeductionFileClosureIntervals(next);
}

/**
 * Next persisted intervals for one named close/reopen command.
 * Change applies from the selected tab until the next explicit state.
 * Already-closed / already-open at that tab is a no-op so previous months
 * are never rewritten.
 */
export function nextDeductionFileClosureIntervals(input: {
  inactive: boolean;
  existing: readonly DeductionFileClosureInterval[];
  selectedPeriodKey: string;
}): DeductionFileClosureInterval[] {
  const selected = String(input.selectedPeriodKey ?? '').trim();
  if (!isOperationalPeriodKey(selected)) return [...input.existing];
  const currentlyClosed = deductionFileClosedForPeriod(selected, input.existing);
  if (input.inactive) {
    if (currentlyClosed) return [...input.existing];
    return closeDeductionFileFromSelected(input.existing, selected);
  }
  if (!currentlyClosed) return [...input.existing];
  return reopenDeductionFileFromSelected(input.existing, selected);
}

/**
 * Close / reopen from `selectedPeriodKey` must not change closed/open status
 * of any earlier YYYY-MM, including across repeated cycles.
 */
export function deductionFileClosureEarlierPeriodsUnchanged(input: {
  existing: readonly DeductionFileClosureInterval[];
  next: readonly DeductionFileClosureInterval[];
  selectedPeriodKey: string;
}): boolean {
  const selected = String(input.selectedPeriodKey ?? '').trim();
  if (!isOperationalPeriodKey(selected)) return false;
  const prev = previousOperationalPeriodKey(selected);
  if (!prev) return true;
  const starts = [
    ...input.existing.map((interval) => interval.from_period_key),
    ...input.next.map((interval) => interval.from_period_key),
  ].filter((key) => isOperationalPeriodKey(key));
  let cursor: string | null =
    starts.length > 0 ? starts.reduce((min, key) => (key < min ? key : min)) : prev;
  if (cursor && cursor > prev) return true;
  while (cursor && cursor <= prev) {
    if (
      deductionFileClosedForPeriod(cursor, input.existing) !==
      deductionFileClosedForPeriod(cursor, input.next)
    ) {
      return false;
    }
    cursor = nextOperationalPeriodKey(cursor);
  }
  return true;
}

/** Last month the file was still active at or before periodKey. */
export function latestActiveDeductionFilePeriodKey(
  periodKey: string,
  intervals: readonly DeductionFileClosureInterval[],
): string | null {
  if (!isOperationalPeriodKey(periodKey)) return null;
  if (!deductionFileClosedForPeriod(periodKey, intervals)) return periodKey;
  const covering = intervals.find((interval) => {
    if (!isOperationalPeriodKey(interval.from_period_key)) return false;
    if (periodKey < interval.from_period_key) return false;
    if (interval.to_period_key == null || interval.to_period_key === '') return true;
    if (!isOperationalPeriodKey(interval.to_period_key)) return false;
    return periodKey <= interval.to_period_key;
  });
  if (!covering) return previousOperationalPeriodKey(periodKey);
  return previousOperationalPeriodKey(covering.from_period_key);
}

export function deductionFileWasActiveInPeriod(
  periodKey: string,
  intervals: readonly DeductionFileClosureInterval[],
): boolean {
  if (!isOperationalPeriodKey(periodKey)) return false;
  return !deductionFileClosedForPeriod(periodKey, intervals);
}

function cycleCoverageStartPeriodKey(cycle: NiDeductions126CycleRef): string {
  return `${cycle.reporting_year}-01`;
}

/** True when any month of the cycle coverage was still an active תיק month. */
export function deductionFileWasActiveDuring126Cycle(
  cycle: NiDeductions126CycleRef,
  intervals: readonly DeductionFileClosureInterval[],
): boolean {
  const start = cycleCoverageStartPeriodKey(cycle);
  const end = coverageEndPeriodKeyForNiDeductions126Cycle(cycle);
  if (!isOperationalPeriodKey(start) || !isOperationalPeriodKey(end)) return false;
  let cursor: string | null = start;
  while (cursor && cursor <= end) {
    if (deductionFileWasActiveInPeriod(cursor, intervals)) return true;
    cursor = nextOperationalPeriodKey(cursor);
  }
  return false;
}

export function filterDerivedNiDeductions126CyclesForClosure(
  cycles: readonly NiDeductions126CycleRef[],
  intervals: readonly DeductionFileClosureInterval[],
): NiDeductions126CycleRef[] {
  if (intervals.length === 0) return [...cycles];
  return cycles.filter((cycle) => deductionFileWasActiveDuring126Cycle(cycle, intervals));
}

/**
 * 126 square remains through the end of a year the file was active, and while
 * an outstanding cycle from those years is still open (including after 1 January).
 */
export function niDeductions126RemainsAfterFileClosure(input: {
  filePresent: boolean;
  closedThisPeriod: boolean;
  periodKey: string;
  lastActivePeriodKey: string | null;
  outstanding126Count: number;
}): boolean {
  if (!input.filePresent) return false;
  if (!input.closedThisPeriod) return true;
  if (input.outstanding126Count > 0) return true;
  const lastActive = String(input.lastActivePeriodKey ?? '').trim();
  const period = parseOperationalPeriodKey(input.periodKey);
  const last = parseOperationalPeriodKey(lastActive);
  if (!period || !last) return false;
  return last.year === period.year;
}

export function applyIncomeTaxDeductionsFileClosureCell(
  cell: IncomeTaxDeductionsRegistryCell,
  closedThisPeriod: boolean,
): IncomeTaxDeductionsRegistryCell {
  if (!closedThisPeriod) return cell;
  return {
    ...cell,
    configured: false,
    due: false,
    applicable: false,
    editable: false,
    completed: null,
    value: null,
    title_key: null,
  };
}

export function applyNiDeductionsFileClosureCell(input: {
  cell: NiDeductionsRegistryCell;
  closedThisPeriod: boolean;
  keep126: boolean;
  outstanding126Count: number;
}): NiDeductionsRegistryCell {
  if (!input.closedThisPeriod) return input.cell;
  const keep126 = input.keep126;
  const outstanding = input.outstanding126Count;
  return {
    configured: input.cell.configured || keep126,
    due: keep126,
    applicable: keep126 && outstanding > 0,
    items: {
      '102': {
        configured: false,
        due: false,
        applicable: false,
        editable: false,
        completed: null,
      },
      '100': {
        configured: false,
        due: false,
        applicable: false,
        editable: false,
        completed: null,
      },
      '126': {
        configured: keep126,
        due: keep126,
        applicable: keep126 && outstanding > 0,
        editable: keep126 && outstanding > 0,
        completed: keep126 ? outstanding === 0 : null,
        outstanding_count: keep126 ? outstanding : 0,
      },
    },
  };
}

/**
 * Existing שכר rule: ITD file present OR NI deductions file present.
 * A closed file does not count as present for the selected period.
 */
export function resolvePayrollApplicabilityWithDeductionFileClosure(input: {
  income_tax_deductions_file_number: string | null | undefined;
  national_insurance_deductions_file_number: string | null | undefined;
  incomeTaxDeductionsClosed: boolean;
  nationalInsuranceDeductionsClosed: boolean;
}): boolean {
  return resolvePayrollApplicabilityFromDeductionsFiles({
    income_tax_deductions_file_number: input.incomeTaxDeductionsClosed
      ? null
      : input.income_tax_deductions_file_number,
    national_insurance_deductions_file_number: input.nationalInsuranceDeductionsClosed
      ? null
      : input.national_insurance_deductions_file_number,
  });
}

export const SET_INCOME_TAX_DEDUCTIONS_FILE_INACTIVE_COMMAND =
  'set_income_tax_deductions_file_inactive' as const;
export const SET_NATIONAL_INSURANCE_DEDUCTIONS_FILE_INACTIVE_COMMAND =
  'set_national_insurance_deductions_file_inactive' as const;

export function deductionFileKindForCommand(command: string): DeductionFileKind | null {
  if (command === SET_INCOME_TAX_DEDUCTIONS_FILE_INACTIVE_COMMAND) {
    return 'income_tax_deductions';
  }
  if (command === SET_NATIONAL_INSURANCE_DEDUCTIONS_FILE_INACTIVE_COMMAND) {
    return 'national_insurance_deductions';
  }
  return null;
}
