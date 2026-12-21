/**
 * Canonical Work Engine period_key for Client Operations emitters.
 *
 * Business period identity on client_obligations (YYYY-MM, YYYY-MM-MM, year)
 * stays unchanged. Work Engine §8 requires
 * `^[a-z][a-z0-9_]*:[a-z0-9][a-z0-9_:-]*$`.
 *
 * Format: client_operations:<scope>:<business-suffix>
 * already used by VAT/payroll material-missing and secure-intake emitters.
 * Do not invent a second prefix family.
 */

/** Same pattern as work-engine.guards PERIOD_KEY_REGEX. Do not weaken. */
export const CLIENT_OPERATIONS_WORK_ENGINE_PERIOD_KEY_REGEX =
  /^[a-z][a-z0-9_]*:[a-z0-9][a-z0-9_:-]*$/;

export type ClientOperationsWorkEnginePeriodScope =
  | 'annual_report'
  | 'capital_declaration'
  | 'payroll'
  | 'vat'
  | 'income_tax_advance'
  | 'exempt_declaration'
  | 'income_tax_deductions'
  | 'ni';

const OBLIGATION_TYPE_TO_SCOPE: Readonly<Record<string, ClientOperationsWorkEnginePeriodScope>> = {
  vat_report: 'vat',
  exempt_declaration: 'exempt_declaration',
  osek_patur_declaration: 'exempt_declaration',
  income_tax_advance: 'income_tax_advance',
  payroll_data: 'payroll',
  payroll_submission: 'payroll',
  annual_report: 'annual_report',
  capital_declaration: 'capital_declaration',
  income_tax_deductions: 'income_tax_deductions',
  ni: 'ni',
  ni_deductions: 'ni',
  national_insurance: 'ni',
};

function sanitizeScope(scope: string): string {
  const cleaned = String(scope ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_');
  return cleaned || 'obligation';
}

function sanitizeBusinessSuffix(raw: string): string {
  const cleaned = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_:-]/g, '');
  return /[a-z0-9]/.test(cleaned) ? cleaned : '';
}

export function clientOperationsPeriodKey(scope: string, raw: string): string {
  const suffix = sanitizeBusinessSuffix(raw);
  if (!suffix) return '';
  return `client_operations:${sanitizeScope(scope)}:${suffix}`;
}

export function workEnginePeriodScopeFromObligationType(obligationType: string): string {
  const t = String(obligationType ?? '').trim();
  return OBLIGATION_TYPE_TO_SCOPE[t] ?? sanitizeScope(t);
}

/**
 * Convert a Client Operations business period_key into a Work Engine key.
 * Already-compliant keys are returned unchanged (retry / material-missing).
 * Empty string means the emitter MUST NOT emit (dedup policy §8).
 */
export function workEnginePeriodKeyForClientOperationsObligation(input: {
  obligationType: string;
  businessPeriodKey: string;
}): string {
  const business = String(input.businessPeriodKey ?? '').trim();
  if (!business) return '';
  if (CLIENT_OPERATIONS_WORK_ENGINE_PERIOD_KEY_REGEX.test(business)) return business;
  const converted = clientOperationsPeriodKey(
    workEnginePeriodScopeFromObligationType(input.obligationType),
    business,
  );
  return CLIENT_OPERATIONS_WORK_ENGINE_PERIOD_KEY_REGEX.test(converted) ? converted : '';
}

export function workEnginePeriodKeyFromCanonicalId(input: {
  canonicalId: string;
  businessPeriodKey: string;
}): string {
  const type = String(input.canonicalId ?? '').split('::')[0] ?? '';
  return workEnginePeriodKeyForClientOperationsObligation({
    obligationType: type,
    businessPeriodKey: input.businessPeriodKey,
  });
}
