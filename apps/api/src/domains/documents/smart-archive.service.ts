/**
 * Smart Archive read aggregate. Search is a read; indexing is a technical projection.
 * Permissions are re-checked on every request. Query text is never logged.
 */

import { supabaseAdmin } from '../../db/client.js';
import { badRequest, forbidden } from '../../shared/errors.js';
import type { RequestContext } from '../../shared/context.js';
import { isFileAssetDownloadable } from '../../shared/document-malware-scan.pure.js';
import { documentScanRequired } from '../../shared/document-malware-scan.service.js';
import {
  resolveOrganizationClientAccessScopeFromContext,
  assertCanAccessClientFromContext,
} from '../client-operations/organization-client-access.js';
import {
  SMART_ARCHIVE_PAGE_SIZE,
  SMART_ARCHIVE_QUERY_MAX_LENGTH,
  buildSmartArchiveSnippet,
  documentMatchesSmartArchiveQuery,
  highlightTitle,
  parseSmartArchiveLocale,
  parseSmartArchivePage,
  parseSmartArchiveQuery,
  resolveSmartArchiveEmptyCode,
  resolveSmartArchiveScopeCode,
  smartArchiveEmptyLabel,
  smartArchiveFileKind,
  smartArchiveScopeLabel,
  uniqueByDocumentKey,
  type SmartArchiveEmptyCode,
  type SmartArchiveParsedQuery,
  type SmartArchiveScopeCode,
} from './smart-archive.pure.js';

export type SmartArchiveAggregate = {
  title_key: 'smartArchive.title';
  scope: {
    code: SmartArchiveScopeCode;
    label: string;
    viewer_display_name: string;
    viewer_email: string;
  };
  query: { raw: string; normalized: string };
  filters: {
    client_id: string | null;
    year: number | null;
    period_key: string | null;
    document_type: string | null;
    folder_id: string | null;
    include_previous_versions: boolean;
    options: {
      clients: Array<{ id: string; label: string }>;
      years: number[];
      periods: string[];
      document_types: string[];
      folders: Array<{ id: string; label: string }>;
    };
  };
  results: {
    total: number;
    page: number;
    page_size: number;
    empty_state: { code: SmartArchiveEmptyCode; label: string } | null;
    items: SmartArchiveResultItem[];
  };
  suggestions: Array<{ label: string; kind: string }>;
  capabilities: {
    metadata_search: true;
    pdf_text_layer: boolean;
    ocr: false;
    index_ready: boolean;
    previous_versions: boolean;
    preview: boolean;
    download: boolean;
  };
};

export type SmartArchiveResultItem = {
  result_key: string;
  source_kind: 'hub' | 'workspace';
  record_id: string;
  version_id: string | null;
  file_asset_id: string | null;
  client_id: string | null;
  file_kind: string;
  title: string;
  title_parts: Array<{ text: string; highlight: boolean }>;
  client_name: string | null;
  document_type: string | null;
  folder_name: string | null;
  period_key: string | null;
  document_date: string | null;
  uploaded_at: string | null;
  snippet_parts: Array<{ text: string; highlight: boolean }> | null;
  page_number: number | null;
  version_number: number | null;
  version_status: string | null;
  actions: { preview: boolean; download: boolean; open_href: string };
};

function isMissingRpc(error: { message?: string; code?: string } | null | undefined): boolean {
  const message = String(error?.message ?? '');
  return error?.code === 'PGRST202' || /could not find the function|schema cache|does not exist/i.test(message);
}

function viewerDisplayName(ctx: RequestContext): string {
  return String(ctx.user.fullName ?? '').trim() || ctx.user.email;
}

function parseOptionalUuid(raw: unknown): string | null {
  const value = String(raw ?? '').trim();
  if (!value) return null;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw badRequest('Invalid filter');
  }
  return value;
}

function parseOptionalYear(raw: unknown): number | null {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  const year = Number.parseInt(text, 10);
  if (!Number.isFinite(year) || year < 1900 || year > 2100) throw badRequest('Invalid year');
  return year;
}

type RpcRow = {
  result_key?: string;
  source_kind?: string;
  record_id?: string;
  version_id?: string | null;
  file_asset_id?: string | null;
  client_id?: string | null;
  folder_name?: string | null;
  document_type?: string | null;
  period_key?: string | null;
  title?: string | null;
  client_name?: string | null;
  document_date?: string | null;
  uploaded_at?: string | null;
  file_name?: string | null;
  mime_type?: string | null;
  version_number?: number | null;
  version_status?: string | null;
  content_excerpt?: string | null;
  rank_score?: number | null;
};

function mapItem(
  row: RpcRow,
  orgId: string,
  query: SmartArchiveParsedQuery,
): SmartArchiveResultItem {
  const source = row.source_kind === 'workspace' ? 'workspace' : 'hub';
  const recordId = String(row.record_id ?? '');
  const versionId = row.version_id ? String(row.version_id) : null;
  const fileAssetId = row.file_asset_id ? String(row.file_asset_id) : null;
  const clientId = row.client_id ? String(row.client_id) : null;
  const title = String(row.title ?? row.file_name ?? '').trim() || 'document';
  const openHref =
    source === 'hub'
      ? `/documents/${recordId}`
      : clientId && fileAssetId
        ? `/clients/${clientId}`
        : `/documents`;
  return {
    result_key: String(row.result_key ?? `${source}:${recordId}:${versionId ?? 'current'}`),
    source_kind: source,
    record_id: recordId,
    version_id: versionId,
    file_asset_id: fileAssetId,
    client_id: clientId,
    file_kind: smartArchiveFileKind(row.mime_type, row.file_name),
    title,
    title_parts: highlightTitle(title, query),
    client_name: row.client_name ? String(row.client_name) : null,
    document_type: row.document_type ? String(row.document_type) : null,
    folder_name: row.folder_name ? String(row.folder_name) : null,
    period_key: row.period_key ? String(row.period_key) : null,
    document_date: row.document_date ? String(row.document_date) : null,
    uploaded_at: row.uploaded_at ? String(row.uploaded_at) : null,
    ...(() => {
      const snippet = buildSmartArchiveSnippet(row.content_excerpt, query);
      return { snippet_parts: snippet?.parts ?? null, page_number: snippet?.page_number ?? null };
    })(),
    version_number: typeof row.version_number === 'number' ? row.version_number : null,
    version_status: row.version_status ? String(row.version_status) : null,
    actions: {
      preview: true,
      download: true,
      open_href: openHref,
    },
  };
}

async function probeClientVisibility(
  ctx: RequestContext,
  clientId: string,
  scope: Awaited<ReturnType<typeof resolveOrganizationClientAccessScopeFromContext>>,
): Promise<boolean> {
  try {
    await assertCanAccessClientFromContext(ctx, clientId, scope);
    return true;
  } catch {
    return false;
  }
}

type FallbackRow = RpcRow & {
  search_blob?: string;
  content_text?: string;
  year_value?: number | null;
  folder_id?: string | null;
};

function matchesFilters(
  row: FallbackRow,
  filters: {
    year: number | null;
    period_key: string | null;
    document_type: string | null;
    folder_id: string | null;
  },
): boolean {
  if (filters.year != null && row.year_value !== filters.year) return false;
  if (filters.period_key && String(row.period_key ?? '') !== filters.period_key) return false;
  if (filters.document_type && String(row.document_type ?? '') !== filters.document_type) return false;
  if (filters.folder_id && String(row.folder_id ?? '') !== filters.folder_id) return false;
  return true;
}

async function searchFromLiveTables(input: {
  orgId: string;
  allowList: string[] | null;
  query: SmartArchiveParsedQuery;
  clientId: string | null;
  year: number | null;
  periodKey: string | null;
  documentType: string | null;
  folderId: string | null;
  includePrevious: boolean;
  offset: number;
  limit: number;
}): Promise<{ total: number; items: RpcRow[]; suggestions: Array<{ label: string; kind: string }>; filters: SmartArchiveAggregate['filters']['options']; indexReady: false }> {
  const scanRequired = documentScanRequired();
  const hubSelect = await supabaseAdmin
    .from('documents')
    .select(
      'id, title, document_type_code, document_code, primary_client_id, document_date, issue_date, created_at, current_version_id, is_archived',
    )
    .eq('organization_id', input.orgId)
    .eq('is_archived', false)
    .limit(400);
  if (hubSelect.error) throw new Error(hubSelect.error.message);

  const workspaceSelect = await supabaseAdmin
    .from('client_documents')
    .select(
      'id, client_id, folder_id, file_asset_id, display_label_he, created_at, filing_kind, evidence_kind, operational_period_key, reporting_period_key, deleted_at',
    )
    .eq('organization_id', input.orgId)
    .is('deleted_at', null)
    .limit(400);
  if (workspaceSelect.error && !/does not exist|schema cache/i.test(workspaceSelect.error.message)) {
    throw new Error(workspaceSelect.error.message);
  }

  const clientIds = new Set<string>();
  const versionIds = new Set<string>();
  const fileAssetIds = new Set<string>();
  const folderIds = new Set<string>();
  for (const row of hubSelect.data ?? []) {
    const rec = row as { primary_client_id?: string | null; current_version_id?: string | null };
    if (rec.primary_client_id) clientIds.add(rec.primary_client_id);
    if (rec.current_version_id) versionIds.add(rec.current_version_id);
  }
  for (const row of workspaceSelect.data ?? []) {
    const rec = row as { client_id?: string; folder_id?: string; file_asset_id?: string };
    if (rec.client_id) clientIds.add(rec.client_id);
    if (rec.folder_id) folderIds.add(rec.folder_id);
    if (rec.file_asset_id) fileAssetIds.add(rec.file_asset_id);
  }

  const [clientsRes, versionsRes, foldersRes] = await Promise.all([
    clientIds.size
      ? supabaseAdmin.from('clients').select('id, display_name, legal_name, tax_id').eq('organization_id', input.orgId).in('id', [...clientIds])
      : Promise.resolve({ data: [], error: null }),
    versionIds.size
      ? supabaseAdmin
          .from('document_versions')
          .select('id, document_id, original_file_name, mime_type, created_at, is_current, version_number, file_asset_id')
          .eq('organization_id', input.orgId)
          .in(input.includePrevious ? 'document_id' : 'id', input.includePrevious ? [...new Set((hubSelect.data ?? []).map((r) => String((r as { id: string }).id)))] : [...versionIds])
      : Promise.resolve({ data: [], error: null }),
    folderIds.size
      ? supabaseAdmin.from('client_document_folders').select('id, name_he, system_key').eq('organization_id', input.orgId).in('id', [...folderIds])
      : Promise.resolve({ data: [], error: null }),
  ]);

  for (const version of versionsRes.data ?? []) {
    const rec = version as { file_asset_id?: string };
    if (rec.file_asset_id) fileAssetIds.add(rec.file_asset_id);
  }
  const filesRes = fileAssetIds.size
    ? await supabaseAdmin
        .from('file_assets')
        .select('id, file_name, mime_type, scan_status')
        .eq('organization_id', input.orgId)
        .in('id', [...fileAssetIds])
    : { data: [], error: null };

  const clients = new Map((clientsRes.data ?? []).map((row) => [String((row as { id: string }).id), row as { display_name?: string; legal_name?: string; tax_id?: string }]));
  const files = new Map((filesRes.data ?? []).map((row) => [String((row as { id: string }).id), row as { file_name?: string; mime_type?: string; scan_status?: string }]));
  const folders = new Map((foldersRes.data ?? []).map((row) => [String((row as { id: string }).id), row as { name_he?: string; system_key?: string }]));
  const versionsByDoc = new Map<string, Array<Record<string, unknown>>>();
  for (const version of versionsRes.data ?? []) {
    const rec = version as { document_id: string };
    const list = versionsByDoc.get(rec.document_id) ?? [];
    list.push(version as Record<string, unknown>);
    versionsByDoc.set(rec.document_id, list);
  }

  const rows: FallbackRow[] = [];
  for (const doc of hubSelect.data ?? []) {
    const d = doc as {
      id: string;
      title?: string | null;
      document_type_code?: string;
      document_code?: string | null;
      primary_client_id?: string | null;
      document_date?: string | null;
      issue_date?: string | null;
      current_version_id?: string | null;
    };
    if (input.allowList && d.primary_client_id && !input.allowList.includes(d.primary_client_id)) continue;
    if (input.clientId && d.primary_client_id !== input.clientId) continue;
    const versions = (versionsByDoc.get(d.id) ?? []).filter((v) => input.includePrevious || v.is_current === true || v.id === d.current_version_id);
    const useVersions = versions.length ? versions : [{ id: d.current_version_id, is_current: true, original_file_name: d.title, file_asset_id: null, version_number: 1, created_at: null }];
    for (const version of useVersions) {
      const file = version.file_asset_id ? files.get(String(version.file_asset_id)) : undefined;
      if (file && !isFileAssetDownloadable(file.scan_status, scanRequired)) continue;
      const client = d.primary_client_id ? clients.get(d.primary_client_id) : undefined;
      rows.push({
        source_kind: 'hub',
        record_id: d.id,
        version_id: version.id ? String(version.id) : null,
        file_asset_id: version.file_asset_id ? String(version.file_asset_id) : null,
        client_id: d.primary_client_id ?? null,
        folder_name: null,
        folder_id: null,
        document_type: d.document_type_code ?? null,
        period_key: (d.document_date || d.issue_date || '').slice(0, 7) || null,
        year_value: d.document_date || d.issue_date ? Number(String(d.document_date || d.issue_date).slice(0, 4)) : null,
        title: d.title || String(version.original_file_name ?? '') || null,
        client_name: client?.display_name ?? null,
        document_date: d.document_date || d.issue_date || null,
        uploaded_at: version.created_at ? String(version.created_at) : null,
        file_name: String(version.original_file_name ?? file?.file_name ?? ''),
        mime_type: file?.mime_type ?? null,
        version_number: typeof version.version_number === 'number' ? version.version_number : null,
        version_status: version.is_current === false ? 'previous' : 'current',
        search_blob: [client?.display_name, client?.legal_name, client?.tax_id, d.title, d.document_code, d.document_type_code, version.original_file_name].filter(Boolean).join(' '),
        content_text: '',
      });
    }
  }

  for (const doc of workspaceSelect.data ?? []) {
    const d = doc as {
      id: string;
      client_id: string;
      folder_id: string;
      file_asset_id: string;
      display_label_he?: string | null;
      created_at?: string;
      filing_kind?: string | null;
      evidence_kind?: string | null;
      operational_period_key?: string | null;
      reporting_period_key?: string | null;
    };
    if (input.allowList && !input.allowList.includes(d.client_id)) continue;
    if (input.clientId && d.client_id !== input.clientId) continue;
    const file = files.get(d.file_asset_id);
    if (file && !isFileAssetDownloadable(file.scan_status, scanRequired)) continue;
    const client = clients.get(d.client_id);
    const folder = folders.get(d.folder_id);
    const period = d.reporting_period_key || d.operational_period_key || null;
    rows.push({
      source_kind: 'workspace',
      record_id: d.id,
      version_id: null,
      file_asset_id: d.file_asset_id,
      client_id: d.client_id,
      folder_id: d.folder_id,
      folder_name: folder?.name_he || folder?.system_key || null,
      document_type: d.filing_kind || d.evidence_kind || 'workspace',
      period_key: period,
      year_value: period ? Number(String(period).slice(0, 4)) || null : null,
      title: d.display_label_he || file?.file_name || null,
      client_name: client?.display_name ?? null,
      document_date: null,
      uploaded_at: d.created_at ?? null,
      file_name: file?.file_name ?? null,
      mime_type: file?.mime_type ?? null,
      version_number: 1,
      version_status: 'current',
      search_blob: [client?.display_name, client?.legal_name, client?.tax_id, d.display_label_he, file?.file_name, folder?.name_he, period].filter(Boolean).join(' '),
      content_text: '',
    });
  }

  const matched = uniqueByDocumentKey(
    rows
      .filter((row) =>
        matchesFilters(row, {
          year: input.year,
          period_key: input.periodKey,
          document_type: input.documentType,
          folder_id: input.folderId,
        }),
      )
      .filter((row) =>
        documentMatchesSmartArchiveQuery(input.query, {
          clientName: row.client_name,
          legalName: null,
          taxId: clients.get(String(row.client_id ?? ''))?.tax_id,
          title: row.title,
          documentType: row.document_type,
          documentCode: null,
          folderName: row.folder_name,
          periodKey: row.period_key,
          year: row.year_value ?? null,
          fileName: row.file_name,
          contentText: row.content_text,
        }),
      )
      .map((row) => ({
        ...row,
        result_key: `${row.source_kind}:${row.record_id}:${row.version_id ?? 'current'}`,
      })),
  );

  const filters = {
    clients: [...new Map(matched.filter((r) => r.client_id && r.client_name).map((r) => [r.client_id!, { id: r.client_id!, label: r.client_name! }])).values()].slice(0, 200),
    years: [...new Set(matched.map((r) => r.year_value).filter((y): y is number => typeof y === 'number'))].sort((a, b) => b - a).slice(0, 30),
    periods: [...new Set(matched.map((r) => r.period_key).filter((p): p is string => Boolean(p)))].sort().reverse().slice(0, 48),
    document_types: [...new Set(matched.map((r) => r.document_type).filter((t): t is string => Boolean(t)))].sort().slice(0, 40),
    folders: [...new Map(matched.filter((r) => r.folder_id && r.folder_name).map((r) => [r.folder_id!, { id: r.folder_id!, label: r.folder_name! }])).values()].slice(0, 80),
  };
  const suggestions = matched
    .map((row) => String(row.title ?? '').trim())
    .filter(Boolean)
    .filter((label, index, all) => all.indexOf(label) === index)
    .slice(0, 8)
    .map((label) => ({ label, kind: 'title' }));
  return {
    total: matched.length,
    items: matched.slice(input.offset, input.offset + input.limit),
    suggestions,
    filters,
    indexReady: false,
  };
}

export async function getSmartArchiveAggregate(
  ctx: RequestContext,
  orgId: string,
  queryInput: Record<string, unknown>,
): Promise<SmartArchiveAggregate> {
  if (ctx.organizationId !== orgId) throw forbidden('Organization context required');
  const rawQuery = String(queryInput.q ?? '');
  if (rawQuery.length > SMART_ARCHIVE_QUERY_MAX_LENGTH) {
    throw badRequest('Search query is too long', 'QUERY_TOO_LONG');
  }
  const locale = parseSmartArchiveLocale(queryInput.locale ?? ctx.user.uiLanguage);
  const hasDocumentsRead = ctx.membership?.permissions?.includes('documents:read') === true;
  const scope = await resolveOrganizationClientAccessScopeFromContext(ctx);
  const scopeCode = resolveSmartArchiveScopeCode({
    roleCode: ctx.membership?.roleCode,
    scopeKind: scope.kind,
    hasDocumentsRead,
  });
  const page = parseSmartArchivePage(queryInput.page);
  const parsed = parseSmartArchiveQuery(rawQuery);
  const clientId = parseOptionalUuid(queryInput.client_id);
  const year = parseOptionalYear(queryInput.year);
  const periodKey = String(queryInput.period_key ?? '').trim() || null;
  const documentType = String(queryInput.document_type ?? '').trim() || null;
  const folderId = parseOptionalUuid(queryInput.folder_id);
  const includePrevious = queryInput.include_previous_versions === 'true' || queryInput.include_previous_versions === true;

  let clientFilterVisible = false;
  let canSearchClientDocuments = hasDocumentsRead;
  if (clientId) {
    clientFilterVisible = await probeClientVisibility(ctx, clientId, scope);
    if (!clientFilterVisible) {
      canSearchClientDocuments = false;
    } else if (scope.authorized_client_ids && !scope.authorized_client_ids.includes(clientId)) {
      canSearchClientDocuments = false;
    }
  }

  const emptyWithoutSearch = resolveSmartArchiveEmptyCode({
    resultCount: 0,
    scopeCode,
    clientFilterVisible,
    canSearchClientDocuments,
  });

  const base = {
    title_key: 'smartArchive.title' as const,
    scope: {
      code: scopeCode,
      label: smartArchiveScopeLabel(scopeCode, locale),
      viewer_display_name: viewerDisplayName(ctx),
      viewer_email: ctx.user.email,
    },
    query: { raw: parsed.raw, normalized: parsed.normalized },
    filters: {
      client_id: clientFilterVisible ? clientId : null,
      year,
      period_key: periodKey,
      document_type: documentType,
      folder_id: folderId,
      include_previous_versions: includePrevious,
      options: {
        clients: [] as Array<{ id: string; label: string }>,
        years: [] as number[],
        periods: [] as string[],
        document_types: [] as string[],
        folders: [] as Array<{ id: string; label: string }>,
      },
    },
    suggestions: [] as Array<{ label: string; kind: string }>,
    capabilities: {
      metadata_search: true as const,
      pdf_text_layer: false,
      ocr: false as const,
      index_ready: false,
      previous_versions: includePrevious,
      preview: true,
      download: true,
    },
  };

  if (!canSearchClientDocuments || (clientId && !clientFilterVisible)) {
    return {
      ...base,
      results: {
        total: 0,
        page: page.page,
        page_size: SMART_ARCHIVE_PAGE_SIZE,
        empty_state: emptyWithoutSearch
          ? { code: emptyWithoutSearch, label: smartArchiveEmptyLabel(emptyWithoutSearch, locale) }
          : null,
        items: [],
      },
    };
  }

  if (!hasDocumentsRead) {
    const code: SmartArchiveEmptyCode = 'none_restricted';
    return {
      ...base,
      results: {
        total: 0,
        page: page.page,
        page_size: SMART_ARCHIVE_PAGE_SIZE,
        empty_state: { code, label: smartArchiveEmptyLabel(code, locale) },
        items: [],
      },
    };
  }

  const rpc = await supabaseAdmin.rpc('smart_archive_search', {
    p_organization_id: orgId,
    p_allowed_client_ids: scope.authorized_client_ids,
    p_include_clientless: scope.authorized_client_ids === null,
    p_tokens: parsed.tokens,
    p_digit_tokens: parsed.digitTokens,
    p_period_keys: parsed.periodKeys,
    p_years: parsed.years,
    p_client_id: clientFilterVisible ? clientId : null,
    p_year: year,
    p_period_key: periodKey,
    p_document_type: documentType,
    p_folder_id: folderId,
    p_include_previous_versions: includePrevious,
    p_limit: page.limit,
    p_offset: page.offset,
  });

  let total = 0;
  let rpcItems: RpcRow[] = [];
  let suggestions: Array<{ label: string; kind: string }> = [];
  let filterOptions = base.filters.options;
  let indexReady = true;
  let pdfTextLayer = false;

  if (rpc.error && isMissingRpc(rpc.error)) {
    const fallback = await searchFromLiveTables({
      orgId,
      allowList: scope.authorized_client_ids,
      query: parsed,
      clientId: clientFilterVisible ? clientId : null,
      year,
      periodKey,
      documentType,
      folderId,
      includePrevious,
      offset: page.offset,
      limit: page.limit,
    });
    total = fallback.total;
    rpcItems = fallback.items;
    suggestions = fallback.suggestions;
    filterOptions = fallback.filters;
    indexReady = false;
  } else if (rpc.error) {
    throw new Error('Smart Archive search failed');
  } else {
    const payload = (rpc.data ?? {}) as {
      total?: number;
      items?: RpcRow[];
      suggestions?: Array<{ label: string; kind: string }>;
      filters?: SmartArchiveAggregate['filters']['options'];
    };
    total = Number(payload.total ?? 0);
    rpcItems = Array.isArray(payload.items) ? payload.items : [];
    suggestions = Array.isArray(payload.suggestions) ? payload.suggestions : [];
    if (payload.filters) filterOptions = payload.filters;
    pdfTextLayer = rpcItems.some((row) => String(row.content_excerpt ?? '').trim().length > 0);
  }

  const items = uniqueByDocumentKey(rpcItems.map((row) => mapItem(row, orgId, parsed)));
  const emptyCode = resolveSmartArchiveEmptyCode({
    resultCount: total,
    scopeCode,
    clientFilterVisible,
    canSearchClientDocuments,
  });

  return {
    ...base,
    filters: { ...base.filters, options: filterOptions },
    suggestions,
    capabilities: {
      ...base.capabilities,
      pdf_text_layer: pdfTextLayer,
      index_ready: indexReady,
    },
    results: {
      total,
      page: page.page,
      page_size: SMART_ARCHIVE_PAGE_SIZE,
      empty_state: emptyCode ? { code: emptyCode, label: smartArchiveEmptyLabel(emptyCode, locale) } : null,
      items,
    },
  };
}

export { SMART_ARCHIVE_PAGE_SIZE };
