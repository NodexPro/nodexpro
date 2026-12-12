/**
 * Tenant-scoped quick-profile facts. Raw rows only — TypeScript still builds the aggregate.
 * If PostgREST reports the function missing (PGRST202), fall back to the existing table reads.
 */
import { supabaseAdmin } from '../../db/client.js';
import { jsonByteLength } from '../../shared/observability.js';
import { recordRpcOutcome } from '../../shared/performance-observability.js';
import {
  isSupabaseMissingRpcError,
  isSupabasePermissionDeniedError,
} from '../../shared/supabase-errors.js';

export const CLIENT_OPERATIONS_QUICK_PROFILE_FACTS_RPC = 'client_operations_quick_profile_facts';

export type QuickProfileFactsClient = {
  id: string;
  display_name: string | null;
  tax_id: string | null;
  phone: string | null;
};

export type QuickProfileFactsContact = { phone: string | null };
export type QuickProfileFactsProfile = {
  business_type: string | null;
  payroll_flag: boolean | null;
  income_tax_advance_status: string | null;
};
export type QuickProfileFactsAccountingSettings = {
  income_management_system: string | null;
  has_vehicles: boolean | null;
};
export type QuickProfileFactsExpenseItem = {
  expense_type_code: string;
  business_percent: number | null;
  monthly_amount_ils: number | null;
  sort_order: number | null;
};
export type QuickProfileFactsTaxSettings = {
  vat_type: string | null;
  vat_frequency: string | null;
  vat_due_type: string | null;
  income_tax_advance_enabled: boolean;
  income_tax_advance_percent: number | null;
  income_tax_advance_frequency: string | null;
  income_tax_file_number: string | null;
  income_tax_deductions_enabled: boolean;
  income_tax_deductions_file_number: string | null;
  income_tax_deductions_frequency: string | null;
  national_insurance_deductions_file_number: string | null;
};
export type QuickProfileFactsFleetRow = {
  vehicle_status: string | null;
  business_use_percent: number | null;
  license_plate: string | null;
};

export type ClientOperationsQuickProfileFacts = {
  client: QuickProfileFactsClient | null;
  primaryContact: QuickProfileFactsContact | null;
  profile: QuickProfileFactsProfile | null;
  accountingSettings: QuickProfileFactsAccountingSettings | null;
  expenseItems: QuickProfileFactsExpenseItem[];
  taxSettings: QuickProfileFactsTaxSettings | null;
  fleet: QuickProfileFactsFleetRow[];
};

let factsRpcDisabled = false;

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function str(value: unknown): string | null {
  if (value == null) return null;
  return String(value);
}

function bool(value: unknown, fallback = false): boolean {
  if (typeof value === 'boolean') return value;
  return fallback;
}

function num(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
}

export function mapClientOperationsQuickProfileFactsJson(
  data: unknown,
): ClientOperationsQuickProfileFacts | null {
  const root = asObject(data);
  if (!root) return null;
  const clientRow = asObject(root.client);
  const contactRow = asObject(root.primary_contact);
  const profileRow = asObject(root.profile);
  const settingsRow = asObject(root.accounting_settings);
  const taxRow = asObject(root.tax_settings);
  const expenseRows = Array.isArray(root.expense_items) ? root.expense_items : [];
  const fleetRows = Array.isArray(root.fleet) ? root.fleet : [];
  return {
    client: clientRow
      ? {
          id: String(clientRow.id ?? ''),
          display_name: str(clientRow.display_name),
          tax_id: str(clientRow.tax_id),
          phone: str(clientRow.phone),
        }
      : null,
    primaryContact: contactRow ? { phone: str(contactRow.phone) } : null,
    profile: profileRow
      ? {
          business_type: str(profileRow.business_type),
          payroll_flag:
            typeof profileRow.payroll_flag === 'boolean' ? profileRow.payroll_flag : null,
          income_tax_advance_status: str(profileRow.income_tax_advance_status),
        }
      : null,
    accountingSettings: settingsRow
      ? {
          income_management_system: str(settingsRow.income_management_system),
          has_vehicles:
            typeof settingsRow.has_vehicles === 'boolean' ? settingsRow.has_vehicles : null,
        }
      : null,
    expenseItems: expenseRows
      .map((row) => {
        const rec = asObject(row);
        if (!rec) return null;
        const code = String(rec.expense_type_code ?? '').trim();
        if (!code) return null;
        return {
          expense_type_code: code,
          business_percent: num(rec.business_percent),
          monthly_amount_ils: num(rec.monthly_amount_ils),
          sort_order: num(rec.sort_order),
        };
      })
      .filter((row): row is QuickProfileFactsExpenseItem => row != null),
    taxSettings: taxRow
      ? {
          vat_type: str(taxRow.vat_type),
          vat_frequency: str(taxRow.vat_frequency),
          vat_due_type: str(taxRow.vat_due_type),
          income_tax_advance_enabled: bool(taxRow.income_tax_advance_enabled),
          income_tax_advance_percent: num(taxRow.income_tax_advance_percent),
          income_tax_advance_frequency: str(taxRow.income_tax_advance_frequency),
          income_tax_file_number: str(taxRow.income_tax_file_number),
          income_tax_deductions_enabled: bool(taxRow.income_tax_deductions_enabled),
          income_tax_deductions_file_number: str(taxRow.income_tax_deductions_file_number),
          income_tax_deductions_frequency: str(taxRow.income_tax_deductions_frequency),
          national_insurance_deductions_file_number: str(
            taxRow.national_insurance_deductions_file_number,
          ),
        }
      : null,
    fleet: fleetRows
      .map((row) => {
        const rec = asObject(row);
        if (!rec) return null;
        return {
          vehicle_status: str(rec.vehicle_status),
          business_use_percent: num(rec.business_use_percent),
          license_plate: str(rec.license_plate),
        };
      })
      .filter((row): row is QuickProfileFactsFleetRow => row != null),
  };
}

async function loadClientOperationsQuickProfileFactsTables(input: {
  organizationId: string;
  clientId: string;
}): Promise<ClientOperationsQuickProfileFacts> {
  const [
    { data: client },
    { data: primaryContact },
    { data: profile },
    { data: accountingSettings },
    { data: expenseItems },
    { data: taxSettingsRow },
    { data: fleetRows },
  ] = await Promise.all([
    supabaseAdmin
      .from('clients')
      .select('id, display_name, tax_id, phone')
      .eq('organization_id', input.organizationId)
      .eq('id', input.clientId)
      .maybeSingle(),
    supabaseAdmin
      .from('client_contacts')
      .select('phone')
      .eq('organization_id', input.organizationId)
      .eq('client_id', input.clientId)
      .eq('is_primary', true)
      .maybeSingle(),
    supabaseAdmin
      .from('client_operational_profiles')
      .select('business_type, payroll_flag, income_tax_advance_status')
      .eq('organization_id', input.organizationId)
      .eq('client_id', input.clientId)
      .maybeSingle(),
    supabaseAdmin
      .from('client_accounting_settings')
      .select('income_management_system, has_vehicles')
      .eq('organization_id', input.organizationId)
      .eq('client_id', input.clientId)
      .maybeSingle(),
    supabaseAdmin
      .from('client_accounting_expense_items')
      .select('expense_type_code, business_percent, monthly_amount_ils, sort_order')
      .eq('organization_id', input.organizationId)
      .eq('client_id', input.clientId)
      .order('sort_order', { ascending: true }),
    supabaseAdmin
      .from('client_tax_settings')
      .select(
        'vat_type, vat_frequency, vat_due_type, income_tax_advance_enabled, income_tax_advance_percent, income_tax_advance_frequency, income_tax_file_number, income_tax_deductions_enabled, income_tax_deductions_file_number, income_tax_deductions_frequency, national_insurance_deductions_file_number',
      )
      .eq('organization_id', input.organizationId)
      .eq('client_id', input.clientId)
      .maybeSingle(),
    supabaseAdmin
      .from('client_accounting_vehicle_fleet')
      .select('vehicle_status, business_use_percent, license_plate')
      .eq('organization_id', input.organizationId)
      .eq('client_id', input.clientId)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true }),
  ]);
  return {
    client: (client as QuickProfileFactsClient | null) ?? null,
    primaryContact: (primaryContact as QuickProfileFactsContact | null) ?? null,
    profile: (profile as QuickProfileFactsProfile | null) ?? null,
    accountingSettings: (accountingSettings as QuickProfileFactsAccountingSettings | null) ?? null,
    expenseItems: (expenseItems as QuickProfileFactsExpenseItem[] | null) ?? [],
    taxSettings: (taxSettingsRow as QuickProfileFactsTaxSettings | null) ?? null,
    fleet: (fleetRows as QuickProfileFactsFleetRow[] | null) ?? [],
  };
}

export async function loadClientOperationsQuickProfileFacts(input: {
  organizationId: string;
  clientId: string;
}): Promise<ClientOperationsQuickProfileFacts> {
  if (factsRpcDisabled) {
    recordRpcOutcome({
      name: CLIENT_OPERATIONS_QUICK_PROFILE_FACTS_RPC,
      result: 'fallback',
      reason: 'rpc_disabled',
      duration_ms: 0,
      payload_bytes: null,
    });
    return loadClientOperationsQuickProfileFactsTables(input);
  }
  const started = performance.now();
  const { data, error } = await supabaseAdmin.rpc(CLIENT_OPERATIONS_QUICK_PROFILE_FACTS_RPC, {
    p_organization_id: input.organizationId,
    p_client_id: input.clientId,
  });
  const duration_ms = performance.now() - started;
  if (error) {
    if (isSupabasePermissionDeniedError(error)) {
      recordRpcOutcome({
        name: CLIENT_OPERATIONS_QUICK_PROFILE_FACTS_RPC,
        result: 'error',
        reason: 'permission_denied',
        duration_ms,
        payload_bytes: null,
      });
      throw new Error(error.message || 'Failed to load client operations quick profile facts');
    }
    if (isSupabaseMissingRpcError(error, CLIENT_OPERATIONS_QUICK_PROFILE_FACTS_RPC)) {
      factsRpcDisabled = true;
      recordRpcOutcome({
        name: CLIENT_OPERATIONS_QUICK_PROFILE_FACTS_RPC,
        result: 'fallback',
        reason: 'missing_rpc',
        duration_ms,
        payload_bytes: null,
      });
      return loadClientOperationsQuickProfileFactsTables(input);
    }
    recordRpcOutcome({
      name: CLIENT_OPERATIONS_QUICK_PROFILE_FACTS_RPC,
      result: 'error',
      reason: 'rpc_error',
      duration_ms,
      payload_bytes: null,
    });
    throw new Error(error.message || 'Failed to load client operations quick profile facts');
  }
  const mapped = mapClientOperationsQuickProfileFactsJson(data);
  recordRpcOutcome({
    name: CLIENT_OPERATIONS_QUICK_PROFILE_FACTS_RPC,
    result: 'success',
    reason: null,
    duration_ms,
    payload_bytes: data == null ? 0 : jsonByteLength(data),
  });
  return mapped ?? loadClientOperationsQuickProfileFactsTables(input);
}
