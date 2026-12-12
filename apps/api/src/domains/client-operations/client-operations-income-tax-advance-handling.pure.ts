/**
 * מקדמות מס הכנסה office-responsibility mode.
 *
 * UI dropdown token `external` is NOT a tax frequency and is not a Country Pack
 * legal cadence. Backend stores `income_tax_advance_handling = 'external'` and
 * keeps frequency null. Enabled advances stay registered; the office does not
 * process them.
 */

export const INCOME_TAX_ADVANCE_HANDLING_OFFICE = 'office';
export const INCOME_TAX_ADVANCE_HANDLING_EXTERNAL = 'external';
export const INCOME_TAX_ADVANCE_UI_FREQUENCY_EXTERNAL = 'external';

export type IncomeTaxAdvanceHandling = 'office' | 'external';

export function normalizeIncomeTaxAdvanceHandling(
  raw: string | null | undefined,
): IncomeTaxAdvanceHandling {
  return String(raw ?? '').trim() === INCOME_TAX_ADVANCE_HANDLING_EXTERNAL
    ? 'external'
    : 'office';
}

export function isIncomeTaxAdvanceExternalHandling(
  raw: string | null | undefined,
): boolean {
  return normalizeIncomeTaxAdvanceHandling(raw) === 'external';
}

export function isIncomeTaxAdvanceUiExternalFrequency(
  raw: string | null | undefined,
): boolean {
  return String(raw ?? '').trim() === INCOME_TAX_ADVANCE_UI_FREQUENCY_EXTERNAL;
}

/** Map the tax-tab dropdown value to stored cadence + office-responsibility. */
export function mapIncomeTaxAdvanceFrequencyUiToStored(input: {
  enabled: boolean;
  uiFrequency: string | null | undefined;
}): { frequency: string | null; handling: IncomeTaxAdvanceHandling } {
  if (!input.enabled) {
    return { frequency: null, handling: 'office' };
  }
  if (isIncomeTaxAdvanceUiExternalFrequency(input.uiFrequency)) {
    return { frequency: null, handling: 'external' };
  }
  const frequency = String(input.uiFrequency ?? '').trim() || null;
  return { frequency, handling: 'office' };
}

/** Aggregate/read-model frequency for the dropdown (external is a UI token). */
export function mapIncomeTaxAdvanceStoredToUiFrequency(input: {
  frequency: string | null | undefined;
  handling: string | null | undefined;
}): string | null {
  if (isIncomeTaxAdvanceExternalHandling(input.handling)) {
    return INCOME_TAX_ADVANCE_UI_FREQUENCY_EXTERNAL;
  }
  const frequency = String(input.frequency ?? '').trim();
  return frequency || null;
}

export const INCOME_TAX_ADVANCE_EXTERNAL_TITLE_KEY =
  'clientOperations.incomeTaxAdvancesExternalHandling';

const OPERATIONAL_PERIOD_KEY_RE = /^[0-9]{4}-(0[1-9]|1[0-2])$/;

/**
 * ITA leftover identities: monthly `YYYY-MM` or range `YYYY-MM_YYYY-MM`.
 * Used to exclude the current effective period from office work without touching history.
 */
export function incomeTaxAdvanceObligationCoversOperationalPeriod(input: {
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

/** Keep filed/paid/not-relevant history. Incomplete current-period ITA may leave office work. */
export function incomeTaxAdvanceStatusPreservesFilingHistory(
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
