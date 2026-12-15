/**
 * Tenant-scoped Client Operations tab facts RPCs.
 * Raw rows only — TypeScript still builds aggregates and domain meaning.
 * If PostgREST reports a function missing (PGRST202), fall back to existing loaders.
 * Production already has migration 240; 244 adds sibling bags; 245 inlines case
 * workspace into one SQL statement (no nested 240-family calls).
 * Request-scoped case bags are not a cache of business data or rights: they live
 * only for the current GET/command refresh via AsyncLocalStorage.run.
 */
import { supabaseAdmin } from '../../db/client.js';
import { mapPool } from './client-operations-bounded-pool.js';
import {
  peekCaseWorkspaceFacts,
  runCaseWorkspaceFacts,
} from './client-operations-case-workspace-als.js';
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
export const CLIENT_OPERATIONS_ANNUAL_CAPITAL_TAB_FACTS_RPC = 'client_operations_annual_capital_tab_facts';
export const CLIENT_OPERATIONS_DOCUMENTS_TAB_FACTS_RPC = 'client_operations_documents_tab_facts';
export const CLIENT_OPERATIONS_BUSINESS_PROFILE_FACTS_RPC = 'client_operations_business_profile_facts';
export const CLIENT_OPERATIONS_OBLIGATIONS_TAB_FACTS_RPC = 'client_operations_obligations_tab_facts';
export const CLIENT_OPERATIONS_TASKS_TAB_FACTS_RPC = 'client_operations_tasks_tab_facts';
export const CLIENT_OPERATIONS_CASE_WORKSPACE_FACTS_RPC = 'client_operations_case_workspace_facts';
export const CLIENT_OPERATIONS_CASE_WORKSPACE_INLINE_FACTS_RPC = 'client_operations_case_workspace_inline_facts';
/** Max concurrent PostgREST sibling RPCs when 245 is missing. Shared NANO + 3000 offices. */
export const CASE_WORKSPACE_FALLBACK_CONCURRENCY = 3;

export { peekCaseWorkspaceFacts, runCaseWorkspaceFacts };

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
  /** Present after migration 276. Undefined means the RPC predates income custom fields. */
  incomeCustomFields?: Record<string, unknown>[];
  mainBusinessType: string | null;
};

export type PayrollTabFactsRpc = {
  client: Record<string, unknown> | null;
  tax: Record<string, unknown> | null;
  accounting: Record<string, unknown> | null;
  payroll: Record<string, unknown> | null;
};

export type FeesTabFactsRpc = {
  agreement: Record<string, unknown> | null;
  history: Record<string, unknown>[];
  lines: Record<string, unknown>[];
};

export type TaxSettingsFactsRpc = {
  profile: Record<string, unknown> | null;
  tax: Record<string, unknown> | null;
  client: { tax_id: string | null; display_name: string | null };
};

export type AnnualCapitalTabFactsRpc = {
  profiles: Record<string, unknown>[];
  documents: Record<string, unknown>[];
  submissions: Record<string, unknown>[];
  fileAssets: Array<{
    id: string;
    file_name: string | null;
    mime_type: string | null;
    created_at: string | null;
  }>;
};

export type DocumentsTabFactsRpc = {
  profile: Record<string, unknown> | null;
  folders: Record<string, unknown>[];
  documents: Record<string, unknown>[];
};

export type BusinessProfileFactsRpc = {
  accounting: Record<string, unknown> | null;
  client: { business_opened_on: string | null; ended_at: string | null };
};

export type ObligationsTabFactsRpc = {
  obligations: Record<string, unknown>[];
  tax: Record<string, unknown> | null;
  profile: Record<string, unknown> | null;
  payrollPeriodState: Record<string, unknown>[];
  niDeductionsPeriod: Record<string, unknown>[];
};

export type TasksTabFactsRpc = {
  tasks: Record<string, unknown>[];
  client: { display_name: string | null };
};

export type ClientOperationsCaseWorkspaceFacts = {
  client: Record<string, unknown> | null;
  primaryContact: Record<string, unknown> | null;
  profile: Record<string, unknown> | null;
  tax: TaxSettingsFactsRpc | null | undefined;
  accounting: AccountingWorkspaceFactsRpc | null | undefined;
  payroll: PayrollTabFactsRpc | null | undefined;
  fees: FeesTabFactsRpc | null | undefined;
  annualCapital: AnnualCapitalTabFactsRpc | null | undefined;
  documents: DocumentsTabFactsRpc | null | undefined;
  businessProfile: BusinessProfileFactsRpc | null | undefined;
  obligations: ObligationsTabFactsRpc | null | undefined;
  tasks: TasksTabFactsRpc | null | undefined;
};

function mapAccountingWorkspaceFacts(root: Record<string, unknown> | null): AccountingWorkspaceFactsRpc | null {
  if (!root) return null;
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
    ...(Object.prototype.hasOwnProperty.call(root, 'income_custom_fields')
      ? { incomeCustomFields: asArray(root.income_custom_fields).map((item) => asObject(item) ?? {}) }
      : {}),
    mainBusinessType: root.main_business_type == null ? null : String(root.main_business_type),
  };
}

function mapPayrollTabFacts(root: Record<string, unknown> | null): PayrollTabFactsRpc | null {
  if (!root) return null;
  return {
    client: asObject(root.client),
    tax: asObject(root.tax),
    accounting: asObject(root.accounting),
    payroll: asObject(root.payroll),
  };
}

function mapFeesTabFacts(root: Record<string, unknown> | null): FeesTabFactsRpc | null {
  if (!root) return null;
  return {
    agreement: asObject(root.agreement),
    history: asArray(root.history).map((item) => asObject(item) ?? {}),
    lines: asArray(root.lines).map((item) => asObject(item) ?? {}),
  };
}

function mapTaxSettingsFacts(root: Record<string, unknown> | null): TaxSettingsFactsRpc | null {
  if (!root) return null;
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

function mapAnnualCapitalTabFacts(root: Record<string, unknown> | null): AnnualCapitalTabFactsRpc | null {
  if (!root) return null;
  return {
    profiles: asArray(root.profiles).map((item) => asObject(item) ?? {}),
    documents: asArray(root.documents).map((item) => asObject(item) ?? {}),
    submissions: asArray(root.submissions).map((item) => asObject(item) ?? {}),
    fileAssets: asArray(root.file_assets).map((item) => {
      const row = asObject(item) ?? {};
      return {
        id: str(row.id),
        file_name: row.file_name == null ? null : String(row.file_name),
        mime_type: row.mime_type == null ? null : String(row.mime_type),
        created_at: row.created_at == null ? null : String(row.created_at),
      };
    }).filter((row) => row.id),
  };
}

function mapDocumentsTabFacts(root: Record<string, unknown> | null): DocumentsTabFactsRpc | null {
  if (!root) return null;
  return {
    profile: asObject(root.profile),
    folders: asArray(root.folders).map((item) => asObject(item) ?? {}),
    documents: asArray(root.documents).map((item) => asObject(item) ?? {}),
  };
}

function mapBusinessProfileFacts(root: Record<string, unknown> | null): BusinessProfileFactsRpc | null {
  if (!root) return null;
  const client = asObject(root.client);
  return {
    accounting: asObject(root.accounting),
    client: {
      business_opened_on: client?.business_opened_on == null ? null : String(client.business_opened_on),
      ended_at: client?.ended_at == null ? null : String(client.ended_at),
    },
  };
}

function mapObligationsTabFacts(root: Record<string, unknown> | null): ObligationsTabFactsRpc | null {
  if (!root) return null;
  return {
    obligations: asArray(root.obligations).map((item) => asObject(item) ?? {}),
    tax: asObject(root.tax),
    profile: asObject(root.profile),
    payrollPeriodState: asArray(root.payroll_period_state).map((item) => asObject(item) ?? {}),
    niDeductionsPeriod: asArray(root.ni_deductions_period).map((item) => asObject(item) ?? {}),
  };
}

function mapTasksTabFacts(root: Record<string, unknown> | null): TasksTabFactsRpc | null {
  if (!root) return null;
  const client = asObject(root.client);
  return {
    tasks: asArray(root.tasks).map((item) => asObject(item) ?? {}),
    client: {
      display_name: client?.display_name == null ? null : String(client.display_name),
    },
  };
}

export function mapCaseWorkspaceFacts(root: Record<string, unknown>): ClientOperationsCaseWorkspaceFacts {
  return {
    client: asObject(root.client),
    primaryContact: asObject(root.primary_contact),
    profile: asObject(root.profile),
    tax: mapTaxSettingsFacts(asObject(root.tax)),
    accounting: mapAccountingWorkspaceFacts(asObject(root.accounting)),
    payroll: mapPayrollTabFacts(asObject(root.payroll)),
    fees: mapFeesTabFacts(asObject(root.fees)),
    annualCapital: mapAnnualCapitalTabFacts(asObject(root.annual_capital)),
    documents: mapDocumentsTabFacts(asObject(root.documents)),
    businessProfile: mapBusinessProfileFacts(asObject(root.business_profile)),
    obligations: mapObligationsTabFacts(asObject(root.obligations)),
    tasks: mapTasksTabFacts(asObject(root.tasks)),
  };
}

export async function loadAccountingWorkspaceFactsRpc(
  organizationId: string,
  clientId: string,
): Promise<AccountingWorkspaceFactsRpc | null | undefined> {
  const peeked = peekCaseWorkspaceFacts<ClientOperationsCaseWorkspaceFacts>(organizationId, clientId);
  if (peeked && peeked.accounting !== undefined) return peeked.accounting;
  const root = await rpcJson(CLIENT_OPERATIONS_ACCOUNTING_WORKSPACE_FACTS_RPC, {
    p_organization_id: organizationId,
    p_client_id: clientId,
  });
  if (root === undefined) return undefined;
  if (root === null) return null;
  return mapAccountingWorkspaceFacts(root);
}

export async function loadPayrollTabFactsRpc(
  organizationId: string,
  clientId: string,
): Promise<PayrollTabFactsRpc | null | undefined> {
  const peeked = peekCaseWorkspaceFacts<ClientOperationsCaseWorkspaceFacts>(organizationId, clientId);
  if (peeked && peeked.payroll !== undefined) return peeked.payroll;
  const root = await rpcJson(CLIENT_OPERATIONS_PAYROLL_TAB_FACTS_RPC, {
    p_organization_id: organizationId,
    p_client_id: clientId,
  });
  if (root === undefined) return undefined;
  if (root === null) return null;
  return mapPayrollTabFacts(root);
}

export async function loadFeesTabFactsRpc(
  organizationId: string,
  clientId: string,
): Promise<FeesTabFactsRpc | null | undefined> {
  const peeked = peekCaseWorkspaceFacts<ClientOperationsCaseWorkspaceFacts>(organizationId, clientId);
  if (peeked && peeked.fees !== undefined) return peeked.fees;
  const root = await rpcJson(CLIENT_OPERATIONS_FEES_TAB_FACTS_RPC, {
    p_organization_id: organizationId,
    p_client_id: clientId,
  });
  if (root === undefined) return undefined;
  if (root === null) return null;
  return mapFeesTabFacts(root);
}

export async function loadTaxSettingsFactsRpc(
  organizationId: string,
  clientId: string,
): Promise<TaxSettingsFactsRpc | null | undefined> {
  const peeked = peekCaseWorkspaceFacts<ClientOperationsCaseWorkspaceFacts>(organizationId, clientId);
  if (peeked && peeked.tax !== undefined) return peeked.tax;
  const root = await rpcJson(CLIENT_OPERATIONS_TAX_SETTINGS_FACTS_RPC, {
    p_organization_id: organizationId,
    p_client_id: clientId,
  });
  if (root === undefined) return undefined;
  if (root === null) return null;
  return mapTaxSettingsFacts(root);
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

export async function loadAnnualCapitalTabFactsRpc(
  organizationId: string,
  clientId: string,
): Promise<AnnualCapitalTabFactsRpc | null | undefined> {
  const peeked = peekCaseWorkspaceFacts<ClientOperationsCaseWorkspaceFacts>(organizationId, clientId);
  if (peeked && peeked.annualCapital !== undefined) return peeked.annualCapital;
  const root = await rpcJson(CLIENT_OPERATIONS_ANNUAL_CAPITAL_TAB_FACTS_RPC, {
    p_organization_id: organizationId,
    p_client_id: clientId,
  });
  if (root === undefined) return undefined;
  if (root === null) return null;
  return mapAnnualCapitalTabFacts(root);
}

export async function loadDocumentsTabFactsRpc(
  organizationId: string,
  clientId: string,
): Promise<DocumentsTabFactsRpc | null | undefined> {
  const peeked = peekCaseWorkspaceFacts<ClientOperationsCaseWorkspaceFacts>(organizationId, clientId);
  if (peeked && peeked.documents !== undefined) return peeked.documents;
  const root = await rpcJson(CLIENT_OPERATIONS_DOCUMENTS_TAB_FACTS_RPC, {
    p_organization_id: organizationId,
    p_client_id: clientId,
  });
  if (root === undefined) return undefined;
  if (root === null) return null;
  return mapDocumentsTabFacts(root);
}

export async function loadBusinessProfileFactsRpc(
  organizationId: string,
  clientId: string,
): Promise<BusinessProfileFactsRpc | null | undefined> {
  const peeked = peekCaseWorkspaceFacts<ClientOperationsCaseWorkspaceFacts>(organizationId, clientId);
  if (peeked && peeked.businessProfile !== undefined) return peeked.businessProfile;
  const root = await rpcJson(CLIENT_OPERATIONS_BUSINESS_PROFILE_FACTS_RPC, {
    p_organization_id: organizationId,
    p_client_id: clientId,
  });
  if (root === undefined) return undefined;
  if (root === null) return null;
  return mapBusinessProfileFacts(root);
}

export async function loadObligationsTabFactsRpc(
  organizationId: string,
  clientId: string,
): Promise<ObligationsTabFactsRpc | null | undefined> {
  const peeked = peekCaseWorkspaceFacts<ClientOperationsCaseWorkspaceFacts>(organizationId, clientId);
  if (peeked && peeked.obligations !== undefined) return peeked.obligations;
  const root = await rpcJson(CLIENT_OPERATIONS_OBLIGATIONS_TAB_FACTS_RPC, {
    p_organization_id: organizationId,
    p_client_id: clientId,
  });
  if (root === undefined) return undefined;
  if (root === null) return null;
  return mapObligationsTabFacts(root);
}

export async function loadTasksTabFactsRpc(
  organizationId: string,
  clientId: string,
): Promise<TasksTabFactsRpc | null | undefined> {
  const peeked = peekCaseWorkspaceFacts<ClientOperationsCaseWorkspaceFacts>(organizationId, clientId);
  if (peeked && peeked.tasks !== undefined) return peeked.tasks;
  const root = await rpcJson(CLIENT_OPERATIONS_TASKS_TAB_FACTS_RPC, {
    p_organization_id: organizationId,
    p_client_id: clientId,
  });
  if (root === undefined) return undefined;
  if (root === null) return null;
  return mapTasksTabFacts(root);
}

function mapOptionalBag<T>(
  root: Record<string, unknown> | null | undefined,
  map: (value: Record<string, unknown> | null) => T | null,
): T | null | undefined {
  if (root === undefined) return undefined;
  return map(root);
}

/**
 * 244 nested `client_operations_case_workspace_facts` is slow because PostgreSQL
 * evaluates nested SQL function arguments sequentially (wall = sum of sibling
 * scans). 245 inlines the same raw subqueries in one statement: one snapshot,
 * one HTTP round-trip, no 12-way PostgREST fan-out. Fallback (PGRST202) loads
 * identity first, then 240-family siblings with concurrency 3 — never the
 * nested composer and never 12 concurrent statements.
 */
export async function loadCaseWorkspaceFactsRpc(
  organizationId: string,
  clientId: string,
): Promise<ClientOperationsCaseWorkspaceFacts | null | undefined> {
  const args = { p_organization_id: organizationId, p_client_id: clientId };
  const inlineRoot = await rpcJson(CLIENT_OPERATIONS_CASE_WORKSPACE_INLINE_FACTS_RPC, args);
  if (inlineRoot !== undefined) {
    if (inlineRoot === null) return null;
    return mapCaseWorkspaceFacts(inlineRoot);
  }
  return loadCaseWorkspaceFactsGroupedFallback(organizationId, clientId, args);
}

async function loadCaseWorkspaceFactsGroupedFallback(
  organizationId: string,
  clientId: string,
  args: { p_organization_id: string; p_client_id: string },
): Promise<ClientOperationsCaseWorkspaceFacts | null | undefined> {
  const [clientRes, contactRes, profileRes] = await Promise.all([
    supabaseAdmin
      .from('clients')
      .select(
        'id, display_name, tax_id, status, email, phone, address, city, notes, treatment_started_on, business_opened_on, ended_at',
      )
      .eq('organization_id', organizationId)
      .eq('id', clientId)
      .maybeSingle(),
    supabaseAdmin
      .from('client_contacts')
      .select('full_name, email, phone, title')
      .eq('organization_id', organizationId)
      .eq('client_id', clientId)
      .eq('is_primary', true)
      .maybeSingle(),
    supabaseAdmin
      .from('client_operational_profiles')
      .select(
        'client_id, business_type, payroll_flag, material_brought_flag, vat_status, income_tax_advance_status, national_insurance_status, national_insurance_deductions_status, income_tax_deductions_status, assigned_handler_user_id, notes_summary, salary_data_received_flag, income_data_received_flag',
      )
      .eq('organization_id', organizationId)
      .eq('client_id', clientId)
      .maybeSingle(),
  ]);
  if (clientRes.error && !clientRes.data) {
    throw new Error(clientRes.error.message || 'Failed to load client workspace facts');
  }
  if (!clientRes.data) return null;

  const siblingJobs = [
    { key: 'tax' as const, run: () => rpcJson(CLIENT_OPERATIONS_TAX_SETTINGS_FACTS_RPC, args) },
    { key: 'accounting' as const, run: () => rpcJson(CLIENT_OPERATIONS_ACCOUNTING_WORKSPACE_FACTS_RPC, args) },
    { key: 'payroll' as const, run: () => rpcJson(CLIENT_OPERATIONS_PAYROLL_TAB_FACTS_RPC, args) },
    { key: 'fees' as const, run: () => rpcJson(CLIENT_OPERATIONS_FEES_TAB_FACTS_RPC, args) },
    { key: 'annual' as const, run: () => rpcJson(CLIENT_OPERATIONS_ANNUAL_CAPITAL_TAB_FACTS_RPC, args) },
    { key: 'documents' as const, run: () => rpcJson(CLIENT_OPERATIONS_DOCUMENTS_TAB_FACTS_RPC, args) },
    { key: 'business' as const, run: () => rpcJson(CLIENT_OPERATIONS_BUSINESS_PROFILE_FACTS_RPC, args) },
    { key: 'obligations' as const, run: () => rpcJson(CLIENT_OPERATIONS_OBLIGATIONS_TAB_FACTS_RPC, args) },
    { key: 'tasks' as const, run: () => rpcJson(CLIENT_OPERATIONS_TASKS_TAB_FACTS_RPC, args) },
  ];
  const siblingRoots = await mapPool(siblingJobs, CASE_WORKSPACE_FALLBACK_CONCURRENCY, (job) => job.run());
  const byKey = Object.fromEntries(siblingJobs.map((job, index) => [job.key, siblingRoots[index]])) as Record<
    (typeof siblingJobs)[number]['key'],
    Record<string, unknown> | null | undefined
  >;

  return {
    client: (clientRes.data as Record<string, unknown> | null) ?? null,
    primaryContact: (contactRes.data as Record<string, unknown> | null) ?? null,
    profile: (profileRes.data as Record<string, unknown> | null) ?? null,
    tax: mapOptionalBag(byKey.tax, mapTaxSettingsFacts),
    accounting: mapOptionalBag(byKey.accounting, mapAccountingWorkspaceFacts),
    payroll: mapOptionalBag(byKey.payroll, mapPayrollTabFacts),
    fees: mapOptionalBag(byKey.fees, mapFeesTabFacts),
    annualCapital: mapOptionalBag(byKey.annual, mapAnnualCapitalTabFacts),
    documents: mapOptionalBag(byKey.documents, mapDocumentsTabFacts),
    businessProfile: mapOptionalBag(byKey.business, mapBusinessProfileFacts),
    obligations: mapOptionalBag(byKey.obligations, mapObligationsTabFacts),
    tasks: mapOptionalBag(byKey.tasks, mapTasksTabFacts),
  };
}
