/**
 * Client Operations — operational period foundation (Phase 1).
 *
 * Owner: CLIENT OPERATIONS.
 * operational_period_key format: YYYY-MM (Asia/Jerusalem workspace month).
 *
 * Distinct from Country Pack reporting_period_key and Work Engine periods.
 * Product VAT bi-monthly operational months are EVEN (02/04/06/08/10/12).
 * Country Pack bi-monthly identity remains odd-start and is not changed here.
 */

import { businessMonthKey, businessPreviousMonthKey } from '../../shared/business-time.js';
import { canonicalVatFromBusinessType } from './vat-divuach.js';
import {
  INCOME_TAX_DEDUCTIONS_EXTERNAL_TITLE_KEY,
  isIncomeTaxDeductionsExternalHandling,
} from './client-operations-income-tax-deductions-handling.pure.js';
import {
  INCOME_TAX_ADVANCE_EXTERNAL_TITLE_KEY,
  isIncomeTaxAdvanceExternalHandling,
} from './client-operations-income-tax-advance-handling.pure.js';
import {
  VAT_EXTERNAL_TITLE_KEY,
  isVatExternalHandling,
} from './client-operations-vat-handling.pure.js';

export const OPERATIONAL_PERIOD_KEY_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

export type OperationalPeriodParts = { year: number; month: number };

export type OperationalStreamApplicability = {
  vat_applicable: boolean;
  payroll_applicable: boolean;
  income_tax_advance_applicable: boolean;
  income_tax_deductions_applicable: boolean;
  national_insurance_applicable: boolean;
  national_insurance_deductions_applicable: boolean;
};

export type OperationalPeriodApplicabilityResult = OperationalStreamApplicability & {
  row_visible: boolean;
};

export type OperationalCellState<T> =
  | { applicable: false; completed: null; value: null }
  | { applicable: true; completed: boolean; value: T };

/**
 * Obligation checkbox cell — configured ≠ due.
 * - not configured → dash (configured=false)
 * - configured + not due → disabled square (configured=true, due=false, applicable=false)
 * - configured + due → enabled square (applicable=true)
 */
export type ObligationCheckboxCell = {
  configured: boolean;
  due: boolean;
  /** Interactive this period (= configured && due). */
  applicable: boolean;
  editable: boolean;
  completed: boolean | null;
  value: boolean | null;
  handling?: 'office' | 'external';
  title_key?: string | null;
};

export function buildObligationCheckboxCell(input: {
  configured: boolean;
  due: boolean;
  completed: boolean | null | undefined;
}): ObligationCheckboxCell {
  if (!input.configured) {
    return {
      configured: false,
      due: false,
      applicable: false,
      editable: false,
      completed: null,
      value: null,
    };
  }
  if (!input.due) {
    const done = Boolean(input.completed);
    return {
      configured: true,
      due: false,
      applicable: false,
      editable: done,
      completed: done ? true : null,
      value: done ? true : null,
    };
  }
  const done = Boolean(input.completed);
  return {
    configured: true,
    due: true,
    applicable: true,
    editable: true,
    completed: done,
    value: done,
  };
}

/**
 * SET requires a due obligation (same semantics as the registry square).
 * UNSET of an operational flag is allowed in the same period so an erroneous
 * mark can be cleared. Irreversible actions (NI 126 cycle) are not this helper.
 */
export function decideMaterialMarkCommandEligibility(input: {
  intendedValue: boolean;
  obligationDue: boolean;
}): 'allow' | 'reject_not_applicable' {
  if (input.intendedValue === false) return 'allow';
  return input.obligationDue ? 'allow' : 'reject_not_applicable';
}

/** VAT obligation configured (independent of whether this month is a filing month). */
export function resolveVatObligationConfigured(input: {
  vat_type: string | null | undefined;
  vat_frequency: string | null | undefined;
}): boolean {
  const vatType = norm(input.vat_type);
  const frequency = vatFrequencyToken(input.vat_frequency);
  if (!vatType && !frequency) return false;
  if (vatType === 'no' || vatType === 'not_relevant') return false;
  if (frequency === 'not_relevant' && vatType !== 'patur') return false;
  if (vatType === 'patur') return true;
  if (frequency === 'monthly' || frequency === 'bi_monthly') return true;
  // Explicit positive vat_type without frequency still counts as configured.
  if (vatType === 'yes' || vatType === 'multiple' || vatType === 'mixed') return true;
  return Boolean(vatType);
}

/** Income-tax advances configured (enabled flag). */
export function resolveIncomeTaxAdvanceConfigured(
  enabled: boolean | null | undefined,
): boolean {
  return enabled === true;
}

/** Payroll/שכר configured when canonical deductions file(s) exist. */
export function resolvePayrollObligationConfigured(input: {
  income_tax_deductions_file_number?: string | null | undefined;
  national_insurance_deductions_file_number?: string | null | undefined;
}): boolean {
  return resolvePayrollApplicabilityFromDeductionsFiles({
    income_tax_deductions_file_number: input.income_tax_deductions_file_number ?? null,
    national_insurance_deductions_file_number:
      input.national_insurance_deductions_file_number ?? null,
  });
}

export type OperationalPeriodSnapshotInputs = {
  vat_type: string | null;
  vat_frequency: string | null;
  payroll_flag: boolean | null;
  income_tax_advance_enabled: boolean | null;
  income_tax_advance_frequency: string | null;
  income_tax_advance_handling?: string | null;
  income_tax_deductions_enabled: boolean | null;
  /** Canonical מיסים file number — first gate for מ״ה ניכויים (not persisted on snapshot). */
  income_tax_deductions_file_number: string | null;
  income_tax_deductions_frequency: string | null;
  income_tax_deductions_handling?: string | null;
  national_insurance_type: string | null;
  national_insurance_monthly_amount: number | null;
  national_insurance_deductions_file_number: string | null;
};

export function isOperationalPeriodKey(value: unknown): value is string {
  return typeof value === 'string' && OPERATIONAL_PERIOD_KEY_RE.test(value);
}

export function parseOperationalPeriodKey(value: string): OperationalPeriodParts | null {
  if (!isOperationalPeriodKey(value)) return null;
  return {
    year: Number(value.slice(0, 4)),
    month: Number(value.slice(5, 7)),
  };
}

export function formatOperationalPeriodKey(parts: OperationalPeriodParts): string {
  return `${parts.year}-${String(parts.month).padStart(2, '0')}`;
}

/**
 * Default Client Operations workspace period = previous completed Asia/Jerusalem month.
 *
 * Distinct from calendar "today" month. Example: on 2026-09-21 Jerusalem -> 2026-08.
 * Explicit operational_period_key requests are unaffected (may still open 2026-09).
 * Reuses shared businessPreviousMonthKey (payroll/NI alignment helper) -- no new calendar math.
 */
export function resolveDefaultOperationalPeriodKey(now: Date = new Date()): string {
  return businessPreviousMonthKey(now);
}

/**
 * Current/open Client Operations workspace period = backend default period only.
 * Historical selected periods must not reconcile when current tax settings change.
 */
export function isCurrentOpenOperationalPeriodKey(
  periodKey: string,
  now: Date = new Date(),
): boolean {
  if (!isOperationalPeriodKey(periodKey)) return false;
  return periodKey === resolveDefaultOperationalPeriodKey(now);
}

/**
 * Tax-save snapshot rebuild grain: the effective period and every later opened
 * or already-captured month. Historical months (before the open tab, or before
 * the selected effective tab) are never rewritten.
 */
export function periodKeysToReconcileOnTaxSave(input: {
  effectivePeriodKey: string;
  openPeriodKey: string;
  existingSnapshotPeriodKeys?: readonly string[];
  openedPeriodKeys?: readonly string[];
}): string[] {
  const effective = input.effectivePeriodKey;
  const open = input.openPeriodKey;
  if (!isOperationalPeriodKey(effective) || !isOperationalPeriodKey(open)) return [];
  if (effective < open) return [];
  const keys = new Set<string>([effective]);
  for (const key of [
    ...(input.existingSnapshotPeriodKeys ?? []),
    ...(input.openedPeriodKeys ?? []),
  ]) {
    if (isOperationalPeriodKey(key) && key >= effective) keys.add(key);
  }
  return [...keys].sort();
}

function norm(value: string | null | undefined): string {
  return String(value ?? '')
    .trim()
    .toLowerCase();
}

function vatFrequencyToken(value: string | null | undefined): string {
  const raw = String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[־–—]/g, '-')
    .replace(/\s+/g, ' ');
  if (raw === 'monthly' || raw === 'חודשי') return 'monthly';
  if (
    raw === 'bi_monthly' ||
    raw === 'bimonthly' ||
    raw === 'bi-monthly' ||
    raw === 'דו חודשי' ||
    raw === 'דו-חודשי'
  ) {
    return 'bi_monthly';
  }
  return raw;
}

/** VAT חודשי → every operational month. */
export function isVatMonthlyApplicableForOperationalPeriod(_periodKey: string): boolean {
  return true;
}

/** VAT דו-חודשי → operational months 02/04/06/08/10/12 only (product rule). */
export function isVatBiMonthlyApplicableForOperationalPeriod(periodKey: string): boolean {
  const parts = parseOperationalPeriodKey(periodKey);
  if (!parts) return false;
  return parts.month % 2 === 0;
}

/**
 * הצהרת עוסק פטור tax year for the selected operational tab.
 * December Y → year Y. January–November of Y+1 → year Y (one declaration, not two).
 * Not a periodic VAT report. Legal due dates stay in Country Pack (unknown → never overdue).
 */
export function osekPaturDeclarationTaxYear(periodKey: string): number | null {
  const parts = parseOperationalPeriodKey(periodKey);
  if (!parts) return null;
  if (parts.month === 12) return parts.year;
  return parts.year - 1;
}

/**
 * Periodic VAT snapshot due for עוסק פטור: only December and the following January.
 * Later months keep an unfiled declaration only when a stored obligation fact exists.
 */
export function isVatPaturApplicableForOperationalPeriod(periodKey: string): boolean {
  const parts = parseOperationalPeriodKey(periodKey);
  if (!parts) return false;
  return parts.month === 12 || parts.month === 1;
}

/**
 * Invent the annual square without a stored row only on the origin window:
 * December Y and January Y+1. October/November must not invent last year's declaration.
 * Unfiled persistence after January requires a real obligation fact.
 */
export function exemptDeclarationInventWithoutFact(periodKey: string): boolean {
  return isVatPaturApplicableForOperationalPeriod(periodKey);
}

export function resolveVatApplicabilityForOperationalPeriod(input: {
  vat_type: string | null | undefined;
  vat_frequency: string | null | undefined;
  operational_period_key: string;
}): boolean {
  const vatType = norm(input.vat_type);
  const frequency = vatFrequencyToken(input.vat_frequency);
  if (vatType === 'patur') {
    return isVatPaturApplicableForOperationalPeriod(input.operational_period_key);
  }
  if (vatType === 'no' || vatType === 'not_relevant' || frequency === 'not_relevant') {
    return false;
  }
  if (frequency === 'monthly') {
    return isVatMonthlyApplicableForOperationalPeriod(input.operational_period_key);
  }
  if (frequency === 'bi_monthly') {
    return isVatBiMonthlyApplicableForOperationalPeriod(input.operational_period_key);
  }
  // Fail-closed: unknown VAT frequency/type → not applicable.
  return false;
}

/**
 * Income-tax ADVANCES frequency for an operational tab (מע״מ and מקדמות share cadence).
 *
 * Canonical CO reporting-period tabs — NOT Country Pack pair-start identity,
 * NOT the calendar month of filing, NOT created_at / updated_at / save tab:
 * - monthly → every operational tab
 * - bi_monthly → even tabs only (02/04/06/08/10/12), same helper as מע״מ
 * - semi_annual → January and July (unchanged)
 *
 * `isIncomeTaxDeductionsFrequencyApplicableForOperationalPeriod` is a separate
 * chain for ניכויים and must not be rewritten from this helper.
 */
export function isIncomeTaxFrequencyApplicableForOperationalPeriod(
  frequency: string | null | undefined,
  periodKey: string,
): boolean {
  const parts = parseOperationalPeriodKey(periodKey);
  if (!parts) return false;
  const freq = norm(frequency);
  if (!freq || freq === 'monthly') return true;
  if (freq === 'bi_monthly') {
    return isVatBiMonthlyApplicableForOperationalPeriod(periodKey);
  }
  if (freq === 'semi_annual') {
    return parts.month === 1 || parts.month === 7;
  }
  return false;
}

/**
 * Income-tax advance identity is the selected operational month (YYYY-MM).
 * Frequency only gates whether that month is a filing month — not VAT pair keys.
 */
export function incomeTaxAdvanceFilingPeriodIdentity(input: {
  enabled: boolean | null | undefined;
  frequency: string | null | undefined;
  handling?: string | null | undefined;
  operational_period_key: string;
}): { period_key: string } | null {
  if (input.enabled !== true) return null;
  if (isIncomeTaxAdvanceExternalHandling(input.handling)) return null;
  if (
    !isIncomeTaxFrequencyApplicableForOperationalPeriod(
      input.frequency,
      input.operational_period_key,
    )
  ) {
    return null;
  }
  return { period_key: input.operational_period_key };
}

/**
 * Income-tax DEDUCTIONS frequency for Client Operations registry/workspace months.
 *
 * Distinct from advances (`isIncomeTaxFrequencyApplicableForOperationalPeriod`).
 * Do not copy מקדמות/מע״מ legal due-date rules here. Canonical CO reporting-period
 * tabs — not the calendar month of filing, not created_at / card save date:
 * - monthly → every operational tab
 * - bi_monthly → even tabs only (02/04/06/08/10/12), same helper as מע״מ
 * - semi_annual → tab 06 = January–June, tab 12 = July–December
 *
 * Frequency alone never activates the cell: callers must also gate on canonical
 * `income_tax_deductions_file_number` (see `resolveIncomeTaxDeductionsApplicability`).
 */
export function isIncomeTaxDeductionsFrequencyApplicableForOperationalPeriod(
  frequency: string | null | undefined,
  periodKey: string,
): boolean {
  const parts = parseOperationalPeriodKey(periodKey);
  if (!parts) return false;
  const freq = norm(frequency);
  if (!freq) return false;
  if (freq === 'monthly') return true;
  if (freq === 'bi_monthly') {
    return isVatBiMonthlyApplicableForOperationalPeriod(periodKey);
  }
  if (freq === 'semi_annual') {
    return parts.month === 6 || parts.month === 12;
  }
  return false;
}

/** First gate: canonical מיסים תיק ניכויים must be present. */
export function resolveIncomeTaxDeductionsFileNumberPresent(
  fileNumber: string | null | undefined,
): boolean {
  return Boolean(String(fileNumber ?? '').trim());
}

/**
 * מ״ה ניכויים applicability = file number present + frequency matches period.
 * `enabled` alone is insufficient (no invented file / no orphan frequency).
 */
export function resolveIncomeTaxDeductionsApplicability(input: {
  file_number: string | null | undefined;
  frequency: string | null | undefined;
  operational_period_key: string;
  handling?: string | null | undefined;
}): boolean {
  if (isIncomeTaxDeductionsExternalHandling(input.handling)) return false;
  if (!resolveIncomeTaxDeductionsFileNumberPresent(input.file_number)) return false;
  return isIncomeTaxDeductionsFrequencyApplicableForOperationalPeriod(
    input.frequency,
    input.operational_period_key,
  );
}

/**
 * CO-176 historical repair formula — frozen snapshot fields ONLY.
 *
 * Snapshot rows do not store `income_tax_deductions_file_number`. Capture-time
 * configuration evidence is `income_tax_deductions_enabled` (+ frequency).
 * Pre-9b1c4104 snapshots used `enabled && odd-month cadence` for bi_monthly;
 * this helper mirrors migration 176's corrected even-month (VAT) cadence and
 * the one-shot semi_annual months ('01','06'). Live operational tabs use
 * June + December via `isIncomeTaxDeductionsFrequencyApplicableForOperationalPeriod`.
 *
 * NOT used by registry runtime. Historical reads remain
 * `Boolean(snapshot.income_tax_deductions_applicable)` after the one-shot repair.
 */
export function resolveIncomeTaxDeductionsApplicableFromFrozenSnapshot(input: {
  income_tax_deductions_enabled: boolean | null | undefined;
  income_tax_deductions_frequency: string | null | undefined;
  operational_period_key: string;
}): boolean {
  if (input.income_tax_deductions_enabled !== true) return false;
  const parts = parseOperationalPeriodKey(input.operational_period_key);
  if (!parts) return false;
  const freq = norm(input.income_tax_deductions_frequency);
  if (!freq) return false;
  if (freq === 'monthly') return true;
  if (freq === 'bi_monthly') {
    return isVatBiMonthlyApplicableForOperationalPeriod(input.operational_period_key);
  }
  if (freq === 'semi_annual') {
    return parts.month === 1 || parts.month === 6;
  }
  return false;
}

/**
 * @deprecated Prefer `resolvePayrollApplicabilityFromDeductionsFiles`.
 * Legacy profile payroll_flag is no longer the Client Operations registry source of truth.
 */
export function resolvePayrollApplicabilityForOperationalPeriod(
  payrollFlag: boolean | null | undefined,
): boolean {
  return payrollFlag === true;
}

/**
 * Canonical CO payroll / שכר presence:
 * has_payroll = IT deductions file present OR NI deductions file present.
 * When present, payroll is applicable every operational month.
 */
export function resolvePayrollApplicabilityFromDeductionsFiles(input: {
  income_tax_deductions_file_number: string | null | undefined;
  national_insurance_deductions_file_number: string | null | undefined;
}): boolean {
  return (
    resolveIncomeTaxDeductionsFileNumberPresent(input.income_tax_deductions_file_number) ||
    resolveNationalInsuranceDeductionsApplicability(input.national_insurance_deductions_file_number)
  );
}

/**
 * Historical שכר from frozen snapshot evidence only — never today's live file numbers.
 *
 * Snapshot stores `payroll_applicable` plus capture-time evidence:
 * - `national_insurance_deductions_file_number` (canonical NI file)
 * - `income_tax_deductions_enabled` (IT file number is NOT persisted on snapshot;
 *   enabled===true is the frozen proxy that IT deductions were configured at capture)
 *
 * If payroll_applicable was incorrectly frozen false while NI file / IT enabled
 * evidence remains, restore true. If no frozen evidence of files, stay false
 * (data-repair candidate — do not invent from live tax).
 */
/**
 * Snapshot inputs that can pin one obligation family.
 * `*_applicable` booleans are derived and are not configuration.
 */
export type ObligationSnapshotConfiguration = {
  vat_type?: string | null;
  vat_frequency?: string | null;
  payroll_flag?: boolean | null;
  payroll_applicable?: boolean | null;
  income_tax_advance_enabled?: boolean | null;
  income_tax_advance_frequency?: string | null;
  /** Frozen ITA office-due flag; false + due frequency recovers טיפול חיצוני for that month only. */
  income_tax_advance_applicable?: boolean | null;
  income_tax_deductions_enabled?: boolean | null;
  income_tax_deductions_frequency?: string | null;
  national_insurance_type?: string | null;
  national_insurance_deductions_file_number?: string | null;
};

export type RegistryObligationSemantics = {
  vat: {
    configured: boolean;
    due: boolean;
    vat_type: string | null;
    vat_frequency: string | null;
    handling: 'office' | 'external';
  };
  income_tax_advance: {
    configured: boolean;
    due: boolean;
    enabled: boolean | null;
    frequency: string | null;
    handling: 'office' | 'external';
  };
  payroll: { configured: boolean; due: boolean };
  national_insurance: { configured: boolean; due: boolean };
  national_insurance_deductions: { configured: boolean; due: boolean };
  income_tax_deductions: {
    configured: boolean;
    due: boolean;
    frequency: string | null;
    handling: 'office' | 'external';
  };
};

function hasText(value: string | null | undefined): boolean {
  return Boolean(String(value ?? '').trim());
}

/** Empty pre-setup `{}` must not pin; a captured historical row must. */
export function isEmptyPreSetupObligationSnapshot(
  snapshot: ObligationSnapshotConfiguration | null | undefined,
): boolean {
  const snap = snapshot ?? null;
  if (snap == null) return true;
  return !(
    snap.vat_type != null ||
    snap.vat_frequency != null ||
    snap.income_tax_advance_enabled === true ||
    hasText(snap.income_tax_advance_frequency) ||
    snap.income_tax_deductions_enabled === true ||
    hasText(snap.income_tax_deductions_frequency) ||
    snap.national_insurance_type != null ||
    hasText(snap.national_insurance_deductions_file_number) ||
    snap.payroll_flag === true ||
    snap.payroll_applicable === true
  );
}

/**
 * A captured historical snapshot freezes that month's configuration.
 * Unpinned families stay not-configured — live tax must not add squares later.
 * Cadence helpers still decide due vs inactive once a family is configured.
 */
export function historicalPeriodUsesFrozenSnapshot(
  periodKey: string,
  openPeriodKey: string,
  snapshot?: ObligationSnapshotConfiguration | null,
): boolean {
  if (periodKey >= openPeriodKey) return false;
  if (snapshot == null) return false;
  return !isEmptyPreSetupObligationSnapshot(snapshot);
}

/**
 * מקדמות טיפול חיצוני only. Cadence (חודשי / דו־חודשי) stays on Reporting Calendar helpers.
 * Handling is never reconstructed from snapshot applicability.
 * applicable=false, NULL snapshot fields, and a missing snapshot are not טיפול חיצוני.
 * Live handling applies to the open period and later tabs only — not retroactive.
 * Historical ITA טיפול חיצוני cannot be frozen without a snapshot handling column
 * (migration not approved). Closed months therefore stay office.
 */
export function resolveIncomeTaxAdvancePeriodHandling(input: {
  periodKey: string;
  openPeriodKey: string;
  liveHandling?: string | null;
  snapshotApplicable?: boolean | null;
  configured: boolean;
  frequencyDue: boolean;
}): 'office' | 'external' {
  void input.snapshotApplicable;
  void input.configured;
  void input.frequencyDue;
  if (input.periodKey < input.openPeriodKey) return 'office';
  return isIncomeTaxAdvanceExternalHandling(input.liveHandling) ? 'external' : 'office';
}

/**
 * Canonical obligation squares for one operational period.
 *
 * Source of configured + frequency (unchanged Reporting Calendar cadence):
 * - current/open period, a later period, or a historical period with no captured
 *   snapshot / empty pre-setup `{}` → live client tax settings
 * - captured historical snapshot → frozen inputs for that month, including
 *   families that were not configured (do not copy today's settings)
 *
 * ITA טיפול חיצוני must not paint months before the change.
 * Due is always recomputed from that source's frequency.
 */
export function resolveRegistryObligationSemantics(input: {
  periodKey: string;
  openPeriodKey: string;
  live: OperationalPeriodSnapshotInputs;
  snapshot?: ObligationSnapshotConfiguration | null;
  business_type?: string | null;
  /** ADDITIVE: VAT טיפול חיצוני for this operational tab only. Omitted = office (production). */
  vatHandling?: string | null;
}): RegistryObligationSemantics {
  const historical = input.periodKey < input.openPeriodKey && input.snapshot != null;
  const snap = input.snapshot ?? null;
  const useLiveFallback = !historicalPeriodUsesFrozenSnapshot(
    input.periodKey,
    input.openPeriodKey,
    snap,
  );

  const vatPinned =
    historical && (snap?.vat_type != null || snap?.vat_frequency != null);
  const liveVat = canonicalVatFromBusinessType({
    business_type: input.business_type,
    vat_type: input.live.vat_type,
    vat_frequency: input.live.vat_frequency,
  });
  const vatType = vatPinned ? (snap?.vat_type ?? null) : useLiveFallback ? liveVat.vat_type : null;
  const vatFrequency = vatPinned
    ? (snap?.vat_frequency ?? null)
    : useLiveFallback
      ? liveVat.vat_frequency
      : null;
  const vatConfigured = resolveVatObligationConfigured({
    vat_type: vatType,
    vat_frequency: vatFrequency,
  });
  const vatHandling = isVatExternalHandling(input.vatHandling) ? 'external' : 'office';
  const vatDue =
    vatConfigured &&
    vatHandling !== 'external' &&
    resolveVatApplicabilityForOperationalPeriod({
      vat_type: vatType,
      vat_frequency: vatFrequency,
      operational_period_key: input.periodKey,
    });

  const advancePinned =
    historical &&
    (snap?.income_tax_advance_enabled === true ||
      hasText(snap?.income_tax_advance_frequency));
  const advanceEnabled = advancePinned
    ? (snap?.income_tax_advance_enabled ?? null)
    : useLiveFallback
      ? input.live.income_tax_advance_enabled
      : null;
  const advanceFrequency = advancePinned
    ? (snap?.income_tax_advance_frequency ?? null)
    : useLiveFallback
      ? input.live.income_tax_advance_frequency
      : null;
  const advanceConfigured = resolveIncomeTaxAdvanceConfigured(advanceEnabled);
  const advanceFreqDue = isIncomeTaxFrequencyApplicableForOperationalPeriod(
    advanceFrequency,
    input.periodKey,
  );
  const advanceHandling = resolveIncomeTaxAdvancePeriodHandling({
    periodKey: input.periodKey,
    openPeriodKey: input.openPeriodKey,
    liveHandling: input.live.income_tax_advance_handling,
    snapshotApplicable: snap?.income_tax_advance_applicable,
    configured: advanceConfigured,
    frequencyDue: advanceFreqDue,
  });
  const advanceDue =
    advanceConfigured &&
    !isIncomeTaxAdvanceExternalHandling(advanceHandling) &&
    advanceFreqDue;

  const itdPinned =
    historical &&
    (snap?.income_tax_deductions_enabled === true ||
      hasText(snap?.income_tax_deductions_frequency));
  const itdFile = itdPinned || !useLiveFallback ? null : input.live.income_tax_deductions_file_number;
  const itdEnabled = itdPinned
    ? (snap?.income_tax_deductions_enabled ?? null)
    : useLiveFallback
      ? input.live.income_tax_deductions_enabled
      : null;
  const itdFrequency = itdPinned
    ? (snap?.income_tax_deductions_frequency ?? null)
    : useLiveFallback
      ? input.live.income_tax_deductions_frequency
      : null;
  const itdHandling = itdPinned || !useLiveFallback
    ? 'office'
    : (input.live.income_tax_deductions_handling ?? 'office');
  const itdConfigured = resolveIncomeTaxDeductionsConfigured({
    file_number: itdFile,
    income_tax_deductions_enabled: itdEnabled,
    income_tax_deductions_frequency: itdFrequency,
  });
  const itdDue =
    itdConfigured &&
    !isIncomeTaxDeductionsExternalHandling(itdHandling) &&
    isIncomeTaxDeductionsFrequencyApplicableForOperationalPeriod(itdFrequency, input.periodKey);

  const niPinned = historical && snap?.national_insurance_type != null;
  const niType = niPinned
    ? (snap?.national_insurance_type ?? null)
    : useLiveFallback
      ? input.live.national_insurance_type
      : null;
  const niConfigured = resolveNationalInsuranceApplicability(niType);

  const niDedPinned =
    historical && snap?.national_insurance_deductions_file_number != null;
  const niDedFile = niDedPinned
    ? snap?.national_insurance_deductions_file_number
    : useLiveFallback
      ? input.live.national_insurance_deductions_file_number
      : null;
  const niDedConfigured = resolveNationalInsuranceDeductionsApplicability(niDedFile);

  const payrollPinned =
    historical &&
    (snap?.payroll_flag === true ||
      snap?.payroll_applicable === true ||
      resolveNationalInsuranceDeductionsApplicability(
        snap?.national_insurance_deductions_file_number,
      ) ||
      snap?.income_tax_deductions_enabled === true);
  const payrollOn = payrollPinned
    ? resolvePayrollApplicabilityFromFrozenSnapshot({
        payroll_applicable: snap?.payroll_applicable,
        income_tax_deductions_enabled: snap?.income_tax_deductions_enabled,
        national_insurance_deductions_file_number:
          snap?.national_insurance_deductions_file_number,
      })
    : useLiveFallback
      ? resolvePayrollApplicabilityFromDeductionsFiles({
          income_tax_deductions_file_number: input.live.income_tax_deductions_file_number,
          national_insurance_deductions_file_number:
            input.live.national_insurance_deductions_file_number,
        })
      : false;

  return {
    vat: {
      configured: vatConfigured,
      due: vatDue,
      vat_type: vatType,
      vat_frequency: vatFrequency,
      handling: vatHandling,
    },
    income_tax_advance: {
      configured: advanceConfigured,
      due: advanceDue,
      enabled: advanceEnabled,
      frequency: advanceFrequency,
      handling: isIncomeTaxAdvanceExternalHandling(advanceHandling) ? 'external' : 'office',
    },
    payroll: { configured: payrollOn, due: payrollOn },
    national_insurance: { configured: niConfigured, due: niConfigured },
    national_insurance_deductions: { configured: niDedConfigured, due: niDedConfigured },
    income_tax_deductions: {
      configured: itdConfigured,
      due: itdDue,
      frequency: itdFrequency,
      handling: isIncomeTaxDeductionsExternalHandling(itdHandling) ? 'external' : 'office',
    },
  };
}

export function resolvePayrollApplicabilityFromFrozenSnapshot(input: {
  payroll_applicable: boolean | null | undefined;
  income_tax_deductions_enabled: boolean | null | undefined;
  national_insurance_deductions_file_number: string | null | undefined;
}): boolean {
  if (input.payroll_applicable === true) return true;
  if (
    resolveNationalInsuranceDeductionsApplicability(input.national_insurance_deductions_file_number)
  ) {
    return true;
  }
  if (input.income_tax_deductions_enabled === true) return true;
  return false;
}

/**
 * מ״ה ניכויים registry cell — three backend presentation states:
 * - not_configured (no תיק) → dash
 * - configured + due → active checkbox (editable)
 * - configured + not due → disabled checkbox (not dash)
 */
export type IncomeTaxDeductionsRegistryCell = {
  /** תיק ניכויים מס הכנסה present (canonical file number / frozen enabled). */
  configured: boolean;
  /** Report due in this operational period. */
  due: boolean;
  /** Interactive obligation this period (= configured && due). */
  applicable: boolean;
  editable: boolean;
  completed: boolean | null;
  value: boolean | null;
  handling?: 'office' | 'external';
  title_key?: string | null;
};

export function resolveIncomeTaxDeductionsConfigured(input: {
  file_number?: string | null | undefined;
  /** Frozen snapshot signal when live file number is not on the snapshot row. */
  income_tax_deductions_enabled?: boolean | null | undefined;
  income_tax_deductions_frequency?: string | null | undefined;
}): boolean {
  if (resolveIncomeTaxDeductionsFileNumberPresent(input.file_number)) return true;
  if (input.income_tax_deductions_enabled === true) return true;
  return Boolean(String(input.income_tax_deductions_frequency ?? '').trim());
}

export function buildIncomeTaxDeductionsRegistryCell(input: {
  configured: boolean;
  due: boolean;
  completed: boolean | null | undefined;
  handling?: string | null | undefined;
}): IncomeTaxDeductionsRegistryCell {
  const handling = isIncomeTaxDeductionsExternalHandling(input.handling) ? 'external' : 'office';
  if (!input.configured) {
    return {
      configured: false,
      due: false,
      applicable: false,
      editable: false,
      completed: null,
      value: null,
      handling: 'office',
      title_key: null,
    };
  }
  if (handling === 'external') {
    const done = Boolean(input.completed);
    return {
      configured: true,
      due: false,
      applicable: false,
      editable: false,
      completed: done ? true : null,
      value: done ? true : null,
      handling: 'external',
      title_key: INCOME_TAX_DEDUCTIONS_EXTERNAL_TITLE_KEY,
    };
  }
  if (!input.due) {
    const done = Boolean(input.completed);
    return {
      configured: true,
      due: false,
      applicable: false,
      editable: done,
      completed: done ? true : null,
      value: done ? true : null,
      handling: 'office',
      title_key: 'clientOperations.hasDeductionsFileNoReport',
    };
  }
  const done = Boolean(input.completed);
  return {
    configured: true,
    due: true,
    applicable: true,
    editable: true,
    completed: done,
    value: done,
    handling: 'office',
    title_key: null,
  };
}

/** NI self — fail-closed unless canonical type is explicitly yes. */
export function resolveNationalInsuranceApplicability(
  nationalInsuranceType: string | null | undefined,
): boolean {
  return norm(nationalInsuranceType) === 'yes';
}

/** NI deductions — fail-closed unless a canonical file number exists. */
export function resolveNationalInsuranceDeductionsApplicability(
  fileNumber: string | null | undefined,
): boolean {
  return Boolean(String(fileNumber ?? '').trim());
}

export function computeOperationalPeriodApplicability(
  periodKey: string,
  inputs: OperationalPeriodSnapshotInputs,
): OperationalPeriodApplicabilityResult {
  const vat_applicable = resolveVatApplicabilityForOperationalPeriod({
    vat_type: inputs.vat_type,
    vat_frequency: inputs.vat_frequency,
    operational_period_key: periodKey,
  });
  const payroll_applicable = resolvePayrollApplicabilityFromDeductionsFiles({
    income_tax_deductions_file_number: inputs.income_tax_deductions_file_number,
    national_insurance_deductions_file_number: inputs.national_insurance_deductions_file_number,
  });
  const income_tax_advance_applicable =
    inputs.income_tax_advance_enabled === true &&
    !isIncomeTaxAdvanceExternalHandling(inputs.income_tax_advance_handling) &&
    isIncomeTaxFrequencyApplicableForOperationalPeriod(
      inputs.income_tax_advance_frequency,
      periodKey,
    );
  const income_tax_deductions_applicable = resolveIncomeTaxDeductionsApplicability({
    file_number: inputs.income_tax_deductions_file_number,
    frequency: inputs.income_tax_deductions_frequency,
    operational_period_key: periodKey,
    handling: inputs.income_tax_deductions_handling,
  });
  const national_insurance_applicable = resolveNationalInsuranceApplicability(
    inputs.national_insurance_type,
  );
  const national_insurance_deductions_applicable = resolveNationalInsuranceDeductionsApplicability(
    inputs.national_insurance_deductions_file_number,
  );
  const row_visible =
    vat_applicable ||
    payroll_applicable ||
    income_tax_advance_applicable ||
    income_tax_deductions_applicable ||
    national_insurance_applicable ||
    national_insurance_deductions_applicable;

  return {
    vat_applicable,
    payroll_applicable,
    income_tax_advance_applicable,
    income_tax_deductions_applicable,
    national_insurance_applicable,
    national_insurance_deductions_applicable,
    row_visible,
  };
}

export function buildOperationalCheckboxCell(
  applicable: boolean,
  completed: boolean | null | undefined,
): OperationalCellState<boolean> {
  if (!applicable) {
    return { applicable: false, completed: null, value: null };
  }
  const done = Boolean(completed);
  return { applicable: true, completed: done, value: done };
}

function resolveMaterialCompletion(input: {
  period_fact: boolean | null | undefined;
  has_period_fact: boolean;
}): boolean {
  if (input.has_period_fact) return Boolean(input.period_fact);
  return false;
}

/**
 * Compatibility read for חומר למע״מ:
 * configured (VAT obligation) ≠ due (filing month).
 * Period fact wins for completion when due; configured+not-due → disabled square, not dash.
 */
export function resolveMaterialBroughtForPeriod(input: {
  period_fact: boolean | null | undefined;
  has_period_fact: boolean;
  legacy_profile_flag: boolean | null | undefined;
  operational_period_key: string;
  default_period_key: string;
  /** @deprecated use vat_configured + vat_due */
  vat_applicable?: boolean;
  vat_configured?: boolean;
  vat_due?: boolean;
  handling?: string | null;
}): ObligationCheckboxCell {
  const external = isVatExternalHandling(input.handling);
  const configured =
    input.vat_configured ??
    // Legacy callers passed only vat_applicable (= due). Treat due as configured for compat.
    Boolean(input.vat_due ?? input.vat_applicable);
  const due = external ? false : Boolean(input.vat_due ?? input.vat_applicable);
  const completed = resolveMaterialCompletion(input);
  const cell = buildObligationCheckboxCell({ configured, due, completed });
  if (!external) return cell;
  return {
    ...cell,
    due: false,
    applicable: false,
    editable: false,
    handling: 'external',
    title_key: VAT_EXTERNAL_TITLE_KEY,
  };
}

/**
 * מה״כ = מקדמות מס הכנסה material only (not ניכויים).
 * configured (enabled) ≠ due (frequency month).
 */
export function resolveIncomeTaxAdvanceMaterialForPeriod(input: {
  period_fact: boolean | null | undefined;
  has_period_fact: boolean;
  legacy_profile_flag: boolean | null | undefined;
  operational_period_key: string;
  default_period_key: string;
  /** @deprecated use advance_configured + advance_due */
  income_tax_advance_applicable?: boolean;
  advance_configured?: boolean;
  advance_due?: boolean;
  handling?: string | null;
}): ObligationCheckboxCell {
  const external = isIncomeTaxAdvanceExternalHandling(input.handling);
  const configured =
    input.advance_configured ?? Boolean(input.advance_due ?? input.income_tax_advance_applicable);
  const due = external ? false : Boolean(input.advance_due ?? input.income_tax_advance_applicable);
  const completed = resolveMaterialCompletion(input);
  const cell = buildObligationCheckboxCell({ configured, due, completed });
  if (!external) return cell;
  return {
    ...cell,
    due: false,
    applicable: false,
    editable: false,
    handling: 'external',
    title_key: INCOME_TAX_ADVANCE_EXTERNAL_TITLE_KEY,
  };
}

/**
 * שכר material projects canonical payroll salary_data_received for the mapped period.
 * File present = configured; payroll is due every month when configured.
 */
export function resolvePayrollMaterialForPeriod(input: {
  payroll_applicable?: boolean;
  payroll_configured?: boolean;
  payroll_due?: boolean;
  salary_data_received: boolean | null | undefined;
}): ObligationCheckboxCell {
  const configured = input.payroll_configured ?? Boolean(input.payroll_applicable);
  const due = input.payroll_due ?? Boolean(input.payroll_applicable);
  return buildObligationCheckboxCell({
    configured,
    due,
    completed: Boolean(input.salary_data_received),
  });
}

export type MaterialCells = {
  vat: ObligationCheckboxCell;
  income_tax_advance: ObligationCheckboxCell;
  payroll: ObligationCheckboxCell;
};

/** Backend-owned identity: payroll_period_key := operational_period_key. */
export function mapOperationalPeriodKeyToPayrollPeriodKey(operationalPeriodKey: string): string {
  return operationalPeriodKey;
}

export function buildMaterialCells(input: {
  vat: ObligationCheckboxCell;
  income_tax_advance: ObligationCheckboxCell;
  payroll: ObligationCheckboxCell;
}): MaterialCells {
  return {
    vat: input.vat,
    income_tax_advance: input.income_tax_advance,
    payroll: input.payroll,
  };
}

/**
 * Active Client Operations registry membership for archived clients.
 * Archived clients never appear in the live registry for any operational period
 * (current, default, or previous). Frozen snapshots and material facts stay in the
 * database for history; they do not keep the client in the active list.
 */
export function shouldIncludeArchivedClientInOperationalPeriodRegistry(input: {
  is_current_or_default_period: boolean;
  is_archived: boolean;
  has_frozen_period_membership: boolean;
}): boolean {
  void input.is_current_or_default_period;
  void input.has_frozen_period_membership;
  return !input.is_archived;
}

/**
 * Registry ROW membership for an already candidate client (passed created_at +
 * live non-archived gates).
 *
 * CLIENT MEMBERSHIP != WORK/CELL APPLICABILITY.
 * snapshot.row_visible may be false when no stream is applicable — that must NOT
 * remove an otherwise valid registry row. Cells still render N/A from applicability.
 *
 * - Active clients: always emit a row.
 * - Archived clients: never emit in the active registry. Period snapshots/facts remain stored.
 */
export function shouldEmitOperationalPeriodRegistryRow(input: {
  is_archived: boolean;
  has_applicability_snapshot: boolean;
  has_material_fact: boolean;
  /** Retained for callers; intentionally ignored for membership. */
  snapshot_row_visible?: boolean | null;
}): boolean {
  void input.snapshot_row_visible;
  void input.has_applicability_snapshot;
  void input.has_material_fact;
  return !input.is_archived;
}

/** Client created after period end must not appear in earlier periods. */
export function clientExistsInOperationalPeriod(input: {
  client_created_at: string | Date | null | undefined;
  operational_period_key: string;
}): boolean {
  if (!input.client_created_at) return true; // fail-open only when created_at missing
  const parts = parseOperationalPeriodKey(input.operational_period_key);
  if (!parts) return false;
  const created =
    input.client_created_at instanceof Date
      ? input.client_created_at
      : new Date(input.client_created_at);
  if (Number.isNaN(created.getTime())) return true;
  const createdPeriod = businessMonthKey(created);
  return createdPeriod <= input.operational_period_key;
}

export function buildAvailableOperationalPeriods(input: {
  default_period_key: string;
  known_period_keys: Iterable<string>;
}): string[] {
  const set = new Set<string>();
  if (isOperationalPeriodKey(input.default_period_key)) {
    set.add(input.default_period_key);
  }
  for (const key of input.known_period_keys) {
    if (isOperationalPeriodKey(key)) set.add(key);
  }
  return [...set].sort();
}
