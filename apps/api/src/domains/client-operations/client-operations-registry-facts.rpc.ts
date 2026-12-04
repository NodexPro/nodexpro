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
  parseSelfEmployedNiHandlingMethod,
  type SelfEmployedNiMonthSettingInput,
} from './client-operations-reporting-dashboard.pure.js';

export const CLIENT_OPERATIONS_REGISTRY_FACTS_RPC = 'client_operations_registry_facts';

export type RegistryFactsClientRow = {
  id: string;
  display_name: string | null;
  tax_id: string | null;
  created_at: string | null;
  is_archived: boolean;
};

export type RegistryFactsTaxRow = {
  client_id: string;
  vat_due_type: string | null;
  vat_frequency: string | null;
  vat_type: string | null;
  income_tax_advance_enabled: boolean;
  income_tax_advance_frequency: string | null;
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

export type ClientOperationsRegistryFactsBundle = {
  usedRpc: true;
  clients: RegistryFactsClientRow[];
  profiles: Array<{ client_id: string } & Record<string, unknown>>;
  taxSettingsRows: RegistryFactsTaxRow[];
  snapshots: Map<string, PeriodApplicabilitySnapshotRow>;
  materialFacts: Map<string, PeriodMaterialFactRow>;
  payrollWorkflowByClient: Map<string, PayrollPeriodWorkflowState>;
  manualStatusesByClientColumn: Map<string, ClientOperationsManualCellStatus>;
  grantedAssigneesByClient: Map<string, string[]>;
  niMonthSettingsByClient: Map<string, RegistryFactsNiMonthRow[]>;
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

  return {
    usedRpc: true,
    clients,
    profiles,
    taxSettingsRows,
    snapshots,
    materialFacts,
    payrollWorkflowByClient,
    manualStatusesByClientColumn,
    grantedAssigneesByClient,
    niMonthSettingsByClient,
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
