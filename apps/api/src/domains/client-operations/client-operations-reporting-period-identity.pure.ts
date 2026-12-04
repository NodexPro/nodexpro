/**
 * Canonical Client Operations reporting-period identity.
 * Registry load, filing modal, commands, KPI, and document associations
 * must use this module. Do not invent a second period-key filter.
 */
import {
  formatOperationalPeriodKey,
  isOperationalPeriodKey,
  parseOperationalPeriodKey,
} from './client-operations-operational-period.pure.js';
import { incomeTaxDeductionsObligationCoversOperationalPeriod } from './client-operations-income-tax-deductions-handling.pure.js';
import {
  isFilingSubmittedStatus,
  vatFilingPeriodIdentityForOperationalPeriod,
  vatObligationPeriodKeysForOperationalPeriod,
  vatReportingCanonicalAliases,
} from './client-operations-reporting-dashboard.pure.js';

export const REGISTRY_DASHBOARD_YEAR_OBLIGATION_TYPES = [
  'annual_report',
  'capital_declaration',
  'exempt_declaration',
  'osek_patur_declaration',
] as const;

const BIMONTHLY_VAT_PERIOD_RE = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|1[0-2])$/;
const ITD_RANGE_PERIOD_RE = /^(\d{4})-(0[1-9]|1[0-2])_(\d{4})-(0[1-9]|1[0-2])$/;

export type ReportingObligationType =
  | 'vat_report'
  | 'income_tax_advance'
  | 'income_tax_deductions'
  | 'annual_report'
  | 'capital_declaration'
  | 'exempt_declaration'
  | 'osek_patur_declaration'
  | 'payroll_data'
  | 'payroll_submission'
  | 'national_insurance_self_employed_payment';

export type ReportingPeriodIdentity = {
  obligation_type: string;
  identity_period_key: string;
  alias_period_keys: string[];
  canonical_id: string;
  canonical_id_aliases: string[];
};

function padMonth(month: number): string {
  return String(month).padStart(2, '0');
}

export function isCompositeObligationPeriodKey(value: string | null | undefined): boolean {
  const key = String(value ?? '').trim();
  return BIMONTHLY_VAT_PERIOD_RE.test(key) || ITD_RANGE_PERIOD_RE.test(key);
}

export function isObligationLoadPeriodKey(value: string | null | undefined): boolean {
  const key = String(value ?? '').trim();
  return isOperationalPeriodKey(key) || isCompositeObligationPeriodKey(key) || /^\d{4}$/.test(key);
}

export function isRegistryDashboardYearObligationType(value: string | null | undefined): boolean {
  return (REGISTRY_DASHBOARD_YEAR_OBLIGATION_TYPES as readonly string[]).includes(String(value ?? ''));
}

export function shiftOperationalPeriodKey(periodKey: string, monthDelta: number): string | null {
  const parts = parseOperationalPeriodKey(periodKey);
  if (!parts) return null;
  const total = parts.year * 12 + (parts.month - 1) + monthDelta;
  if (total < 2000 * 12 || total > 2100 * 12 + 11) return null;
  return formatOperationalPeriodKey({
    year: Math.floor(total / 12),
    month: (total % 12) + 1,
  });
}

/** VAT דו-חודשי identity `YYYY-MM-MM` covering an operational month. */
export function vatBimonthlyPairPeriodKeyForMonth(periodKey: string): string | null {
  const parts = parseOperationalPeriodKey(periodKey);
  if (!parts) return null;
  if (parts.month % 2 === 0) {
    return `${parts.year}-${padMonth(parts.month - 1)}-${padMonth(parts.month)}`;
  }
  return `${parts.year}-${padMonth(parts.month)}-${padMonth(parts.month + 1)}`;
}

/** ITD חצי שנתי range identities that can cover this operational month. */
export function incomeTaxDeductionsRangePeriodKeysForMonth(periodKey: string): string[] {
  const parts = parseOperationalPeriodKey(periodKey);
  if (!parts) return [];
  const keys: string[] = [];
  if (parts.month <= 6) keys.push(`${parts.year}-01_${parts.year}-06`);
  else keys.push(`${parts.year}-07_${parts.year}-12`);
  if (parts.month === 7) keys.push(`${parts.year}-01_${parts.year}-06`);
  if (parts.month === 1) keys.push(`${parts.year - 1}-07_${parts.year - 1}-12`);
  return keys;
}

function monthsInInclusiveRange(startKey: string, endKey: string): string[] {
  const start = parseOperationalPeriodKey(startKey);
  const end = parseOperationalPeriodKey(endKey);
  if (!start || !end) return [];
  const out: string[] = [];
  let year = start.year;
  let month = start.month;
  while (year < end.year || (year === end.year && month <= end.month)) {
    out.push(formatOperationalPeriodKey({ year, month }));
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return out;
}

/** Operational YYYY-MM tabs covered by a stored obligation period_key. */
export function operationalMonthsCoveredByObligationPeriodKey(periodKey: string): string[] {
  const key = String(periodKey ?? '').trim();
  if (isOperationalPeriodKey(key)) return [key];
  const pair = BIMONTHLY_VAT_PERIOD_RE.exec(key);
  if (pair) {
    const year = Number(pair[1]);
    const start = Number(pair[2]);
    const end = Number(pair[3]);
    return monthsInInclusiveRange(
      formatOperationalPeriodKey({ year, month: start }),
      formatOperationalPeriodKey({ year, month: end }),
    );
  }
  const range = ITD_RANGE_PERIOD_RE.exec(key);
  if (range) {
    return monthsInInclusiveRange(`${range[1]}-${range[2]}`, `${range[3]}-${range[4]}`);
  }
  if (/^\d{4}$/.test(key)) return [`${key}-12`];
  return [];
}

export function obligationPeriodKeyCoversOperationalMonth(
  obligationPeriodKey: string,
  operationalPeriodKey: string,
  obligationType?: string | null,
): boolean {
  if (String(obligationType ?? '') === 'income_tax_deductions') {
    return incomeTaxDeductionsObligationCoversOperationalPeriod({
      obligationPeriodKey,
      operationalPeriodKey,
    });
  }
  const months = operationalMonthsCoveredByObligationPeriodKey(obligationPeriodKey);
  return months.includes(operationalPeriodKey);
}

export function resolveVatReportingPeriodIdentity(input: {
  operationalPeriodKey: string;
  vatFrequency?: string | null;
  vatType?: string | null;
  obligationPeriodKey?: string | null;
}): ReportingPeriodIdentity | null {
  const identity = vatFilingPeriodIdentityForOperationalPeriod({
    vat_frequency: input.vatFrequency,
    operational_period_key: input.operationalPeriodKey,
    vat_type: input.vatType,
  });
  const obligationType =
    String(input.vatType ?? '').trim().toLowerCase() === 'patur' ? 'exempt_declaration' : 'vat_report';
  const identityKey = identity?.period_key ?? input.obligationPeriodKey ?? null;
  if (!identityKey && !input.obligationPeriodKey) {
    const aliases = vatObligationPeriodKeysForOperationalPeriod(
      input.vatFrequency,
      input.operationalPeriodKey,
      input.vatType,
    );
    if (!aliases.length) return null;
    const canonical = `${obligationType}::${aliases[0]}`;
    return {
      obligation_type: obligationType,
      identity_period_key: aliases[0]!,
      alias_period_keys: aliases,
      canonical_id: canonical,
      canonical_id_aliases: aliases.map((key) => `${obligationType}::${key}`),
    };
  }
  const stored = String(input.obligationPeriodKey ?? identityKey ?? '').trim();
  const aliases = [
    ...new Set([
      stored,
      ...(identity?.period_key ? [identity.period_key] : []),
      ...vatObligationPeriodKeysForOperationalPeriod(
        input.vatFrequency,
        input.operationalPeriodKey,
        input.vatType,
      ),
    ]),
  ].filter(Boolean);
  const canonicalType = stored && /^\d{4}$/.test(stored) ? 'exempt_declaration' : obligationType;
  return {
    obligation_type: canonicalType,
    identity_period_key: stored || aliases[0]!,
    alias_period_keys: aliases,
    canonical_id: `${canonicalType}::${stored || aliases[0]}`,
    canonical_id_aliases: aliases.map((key) => {
      const type = /^\d{4}$/.test(key) ? 'exempt_declaration' : obligationType;
      return `${type}::${key}`;
    }),
  };
}

export function resolveIncomeTaxAdvanceReportingPeriodIdentity(input: {
  operationalPeriodKey: string;
  obligationPeriodKey?: string | null;
}): ReportingPeriodIdentity {
  const key = String(input.obligationPeriodKey ?? '').trim() || input.operationalPeriodKey;
  const aliases = [...new Set([key, input.operationalPeriodKey].filter(Boolean))];
  return {
    obligation_type: 'income_tax_advance',
    identity_period_key: key,
    alias_period_keys: aliases,
    canonical_id: `income_tax_advance::${key}`,
    canonical_id_aliases: aliases.map((period) => `income_tax_advance::${period}`),
  };
}

export function resolveIncomeTaxDeductionsReportingPeriodIdentity(input: {
  operationalPeriodKey: string;
  obligationPeriodKey?: string | null;
}): ReportingPeriodIdentity {
  const ranges = incomeTaxDeductionsRangePeriodKeysForMonth(input.operationalPeriodKey);
  const stored = String(input.obligationPeriodKey ?? '').trim();
  const identity = stored || ranges[0] || input.operationalPeriodKey;
  const aliases = [...new Set([identity, input.operationalPeriodKey, ...ranges])].filter(Boolean);
  return {
    obligation_type: 'income_tax_deductions',
    identity_period_key: identity,
    alias_period_keys: aliases,
    canonical_id: `income_tax_deductions::${identity}`,
    canonical_id_aliases: aliases.map((key) => `income_tax_deductions::${key}`),
  };
}

export function resolveAnnualReportingPeriodIdentity(input: {
  operationalPeriodKey: string;
  obligationType: 'annual_report' | 'capital_declaration';
}): ReportingPeriodIdentity {
  const year = input.operationalPeriodKey.slice(0, 4);
  return {
    obligation_type: input.obligationType,
    identity_period_key: year,
    alias_period_keys: [year, `${year}-12`],
    canonical_id: `${input.obligationType}::${year}`,
    canonical_id_aliases: [`${input.obligationType}::${year}`, `${input.obligationType}::${year}-12`],
  };
}

/** Every stored period_key the registry OR-filter must request for these operational tabs. */
export function expandOperationalPeriodKeysForObligationLoad(periodKeys: Iterable<string>): string[] {
  const out = new Set<string>();
  const addComposites = (monthKey: string) => {
    const pair = vatBimonthlyPairPeriodKeyForMonth(monthKey);
    if (pair) out.add(pair);
    for (const range of incomeTaxDeductionsRangePeriodKeysForMonth(monthKey)) out.add(range);
    out.add(monthKey.slice(0, 4));
  };
  for (const key of periodKeys) {
    if (!isOperationalPeriodKey(key)) continue;
    out.add(key);
    addComposites(key);
    const prev = shiftOperationalPeriodKey(key, -1);
    const next = shiftOperationalPeriodKey(key, 1);
    if (prev) {
      out.add(prev);
      addComposites(prev);
    }
    if (next) {
      out.add(next);
      addComposites(next);
    }
  }
  return [...out].sort();
}

function yearsCoveredByLoadKeys(monthPeriodKeys: ReadonlySet<string>): Set<string> {
  const years = new Set<string>();
  for (const key of monthPeriodKeys) {
    const trimmed = String(key ?? '').trim();
    if (/^\d{4}$/.test(trimmed)) years.add(trimmed);
    else if (trimmed.length >= 4 && /^\d{4}/.test(trimmed)) years.add(trimmed.slice(0, 4));
  }
  return years;
}

export function shouldKeepObligationFactForRegistryDashboard(input: {
  obligation_type: string;
  period_key: string;
  status: string | null | undefined;
  monthPeriodKeys: ReadonlySet<string>;
}): boolean {
  const periodKey = String(input.period_key ?? '').trim();
  if (isRegistryDashboardYearObligationType(input.obligation_type)) {
    const years = yearsCoveredByLoadKeys(input.monthPeriodKeys);
    return years.has(periodKey) || years.has(periodKey.slice(0, 4));
  }
  if (input.monthPeriodKeys.has(periodKey)) return true;
  const operationalMonths = [...input.monthPeriodKeys].filter(isOperationalPeriodKey);
  if (
    operationalMonths.some((month) =>
      obligationPeriodKeyCoversOperationalMonth(periodKey, month, input.obligation_type),
    )
  ) {
    return true;
  }
  if (!isFilingSubmittedStatus(input.status)) return true;
  return false;
}

export function buildClientObligationsRegistryOrFilter(monthPeriodKeys: readonly string[]): string {
  const months = [...new Set(monthPeriodKeys.filter(isObligationLoadPeriodKey))];
  const types = REGISTRY_DASHBOARD_YEAR_OBLIGATION_TYPES.join(',');
  const submitted = [
    'reported',
    'reported_late',
    'reported_and_paid',
    'paid_on_time',
    'paid_late',
  ].join(',');
  const parts = [
    `obligation_type.in.(${types})`,
    `status.not.in.(${submitted})`,
    'status.is.null',
  ];
  if (months.length) parts.unshift(`period_key.in.(${months.join(',')})`);
  return parts.join(',');
}

export type RegistryObligationFact = {
  client_id: string;
  obligation_type: string;
  period_key: string;
  status: string | null;
  last_reported_at: string | null;
  obligation_id?: string | null;
};

function factBusinessKey(fact: RegistryObligationFact): string {
  return [
    fact.client_id,
    fact.obligation_type,
    fact.period_key,
    String(fact.status ?? ''),
    String(fact.last_reported_at ?? ''),
  ].join('|');
}

/** Naive covering read: keep a fact if it belongs to the selected/previous tabs. */
export function naiveObligationFactsForRegistryDashboard(input: {
  allFacts: readonly RegistryObligationFact[];
  selectedPeriodKey: string;
  previousPeriodKeys: readonly string[];
}): RegistryObligationFact[] {
  const operational = [...new Set([input.selectedPeriodKey, ...input.previousPeriodKeys])].filter(
    isOperationalPeriodKey,
  );
  const years = new Set(operational.map((key) => key.slice(0, 4)));
  return input.allFacts.filter((fact) => {
    if (isRegistryDashboardYearObligationType(fact.obligation_type)) {
      const periodKey = String(fact.period_key ?? '').trim();
      return years.has(periodKey) || years.has(periodKey.slice(0, 4));
    }
    if (!isFilingSubmittedStatus(fact.status)) return true;
    return operational.some((month) =>
      obligationPeriodKeyCoversOperationalMonth(fact.period_key, month, fact.obligation_type),
    );
  });
}

/** Optimized load simulation: OR-filter then keep. Must match naive covering for submitted facts. */
export function optimizedObligationFactsForRegistryDashboard(input: {
  allFacts: readonly RegistryObligationFact[];
  selectedPeriodKey: string;
  previousPeriodKeys: readonly string[];
}): RegistryObligationFact[] {
  const expanded = new Set(
    expandOperationalPeriodKeysForObligationLoad([input.selectedPeriodKey, ...input.previousPeriodKeys]),
  );
  return input.allFacts.filter((fact) => {
    const loaded =
      expanded.has(fact.period_key) ||
      isRegistryDashboardYearObligationType(fact.obligation_type) ||
      !isFilingSubmittedStatus(fact.status);
    if (!loaded) return false;
    return shouldKeepObligationFactForRegistryDashboard({
      obligation_type: fact.obligation_type,
      period_key: fact.period_key,
      status: fact.status,
      monthPeriodKeys: expanded,
    });
  });
}

export type RegistryReadBusinessFingerprint = {
  obligation_keys: string[];
  submitted_keys: string[];
};

export function registryReadBusinessFingerprint(
  facts: readonly RegistryObligationFact[],
): RegistryReadBusinessFingerprint {
  const obligation_keys = [...new Set(facts.map(factBusinessKey))].sort();
  const submitted_keys = [
    ...new Set(facts.filter((fact) => isFilingSubmittedStatus(fact.status)).map(factBusinessKey)),
  ].sort();
  return { obligation_keys, submitted_keys };
}

/**
 * Regression gate: an optimized obligation load may change I/O, never the
 * submitted/paid business result for the selected and previous tabs.
 */
export function optimizedObligationLoadMatchesNaive(input: {
  allFacts: readonly RegistryObligationFact[];
  selectedPeriodKey: string;
  previousPeriodKeys: readonly string[];
}): { ok: boolean; naive: RegistryReadBusinessFingerprint; optimized: RegistryReadBusinessFingerprint } {
  const naive = registryReadBusinessFingerprint(
    naiveObligationFactsForRegistryDashboard(input).filter((fact) => isFilingSubmittedStatus(fact.status)),
  );
  const optimized = registryReadBusinessFingerprint(
    optimizedObligationFactsForRegistryDashboard(input).filter((fact) => isFilingSubmittedStatus(fact.status)),
  );
  return {
    ok:
      JSON.stringify(naive.submitted_keys) === JSON.stringify(optimized.submitted_keys),
    naive,
    optimized,
  };
}

export function reportingCanonicalAliasesForEvidence(input: {
  kind: 'vat' | 'income_tax_advance' | 'income_tax_deductions' | 'annual' | 'capital';
  canonicalId: string;
  operationalPeriodKey: string;
  vatFrequency?: string | null;
  vatType?: string | null;
  obligationPeriodKey?: string | null;
}): string[] {
  const ids = new Set<string>();
  const add = (value: string | null | undefined) => {
    const next = String(value ?? '').trim();
    if (next) ids.add(next);
  };
  add(input.canonicalId);
  if (input.kind === 'vat') {
    for (const id of vatReportingCanonicalAliases({
      canonicalId: input.canonicalId,
      vatFrequency: input.vatFrequency,
      vatType: input.vatType,
      operationalPeriodKey: input.operationalPeriodKey,
      obligationPeriodKey: input.obligationPeriodKey,
    })) {
      add(id);
    }
    const identity = resolveVatReportingPeriodIdentity({
      operationalPeriodKey: input.operationalPeriodKey,
      vatFrequency: input.vatFrequency,
      vatType: input.vatType,
      obligationPeriodKey: input.obligationPeriodKey,
    });
    for (const id of identity?.canonical_id_aliases ?? []) add(id);
  } else if (input.kind === 'income_tax_advance') {
    for (const id of resolveIncomeTaxAdvanceReportingPeriodIdentity({
      operationalPeriodKey: input.operationalPeriodKey,
      obligationPeriodKey: input.obligationPeriodKey,
    }).canonical_id_aliases) {
      add(id);
    }
  } else if (input.kind === 'income_tax_deductions') {
    for (const id of resolveIncomeTaxDeductionsReportingPeriodIdentity({
      operationalPeriodKey: input.operationalPeriodKey,
      obligationPeriodKey: input.obligationPeriodKey,
    }).canonical_id_aliases) {
      add(id);
    }
  } else if (input.kind === 'annual') {
    for (const id of resolveAnnualReportingPeriodIdentity({
      operationalPeriodKey: input.operationalPeriodKey,
      obligationType: 'annual_report',
    }).canonical_id_aliases) {
      add(id);
    }
  } else if (input.kind === 'capital') {
    for (const id of resolveAnnualReportingPeriodIdentity({
      operationalPeriodKey: input.operationalPeriodKey,
      obligationType: 'capital_declaration',
    }).canonical_id_aliases) {
      add(id);
    }
  }
  return [...ids];
}

export function evidenceMatchesReportingCell(
  evidenceCanonicalId: string,
  cellAliases: readonly string[],
): boolean {
  return cellAliases.includes(String(evidenceCanonicalId ?? '').trim());
}
