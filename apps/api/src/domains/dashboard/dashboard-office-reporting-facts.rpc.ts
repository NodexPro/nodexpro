/**
 * Tenant-scoped dashboard reporting RPC. Raw rows only — TypeScript still builds the aggregate.
 * If PostgREST reports the function missing (PGRST202), fall back to batched table reads.
 */
import { supabaseAdmin } from '../../db/client.js';
import { jsonByteLength } from '../../shared/observability.js';
import { recordRpcOutcome } from '../../shared/performance-observability.js';
import {
  isSupabaseMissingColumnError,
  isSupabaseMissingRpcError,
  isSupabasePermissionDeniedError,
} from '../../shared/supabase-errors.js';
import type {
  AnnualDateRevision,
  DashboardOfficeControlSourceRow,
  DashboardOfficeControlSubmission,
  DashboardReportingClientTax,
  DashboardReportingFiling,
  DashboardReportingLiveClient,
} from './dashboard-office-reporting.pure.js';
import {
  dashboardReportingCategoryFromObligationType,
  isFiledReportingObligationStatus,
  projectDashboardOfficeControlDeadlines,
  type DashboardOfficeControlDeadline,
} from './dashboard-office-reporting.pure.js';

export const DASHBOARD_OFFICE_REPORTING_FACTS_RPC = 'dashboard_office_reporting_facts';

export type DashboardOfficeReportingFacts = {
  usedRpc: boolean;
  workStartPeriodKey: string | null;
  knownPeriodKeys: string[];
  liveClients: DashboardReportingLiveClient[];
  taxClients: DashboardReportingClientTax[];
  filings: DashboardReportingFiling[];
  officeControlDeadlines: DashboardOfficeControlDeadline[];
};

let reportingRpcDisabled = false;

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

function asBool(v: unknown): boolean {
  return v === true || v === 'true' || v === 1;
}

function chunkIds(ids: string[], size: number): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}

function mapTaxRow(
  row: Record<string, unknown>,
  client: { id: string; display_name: string; created_at?: string | null; ended_at?: string | null },
): DashboardReportingClientTax {
  return {
    client_id: client.id,
    display_name: client.display_name,
    vat_type: row.vat_type != null ? String(row.vat_type) : null,
    vat_due_type: row.vat_due_type != null ? String(row.vat_due_type) : null,
    vat_frequency: row.vat_frequency != null ? String(row.vat_frequency) : null,
    income_tax_advance_enabled: asBool(row.income_tax_advance_enabled),
    income_tax_advance_frequency:
      row.income_tax_advance_frequency != null ? String(row.income_tax_advance_frequency) : null,
    income_tax_deductions_enabled: asBool(row.income_tax_deductions_enabled),
    income_tax_deductions_frequency:
      row.income_tax_deductions_frequency != null ? String(row.income_tax_deductions_frequency) : null,
    income_tax_deductions_file_number:
      row.income_tax_deductions_file_number != null ? String(row.income_tax_deductions_file_number) : null,
    income_tax_deductions_handling:
      row.income_tax_deductions_handling != null ? String(row.income_tax_deductions_handling) : null,
    national_insurance_deductions_file_number:
      row.national_insurance_deductions_file_number != null
        ? String(row.national_insurance_deductions_file_number)
        : null,
    created_at: client.created_at ?? null,
    ended_at: client.ended_at ?? null,
  };
}

function mapFilings(rows: unknown[]): DashboardReportingFiling[] {
  const filings: DashboardReportingFiling[] = [];
  for (const item of rows) {
    const row = asObject(item);
    if (!row) continue;
    if (
      !isFiledReportingObligationStatus({
        last_reported_at: row.last_reported_at != null ? String(row.last_reported_at) : null,
        status: row.status != null ? String(row.status) : null,
      })
    ) {
      continue;
    }
    const category = dashboardReportingCategoryFromObligationType(
      row.obligation_type != null ? String(row.obligation_type) : null,
    );
    const period = str(row.period_key);
    if (!category || !period) continue;
    filings.push({
      client_id: str(row.client_id),
      category_key: category,
      reporting_period_key: period,
    });
  }
  return filings;
}

function mapInstances(rows: unknown[], category: 'annual_report' | 'capital_declaration'): DashboardOfficeControlSourceRow[] {
  const out: DashboardOfficeControlSourceRow[] = [];
  for (const item of rows) {
    const row = asObject(item);
    if (!row) continue;
    const clientId = str(row.client_id);
    if (!clientId) continue;
    out.push({
      client_id: clientId,
      category_key: category,
      operational_target_date: row.operational_target_date != null ? String(row.operational_target_date) : null,
      status: row.status != null ? String(row.status) : null,
      tax_year: row.tax_year != null ? Number(row.tax_year) : null,
      instance_id: row.id != null ? String(row.id) : null,
      created_at: row.created_at != null ? String(row.created_at) : null,
      updated_at: row.updated_at != null ? String(row.updated_at) : null,
    });
  }
  return out;
}

function mapSubmissions(rows: unknown[]): DashboardOfficeControlSubmission[] {
  const out: DashboardOfficeControlSubmission[] = [];
  for (const item of rows) {
    const row = asObject(item);
    if (!row) continue;
    const scope = str(row.tab_scope);
    if (scope !== 'annual_report' && scope !== 'capital_declaration') continue;
    out.push({
      client_id: str(row.client_id),
      tab_scope: scope,
      tax_year: row.tax_year != null ? Number(row.tax_year) : null,
      instance_id:
        row.capital_declaration_instance_id != null ? String(row.capital_declaration_instance_id) : null,
      submitted_on: row.submitted_on != null ? String(row.submitted_on) : null,
    });
  }
  return out;
}

function mapRevisions(rows: unknown[]): AnnualDateRevision[] {
  const out: AnnualDateRevision[] = [];
  for (const item of rows) {
    const row = asObject(item);
    if (!row) continue;
    const instanceId = str(row.instance_id);
    const period = str(row.effective_period_key);
    if (!instanceId || !period) continue;
    out.push({
      instance_id: instanceId,
      operational_target_date: row.operational_target_date != null ? String(row.operational_target_date) : null,
      effective_period_key: period,
      recorded_at: row.recorded_at != null ? String(row.recorded_at) : '',
    });
  }
  return out;
}

function mapFacts(raw: unknown, usedRpc: boolean, todayPeriodKey: string): DashboardOfficeReportingFacts {
  const root = asObject(raw) ?? {};
  const liveClients: DashboardReportingLiveClient[] = [];
  const clientById = new Map<
    string,
    { id: string; display_name: string; created_at: string | null; ended_at: string | null }
  >();
  for (const item of asArray(root.clients)) {
    const row = asObject(item);
    if (!row) continue;
    const id = str(row.id);
    if (!id) continue;
    if (asBool(row.is_archived)) continue;
    const display_name = row.display_name != null ? String(row.display_name) : '';
    const created_at = row.created_at != null ? String(row.created_at) : null;
    const ended_at = row.ended_at != null ? String(row.ended_at) : null;
    liveClients.push({ client_id: id, display_name });
    clientById.set(id, { id, display_name, created_at, ended_at });
  }
  const taxClients: DashboardReportingClientTax[] = [];
  for (const item of asArray(root.tax_settings)) {
    const row = asObject(item);
    if (!row) continue;
    const client = clientById.get(str(row.client_id));
    if (!client) continue;
    taxClients.push(mapTaxRow(row, client));
  }
  const instances = [
    ...mapInstances(asArray(root.annual_year_instances), 'annual_report'),
    ...mapInstances(asArray(root.capital_instances), 'capital_declaration'),
  ];
  return {
    usedRpc,
    workStartPeriodKey: str(root.work_start_period_key) || null,
    knownPeriodKeys: asArray(root.known_period_keys)
      .map((value) => str(value))
      .filter((key) => /^\d{4}-(0[1-9]|1[0-2])$/.test(key)),
    liveClients,
    taxClients,
    filings: mapFilings(asArray(root.obligations)),
    officeControlDeadlines: projectDashboardOfficeControlDeadlines({
      instances,
      submissions: mapSubmissions(asArray(root.submissions)),
      revisions: mapRevisions(asArray(root.date_revisions)),
      todayPeriodKey,
    }),
  };
}

async function fetchOrgRowsForClientIds<T>(
  table: string,
  columns: string,
  orgId: string,
  clientIds: string[],
): Promise<T[]> {
  const parts = await Promise.all(
    chunkIds(clientIds, 80).map(async (chunk) => {
      const { data, error } = await supabaseAdmin
        .from(table)
        .select(columns)
        .eq('organization_id', orgId)
        .in('client_id', chunk);
      if (error) throw new Error(error.message);
      return (data ?? []) as T[];
    }),
  );
  return parts.flat();
}

async function loadDashboardReportingFactsFallback(input: {
  organizationId: string;
  clientIds: string[] | null;
  todayPeriodKey: string;
  preloadedClients?: Array<{
    id: string;
    display_name: string | null;
    is_archived?: boolean;
    created_at?: string | null;
    ended_at?: string | null;
  }> | null;
}): Promise<DashboardOfficeReportingFacts> {
  const orgId = input.organizationId;
  const authorized = input.clientIds ? new Set(input.clientIds) : null;
  if (authorized && authorized.size === 0) {
    return {
      usedRpc: false,
      workStartPeriodKey: null,
      knownPeriodKeys: [],
      liveClients: [],
      taxClients: [],
      filings: [],
      officeControlDeadlines: [],
    };
  }
  const [orgRes, knownRes, clientRows] = await Promise.all([
    supabaseAdmin
      .from('organizations')
      .select('client_operations_work_start_period_key')
      .eq('id', orgId)
      .maybeSingle(),
    supabaseAdmin.rpc('list_client_operations_known_period_keys', { p_organization_id: orgId }),
    input.preloadedClients
      ? Promise.resolve(input.preloadedClients)
      : supabaseAdmin
          .from('clients')
          .select('id, display_name, is_archived, created_at, ended_at')
          .eq('organization_id', orgId)
          .eq('is_archived', false)
          .then((res) => {
            if (res.error) throw new Error(res.error.message);
            return (res.data ?? []) as Array<{
              id: string;
              display_name: string | null;
              is_archived?: boolean;
              created_at?: string | null;
              ended_at?: string | null;
            }>;
          }),
  ]);
  if (orgRes.error) throw new Error(orgRes.error.message);
  if (knownRes.error && !isSupabaseMissingRpcError(knownRes.error, 'list_client_operations_known_period_keys')) {
    throw new Error(knownRes.error.message);
  }
  const live = clientRows
    .filter((row) => !asBool(row.is_archived))
    .filter((row) => (authorized ? authorized.has(String(row.id)) : true))
    .map((row) => ({
      id: String(row.id),
      display_name: row.display_name != null ? String(row.display_name) : '',
      created_at: row.created_at != null ? String(row.created_at) : null,
      ended_at: row.ended_at != null ? String(row.ended_at) : null,
    }));
  const liveIds = live.map((row) => row.id);
  if (liveIds.length === 0) {
    return {
      usedRpc: false,
      workStartPeriodKey:
        (orgRes.data as { client_operations_work_start_period_key?: string | null } | null)
          ?.client_operations_work_start_period_key ?? null,
      knownPeriodKeys: asArray(knownRes.data)
        .map((row) => str(asObject(row)?.operational_period_key))
        .filter((key) => /^\d{4}-(0[1-9]|1[0-2])$/.test(key)),
      liveClients: [],
      taxClients: [],
      filings: [],
      officeControlDeadlines: [],
    };
  }
  const [taxRows, obligationRows, annualRows, capitalRows, submissionPack, revisionRows] = await Promise.all([
    fetchOrgRowsForClientIds<Record<string, unknown>>(
      'client_tax_settings',
      'client_id, vat_type, vat_due_type, vat_frequency, income_tax_advance_enabled, income_tax_advance_frequency, income_tax_deductions_enabled, income_tax_deductions_frequency, income_tax_deductions_file_number, income_tax_deductions_handling, national_insurance_deductions_file_number',
      orgId,
      liveIds,
    ),
    fetchOrgRowsForClientIds<Record<string, unknown>>(
      'client_obligations',
      'client_id, obligation_type, period_key, last_reported_at, status',
      orgId,
      liveIds,
    ),
    fetchOrgRowsForClientIds<Record<string, unknown>>(
      'client_annual_report_year_instances',
      'id, client_id, tax_year, operational_target_date, status, created_at, updated_at',
      orgId,
      liveIds,
    ),
    fetchOrgRowsForClientIds<Record<string, unknown>>(
      'client_capital_declaration_instances',
      'id, client_id, tax_year, operational_target_date, status',
      orgId,
      liveIds,
    ),
    (async () => {
      const parts = await Promise.all(
        chunkIds(liveIds, 80).map(async (chunk) => {
          const first = await supabaseAdmin
            .from('client_annual_submission_rows')
            .select('client_id, tax_year, submitted_on, tab_scope, capital_declaration_instance_id')
            .eq('organization_id', orgId)
            .in('client_id', chunk)
            .in('tab_scope', ['annual_report', 'capital_declaration']);
          if (first.error && isSupabaseMissingColumnError(first.error, 'capital_declaration_instance_id')) {
            const retry = await supabaseAdmin
              .from('client_annual_submission_rows')
              .select('client_id, tax_year, submitted_on, tab_scope')
              .eq('organization_id', orgId)
              .in('client_id', chunk)
              .in('tab_scope', ['annual_report', 'capital_declaration']);
            if (retry.error) throw new Error(retry.error.message);
            return retry.data ?? [];
          }
          if (first.error) throw new Error(first.error.message);
          return first.data ?? [];
        }),
      );
      return parts.flat();
    })(),
    fetchOrgRowsForClientIds<Record<string, unknown>>(
      'client_annual_report_year_instance_date_revisions',
      'instance_id, operational_target_date, operational_period_key, recorded_at, client_id',
      orgId,
      liveIds,
    ).catch((error: unknown) => {
      if (isSupabaseMissingColumnError(error as { message?: string }) || isSupabaseMissingRpcError(error as { message?: string })) {
        return [] as Record<string, unknown>[];
      }
      const message = error instanceof Error ? error.message : String(error);
      if (/does not exist|schema cache/i.test(message)) return [];
      throw error;
    }),
  ]);
  const annualOpen = annualRows.filter((row) => {
    const status = str(row.status).toLowerCase();
    return status === 'open' || status === 'completed';
  });
  const capitalOpen = capitalRows.filter((row) => {
    const status = str(row.status).toLowerCase();
    return status === 'open' || status === 'completed';
  });
  const knownPeriodKeys = asArray(knownRes.data)
    .map((row) => str(asObject(row)?.operational_period_key ?? row))
    .filter((key) => /^\d{4}-(0[1-9]|1[0-2])$/.test(key));
  return mapFacts(
    {
      work_start_period_key:
        (orgRes.data as { client_operations_work_start_period_key?: string | null } | null)
          ?.client_operations_work_start_period_key ?? null,
      known_period_keys: knownPeriodKeys,
      clients: live.map((row) => ({
        id: row.id,
        display_name: row.display_name,
        is_archived: false,
        created_at: row.created_at,
        ended_at: row.ended_at,
      })),
      tax_settings: taxRows,
      obligations: obligationRows.filter((row) =>
        ['vat_report', 'income_tax_advance', 'income_tax_deductions', 'national_insurance_deductions'].includes(
          str(row.obligation_type),
        ),
      ),
      annual_year_instances: annualOpen,
      capital_instances: capitalOpen,
      submissions: submissionPack,
      date_revisions: revisionRows.map((row) => ({
        instance_id: row.instance_id,
        operational_target_date: row.operational_target_date,
        effective_period_key: row.operational_period_key,
        recorded_at: row.recorded_at,
      })),
    },
    false,
    input.todayPeriodKey,
  );
}

export async function loadDashboardOfficeReportingFacts(input: {
  organizationId: string;
  clientIds: string[] | null;
  todayPeriodKey: string;
  preloadedClients?: Array<{
    id: string;
    display_name: string | null;
    is_archived?: boolean;
    created_at?: string | null;
    ended_at?: string | null;
  }> | null;
}): Promise<DashboardOfficeReportingFacts> {
  if (input.clientIds && input.clientIds.length === 0) {
    return loadDashboardReportingFactsFallback(input);
  }
  if (reportingRpcDisabled) {
    recordRpcOutcome({
      name: DASHBOARD_OFFICE_REPORTING_FACTS_RPC,
      result: 'fallback',
      reason: 'rpc_disabled',
      duration_ms: 0,
      payload_bytes: null,
    });
    return loadDashboardReportingFactsFallback(input);
  }
  const started = performance.now();
  const { data, error } = await supabaseAdmin.rpc(DASHBOARD_OFFICE_REPORTING_FACTS_RPC, {
    p_organization_id: input.organizationId,
    p_client_ids: input.clientIds,
  });
  const duration_ms = performance.now() - started;
  if (error) {
    if (isSupabasePermissionDeniedError(error)) {
      recordRpcOutcome({
        name: DASHBOARD_OFFICE_REPORTING_FACTS_RPC,
        result: 'error',
        reason: 'permission_denied',
        duration_ms,
        payload_bytes: null,
      });
      throw new Error(error.message || 'Failed to load dashboard reporting facts');
    }
    if (isSupabaseMissingRpcError(error, DASHBOARD_OFFICE_REPORTING_FACTS_RPC)) {
      reportingRpcDisabled = true;
      recordRpcOutcome({
        name: DASHBOARD_OFFICE_REPORTING_FACTS_RPC,
        result: 'fallback',
        reason: 'missing_rpc',
        duration_ms,
        payload_bytes: null,
      });
      return loadDashboardReportingFactsFallback(input);
    }
    recordRpcOutcome({
      name: DASHBOARD_OFFICE_REPORTING_FACTS_RPC,
      result: 'error',
      reason: 'rpc_error',
      duration_ms,
      payload_bytes: null,
    });
    throw new Error(error.message || 'Failed to load dashboard reporting facts');
  }
  recordRpcOutcome({
    name: DASHBOARD_OFFICE_REPORTING_FACTS_RPC,
    result: 'success',
    reason: null,
    duration_ms,
    payload_bytes: jsonByteLength(data),
  });
  return mapFacts(data, true, input.todayPeriodKey);
}
