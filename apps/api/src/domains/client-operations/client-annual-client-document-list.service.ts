import { randomUUID } from 'node:crypto';
import { supabaseAdmin } from '../../db/client.js';
import type { RequestContext } from '../../shared/context.js';
import { AUDIT_ACTIONS, writeAudit } from '../../shared/audit-events.js';
import { config } from '../../config.js';
import { badRequest, forbidden } from '../../shared/errors.js';
import { requireGuardedUpload } from '../../shared/file-content-guard.js';
import { peekCaseWorkspaceFacts } from './client-operations-case-workspace-als.js';
import {
  beginAttempt,
  decidePendingEmailDeliveryAction,
  EMAIL_SEND_RESULT_UNCERTAIN,
  finalizeAttempt,
  isResendIdempotencyConflict,
  isUncertainEmailDeliveryFailure,
  listAttempts,
  OFFICE_LOGO_CONTENT_ID,
  PLATFORM_PRODUCTION_RESEND_ROUTE,
  annualClientDocumentChannelCopy,
  capitalClientDocumentChannelCopy,
  buildOfficeBrandedClientEmail,
  buildOfficeMailChooserUrl,
  normalizeAbsoluteHttpsOrigin,
  parseOfficeBrandedReportingYear,
  signOfficeMailComposeToken,
  resolveOfficeDocumentDisplayName,
  resolvePlatformProductionResendConfig,
  sendEmail,
  shouldMintNewEmailIdempotencyKey,
  type OfficeBrandedClientEmailChannel,
} from '../delivery/index.js';
import { printableReportLang } from './client-operations-printable-reports.pure.js';
import { loadLinkedOfficeLogoBytes } from '../organization-settings/organization-settings.service.js';
import { getPlatformPublicUrlForInvite } from '../../shared/owner-email-provider-config.service.js';
import {
  ensureClientSecureDocumentIntakeLink,
  loadClientSecureDocumentIntakeIsOpen,
} from './client-secure-document-intake.service.js';
import {
  buildClientSecureIntakeUrl,
  resolveDocumentListEmailHref,
  shouldMintClientSecureIntakeCollectHref,
} from './client-secure-document-intake.pure.js';
import {
  buildWhatsappMeUrl,
  detectOfficeLogoKind,
  sanitizeOfficeWhatsappNumber,
} from '../../shared/office-logo-image.pure.js';
import { createEmailDeliveryAdapter } from '../../shared/email-delivery.adapter.js';
import { isOrganizationEmailSendingDisabled } from '../../shared/owner-email-provider-config.service.js';
import { pngBytesToEmailLogoDerivative } from '../income/income-document-logo-png.pure.js';
import { renderIncomeDocumentPdfBufferFromHtml } from '../income/income-document-pdf.renderer.js';
import { executeDocflowOfficeCommand } from '../docflow/docflow-commands.service.js';
import {
  buildClientDocumentListPdfHtml,
  buildClientDocumentListPdfSnapshot,
  defaultIncludeInClientList,
  clientDocumentListPdfTitle,
  overlayClientListSelection,
  projectClientDocumentListItems,
  resolveClientDocumentListPdfLang,
  type ClientDocumentListItemInput,
  type ClientDocumentListPdfLang,
  type ClientDocumentListPdfSnapshot,
  type ClientFacingDocumentListItem,
} from './client-annual-client-document-list.pure.js';
import { CLIENT_DOCUMENT_STORAGE_BUCKET, clientDocumentStorageReadOrder } from './client-operations-filing-evidence.pure.js';

type AnnualTabScope = 'annual_report' | 'capital_declaration';

export type AnnualClientDocumentListSection = {
  title_key: string;
  generate_label_key: string;
  preview_label_key: string;
  download_label_key: string;
  send_label_key: string;
  email_label_key: string;
  include_label_key: string;
  empty_key: string;
  can_generate: boolean;
  can_send: boolean;
  can_send_email: boolean;
  recipient_email: string | null;
  items: ClientFacingDocumentListItem[];
  preview: {
    file_asset_id: string | null;
    generated_at: string | null;
    can_open: boolean;
  };
  send_history: Array<{
    send_id: string;
    generated_at: string;
    file_asset_id: string;
    docflow_message_id: string | null;
    frozen: true;
  }>;
  docflow_threads: Array<{ thread_id: string; label: string }>;
};

const LIST_KEYS = {
  title: 'clientOperations.annual.clientDocumentList',
  capitalTitle: 'clientOperations.annual.clientDocumentListCapital',
  generate: 'clientOperations.annual.clientDocumentListGenerate',
  preview: 'clientOperations.annual.clientDocumentListPreview',
  download: 'clientOperations.annual.clientDocumentListDownload',
  send: 'clientOperations.annual.clientDocumentListSend',
  email: 'clientOperations.annual.clientDocumentListEmail',
  include: 'clientOperations.annual.clientDocumentListInclude',
  empty: 'clientOperations.annual.clientDocumentListEmpty',
};

function documentListSectionCopy(scope: AnnualTabScope) {
  return {
    title_key: scope === 'capital_declaration' ? LIST_KEYS.capitalTitle : LIST_KEYS.title,
    generate_label_key: LIST_KEYS.generate,
    preview_label_key: LIST_KEYS.preview,
    download_label_key: LIST_KEYS.download,
    send_label_key: LIST_KEYS.send,
    email_label_key: LIST_KEYS.email,
    include_label_key: LIST_KEYS.include,
    empty_key: LIST_KEYS.empty,
  };
}

let clientListColumnCache: boolean | null = null;
export async function supportsAnnualClientListColumns(): Promise<boolean> {
  if (clientListColumnCache != null) return clientListColumnCache;
  const { error } = await supabaseAdmin.from('client_annual_document_rows').select('include_in_client_list').limit(0);
  clientListColumnCache = !error;
  return clientListColumnCache;
}

export function asDocumentListInput(row: Record<string, unknown>): ClientDocumentListItemInput {
  return {
    row_id: String(row.id ?? row.row_id ?? ''),
    source_type: String(row.source_type) === 'custom' ? 'custom' : 'system',
    system_key: row.system_key != null ? String(row.system_key) : null,
    document_name_he: String(row.document_name_he ?? ''),
    description_he: row.description_he != null ? String(row.description_he) : null,
    include_in_client_list: Boolean(
      row.include_in_client_list ??
        defaultIncludeInClientList({
          sourceType: String(row.source_type) === 'custom' ? 'custom' : 'system',
          tabScope: String(row.tab_scope) === 'capital_declaration' ? 'capital_declaration' : 'annual_report',
          required: row.required as boolean | null | undefined,
        }),
    ),
    client_facing_name_he: row.client_facing_name_he != null ? String(row.client_facing_name_he) : null,
    client_facing_description_he:
      row.client_facing_description_he != null ? String(row.client_facing_description_he) : null,
  };
}

function periodLabel(
  scope: AnnualTabScope,
  taxYear: number | null,
  declarationDate: string | null,
  lang: ClientDocumentListPdfLang = 'he',
): string {
  if (scope === 'capital_declaration') {
    if (lang === 'en') {
      return declarationDate ? `Declaration date: ${declarationDate}` : 'Capital declaration';
    }
    return declarationDate ? `תאריך הצהרה: ${declarationDate}` : 'הצהרת הון';
  }
  if (lang === 'en') {
    return taxYear != null ? `Tax year ${taxYear}` : 'Annual report';
  }
  return taxYear != null ? `שנת מס ${taxYear}` : 'דוח שנתי';
}

export async function buildAnnualClientDocumentListSection(input: {
  orgId: string;
  clientId: string;
  scope: AnnualTabScope;
  canEdit: boolean;
  documentRows: Array<Record<string, unknown>>;
  clientEmailPromise?: Promise<string | null>;
  docflowThreadsPromise?: Promise<Array<{ thread_id: string; label: string }>>;
  /** Existing PDF language source (`ctx.user.uiLanguage`) — not a second truth. */
  lang?: unknown;
}): Promise<AnnualClientDocumentListSection> {
  const lang = resolveClientDocumentListPdfLang(input.lang);
  const items = projectClientDocumentListItems(input.documentRows.map(asDocumentListInput), lang);
  const [sends, threads, clientEmail] = await Promise.all([
    loadDocumentListSends(input.orgId, input.clientId, input.scope),
    input.docflowThreadsPromise ?? loadDocflowThreads(input.orgId, input.clientId),
    input.clientEmailPromise ?? loadClientEmail(input.orgId, input.clientId),
  ]);
  const latest = sends[0] ?? null;
  return {
    ...documentListSectionCopy(input.scope),
    can_generate: input.canEdit,
    can_send: input.canEdit && Boolean(latest?.file_asset_id) && threads.length > 0,
    can_send_email: input.canEdit && Boolean(latest?.file_asset_id) && Boolean(clientEmail),
    recipient_email: clientEmail,
    items,
    preview: {
      file_asset_id: latest?.file_asset_id ?? null,
      generated_at: latest?.created_at ?? null,
      can_open: Boolean(latest?.file_asset_id),
    },
    send_history: sends.map((row) => ({
      send_id: row.id,
      generated_at: row.created_at,
      file_asset_id: row.file_asset_id,
      docflow_message_id: row.docflow_message_id,
      frozen: true as const,
    })),
    docflow_threads: threads,
  };
}

export function emptyAnnualClientDocumentListSection(
  canEdit: boolean,
  documentRows: Array<Record<string, unknown>> = [],
  scope: AnnualTabScope = 'annual_report',
  lang?: unknown,
): AnnualClientDocumentListSection {
  return {
    ...documentListSectionCopy(scope),
    can_generate: canEdit,
    can_send: false,
    can_send_email: false,
    recipient_email: null,
    items: projectClientDocumentListItems(
      documentRows.map(asDocumentListInput),
      resolveClientDocumentListPdfLang(lang),
    ),
    preview: { file_asset_id: null, generated_at: null, can_open: false },
    send_history: [],
    docflow_threads: [],
  };
}

async function loadDocumentListSends(
  orgId: string,
  clientId: string,
  scope: AnnualTabScope,
): Promise<Array<{
  id: string;
  file_asset_id: string;
  created_at: string;
  docflow_message_id: string | null;
}>> {
  const { data, error } = await supabaseAdmin
    .from('client_annual_document_list_sends')
    .select('id, file_asset_id, created_at, docflow_message_id')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .eq('tab_scope', scope)
    .order('created_at', { ascending: false })
    .limit(20);
  if (error) return [];
  return ((data ?? []) as Array<{
    id: string;
    file_asset_id: string;
    created_at: string;
    docflow_message_id: string | null;
  }>).map((row) => ({
    id: String(row.id),
    file_asset_id: String(row.file_asset_id),
    created_at: String(row.created_at),
    docflow_message_id: row.docflow_message_id ? String(row.docflow_message_id) : null,
  }));
}

export async function loadClientEmail(orgId: string, clientId: string): Promise<string | null> {
  const peeked = peekCaseWorkspaceFacts<{ client?: { email?: string | null } | null }>(orgId, clientId);
  if (peeked && Object.prototype.hasOwnProperty.call(peeked.client ?? {}, 'email')) {
    const email = String(peeked.client?.email ?? '').trim();
    return email || null;
  }
  const { data, error } = await supabaseAdmin
    .from('clients')
    .select('email')
    .eq('organization_id', orgId)
    .eq('id', clientId)
    .maybeSingle();
  if (error) return null;
  const email = String((data as { email?: string | null } | null)?.email ?? '').trim();
  return email || null;
}

export async function loadDocflowThreads(
  orgId: string,
  clientId: string,
): Promise<Array<{ thread_id: string; label: string }>> {
  const { data, error } = await supabaseAdmin
    .from('client_message_threads')
    .select('id, thread_type, updated_at')
    .eq('org_id', orgId)
    .eq('client_id', clientId)
    .neq('thread_status', 'archived')
    .order('updated_at', { ascending: false })
    .limit(20);
  if (error) return [];
  return ((data ?? []) as Array<{ id: string; thread_type?: string | null }>).map((row, index) => ({
    thread_id: String(row.id),
    label: String(row.thread_type ?? '').trim() || `DocFlow ${index + 1}`,
  }));
}

export async function setAnnualDocumentClientListInclusion(input: {
  orgId: string;
  clientId: string;
  rowId: string;
  include: boolean;
}): Promise<void> {
  if (!(await supportsAnnualClientListColumns())) throw badRequest('client document list is not available');
  const { data, error } = await supabaseAdmin
    .from('client_annual_document_rows')
    .update({ include_in_client_list: input.include })
    .eq('id', input.rowId)
    .eq('organization_id', input.orgId)
    .eq('client_id', input.clientId)
    .select('id');
  if (error) throw badRequest('client document list update failed');
  if (!data?.length) throw badRequest('שורה לא נמצאה');
}

/** Persists PDF include flags only. Does not touch received, names, order, or files. */
export async function applyAnnualDocumentClientListSelection(input: {
  orgId: string;
  clientId: string;
  tabScope: AnnualTabScope;
  rowIds: string[];
  selectedRowIds: string[];
}): Promise<void> {
  if (!(await supportsAnnualClientListColumns())) throw badRequest('client document list is not available');
  const allowed = new Set(input.rowIds.map((id) => String(id)).filter(Boolean));
  const selected = new Set(input.selectedRowIds.map((id) => String(id)).filter((id) => allowed.has(id)));
  const includeIds = [...allowed].filter((id) => selected.has(id));
  const excludeIds = [...allowed].filter((id) => !selected.has(id));
  const patch = async (ids: string[], include: boolean) => {
    if (!ids.length) return;
    const { error } = await supabaseAdmin
      .from('client_annual_document_rows')
      .update({ include_in_client_list: include })
      .eq('organization_id', input.orgId)
      .eq('client_id', input.clientId)
      .eq('tab_scope', input.tabScope)
      .in('id', ids);
    if (error) throw badRequest('client document list update failed');
  };
  await Promise.all([patch(includeIds, true), patch(excludeIds, false)]);
}

async function uploadGeneratedListPdf(input: {
  ctx: RequestContext;
  orgId: string;
  clientId: string;
  scope: AnnualTabScope;
  pdf: Buffer;
}): Promise<string> {
  const fileName = 'client-document-list.pdf';
  const guarded = await requireGuardedUpload({
    buf: input.pdf,
    fileName,
    claimedMime: 'application/pdf',
    maxBytes: 8_000_000,
  });
  const storageScope = input.scope === 'capital_declaration' ? 'capital-declaration' : 'annual-report';
  const storageKey = `${input.orgId}/${storageScope}/${input.clientId}/document-list-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const { error: upErr } = await supabaseAdmin.storage.from('client-files').upload(storageKey, input.pdf, {
    contentType: guarded.mime,
    upsert: false,
  });
  if (upErr) throw badRequest('client document list upload failed');
  const { data: asset, error: faErr } = await supabaseAdmin
    .from('file_assets')
    .insert({
      organization_id: input.orgId,
      storage_provider: 'supabase',
      storage_bucket: 'client-files',
      storage_key: storageKey,
      file_name: guarded.fileName,
      mime_type: guarded.mime,
      file_size: input.pdf.length,
      uploaded_by: input.ctx.user.id,
      access_level: 'organization',
      scan_status: guarded.scanStatus,
    })
    .select('id')
    .single();
  if (faErr || !asset) throw badRequest('client document list file record failed');
  await writeAudit({
    organizationId: input.orgId,
    actorUserId: input.ctx.user.id,
    moduleCode: 'client-operations',
    entityType: 'client_annual_report_file',
    entityId: input.clientId,
    action: AUDIT_ACTIONS.CLIENT_FILE_ATTACHED,
    payload: {
      client_id: input.clientId,
      file_asset_id: String((asset as { id: string }).id),
      context: 'client_document_list_pdf',
      tab_scope: input.scope,
    },
  });
  return String((asset as { id: string }).id);
}

export async function generateAnnualClientDocumentListPdf(input: {
  ctx: RequestContext;
  orgId: string;
  clientId: string;
  scope: AnnualTabScope;
  documentRows: Array<Record<string, unknown>>;
  workingTaxYear: number | null;
  assignedDueDate: string | null;
  selectedRowIds?: string[] | null;
  officePreload?: {
    org: { name?: string | null } | null;
    settings: Record<string, unknown> | null;
    client: { display_name?: string | null } | null;
  };
}): Promise<{ file_asset_id: string; snapshot: ClientDocumentListPdfSnapshot }> {
  const totalStarted = Date.now();
  const officeStarted = Date.now();
  const [{ data: org }, { data: settings }, { data: client }] = input.officePreload
    ? [
        { data: input.officePreload.org },
        { data: input.officePreload.settings },
        { data: input.officePreload.client },
      ]
    : await Promise.all([
        supabaseAdmin.from('organizations').select('name').eq('id', input.orgId).maybeSingle(),
        supabaseAdmin
          .from('organization_settings')
          .select(
            'organization_name, display_name_on_documents, phone, display_phone_on_documents, email, display_email_on_documents, logo_file_asset_id, display_logo_on_documents, display_logo_on_emails, whatsapp_number',
          )
          .eq('organization_id', input.orgId)
          .maybeSingle(),
        supabaseAdmin
          .from('clients')
          .select('display_name')
          .eq('id', input.clientId)
          .eq('organization_id', input.orgId)
          .maybeSingle(),
      ]);
  const officeMs = Date.now() - officeStarted;
  const officeSettings = settings as {
    organization_name?: string | null;
    display_name_on_documents?: string | null;
    phone?: string | null;
    display_phone_on_documents?: boolean | null;
    email?: string | null;
    display_email_on_documents?: boolean | null;
    logo_file_asset_id?: string | null;
    display_logo_on_documents?: boolean | null;
  } | null;
  const officeName = resolveOfficeDocumentDisplayName({
    displayNameOnDocuments: officeSettings?.display_name_on_documents,
    organizationName: officeSettings?.organization_name,
    organizationsName: (org as { name?: string | null } | null)?.name,
  });
  const officePhone =
    officeSettings?.display_phone_on_documents === false
      ? null
      : String(officeSettings?.phone ?? '').trim() || null;
  const officeEmail =
    officeSettings?.display_email_on_documents === false
      ? null
      : String(officeSettings?.email ?? '').trim() || null;
  const clientName =
    String((client as { display_name?: string | null } | null)?.display_name ?? '').trim() || input.clientId;
  const lang = resolveClientDocumentListPdfLang(input.ctx.user.uiLanguage);
  const projected = projectClientDocumentListItems(input.documentRows.map(asDocumentListInput), lang);
  const items =
    input.selectedRowIds != null ? overlayClientListSelection(projected, input.selectedRowIds) : projected;
  const snapshot = buildClientDocumentListPdfSnapshot({
    tabScope: input.scope,
    officeName,
    officePhone,
    officeEmail,
    clientName,
    periodLabel: periodLabel(input.scope, input.workingTaxYear, input.assignedDueDate, lang),
    generatedAt: new Date().toISOString(),
    items,
    lang,
  });
  if (!snapshot.items.length) throw badRequest('no client documents selected');
  const htmlStarted = Date.now();
  const includeLogoOnDocuments = officeSettings?.display_logo_on_documents !== false;
  const logoBytes =
    includeLogoOnDocuments && officeSettings?.logo_file_asset_id
      ? await loadLinkedOfficeLogoBytes(input.orgId, officeSettings.logo_file_asset_id)
      : null;
  const officeLogoDataUrl = logoBytes ? `data:${logoBytes.mime};base64,${logoBytes.base64}` : null;
  const html = buildClientDocumentListPdfHtml(snapshot, { officeLogoDataUrl });
  const htmlMs = Date.now() - htmlStarted;
  const pdfStarted = Date.now();
  const pdf = await renderIncomeDocumentPdfBufferFromHtml(html);
  const pdfMs = Date.now() - pdfStarted;
  const uploadStarted = Date.now();
  const fileAssetId = await uploadGeneratedListPdf({
    ctx: input.ctx,
    orgId: input.orgId,
    clientId: input.clientId,
    scope: input.scope,
    pdf,
  });
  const uploadMs = Date.now() - uploadStarted;
  const sendRowStarted = Date.now();
  const { error } = await supabaseAdmin.from('client_annual_document_list_sends').insert({
    organization_id: input.orgId,
    client_id: input.clientId,
    tab_scope: input.scope,
    tax_year: input.workingTaxYear,
    declaration_date: input.assignedDueDate,
    file_asset_id: fileAssetId,
    snapshot_json: snapshot,
    created_by: input.ctx.user.id,
  });
  if (error) throw badRequest('client document list snapshot storage is not ready');
  console.info('[client-document-list-pdf] stages', {
    office_ms: officeMs,
    html_ms: htmlMs,
    pdf_ms: pdfMs,
    upload_ms: uploadMs,
    send_row_ms: Date.now() - sendRowStarted,
    total_ms: Date.now() - totalStarted,
    items: snapshot.items.length,
  });
  return { file_asset_id: fileAssetId, snapshot };
}

function emailSizedOfficeLogo(logo: {
  filename: string;
  mime: string;
  base64: string;
}): { filename: string; mime: string; base64: string } {
  const buf = Buffer.from(logo.base64, 'base64');
  if (detectOfficeLogoKind(buf) !== 'png') {
    return logo;
  }
  const derived = pngBytesToEmailLogoDerivative(buf);
  if (!derived) return { filename: 'office-logo.png', mime: logo.mime, base64: logo.base64 };
  return { filename: 'office-logo.png', mime: 'image/png', base64: derived.toString('base64') };
}

async function loadOfficeClientMailBranding(orgId: string): Promise<{
  officeName: string;
  logoFileAssetId: string | null;
  displayLogoOnEmails: boolean;
  officeEmail: string | null;
  whatsappNumber: string | null;
}> {
  const [{ data: org }, { data: settings }] = await Promise.all([
    supabaseAdmin.from('organizations').select('name').eq('id', orgId).maybeSingle(),
    supabaseAdmin
      .from('organization_settings')
      .select(
        'organization_name, display_name_on_documents, logo_file_asset_id, display_logo_on_emails, email, whatsapp_number',
      )
      .eq('organization_id', orgId)
      .maybeSingle(),
  ]);
  const officeSettings = settings as {
    organization_name?: string | null;
    display_name_on_documents?: string | null;
    logo_file_asset_id?: string | null;
    display_logo_on_emails?: boolean | null;
    email?: string | null;
    whatsapp_number?: string | null;
  } | null;
  return {
    officeName: resolveOfficeDocumentDisplayName({
      displayNameOnDocuments: officeSettings?.display_name_on_documents,
      organizationName: officeSettings?.organization_name,
      organizationsName: (org as { name?: string | null } | null)?.name,
    }),
    logoFileAssetId: officeSettings?.logo_file_asset_id ? String(officeSettings.logo_file_asset_id) : null,
    displayLogoOnEmails: officeSettings?.display_logo_on_emails !== false,
    officeEmail: String(officeSettings?.email ?? '').trim() || null,
    whatsappNumber: (() => {
      try {
        return sanitizeOfficeWhatsappNumber(officeSettings?.whatsapp_number);
      } catch {
        return null;
      }
    })(),
  };
}

async function loadDocflowPortalAvailable(orgId: string, clientId: string): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from('client_portal_users')
    .select('id')
    .eq('org_id', orgId)
    .eq('client_id', clientId)
    .eq('status', 'active')
    .limit(1)
    .maybeSingle();
  return Boolean(data);
}

async function loadLatestDocumentListSend(input: {
  orgId: string;
  clientId: string;
  scope: AnnualTabScope;
  sendId?: string | null;
}): Promise<{ id: string; file_asset_id: string; tax_year: number | null; snapshotOfficeName: string }> {
  let sendQ = supabaseAdmin
    .from('client_annual_document_list_sends')
    .select('id, file_asset_id, tax_year, snapshot_json')
    .eq('organization_id', input.orgId)
    .eq('client_id', input.clientId)
    .eq('tab_scope', input.scope);
  if (input.sendId) sendQ = sendQ.eq('id', input.sendId);
  const { data: sendRow, error } = await sendQ.order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error || !sendRow) throw badRequest('generate the client document list PDF before sending');
  const row = sendRow as {
    id: string;
    file_asset_id: string;
    tax_year?: number | null;
    snapshot_json?: { office_name?: string | null } | null;
  };
  return {
    id: String(row.id),
    file_asset_id: String(row.file_asset_id),
    tax_year: row.tax_year == null ? null : Number(row.tax_year),
    snapshotOfficeName: String(row.snapshot_json?.office_name ?? '').trim(),
  };
}

async function downloadDocumentListPdf(input: {
  orgId: string;
  clientId: string;
  fileAssetId: string;
}): Promise<{ fileName: string; mimeType: string; fileBase64: string }> {
  const { data: asset, error: assetError } = await supabaseAdmin
    .from('file_assets')
    .select('id, organization_id, storage_bucket, storage_key, file_name, mime_type')
    .eq('id', input.fileAssetId)
    .eq('organization_id', input.orgId)
    .maybeSingle();
  if (assetError || !asset) throw forbidden('File not found');
  const fileAsset = asset as {
    storage_bucket?: string | null;
    storage_key: string;
    file_name: string | null;
    mime_type: string | null;
  };
  if (
    !fileAsset.storage_key.startsWith(`${input.orgId}/`) ||
    !fileAsset.storage_key.includes(`/${input.clientId}/`)
  ) {
    throw forbidden('File not found');
  }
  let fileData: { arrayBuffer: () => Promise<ArrayBuffer> } | null = null;
  for (const candidate of clientDocumentStorageReadOrder(fileAsset.storage_bucket ?? CLIENT_DOCUMENT_STORAGE_BUCKET)) {
    const downloaded = await supabaseAdmin.storage.from(candidate).download(fileAsset.storage_key);
    if (!downloaded.error && downloaded.data) {
      fileData = downloaded.data;
      break;
    }
  }
  if (!fileData) {
    const downloaded = await supabaseAdmin.storage.from('client-files').download(fileAsset.storage_key);
    if (!downloaded.error && downloaded.data) fileData = downloaded.data;
  }
  if (!fileData) throw badRequest('document file is not available');
  return {
    fileName: fileAsset.file_name?.trim() || 'client-document-list.pdf',
    mimeType: fileAsset.mime_type || 'application/pdf',
    fileBase64: Buffer.from(await fileData.arrayBuffer()).toString('base64'),
  };
}

export async function sendAnnualClientDocumentListViaDocflow(input: {
  ctx: RequestContext;
  orgId: string;
  clientId: string;
  scope: AnnualTabScope;
  threadId: string;
  sendId?: string | null;
}): Promise<void> {
  const threadId = String(input.threadId ?? '').trim();
  if (!threadId) throw badRequest('thread_id required');
  const sendRow = await loadLatestDocumentListSend(input);
  const file = await downloadDocumentListPdf({
    orgId: input.orgId,
    clientId: input.clientId,
    fileAssetId: sendRow.file_asset_id,
  });
  const fileBase64 = file.fileBase64;
  const fileName = file.fileName;
  const body =
    input.ctx.user.uiLanguage === 'en'
      ? 'Document list for filing the annual income-tax return'
      : clientDocumentListPdfTitle(input.scope);
  const sendId = String((sendRow as { id: string }).id);
  const idempotencyKey = `client-document-list:${sendId}:${threadId}`;
  await executeDocflowOfficeCommand(
    input.ctx,
    'send_office_message_with_attachment',
    {
      client_id: input.clientId,
      thread_id: threadId,
      file_base64: fileBase64,
      file_name: fileName,
      mime_type: file.mimeType,
      body,
      idempotency_key: idempotencyKey,
    },
    { skipRefreshedAggregate: true },
  );
  const { data: sentMessage } = await supabaseAdmin
    .from('client_messages')
    .select('id')
    .eq('org_id', input.orgId)
    .eq('client_id', input.clientId)
    .eq('idempotency_key', idempotencyKey)
    .maybeSingle();
  const messageId = String((sentMessage as { id?: string } | null)?.id ?? '').trim();
  if (messageId) {
    const { error: sendUpdateError } = await supabaseAdmin
      .from('client_annual_document_list_sends')
      .update({ docflow_message_id: messageId })
      .eq('id', sendId)
      .eq('organization_id', input.orgId)
      .eq('client_id', input.clientId);
    if (sendUpdateError) throw badRequest('client document list send history update failed');
  }
}

export async function sendAnnualClientDocumentListViaEmail(input: {
  ctx: RequestContext;
  orgId: string;
  clientId: string;
  scope: AnnualTabScope;
  sendId?: string | null;
}): Promise<void> {
  const [sendRow, email, sendingDisabled, branding, portalAvailable, appPublicUrl] =
    await Promise.all([
      loadLatestDocumentListSend(input),
      loadClientEmail(input.orgId, input.clientId),
      isOrganizationEmailSendingDisabled(input.orgId),
      loadOfficeClientMailBranding(input.orgId),
      loadDocflowPortalAvailable(input.orgId, input.clientId),
      getPlatformPublicUrlForInvite(),
    ]);
  if (!email) throw badRequest('client email is required', 'missing_client_email');
  if (sendingDisabled) {
    throw badRequest('email_provider_not_configured', 'email_provider_not_configured');
  }
  const isCapital = input.scope === 'capital_declaration';
  const reportingPeriodYear = isCapital ? null : parseOfficeBrandedReportingYear(sendRow.tax_year);
  if (!isCapital && reportingPeriodYear == null) {
    throw badRequest('annual report period is required');
  }
  const language = printableReportLang(input.ctx.user.uiLanguage);
  const channelCopy = isCapital
    ? capitalClientDocumentChannelCopy(language)
    : annualClientDocumentChannelCopy(language, reportingPeriodYear as number);
  const channels: OfficeBrandedClientEmailChannel[] = [];
  const portalBase = normalizeAbsoluteHttpsOrigin(appPublicUrl);
  if (portalAvailable && portalBase) {
    const docflowHref = isCapital
      ? `${portalBase}/client-portal/docflow?intent=capital_declaration`
      : `${portalBase}/client-portal/docflow?intent=annual_documents&year=${reportingPeriodYear}`;
    channels.push({
      id: 'docflow',
      href: docflowHref,
      title: channelCopy.docflowTitle,
      subtitle: channelCopy.docflowSubtitle,
      highlight: false,
    });
  }
  if (branding.whatsappNumber) {
    channels.push({
      id: 'whatsapp',
      href: buildWhatsappMeUrl(branding.whatsappNumber, channelCopy.whatsappPreset),
      title: channelCopy.whatsappTitle,
      subtitle: channelCopy.whatsappSubtitle,
      highlight: false,
    });
  }
  if (branding.officeEmail) {
    const intakeOpen = await loadClientSecureDocumentIntakeIsOpen({
      orgId: input.orgId,
      clientId: input.clientId,
      scope: input.scope,
      taxYear: reportingPeriodYear,
    });
    const mintCollect = shouldMintClientSecureIntakeCollectHref({
      intakeOpen,
    });
    const collectHref = mintCollect
      ? buildClientSecureIntakeUrl(
          portalBase,
          (
            await ensureClientSecureDocumentIntakeLink({
              orgId: input.orgId,
              clientId: input.clientId,
              scope: input.scope,
              taxYear: reportingPeriodYear,
              actorUserId: input.ctx.user.id,
              ensureOpen: false,
            })
          ).token,
        )
      : '';
    const chooserHref = mintCollect
      ? ''
      : buildOfficeMailChooserUrl(
          portalBase,
          signOfficeMailComposeToken({
            secret: config.supabaseServiceRoleKey,
            officeEmail: branding.officeEmail,
            kind: isCapital ? 'capital' : 'annual',
            reportingYear: reportingPeriodYear,
            nowMs: Date.now(),
          }),
        );
    const resolvedEmail = resolveDocumentListEmailHref({ mintCollect, collectHref, chooserHref });
    if (resolvedEmail.requiresCollect && !resolvedEmail.href) {
      throw badRequest('document intake link is not available');
    }
    const emailHref = resolvedEmail.href;
    if (emailHref) {
      channels.push({
        id: 'email',
        href: emailHref,
        title: channelCopy.emailTitle,
        subtitle: channelCopy.emailSubtitle,
        highlight: false,
        visibleAddress: branding.officeEmail,
      });
    }
  }
  const includeOfficeLogo = branding.displayLogoOnEmails && Boolean(branding.logoFileAssetId);
  const [file, logo, clientRow] = await Promise.all([
    downloadDocumentListPdf({
      orgId: input.orgId,
      clientId: input.clientId,
      fileAssetId: sendRow.file_asset_id,
    }),
    includeOfficeLogo ? loadLinkedOfficeLogoBytes(input.orgId, branding.logoFileAssetId) : Promise.resolve(null),
    supabaseAdmin
      .from('clients')
      .select('display_name')
      .eq('id', input.clientId)
      .eq('organization_id', input.orgId)
      .maybeSingle(),
  ]);
  const emailLogo = logo ? emailSizedOfficeLogo(logo) : null;
  let branded;
  try {
    branded = buildOfficeBrandedClientEmail({
      organizationId: input.orgId,
      documentType: isCapital ? 'capital_client_document_list' : 'annual_client_document_list',
      reportingPeriodYear,
      officeDisplayName: branding.officeName || sendRow.snapshotOfficeName,
      clientDisplayName: String((clientRow.data as { display_name?: string | null } | null)?.display_name ?? '').trim(),
      language,
      recipientEmail: email,
      includeOfficeLogo: Boolean(emailLogo),
      officeLogoContentId: emailLogo ? OFFICE_LOGO_CONTENT_ID : null,
      channels,
    });
  } catch (error) {
    throw badRequest(error instanceof Error ? error.message : 'office_branded_email_failed');
  }
  const previous = await listAttempts({
    organizationId: input.orgId,
    sourceModule: 'client-operations',
    sourceEntityType: 'client_annual_document_list',
    sourceEntityId: sendRow.id,
    channel: 'email',
    limit: 8,
  });
  const pending = previous.find((row) => row.result === 'pending');
  const last = previous
    .slice()
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
  const stableKey = `client-document-list-email:${sendRow.id}`;
  const idempotencyKey = pending
    ? pending.idempotencyKey
    : shouldMintNewEmailIdempotencyKey(last ?? null)
      ? `${stableKey}:${randomUUID()}`
      : last?.idempotencyKey || stableKey;
  const attempt = await beginAttempt({
    organizationId: input.orgId,
    representedClientId: input.clientId,
    sourceModule: 'client-operations',
    sourceEntityType: 'client_annual_document_list',
    sourceEntityId: sendRow.id,
    channel: 'email',
    recipientEmail: email,
    senderSnapshotJson: {
      module: 'client-operations',
      tab_scope: input.scope,
      from_display_name: branded.fromDisplayName,
      from_email: branded.fromEmail,
    },
    messageSnapshotJson: { subject: branded.subject, text: branded.bodyText },
    attachmentRefsJson: [
      {
        asset_id: sendRow.file_asset_id,
        filename: branded.attachmentFilename,
        content_type: file.mimeType,
      },
    ],
    idempotencyKey,
    sentByUserId: input.ctx.user.id,
  });
  if (attempt.reusedExisting && attempt.result === 'sent') return;

  const envelope = {
    organizationId: input.orgId,
    to: branded.to,
    subject: branded.subject,
    body_text: branded.bodyText,
    body_html: branded.bodyHtml,
    attachments: [
      ...(emailLogo && branded.officeLogoContentId
        ? [
            {
              filename: emailLogo.filename,
              content_type: emailLogo.mime,
              content_base64: emailLogo.base64,
              content_id: branded.officeLogoContentId,
            },
          ]
        : []),
      {
        filename: branded.attachmentFilename,
        content_type: file.mimeType,
        content_base64: file.fileBase64,
      },
    ],
    idempotencyKey: attempt.idempotencyKey,
    credentialRoute: PLATFORM_PRODUCTION_RESEND_ROUTE,
    from_display_name: branded.fromDisplayName,
  };

  let allowProviderSend = !(attempt.reusedExisting && attempt.result !== 'sent');
  if (attempt.reusedExisting && (attempt.result === 'pending' || attempt.result === 'failed')) {
    const provider = resolvePlatformProductionResendConfig();
    let pendingAction = decidePendingEmailDeliveryAction({
      providerType: provider?.providerType ?? null,
      createdAtIso: attempt.createdAt,
      nowMs: Date.now(),
      providerMessageId: attempt.providerMessageId,
    });
    if (pendingAction === 'lookup_provider' && provider && attempt.providerMessageId) {
      const adapter = createEmailDeliveryAdapter(provider);
      const found = adapter.lookupEmail ? await adapter.lookupEmail(attempt.providerMessageId) : null;
      if (found) {
        await finalizeAttempt({
          attemptId: attempt.id,
          organizationId: input.orgId,
          result: 'sent',
          failureReason: null,
          providerMessageId: found.id,
        });
        return;
      }
      pendingAction = decidePendingEmailDeliveryAction({
        providerType: provider.providerType ?? null,
        createdAtIso: attempt.createdAt,
        nowMs: Date.now(),
        providerMessageId: null,
      });
    }
    if (pendingAction === 'retry_same_key') {
      allowProviderSend = true;
    } else if (pendingAction === 'expire_uncertain') {
      await finalizeAttempt({
        attemptId: attempt.id,
        organizationId: input.orgId,
        result: 'failed',
        failureReason: EMAIL_SEND_RESULT_UNCERTAIN,
        providerMessageId: attempt.providerMessageId,
      });
      throw badRequest(EMAIL_SEND_RESULT_UNCERTAIN, EMAIL_SEND_RESULT_UNCERTAIN);
    } else {
      throw badRequest('email_send_in_progress', 'email_send_in_progress');
    }
  } else {
    allowProviderSend = true;
  }

  if (!allowProviderSend) {
    throw badRequest('email_send_in_progress', 'email_send_in_progress');
  }

  const sendResult = await sendEmail(envelope);
  const canFinalize =
    sendResult.status === 'sent' ||
    (sendResult.status === 'failed' &&
      !isResendIdempotencyConflict(sendResult.failure_reason) &&
      !isUncertainEmailDeliveryFailure(sendResult.failure_reason));
  if (!canFinalize) {
    throw badRequest('email_send_in_progress', 'email_send_in_progress');
  }
  const finalized = await finalizeAttempt({
    attemptId: attempt.id,
    organizationId: input.orgId,
    result: sendResult.status,
    failureReason: sendResult.failure_reason,
    providerMessageId: sendResult.provider_message_id,
  });
  if (finalized.result !== 'sent') {
    const reason = String(finalized.failureReason || 'email_send_failed').slice(0, 180);
    throw badRequest(reason, 'email_send_failed');
  }
}
