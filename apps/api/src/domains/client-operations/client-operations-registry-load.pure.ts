/**
 * Client Operations registry load helpers (pure).
 * Query shaping only — does not change reporting, due, KPI, or skipped-tab rules.
 */

import {
  formatOperationalPeriodKey,
  isOperationalPeriodKey,
  parseOperationalPeriodKey,
} from './client-operations-operational-period.pure.js';
import { isFilingSubmittedStatus } from './client-operations-reporting-dashboard.pure.js';

/** Year-identity obligations that must stay even when monthly period_key is not selected. */
export const REGISTRY_DASHBOARD_YEAR_OBLIGATION_TYPES = [
  'annual_report',
  'capital_declaration',
  'exempt_declaration',
  'osek_patur_declaration',
] as const;

const SUBMITTED_STATUS_FILTER = [
  'reported',
  'reported_late',
  'reported_and_paid',
  'paid_on_time',
  'paid_late',
] as const;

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

/** Selected + previous tabs and ±1 month for bimonthly VAT identity slop. */
export function expandOperationalPeriodKeysForObligationLoad(periodKeys: Iterable<string>): string[] {
  const out = new Set<string>();
  for (const key of periodKeys) {
    if (!isOperationalPeriodKey(key)) continue;
    out.add(key);
    const prev = shiftOperationalPeriodKey(key, -1);
    const next = shiftOperationalPeriodKey(key, 1);
    if (prev) out.add(prev);
    if (next) out.add(next);
  }
  return [...out].sort();
}

export function isRegistryDashboardYearObligationType(value: string | null | undefined): boolean {
  return (REGISTRY_DASHBOARD_YEAR_OBLIGATION_TYPES as readonly string[]).includes(
    String(value ?? ''),
  );
}

export function shouldKeepObligationFactForRegistryDashboard(input: {
  obligation_type: string;
  period_key: string;
  status: string | null | undefined;
  monthPeriodKeys: ReadonlySet<string>;
}): boolean {
  if (isRegistryDashboardYearObligationType(input.obligation_type)) return true;
  if (isOperationalPeriodKey(input.period_key)) return true;
  if (input.monthPeriodKeys.has(String(input.period_key ?? ''))) return true;
  if (!isFilingSubmittedStatus(input.status)) return true;
  return false;
}

/** PostgREST `or` clause: selected/previous months + year types + any unsubmitted fact. */
export function buildClientObligationsRegistryOrFilter(monthPeriodKeys: readonly string[]): string {
  const months = [...new Set(monthPeriodKeys.filter(isOperationalPeriodKey))];
  const types = REGISTRY_DASHBOARD_YEAR_OBLIGATION_TYPES.join(',');
  const submitted = SUBMITTED_STATUS_FILTER.join(',');
  const parts = [
    `obligation_type.in.(${types})`,
    `status.not.in.(${submitted})`,
    'status.is.null',
  ];
  if (months.length) parts.unshift(`period_key.in.(${months.join(',')})`);
  return parts.join(',');
}
