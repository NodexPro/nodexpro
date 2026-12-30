/**
 * Tenant-scoped registry facts RPC. Raw rows only — TypeScript still builds the aggregate.
 * If PostgREST reports the function missing (PGRST202), fall back to existing loaders.
 * Production already has migration 239; fallback is only for local/unmigrated databases.
 */
import { supabaseAdmin } from '../../db/client.js';
import { jsonByteLength } from '../../shared/observability.js';
import { recordRpcOutcome } from '../../shared/performance-observability.js';
import {
  isSupabaseMissingRpcError,
  isSupabasePermissionDeniedError,
} from '../../shared/supabase-errors.js';
import { isValidClientOperationsManualCellStatus } from './client-operations-cell-manual-status.pure.js';
import type { ClientOperationsManualCellStatus } from './client-operations-cell-manual-status.pure.js';
import type {
  PeriodApplicabilitySnapshotRow,
  PeriodMaterialFactRow,
  PayrollPeriodWorkflowState,
} from './client-operations-operational-period.service.js';
import {
  formatReportingPeriodDisplayLabel,
  parseSelfEmployedNiHandlingMethod,
  type SelfEmployedNiMonthSettingInput,
} from './client-operations-reporting-dashboard.pure.js';
import type { FilingEvidenceRow } from './client-operations-filing-evidence.pure.js';
import type { PeriodValueRow } from './client-operations-user-columns-periods.pure.js';
import { isOperationalPeriodKey } from './client-operations-operational-period.pure.js';
import {
  linkedFileKindLabelKey,
  operationalPeriodKeyFromEventTimestamp,
  type AnnualDateRevision,
  type AnnualCapitalLinkedFile,
} from './client-operations-annual-capital-operational.pure.js';
import type {
  AnnualYearInstanceRow,
  CapitalDeclarationInstanceRow,
  AnnualSubmissionFactRow,
} from './client-operations-annual-capital-operational.service.js';
import type { NiDeductions126CycleFact } from './client-operations-ni-deductions-126.pure.js';

export const CLIENT_OPERATIONS_REGISTRY_FACTS_RPC = 'client_operations_registry_facts';

export type RegistryFactsClientRow = {
  id: string;
  display_name: string | null;
  tax_id: string | null;
  created_at: string | null;
  is_archived: boolean;
  status?: string | null;
  ended_at?: string | null;
  business_opened_on?: string | null;
};

export type RegistryFactsTaxRow = {
  client_id: string;
  vat_due_type: string | null;
  vat_frequency: string | null;
  vat_type: string | null;
  income_tax_advance_enabled: boolean;
  income_tax_advance_frequency: string | null;
  income_tax_advance_handling: string | null;
  national_insurance_type: string | null;
  national_insurance_monthly_amount: number | null;
  national_insurance_standing_order_until: string | null;
  national_insurance_deductions_file_number: string | null;
  income_tax_deductions_enabled: boolean;
  income_tax_deductions_file_number: string | null;
  income_tax_deductions_frequency: string | null;
  income_tax_deductions_handling: string | null;
};

export type RegistryFactsNiMonthRow = SelfEmployedNiMonthSettingInput & { client_id: string };

export type RegistryFactsNiPeriodRow = {
  client_id: string;
  period_key: string;
  reported_102: boolean;
  reported_100: boolean;
  paid: boolean;
  payroll_in_progress: boolean;
  reminder_suppressed: boolean;
  not_relevant: boolean;
  auto_reminder_last_shown_at: string | null;
  all_completed_at: string | null;
};

export type RegistryFactsItdPeriodRow = {
  client_id: string;
  period_key: string;
  reported: boolean;
  not_relevant: boolean;
};

export type RegistryFactsObligationRow = {
  id: string;
  client_id: string;
  obligation_type: string;
  period_key: string;
  status: string | null;
  due_date: string | null;
  last_reported_at: string | null;
  is_active: boolean | null;
};

export type ClientOperationsRegistryFactsBundle = {
  usedRpc: true;
  hasPresentationFacts: boolean;
  clients: RegistryFactsClientRow[];
  profiles: Array<{ client_id: string } & Record<string, unknown>>;
  taxSettingsRows: RegistryFactsTaxRow[];
  snapshots: Map<string, PeriodApplicabilitySnapshotRow>;
  materialFacts: Map<string, PeriodMaterialFactRow>;
  payrollWorkflowByClient: Map<string, PayrollPeriodWorkflowState>;
  manualStatusesByClientColumn: Map<string, ClientOperationsManualCellStatus>;
  grantedAssigneesByClient: Map<string, string[]>;
  niMonthSettingsByClient: Map<string, RegistryFactsNiMonthRow[]>;
  notesByClient: Map<
    string,
    Array<{
      body: string;
      reminder_at: string | null;
      updated_at: string;
      type_code?: string | null;
      operational_period_key?: string | null;
    }>
  >;
  customColumnPeriodValueRows: Array<PeriodValueRow & { client_id: string; column_id: string }>;
  itdPeriodRows: RegistryFactsItdPeriodRow[];
  niPeriodRows: RegistryFactsNiPeriodRow[];
  ni126ByClient: Map<string, NiDeductions126CycleFact[]>;
  annualYearInstancesByClient: Map<string, AnnualYearInstanceRow[]>;
  capitalInstancesByClient: Map<string, CapitalDeclarationInstanceRow[]>;
  annualSubmissions: AnnualSubmissionFactRow[];
  submissionFileMap: Map<string, AnnualCapitalLinkedFile[]>;
  filingEvidenceByClient: Map<string, FilingEvidenceRow[]>;
  obligationRows: RegistryFactsObligationRow[];
  snapshotsHistory: Array<PeriodApplicabilitySnapshotRow & { operational_period_key: string }>;
  dateRevisions: AnnualDateRevision[];
  hasIncomeTaxAdvanceHandling: boolean;
  hasOfficeStatusColumns: boolean;
  hasNoteTypeCodes: boolean;
  officeInactivityRows: Array<{ client_id: string; from_period_key: string; to_period_key: string | null }>;
  deductionFileClosureRows: Array<{
    client_id: string;
    file_kind: string;
    from_period_key: string;
    to_period_key: string | null;
  }>;
};

let factsRpcDisabled = false;

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function str(value: unknown): string {
  return String(value ?? '').trim();
}

function parseSourceKind(value: unknown): AnnualCapitalLinkedFile['source_kind'] {
  if (value === 'form_1301' || value === 'additional' || value === 'checklist') return value;
  return 'additional';
}

function mapDateRevisionRow(input: {
  instance_id: string;
  operational_target_date: string | null;
  effective_period_key: string | null;
  recorded_at: string | null;
}): AnnualDateRevision | null {
  const instanceId = String(input.instance_id ?? '').trim();
  const recordedAt = input.recorded_at ? String(input.recorded_at) : '';
  const fromPayload =
    input.effective_period_key && isOperationalPeriodKey(input.effective_period_key)
      ? input.effective_period_key
      : null;
  const fromTimestamp = operationalPeriodKeyFromEventTimestamp(recordedAt);
  const effective = fromPayload ?? fromTimestamp;
  if (!instanceId || !effective || !recordedAt) return null;
  return {
    instance_id: instanceId,
    operational_target_date: input.operational_target_date
      ? String(input.operational_target_date).slice(0, 10)
      : null,
    effective_period_key: effective,
    recorded_at: recordedAt,
  };
}

export function mapClientOperationsRegistryFactsJson(raw: unknown): ClientOperationsRegistryFactsBundle {
  const root = asObject(raw) ?? {};
  const clients: RegistryFactsClientRow[] = [];
  for (const item of asArray(root.clients)) {
    const row = asObject(item);
    if (!row) continue;
    const id = str(row.id);
    if (!id) continue;
    clients.push({
      id,
      display_name: row.display_name == null ? null : String(row.display_name),
      tax_id: row.tax_id == null ? null : String(row.tax_id),
      created_at: row.created_at == null ? null : String(row.created_at),
      is_archived: Boolean(row.is_archived),
      status: Object.prototype.hasOwnProperty.call(row, 'status')
        ? row.status == null
          ? null
          : String(row.status)
        : undefined,
      ended_at: Object.prototype.hasOwnProperty.call(row, 'ended_at')
        ? row.ended_at == null
          ? null
          : String(row.ended_at)
        : undefined,
      business_opened_on: Object.prototype.hasOwnProperty.call(row, 'business_opened_on')
        ? row.business_opened_on == null
          ? null
          : String(row.business_opened_on).slice(0, 10)
        : undefined,
    });
  }

  const profiles: Array<{ client_id: string } & Record<string, unknown>> = [];
  for (const item of asArray(root.profiles)) {
    const row = asObject(item);
    if (!row) continue;
    const clientId = str(row.client_id);
    if (!clientId) continue;
    profiles.push({ ...row, client_id: clientId });
  }

  const taxSettingsRows: RegistryFactsTaxRow[] = [];
  let hasIncomeTaxAdvanceHandling = false;
  for (const item of asArray(root.tax_settings)) {
    const row = asObject(item);
    if (!row) continue;
    const clientId = str(row.client_id);
    if (!clientId) continue;
    taxSettingsRows.push({
      client_id: clientId,
      vat_due_type: row.vat_due_type == null ? null : String(row.vat_due_type),
      vat_frequency: row.vat_frequency == null ? null : String(row.vat_frequency),
      vat_type: row.vat_type == null ? null : String(row.vat_type),
      income_tax_advance_enabled: Boolean(row.income_tax_advance_enabled),
      income_tax_advance_frequency:
        row.income_tax_advance_frequency == null ? null : String(row.income_tax_advance_frequency),
      income_tax_advance_handling: (() => {
        if (Object.prototype.hasOwnProperty.call(row, 'income_tax_advance_handling')) {
          hasIncomeTaxAdvanceHandling = true;
          return row.income_tax_advance_handling == null ? null : String(row.income_tax_advance_handling);
        }
        return null;
      })(),
      national_insurance_type:
        row.national_insurance_type == null ? null : String(row.national_insurance_type),
      national_insurance_monthly_amount:
        typeof row.national_insurance_monthly_amount === 'number'
          ? row.national_insurance_monthly_amount
          : row.national_insurance_monthly_amount == null
            ? null
            : Number(row.national_insurance_monthly_amount),
      national_insurance_standing_order_until:
        row.national_insurance_standing_order_until == null
          ? null
          : String(row.national_insurance_standing_order_until),
      national_insurance_deductions_file_number:
        row.national_insurance_deductions_file_number == null
          ? null
          : String(row.national_insurance_deductions_file_number),
      income_tax_deductions_enabled: Boolean(row.income_tax_deductions_enabled),
      income_tax_deductions_file_number:
        row.income_tax_deductions_file_number == null
          ? null
          : String(row.income_tax_deductions_file_number),
      income_tax_deductions_frequency:
        row.income_tax_deductions_frequency == null
          ? null
          : String(row.income_tax_deductions_frequency),
      income_tax_deductions_handling:
        row.income_tax_deductions_handling == null
          ? null
          : String(row.income_tax_deductions_handling),
    });
  }

  const snapshots = new Map<string, PeriodApplicabilitySnapshotRow>();
  for (const item of asArray(root.snapshots)) {
    const row = asObject(item);
    if (!row) continue;
    const clientId = str(row.client_id);
    if (!clientId) continue;
    snapshots.set(clientId, row as unknown as PeriodApplicabilitySnapshotRow);
  }

  const materialFacts = new Map<string, PeriodMaterialFactRow>();
  for (const item of asArray(root.material_facts)) {
    const row = asObject(item);
    if (!row) continue;
    const clientId = str(row.client_id);
    if (!clientId) continue;
    materialFacts.set(clientId, {
      material_brought: Boolean(row.material_brought),
      income_tax_advance_material_brought: Boolean(row.income_tax_advance_material_brought),
    });
  }

  const payrollWorkflowByClient = new Map<string, PayrollPeriodWorkflowState>();
  for (const item of asArray(root.payroll_state)) {
    const row = asObject(item);
    if (!row) continue;
    const clientId = str(row.client_id);
    if (!clientId) continue;
    payrollWorkflowByClient.set(clientId, {
      salary_data_received: Boolean(row.salary_data_received),
      sent_to_employer: Boolean(row.sent_to_employer),
      no_salaries_this_month: Boolean(row.no_salaries_this_month),
      not_relevant: Boolean(row.not_relevant),
    });
  }

  const manualStatusesByClientColumn = new Map<string, ClientOperationsManualCellStatus>();
  for (const item of asArray(root.manual_statuses)) {
    const row = asObject(item);
    if (!row) continue;
    const clientId = str(row.client_id);
    const columnKey = str(row.column_key);
    const status = str(row.status);
    if (!clientId || !columnKey || !isValidClientOperationsManualCellStatus(status)) continue;
    manualStatusesByClientColumn.set(`${clientId}:${columnKey}`, status);
  }

  const grantedAssigneesByClient = new Map<string, string[]>();
  for (const item of asArray(root.assignees)) {
    const row = asObject(item);
    if (!row) continue;
    const clientId = str(row.client_id);
    const userId = str(row.user_id);
    if (!clientId || !userId) continue;
    const list = grantedAssigneesByClient.get(clientId) ?? [];
    if (!list.includes(userId)) list.push(userId);
    grantedAssigneesByClient.set(clientId, list);
  }

  const niMonthSettingsByClient = new Map<string, RegistryFactsNiMonthRow[]>();
  for (const item of asArray(root.ni_month_settings)) {
    const row = asObject(item);
    if (!row) continue;
    const clientId = str(row.client_id);
    if (!clientId) continue;
    const list = niMonthSettingsByClient.get(clientId) ?? [];
    list.push({
      client_id: clientId,
      period_key: str(row.period_key),
      handling_method: parseSelfEmployedNiHandlingMethod(row.handling_method),
    });
    niMonthSettingsByClient.set(clientId, list);
  }

  const hasPresentationFacts =
    Array.isArray(root.notes) &&
    Array.isArray(root.obligations) &&
    Array.isArray(root.annual_year_instances) &&
    Array.isArray(root.capital_instances);

  const notesByClient = new Map<
    string,
    Array<{
      body: string;
      reminder_at: string | null;
      updated_at: string;
      type_code?: string | null;
      operational_period_key?: string | null;
    }>
  >();
  for (const item of asArray(root.notes)) {
    const row = asObject(item);
    if (!row) continue;
    const clientId = str(row.client_id);
    if (!clientId) continue;
    const list = notesByClient.get(clientId) ?? [];
    list.push({
      body: row.body == null ? '' : String(row.body),
      reminder_at: row.reminder_at == null ? null : String(row.reminder_at),
      updated_at: row.updated_at == null ? '' : String(row.updated_at),
      type_code: row.type_code == null ? null : String(row.type_code),
      operational_period_key: row.operational_period_key == null ? null : String(row.operational_period_key),
    });
    notesByClient.set(clientId, list);
  }

  const customColumnPeriodValueRows: Array<PeriodValueRow & { client_id: string; column_id: string }> = [];
  for (const item of asArray(root.custom_column_period_values)) {
    const row = asObject(item);
    if (!row) continue;
    const clientId = str(row.client_id);
    const columnId = str(row.column_id);
    const periodKey = str(row.operational_period_key);
    if (!clientId || !columnId || !periodKey) continue;
    customColumnPeriodValueRows.push({
      client_id: clientId,
      column_id: columnId,
      operational_period_key: periodKey,
      value_text: row.value_text == null ? null : String(row.value_text),
      value_number: row.value_number == null ? null : row.value_number as number | string,
      value_date: row.value_date == null ? null : String(row.value_date),
      value_bool: row.value_bool == null ? null : Boolean(row.value_bool),
    });
  }

  const itdPeriodRows: RegistryFactsItdPeriodRow[] = [];
  for (const item of asArray(root.itd_period_rows)) {
    const row = asObject(item);
    if (!row) continue;
    const clientId = str(row.client_id);
    const periodKey = str(row.period_key);
    if (!clientId || !periodKey) continue;
    itdPeriodRows.push({
      client_id: clientId,
      period_key: periodKey,
      reported: Boolean(row.reported),
      not_relevant: Boolean(row.not_relevant),
    });
  }

  const niPeriodRows: RegistryFactsNiPeriodRow[] = [];
  for (const item of asArray(root.ni_period_rows)) {
    const row = asObject(item);
    if (!row) continue;
    const clientId = str(row.client_id);
    const periodKey = str(row.period_key);
    if (!clientId || !periodKey) continue;
    niPeriodRows.push({
      client_id: clientId,
      period_key: periodKey,
      reported_102: Boolean(row.reported_102),
      reported_100: Boolean(row.reported_100),
      paid: Boolean(row.paid),
      payroll_in_progress: Boolean(row.payroll_in_progress),
      reminder_suppressed: Boolean(row.reminder_suppressed),
      not_relevant: Boolean(row.not_relevant),
      auto_reminder_last_shown_at:
        row.auto_reminder_last_shown_at == null ? null : String(row.auto_reminder_last_shown_at),
      all_completed_at: row.all_completed_at == null ? null : String(row.all_completed_at),
    });
  }

  const ni126ByClient = new Map<string, NiDeductions126CycleFact[]>();
  for (const item of asArray(root.ni_126_cycles)) {
    const row = asObject(item);
    if (!row) continue;
    const clientId = str(row.client_id);
    if (!clientId) continue;
    const list = ni126ByClient.get(clientId) ?? [];
    list.push({
      reporting_year: Number(row.reporting_year),
      cycle_type: row.cycle_type === 'annual' ? 'annual' : 'h1',
      completed: Boolean(row.completed),
    });
    ni126ByClient.set(clientId, list);
  }

  const annualYearInstancesByClient = new Map<string, AnnualYearInstanceRow[]>();
  for (const item of asArray(root.annual_year_instances)) {
    const row = asObject(item);
    if (!row) continue;
    const mapped: AnnualYearInstanceRow = {
      id: str(row.id),
      client_id: str(row.client_id),
      tax_year: Number(row.tax_year),
      operational_target_date: row.operational_target_date
        ? String(row.operational_target_date).slice(0, 10)
        : null,
      status: String(row.status ?? ''),
      created_at: row.created_at ? String(row.created_at) : null,
      updated_at: row.updated_at ? String(row.updated_at) : null,
    };
    if (!mapped.id || !mapped.client_id) continue;
    const list = annualYearInstancesByClient.get(mapped.client_id) ?? [];
    if (!list.some((existing) => existing.id === mapped.id)) list.push(mapped);
    annualYearInstancesByClient.set(mapped.client_id, list);
  }

  const capitalInstancesByClient = new Map<string, CapitalDeclarationInstanceRow[]>();
  for (const item of asArray(root.capital_instances)) {
    const row = asObject(item);
    if (!row) continue;
    const mapped: CapitalDeclarationInstanceRow = {
      id: str(row.id),
      client_id: str(row.client_id),
      tax_year: row.tax_year == null ? null : Number(row.tax_year),
      operational_target_date: row.operational_target_date
        ? String(row.operational_target_date).slice(0, 10)
        : null,
      status: String(row.status ?? ''),
      label_he: row.label_he == null ? null : String(row.label_he),
      sequence_no: Number(row.sequence_no ?? 0) || 1,
      opened_at: row.opened_at ? String(row.opened_at) : null,
      completed_at: row.completed_at ? String(row.completed_at) : null,
    };
    if (!mapped.id || !mapped.client_id) continue;
    const list = capitalInstancesByClient.get(mapped.client_id) ?? [];
    list.push(mapped);
    capitalInstancesByClient.set(mapped.client_id, list);
  }

  const annualSubmissions: AnnualSubmissionFactRow[] = [];
  for (const item of asArray(root.annual_submissions)) {
    const row = asObject(item);
    if (!row) continue;
    const id = str(row.id);
    const clientId = str(row.client_id);
    if (!id || !clientId) continue;
    annualSubmissions.push({
      id,
      client_id: clientId,
      tax_year: Number(row.tax_year),
      submitted_on: String(row.submitted_on ?? '').slice(0, 10),
      created_at: row.created_at ? String(row.created_at) : null,
      filed_in_operational_period_key: row.filed_in_operational_period_key
        ? String(row.filed_in_operational_period_key)
        : null,
      tab_scope: row.tab_scope == null ? null : String(row.tab_scope),
      capital_declaration_instance_id: row.capital_declaration_instance_id
        ? String(row.capital_declaration_instance_id)
        : null,
    });
  }

  const submissionFileMap = new Map<string, AnnualCapitalLinkedFile[]>();
  for (const item of asArray(root.annual_submission_files)) {
    const row = asObject(item);
    if (!row) continue;
    const submissionId = str(row.submission_id);
    const fileAssetId = str(row.file_asset_id);
    if (!submissionId || !fileAssetId) continue;
    const list = submissionFileMap.get(submissionId) ?? [];
    if (list.some((file) => file.file_asset_id === fileAssetId)) continue;
    const sourceKind = parseSourceKind(row.source_kind);
    list.push({
      file_asset_id: fileAssetId,
      file_name: row.file_name == null ? null : String(row.file_name),
      source_kind: sourceKind,
      source_kind_label_key: linkedFileKindLabelKey(sourceKind),
      can_open: true,
    });
    submissionFileMap.set(submissionId, list);
  }

  const filingEvidenceByClient = new Map<string, FilingEvidenceRow[]>();
  for (const item of asArray(root.filing_evidence)) {
    const row = asObject(item);
    if (!row) continue;
    const clientId = str(row.client_id);
    const evidenceKind = str(row.evidence_kind);
    if (!clientId || (evidenceKind !== 'filing' && evidenceKind !== 'payment')) continue;
    const canonicalId = str(row.obligation_canonical_id);
    if (!canonicalId) continue;
    const periodKey =
      str(row.reporting_period_key) ||
      (canonicalId.includes('::') ? canonicalId.slice(canonicalId.indexOf('::') + 2).trim() : '');
    const list = filingEvidenceByClient.get(clientId) ?? [];
    list.push({
      document_id: str(row.id),
      file_asset_id: row.file_asset_id == null ? null : String(row.file_asset_id),
      file_name: row.file_name == null ? null : String(row.file_name),
      evidence_kind: evidenceKind,
      obligation_canonical_id: canonicalId,
      reporting_period_key: periodKey,
      reporting_period_display: formatReportingPeriodDisplayLabel(periodKey),
      uploaded_at: row.created_at == null ? null : String(row.created_at),
    });
    filingEvidenceByClient.set(clientId, list);
  }

  const obligationRows: RegistryFactsObligationRow[] = [];
  for (const item of asArray(root.obligations)) {
    const row = asObject(item);
    if (!row) continue;
    const id = str(row.id);
    const clientId = str(row.client_id);
    if (!id || !clientId) continue;
    obligationRows.push({
      id,
      client_id: clientId,
      obligation_type: String(row.obligation_type ?? ''),
      period_key: String(row.period_key ?? ''),
      status: row.status == null ? null : String(row.status),
      due_date: row.due_date == null ? null : String(row.due_date),
      last_reported_at: row.last_reported_at == null ? null : String(row.last_reported_at),
      is_active: row.is_active == null ? null : Boolean(row.is_active),
    });
  }

  const snapshotsHistory: Array<PeriodApplicabilitySnapshotRow & { operational_period_key: string }> = [];
  for (const item of asArray(root.snapshots_history)) {
    const row = asObject(item);
    if (!row) continue;
    const clientId = str(row.client_id);
    const periodKey = str(row.operational_period_key);
    if (!clientId || !periodKey) continue;
    snapshotsHistory.push({
      ...(row as unknown as PeriodApplicabilitySnapshotRow),
      client_id: clientId,
      operational_period_key: periodKey,
    });
  }

  const dateRevisions: AnnualDateRevision[] = [];
  for (const item of asArray(root.date_revisions)) {
    const row = asObject(item);
    if (!row) continue;
    const mapped = mapDateRevisionRow({
      instance_id: str(row.instance_id),
      operational_target_date:
        row.operational_target_date == null ? null : String(row.operational_target_date),
      effective_period_key:
        typeof row.operational_period_key === 'string' ? row.operational_period_key : null,
      recorded_at: row.recorded_at ? String(row.recorded_at) : null,
    });
    if (mapped) dateRevisions.push(mapped);
  }

  const hasOfficeStatusColumns = clients.some((c) => c.status !== undefined);
  let hasNoteTypeCodes = false;
  for (const item of asArray(root.notes)) {
    const row = asObject(item);
    if (row && Object.prototype.hasOwnProperty.call(row, 'type_code')) {
      hasNoteTypeCodes = true;
      break;
    }
  }
  const officeInactivityRows: Array<{ client_id: string; from_period_key: string; to_period_key: string | null }> = [];
  for (const item of asArray(root.office_inactivity_periods)) {
    const row = asObject(item);
    if (!row) continue;
    const clientId = str(row.client_id);
    const from = str(row.from_period_key);
    if (!clientId || !from) continue;
    officeInactivityRows.push({
      client_id: clientId,
      from_period_key: from,
      to_period_key: row.to_period_key == null ? null : String(row.to_period_key),
    });
  }
  const deductionFileClosureRows: Array<{
    client_id: string;
    file_kind: string;
    from_period_key: string;
    to_period_key: string | null;
  }> = [];
  for (const item of asArray(root.deduction_file_closure_periods)) {
    const row = asObject(item);
    if (!row) continue;
    const clientId = str(row.client_id);
    const from = str(row.from_period_key);
    const kind = str(row.file_kind);
    if (!clientId || !from || !kind) continue;
    deductionFileClosureRows.push({
      client_id: clientId,
      file_kind: kind,
      from_period_key: from,
      to_period_key: row.to_period_key == null ? null : String(row.to_period_key),
    });
  }

  return {
    usedRpc: true,
    hasPresentationFacts,
    clients,
    profiles,
    taxSettingsRows,
    snapshots,
    materialFacts,
    payrollWorkflowByClient,
    manualStatusesByClientColumn,
    grantedAssigneesByClient,
    niMonthSettingsByClient,
    notesByClient,
    customColumnPeriodValueRows,
    itdPeriodRows,
    niPeriodRows,
    ni126ByClient,
    annualYearInstancesByClient,
    capitalInstancesByClient,
    annualSubmissions,
    submissionFileMap,
    filingEvidenceByClient,
    obligationRows,
    snapshotsHistory,
    dateRevisions,
    hasIncomeTaxAdvanceHandling,
    hasOfficeStatusColumns,
    hasNoteTypeCodes,
    officeInactivityRows,
    deductionFileClosureRows,
  };
}

export async function loadClientOperationsRegistryFactsRpc(input: {
  organizationId: string;
  periodKey: string;
  payrollPeriodKey: string;
  clientIds: string[] | null;
}): Promise<ClientOperationsRegistryFactsBundle | null> {
  if (factsRpcDisabled) {
    recordRpcOutcome({
      name: CLIENT_OPERATIONS_REGISTRY_FACTS_RPC,
      result: 'fallback',
      reason: 'rpc_disabled',
      duration_ms: 0,
      payload_bytes: null,
    });
    return null;
  }
  if (input.clientIds && input.clientIds.length === 0) {
    return mapClientOperationsRegistryFactsJson({
      clients: [],
      profiles: [],
      tax_settings: [],
      snapshots: [],
      material_facts: [],
      payroll_state: [],
      manual_statuses: [],
      assignees: [],
      ni_month_settings: [],
      notes: [],
      custom_column_period_values: [],
      itd_period_rows: [],
      ni_period_rows: [],
      ni_126_cycles: [],
      annual_year_instances: [],
      capital_instances: [],
      annual_submissions: [],
      annual_submission_files: [],
      filing_evidence: [],
      obligations: [],
      snapshots_history: [],
      date_revisions: [],
    });
  }
  const started = performance.now();
  const { data, error } = await supabaseAdmin.rpc(CLIENT_OPERATIONS_REGISTRY_FACTS_RPC, {
    p_organization_id: input.organizationId,
    p_period_key: input.periodKey,
    p_payroll_period_key: input.payrollPeriodKey,
    p_client_ids: input.clientIds,
  });
  const duration_ms = performance.now() - started;
  if (error) {
    if (isSupabasePermissionDeniedError(error)) {
      recordRpcOutcome({
        name: CLIENT_OPERATIONS_REGISTRY_FACTS_RPC,
        result: 'error',
        reason: 'permission_denied',
        duration_ms,
        payload_bytes: null,
      });
      throw new Error(error.message || 'Failed to load client operations registry facts');
    }
    if (isSupabaseMissingRpcError(error, CLIENT_OPERATIONS_REGISTRY_FACTS_RPC)) {
      factsRpcDisabled = true;
      recordRpcOutcome({
        name: CLIENT_OPERATIONS_REGISTRY_FACTS_RPC,
        result: 'fallback',
        reason: 'missing_rpc',
        duration_ms,
        payload_bytes: null,
      });
      return null;
    }
    recordRpcOutcome({
      name: CLIENT_OPERATIONS_REGISTRY_FACTS_RPC,
      result: 'error',
      reason: 'rpc_error',
      duration_ms,
      payload_bytes: null,
    });
    throw new Error(error.message || 'Failed to load client operations registry facts');
  }
  recordRpcOutcome({
    name: CLIENT_OPERATIONS_REGISTRY_FACTS_RPC,
    result: 'success',
    reason: null,
    duration_ms,
    payload_bytes: data == null ? 0 : jsonByteLength(data),
  });
  return mapClientOperationsRegistryFactsJson(data);
}
