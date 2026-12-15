import { supabaseAdmin } from '../../db/client.js';
import { AUDIT_ACTIONS, writeAudit } from '../../shared/audit-events.js';
import type { RequestContext } from '../../shared/context.js';
import { AppError, badRequest, conflict, forbidden } from '../../shared/errors.js';
import {
  assertNotSystemColumnKey,
  buildCustomColumnsCapability,
  CLIENT_OPERATIONS_CUSTOM_COLUMNS_MAX,
  CLIENT_OPERATIONS_REGISTRY_COLUMNS,
  clampClientOperationsCustomColumnWidth,
  isSystemRegistryColumnKey,
  planClientOperationsUserSlotKeysToCreate,
  slugifyCustomColumnKey,
  type ClientOperationsCustomColumnDataType,
  type RegistryQueryInput,
} from './client-operations-registry-presentation.pure.js';
import { resolveVatOperationalReportingPeriodKey } from './client-operations-client-quick-profile.pure.js';
import { syncVatMaterialWorkEvent } from './client-operations-work-engine-bridge.js';
import { setPayrollPeriodSalaryDataReceived } from './client-obligations-tasks-core.service.js';
import {
  ensurePeriodApplicabilitySnapshots,
  listKnownOperationalPeriodKeys,
  loadPeriodApplicabilitySnapshots,
  resolveRegistryOperationalPeriodKey,
  setIncomeTaxDeductionsReportedForRegistry,
  upsertPeriodIncomeTaxAdvanceMaterialFact,
  upsertPeriodMaterialFact,
} from './client-operations-operational-period.service.js';
import {
  COMPLETE_CLIENT_OPERATIONS_INCOMPLETE_WORK_YEARS_COMMAND,
  decideConfirmLegacyOfficeWorkStart,
  decideOpenClientOperationsWorkYear,
  decideSetOfficeWorkStart,
  listIncompleteOpenedWorkYearIdentityGroups,
  OPEN_CLIENT_OPERATIONS_WORK_YEAR_COMMAND,
  resolveUnambiguousFirstYearWorkStartPeriodKey,
  resolveWorkYearLandingPeriodKey,
  SET_CLIENT_OPERATIONS_OFFICE_WORK_START_COMMAND,
} from './client-operations-work-year.pure.js';
import { roleHasOfficeAdministration } from './organization-client-access.pure.js';
import {
  insertOpenedWorkYearPeriodKeys,
  loadOfficeWorkStartPeriodKey,
  persistOfficeWorkStartPeriodKey,
} from './client-operations-work-year.service.js';
import {
  SAVE_CLIENT_OPERATIONS_HISTORICAL_SHEET_COMMAND,
  UNDO_CLIENT_OPERATIONS_HISTORICAL_SHEET_COMMAND,
} from './client-operations-historical-sheet.pure.js';
import {
  listProtectedWorkingPeriodKeys,
  saveClientOperationsHistoricalSheet,
  undoClientOperationsHistoricalSheet,
} from './client-operations-historical-sheet.service.js';
import {
  decideMaterialMarkCommandEligibility,
  mapOperationalPeriodKeyToPayrollPeriodKey,
  resolveDefaultOperationalPeriodKey,
  resolveNationalInsuranceApplicability,
  resolveRegistryObligationSemantics,
  type RegistryObligationSemantics,
} from './client-operations-operational-period.pure.js';
import {
  isOfficeWorkInactiveInOperationalPeriod,
  type OfficeInactivityInterval,
} from './client-operations-office-status.pure.js';
import { isSupabaseMissingTableError } from '../../shared/supabase-errors.js';
import {
  completeCapitalDeclarationInstance,
  fileClientOperationsAnnualReport,
  fileClientOperationsCapitalDeclaration,
  openCapitalDeclarationInstance,
  setAnnualReportOperationalTargetDate,
  setCapitalDeclarationOperationalTargetDate,
} from './client-operations-annual-capital-operational.service.js';
import {
  completeNiDeductions126CycleForRegistry,
  setNiDeductionsReportedStepForRegistry,
} from './client-operations-ni-deductions-registry.service.js';
import {
  ensureVisibilityRowForPeriod,
  initializeUserColumnsForPeriod,
  loadActiveCustomColumnsExtended,
  setCustomColumnPeriodSettings,
  setPeriodCustomColumnValue,
} from './client-operations-user-columns-periods.service.js';
import { setClientOperationsManualRowCellValue, initializeManualRowsForPeriod } from './client-operations-manual-rows.service.js';
import { copyClientOperationsUserPeriodData } from './client-operations-user-period-data-copy.service.js';
import { assertCanAccessClientFromContext } from './organization-client-access.js';
import { clientOperationsStageTimer, logClientOperationsTiming } from './client-operations-command-timing.js';
import { setClientOperationsNotesCellText } from './client-operations-notes.service.js';
import {
  deductionFileClosureForClient,
  loadDeductionFileClosureIntervals,
  setClientOperationsDeductionFileInactiveFromCommand,
} from './client-operations-deduction-file-closure.service.js';
import {
  deductionFileClosedForPeriod,
  SET_INCOME_TAX_DEDUCTIONS_FILE_INACTIVE_COMMAND,
  SET_NATIONAL_INSURANCE_DEDUCTIONS_FILE_INACTIVE_COMMAND,
} from './client-operations-deduction-file-closure.pure.js';
import { SINGLE_CLIENT_REGISTRY_REFRESH_COMMANDS } from './client-operations-registry-incremental.pure.js';
import {
  isValidClientOperationsManualCellStatus,
  resolveAllowedManualStatusesForWrite,
  setClientOperationsCellManualStatus,
} from './client-operations-cell-manual-status.service.js';
import { setClientOperationsCellPresentationsBulk } from './client-operations-cell-presentation.service.js';
import { CLIENT_OPERATIONS_CELL_PRESENTATION_COMMAND } from './client-operations-cell-presentation.pure.js';
import {
  setClientOperationsSetupWarningDismissed,
  setClientOperationsUserHiddenColumns,
  setClientOperationsUserSystemColumnWidth,
} from './client-operations-user-sheet-layout.service.js';
import {
  CLIENT_OPERATIONS_SETUP_WARNING_DISMISSED_COMMAND,
  CLIENT_OPERATIONS_USER_HIDDEN_COLUMNS_COMMAND,
  CLIENT_OPERATIONS_USER_SYSTEM_COLUMN_WIDTH_COMMAND,
} from './client-operations-user-sheet-layout.pure.js';
import {
  ensureClientOperationsPeriodVatObligation,
  executeClientObligationsCommand,
  fileClientOperationsPeriodIncomeTaxAdvanceObligation,
  fileClientOperationsPeriodVatObligation,
} from './client-obligations-tasks-core.service.js';
import {
  attestTaxObligationPaymentFact,
  loadTaxObligationPaymentFactsForClients,
} from '../accounting-base/accounting-base-tax-obligation-payment.service.js';
import {
  isTaxObligationPaymentClassification,
  paymentClassificationIsOutstanding,
} from '../accounting-base/accounting-base-tax-obligation-payment.pure.js';
import {
  emitObligationFiledWorkEvent,
  emitObligationPaymentWorkEvent,
} from './client-obligations-work-engine-bridge.js';
import {
  isFilingNotApplicableStatus,
  isFilingSubmittedStatus,
  parseSelfEmployedNiHandlingMethod,
  paymentAppliesForReportingKind,
  selfEmployedNiActionResolved,
  selfEmployedNiStorageDate,
  type ClientOperationsReportingObligationKind,
} from './client-operations-reporting-dashboard.pure.js';
import { persistSelfEmployedNiMonthSetting } from './client-operations-self-employed-ni-month.service.js';
import { paymentAlreadyConfirmedInFull } from './client-operations-filing-evidence.pure.js';
import {
  assertSelectedTabMatchesObligation,
  attachClientOperationsFilingEvidence,
} from './client-operations-filing-evidence.service.js';

export type RegistryCustomColumnDefinition = {
  id: string;
  organization_id: string;
  key: string;
  label: string;
  data_type: ClientOperationsCustomColumnDataType;
  position: number;
  visible: boolean;
  width_px?: number;
  auto_extend_to_future?: boolean;
  auto_extend_from_period_key?: string | null;
  legacy_baseline_period_key?: string | null;
  legacy_baseline_completed_at?: string | null;
};

export type RegistryCustomColumnValue = {
  client_id: string;
  column_id: string;
  value_text: string | null;
  value_number: number | string | null;
  value_date: string | null;
  value_bool: boolean | null;
};

export type ClientOperationsRegistryCommandBody = {
  command?: string;
  label?: unknown;
  data_type?: unknown;
  column_id?: unknown;
  client_id?: unknown;
  value?: unknown;
  position?: unknown;
  ordered_column_ids?: unknown;
  operational_period_key?: unknown;
  operational_target_date?: unknown;
  tax_year?: unknown;
  label_he?: unknown;
  query?: RegistryQueryInput;
  selected_periods?: unknown;
  auto_extend_to_future?: unknown;
  start_period_key?: unknown;
  auto_extend_from_period_key?: unknown;
  legacy_baseline_period_key?: unknown;
  column_ids?: unknown;
  column_key?: unknown;
  status?: unknown;
  obligation_id?: unknown;
  canonical_id?: unknown;
  payment_classification?: unknown;
  standing_order_active?: unknown;
  handling_method?: unknown;
  confirm_manual_resolution?: unknown;
  evidence_kind?: unknown;
  filing_target?: unknown;
  file_base64?: unknown;
  file_name?: unknown;
  mime_type?: unknown;
  confirm_month_handled?: unknown;
  manual_row_slot?: unknown;
  source_operational_period_key?: unknown;
  target_operational_period_key?: unknown;
  mode?: unknown;
  width_px?: unknown;
  submitted_on?: unknown;
  submitted_at?: unknown;
  confirm_other_tax_year?: unknown;
  files?: unknown;
  instance_id?: unknown;
  cells?: unknown;
  column_keys?: unknown;
  dismissed?: unknown;
  work_year?: unknown;
  work_start_period_key?: unknown;
  expected_sheet_revision?: unknown;
  mutations?: unknown;
};

function assertOrg(ctx: RequestContext): string {
  if (!ctx.organizationId) throw forbidden('Active organization required');
  return ctx.organizationId;
}

function assertEdit(ctx: RequestContext): void {
  if (!ctx.membership?.permissions?.includes('client_operations.edit')) {
    throw forbidden('client_operations.edit permission required');
  }
}

function assertRegistryView(ctx: RequestContext): void {
  const permissions = ctx.membership?.permissions ?? [];
  if (
    !permissions.includes('client_operations.view') &&
    !permissions.includes('client_operations.edit')
  ) {
    throw forbidden('client_operations.view permission required');
  }
}

const PERSONAL_SHEET_LAYOUT_COMMANDS = new Set([
  CLIENT_OPERATIONS_USER_HIDDEN_COLUMNS_COMMAND,
  CLIENT_OPERATIONS_USER_SYSTEM_COLUMN_WIDTH_COMMAND,
  CLIENT_OPERATIONS_SETUP_WARNING_DISMISSED_COMMAND,
]);

/** Commands that may reuse the pre-search materialization (no shared-row mutation). */
export const CLIENT_OPERATIONS_REGISTRY_CACHE_REUSE_CANDIDATE_COMMANDS = new Set<string>([
  'ensure_client_operations_user_column_slots',
  CLIENT_OPERATIONS_CELL_PRESENTATION_COMMAND,
  SAVE_CLIENT_OPERATIONS_HISTORICAL_SHEET_COMMAND,
  UNDO_CLIENT_OPERATIONS_HISTORICAL_SHEET_COMMAND,
  ...PERSONAL_SHEET_LAYOUT_COMMANDS,
]);

const reusedMaterializationResponses = new WeakSet<object>();

export function markClientOperationsRegistryCommandReusedMaterialization(response: object): void {
  reusedMaterializationResponses.add(response);
}

export function clientOperationsRegistryCommandReusedMaterialization(response: object): boolean {
  return reusedMaterializationResponses.has(response);
}

function assertQueryError(error: { message?: string } | null, description: string): void {
  if (error) throw new AppError(500, error.message || description, 'SUPABASE_ERROR');
}

function labelFrom(value: unknown): string {
  const label = typeof value === 'string' ? value.trim() : '';
  if (!label) throw badRequest('label is required');
  if (label.length > 80) throw badRequest('label must be 80 characters or less');
  return label;
}

/** Rename may clear a header back to an unused blank slot (stored as a single space). */
function labelFromAllowBlank(value: unknown): string {
  if (typeof value !== 'string') throw badRequest('label is required');
  const trimmed = value.trim();
  if (trimmed.length > 80) throw badRequest('label must be 80 characters or less');
  return trimmed || ' ';
}

function dataTypeFrom(value: unknown): ClientOperationsCustomColumnDataType {
  if (value === 'text' || value === 'number' || value === 'date' || value === 'boolean') return value;
  throw badRequest('data_type must be text, number, date, or boolean');
}

function idFrom(value: unknown, name: string): string {
  const id = typeof value === 'string' ? value.trim() : '';
  if (!id) throw badRequest(`${name} is required`);
  return id;
}

function optionalIdFrom(value: unknown): string | null {
  const id = typeof value === 'string' ? value.trim() : '';
  return id || null;
}

type RegistryFilingObligationRow = {
  id: string;
  status: string;
  obligation_type: string;
  period_key: string;
  is_active?: boolean | null;
};

async function resolveVatObligationForRegistryFiling(input: {
  ctx: RequestContext;
  orgId: string;
  clientId: string;
  obligationId: string | null;
  operationalPeriodKey: string;
  allowCreate: boolean;
}): Promise<RegistryFilingObligationRow> {
  if (input.obligationId) {
    const { data: existing, error: existingError } = await supabaseAdmin
      .from('client_obligations')
      .select('id, status, obligation_type, period_key, is_active')
      .eq('organization_id', input.orgId)
      .eq('client_id', input.clientId)
      .eq('id', input.obligationId)
      .maybeSingle();
    assertQueryError(existingError, 'Failed to load obligation for registry filing command');
    if (!existing) throw badRequest('obligation not found');
    const row = existing as RegistryFilingObligationRow;
    if (row.is_active === false && !isFilingSubmittedStatus(row.status)) {
      throw badRequest('obligation is not ready to report');
    }
    if (row.is_active === false && isFilingNotApplicableStatus(row.status)) {
      throw badRequest('obligation is not ready to report');
    }
    return row;
  }
  if (!input.allowCreate) throw badRequest('obligation_id is required');
  const ensured = await ensureClientOperationsPeriodVatObligation(input.ctx, {
    clientId: input.clientId,
    operationalPeriodKey: input.operationalPeriodKey,
  });
  if (!ensured.obligation_id) {
    throw badRequest('cannot create VAT obligation for this period', 'VAT_PERIOD_NOT_FILEABLE');
  }
  const { data: created, error: createdError } = await supabaseAdmin
    .from('client_obligations')
    .select('id, status, obligation_type, period_key, is_active')
    .eq('organization_id', input.orgId)
    .eq('client_id', input.clientId)
    .eq('id', ensured.obligation_id)
    .maybeSingle();
  assertQueryError(createdError, 'Failed to load obligation after period ensure');
  if (!created) throw badRequest('obligation not found');
  const row = created as RegistryFilingObligationRow;
  if (row.is_active === false) throw badRequest('obligation is not ready to report');
  return row;
}

function booleanFrom(value: unknown, name: string): boolean {
  if (typeof value !== 'boolean') throw badRequest(`${name} must be boolean`);
  return value;
}

function widthPxFrom(value: unknown): number {
  if (value === null || value === undefined || value === '') throw badRequest('width_px is required');
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(n)) throw badRequest('width_px must be a finite number');
  return clampClientOperationsCustomColumnWidth(n);
}

export async function loadActiveClientOperationsRegistryCustomColumns(orgId: string): Promise<RegistryCustomColumnDefinition[]> {
  const { data, error } = await supabaseAdmin
    .from('client_operations_registry_custom_columns')
    .select('id, organization_id, key, label, data_type, position, visible, width_px')
    .eq('organization_id', orgId)
    .is('archived_at', null)
    .order('position', { ascending: true })
    .order('created_at', { ascending: true });
  assertQueryError(error, 'Failed to load custom registry columns');
  return (data ?? []) as RegistryCustomColumnDefinition[];
}

/** One org-and-client-batched value query; no per-client reads. */
export async function loadClientOperationsRegistryCustomColumnValues(
  orgId: string,
  clientIds: string[]
): Promise<Map<string, RegistryCustomColumnValue>> {
  if (clientIds.length === 0) return new Map();
  const { data, error } = await supabaseAdmin
    .from('client_operations_registry_custom_column_values')
    .select('client_id, column_id, value_text, value_number, value_date, value_bool')
    .eq('organization_id', orgId)
    .in('client_id', clientIds);
  assertQueryError(error, 'Failed to load custom registry column values');
  return new Map(
    ((data ?? []) as RegistryCustomColumnValue[]).map((value) => [`${value.client_id}:${value.column_id}`, value])
  );
}

function valuePayload(dataType: ClientOperationsCustomColumnDataType, value: unknown) {
  const empty = { value_text: null, value_number: null, value_date: null, value_bool: null };
  if (value === null || value === undefined || value === '') return empty;
  if (dataType === 'text') {
    if (typeof value !== 'string') throw badRequest('value must be text');
    return { ...empty, value_text: value };
  }
  if (dataType === 'number') {
    const numberValue = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
    if (!Number.isFinite(numberValue)) throw badRequest('value must be a finite number');
    return { ...empty, value_number: numberValue };
  }
  if (dataType === 'boolean') {
    if (typeof value !== 'boolean') throw badRequest('value must be boolean');
    return { ...empty, value_bool: value };
  }
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw badRequest('value must be YYYY-MM-DD');
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw badRequest('value must be a valid date');
  return { ...empty, value_date: value };
}

async function loadOwnedColumn(orgId: string, rawColumnId: unknown): Promise<RegistryCustomColumnDefinition> {
  const columnId = idFrom(rawColumnId, 'column_id');
  const { data, error } = await supabaseAdmin
    .from('client_operations_registry_custom_columns')
    .select('id, organization_id, key, label, data_type, position, visible, width_px')
    .eq('organization_id', orgId)
    .eq('id', columnId)
    .is('archived_at', null)
    .maybeSingle();
  assertQueryError(error, 'Failed to load custom registry column');
  if (!data) throw forbidden('Custom registry column not found');
  return data as RegistryCustomColumnDefinition;
}

async function uniqueKeyForLabel(orgId: string, label: string): Promise<string> {
  const seed = slugifyCustomColumnKey(label);
  try {
    assertNotSystemColumnKey(seed);
  } catch {
    throw badRequest('Custom column key conflicts with a system registry column');
  }
  const { data, error } = await supabaseAdmin
    .from('client_operations_registry_custom_columns')
    .select('key')
    .eq('organization_id', orgId);
  assertQueryError(error, 'Failed to validate custom column key');
  const used = new Set((data ?? []).map((row: { key: string }) => row.key));
  for (let suffix = 0; suffix < 1000; suffix += 1) {
    const candidate = suffix === 0 ? seed : `${seed.slice(0, 58)}_${suffix}`;
    if (!isSystemRegistryColumnKey(candidate) && !used.has(candidate)) return candidate;
  }
  throw badRequest('Could not allocate a custom column key');
}

/**
 * Idempotent Excel-like user slots: fill remaining capacity up to 10 with blank-header
 * `user_slot_XX` columns. Existing custom columns/labels/values are never overwritten.
 * Safe under concurrent calls (unique key + max-10 trigger).
 */
export async function ensureClientOperationsUserColumnSlots(input: {
  organizationId: string;
  actorUserId: string | null;
}): Promise<{ created_keys: string[]; active_count: number }> {
  const columns = await loadActiveClientOperationsRegistryCustomColumns(input.organizationId);
  const toCreate = planClientOperationsUserSlotKeysToCreate(columns.map((c) => c.key));
  if (toCreate.length === 0) {
    return { created_keys: [], active_count: columns.length };
  }
  const capturedAt = new Date().toISOString();
  const rows = toCreate.map((key, index) => ({
    organization_id: input.organizationId,
    key,
    // Whitespace satisfies DB CHECK(char_length >= 1); UI renders blank header.
    label: ' ',
    data_type: 'text' as const,
    position: columns.length + index,
    visible: true,
    created_by: input.actorUserId,
    created_at: capturedAt,
    updated_at: capturedAt,
  }));
  const { error } = await supabaseAdmin
    .from('client_operations_registry_custom_columns')
    .upsert(rows, { onConflict: 'organization_id,key', ignoreDuplicates: true });
  if (error?.message?.includes('CLIENT_OPERATIONS_CUSTOM_COLUMN_LIMIT')) {
    const afterLimit = await loadActiveClientOperationsRegistryCustomColumns(input.organizationId);
    return { created_keys: [], active_count: afterLimit.length };
  }
  assertQueryError(error, 'Failed to ensure user column slots');
  const after = await loadActiveClientOperationsRegistryCustomColumns(input.organizationId);
  const created = toCreate.filter((key) => after.some((c) => c.key === key));
  return { created_keys: created, active_count: after.length };
}

async function audit(ctx: RequestContext, action: string, entityId: string, payload: Record<string, unknown>) {
  await writeAudit({
    organizationId: assertOrg(ctx),
    actorUserId: ctx.user.id,
    moduleCode: 'client-operations',
    entityType: 'client_operations_registry_custom_column',
    entityId,
    action,
    payload,
  });
}

async function ensureActiveClientInOrg(
  orgId: string,
  clientId: string,
): Promise<{ created_at: string | null }> {
  const { data: client, error: clientError } = await supabaseAdmin
    .from('clients')
    .select('id, created_at')
    .eq('organization_id', orgId)
    .eq('id', clientId)
    .eq('is_archived', false)
    .maybeSingle();
  assertQueryError(clientError, 'Failed to validate client');
  if (!client) throw forbidden('Client not found');
  return client as { created_at: string | null };
}

const INACTIVE_BLOCKED_REGISTRY_COMMANDS = new Set([
  'set_client_operations_custom_column_value',
  'set_material_brought',
  'set_income_tax_advance_material_brought',
  'set_payroll_material_brought',
  'set_annual_report_operational_target_date',
  'open_capital_declaration_instance',
  'set_capital_declaration_operational_target_date',
  'complete_capital_declaration_instance',
  'file_client_operations_annual_report',
  'file_client_operations_capital_declaration',
  'set_ni_deductions_reported_102',
  'set_ni_deductions_reported_100',
  'complete_ni_deductions_126_cycle',
  'set_income_tax_deductions_reported',
  'mark_client_operations_obligation_reported',
  'mark_client_operations_obligation_not_reported',
  'confirm_client_operations_obligation_filed_with_payment',
  'confirm_client_operations_obligation_tax_payment',
  'save_client_operations_self_employed_ni',
  'attach_client_operations_filing_evidence',
  'set_client_operations_cell_manual_status',
  'set_client_operations_manual_row_cell_value',
  'ensure_client_operations_period_vat_obligation',
  'set_client_operations_notes_cell',
]);

async function assertClientOfficeWorkAllowed(
  orgId: string,
  clientId: string,
  operationalPeriodKey?: string | null,
): Promise<void> {
  const { data: client, error } = await supabaseAdmin
    .from('clients')
    .select('id, status, is_archived, ended_at')
    .eq('organization_id', orgId)
    .eq('id', clientId)
    .maybeSingle();
  assertQueryError(error, 'Failed to validate client office status');
  const row = client as {
    status?: string | null;
    is_archived?: boolean;
    ended_at?: string | null;
  } | null;
  if (!row || row.is_archived) throw forbidden('Client not found');
  const periodKey =
    typeof operationalPeriodKey === 'string' && operationalPeriodKey.trim()
      ? operationalPeriodKey.trim()
      : resolveDefaultOperationalPeriodKey();
  const { data: intervalRows, error: intervalError } = await supabaseAdmin
    .from('client_operations_office_inactivity_periods')
    .select('from_period_key, to_period_key')
    .eq('organization_id', orgId)
    .eq('client_id', clientId);
  const intervals: OfficeInactivityInterval[] = [];
  if (intervalError) {
    if (!isSupabaseMissingTableError(intervalError, 'client_operations_office_inactivity_periods')) {
      assertQueryError(intervalError, 'Failed to load office inactivity');
    }
  } else {
    for (const item of intervalRows ?? []) {
      const from = String((item as { from_period_key?: string }).from_period_key ?? '');
      if (!from) continue;
      intervals.push({
        from_period_key: from,
        to_period_key: (item as { to_period_key?: string | null }).to_period_key ?? null,
      });
    }
  }
  if (
    isOfficeWorkInactiveInOperationalPeriod({
      status: row.status,
      ended_at: row.ended_at,
      operationalPeriodKey: periodKey,
      intervals,
    })
  ) {
    throw forbidden('Inactive clients cannot be updated from the working row', 'CLIENT_OFFICE_INACTIVE');
  }
}

async function syncVatMaterialForCurrentPeriod(
  ctx: RequestContext,
  orgId: string,
  clientId: string,
): Promise<void> {
  const { data: taxSettings, error } = await supabaseAdmin
    .from('client_tax_settings')
    .select('vat_frequency')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .maybeSingle();
  assertQueryError(error, 'Failed to load VAT settings');
  const periodKey = resolveVatOperationalReportingPeriodKey({
    vat_frequency: (taxSettings as { vat_frequency?: string | null } | null)?.vat_frequency ?? null,
  });
  if (!periodKey) return;
  await syncVatMaterialWorkEvent(ctx, orgId, clientId, periodKey);
}

function queryFrom(value: unknown): RegistryQueryInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const query = value as Record<string, unknown>;
  return {
    q: typeof query.q === 'string' ? query.q : null,
    sort_by: typeof query.sort_by === 'string' ? query.sort_by : null,
    sort_dir: query.sort_dir === 'asc' || query.sort_dir === 'desc' ? query.sort_dir : null,
    operational_period_key:
      typeof query.operational_period_key === 'string' ? query.operational_period_key : null,
    filter_operational_reporting:
      typeof query.filter_operational_reporting === 'string'
        ? query.filter_operational_reporting
        : null,
    filter_material: typeof query.filter_material === 'string' ? query.filter_material : null,
    filter_payroll: typeof query.filter_payroll === 'string' ? query.filter_payroll : null,
    filter_reporting_type:
      typeof query.filter_reporting_type === 'string' ? query.filter_reporting_type : null,
    filter_business_type:
      typeof query.filter_business_type === 'string' ? query.filter_business_type : null,
    filter_handler: typeof query.filter_handler === 'string' ? query.filter_handler : null,
    filter_reporting_kpi:
      typeof query.filter_reporting_kpi === 'string' ? query.filter_reporting_kpi : null,
    workspace_scope: typeof query.workspace_scope === 'string' ? query.workspace_scope : null,
    workspace_subject_user_id:
      typeof query.workspace_subject_user_id === 'string' ? query.workspace_subject_user_id : null,
  };
}

function operationalPeriodKeyFrom(value: unknown): string {
  if (value !== undefined && value !== null && typeof value !== 'string') {
    throw badRequest('operational_period_key must be YYYY-MM');
  }
  return resolveRegistryOperationalPeriodKey(value);
}

function requiredOperationalPeriodKeyFrom(value: unknown): string {
  if (value == null || (typeof value === 'string' && !value.trim())) {
    throw badRequest('operational_period_key required');
  }
  return operationalPeriodKeyFrom(value);
}

const MATERIAL_REGISTRY_COMMANDS = new Set([
  'set_material_brought',
  'set_income_tax_advance_material_brought',
  'set_payroll_material_brought',
]);

const OPERATIONAL_DATE_REGISTRY_COMMANDS = new Set([
  'set_annual_report_operational_target_date',
  'open_capital_declaration_instance',
  'set_capital_declaration_operational_target_date',
  'complete_capital_declaration_instance',
  'file_client_operations_annual_report',
  'file_client_operations_capital_declaration',
]);

const NI_DEDUCTIONS_REGISTRY_COMMANDS = new Set([
  'set_ni_deductions_reported_102',
  'set_ni_deductions_reported_100',
  'complete_ni_deductions_126_cycle',
]);

const INCOME_TAX_DEDUCTIONS_REGISTRY_COMMANDS = new Set([
  'set_income_tax_deductions_reported',
]);

function vatFilingCreateAllowed(body: Record<string, unknown>, command: string): boolean {
  if (
    command !== 'mark_client_operations_obligation_reported' &&
    command !== 'confirm_client_operations_obligation_filed_with_payment'
  ) {
    return false;
  }
  const kind = String(body.kind ?? '').trim();
  const canonicalId = String(body.canonical_id ?? '').trim();
  return (
    kind === 'vat' ||
    canonicalId.startsWith('vat_report::') ||
    canonicalId.startsWith('exempt_declaration::') ||
    canonicalId.startsWith('osek_patur_declaration::')
  );
}

function incomeTaxAdvanceFilingCreateAllowed(body: Record<string, unknown>, command: string): boolean {
  if (
    command !== 'mark_client_operations_obligation_reported' &&
    command !== 'confirm_client_operations_obligation_filed_with_payment'
  ) {
    return false;
  }
  const kind = String(body.kind ?? '').trim();
  const canonicalId = String(body.canonical_id ?? '').trim();
  return kind === 'income_tax_advance' || canonicalId.startsWith('income_tax_advance::');
}

const FILING_REGISTRY_COMMANDS = new Set([
  'mark_client_operations_obligation_reported',
  'mark_client_operations_obligation_not_reported',
  'confirm_client_operations_obligation_filed_with_payment',
  'confirm_client_operations_obligation_tax_payment',
  'save_client_operations_self_employed_ni',
  'attach_client_operations_filing_evidence',
  'ensure_client_operations_period_vat_obligation',
]);

function reportingKindFromObligationType(
  obligationType: string,
): ClientOperationsReportingObligationKind | null {
  switch (obligationType) {
    case 'vat_report':
    case 'exempt_declaration':
    case 'osek_patur_declaration':
      return 'vat';
    case 'income_tax_advance':
      return 'income_tax_advance';
    case 'payroll_data':
    case 'payroll_submission':
      return 'payroll';
    case 'national_insurance_self_employed_payment':
      return 'national_insurance';
    case 'income_tax_deductions':
      return 'income_tax_deductions';
    case 'annual_report':
      return 'annual';
    default:
      return null;
  }
}

const MATERIAL_NOT_APPLICABLE_CODE = 'CLIENT_OPERATIONS_MATERIAL_NOT_APPLICABLE';
const PAYROLL_NOT_APPLICABLE_CODE = 'CLIENT_OPERATIONS_PAYROLL_NOT_APPLICABLE';
const INCOME_TAX_ADVANCE_NOT_APPLICABLE_CODE = 'CLIENT_OPERATIONS_INCOME_TAX_ADVANCE_NOT_APPLICABLE';
const NI_DEDUCTIONS_NOT_APPLICABLE_CODE = 'CLIENT_OPERATIONS_NI_DEDUCTIONS_NOT_APPLICABLE';
const INCOME_TAX_DEDUCTIONS_NOT_DUE_CODE = 'CLIENT_OPERATIONS_INCOME_TAX_DEDUCTIONS_NOT_DUE';

function rejectUnlessMaterialMarkAllowed(input: {
  intendedValue: boolean;
  obligationDue: boolean;
  code: string;
  message: string;
}): void {
  if (decideMaterialMarkCommandEligibility(input) === 'allow') return;
  throw badRequest(input.message, input.code);
}

async function loadMaterialCommandObligation(input: {
  orgId: string;
  clientId: string;
  operationalPeriodKey: string;
}): Promise<RegistryObligationSemantics> {
  const client = await ensureActiveClientInOrg(input.orgId, input.clientId);
  const [{ data: profile, error: profileError }, { data: tax, error: taxError }] = await Promise.all([
    supabaseAdmin
      .from('client_operational_profiles')
      .select('payroll_flag, business_type')
      .eq('organization_id', input.orgId)
      .eq('client_id', input.clientId)
      .maybeSingle(),
    supabaseAdmin
      .from('client_tax_settings')
      .select(
        'vat_type, vat_frequency, income_tax_advance_enabled, income_tax_advance_frequency, income_tax_deductions_enabled, income_tax_deductions_file_number, income_tax_deductions_frequency, income_tax_deductions_handling, national_insurance_type, national_insurance_monthly_amount, national_insurance_deductions_file_number',
      )
      .eq('organization_id', input.orgId)
      .eq('client_id', input.clientId)
      .maybeSingle(),
  ]);
  assertQueryError(profileError, 'Failed to load operational profile');
  assertQueryError(taxError, 'Failed to load tax settings');
  const live = {
    vat_type: tax?.vat_type ?? null,
    vat_frequency: tax?.vat_frequency ?? null,
    payroll_flag: profile?.payroll_flag ?? null,
    income_tax_advance_enabled: tax?.income_tax_advance_enabled ?? null,
    income_tax_advance_frequency: tax?.income_tax_advance_frequency ?? null,
    income_tax_deductions_enabled: tax?.income_tax_deductions_enabled ?? null,
    income_tax_deductions_file_number: tax?.income_tax_deductions_file_number ?? null,
    income_tax_deductions_frequency: tax?.income_tax_deductions_frequency ?? null,
    income_tax_deductions_handling: tax?.income_tax_deductions_handling ?? null,
    national_insurance_type: tax?.national_insurance_type ?? null,
    national_insurance_monthly_amount: tax?.national_insurance_monthly_amount ?? null,
    national_insurance_deductions_file_number:
      tax?.national_insurance_deductions_file_number ?? null,
  };
  const existing = await loadPeriodApplicabilitySnapshots({
    organizationId: input.orgId,
    operationalPeriodKey: input.operationalPeriodKey,
    clientIds: [input.clientId],
  });
  const snapshots = await ensurePeriodApplicabilitySnapshots({
    organizationId: input.orgId,
    operationalPeriodKey: input.operationalPeriodKey,
    existing,
    sources: [{
      client_id: input.clientId,
      client_created_at: client.created_at,
      inputs: live,
    }],
  });
  const obligation = resolveRegistryObligationSemantics({
    periodKey: input.operationalPeriodKey,
    openPeriodKey: resolveDefaultOperationalPeriodKey(),
    live,
    snapshot: snapshots.get(input.clientId) ?? null,
    business_type: profile?.business_type ?? null,
  });
  const closures = await loadDeductionFileClosureIntervals({
    organizationId: input.orgId,
    clientIds: [input.clientId],
  });
  const itdClosed = deductionFileClosedForPeriod(
    input.operationalPeriodKey,
    deductionFileClosureForClient(closures, input.clientId, 'income_tax_deductions'),
  );
  const niClosed = deductionFileClosedForPeriod(
    input.operationalPeriodKey,
    deductionFileClosureForClient(closures, input.clientId, 'national_insurance_deductions'),
  );
  return {
    ...obligation,
    income_tax_deductions: itdClosed
      ? { ...obligation.income_tax_deductions, configured: false, due: false }
      : obligation.income_tax_deductions,
    national_insurance_deductions: niClosed
      ? { ...obligation.national_insurance_deductions, due: false }
      : obligation.national_insurance_deductions,
  };
}

function incrementalRegistryClientId(
  command: string,
  body: ClientOperationsRegistryCommandBody,
): string | null {
  if (!SINGLE_CLIENT_REGISTRY_REFRESH_COMMANDS.has(command)) return null;
  const clientId = typeof body.client_id === 'string' ? body.client_id.trim() : '';
  return clientId || null;
}

export async function executeClientOperationsRegistryCommand(
  ctx: RequestContext,
  body: ClientOperationsRegistryCommandBody
) {
  const timer = clientOperationsStageTimer();
  const orgId = assertOrg(ctx);
  const command = typeof body.command === 'string' ? body.command : '';
  if (PERSONAL_SHEET_LAYOUT_COMMANDS.has(command)) {
    assertRegistryView(ctx);
  } else {
    assertEdit(ctx);
  }
  let reuseMaterializationCache = false;

  // Client-scoped registry commands must obey assignment ACL before any write.
  if (body.client_id !== undefined && body.client_id !== null && String(body.client_id).trim() !== '') {
    await assertCanAccessClientFromContext(ctx, idFrom(body.client_id, 'client_id'));
    if (INACTIVE_BLOCKED_REGISTRY_COMMANDS.has(command)) {
      const periodKey =
        typeof body.operational_period_key === 'string'
          ? body.operational_period_key
          : typeof body.query?.operational_period_key === 'string'
            ? body.query.operational_period_key
            : null;
      await assertClientOfficeWorkAllowed(orgId, idFrom(body.client_id, 'client_id'), periodKey);
    }
  }

  if (command === SET_CLIENT_OPERATIONS_OFFICE_WORK_START_COMMAND) {
    const [persistedPeriodKeys, existingWorkStartPeriodKey] = await Promise.all([
      listKnownOperationalPeriodKeys(orgId),
      loadOfficeWorkStartPeriodKey(orgId),
    ]);
    let decision = decideSetOfficeWorkStart({
      workStartPeriodKey: body.work_start_period_key,
      persistedPeriodKeys,
      existingWorkStartPeriodKey,
    });
    if (!decision.ok && decision.code === 'OFFICE_ALREADY_HAS_PERIODS') {
      if (!roleHasOfficeAdministration(ctx.membership?.roleCode)) {
        throw forbidden(
          'Only Owner or Admin may confirm legacy office work start',
          'LEGACY_WORK_START_CONFIRMATION_FORBIDDEN',
        );
      }
      decision = decideConfirmLegacyOfficeWorkStart({
        workStartPeriodKey: body.work_start_period_key,
        persistedPeriodKeys,
        existingWorkStartPeriodKey,
      });
    }
    if (!decision.ok) {
      if (decision.code === 'WORK_START_IMMUTABLE') {
        throw conflict('Office work start cannot be changed', decision.code);
      }
      throw badRequest(
        decision.code === 'OFFICE_ALREADY_HAS_PERIODS'
          ? 'Existing offices keep persisted periods; work start is not backfilled'
          : decision.code === 'LEGACY_WORK_START_NOT_AMBIGUOUS'
            ? 'This office already has a contiguous first year; work start is recorded automatically'
            : decision.code === 'LEGACY_WORK_START_YEAR_MISMATCH'
              ? 'Legacy work start must be a month of the first opened work year'
              : 'work_start_period_key is invalid',
        decision.code,
      );
    }
    if (!decision.already_set) {
      await persistOfficeWorkStartPeriodKey({
        organizationId: orgId,
        workStartPeriodKey: decision.work_start_period_key,
      });
    }
    if (decision.period_keys.length) {
      await insertOpenedWorkYearPeriodKeys({
        organizationId: orgId,
        workYear: decision.work_year,
        periodKeys: decision.period_keys,
        actorUserId: ctx.user.id,
      });
    }
    if (decision.legacy_confirm) {
      const knownAfterConfirm = [...new Set([...persistedPeriodKeys, ...decision.period_keys])].sort();
      const extraGroups = listIncompleteOpenedWorkYearIdentityGroups({
        knownPeriodKeys: knownAfterConfirm,
        workStartPeriodKey: decision.work_start_period_key,
      });
      for (const group of extraGroups) {
        await insertOpenedWorkYearPeriodKeys({
          organizationId: orgId,
          workYear: group.work_year,
          periodKeys: group.period_keys,
          actorUserId: ctx.user.id,
        });
      }
    }
    if (!decision.already_set) {
      await writeAudit({
        organizationId: orgId,
        actorUserId: ctx.user.id,
        moduleCode: 'client-operations',
        entityType: 'organization',
        entityId: orgId,
        action: AUDIT_ACTIONS.CLIENT_OPERATIONS_OFFICE_WORK_START_SET,
        payload: {
          work_start_period_key: decision.work_start_period_key,
          work_year: decision.work_year,
          period_keys: decision.period_keys,
        },
      });
    }
    const knownAfter = [...new Set([...persistedPeriodKeys, ...decision.period_keys])].sort();
    const landing = resolveWorkYearLandingPeriodKey({
      workYear: decision.work_year,
      knownPeriodKeys: knownAfter,
      defaultPeriodKey: resolveDefaultOperationalPeriodKey(),
      workStartPeriodKey: decision.work_start_period_key,
    });
    if (landing) {
      body.operational_period_key = landing;
    }
  } else if (command === OPEN_CLIENT_OPERATIONS_WORK_YEAR_COMMAND) {
    const [knownPeriodKeys, workStartPeriodKey] = await Promise.all([
      listKnownOperationalPeriodKeys(orgId),
      loadOfficeWorkStartPeriodKey(orgId),
    ]);
    const decision = decideOpenClientOperationsWorkYear({
      requestedYear: body.work_year,
      knownPeriodKeys,
      workStartPeriodKey,
    });
    if (!decision.ok) {
      throw badRequest(
        decision.code === 'WORK_YEAR_SKIP_NOT_ALLOWED'
          ? 'Work years cannot be skipped'
          : decision.code === 'WORK_START_NOT_CONFIGURED'
            ? 'Office work start is not configured'
            : decision.code === 'WORK_YEAR_BEFORE_START'
              ? 'Work year is before office work start'
              : 'work_year is invalid',
        decision.code,
      );
    }
    if (decision.period_keys.length) {
      await insertOpenedWorkYearPeriodKeys({
        organizationId: orgId,
        workYear: decision.work_year,
        periodKeys: decision.period_keys,
        actorUserId: ctx.user.id,
      });
      await writeAudit({
        organizationId: orgId,
        actorUserId: ctx.user.id,
        moduleCode: 'client-operations',
        entityType: 'client_operations_work_year',
        entityId: String(decision.work_year),
        action: AUDIT_ACTIONS.CLIENT_OPERATIONS_WORK_YEAR_OPENED,
        payload: {
          work_year: decision.work_year,
          already_open: decision.already_open,
          period_keys: decision.period_keys,
        },
      });
    }
    const knownAfter = [...new Set([...knownPeriodKeys, ...decision.period_keys])].sort();
    const landing = resolveWorkYearLandingPeriodKey({
      workYear: decision.work_year,
      knownPeriodKeys: knownAfter,
      defaultPeriodKey: resolveDefaultOperationalPeriodKey(),
      workStartPeriodKey,
    });
    if (landing) {
      body.operational_period_key = landing;
    }
  } else if (command === COMPLETE_CLIENT_OPERATIONS_INCOMPLETE_WORK_YEARS_COMMAND) {
    const [knownPeriodKeys, loadedWorkStartPeriodKey] = await Promise.all([
      listKnownOperationalPeriodKeys(orgId),
      loadOfficeWorkStartPeriodKey(orgId),
    ]);
    const groups = listIncompleteOpenedWorkYearIdentityGroups({
      knownPeriodKeys,
      workStartPeriodKey: loadedWorkStartPeriodKey,
    });
    let recordedWorkStartPeriodKey: string | null = null;
    if (!loadedWorkStartPeriodKey) {
      const unambiguous = resolveUnambiguousFirstYearWorkStartPeriodKey(knownPeriodKeys);
      if (unambiguous) {
        await persistOfficeWorkStartPeriodKey({
          organizationId: orgId,
          workStartPeriodKey: unambiguous,
        });
        recordedWorkStartPeriodKey = unambiguous;
      }
    }
    for (const group of groups) {
      await insertOpenedWorkYearPeriodKeys({
        organizationId: orgId,
        workYear: group.work_year,
        periodKeys: group.period_keys,
        actorUserId: ctx.user.id,
      });
    }
    if (groups.length || recordedWorkStartPeriodKey) {
      await writeAudit({
        organizationId: orgId,
        actorUserId: ctx.user.id,
        moduleCode: 'client-operations',
        entityType: 'client_operations_work_year',
        entityId: groups.map((group) => String(group.work_year)).join(',') || recordedWorkStartPeriodKey,
        action: AUDIT_ACTIONS.CLIENT_OPERATIONS_INCOMPLETE_WORK_YEARS_COMPLETED,
        payload: {
          recorded_work_start_period_key: recordedWorkStartPeriodKey,
          groups: groups.map((group) => ({
            work_year: group.work_year,
            period_keys: group.period_keys,
          })),
        },
      });
    }
  } else if (
    command === SAVE_CLIENT_OPERATIONS_HISTORICAL_SHEET_COMMAND ||
    command === UNDO_CLIENT_OPERATIONS_HISTORICAL_SHEET_COMMAND
  ) {
    const operationalPeriodKey = operationalPeriodKeyFrom(
      body.operational_period_key ??
        (body.query as { operational_period_key?: unknown } | undefined)?.operational_period_key,
    );
    const [workStartPeriodKey, protectedWorkingPeriodKeys] = await Promise.all([
      loadOfficeWorkStartPeriodKey(orgId),
      listProtectedWorkingPeriodKeys(orgId),
    ]);
    if (command === SAVE_CLIENT_OPERATIONS_HISTORICAL_SHEET_COMMAND) {
      await saveClientOperationsHistoricalSheet({
        ctx,
        organizationId: orgId,
        operationalPeriodKey,
        expectedSheetRevision: body.expected_sheet_revision,
        mutations: body.mutations,
        workStartPeriodKey,
        protectedWorkingPeriodKeys,
      });
    } else {
      await undoClientOperationsHistoricalSheet({
        ctx,
        organizationId: orgId,
        operationalPeriodKey,
        expectedSheetRevision: body.expected_sheet_revision,
        workStartPeriodKey,
        protectedWorkingPeriodKeys,
      });
    }
    body.operational_period_key = operationalPeriodKey;
  } else if (command === 'create_client_operations_custom_column') {
    // Legacy create path: still max-10 + unique keys. Excel UX prefers ensure slots;
    // re-check count immediately before insert to reduce double-submit duplicates.
    const columns = await loadActiveClientOperationsRegistryCustomColumns(orgId);
    if (columns.length >= CLIENT_OPERATIONS_CUSTOM_COLUMNS_MAX) {
      throw new AppError(409, 'Custom column limit reached', 'CLIENT_OPERATIONS_CUSTOM_COLUMN_LIMIT');
    }
    const label = labelFrom(body.label);
    const data_type = dataTypeFrom(body.data_type);
    const key = await uniqueKeyForLabel(orgId, label);
    const latest = await loadActiveClientOperationsRegistryCustomColumns(orgId);
    if (latest.length >= CLIENT_OPERATIONS_CUSTOM_COLUMNS_MAX) {
      throw new AppError(409, 'Custom column limit reached', 'CLIENT_OPERATIONS_CUSTOM_COLUMN_LIMIT');
    }
    const { data, error } = await supabaseAdmin
      .from('client_operations_registry_custom_columns')
      .insert({
        organization_id: orgId,
        key,
        label,
        data_type,
        position: latest.length,
        visible: true,
        created_by: ctx.user.id,
      })
      .select('id')
      .single();
    if (error?.message.includes('CLIENT_OPERATIONS_CUSTOM_COLUMN_LIMIT')) {
      throw new AppError(409, 'Custom column limit reached', 'CLIENT_OPERATIONS_CUSTOM_COLUMN_LIMIT');
    }
    if (error?.code === '23505') {
      // Unique (organization_id, key) — concurrent duplicate create; return aggregate only.
    } else {
      assertQueryError(error, 'Failed to create custom registry column');
      if (!data) throw new AppError(500, 'Custom registry column was not returned after create', 'SUPABASE_ERROR');
      const createdId = (data as { id: string }).id;
      await ensureVisibilityRowForPeriod({
        organizationId: orgId,
        columnId: createdId,
        operationalPeriodKey: operationalPeriodKeyFrom(body.operational_period_key),
        actorUserId: ctx.user.id,
      });
      await audit(ctx, AUDIT_ACTIONS.CLIENT_OPERATIONS_CUSTOM_COLUMN_CREATED, createdId, { key, label, data_type });
    }
  } else if (command === 'ensure_client_operations_user_column_slots') {
    const ensured = await ensureClientOperationsUserColumnSlots({
      organizationId: orgId,
      actorUserId: ctx.user.id,
    });
    if (ensured.created_keys.length) {
      await audit(ctx, AUDIT_ACTIONS.CLIENT_OPERATIONS_CUSTOM_COLUMN_CREATED, 'user_slots', {
        created_keys: ensured.created_keys,
        active_count: ensured.active_count,
      });
    } else {
      reuseMaterializationCache = true;
    }
  } else if (command === 'rename_client_operations_custom_column') {
    const column = await loadOwnedColumn(orgId, body.column_id);
    const label = labelFromAllowBlank(body.label);
    const { error } = await supabaseAdmin
      .from('client_operations_registry_custom_columns')
      .update({ label, updated_at: new Date().toISOString() })
      .eq('organization_id', orgId)
      .eq('id', column.id);
    assertQueryError(error, 'Failed to rename custom registry column');
    await audit(ctx, AUDIT_ACTIONS.CLIENT_OPERATIONS_CUSTOM_COLUMN_RENAMED, column.id, { key: column.key, before: column.label, after: label });
  } else if (command === 'set_client_operations_custom_column_width') {
    const column = await loadOwnedColumn(orgId, body.column_id);
    const widthPx = widthPxFrom(body.width_px);
    const { error } = await supabaseAdmin
      .from('client_operations_registry_custom_columns')
      .update({ width_px: widthPx, updated_at: new Date().toISOString() })
      .eq('organization_id', orgId)
      .eq('id', column.id);
    assertQueryError(error, 'Failed to set custom registry column width');
    await audit(ctx, AUDIT_ACTIONS.CLIENT_OPERATIONS_CUSTOM_COLUMN_WIDTH_SET, column.id, {
      key: column.key,
      before: column.width_px ?? null,
      after: widthPx,
    });
  } else if (command === 'hide_client_operations_custom_column' || command === 'show_client_operations_custom_column') {
    const column = await loadOwnedColumn(orgId, body.column_id);
    const visible = command === 'show_client_operations_custom_column';
    const { error } = await supabaseAdmin
      .from('client_operations_registry_custom_columns')
      .update({ visible, updated_at: new Date().toISOString() })
      .eq('organization_id', orgId)
      .eq('id', column.id);
    assertQueryError(error, 'Failed to update custom registry column visibility');
    await audit(ctx, visible ? AUDIT_ACTIONS.CLIENT_OPERATIONS_CUSTOM_COLUMN_SHOWN : AUDIT_ACTIONS.CLIENT_OPERATIONS_CUSTOM_COLUMN_HIDDEN, column.id, { key: column.key });
  } else if (command === 'reorder_client_operations_custom_column') {
    const columns = await loadActiveClientOperationsRegistryCustomColumns(orgId);
    let orderedIds: string[];
    if (Array.isArray(body.ordered_column_ids)) {
      orderedIds = body.ordered_column_ids.map((id) => idFrom(id, 'ordered_column_ids item'));
      const expected = new Set(columns.map((column) => column.id));
      if (orderedIds.length !== columns.length || new Set(orderedIds).size !== columns.length || orderedIds.some((id) => !expected.has(id))) {
        throw badRequest('ordered_column_ids must include every active custom column exactly once');
      }
    } else {
      const columnId = idFrom(body.column_id, 'column_id');
      const requestedPosition = Number(body.position);
      if (!Number.isInteger(requestedPosition)) throw badRequest('position must be an integer');
      const without = columns.filter((column) => column.id !== columnId);
      if (without.length === columns.length) throw forbidden('Custom registry column not found');
      without.splice(Math.max(0, Math.min(requestedPosition, without.length)), 0, columns.find((column) => column.id === columnId)!);
      orderedIds = without.map((column) => column.id);
    }
    const updates = await Promise.all(
      orderedIds.map((id, position) =>
        supabaseAdmin
          .from('client_operations_registry_custom_columns')
          .update({ position, updated_at: new Date().toISOString() })
          .eq('organization_id', orgId)
          .eq('id', id)
      )
    );
    for (const update of updates) assertQueryError(update.error, 'Failed to reorder custom registry columns');
    await audit(ctx, AUDIT_ACTIONS.CLIENT_OPERATIONS_CUSTOM_COLUMN_REORDERED, orderedIds[0] ?? 'registry', { ordered_column_ids: orderedIds });
  } else if (command === 'set_client_operations_custom_column_value') {
    const column = await loadOwnedColumn(orgId, body.column_id);
    const clientId = idFrom(body.client_id, 'client_id');
    await ensureActiveClientInOrg(orgId, clientId);
    const operationalPeriodKey = operationalPeriodKeyFrom(body.operational_period_key);
    const values = valuePayload(column.data_type, body.value);
    await setPeriodCustomColumnValue({
      organizationId: orgId,
      clientId,
      columnId: column.id,
      operationalPeriodKey,
      values,
      actorUserId: ctx.user.id,
      columnKey: column.key,
    });
  } else if (command === CLIENT_OPERATIONS_CELL_PRESENTATION_COMMAND) {
    const operationalPeriodKey = operationalPeriodKeyFrom(
      body.operational_period_key ??
        (body.query as { operational_period_key?: unknown } | undefined)?.operational_period_key,
    );
    await setClientOperationsCellPresentationsBulk({
      ctx,
      organizationId: orgId,
      operationalPeriodKey,
      cells: body.cells,
    });
    // Personal overlay is attached after the shared materialization cache.
    reuseMaterializationCache = true;
  } else if (command === CLIENT_OPERATIONS_USER_HIDDEN_COLUMNS_COMMAND) {
    await setClientOperationsUserHiddenColumns({
      ctx,
      organizationId: orgId,
      columnKeys: body.column_keys,
    });
    reuseMaterializationCache = true;
  } else if (command === CLIENT_OPERATIONS_USER_SYSTEM_COLUMN_WIDTH_COMMAND) {
    await setClientOperationsUserSystemColumnWidth({
      ctx,
      organizationId: orgId,
      columnKey: body.column_key,
      widthPx: body.width_px,
    });
    reuseMaterializationCache = true;
  } else if (command === CLIENT_OPERATIONS_SETUP_WARNING_DISMISSED_COMMAND) {
    await setClientOperationsSetupWarningDismissed({
      ctx,
      organizationId: orgId,
      dismissed: body.dismissed,
    });
    reuseMaterializationCache = true;
  } else if (command === 'set_client_operations_cell_manual_status') {
    const clientId = idFrom(body.client_id, 'client_id');
    await ensureActiveClientInOrg(orgId, clientId);
    const operationalPeriodKey = operationalPeriodKeyFrom(body.operational_period_key);
    const columnKey = typeof body.column_key === 'string' ? body.column_key.trim() : '';
    if (!columnKey) throw badRequest('column_key is required');
    const statusRaw = body.status;
    const status =
      statusRaw === null || statusRaw === undefined || statusRaw === ''
        ? null
        : isValidClientOperationsManualCellStatus(statusRaw)
          ? statusRaw
          : (() => {
              throw badRequest('status must be ready | sent_for_approval | completed | null');
            })();
    const extended = await loadActiveCustomColumnsExtended(orgId);
    const isCustomColumn = extended.some((c) => c.key === columnKey && c.visible !== false);
    const allowedStatuses = await resolveAllowedManualStatusesForWrite({
      organizationId: orgId,
      clientId,
      operationalPeriodKey,
      columnKey,
      isCustomColumn,
    });
    if (!allowedStatuses.length) throw forbidden('Cell is not eligible for manual status');
    await setClientOperationsCellManualStatus({
      ctx,
      organizationId: orgId,
      clientId,
      operationalPeriodKey,
      columnKey,
      status,
      allowedStatuses,
    });
  } else if (command === 'set_client_operations_custom_column_period_settings') {
    const extended = await loadActiveCustomColumnsExtended(orgId);
    const columnId = idFrom(body.column_id, 'column_id');
    const column = extended.find((c) => c.id === columnId);
    if (!column) throw forbidden('Custom registry column not found');
    const selectedPeriods = Array.isArray(body.selected_periods)
      ? body.selected_periods.map((p) => String(p ?? ''))
      : [];
    await setCustomColumnPeriodSettings({
      ctx,
      organizationId: orgId,
      column,
      selectedPeriodKey: operationalPeriodKeyFrom(
        body.operational_period_key ?? (body.query as { operational_period_key?: unknown } | undefined)?.operational_period_key,
      ),
      selectedPeriods,
      autoExtendToFuture: booleanFrom(body.auto_extend_to_future ?? false, 'auto_extend_to_future'),
      startPeriodKey:
        body.start_period_key == null || body.start_period_key === ''
          ? body.auto_extend_from_period_key == null || body.auto_extend_from_period_key === ''
            ? null
            : String(body.auto_extend_from_period_key)
          : String(body.start_period_key),
      legacyBaselinePeriodKey:
        body.legacy_baseline_period_key == null || body.legacy_baseline_period_key === ''
          ? null
          : String(body.legacy_baseline_period_key),
    });
  } else if (command === 'initialize_client_operations_user_columns_for_period') {
    const extended = await loadActiveCustomColumnsExtended(orgId);
    const periodKey = operationalPeriodKeyFrom(body.operational_period_key);
    const columnIds = Array.isArray(body.column_ids) ? body.column_ids.map((id) => String(id ?? '')) : [];
    await initializeUserColumnsForPeriod({
      ctx,
      organizationId: orgId,
      operationalPeriodKey: periodKey,
      columnIds,
      allColumns: extended,
    });
  } else if (command === 'set_material_brought') {
    const clientId = idFrom(body.client_id, 'client_id');
    const value = booleanFrom(body.value, 'value');
    const operationalPeriodKey = operationalPeriodKeyFrom(body.operational_period_key);
    const obligation = await loadMaterialCommandObligation({
      orgId,
      clientId,
      operationalPeriodKey,
    });
    rejectUnlessMaterialMarkAllowed({
      intendedValue: value,
      obligationDue: obligation.vat.due,
      code: MATERIAL_NOT_APPLICABLE_CODE,
      message: 'Material brought is not applicable for this period',
    });
    await upsertPeriodMaterialFact({
      ctx,
      organizationId: orgId,
      clientId,
      operationalPeriodKey,
      materialBrought: value,
    });
    if (operationalPeriodKey === resolveDefaultOperationalPeriodKey()) {
      const { error } = await supabaseAdmin
        .from('client_operational_profiles')
        .upsert(
          {
            organization_id: orgId,
            client_id: clientId,
            material_brought_flag: value,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'organization_id,client_id' },
        );
      assertQueryError(error, 'Failed to mirror material brought flag');
    }
    await audit(ctx, AUDIT_ACTIONS.CLIENT_OPERATIONS_MATERIAL_BROUGHT_SET, clientId, {
      client_id: clientId,
      operational_period_key: operationalPeriodKey,
      material_brought: value,
    });
    if (!value && operationalPeriodKey === resolveDefaultOperationalPeriodKey()) {
      await syncVatMaterialForCurrentPeriod(ctx, orgId, clientId);
    }
  } else if (command === 'set_income_tax_advance_material_brought') {
    const clientId = idFrom(body.client_id, 'client_id');
    const value = booleanFrom(body.value, 'value');
    const operationalPeriodKey = operationalPeriodKeyFrom(body.operational_period_key);
    const obligation = await loadMaterialCommandObligation({
      orgId,
      clientId,
      operationalPeriodKey,
    });
    rejectUnlessMaterialMarkAllowed({
      intendedValue: value,
      obligationDue: obligation.income_tax_advance.due,
      code: INCOME_TAX_ADVANCE_NOT_APPLICABLE_CODE,
      message: 'Income tax advance material is not applicable for this period',
    });
    await upsertPeriodIncomeTaxAdvanceMaterialFact({
      ctx,
      organizationId: orgId,
      clientId,
      operationalPeriodKey,
      incomeTaxAdvanceMaterialBrought: value,
    });
    if (operationalPeriodKey === resolveDefaultOperationalPeriodKey()) {
      const { error } = await supabaseAdmin
        .from('client_operational_profiles')
        .upsert(
          {
            organization_id: orgId,
            client_id: clientId,
            income_data_received_flag: value,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'organization_id,client_id' },
        );
      assertQueryError(error, 'Failed to mirror income data received flag');
    }
    await audit(ctx, AUDIT_ACTIONS.CLIENT_OPERATIONS_INCOME_TAX_ADVANCE_MATERIAL_BROUGHT_SET, clientId, {
      client_id: clientId,
      operational_period_key: operationalPeriodKey,
      income_tax_advance_material_brought: value,
    });
  } else if (command === 'set_payroll_material_brought') {
    const clientId = idFrom(body.client_id, 'client_id');
    const value = booleanFrom(body.value, 'value');
    const operationalPeriodKey = operationalPeriodKeyFrom(body.operational_period_key);
    const obligation = await loadMaterialCommandObligation({
      orgId,
      clientId,
      operationalPeriodKey,
    });
    rejectUnlessMaterialMarkAllowed({
      intendedValue: value,
      obligationDue: obligation.payroll.due,
      code: PAYROLL_NOT_APPLICABLE_CODE,
      message: 'Payroll material is not applicable for this period',
    });
    const payrollPeriodKey = mapOperationalPeriodKeyToPayrollPeriodKey(operationalPeriodKey);
    await setPayrollPeriodSalaryDataReceived({
      organizationId: orgId,
      clientId,
      payrollPeriodKey,
      enabled: value,
    });
    await audit(ctx, AUDIT_ACTIONS.CLIENT_OPERATIONS_PAYROLL_MATERIAL_BROUGHT_SET, clientId, {
      client_id: clientId,
      operational_period_key: operationalPeriodKey,
      payroll_period_key: payrollPeriodKey,
      salary_data_received: value,
    });
  } else if (command === 'set_annual_report_operational_target_date') {
    await setAnnualReportOperationalTargetDate({
      ctx,
      clientId: idFrom(body.client_id, 'client_id'),
      operationalPeriodKey: operationalPeriodKeyFrom(body.operational_period_key),
      operationalTargetDate: body.operational_target_date,
    });
  } else if (command === 'open_capital_declaration_instance') {
    await openCapitalDeclarationInstance({
      ctx,
      clientId: idFrom(body.client_id, 'client_id'),
      taxYear: body.tax_year,
      labelHe: body.label_he,
    });
  } else if (command === 'set_capital_declaration_operational_target_date') {
    await setCapitalDeclarationOperationalTargetDate({
      ctx,
      clientId: idFrom(body.client_id, 'client_id'),
      operationalPeriodKey: operationalPeriodKeyFrom(body.operational_period_key),
      operationalTargetDate: body.operational_target_date,
    });
  } else if (command === 'complete_capital_declaration_instance') {
    await completeCapitalDeclarationInstance({
      ctx,
      clientId: idFrom(body.client_id, 'client_id'),
    });
  } else if (command === 'file_client_operations_annual_report') {
    await fileClientOperationsAnnualReport({
      ctx,
      clientId: idFrom(body.client_id, 'client_id'),
      operationalPeriodKey: operationalPeriodKeyFrom(body.operational_period_key),
      taxYear: body.tax_year,
      submittedOn: body.submitted_on ?? body.submitted_at,
      confirmOtherTaxYear: body.confirm_other_tax_year,
      files: body.files,
    });
  } else if (command === 'file_client_operations_capital_declaration') {
    await fileClientOperationsCapitalDeclaration({
      ctx,
      clientId: idFrom(body.client_id, 'client_id'),
      operationalPeriodKey: operationalPeriodKeyFrom(body.operational_period_key),
      instanceId: body.instance_id,
      submittedOn: body.submitted_on ?? body.submitted_at,
      files: body.files,
    });
  } else if (command === 'set_ni_deductions_reported_102' || command === 'set_ni_deductions_reported_100') {
    const clientId = idFrom(body.client_id, 'client_id');
    const operationalPeriodKey = operationalPeriodKeyFrom(body.operational_period_key);
    const enabled = booleanFrom(body.value, 'value');
    const obligation = await loadMaterialCommandObligation({
      orgId,
      clientId,
      operationalPeriodKey,
    });
    rejectUnlessMaterialMarkAllowed({
      intendedValue: enabled,
      obligationDue: obligation.national_insurance_deductions.due,
      code: NI_DEDUCTIONS_NOT_APPLICABLE_CODE,
      message: 'NI deductions are not applicable for this period',
    });
    await setNiDeductionsReportedStepForRegistry({
      ctx,
      clientId,
      operationalPeriodKey,
      step: command === 'set_ni_deductions_reported_102' ? 'reported_102' : 'reported_100',
      enabled,
    });
  } else if (command === 'complete_ni_deductions_126_cycle') {
    const clientId = idFrom(body.client_id, 'client_id');
    const operationalPeriodKey = operationalPeriodKeyFrom(body.operational_period_key);
    const obligation = await loadMaterialCommandObligation({
      orgId,
      clientId,
      operationalPeriodKey,
    });
    if (!obligation.national_insurance_deductions.due) {
      throw badRequest('NI deductions are not applicable for this period', NI_DEDUCTIONS_NOT_APPLICABLE_CODE);
    }
    await completeNiDeductions126CycleForRegistry({
      ctx,
      clientId,
      operationalPeriodKey,
    });
  } else if (command === 'set_income_tax_deductions_reported') {
    const clientId = idFrom(body.client_id, 'client_id');
    const operationalPeriodKey = operationalPeriodKeyFrom(body.operational_period_key);
    const enabled = booleanFrom(body.value, 'value');
    const obligation = await loadMaterialCommandObligation({
      orgId,
      clientId,
      operationalPeriodKey,
    });
    rejectUnlessMaterialMarkAllowed({
      intendedValue: enabled,
      obligationDue: obligation.income_tax_deductions.due,
      code: INCOME_TAX_DEDUCTIONS_NOT_DUE_CODE,
      message: 'Income-tax deductions are not due for this period',
    });
    await setIncomeTaxDeductionsReportedForRegistry({
      organizationId: orgId,
      clientId,
      operationalPeriodKey,
      enabled,
    });
    await audit(ctx, AUDIT_ACTIONS.CLIENT_OPERATIONS_INCOME_TAX_DEDUCTIONS_REPORTED_SET, clientId, {
      client_id: clientId,
      operational_period_key: operationalPeriodKey,
      reported: enabled,
    });
  } else if (command === 'initialize_client_operations_manual_rows_for_period') {
    const requested = queryFrom(body.query);
    const periodKey = operationalPeriodKeyFrom(
      body.operational_period_key ?? (body.query as { operational_period_key?: unknown } | undefined)?.operational_period_key,
    );
    await initializeManualRowsForPeriod({
      ctx,
      organizationId: orgId,
      operationalPeriodKey: periodKey,
      requestedWorkspace: {
        workspace_scope: requested.workspace_scope,
        workspace_subject_user_id: requested.workspace_subject_user_id,
      },
    });
  } else if (command === 'set_client_operations_manual_row_cell_value') {
    const requested = queryFrom(body.query);
    const operationalPeriodKey = operationalPeriodKeyFrom(
      body.operational_period_key ?? (body.query as { operational_period_key?: unknown } | undefined)?.operational_period_key,
    );
    const extended = await loadActiveCustomColumnsExtended(orgId);
    const eligibleColumnKeys = new Set<string>([
      ...CLIENT_OPERATIONS_REGISTRY_COLUMNS.map((c) => c.key).filter((key) => key !== 'folder'),
      ...extended.filter((c) => c.visible !== false).map((c) => c.key),
    ]);
    await setClientOperationsManualRowCellValue({
      ctx,
      organizationId: orgId,
      operationalPeriodKey,
      manualRowSlot: body.manual_row_slot,
      columnKey: String(body.column_key ?? ''),
      value: body.value,
      eligibleColumnKeys,
      requestedWorkspace: {
        workspace_scope: requested.workspace_scope,
        workspace_subject_user_id: requested.workspace_subject_user_id,
      },
    });
  } else if (command === 'copy_client_operations_user_period_data') {
    const requested = queryFrom(body.query);
    const targetPeriodKey = operationalPeriodKeyFrom(
      body.target_operational_period_key ??
        body.operational_period_key ??
        (body.query as { operational_period_key?: unknown } | undefined)?.operational_period_key,
    );
    await copyClientOperationsUserPeriodData({
      ctx,
      organizationId: orgId,
      sourceOperationalPeriodKey: body.source_operational_period_key,
      targetOperationalPeriodKey: targetPeriodKey,
      mode: body.mode ?? 'empty_only',
      requestedWorkspace: {
        workspace_scope: requested.workspace_scope,
        workspace_subject_user_id: requested.workspace_subject_user_id,
      },
    });
  } else if (
    command === 'mark_client_operations_obligation_reported' ||
    command === 'mark_client_operations_obligation_not_reported'
  ) {
    const clientId = idFrom(body.client_id, 'client_id');
    if (command === 'mark_client_operations_obligation_reported' && vatFilingCreateAllowed(body, command)) {
      const periodRaw =
        body.operational_period_key ??
        (body.query as { operational_period_key?: unknown } | undefined)?.operational_period_key;
      const operationalPeriodKey = requiredOperationalPeriodKeyFrom(periodRaw);
      const filed = await fileClientOperationsPeriodVatObligation(ctx, {
        clientId,
        operationalPeriodKey,
        obligationId: optionalIdFrom(body.obligation_id),
      });
      await assertSelectedTabMatchesObligation({
        organizationId: orgId,
        clientId,
        obligationType: filed.obligation_type,
        obligationPeriodKey: filed.period_key,
        operationalPeriodKey,
      });
      if (filed.filed) {
        await emitObligationFiledWorkEvent({
          ctx,
          orgId,
          clientId,
          obligationId: filed.obligation_id,
          obligationType: filed.obligation_type,
          periodKey: filed.period_key,
          canonicalId: `${filed.obligation_type}::${filed.period_key}`,
        });
      }
    } else if (
      command === 'mark_client_operations_obligation_reported' &&
      incomeTaxAdvanceFilingCreateAllowed(body, command)
    ) {
      const periodRaw =
        body.operational_period_key ??
        (body.query as { operational_period_key?: unknown } | undefined)?.operational_period_key;
      const operationalPeriodKey = requiredOperationalPeriodKeyFrom(periodRaw);
      const filed = await fileClientOperationsPeriodIncomeTaxAdvanceObligation(ctx, {
        clientId,
        operationalPeriodKey,
        obligationId: optionalIdFrom(body.obligation_id),
      });
      await assertSelectedTabMatchesObligation({
        organizationId: orgId,
        clientId,
        obligationType: 'income_tax_advance',
        obligationPeriodKey: filed.period_key,
        operationalPeriodKey,
      });
      if (filed.filed) {
        await emitObligationFiledWorkEvent({
          ctx,
          orgId,
          clientId,
          obligationId: filed.obligation_id,
          obligationType: 'income_tax_advance',
          periodKey: filed.period_key,
          canonicalId: `income_tax_advance::${filed.period_key}`,
        });
      }
    } else {
      const obligationIdRaw = optionalIdFrom(body.obligation_id);
      const operationalPeriodKey = operationalPeriodKeyFrom(
        body.operational_period_key ??
          (body.query as { operational_period_key?: unknown } | undefined)?.operational_period_key,
      );
      const existing = await resolveVatObligationForRegistryFiling({
        ctx,
        orgId,
        clientId,
        obligationId: obligationIdRaw,
        operationalPeriodKey,
        allowCreate: false,
      });
      const obligationId = existing.id;
      await assertSelectedTabMatchesObligation({
        organizationId: orgId,
        clientId,
        obligationType: String(existing.obligation_type ?? ''),
        obligationPeriodKey: String(existing.period_key ?? ''),
        operationalPeriodKey,
      });
      const currentStatus = String(existing.status ?? '');
      const alreadySubmitted = isFilingSubmittedStatus(currentStatus);
      if (command === 'mark_client_operations_obligation_reported') {
        if (!alreadySubmitted) {
          await executeClientObligationsCommand(ctx, clientId, {
            type: 'mark_obligation_reported',
            payload: { obligation_id: obligationId },
          });
          await emitObligationFiledWorkEvent({
            ctx,
            orgId,
            clientId,
            obligationId,
            obligationType: String(existing.obligation_type ?? ''),
            periodKey: String(existing.period_key ?? ''),
            canonicalId: `${String(existing.obligation_type ?? '')}::${String(existing.period_key ?? '')}`,
          });
        }
      } else if (alreadySubmitted) {
        await executeClientObligationsCommand(ctx, clientId, {
          type: 'mark_obligation_not_reported',
          payload: { obligation_id: obligationId },
        });
      }
    }
  } else if (
    command === 'confirm_client_operations_obligation_filed_with_payment' ||
    command === 'confirm_client_operations_obligation_tax_payment'
  ) {
    const clientId = idFrom(body.client_id, 'client_id');
    const canonicalId = String(body.canonical_id ?? '').trim();
    if (!canonicalId) throw badRequest('canonical_id required');
    const classificationRaw = String(body.payment_classification ?? '').trim();
    if (!isTaxObligationPaymentClassification(classificationRaw)) {
      throw badRequest('payment_classification required');
    }
    if (command === 'confirm_client_operations_obligation_filed_with_payment' && vatFilingCreateAllowed(body, command)) {
      const operationalPeriodKey = requiredOperationalPeriodKeyFrom(
        body.operational_period_key ??
          (body.query as { operational_period_key?: unknown } | undefined)?.operational_period_key,
      );
      const existingFacts = await loadTaxObligationPaymentFactsForClients({
        organizationId: orgId,
        clientIds: [clientId],
      });
      const existingClassification = (existingFacts.get(clientId) ?? []).find(
        (fact) => fact.obligation_canonical_id === canonicalId,
      )?.payment_classification;
      if (paymentAlreadyConfirmedInFull(existingClassification, classificationRaw)) {
        throw badRequest('payment already confirmed');
      }
      const filed = await fileClientOperationsPeriodVatObligation(ctx, {
        clientId,
        operationalPeriodKey,
        obligationId: optionalIdFrom(body.obligation_id),
        pay: {
          canonicalId,
          classification: classificationRaw,
        },
      });
      await assertSelectedTabMatchesObligation({
        organizationId: orgId,
        clientId,
        obligationType: filed.obligation_type,
        obligationPeriodKey: filed.period_key,
        operationalPeriodKey,
      });
      if (filed.filed) {
        await emitObligationFiledWorkEvent({
          ctx,
          orgId,
          clientId,
          obligationId: filed.obligation_id,
          obligationType: filed.obligation_type,
          periodKey: filed.period_key,
          canonicalId: `${filed.obligation_type}::${filed.period_key}`,
        });
      }
      if (filed.paid) {
        await emitObligationPaymentWorkEvent({
          ctx,
          orgId,
          clientId,
          obligationId: filed.obligation_id,
          periodKey: operationalPeriodKey,
          canonicalId,
          paymentClassification: classificationRaw,
        });
      }
      if (filed.filed || filed.paid) {
        await audit(ctx, AUDIT_ACTIONS.CLIENT_OPERATIONS_OBLIGATION_FILED_WITH_PAYMENT, filed.obligation_id, {
          client_id: clientId,
          obligation_id: filed.obligation_id,
          canonical_id: canonicalId,
          payment_classification: classificationRaw,
          refiled: false,
          outstanding: paymentClassificationIsOutstanding(classificationRaw),
        });
      }
    } else if (
      command === 'confirm_client_operations_obligation_filed_with_payment' &&
      incomeTaxAdvanceFilingCreateAllowed(body, command)
    ) {
      const operationalPeriodKey = requiredOperationalPeriodKeyFrom(
        body.operational_period_key ??
          (body.query as { operational_period_key?: unknown } | undefined)?.operational_period_key,
      );
      const existingFacts = await loadTaxObligationPaymentFactsForClients({
        organizationId: orgId,
        clientIds: [clientId],
      });
      const existingClassification = (existingFacts.get(clientId) ?? []).find(
        (fact) => fact.obligation_canonical_id === canonicalId,
      )?.payment_classification;
      if (paymentAlreadyConfirmedInFull(existingClassification, classificationRaw)) {
        throw badRequest('payment already confirmed');
      }
      const filed = await fileClientOperationsPeriodIncomeTaxAdvanceObligation(ctx, {
        clientId,
        operationalPeriodKey,
        obligationId: optionalIdFrom(body.obligation_id),
        pay: {
          canonicalId,
          classification: classificationRaw,
        },
      });
      await assertSelectedTabMatchesObligation({
        organizationId: orgId,
        clientId,
        obligationType: 'income_tax_advance',
        obligationPeriodKey: filed.period_key,
        operationalPeriodKey,
      });
      if (filed.filed) {
        await emitObligationFiledWorkEvent({
          ctx,
          orgId,
          clientId,
          obligationId: filed.obligation_id,
          obligationType: 'income_tax_advance',
          periodKey: filed.period_key,
          canonicalId: canonicalId.startsWith('income_tax_advance::')
            ? canonicalId
            : `income_tax_advance::${filed.period_key}`,
        });
      }
      if (filed.paid) {
        await emitObligationPaymentWorkEvent({
          ctx,
          orgId,
          clientId,
          obligationId: filed.obligation_id,
          periodKey: operationalPeriodKey,
          canonicalId,
          paymentClassification: classificationRaw,
        });
      }
      if (filed.filed || filed.paid) {
        await audit(ctx, AUDIT_ACTIONS.CLIENT_OPERATIONS_OBLIGATION_FILED_WITH_PAYMENT, filed.obligation_id, {
          client_id: clientId,
          obligation_id: filed.obligation_id,
          canonical_id: canonicalId,
          payment_classification: classificationRaw,
          refiled: false,
          outstanding: paymentClassificationIsOutstanding(classificationRaw),
        });
      }
    } else {
      const obligationIdRaw = optionalIdFrom(body.obligation_id);
      const operationalPeriodKey = operationalPeriodKeyFrom(
        body.operational_period_key ??
          (body.query as { operational_period_key?: unknown } | undefined)?.operational_period_key,
      );
      const existing = await resolveVatObligationForRegistryFiling({
        ctx,
        orgId,
        clientId,
        obligationId: obligationIdRaw,
        operationalPeriodKey,
        allowCreate: false,
      });
      const obligationId = existing.id;
      await assertSelectedTabMatchesObligation({
        organizationId: orgId,
        clientId,
        obligationType: String(existing.obligation_type ?? ''),
        obligationPeriodKey: String(existing.period_key ?? ''),
        operationalPeriodKey,
      });
      const obligationType = String(existing.obligation_type ?? '');
      const periodKey = String(existing.period_key ?? '');
      const kind = reportingKindFromObligationType(obligationType);
      if (!kind) throw badRequest('obligation type does not support tax payment confirmation');
      const alreadySubmitted = isFilingSubmittedStatus(String(existing.status ?? ''));
      if (command === 'confirm_client_operations_obligation_tax_payment' && !alreadySubmitted) {
        throw badRequest('cannot update payment on an unfiled obligation');
      }
      if (command === 'confirm_client_operations_obligation_filed_with_payment' && !alreadySubmitted) {
        await executeClientObligationsCommand(ctx, clientId, {
          type: 'mark_obligation_reported',
          payload: { obligation_id: obligationId },
        });
        await emitObligationFiledWorkEvent({
          ctx,
          orgId,
          clientId,
          obligationId,
          obligationType,
          periodKey,
          canonicalId,
        });
      }
      const existingFacts = await loadTaxObligationPaymentFactsForClients({
        organizationId: orgId,
        clientIds: [clientId],
      });
      const existingClassification = (existingFacts.get(clientId) ?? []).find(
        (fact) => fact.obligation_canonical_id === canonicalId,
      )?.payment_classification;
      if (paymentAlreadyConfirmedInFull(existingClassification, classificationRaw)) {
        throw badRequest('payment already confirmed');
      }
      const paymentChanged =
        paymentAppliesForReportingKind(kind) && existingClassification !== classificationRaw;
      if (paymentChanged) {
        await attestTaxObligationPaymentFact({
          ctx,
          organizationId: orgId,
          clientId,
          obligationCanonicalId: canonicalId,
          obligationKind: kind,
          operationalPeriodKey,
          obligationPeriodKey: periodKey,
          sourceObligationId: obligationId,
          paymentClassification: classificationRaw,
          paymentDueDate: null,
        });
        await emitObligationPaymentWorkEvent({
          ctx,
          orgId,
          clientId,
          obligationId,
          periodKey: operationalPeriodKey,
          canonicalId,
          paymentClassification: classificationRaw,
        });
      }
      const recordedFiling =
        command === 'confirm_client_operations_obligation_filed_with_payment' && !alreadySubmitted;
      if (recordedFiling || paymentChanged) {
        await audit(
          ctx,
          command === 'confirm_client_operations_obligation_tax_payment'
            ? AUDIT_ACTIONS.CLIENT_OPERATIONS_OBLIGATION_PAYMENT_UPDATED
            : AUDIT_ACTIONS.CLIENT_OPERATIONS_OBLIGATION_FILED_WITH_PAYMENT,
          obligationId,
          {
            client_id: clientId,
            obligation_id: obligationId,
            canonical_id: canonicalId,
            payment_classification: classificationRaw,
            refiled: false,
            outstanding: paymentClassificationIsOutstanding(classificationRaw),
          },
        );
      }
    }
  } else if (command === 'save_client_operations_self_employed_ni') {
    const clientId = idFrom(body.client_id, 'client_id');
    const periodKey = requiredOperationalPeriodKeyFrom(
      body.operational_period_key ??
        (body.query as { operational_period_key?: unknown } | undefined)?.operational_period_key,
    );
    const handlingMethod =
      parseSelfEmployedNiHandlingMethod(body.handling_method) ??
      (body.standing_order_active === true ? 'standing_order' : null);
    if (!handlingMethod) {
      throw badRequest('handling_method is required');
    }
    const confirmResolution =
      handlingMethod === 'manual_monthly' &&
      (body.confirm_month_handled === true || body.confirm_manual_resolution === true);
    await ensureActiveClientInOrg(orgId, clientId);
    const { data: tax, error: taxError } = await supabaseAdmin
      .from('client_tax_settings')
      .select('national_insurance_type, national_insurance_standing_order_until')
      .eq('organization_id', orgId)
      .eq('client_id', clientId)
      .maybeSingle();
    assertQueryError(taxError, 'Failed to load national insurance settings');
    const taxRow = tax as {
      national_insurance_type?: string | null;
      national_insurance_standing_order_until?: string | null;
    } | null;
    if (!taxRow || !resolveNationalInsuranceApplicability(taxRow.national_insurance_type)) {
      throw badRequest('self-employed national insurance is not applicable');
    }
    await persistSelfEmployedNiMonthSetting({
      organizationId: orgId,
      clientId,
      periodKey,
      handlingMethod,
      actorUserId: ctx.user.id,
      standingOrderUntil: taxRow.national_insurance_standing_order_until ?? null,
    });
    if (confirmResolution) {
      const { data: existingOb, error: obError } = await supabaseAdmin
        .from('client_obligations')
        .select('id, status, due_date, last_reported_at, docflow_message_sent_at')
        .eq('organization_id', orgId)
        .eq('client_id', clientId)
        .eq('obligation_type', 'national_insurance_self_employed_payment')
        .eq('period_key', periodKey)
        .maybeSingle();
      assertQueryError(obError, 'Failed to load self-employed national insurance obligation');
      const obligation = existingOb as {
        status?: string | null;
        due_date?: string | null;
        last_reported_at?: string | null;
        docflow_message_sent_at?: string | null;
      } | null;
      if (!selfEmployedNiActionResolved(obligation?.status)) {
        const storageDate = selfEmployedNiStorageDate(periodKey);
        if (!storageDate) throw badRequest('operational_period_key must be YYYY-MM');
        const preservedDue = String(obligation?.due_date ?? '').slice(0, 10);
        const { error: upErr } = await supabaseAdmin.from('client_obligations').upsert(
          {
            organization_id: orgId,
            client_id: clientId,
            obligation_type: 'national_insurance_self_employed_payment',
            period_key: periodKey,
            due_date: /^\d{4}-\d{2}-\d{2}$/.test(preservedDue) ? preservedDue : storageDate,
            status: 'paid_on_time',
            blocking_reason: null,
            docflow_message_sent_at: obligation?.docflow_message_sent_at ?? null,
            last_reported_at: obligation?.last_reported_at ?? null,
            related_module: 'tax',
            is_active: true,
            closed_at: null,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'organization_id,client_id,obligation_type,period_key' },
        );
        assertQueryError(upErr, 'Failed to record self-employed national insurance resolution');
        await audit(ctx, AUDIT_ACTIONS.CLIENT_OPERATIONS_NI_MANUAL_RESOLUTION_SET, clientId, {
          client_id: clientId,
          operational_period_key: periodKey,
          status: 'paid_on_time',
          provenance: 'office_recorded_manual_resolution',
          bank_verified: false,
          authority_verified: false,
          statutory_deadline: false,
        });
      }
    }
  } else if (command === 'attach_client_operations_filing_evidence') {
    await attachClientOperationsFilingEvidence(ctx, body);
  } else if (command === 'ensure_client_operations_period_vat_obligation') {
    const clientId = idFrom(body.client_id, 'client_id');
    const operationalPeriodKey = requiredOperationalPeriodKeyFrom(
      body.operational_period_key ??
        (body.query as { operational_period_key?: unknown } | undefined)?.operational_period_key,
    );
    const ensured = await ensureClientOperationsPeriodVatObligation(ctx, {
      clientId,
      operationalPeriodKey,
    });
    if (!ensured.created && !ensured.updated) reuseMaterializationCache = true;
  } else if (
    command === SET_INCOME_TAX_DEDUCTIONS_FILE_INACTIVE_COMMAND ||
    command === SET_NATIONAL_INSURANCE_DEDUCTIONS_FILE_INACTIVE_COMMAND
  ) {
    const result = await setClientOperationsDeductionFileInactiveFromCommand(ctx, command, body);
    if (!result.wrote) reuseMaterializationCache = true;
  } else if (command === 'set_client_operations_notes_cell') {
    const clientId = idFrom(body.client_id, 'client_id');
    const nextBody = typeof body.value === 'string' ? body.value : '';
    const operationalPeriodKey = requiredOperationalPeriodKeyFrom(
      body.operational_period_key ??
        (body.query as { operational_period_key?: unknown } | undefined)?.operational_period_key,
    );
    const result = await setClientOperationsNotesCellText(ctx, clientId, nextBody, operationalPeriodKey);
    if (!result.wrote) reuseMaterializationCache = true;
  } else if (command === 'archive_client_operations_custom_column') {
    const column = await loadOwnedColumn(orgId, body.column_id);
    const { error } = await supabaseAdmin
      .from('client_operations_registry_custom_columns')
      .update({ archived_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq('organization_id', orgId)
      .eq('id', column.id);
    assertQueryError(error, 'Failed to archive custom registry column');
    await audit(ctx, AUDIT_ACTIONS.CLIENT_OPERATIONS_CUSTOM_COLUMN_ARCHIVED, column.id, { key: column.key });
  } else {
    throw badRequest('Unknown registry command');
  }

  timer.mark('named_command');
  const { refreshClientOperationsRegistryAfterMutation, listClientOperationsRegistry } =
    await import('./client-operations.service.js');
  const responseQuery = queryFrom(body.query);
  if (typeof body.operational_period_key === 'string' && body.operational_period_key.trim()) {
    responseQuery.operational_period_key = operationalPeriodKeyFrom(body.operational_period_key);
  } else if (
    MATERIAL_REGISTRY_COMMANDS.has(command) ||
    OPERATIONAL_DATE_REGISTRY_COMMANDS.has(command) ||
    NI_DEDUCTIONS_REGISTRY_COMMANDS.has(command) ||
    INCOME_TAX_DEDUCTIONS_REGISTRY_COMMANDS.has(command) ||
    FILING_REGISTRY_COMMANDS.has(command) ||
    command === CLIENT_OPERATIONS_CELL_PRESENTATION_COMMAND
  ) {
    responseQuery.operational_period_key = operationalPeriodKeyFrom(
      body.operational_period_key ?? responseQuery.operational_period_key,
    );
  }
  if (command === 'copy_client_operations_user_period_data') {
    responseQuery.operational_period_key = operationalPeriodKeyFrom(
      body.target_operational_period_key ??
        body.operational_period_key ??
        responseQuery.operational_period_key,
    );
  }
  if (
    command === SAVE_CLIENT_OPERATIONS_HISTORICAL_SHEET_COMMAND ||
    command === UNDO_CLIENT_OPERATIONS_HISTORICAL_SHEET_COMMAND
  ) {
    const refreshed = await listClientOperationsRegistry(ctx, responseQuery);
    markClientOperationsRegistryCommandReusedMaterialization(refreshed);
    timer.mark('refreshed_aggregate');
    logClientOperationsTiming({
      event: 'registry_named_command_stages',
      command,
      duration_ms: timer.elapsedMs(),
      stage_timings: timer.timings(),
      organization_id: orgId,
      http_status: 200,
    });
    return refreshed;
  }
  // No-op ensure: GET already populated the materialization — do not drop it and rebuild.
  if (reuseMaterializationCache) {
    const reused = await listClientOperationsRegistry(ctx, responseQuery);
    markClientOperationsRegistryCommandReusedMaterialization(reused);
    timer.mark('refreshed_aggregate');
    logClientOperationsTiming({
      event: 'registry_named_command_stages',
      command,
      duration_ms: timer.elapsedMs(),
      stage_timings: timer.timings(),
      organization_id: orgId,
      http_status: 200,
    });
    return reused;
  }
  // Live registry refresh. mutatedClientId only pins the saved client in rows
  // when search/KPI filters would hide it. KPI is rebuilt by listClientOperationsRegistry.
  const refreshed = await refreshClientOperationsRegistryAfterMutation(ctx, responseQuery, {
    mutatedClientId: incrementalRegistryClientId(command, body),
  });
  timer.mark('refreshed_aggregate');
  logClientOperationsTiming({
    event: 'registry_named_command_stages',
    command,
    duration_ms: timer.elapsedMs(),
    stage_timings: timer.timings(),
    organization_id: orgId,
    http_status: 200,
  });
  return refreshed;
}

export { buildCustomColumnsCapability };
