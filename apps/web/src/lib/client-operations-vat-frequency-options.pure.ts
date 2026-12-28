/**
 * רישום מע״מ frequency select — render-only choice from tax_tab catalogs.
 * טיפול חיצוני is an office-handling overlay, not legal vat_frequency.
 */

export type VatFrequencySelectOption = {
  value: string;
  label_he: string;
  label_key?: string;
};

const OPTION_MONTHLY: VatFrequencySelectOption = {
  value: 'monthly',
  label_he: 'חודשי',
  label_key: 'clientOperations.enums.frequency.monthly',
};
const OPTION_BI_MONTHLY: VatFrequencySelectOption = {
  value: 'bi_monthly',
  label_he: 'דו-חודשי',
  label_key: 'clientOperations.enums.frequency.biMonthly',
};
const OPTION_EXTERNAL: VatFrequencySelectOption = {
  value: 'external',
  label_he: 'טיפול חיצוני',
  label_key: 'clientOperations.taxes.frequency.external',
};
const OPTION_NOT_RELEVANT: VatFrequencySelectOption = {
  value: 'not_relevant',
  label_he: 'לא רלוונטי',
  label_key: 'clientOperations.enums.notRelevant',
};

function hasExternalOption(options?: readonly VatFrequencySelectOption[] | null): boolean {
  return Boolean(options?.some((option) => option.value === 'external'));
}

/**
 * Approved BUG-022 sets, chosen by modal vat_type from aggregate catalogs.
 * Fallback exists only when tax_tab omits catalogs — never invents cadence.
 */
export function resolveVatFrequencySelectOptions(input: {
  vatType: string | null | undefined;
  osekPatur: boolean;
  savedUiFrequency: string | null | undefined;
  fieldOptions?: readonly VatFrequencySelectOption[] | null;
  optionsByVatType?: Record<string, readonly VatFrequencySelectOption[] | undefined> | null;
}): VatFrequencySelectOption[] {
  if (input.osekPatur) {
    const patur = input.optionsByVatType?.patur;
    if (patur?.length) return [...patur];
    return [OPTION_NOT_RELEVANT];
  }
  const vatType = String(input.vatType ?? '').trim();
  const savedExternal = String(input.savedUiFrequency ?? '').trim() === 'external';
  if (savedExternal && vatType === 'yes' && input.fieldOptions?.length) {
    return [...input.fieldOptions];
  }
  const catalog = vatType ? input.optionsByVatType?.[vatType] : undefined;
  if (catalog?.length) return [...catalog];
  if (vatType === 'yes') {
    if (hasExternalOption(input.fieldOptions) && input.fieldOptions?.length) {
      return [...input.fieldOptions];
    }
    return [OPTION_MONTHLY, OPTION_BI_MONTHLY, OPTION_EXTERNAL];
  }
  if (input.fieldOptions?.length) return [...input.fieldOptions];
  return [OPTION_MONTHLY, OPTION_BI_MONTHLY, OPTION_NOT_RELEVANT];
}
