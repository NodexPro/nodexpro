/**
 * Tenant-scoped Client Operations tab facts RPCs.
 * Raw rows only — TypeScript still builds aggregates and domain meaning.
 * If PostgREST reports a function missing (PGRST202), fall back to existing loaders.
 * Production already has migration 240; fallback is only for local/unmigrated databases.
 */
import { supabaseAdmin } from '../../db/client.js';
import { jsonByteLength } from '../../shared/observability.js';
import { recordRpcOutcome } from '../../shared/performance-observability.js';
import {
  isSupabaseMissingRpcError,
  isSupabasePermissionDeniedError,
} from '../../shared/supabase-errors.js';

export const CLIENT_OPERATIONS_ACCOUNTING_WORKSPACE_FACTS_RPC = 'client_operations_accounting_workspace_facts';
export const CLIENT_OPERATIONS_PAYROLL_TAB_FACTS_RPC = 'client_operations_payroll_tab_facts';
export const CLIENT_OPERATIONS_FEES_TAB_FACTS_RPC = 'client_operations_fees_tab_facts';
export const CLIENT_OPERATIONS_TAX_SETTINGS_FACTS_RPC = 'client_operations_tax_settings_facts';
export const CLIENT_OPERATIONS_USER_COLUMNS_PERIOD_FACTS_RPC = 'client_operations_user_columns_period_facts';

const rpcDisabled = new Set<string>();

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

function uuidList(value: unknown): string[] {
  return asArray(value).map((item) => str(item)).filter(Boolean);
}

async function rpcJson(
  name: string,
  args: Record<string, unknown>,
): Promise<Record<string, unknown> | null | undefined> {
  if (rpcDisabled.has(name)) {
    recordRpcOutcome({
      name,
      result: 'fallback',
      reason: 'rpc_disabled',
      duration_ms: 0,
      payload_bytes: null,
    });
    return undefined;
  }
  const started = performance.now();
  const { data, error } = await supabaseAdmin.rpc(name, args);
  const duration_ms = performance.now() - started;
  if (error) {
    if (isSupabasePermissionDeniedError(error)) {
      recordRpcOutcome({
        name,
        result: 'error',
        reason: 'permission_denied',
        duration_ms,
        payload_bytes: null,
      });
      throw new Error(error.message || `Failed to load ${name}`);
    }
    if (isSupabaseMissingRpcError(error, name)) {
      rpcDisabled.add(name);
      recordRpcOutcome({
        name,
        result: 'fallback',
        reason: 'missing_rpc',
        duration_ms,
        payload_bytes: null,
      });
      return undefined;
    }
    recordRpcOutcome({
      name,
      result: 'error',
      reason: 'rpc_error',
      duration_ms,
      payload_bytes: null,
    });
    throw new Error(error.message || `Failed to load ${name}`);
  }
  recordRpcOutcome({
    name,
    result: 'success',
    reason: null,
    duration_ms,
    payload_bytes: data == null ? 0 : jsonByteLength(data),
  });
  if (data == null) return null;
  return asObject(data) ?? {};
}

export type AccountingWorkspaceFactsRpc = {
  parent: Record<string, unknown> | null;
  expenses: Array<{ expense_type_code: string; business_percent: number | null; monthly_amount_ils: number | null }>;
  incomeSources: Array<{
    source_code: string;
    monthly_amount: number | null;
    workplace_name: string | null;
    employment_scope: string | null;
    source_details: string | null;
  }>;
  vehicles: Record<string, unknown>[];
  emCustomFields: Record<string, unknown>[];
  mainBusinessType: string | null;
};

export async function loadAccountingWorkspaceFactsRpc(
  organizationId: string,
  clientId: string,
): Promise<AccountingWorkspaceFactsRpc | null | undefined> {
  const root = await rpcJson(CLIENT_OPERATIONS_ACCOUNTING_WORKSPACE_FACTS_RPC, {
    p_organization_id: organizationId,
    p_client_id: clientId,
  });
  if (root === undefined) return undefined;
  if (root === null) return null;
  return {
    parent: asObject(root.parent),
    expenses: asArray(root.expenses).map((item) => {
      const row = asObject(item) ?? {};
      return {
        expense_type_code: str(row.expense_type_code),
        business_percent: row.business_percent == null ? null : Number(row.business_percent),
        monthly_amount_ils: row.monthly_amount_ils == null ? null : Number(row.monthly_amount_ils),
      };
    }),
    incomeSources: asArray(root.income_sources).map((item) => {
      const row = asObject(item) ?? {};
      return {
        source_code: str(row.source_code),
        monthly_amount: row.monthly_amount == null ? null : Number(row.monthly_amount),
        workplace_name: row.workplace_name == null ? null : String(row.workplace_name),
        employment_scope: row.employment_scope == null ? null : String(row.employment_scope),
        source_details: row.source_details == null ? null : String(row.source_details),
      };
    }),
    vehicles: asArray(root.vehicles).map((item) => asObject(item) ?? {}),
    emCustomFields: asArray(root.em_custom_fields).map((item) => asObject(item) ?? {}),
    mainBusinessType: root.main_business_type == null ? null : String(root.main_business_type),
  };
}

export async function loadPayrollTabFactsRpc(
  organizationId: string,
  clientId: string,
): Promise<{
  client: Record<string, unknown> | null;
  tax: Record<string, unknown> | null;
  accounting: Record<string, unknown> | null;
  payroll: Record<string, unknown> | null;
} | null | undefined> {
  const root = await rpcJson(CLIENT_OPERATIONS_PAYROLL_TAB_FACTS_RPC, {
    p_organization_id: organizationId,
    p_client_id: clientId,
  });
  if (root === undefined) return undefined;
  if (root === null) return null;
  return {
    client: asObject(root.client),
    tax: asObject(root.tax),
    accounting: asObject(root.accounting),
    payroll: asObject(root.payroll),
  };
}

export async function loadFeesTabFactsRpc(
  organizationId: string,
  clientId: string,
): Promise<{
  agreement: Record<string, unknown> | null;
  history: Record<string, unknown>[];
  lines: Record<string, unknown>[];
} | null | undefined> {
  const root = await rpcJson(CLIENT_OPERATIONS_FEES_TAB_FACTS_RPC, {
    p_organization_id: organizationId,
    p_client_id: clientId,
  });
  if (root === undefined) return undefined;
  if (root === null) return null;
  return {
    agreement: asObject(root.agreement),
    history: asArray(root.history).map((item) => asObject(item) ?? {}),
    lines: asArray(root.lines).map((item) => asObject(item) ?? {}),
  };
}

export async function loadTaxSettingsFactsRpc(
  organizationId: string,
  clientId: string,
): Promise<{
  profile: Record<string, unknown> | null;
  tax: Record<string, unknown> | null;
  client: { tax_id: string | null; display_name: string | null };
} | null | undefined> {
  const root = await rpcJson(CLIENT_OPERATIONS_TAX_SETTINGS_FACTS_RPC, {
    p_organization_id: organizationId,
    p_client_id: clientId,
  });
  if (root === undefined) return undefined;
  if (root === null) return null;
  const client = asObject(root.client);
  return {
    profile: asObject(root.profile),
    tax: asObject(root.tax),
    client: {
      tax_id: client?.tax_id == null ? null : String(client.tax_id),
      display_name: client?.display_name == null ? null : String(client.display_name),
    },
  };
}

export type UserColumnsPeriodFactsRpc = {
  visibilityIds: Set<string>;
  visibilityByColumn: Map<string, string[]>;
  setupComplete: boolean;
  unbaselinedLegacyMeaningful: Set<string>;
  periodMeaningful: Set<string>;
  legacyMeaningful: Set<string>;
};

export async function loadUserColumnsPeriodFactsRpc(input: {
  organizationId: string;
  periodKey: string;
  columnIds: string[];
  unbaselinedColumnIds: string[];
}): Promise<UserColumnsPeriodFactsRpc | undefined> {
  const root = await rpcJson(CLIENT_OPERATIONS_USER_COLUMNS_PERIOD_FACTS_RPC, {
    p_organization_id: input.organizationId,
    p_period_key: input.periodKey,
    p_column_ids: input.columnIds,
    p_unbaselined_column_ids: input.unbaselinedColumnIds,
  });
  if (root === undefined) return undefined;
  if (root === null) {
    return {
      visibilityIds: new Set(),
      visibilityByColumn: new Map(),
      setupComplete: false,
      unbaselinedLegacyMeaningful: new Set(),
      periodMeaningful: new Set(),
      legacyMeaningful: new Set(),
    };
  }
  const visibilityByColumn = new Map<string, string[]>();
  for (const item of asArray(root.visibility_rows)) {
    const row = asObject(item);
    if (!row) continue;
    const columnId = str(row.column_id);
    const periodKey = str(row.operational_period_key);
    if (!columnId || !periodKey) continue;
    const list = visibilityByColumn.get(columnId) ?? [];
    list.push(periodKey);
    visibilityByColumn.set(columnId, list);
  }
  for (const [id, list] of visibilityByColumn) visibilityByColumn.set(id, list.sort());
  return {
    visibilityIds: new Set(uuidList(root.visibility_column_ids)),
    visibilityByColumn,
    setupComplete: Boolean(root.setup_complete),
    unbaselinedLegacyMeaningful: new Set(uuidList(root.unbaselined_legacy_meaningful)),
    periodMeaningful: new Set(uuidList(root.period_meaningful)),
    legacyMeaningful: new Set(uuidList(root.legacy_meaningful)),
  };
}
