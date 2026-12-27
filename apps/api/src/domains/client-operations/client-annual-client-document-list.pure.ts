/**
 * Client-facing document list for annual report / capital declaration.
 * PDF content is derived from the current versioned checklist selection,
 * never from a static template. Internal codes, accountant notes and
 * statuses stay out of the client PDF.
 */

import {
  buildAnnualCatalogRowId,
  mergeRequiredCatalogRows,
  parseAnnualCatalogRowId,
} from './client-annual-report-tab.pure.js';
import { ANNUAL_DOCUMENT_DESCRIPTION_KEY, ANNUAL_DOCUMENT_LABEL_KEY } from './client-operations-ui-labels.pure.js';
import { BUNDLED_UI_SOURCE_EN, BUNDLED_UI_SOURCE_HE } from '../platform-localization/bundled-ui-catalog.js';

export type ClientDocumentListItemInput = {
  row_id: string;
  source_type: 'system' | 'custom';
  system_key: string | null;
  document_name_he: string;
  description_he: string | null;
  include_in_client_list: boolean;
  client_facing_name_he: string | null;
  client_facing_description_he: string | null;
  received?: boolean;
  row_note?: string | null;
  status?: string | null;
};

export type ClientFacingDocumentListItem = {
  row_id: string;
  internal_name: string;
  client_facing_name: string;
  client_facing_description: string | null;
  include_in_client_list: boolean;
  source_type: 'system' | 'custom';
};

export const ANNUAL_CLIENT_DOCUMENT_LIST_PDF_TITLE_HE =
  'רשימת מסמכים לצורך הגשת דוח שנתי למס הכנסה';
export const CAPITAL_CLIENT_DOCUMENT_LIST_PDF_TITLE_HE = 'רשימת מסמכים לצורך הכנת הצהרת הון';
export const ANNUAL_CLIENT_DOCUMENT_LIST_PDF_TITLE_EN =
  'Document list for filing an annual income-tax return';
export const CAPITAL_CLIENT_DOCUMENT_LIST_PDF_TITLE_EN =
  'Document list for preparing a capital declaration';

export type ClientDocumentListPdfLang = 'he' | 'en';

export function resolveClientDocumentListPdfLang(value: unknown): ClientDocumentListPdfLang {
  return String(value ?? '').trim().toLowerCase() === 'en' ? 'en' : 'he';
}

export type ClientDocumentListPdfSnapshot = {
  version: 1;
  tab_scope: 'annual_report' | 'capital_declaration';
  lang?: ClientDocumentListPdfLang;
  title: string;
  office_name: string;
  office_phone: string | null;
  office_email: string | null;
  client_name: string;
  period_label: string;
  generated_at: string;
  items: Array<{
    client_facing_name: string;
    client_facing_description: string | null;
  }>;
};

export function internalDocumentListName(row: ClientDocumentListItemInput): string {
  if (row.system_key && String(row.system_key).trim()) return String(row.system_key).trim();
  return `custom:${row.row_id}`;
}

function catalogText(key: string | undefined, lang: ClientDocumentListPdfLang): string | null {
  if (!key) return null;
  const catalog = lang === 'en' ? BUNDLED_UI_SOURCE_EN : BUNDLED_UI_SOURCE_HE;
  const text = catalog[key];
  return typeof text === 'string' && text.trim() ? text.trim() : null;
}

function standardSystemName(systemKey: string, lang: ClientDocumentListPdfLang): string | null {
  return catalogText(ANNUAL_DOCUMENT_LABEL_KEY[systemKey], lang);
}

function standardSystemDescription(systemKey: string, lang: ClientDocumentListPdfLang): string | null {
  return catalogText(ANNUAL_DOCUMENT_DESCRIPTION_KEY[systemKey], lang);
}

function isRenamedSystemDocument(row: ClientDocumentListItemInput): boolean {
  const systemKey = String(row.system_key ?? '').trim();
  if (!systemKey || row.source_type !== 'system') return false;
  const stored = String(row.document_name_he ?? '').trim();
  const heStandard = standardSystemName(systemKey, 'he');
  return Boolean(stored && heStandard && stored !== heStandard);
}

export function clientFacingDocumentListName(
  row: ClientDocumentListItemInput,
  lang: ClientDocumentListPdfLang = 'he',
): string {
  const explicit = String(row.client_facing_name_he ?? '').trim();
  if (explicit) return explicit;
  const stored = String(row.document_name_he ?? '').trim();
  const systemKey = String(row.system_key ?? '').trim();
  if (row.source_type === 'system' && systemKey && !isRenamedSystemDocument(row)) {
    return standardSystemName(systemKey, lang) ?? stored;
  }
  return stored;
}

export function clientFacingDocumentListDescription(
  row: ClientDocumentListItemInput,
  lang: ClientDocumentListPdfLang = 'he',
): string | null {
  const explicit = String(row.client_facing_description_he ?? '').trim();
  if (explicit) return explicit;
  const fallback = String(row.description_he ?? '').trim();
  const systemKey = String(row.system_key ?? '').trim();
  if (row.source_type === 'system' && systemKey && !isRenamedSystemDocument(row)) {
    const localized = standardSystemDescription(systemKey, lang);
    if (localized) return localized;
  }
  return fallback || null;
}

export function mergeClientDocumentListCatalogRows(input: {
  templates: ReadonlyArray<{ system_key: string; document_name_he: string; required?: boolean }>;
  persisted: readonly ClientDocumentListItemInput[];
  tabScope: 'annual_report' | 'capital_declaration';
  taxYear: number | null;
}): ClientDocumentListItemInput[] {
  return mergeRequiredCatalogRows({
    templates: input.templates,
    persisted: input.persisted,
    projectMissing: (systemKey) => {
      const template = input.templates.find((row) => row.system_key === systemKey);
      return {
        row_id: buildAnnualCatalogRowId({
          scope: input.tabScope,
          systemKey,
          taxYear: input.taxYear,
        }),
        source_type: 'system',
        system_key: systemKey,
        document_name_he: template?.document_name_he ?? systemKey,
        description_he: null,
        include_in_client_list: defaultIncludeInClientList({
          sourceType: 'system',
          tabScope: input.tabScope,
          required: template?.required,
        }),
        client_facing_name_he: null,
        client_facing_description_he: null,
      };
    },
  });
}

export function remapSelectedClientDocumentListRowIds(
  selectedRowIds: readonly string[],
  persisted: ReadonlyArray<{ row_id: string; system_key: string | null }>,
): string[] {
  const byId = new Set(persisted.map((row) => row.row_id).filter(Boolean));
  const byKey = new Map(
    persisted
      .filter((row) => row.system_key && row.row_id)
      .map((row) => [String(row.system_key), row.row_id] as const),
  );
  const out: string[] = [];
  for (const raw of selectedRowIds) {
    const id = String(raw ?? '').trim();
    if (!id) continue;
    if (byId.has(id)) {
      out.push(id);
      continue;
    }
    const catalog = parseAnnualCatalogRowId(id);
    const mapped = catalog?.systemKey ? byKey.get(catalog.systemKey) : null;
    if (mapped && byId.has(mapped)) out.push(mapped);
  }
  return [...new Set(out)];
}

export function projectClientDocumentListItems(
  rows: readonly ClientDocumentListItemInput[],
  lang: ClientDocumentListPdfLang = 'he',
): ClientFacingDocumentListItem[] {
  return rows.map((row) => ({
    row_id: row.row_id,
    internal_name: internalDocumentListName(row),
    client_facing_name: clientFacingDocumentListName(row, lang),
    client_facing_description: clientFacingDocumentListDescription(row, lang),
    include_in_client_list: Boolean(row.include_in_client_list),
    source_type: row.source_type,
  }));
}

export function selectedClientDocumentListItems(
  rows: readonly ClientFacingDocumentListItem[],
): ClientFacingDocumentListItem[] {
  return rows.filter((row) => row.include_in_client_list && row.client_facing_name);
}

/** PDF include flags only — never reorders, renames, or changes received/status. */
export function overlayClientListSelection(
  items: readonly ClientFacingDocumentListItem[],
  selectedRowIds: readonly string[],
): ClientFacingDocumentListItem[] {
  const selected = new Set(selectedRowIds.map((id) => String(id)));
  return items.map((item) => ({
    ...item,
    include_in_client_list: selected.has(item.row_id),
  }));
}

export function defaultIncludeInClientList(input: {
  sourceType: 'system' | 'custom';
  tabScope?: 'annual_report' | 'capital_declaration';
  required?: boolean | null;
}): boolean {
  if (input.sourceType === 'custom') return true;
  if (input.tabScope === 'capital_declaration') return Boolean(input.required);
  return false;
}

export function clientDocumentListPdfTitle(
  tabScope: 'annual_report' | 'capital_declaration',
  lang: ClientDocumentListPdfLang = 'he',
): string {
  if (lang === 'en') {
    return tabScope === 'capital_declaration'
      ? CAPITAL_CLIENT_DOCUMENT_LIST_PDF_TITLE_EN
      : ANNUAL_CLIENT_DOCUMENT_LIST_PDF_TITLE_EN;
  }
  return tabScope === 'capital_declaration'
    ? CAPITAL_CLIENT_DOCUMENT_LIST_PDF_TITLE_HE
    : ANNUAL_CLIENT_DOCUMENT_LIST_PDF_TITLE_HE;
}

export function buildClientDocumentListPdfSnapshot(input: {
  tabScope: 'annual_report' | 'capital_declaration';
  officeName: string;
  officePhone?: string | null;
  officeEmail?: string | null;
  clientName: string;
  periodLabel: string;
  generatedAt: string;
  items: readonly ClientFacingDocumentListItem[];
  lang?: ClientDocumentListPdfLang;
}): ClientDocumentListPdfSnapshot {
  const lang = input.lang === 'en' ? 'en' : 'he';
  return {
    version: 1,
    tab_scope: input.tabScope,
    lang,
    title: clientDocumentListPdfTitle(input.tabScope, lang),
    office_name: input.officeName,
    office_phone: String(input.officePhone ?? '').trim() || null,
    office_email: String(input.officeEmail ?? '').trim() || null,
    client_name: input.clientName,
    period_label: input.periodLabel,
    generated_at: input.generatedAt,
    items: selectedClientDocumentListItems(input.items).map((item) => ({
      client_facing_name: item.client_facing_name,
      client_facing_description: item.client_facing_description,
    })),
  };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function isSafeOfficeLogoDataUrl(raw: string): boolean {
  return /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/]+=*$/i.test(raw.replace(/\s/g, ''));
}

export function buildClientDocumentListPdfHtml(
  snapshot: ClientDocumentListPdfSnapshot,
  options?: { officeLogoDataUrl?: string | null },
): string {
  const lang: ClientDocumentListPdfLang = snapshot.lang === 'en' ? 'en' : 'he';
  const ltr = lang === 'en';
  const title = snapshot.title || clientDocumentListPdfTitle(snapshot.tab_scope, lang);
  const logoDataUrl = String(options?.officeLogoDataUrl ?? '').trim();
  const logoHtml =
    logoDataUrl && isSafeOfficeLogoDataUrl(logoDataUrl)
      ? `<div class="logo"><img src="${logoDataUrl}" alt=""/></div>`
      : '';
  const emptyItems = ltr ? 'No documents selected for the client list' : 'אין מסמכים שנבחרו לרשימת הלקוח';
  const itemsHtml = snapshot.items.length
    ? snapshot.items
        .map((item) => {
          const desc = item.client_facing_description
            ? `<div class="desc">${escapeHtml(item.client_facing_description)}</div>`
            : '';
          return `<li><div class="name">${escapeHtml(item.client_facing_name)}</div>${desc}</li>`;
        })
        .join('')
    : `<li>${emptyItems}</li>`;
  const officeName = String(snapshot.office_name ?? '').trim();
  const officePhone = String(snapshot.office_phone ?? '').trim();
  const officeEmail = String(snapshot.office_email ?? '').trim();
  const officePrefix = ltr ? 'Office: ' : 'משרד: ';
  const clientPrefix = ltr ? 'Client: ' : 'לקוח: ';
  const officeMeta = officeName ? `<p class="meta">${officePrefix}${escapeHtml(officeName)}</p>` : '';
  const signatureLines = [
    ltr ? 'Yours sincerely' : 'בכבוד רב',
    officeName,
    officePhone,
    officeEmail,
  ]
    .filter((line) => line.length > 0)
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join('');
  const dir = ltr ? 'ltr' : 'rtl';
  const textAlign = ltr ? 'left' : 'right';
  const listPad = ltr ? '0 0 0 22px' : '0 22px 0 0';
  return `<!DOCTYPE html>
<html lang="${lang}" dir="${dir}">
<head>
<meta charset="utf-8"/>
<title>${escapeHtml(title)}</title>
<style>
  @page { size: A4; margin: 18mm; }
  html, body { direction: ${dir}; text-align: ${textAlign}; }
  body {
    font-family: Arial, "Noto Sans Hebrew", "Segoe UI", sans-serif;
    color: #111111;
    margin: 0;
    padding: 8px 4px;
  }
  .logo { margin: 0 0 14px; }
  .logo img { max-width: 140px; max-height: 64px; object-fit: contain; }
  h1 { font-size: 20px; margin: 0 0 12px; }
  .meta { font-size: 14px; margin: 0 0 6px; }
  ol { padding: ${listPad}; margin: 18px 0 24px; }
  li { margin: 0 0 12px; }
  .name { font-size: 15px; font-weight: 700; }
  .desc { font-size: 13px; font-weight: 400; margin-top: 4px; }
  .signature {
    margin-top: 32px;
    text-align: ${textAlign};
    page-break-inside: avoid;
    break-inside: avoid;
  }
  .signature p { margin: 0 0 6px; font-size: 14px; }
</style>
</head>
<body>
  ${logoHtml}
  <h1>${escapeHtml(title)}</h1>
  ${officeMeta}
  <p class="meta">${clientPrefix}${escapeHtml(snapshot.client_name)}</p>
  <p class="meta">${escapeHtml(snapshot.period_label)}</p>
  <ol>${itemsHtml}</ol>
  <div class="signature">${signatureLines}</div>
</body>
</html>`;
}

export function clientDocumentListPdfContainsForbiddenClientContent(html: string): boolean {
  return (
    html.includes('internal_name') ||
    html.includes('system_key') ||
    html.includes('row_note') ||
    html.includes('status_label')
  );
}
