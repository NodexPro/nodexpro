/**
 * Tenant-scoped printable-report RPC. Raw rows only — TypeScript still builds the aggregate.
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
  PrintableReportAnnualInstance,
  PrintableReportCapitalInstance,
  PrintableReportClient,
  PrintableReportDateRevision,
  PrintableReportDocumentRow,
  PrintableReportFilingTabEvent,
  PrintableReportSubmission,
  PrintableReportType,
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
  dateRevisions: PrintableReportDateRevision[];
};

let reportRpcDisabled = false;
let reportRpcReportTypeDisabled = false;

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

function isoDate(value: unknown): string | null {
  const raw = str(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null;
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
      operational_target_date: isoDate(row.operational_target_date),
      status: str(row.status),
      created_at: str(row.created_at) || null,
      updated_at: str(row.updated_at) || null,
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
      operational_target_date: isoDate(row.operational_target_date),
      status: str(row.status),
      sequence_no: Number.isFinite(Number(row.sequence_no)) ? Number(row.sequence_no) : null,
      opened_at: str(row.opened_at) || null,
      completed_at: str(row.completed_at) || null,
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
      submitted_on: isoDate(row.submitted_on),
      tab_scope: str(row.tab_scope) || 'annual_report',
      capital_declaration_instance_id: str(row.capital_declaration_instance_id) || null,
      created_at: str(row.created_at) || null,
      filed_in_operational_period_key: str(row.filed_in_operational_period_key) || null,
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
      submission_id: str(row.submission_id) || null,
    });
  }
  const dateRevisions: PrintableReportDateRevision[] = [];
  for (const item of asArray(root.date_revisions)) {
    const row = asObject(item);
    if (!row) continue;
    const instanceId = str(row.instance_id);
    const period = str(row.effective_period_key);
    if (!instanceId || !period) continue;
    dateRevisions.push({
      instance_id: instanceId,
      operational_target_date: isoDate(row.operational_target_date),
      effective_period_key: period,
      recorded_at: str(row.recorded_at),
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
    dateRevisions,
  };
}

function emptyFacts(organizationName: string, workStartPeriodKey: string | null): ClientOperationsPrintableReportFacts {
  return mapFacts(
    {
      organization_name: organizationName,
      work_start_period_key: workStartPeriodKey,
      known_period_keys: [],
      clients: [],
      annual_year_instances: [],
      capital_instances: [],
      submissions: [],
      document_rows: [],
      filing_tab_events: [],
      date_revisions: [],
    },
    false,
  );
}

async function loadDateRevisionsBag(input: {
  organizationId: string;
  clientIds: string[] | null;
}): Promise<unknown[]> {
  let query = supabaseAdmin
    .from('client_annual_report_year_instance_date_revisions')
    .select('instance_id, operational_target_date, operational_period_key, recorded_at')
    .eq('organization_id', input.organizationId);
  if (input.clientIds) query = query.in('client_id', input.clientIds);
  const { data, error } = await query;
  if (error) return [];
  return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    instance_id: row.instance_id,
    operational_target_date: row.operational_target_date,
    effective_period_key: row.operational_period_key,
    recorded_at: row.recorded_at,
  }));
}

async function loadPrintableReportFactsFallback(input: {
  organizationId: string;
  clientIds: string[] | null;
  reportType: PrintableReportType;
}): Promise<ClientOperationsPrintableReportFacts> {
  if (input.clientIds && input.clientIds.length === 0) {
    const { data: org } = await supabaseAdmin
      .from('organizations')
      .select('name, client_operations_work_start_period_key')
      .eq('id', input.organizationId)
      .maybeSingle();
    return emptyFacts(
      (org as { name?: string | null } | null)?.name ?? '',
      (org as { client_operations_work_start_period_key?: string | null } | null)
        ?.client_operations_work_start_period_key ?? null,
    );
  }
  const orgId = input.organizationId;
  const ids = input.clientIds;
  const needAnnual = input.reportType === 'annual_to_handle';
  const needCapital = input.reportType === 'capital_to_handle';
  const needDocs = input.reportType !== 'submitted';
  const needEvents = input.reportType === 'submitted';

  let clientsQ = supabaseAdmin
    .from('clients')
    .select('id, display_name, tax_id')
    .eq('organization_id', orgId)
    .eq('is_archived', false)
    .order('display_name', { ascending: true });
  let submissionsQ = supabaseAdmin
    .from('client_annual_submission_rows')
    .select(
      'id, client_id, tax_year, submitted_on, tab_scope, capital_declaration_instance_id, created_at, filed_in_operational_period_key',
    )
    .eq('organization_id', orgId);
  if (ids) {
    clientsQ = clientsQ.in('id', ids);
    submissionsQ = submissionsQ.in('client_id', ids);
  }
  if (input.reportType === 'annual_to_handle') {
    submissionsQ = submissionsQ.or('tab_scope.eq.annual_report,tab_scope.is.null');
  } else if (input.reportType === 'capital_to_handle') {
    submissionsQ = submissionsQ.eq('tab_scope', 'capital_declaration');
  }

  const orgP = supabaseAdmin
    .from('organizations')
    .select('name, client_operations_work_start_period_key')
    .eq('id', orgId)
    .maybeSingle();
  const knownP = supabaseAdmin.rpc('list_client_operations_known_period_keys', {
    p_organization_id: orgId,
  });

  let annualP: PromiseLike<{ data: unknown; error: { message?: string } | null }> | null = null;
  let capitalP: PromiseLike<{ data: unknown; error: { message?: string } | null }> | null = null;
  let documentsP: PromiseLike<{ data: unknown; error: { message?: string } | null }> | null = null;
  let auditP: PromiseLike<{ data: unknown; error: { message?: string } | null }> | null = null;
  let revisionsP: Promise<unknown[]> | null = null;

  if (needAnnual) {
    let annualQ = supabaseAdmin
      .from('client_annual_report_year_instances')
      .select('id, client_id, tax_year, operational_target_date, status, created_at, updated_at')
      .eq('organization_id', orgId);
    if (ids) annualQ = annualQ.in('client_id', ids);
    annualP = annualQ;
    revisionsP = loadDateRevisionsBag({ organizationId: orgId, clientIds: ids });
  }
  if (needCapital) {
    let capitalQ = supabaseAdmin
      .from('client_capital_declaration_instances')
      .select('id, client_id, tax_year, operational_target_date, status, sequence_no, opened_at, completed_at')
      .eq('organization_id', orgId)
      .in('status', ['open', 'completed']);
    if (ids) capitalQ = capitalQ.in('client_id', ids);
    capitalP = capitalQ;
  }
  if (needDocs) {
    let documentsQ = supabaseAdmin
      .from('client_annual_document_rows')
      .select(
        'client_id, tab_scope, tax_year, source_type, system_key, document_name_he, required, received, file_asset_id, sort_order, id',
      )
      .eq('organization_id', orgId)
      .order('sort_order', { ascending: true });
    if (ids) documentsQ = documentsQ.in('client_id', ids);
    if (input.reportType === 'annual_to_handle') documentsQ = documentsQ.eq('tab_scope', 'annual_report');
    if (input.reportType === 'capital_to_handle') documentsQ = documentsQ.eq('tab_scope', 'capital_declaration');
    documentsP = documentsQ;
  }
  if (needEvents) {
    let auditQ = supabaseAdmin
      .from('audit_log')
      .select('entity_id, action, payload_json')
      .eq('organization_id', orgId)
      .in('action', ['client_operations.annual_report.filed', 'client_operations.capital_declaration.filed']);
    auditP = auditQ;
  }

  const [orgRes, knownRes, clientsRes, submissionsFirst, annualRes, capitalRes, documentsRes, auditRes, revisions] =
    await Promise.all([
      orgP,
      knownP,
      clientsQ,
      submissionsQ,
      annualP ?? Promise.resolve({ data: [], error: null }),
      capitalP ?? Promise.resolve({ data: [], error: null }),
      documentsP ?? Promise.resolve({ data: [], error: null }),
      auditP ?? Promise.resolve({ data: [], error: null }),
      revisionsP ?? Promise.resolve([]),
    ]);

  let submissionsData: unknown = submissionsFirst.data;
  if (submissionsFirst.error && isSupabaseMissingColumnError(submissionsFirst.error, 'filed_in_operational_period_key')) {
    let retry = supabaseAdmin
      .from('client_annual_submission_rows')
      .select('id, client_id, tax_year, submitted_on, tab_scope, capital_declaration_instance_id, created_at')
      .eq('organization_id', orgId);
    if (ids) retry = retry.in('client_id', ids);
    const retried = await retry;
    submissionsData = retried.data;
  }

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
        submission_id: payload.submission_id ?? null,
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
      submissions: submissionsData ?? [],
      document_rows: documentsRes.data ?? [],
      filing_tab_events,
      date_revisions: revisions,
    },
    false,
  );
}

export async function loadClientOperationsPrintableReportFacts(input: {
  organizationId: string;
  clientIds: string[] | null;
  reportType: PrintableReportType;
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
  const withType = !reportRpcReportTypeDisabled;
  const { data, error } = await supabaseAdmin.rpc(CLIENT_OPERATIONS_PRINTABLE_REPORT_FACTS_RPC, {
    p_organization_id: input.organizationId,
    p_client_ids: input.clientIds,
    ...(withType ? { p_report_type: input.reportType } : {}),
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
      if (withType) {
        reportRpcReportTypeDisabled = true;
        const retry = await supabaseAdmin.rpc(CLIENT_OPERATIONS_PRINTABLE_REPORT_FACTS_RPC, {
          p_organization_id: input.organizationId,
          p_client_ids: input.clientIds,
        });
        if (!retry.error && retry.data) {
          const mapped = mapFacts(retry.data, true);
          const dateRevisions =
            input.reportType === 'annual_to_handle' && mapped.dateRevisions.length === 0
              ? await loadDateRevisionsBag({
                  organizationId: input.organizationId,
                  clientIds: input.clientIds,
                })
              : [];
          recordRpcOutcome({
            name: CLIENT_OPERATIONS_PRINTABLE_REPORT_FACTS_RPC,
            result: 'success',
            reason: null,
            duration_ms: performance.now() - started,
            payload_bytes: jsonByteLength(retry.data),
          });
          return {
            ...mapped,
            dateRevisions: dateRevisions.length
              ? mapFacts({ date_revisions: dateRevisions }, true).dateRevisions
              : mapped.dateRevisions,
          };
        }
      }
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
