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
  closeOpenInactivityIntervals,
  nextOperationalPeriodKey,
  openInactivityInterval,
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

/**
 * Next persisted intervals for one named close/reopen command.
 * Selected tab is the freeze point. Already-closed / already-open is a no-op
 * so previous months are never rewritten.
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
    return openInactivityInterval(input.existing, selected);
  }
  if (!currentlyClosed) return [...input.existing];
  return closeOpenInactivityIntervals(input.existing, selected);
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
