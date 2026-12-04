import {
  formatFilingDueDateDisplay,
  isFilingDueDateAfterReportingPeriodEnd,
  isVatReportingPeriodApplicable,
  parseReportingPeriodKey,
  resolveVatObligationKeyFromClientTaxSettings,
} from '../country-pack/reporting-calendar.pure.js';
import {
  QUICK_PROFILE_EMPTY_DISPLAY,
  resolveVatOperationalCalendarLookupPeriodKey,
} from './client-operations-client-quick-profile.pure.js';

/** Period identity for VAT on a selected registry month (monthly any month; bi-monthly pair start). */
export function vatPeriodIdentityForSelectedPeriod(
  vatFrequency: string | null | undefined,
  selectedPeriodKey: string,
): string | null {
  const frequency = String(vatFrequency ?? '')
    .trim()
    .toLowerCase();
  const parsed = parseReportingPeriodKey(selectedPeriodKey);
  if (!parsed) return null;
  if (frequency === 'monthly') return selectedPeriodKey;
  if (frequency === 'bi_monthly') {
    if (parsed.month % 2 === 1) return selectedPeriodKey;
    const startMonth = parsed.month - 1;
    if (startMonth < 1) return `${parsed.year - 1}-11`;
    return `${parsed.year}-${String(startMonth).padStart(2, '0')}`;
  }
  return null;
}

/** Pair-end months needed so dashboard Country Pack lookups cover VAT due display. */
export function expandVatCalendarLookupPeriodKeys(periodKeys: readonly string[]): string[] {
  const out = new Set<string>();
  for (const key of periodKeys) {
    const trimmed = String(key ?? '').trim();
    if (!trimmed) continue;
    out.add(trimmed);
    const parsed = parseReportingPeriodKey(trimmed);
    if (parsed && parsed.month % 2 === 1) {
      const endMonth = parsed.month === 12 ? 1 : parsed.month + 1;
      const endYear = parsed.month === 12 ? parsed.year + 1 : parsed.year;
      out.add(`${endYear}-${String(endMonth).padStart(2, '0')}`);
    }
  }
  return [...out].sort();
}

export function vatDueDisplayHeFromCalendarDueMap(input: {
  selectedPeriodKey: string;
  vat_type: string | null | undefined;
  vat_due_type: string | null | undefined;
  vat_frequency: string | null | undefined;
  calendarDueByKey: ReadonlyMap<string, string>;
}): string {
  const empty = QUICK_PROFILE_EMPTY_DISPLAY;
  const identity = vatPeriodIdentityForSelectedPeriod(input.vat_frequency, input.selectedPeriodKey);
  const obligationKey = resolveVatObligationKeyFromClientTaxSettings({
    vat_type: input.vat_type,
    vat_due_type: input.vat_due_type,
  });
  if (!identity || !obligationKey) return empty;
  if (
    !isVatReportingPeriodApplicable({
      vat_frequency: input.vat_frequency,
      reporting_period_key: identity,
    })
  ) {
    return empty;
  }
  const lookupKey = resolveVatOperationalCalendarLookupPeriodKey({
    vat_frequency: input.vat_frequency,
    period_identity_key: identity,
  });
  if (!lookupKey) return empty;
  const iso = input.calendarDueByKey.get(`${obligationKey}::${lookupKey}`) ?? '';
  if (!iso) return empty;
  if (!isFilingDueDateAfterReportingPeriodEnd(iso, lookupKey)) return empty;
  return formatFilingDueDateDisplay(iso) ?? empty;
}
