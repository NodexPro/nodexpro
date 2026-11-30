/**
 * Core /clients list presentation — ready-to-render labels from stored profile values.
 * Does not infer type from tax_id, display_name, or client_type.
 * Stored operational-profile tokens stay Hebrew legal values; only the display label is localized.
 */

export type ClientsListLocale = 'en' | 'he';

export const CORE_CLIENTS_BUSINESS_TYPE_UNSET_DISPLAY_HE = 'לא הוגדר';
export const CORE_CLIENTS_BUSINESS_TYPE_UNSET_DISPLAY_EN = 'Not specified';

/**
 * Official stored operational-profile tokens (same keys as
 * clientOperations.businessType.osekPatur / osekMurshe / partnership / company / corporation / other).
 * Display only — stored Hebrew legal values are never rewritten.
 */
const BUSINESS_TYPE_DISPLAY: Record<ClientsListLocale, Record<string, string>> = {
  he: {
    'עוסק פטור': 'עוסק פטור',
    'עוסק מורשה': 'עוסק מורשה',
    שותפות: 'שותפות',
    חברה: 'חברה',
    תאגיד: 'תאגיד',
    אחר: 'אחר',
  },
  en: {
    'עוסק פטור': 'VAT-exempt sole proprietor',
    'עוסק מורשה': 'VAT-registered sole proprietor',
    שותפות: 'Partnership',
    חברה: 'Company',
    תאגיד: 'Corporation',
    אחר: 'Other',
  },
};

export function parseClientsListLocale(raw: string | null | undefined): ClientsListLocale {
  const value = String(raw ?? '')
    .trim()
    .toLowerCase();
  return value === 'he' || value.startsWith('he-') ? 'he' : 'en';
}

/** Display the saved operational-profile business type, or unset when empty. */
export function formatCoreClientsListBusinessTypeDisplay(
  raw: string | null | undefined,
  locale: ClientsListLocale = 'he',
): string {
  const value = String(raw ?? '')
    .replace(/\u00a0/g, ' ')
    .trim();
  if (!value || value === '—' || value === '-') {
    return locale === 'en'
      ? CORE_CLIENTS_BUSINESS_TYPE_UNSET_DISPLAY_EN
      : CORE_CLIENTS_BUSINESS_TYPE_UNSET_DISPLAY_HE;
  }
  return BUSINESS_TYPE_DISPLAY[locale][value] ?? value;
}

/** Ready-to-render select options for the office client editor. Empty = unset / fill later. */
export function coreClientsBusinessTypeOptions(
  locale: ClientsListLocale,
): Array<{ value: string; label: string }> {
  const values = Object.keys(BUSINESS_TYPE_DISPLAY.he);
  return [
    {
      value: '',
      label:
        locale === 'en'
          ? CORE_CLIENTS_BUSINESS_TYPE_UNSET_DISPLAY_EN
          : CORE_CLIENTS_BUSINESS_TYPE_UNSET_DISPLAY_HE,
    },
    ...values.map((value) => ({
      value,
      label: formatCoreClientsListBusinessTypeDisplay(value, locale),
    })),
  ];
}

/** @deprecated Use formatCoreClientsListBusinessTypeDisplay(raw, 'he'). */
export function formatCoreClientsListBusinessTypeDisplayHe(
  raw: string | null | undefined,
): string {
  return formatCoreClientsListBusinessTypeDisplay(raw, 'he');
}
