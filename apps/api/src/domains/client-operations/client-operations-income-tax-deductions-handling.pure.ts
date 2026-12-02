/**
 * מס הכנסה ניכויים office-responsibility mode.
 *
 * UI dropdown token `external` is NOT a tax frequency. Backend stores
 * `income_tax_deductions_handling = 'external'` and keeps frequency null.
 * Legal registration (enabled + תיק ניכויים) stays independent of office cadence.
 */

export const INCOME_TAX_DEDUCTIONS_HANDLING_OFFICE = 'office';
export const INCOME_TAX_DEDUCTIONS_HANDLING_EXTERNAL = 'external';
export const INCOME_TAX_DEDUCTIONS_UI_FREQUENCY_EXTERNAL = 'external';

export type IncomeTaxDeductionsHandling = 'office' | 'external';

export function normalizeIncomeTaxDeductionsHandling(
  raw: string | null | undefined,
): IncomeTaxDeductionsHandling {
  return String(raw ?? '').trim() === INCOME_TAX_DEDUCTIONS_HANDLING_EXTERNAL
    ? 'external'
    : 'office';
}

export function isIncomeTaxDeductionsExternalHandling(
  raw: string | null | undefined,
): boolean {
  return normalizeIncomeTaxDeductionsHandling(raw) === 'external';
}

export function isIncomeTaxDeductionsUiExternalFrequency(
  raw: string | null | undefined,
): boolean {
  return String(raw ?? '').trim() === INCOME_TAX_DEDUCTIONS_UI_FREQUENCY_EXTERNAL;
}

/** Map the tax-tab dropdown value to stored cadence + office-responsibility. */
export function mapIncomeTaxDeductionsFrequencyUiToStored(input: {
  enabled: boolean;
  uiFrequency: string | null | undefined;
}): { frequency: string | null; handling: IncomeTaxDeductionsHandling } {
  if (!input.enabled) {
    return { frequency: null, handling: 'office' };
  }
  if (isIncomeTaxDeductionsUiExternalFrequency(input.uiFrequency)) {
    return { frequency: null, handling: 'external' };
  }
  const frequency = String(input.uiFrequency ?? '').trim() || null;
  return { frequency, handling: 'office' };
}

/** Aggregate/read-model frequency for the dropdown (external is a UI token). */
export function mapIncomeTaxDeductionsStoredToUiFrequency(input: {
  frequency: string | null | undefined;
  handling: string | null | undefined;
}): string | null {
  if (isIncomeTaxDeductionsExternalHandling(input.handling)) {
    return INCOME_TAX_DEDUCTIONS_UI_FREQUENCY_EXTERNAL;
  }
  const frequency = String(input.frequency ?? '').trim();
  return frequency || null;
}

/**
 * Office reporting is complete when the file exists and either
 * טיפול חיצוני is selected or a real cadence is stored.
 */
export function incomeTaxDeductionsOfficeReportingComplete(input: {
  enabled: boolean;
  fileNumber: string | null | undefined;
  frequency: string | null | undefined;
  handling: string | null | undefined;
}): boolean {
  if (!input.enabled) return false;
  if (!String(input.fileNumber ?? '').trim()) return false;
  if (isIncomeTaxDeductionsExternalHandling(input.handling)) return true;
  return Boolean(String(input.frequency ?? '').trim());
}

/** NI deductions auto-file depends on tax registration, not office cadence. */
export function incomeTaxDeductionsNiAutoEligible(input: {
  enabled: boolean;
  fileNumber: string | null | undefined;
}): boolean {
  return Boolean(input.enabled && String(input.fileNumber ?? '').trim());
}

export const INCOME_TAX_DEDUCTIONS_EXTERNAL_TITLE_KEY =
  'clientOperations.incomeTaxDeductionsExternalHandling';

const OPERATIONAL_PERIOD_KEY_RE = /^[0-9]{4}-(0[1-9]|1[0-2])$/;

/**
 * ITD leftover identities: monthly `YYYY-MM` or bi-monthly/semi-annual `YYYY-MM_YYYY-MM`.
 * Used to exclude the current effective period from office work without touching history.
 */
export function incomeTaxDeductionsObligationCoversOperationalPeriod(input: {
  obligationPeriodKey: string | null | undefined;
  operationalPeriodKey: string | null | undefined;
}): boolean {
  const open = String(input.operationalPeriodKey ?? '').trim();
  const period = String(input.obligationPeriodKey ?? '').trim();
  if (!OPERATIONAL_PERIOD_KEY_RE.test(open) || !period) return false;
  if (period === open) return true;
  const parts = period.split('_').filter((part) => OPERATIONAL_PERIOD_KEY_RE.test(part));
  if (parts.length < 2) return false;
  const start = parts[0] <= parts[1] ? parts[0] : parts[1];
  const end = parts[0] <= parts[1] ? parts[1] : parts[0];
  return open >= start && open <= end;
}

/** Keep filed/paid/not-relevant history. Incomplete current-period ITD may leave office work. */
export function incomeTaxDeductionsStatusPreservesFilingHistory(
  status: string | null | undefined,
): boolean {
  const value = String(status ?? '').trim();
  return (
    value === 'reported' ||
    value === 'reported_late' ||
    value === 'reported_and_paid' ||
    value === 'paid_on_time' ||
    value === 'paid_late' ||
    value === 'not_relevant'
  );
}
