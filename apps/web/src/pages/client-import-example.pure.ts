/**
 * Presentation-only Excel example for /clients. Not import truth.
 * Labels come from existing i18n; values match the backend example row.
 */

export const CLIENT_IMPORT_EXAMPLE_FIELDS = ['name', 'tax_id', 'business_type', 'email', 'phone'] as const;

export type ClientImportExampleField = (typeof CLIENT_IMPORT_EXAMPLE_FIELDS)[number];

export const CLIENT_IMPORT_EXAMPLE_DEMO = {
  name: 'Joe Cohen',
  tax_id: '515123453',
  business_type_he: 'חברה',
  business_type_en: 'Company',
  email: 'joe@example.com',
  phone: '0501234567',
} as const;

export function clientImportExampleFilename(locale: string): string {
  return locale === 'he' ? 'NodexPro_Clients_Example_HE.xlsx' : 'NodexPro_Clients_Example_EN.xlsx';
}

export function clientImportExamplePresentation(
  locale: string,
  labelFor: (field: ClientImportExampleField) => string,
): {
  locale: 'he' | 'en';
  rtl: boolean;
  filename: string;
  columns: Array<{ field: ClientImportExampleField; label: string; value: string }>;
} {
  const lang = locale === 'he' ? 'he' : 'en';
  const demo = CLIENT_IMPORT_EXAMPLE_DEMO;
  const values: Record<ClientImportExampleField, string> = {
    name: demo.name,
    tax_id: demo.tax_id,
    business_type: lang === 'he' ? demo.business_type_he : demo.business_type_en,
    email: demo.email,
    phone: demo.phone,
  };
  return {
    locale: lang,
    rtl: lang === 'he',
    filename: clientImportExampleFilename(lang),
    columns: CLIENT_IMPORT_EXAMPLE_FIELDS.map((field) => ({
      field,
      label: labelFor(field),
      value: values[field],
    })),
  };
}
