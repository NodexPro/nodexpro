const REGISTRY_COMMAND_ERROR_KEYS: Record<string, string> = {
  CLIENT_OPERATIONS_PAYROLL_NOT_APPLICABLE: 'clientOperations.registry.errors.payrollNotApplicable',
  CLIENT_OPERATIONS_MATERIAL_NOT_APPLICABLE: 'clientOperations.registry.errors.materialNotApplicable',
  CLIENT_OPERATIONS_INCOME_TAX_ADVANCE_NOT_APPLICABLE:
    'clientOperations.registry.errors.incomeTaxAdvanceNotApplicable',
  CLIENT_OPERATIONS_NI_DEDUCTIONS_NOT_APPLICABLE: 'clientOperations.registry.errors.niDeductionsNotApplicable',
  CLIENT_OPERATIONS_INCOME_TAX_DEDUCTIONS_NOT_DUE: 'clientOperations.registry.errors.incomeTaxDeductionsNotDue',
  OBLIGATION_FILING_NOT_RECORDED: 'clientOperations.registry.reporting.filing.notConfirmed',
  AGGREGATE_NOT_APPLIED: 'clientOperations.registry.errors.aggregateNotApplied',
  OBLIGATION_PERIOD_MISMATCH: 'clientOperations.registry.reporting.filing.periodMismatch',
  VAT_PERIOD_NOT_FILEABLE: 'clientOperations.registry.reporting.filing.periodNotFileable',
  ITA_PERIOD_NOT_FILEABLE: 'clientOperations.registry.reporting.filing.periodNotFileable',
  OBLIGATION_NOT_READY: 'clientOperations.registry.reporting.filing.notReady',
  OBLIGATION_NOT_FOUND: 'clientOperations.registry.reporting.filing.obligationNotFound',
  PAYMENT_ALREADY_CONFIRMED: 'clientOperations.registry.reporting.filing.paymentAlreadyConfirmed',
  PAYMENT_CLASSIFICATION_REQUIRED: 'clientOperations.registry.reporting.filing.payRequiresFiling',
  ANNUAL_OTHER_TAX_YEAR_CONFIRM_REQUIRED:
    'clientOperations.registry.reporting.annualCapital.confirmOtherYear',
  ANNUAL_CAPITAL_FILING_MIGRATION_PENDING:
    'clientOperations.registry.reporting.annualCapital.migrationPending',
  CAPITAL_FILING_INSTANCE_MISMATCH: 'clientOperations.registry.reporting.annualCapital.instanceMismatch',
  CAPITAL_FILING_INSTANCE_REQUIRED: 'clientOperations.registry.reporting.annualCapital.instanceRequired',
  UPLOAD_ACTIVE_CONTENT_REJECTED: 'clientOperations.registry.errors.activePdfRejected',
};

const LEGACY_MESSAGE_KEYS: Record<string, string> = {
  'Payroll material is not applicable for this period':
    'clientOperations.registry.errors.payrollNotApplicable',
  'Material brought is not applicable for this period':
    'clientOperations.registry.errors.materialNotApplicable',
  'Income tax advance material is not applicable for this period':
    'clientOperations.registry.errors.incomeTaxAdvanceNotApplicable',
  'NI deductions are not applicable for this period':
    'clientOperations.registry.errors.niDeductionsNotApplicable',
  'Income-tax deductions are not due for this period':
    'clientOperations.registry.errors.incomeTaxDeductionsNotDue',
  'obligation filing was not recorded': 'clientOperations.registry.reporting.filing.notConfirmed',
  'registry aggregate was not applied to the selected period':
    'clientOperations.registry.errors.aggregateNotApplied',
  'cannot create VAT obligation for this period':
    'clientOperations.registry.reporting.filing.periodNotFileable',
  'cannot create income-tax advance obligation for this period':
    'clientOperations.registry.reporting.filing.periodNotFileable',
  'obligation does not match the selected reporting period':
    'clientOperations.registry.reporting.filing.periodMismatch',
  'obligation is not ready to report': 'clientOperations.registry.reporting.filing.notReady',
  'obligation not found': 'clientOperations.registry.reporting.filing.obligationNotFound',
  'payment already confirmed': 'clientOperations.registry.reporting.filing.paymentAlreadyConfirmed',
  'PDF contains active or scripted content': 'clientOperations.registry.errors.activePdfRejected',
};

export function resolveClientOperationsRegistryCommandErrorKey(input: {
  code?: string | null;
  message?: string | null;
}): string | null {
  const code = String(input.code ?? '').trim();
  if (code && REGISTRY_COMMAND_ERROR_KEYS[code]) return REGISTRY_COMMAND_ERROR_KEYS[code];
  const message = String(input.message ?? '').trim();
  if (message && LEGACY_MESSAGE_KEYS[message]) return LEGACY_MESSAGE_KEYS[message];
  return null;
}

export function localizeClientOperationsRegistryCommandError(
  input: { code?: string | null; message?: string | null },
  t: (key: string) => string,
  fallback: string,
): string {
  const key = resolveClientOperationsRegistryCommandErrorKey(input);
  if (!key) return fallback;
  const localized = t(key);
  return localized === key ? fallback : localized;
}
