/**
 * מקדמות מס הכנסה tri-state: בחר / כן / לא.
 *
 * client_tax_settings.income_tax_advance_enabled is boolean NOT NULL default false.
 * false is shared by בחר (unset) and לא (explicit no). The discriminator is
 * client_operational_profiles.income_tax_advance_status === 'לא'.
 *
 * Do not treat false, null, or undefined as the same selection.
 */

import { isIncomeTaxAdvanceExternalHandling } from './client-operations-income-tax-advance-handling.pure.js';

export type IncomeTaxAdvanceUiSelection = 'choose' | 'yes' | 'no';

export function deriveIncomeTaxAdvanceUiSelection(input: {
  income_tax_advance_enabled: boolean | null | undefined;
  profileAdvanceStatus: string | null | undefined;
}): IncomeTaxAdvanceUiSelection {
  if (input.income_tax_advance_enabled === true) return 'yes';
  if (String(input.profileAdvanceStatus ?? '').trim() === 'לא') return 'no';
  return 'choose';
}

export function resolveIncomeTaxAdvanceStatusToProfile(input: {
  income_tax_advance_enabled: boolean | null | undefined;
  income_tax_advance_percent: number | null | undefined;
  income_tax_advance_frequency: string | null | undefined;
  income_tax_advance_handling?: string | null;
  selectionInBody: IncomeTaxAdvanceUiSelection | undefined;
}): string | null | undefined {
  if (input.income_tax_advance_enabled === true) {
    if (isIncomeTaxAdvanceExternalHandling(input.income_tax_advance_handling)) {
      if (input.income_tax_advance_percent != null) return 'כן';
      return undefined;
    }
    if (input.income_tax_advance_percent != null && input.income_tax_advance_frequency) {
      return 'כן';
    }
    return undefined;
  }
  if (input.selectionInBody === 'no') return 'לא';
  if (input.selectionInBody === 'choose') return null;
  return undefined;
}

/** Identity of tax-settings obligation fields does not include the לא/בחר discriminator. */
export function incomeTaxAdvanceSelectionChangesObligationIdentity(input: {
  previousEnabled: boolean | null | undefined;
  nextEnabled: boolean | null | undefined;
}): boolean {
  return Boolean(input.previousEnabled) !== Boolean(input.nextEnabled);
}
