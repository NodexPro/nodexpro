/**
 * מע״מ טיפול חיצוני — office-responsibility overlay (ADDITIVE).
 *
 * UI dropdown token `external` is NOT a Country Pack legal cadence.
 * Legal vat_frequency stays monthly | bi_monthly | not_relevant.
 * Effective period = selected operational tab (A2), independent of calendar today.
 *
 * Does not change ITA/ITD handling, עוסק פטור, or Reporting Calendar due dates.
 */

export const VAT_HANDLING_OFFICE = 'office';
export const VAT_HANDLING_EXTERNAL = 'external';
export const VAT_UI_FREQUENCY_EXTERNAL = 'external';
export const VAT_EXTERNAL_TITLE_KEY = 'clientOperations.vatExternalHandling';

export type VatHandling = 'office' | 'external';

export type VatHandlingRevision = {
  effective_from_period_key: string;
  handling: VatHandling;
};

const OPERATIONAL_PERIOD_KEY_RE = /^[0-9]{4}-(0[1-9]|1[0-2])$/;
const BIMONTHLY_VAT_PERIOD_RE = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|1[0-2])$/;

const FILING_HISTORY_STATUSES = new Set([
  'reported',
  'reported_late',
  'reported_and_paid',
  'paid_on_time',
  'paid_late',
  'not_relevant',
]);

export function isOperationalPeriodKey(value: unknown): value is string {
  return typeof value === 'string' && OPERATIONAL_PERIOD_KEY_RE.test(value);
}

export function normalizeVatHandling(raw: string | null | undefined): VatHandling {
  return String(raw ?? '').trim() === VAT_HANDLING_EXTERNAL ? 'external' : 'office';
}

export function isVatExternalHandling(raw: string | null | undefined): boolean {
  return normalizeVatHandling(raw) === 'external';
}

export function isVatUiExternalFrequency(raw: string | null | undefined): boolean {
  return String(raw ?? '').trim() === VAT_UI_FREQUENCY_EXTERNAL;
}

export function isLegalVatCadence(raw: string | null | undefined): boolean {
  const v = String(raw ?? '').trim();
  return v === 'monthly' || v === 'bi_monthly';
}

/** Manual מע״מ=כן cannot choose לא רלוונטי. עוסק פטור auto is vat_type=patur, not yes. */
export function isForbiddenManualYesNotRelevant(input: {
  vat_type: string | null | undefined;
  vat_frequency: string | null | undefined;
}): boolean {
  return String(input.vat_type ?? '').trim() === 'yes' && String(input.vat_frequency ?? '').trim() === 'not_relevant';
}

/**
 * Handling-only map. Never writes vat_frequency.
 * Restore to office is allowed only with the already stored legal cadence.
 */
export function mapVatFrequencyUiToStored(input: {
  vatType: string | null | undefined;
  uiFrequency: string | null | undefined;
  previousFrequency: string | null | undefined;
}): { frequency: string | null; handling: VatHandling; writeFrequency: false } {
  const previous = String(input.previousFrequency ?? '').trim() || null;
  const vatType = String(input.vatType ?? '').trim();
  if (vatType === 'yes' && isVatUiExternalFrequency(input.uiFrequency)) {
    return { frequency: previous, handling: 'external', writeFrequency: false };
  }
  return { frequency: previous, handling: 'office', writeFrequency: false };
}

/** Cadence change while enabling/disabling טיפול חיצוני is a mixed operation — reject, do not ignore. */
export function isForbiddenHandlingCadenceChange(input: {
  uiFrequency: string | null | undefined;
  previousFrequency: string | null | undefined;
}): boolean {
  if (isVatUiExternalFrequency(input.uiFrequency)) return false;
  if (!isLegalVatCadence(input.uiFrequency)) return false;
  return String(input.previousFrequency ?? '').trim() !== String(input.uiFrequency ?? '').trim();
}

export function mapVatStoredToUiFrequency(input: {
  frequency: string | null | undefined;
  handling: string | null | undefined;
}): string | null {
  if (isVatExternalHandling(input.handling)) return VAT_UI_FREQUENCY_EXTERNAL;
  const frequency = String(input.frequency ?? '').trim();
  return frequency || null;
}

const VAT_FREQUENCY_OPTION_MONTHLY = {
  value: 'monthly',
  label_he: 'חודשי',
  label_key: 'clientOperations.enums.frequency.monthly',
};
const VAT_FREQUENCY_OPTION_BI_MONTHLY = {
  value: 'bi_monthly',
  label_he: 'דו-חודשי',
  label_key: 'clientOperations.enums.frequency.biMonthly',
};
const VAT_FREQUENCY_OPTION_EXTERNAL = {
  value: 'external',
  label_he: 'טיפול חיצוני',
  label_key: 'clientOperations.taxes.frequency.external',
};
const VAT_FREQUENCY_OPTION_NOT_RELEVANT = {
  value: 'not_relevant',
  label_he: 'לא רלוונטי',
  label_key: 'clientOperations.enums.notRelevant',
};

export function vatFrequencyOptionsForVatType(input: {
  vat_type: string | null | undefined;
  osek_patur: boolean;
  handling?: string | null;
  legal_frequency?: string | null;
}): Array<{ value: string; label_he: string; label_key: string }> {
  if (input.osek_patur) {
    return [VAT_FREQUENCY_OPTION_NOT_RELEVANT];
  }
  const vatType = String(input.vat_type ?? '').trim();
  if (vatType === 'yes' && isVatExternalHandling(input.handling)) {
    const legal = String(input.legal_frequency ?? '').trim();
    const restore =
      legal === 'monthly'
        ? [VAT_FREQUENCY_OPTION_MONTHLY]
        : legal === 'bi_monthly'
          ? [VAT_FREQUENCY_OPTION_BI_MONTHLY]
          : [];
    return [...restore, VAT_FREQUENCY_OPTION_EXTERNAL];
  }
  if (vatType === 'yes') {
    return [VAT_FREQUENCY_OPTION_MONTHLY, VAT_FREQUENCY_OPTION_BI_MONTHLY, VAT_FREQUENCY_OPTION_EXTERNAL];
  }
  return [VAT_FREQUENCY_OPTION_MONTHLY, VAT_FREQUENCY_OPTION_BI_MONTHLY, VAT_FREQUENCY_OPTION_NOT_RELEVANT];
}

/** Catalogs for the רישום מע״מ modal — UI picks by draft vat_type, no frontend rule. */
export function vatFrequencyOptionsByVatType(input: { osek_patur: boolean }): Record<
  string,
  Array<{ value: string; label_he: string; label_key: string }>
> {
  return {
    yes: vatFrequencyOptionsForVatType({ vat_type: 'yes', osek_patur: input.osek_patur }),
    no: vatFrequencyOptionsForVatType({ vat_type: 'no', osek_patur: input.osek_patur }),
    patur: vatFrequencyOptionsForVatType({ vat_type: 'patur', osek_patur: input.osek_patur }),
  };
}

/** Latest revision with effective_from <= period, else office. No revisions → office (production). */
export function resolveVatHandlingForPeriod(input: {
  periodKey: string;
  revisions: readonly VatHandlingRevision[];
}): VatHandling {
  const period = String(input.periodKey ?? '').trim();
  if (!isOperationalPeriodKey(period)) return 'office';
  let best: VatHandlingRevision | null = null;
  for (const row of input.revisions) {
    const from = String(row.effective_from_period_key ?? '').trim();
    if (!isOperationalPeriodKey(from) || from > period) continue;
    if (!best || from > best.effective_from_period_key) best = row;
  }
  return best ? normalizeVatHandling(best.handling) : 'office';
}

export function nextVatHandlingRevisionFrom(
  revisions: readonly VatHandlingRevision[],
  selected: string,
): string | null {
  const later = revisions
    .map((row) => String(row.effective_from_period_key ?? '').trim())
    .filter((key) => isOperationalPeriodKey(key) && key > selected)
    .sort();
  return later[0] ?? null;
}

/** Inclusive start, exclusive next revision. */
export function vatDueTabInHandlingWindow(input: {
  dueTab: string;
  selected: string;
  nextFrom: string | null;
}): boolean {
  const due = String(input.dueTab ?? '').trim();
  const selected = String(input.selected ?? '').trim();
  if (!isOperationalPeriodKey(due) || !isOperationalPeriodKey(selected)) return false;
  if (due < selected) return false;
  const nextFrom = input.nextFrom ? String(input.nextFrom).trim() : '';
  if (isOperationalPeriodKey(nextFrom) && due >= nextFrom) return false;
  return true;
}

/**
 * W2: due operational tab of a vat_report identity.
 * Monthly YYYY-MM → that tab. Bimonthly YYYY-MM-MM → even end month (does not split the pair).
 */
export function vatReportDueOperationalPeriodKey(identityPeriodKey: string | null | undefined): string | null {
  const period = String(identityPeriodKey ?? '').trim();
  if (isOperationalPeriodKey(period)) return period;
  const bi = BIMONTHLY_VAT_PERIOD_RE.exec(period);
  if (!bi) return null;
  return `${bi[1]}-${bi[3]}`;
}

export function vatStatusPreservesFilingHistory(status: string | null | undefined): boolean {
  return FILING_HISTORY_STATUSES.has(String(status ?? '').trim());
}

export function isoDateOnlyOrNull(value: unknown): string | null {
  if (value == null) return null;
  const s = String(value).trim();
  const day = s.length >= 10 ? s.slice(0, 10) : s;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  return day;
}

export function shouldSkipVatOfficeWorkForHandling(input: {
  periodKey: string;
  revisions: readonly VatHandlingRevision[];
}): boolean {
  return resolveVatHandlingForPeriod(input) === 'external';
}

/** Handling-only RPC when selecting טיפול חיצוני or restoring office from it. */
export function vatRegistrationNeedsHandlingRpc(input: {
  vatType: string | null | undefined;
  uiFrequency: string | null | undefined;
  selectedPeriodKey: string | null | undefined;
  currentHandling: VatHandling;
}): boolean {
  if (String(input.vatType ?? '').trim() !== 'yes') return false;
  if (!input.selectedPeriodKey) return isVatUiExternalFrequency(input.uiFrequency);
  if (isVatUiExternalFrequency(input.uiFrequency)) return true;
  if (isLegalVatCadence(input.uiFrequency) && input.currentHandling === 'external') return true;
  return false;
}
