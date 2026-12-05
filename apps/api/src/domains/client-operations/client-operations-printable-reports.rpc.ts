/**
 * Tenant-scoped printable-report RPC. Raw rows only — TypeScript still builds the aggregate.
 * If PostgREST reports the function missing (PGRST202), fall back to batched table reads.
 */
import { supabaseAdmin } from '../../db/client.js';
import { jsonByteLength } from '../../shared/observability.js';
import { recordRpcOutcome } from '../../shared/performance-observability.js';
import {
  isSupabaseMissingRpcError,
  isSupabasePermissionDeniedError,
} from '../../shared/supabase-errors.js';
import type {
  PrintableReportAnnualInstance,
  PrintableReportCapitalInstance,
  PrintableReportClient,
  PrintableReportDocumentRow,
  PrintableReportFilingTabEvent,
  PrintableReportSubmission,
} from './client-operations-printable-reports.pure.js';

export const CLIENT_OPERATIONS_PRINTABLE_REPORT_FACTS_RPC = 'client_operations_printable_report_facts';

export type ClientOperationsPrintableReportFacts = {
  usedRpc: boolean;
  organizationName: string;
  workStartPeriodKey: string | null;
  knownPeriodKeys: string[];
  clients: PrintableReportClient[];
  annualYearInstances: PrintableReportAnnualInstance[];
  capitalInstances: PrintableReportCapitalInstance[];
  submissions: PrintableReportSubmission[];
  documentRows: PrintableReportDocumentRow[];
  filingTabEvents: PrintableReportFilingTabEvent[];
};

let reportRpcDisabled = false;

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

function mapFacts(raw: unknown, usedRpc: boolean): ClientOperationsPrintableReportFacts {
  const root = asObject(raw) ?? {};
  const clients: PrintableReportClient[] = [];
  for (const item of asArray(root.clients)) {
    const row = asObject(item);
    if (!row) continue;
    const id = str(row.id);
    if (!id) continue;
    clients.push({
      id,
      display_name: row.display_name == null ? '' : String(row.display_name),
      tax_id: row.tax_id == null ? '' : String(row.tax_id),
    });
  }
  const annualYearInstances: PrintableReportAnnualInstance[] = [];
  for (const item of asArray(root.annual_year_instances)) {
    const row = asObject(item);
    if (!row) continue;
    const id = str(row.id);
    const clientId = str(row.client_id);
    const taxYear = Number(row.tax_year);
    if (!id || !clientId || !Number.isInteger(taxYear)) continue;
    annualYearInstances.push({
      id,
      client_id: clientId,
      tax_year: taxYear,
      operational_target_date: row.operational_target_date ? str(row.operational_target_date).slice(0, 10) : null,
      status: str(row.status),
    });
  }
  const capitalInstances: PrintableReportCapitalInstance[] = [];
  for (const item of asArray(root.capital_instances)) {
    const row = asObject(item);
    if (!row) continue;
    const id = str(row.id);
    const clientId = str(row.client_id);
    if (!id || !clientId) continue;
    const taxYear = Number(row.tax_year);
    capitalInstances.push({
      id,
      client_id: clientId,
      tax_year: Number.isInteger(taxYear) ? taxYear : null,
      operational_target_date: row.operational_target_date ? str(row.operational_target_date).slice(0, 10) : null,
      status: str(row.status),
      sequence_no: Number.isFinite(Number(row.sequence_no)) ? Number(row.sequence_no) : null,
    });
  }
  const submissions: PrintableReportSubmission[] = [];
  for (const item of asArray(root.submissions)) {
    const row = asObject(item);
    if (!row) continue;
    const id = str(row.id);
    const clientId = str(row.client_id);
    if (!id || !clientId) continue;
    const taxYear = Number(row.tax_year);
    submissions.push({
      id,
      client_id: clientId,
      tax_year: Number.isInteger(taxYear) ? taxYear : null,
      submitted_on: row.submitted_on ? str(row.submitted_on).slice(0, 10) : null,
      tab_scope: str(row.tab_scope) || 'annual_report',
      capital_declaration_instance_id: str(row.capital_declaration_instance_id) || null,
    });
  }
  const documentRows: PrintableReportDocumentRow[] = [];
  for (const item of asArray(root.document_rows)) {
    const row = asObject(item);
    if (!row) continue;
    const clientId = str(row.client_id);
    if (!clientId) continue;
    const taxYear = Number(row.tax_year);
    documentRows.push({
      client_id: clientId,
      tab_scope: str(row.tab_scope) || 'annual_report',
      tax_year: Number.isInteger(taxYear) ? taxYear : null,
      source_type: str(row.source_type) || 'system',
      system_key: str(row.system_key) || null,
      document_name_he: row.document_name_he == null ? '' : String(row.document_name_he),
      required: row.required !== false,
      received: Boolean(row.received),
      file_asset_id: str(row.file_asset_id) || null,
    });
  }
  const filingTabEvents: PrintableReportFilingTabEvent[] = [];
  for (const item of asArray(root.filing_tab_events)) {
    const row = asObject(item);
    if (!row) continue;
    filingTabEvents.push({
      entity_id: str(row.entity_id),
      action: str(row.action),
      operational_period_key: str(row.operational_period_key) || null,
      client_id: str(row.client_id) || null,
      tax_year: str(row.tax_year) || null,
      instance_id: str(row.instance_id) || null,
    });
  }
  const knownPeriodKeys = asArray(root.known_period_keys)
    .map((item) => str(item))
    .filter(Boolean);
  return {
    usedRpc,
    organizationName: root.organization_name == null ? '' : String(root.organization_name),
    workStartPeriodKey: str(root.work_start_period_key) || null,
    knownPeriodKeys,
    clients,
    annualYearInstances,
    capitalInstances,
    submissions,
    documentRows,
    filingTabEvents,
  };
}

async function loadPrintableReportFactsFallback(input: {
  organizationId: string;
  clientIds: string[] | null;
}): Promise<ClientOperationsPrintableReportFacts> {
  if (input.clientIds && input.clientIds.length === 0) {
    const { data: org } = await supabaseAdmin
      .from('organizations')
      .select('name, client_operations_work_start_period_key')
      .eq('id', input.organizationId)
      .maybeSingle();
    return mapFacts(
      {
        organization_name: (org as { name?: string | null } | null)?.name ?? '',
        work_start_period_key:
          (org as { client_operations_work_start_period_key?: string | null } | null)
            ?.client_operations_work_start_period_key ?? null,
        known_period_keys: [],
        clients: [],
        annual_year_instances: [],
        capital_instances: [],
        submissions: [],
        document_rows: [],
        filing_tab_events: [],
      },
      false,
    );
  }
  const orgId = input.organizationId;
  const ids = input.clientIds;
  let clientsQ = supabaseAdmin
    .from('clients')
    .select('id, display_name, tax_id')
    .eq('organization_id', orgId)
    .eq('is_archived', false)
    .order('display_name', { ascending: true });
  let annualQ = supabaseAdmin
    .from('client_annual_report_year_instances')
    .select('id, client_id, tax_year, operational_target_date, status')
    .eq('organization_id', orgId);
  let capitalQ = supabaseAdmin
    .from('client_capital_declaration_instances')
    .select('id, client_id, tax_year, operational_target_date, status, sequence_no')
    .eq('organization_id', orgId)
    .in('status', ['open', 'completed']);
  let submissionsQ = supabaseAdmin
    .from('client_annual_submission_rows')
    .select('id, client_id, tax_year, submitted_on, tab_scope, capital_declaration_instance_id')
    .eq('organization_id', orgId);
  let documentsQ = supabaseAdmin
    .from('client_annual_document_rows')
    .select('client_id, tab_scope, tax_year, source_type, system_key, document_name_he, required, received, file_asset_id, sort_order, id')
    .eq('organization_id', orgId)
    .order('sort_order', { ascending: true });
  let auditQ = supabaseAdmin
    .from('audit_log')
    .select('entity_id, action, payload_json')
    .eq('organization_id', orgId)
    .in('action', ['client_operations.annual_report.filed', 'client_operations.capital_declaration.filed']);
  if (ids) {
    clientsQ = clientsQ.in('id', ids);
    annualQ = annualQ.in('client_id', ids);
    capitalQ = capitalQ.in('client_id', ids);
    submissionsQ = submissionsQ.in('client_id', ids);
    documentsQ = documentsQ.in('client_id', ids);
  }
  const [orgRes, knownRes, clientsRes, annualRes, capitalRes, submissionsRes, documentsRes, auditRes] =
    await Promise.all([
      supabaseAdmin
        .from('organizations')
        .select('name, client_operations_work_start_period_key')
        .eq('id', orgId)
        .maybeSingle(),
      supabaseAdmin.rpc('list_client_operations_known_period_keys', {
        p_organization_id: orgId,
      }),
      clientsQ,
      annualQ,
      capitalQ,
      submissionsQ,
      documentsQ,
      auditQ,
    ]);
  const org = (orgRes.data ?? {}) as {
    name?: string | null;
    client_operations_work_start_period_key?: string | null;
  };
  const knownPeriodKeys = Array.isArray(knownRes.data)
    ? knownRes.data.map((row: { operational_period_key?: string }) => String(row.operational_period_key ?? ''))
    : [];
  const allowedClients = new Set(
    ((clientsRes.data ?? []) as Array<{ id: string }>).map((row) => String(row.id)),
  );
  const filing_tab_events = ((auditRes.data ?? []) as Array<{
    entity_id?: string | null;
    action?: string | null;
    payload_json?: Record<string, unknown> | null;
  }>)
    .map((row) => {
      const payload = row.payload_json ?? {};
      const clientId = String(payload.client_id ?? '').trim();
      if (ids && clientId && !allowedClients.has(clientId) && !ids.includes(clientId)) return null;
      return {
        entity_id: row.entity_id,
        action: row.action,
        operational_period_key: payload.operational_period_key ?? null,
        client_id: payload.client_id ?? null,
        tax_year: payload.tax_year ?? null,
        instance_id: payload.instance_id ?? payload.capital_declaration_instance_id ?? null,
      };
    })
    .filter(Boolean);
  return mapFacts(
    {
      organization_name: org.name ?? '',
      work_start_period_key: org.client_operations_work_start_period_key ?? null,
      known_period_keys: knownPeriodKeys,
      clients: clientsRes.data ?? [],
      annual_year_instances: annualRes.data ?? [],
      capital_instances: capitalRes.data ?? [],
      submissions: submissionsRes.data ?? [],
      document_rows: documentsRes.data ?? [],
      filing_tab_events,
    },
    false,
  );
}

export async function loadClientOperationsPrintableReportFacts(input: {
  organizationId: string;
  clientIds: string[] | null;
}): Promise<ClientOperationsPrintableReportFacts> {
  if (input.clientIds && input.clientIds.length === 0) {
    return loadPrintableReportFactsFallback(input);
  }
  if (reportRpcDisabled) {
    recordRpcOutcome({
      name: CLIENT_OPERATIONS_PRINTABLE_REPORT_FACTS_RPC,
      result: 'fallback',
      reason: 'rpc_disabled',
      duration_ms: 0,
      payload_bytes: null,
    });
    return loadPrintableReportFactsFallback(input);
  }
  const started = performance.now();
  const { data, error } = await supabaseAdmin.rpc(CLIENT_OPERATIONS_PRINTABLE_REPORT_FACTS_RPC, {
    p_organization_id: input.organizationId,
    p_client_ids: input.clientIds,
  });
  const duration_ms = performance.now() - started;
  if (error) {
    if (isSupabasePermissionDeniedError(error)) {
      recordRpcOutcome({
        name: CLIENT_OPERATIONS_PRINTABLE_REPORT_FACTS_RPC,
        result: 'error',
        reason: 'permission_denied',
        duration_ms,
        payload_bytes: null,
      });
      throw new Error(error.message || 'Failed to load printable report facts');
    }
    if (isSupabaseMissingRpcError(error, CLIENT_OPERATIONS_PRINTABLE_REPORT_FACTS_RPC)) {
      reportRpcDisabled = true;
      recordRpcOutcome({
        name: CLIENT_OPERATIONS_PRINTABLE_REPORT_FACTS_RPC,
        result: 'fallback',
        reason: 'missing_rpc',
        duration_ms,
        payload_bytes: null,
      });
      return loadPrintableReportFactsFallback(input);
    }
    recordRpcOutcome({
      name: CLIENT_OPERATIONS_PRINTABLE_REPORT_FACTS_RPC,
      result: 'error',
      reason: 'rpc_error',
      duration_ms,
      payload_bytes: null,
    });
    throw new Error(error.message || 'Failed to load printable report facts');
  }
  const mapped = mapFacts(data, true);
  recordRpcOutcome({
    name: CLIENT_OPERATIONS_PRINTABLE_REPORT_FACTS_RPC,
    result: 'success',
    reason: null,
    duration_ms,
    payload_bytes: jsonByteLength(data),
  });
  return mapped;
}
