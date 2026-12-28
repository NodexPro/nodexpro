/**
 * Unified office-responsibility for טיפול חיצוני (Client Operations).
 *
 * One backend result for KPI, previous_periods, row tone, tasks, and reminders.
 * טיפול חיצוני in effect for a family in a work period means the office is not
 * responsible for that obligation: not filed, not paid, and not legally absent.
 * Cadence and legal due dates stay on Country Pack / Reporting Calendar.
 * Filing history and financial data stay unchanged.
 * Live handling is not applied to months before the current open work period.
 */

import { isIncomeTaxDeductionsExternalHandling } from './client-operations-income-tax-deductions-handling.pure.js';
import { resolveIncomeTaxAdvancePeriodHandling } from './client-operations-operational-period.pure.js';
import {
  shouldSkipVatOfficeWorkForHandling,
  type VatHandlingRevision,
} from './client-operations-vat-handling.pure.js';

export const CLIENT_OPERATIONS_MANDATORY_REPORTING_FAMILIES = [
  'vat',
  'income_tax_advance',
  'income_tax_deductions',
  'national_insurance_deductions',
] as const;

export type ClientOperationsMandatoryReportingFamily =
  (typeof CLIENT_OPERATIONS_MANDATORY_REPORTING_FAMILIES)[number];

export function officeResponsibleForReportingFamilyInPeriod(input: {
  family: ClientOperationsMandatoryReportingFamily;
  periodKey: string;
  openPeriodKey: string;
  vatRevisions?: readonly VatHandlingRevision[];
  incomeTaxAdvance?: {
    liveHandling?: string | null;
    snapshotApplicable?: boolean | null;
    configured: boolean;
    frequencyDue: boolean;
  };
  incomeTaxDeductionsLiveHandling?: string | null;
}): boolean {
  switch (input.family) {
    case 'vat':
      return !shouldSkipVatOfficeWorkForHandling({
        periodKey: input.periodKey,
        revisions: input.vatRevisions ?? [],
      });
    case 'income_tax_advance': {
      const ita = input.incomeTaxAdvance;
      if (!ita) return true;
      return (
        resolveIncomeTaxAdvancePeriodHandling({
          periodKey: input.periodKey,
          openPeriodKey: input.openPeriodKey,
          liveHandling: ita.liveHandling,
          snapshotApplicable: ita.snapshotApplicable,
          configured: ita.configured,
          frequencyDue: ita.frequencyDue,
        }) !== 'external'
      );
    }
    case 'income_tax_deductions':
      if (input.periodKey < input.openPeriodKey) return true;
      return !isIncomeTaxDeductionsExternalHandling(input.incomeTaxDeductionsLiveHandling);
    case 'national_insurance_deductions':
      return true;
    default:
      return true;
  }
}
