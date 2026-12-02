/**
 * Client CSV/Excel import/export. Backend authoritative: validation, duplicate detection, audit.
 * Tenant-safe: all operations scoped to organization_id from context.
 */

import crypto from 'node:crypto';
import { supabaseAdmin } from '../../db/client.js';
import { forbidden, badRequest } from '../../shared/errors.js';
import { writeAudit, AUDIT_ACTIONS } from '../../shared/audit-events.js';
import type { RequestContext } from '../../shared/context.js';
import { addTimelineEvent, TIMELINE_SOURCE, TIMELINE_EVENTS } from './timeline.service.js';
import { buildClientSearchText, upsertClientSearchIndex } from './search-index.service.js';
import { seedStandardClientDocumentFolders } from '../client-operations/client-documents-tab.service.js';
import { businessYmd } from '../../shared/business-time.js';
import { assertOfficeAdministration } from '../../shared/office-administration.js';
import {
  applyColumnMap,
  CLIENT_IMPORT_FIELDS,
  CLIENT_IMPORT_TEMPLATE_COLUMNS,
  clientImportExampleFilename,
  clientImportExampleModel,
  clientImportExampleRow,
  clientImportTemplateLocale,
  coalesceImportedValue,
  csvFromGrid,
  describeImportHeaders,
  detectColumnMap,
  fileDuplicateTaxIdIndices,
  importIssueSourceValue,
  israeliIdentifierDigits,
  mapImportedBusinessType,
  needsClientImportColumnMapping,
  parseCsvGrid,
  persistImportedTaxId,
  preserveIdentifierText,
  preserveImportedPhone,
  resolveClientImportColumnMap,
  taxIdDuplicateKey,
  templateHeaders,
  userProvidedClientImportMap,
  validateImportRow,
  type CanonicalClientImportBusinessType,
  type ClientImportColumnMap,
  type ClientImportField,
  type ClientImportHeaderRecognition,
  type ClientImportIssueCode,
  type ParsedImportGrid,
} from './client-import-mapping.pure.js';
import {
  importIssueProblemFields,
  importResultsReportGrid,
  summarizeImportRowResults,
  type ClientImportResultsSummary,
  type ClientImportRowDecision,
  type ClientImportRowResult,
} from './client-import-results.pure.js';
import {
  applyImportReviewDecisions,
  buildImportProblemRow,
  classifyClientImportRow,
  parseImportRowDecisions,
  serializeImportRowDecisions,
  staticBlockingReasons,
  type ImportMappedRowView,
  type ImportProblemRow,
} from './client-import-review.pure.js';
import { buildXlsxClientImportTemplate, buildXlsxGrid, parseXlsxFirstSheet } from './client-import-xlsx.pure.js';
import { resolvePersistedUiLanguage } from '../platform-localization/platform-localization.pure.js';
import { BUNDLED_UI_SOURCE_EN, BUNDLED_UI_SOURCE_HE } from '../platform-localization/bundled-ui-catalog.js';

const ENTITY_TYPE_CLIENT = 'client';
const MAX_FILE_BYTES = 2 * 1024 * 1024; // 2MB
const MAX_ROWS = 10_000;

export type CsvRow = Record<string, string>;

function assertOrg(ctx: RequestContext, orgId: string): void {
  if (ctx.organizationId !== orgId) throw forbidden('Organization context required');
}

function assertClientsWrite(ctx: RequestContext): void {
  const perms = ctx.membership?.permissions ?? [];
  if (!perms.includes('clients:write')) throw forbidden('Insufficient permission');
}

const BULK_EXPORT_MAX_IDS = 2000;

export type ImportFileInput = {
  csv?: string;
  filename?: string;
  file_base64?: string;
  column_map?: ClientImportColumnMap;
  row_decisions?: Array<{ excel_row: number; decision: 'include' | 'exclude' }>;
};

function fileKind(filename: string | undefined, csv: string | undefined): 'csv' | 'xlsx' {
  const name = String(filename ?? '').toLowerCase();
  if (name.endsWith('.xlsx')) return 'xlsx';
  if (name.endsWith('.csv') || csv) return 'csv';
  if (name) throw badRequest('Unsupported file format', 'UNSUPPORTED_FILE_FORMAT');
  return 'csv';
}

function decodeBase64File(fileBase64: string): Buffer {
  const buf = Buffer.from(fileBase64, 'base64');
  if (!buf.length) throw badRequest('Unsupported file format', 'UNSUPPORTED_FILE_FORMAT');
  if (buf.length > MAX_FILE_BYTES) throw badRequest('File too large', 'FILE_TOO_LARGE');
  return buf;
}

function parseImportGrid(input: ImportFileInput): ParsedImportGrid {
  const kind = fileKind(input.filename, input.csv);
  if (kind === 'xlsx') {
    if (!input.file_base64) throw badRequest('Unsupported file format', 'UNSUPPORTED_FILE_FORMAT');
    const buf = decodeBase64File(input.file_base64);
    try {
      return parseXlsxFirstSheet(buf);
    } catch {
      throw badRequest('Excel sheet structure is invalid', 'SHEET_STRUCTURE_INVALID');
    }
  }
  const csv = input.csv ?? (input.file_base64 ? decodeBase64File(input.file_base64).toString('utf8') : '');
  if (Buffer.byteLength(csv, 'utf8') > MAX_FILE_BYTES) throw badRequest('File too large', 'FILE_TOO_LARGE');
  return parseCsvGrid(csv);
}

/** Kept for existing CSV callers/tests: auto-mapped rows from a CSV string. */
export function parseCsv(csv: string): CsvRow[] {
  const grid = parseCsvGrid(csv);
  const detected = detectColumnMap(grid.headers);
  return applyColumnMap(grid.headers, grid.rows.slice(0, MAX_ROWS), detected.map);
}

type OrgDuplicateClient = {
  id: string;
  tax_id: string;
  display_name: string;
  email: string | null;
  phone: string | null;
};

async function findOrgDuplicateClients(orgId: string, rows: CsvRow[]): Promise<Map<string, OrgDuplicateClient>> {
  const lookup = new Set<string>();
  for (const row of rows) {
    const tax = preserveIdentifierText(row.tax_id ?? '');
    if (!tax) continue;
    lookup.add(tax);
    const digits = israeliIdentifierDigits(tax);
    if (digits) lookup.add(digits);
  }
  const matched = new Map<string, OrgDuplicateClient>();
  if (!lookup.size) return matched;
  const { data } = await supabaseAdmin
    .from('clients')
    .select('id, tax_id, display_name, email, phone')
    .eq('organization_id', orgId)
    .in('tax_id', [...lookup]);
  for (const row of (data ?? []) as OrgDuplicateClient[]) {
    matched.set(taxIdDuplicateKey(row.tax_id), row);
  }
  return matched;
}

async function findOrgDuplicateTaxIds(orgId: string, rows: CsvRow[]): Promise<Set<string>> {
  const matched = await findOrgDuplicateClients(orgId, rows);
  return new Set(matched.keys());
}

type ExistingImportedClient = {
  id: string;
  email: string | null;
  phone: string | null;
  website: string | null;
  country_code: string | null;
  city: string | null;
  address: string | null;
  postal_code: string | null;
};

async function findExistingClientByTaxId(orgId: string, taxId: string): Promise<ExistingImportedClient | null> {
  const tax = preserveIdentifierText(taxId);
  if (!tax) return null;
  const lookup = [tax];
  const digits = israeliIdentifierDigits(tax);
  if (digits && digits !== tax) lookup.push(digits);
  const { data } = await supabaseAdmin
    .from('clients')
    .select('id, email, phone, website, country_code, city, address, postal_code, tax_id')
    .eq('organization_id', orgId)
    .in('tax_id', lookup)
    .limit(1);
  const row = Array.isArray(data) ? data[0] : data;
  return (row as ExistingImportedClient | undefined) ?? null;
}

async function upsertImportedBusinessType(
  orgId: string,
  clientId: string,
  incoming: CanonicalClientImportBusinessType | null,
): Promise<boolean> {
  const { data: existing, error: readError } = await supabaseAdmin
    .from('client_operational_profiles')
    .select('business_type')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .maybeSingle();
  if (readError) throw readError;
  const prev = String((existing as { business_type?: string | null } | null)?.business_type ?? '').trim();
  const next = coalesceImportedValue(incoming ?? '', prev);
  if (!next || prev === next) return false;
  const now = new Date().toISOString();
  if (existing) {
    const { error } = await supabaseAdmin
      .from('client_operational_profiles')
      .update({ business_type: next, updated_at: now })
      .eq('organization_id', orgId)
      .eq('client_id', clientId);
    if (error) throw error;
    return true;
  }
  const { error } = await supabaseAdmin.from('client_operational_profiles').insert({
    organization_id: orgId,
    client_id: clientId,
    business_type: next,
    created_at: now,
    updated_at: now,
  });
  if (error) throw error;
  return true;
}

async function mergeImportedClientFields(
  orgId: string,
  existing: ExistingImportedClient,
  incoming: {
    email: string;
    phone: string;
    website: string;
    country_code: string | null;
    city: string;
    address: string;
    postal_code: string;
    business_type: CanonicalClientImportBusinessType | null;
  },
): Promise<boolean> {
  const email = coalesceImportedValue(incoming.email, existing.email);
  const phone = coalesceImportedValue(incoming.phone, existing.phone);
  const website = coalesceImportedValue(incoming.website, existing.website);
  const countryCode = coalesceImportedValue(incoming.country_code ?? '', existing.country_code);
  const city = coalesceImportedValue(incoming.city, existing.city);
  const address = coalesceImportedValue(incoming.address, existing.address);
  const postalCode = coalesceImportedValue(incoming.postal_code, existing.postal_code);
  const patch: Record<string, string | null> = {};
  if (email !== (existing.email ?? null)) patch.email = email;
  if (phone !== (existing.phone ?? null)) patch.phone = phone;
  if (website !== (existing.website ?? null)) patch.website = website;
  if (countryCode !== (existing.country_code ?? null)) patch.country_code = countryCode;
  if (city !== (existing.city ?? null)) patch.city = city;
  if (address !== (existing.address ?? null)) patch.address = address;
  if (postalCode !== (existing.postal_code ?? null)) patch.postal_code = postalCode;
  let changed = false;
  if (Object.keys(patch).length > 0) {
    const { error } = await supabaseAdmin.from('clients').update(patch).eq('organization_id', orgId).eq('id', existing.id);
    if (error) throw error;
    changed = true;
  }
  const typeChanged = await upsertImportedBusinessType(orgId, existing.id, incoming.business_type);
  if (changed) {
    const { data: client } = await supabaseAdmin
      .from('clients')
      .select('id, display_name, legal_name, tax_id, email, phone, website')
      .eq('organization_id', orgId)
      .eq('id', existing.id)
      .maybeSingle();
    if (client) await upsertClientSearchIndex(orgId, existing.id, buildClientSearchText(client));
  }
  return changed || typeChanged;
}

export interface PreviewRow {
  row_index: number;
  name: string;
  email: string;
  phone: string;
  business_type: string;
  company_name: string;
  tax_id: string;
  website: string;
  address: string;
  street: string;
  city: string;
  country: string;
  postal_code: string;
  notes: string;
  reason_code?: ClientImportIssueCode;
}

export interface ImportPreviewResult {
  valid_rows: PreviewRow[];
  duplicates: PreviewRow[];
  invalid_rows: {
    row_index: number;
    codes: ClientImportIssueCode[];
    name: string;
    tax_id: string;
    source_value?: string;
  }[];
  problem_rows: ImportProblemRow[];
  needs_column_mapping: boolean;
  headers: string[];
  suggested_map: ClientImportColumnMap;
  column_recognition: ClientImportHeaderRecognition;
  mapping_fields: Array<{ field: ClientImportField; required: boolean }>;
  data_row_count: number;
  new_count: number;
  duplicate_count: number;
  existing_skipped_count: number;
  file_duplicate_skipped_count: number;
  invalid_count: number;
  problem_count: number;
  review_ready: boolean;
  row_decisions: Array<{ excel_row: number; decision: 'include' | 'exclude' }>;
}

const MAPPING_FIELDS: ImportPreviewResult['mapping_fields'] = CLIENT_IMPORT_FIELDS.map((field) => ({
  field,
  required: field === 'name' || field === 'tax_id',
}));

function toPreviewRow(row: CsvRow, excelRow: number, reason_code?: ClientImportIssueCode): PreviewRow {
  const mappedType = mapImportedBusinessType(row.business_type ?? '');
  return {
    row_index: excelRow,
    name: preserveIdentifierText(row.name ?? ''),
    email: (row.email ?? '').trim(),
    phone: preserveImportedPhone(row.phone ?? ''),
    business_type: mappedType.ok ? (mappedType.canonical ?? '') : String(row.business_type ?? '').trim(),
    company_name: (row.company_name ?? '').trim(),
    tax_id: preserveIdentifierText(row.tax_id ?? ''),
    website: (row.website ?? '').trim(),
    address: (row.address ?? '').trim(),
    street: (row.street ?? '').trim(),
    city: (row.city ?? '').trim(),
    country: (row.country ?? '').trim(),
    postal_code: (row.postal_code ?? '').trim(),
    notes: (row.notes ?? '').trim(),
    reason_code,
  };
}

function mappedRowView(row: CsvRow, excelRow: number): ImportMappedRowView {
  const preview = toPreviewRow(row, excelRow);
  const originalType = String(row.business_type ?? '')
    .replace(/\u00a0/g, ' ')
    .trim();
  return {
    excel_row: excelRow,
    name: preview.name,
    tax_id: preview.tax_id,
    email: preview.email,
    phone: preview.phone,
    business_type: originalType || preview.business_type,
    source_values: {
      name: preview.name,
      tax_id: preview.tax_id,
      email: preview.email,
      phone: preview.phone,
      business_type: originalType || preview.business_type,
    },
  };
}

function classifyRows(
  rows: CsvRow[],
  orgClients: Map<string, OrgDuplicateClient>,
  fileDup: Set<number>,
  excelRows: number[],
) {
  const valid_rows: PreviewRow[] = [];
  const duplicates: PreviewRow[] = [];
  const invalid_rows: ImportPreviewResult['invalid_rows'] = [];
  const problem_rows: ImportProblemRow[] = [];
  let existing_skipped_count = 0;
  let file_duplicate_skipped_count = 0;
  rows.forEach((row, index) => {
    const excelRow = excelRows[index] ?? index + 2;
    const issues = validateImportRow(row);
    const preview = toPreviewRow(row, excelRow);
    const view = mappedRowView(row, excelRow);
    const taxKey = taxIdDuplicateKey(preview.tax_id);
    const orgMatch = preview.tax_id ? orgClients.get(taxKey) : undefined;
    const classified = classifyClientImportRow({
      issues,
      hasTaxId: Boolean(preview.tax_id),
      orgDuplicate: Boolean(orgMatch),
      fileDuplicate: fileDup.has(index),
    });
    if (classified.kind === 'new') {
      valid_rows.push(preview);
      return;
    }
    if (classified.kind === 'org_duplicate') {
      existing_skipped_count += 1;
      duplicates.push({ ...preview, reason_code: 'DUPLICATE_IN_ORGANIZATION' });
      return;
    }
    if (classified.kind === 'file_duplicate') {
      file_duplicate_skipped_count += 1;
      duplicates.push({ ...preview, reason_code: 'DUPLICATE_IN_FILE' });
      return;
    }
    invalid_rows.push({
      row_index: excelRow,
      codes: issues,
      name: preview.name,
      tax_id: preview.tax_id,
      source_value: importIssueSourceValue(row, issues),
    });
    problem_rows.push(buildImportProblemRow(view, classified.codes, []));
  });
  return {
    valid_rows,
    duplicates,
    invalid_rows,
    problem_rows,
    existing_skipped_count,
    file_duplicate_skipped_count,
  };
}

export async function previewImport(ctx: RequestContext, orgId: string, input: ImportFileInput | string): Promise<ImportPreviewResult> {
  assertOrg(ctx, orgId);
  assertClientsWrite(ctx);
  assertOfficeAdministration(ctx);

  const source: ImportFileInput = typeof input === 'string' ? { csv: input } : input;
  const grid = parseImportGrid(source);
  if (grid.rows.length > MAX_ROWS) throw badRequest('Too many rows', 'TOO_MANY_ROWS');
  const detected = detectColumnMap(grid.headers);
  const recognition = describeImportHeaders(grid.headers, grid.rows);
  const userMap = userProvidedClientImportMap(source.column_map) ? source.column_map ?? null : null;
  if (needsClientImportColumnMapping(grid.headers, grid.rows, userMap)) {
    return {
      valid_rows: [],
      duplicates: [],
      invalid_rows: [],
      problem_rows: [],
      needs_column_mapping: true,
      headers: grid.headers,
      suggested_map: detected.map,
      column_recognition: recognition,
      mapping_fields: MAPPING_FIELDS,
      data_row_count: 0,
      new_count: 0,
      duplicate_count: 0,
      existing_skipped_count: 0,
      file_duplicate_skipped_count: 0,
      invalid_count: 0,
      problem_count: 0,
      review_ready: true,
      row_decisions: [],
    };
  }
  const columnMap = resolveClientImportColumnMap(grid.headers, userMap);
  const rows = applyColumnMap(grid.headers, grid.rows, columnMap);
  const fileDup = fileDuplicateTaxIdIndices(rows);
  const orgClients = await findOrgDuplicateClients(orgId, rows);
  const classified = classifyRows(rows, orgClients, fileDup, grid.excel_rows);
  const decisions = parseImportRowDecisions(source.row_decisions);
  const reviewed = applyImportReviewDecisions(classified.problem_rows, decisions);
  const pending = reviewed.pending_problem_rows;
  return {
    valid_rows: classified.valid_rows,
    duplicates: classified.duplicates,
    invalid_rows: classified.invalid_rows.filter((row) => pending.some((problem) => problem.excel_row === row.row_index)),
    problem_rows: pending,
    needs_column_mapping: false,
    headers: grid.headers,
    suggested_map: columnMap,
    column_recognition: describeImportHeaders(grid.headers, grid.rows, columnMap),
    mapping_fields: MAPPING_FIELDS,
    data_row_count: rows.length,
    new_count: classified.valid_rows.length + reviewed.confirmed_count,
    duplicate_count: classified.existing_skipped_count + classified.file_duplicate_skipped_count,
    existing_skipped_count: classified.existing_skipped_count,
    file_duplicate_skipped_count: classified.file_duplicate_skipped_count,
    invalid_count: pending.length,
    problem_count: pending.length,
    review_ready: reviewed.review_ready,
    row_decisions: serializeImportRowDecisions(decisions),
  };
}

/** Named command: refresh import review from current decisions. Does not write clients. */
export async function reviewImport(ctx: RequestContext, orgId: string, input: ImportFileInput | string): Promise<ImportPreviewResult> {
  return previewImport(ctx, orgId, input);
}

export type ImportCommandResults = ClientImportResultsSummary & {
  report_xlsx_base64: string;
  report_filename: string;
};

export interface ImportResult {
  imported: number;
  skipped: number;
  errors: { row_index: number; code: ClientImportIssueCode; source_value?: string }[];
  import_results: ImportCommandResults;
  clients_list?: unknown;
}

function issueCopy(locale: 'he' | 'en', code: ClientImportIssueCode | undefined): string {
  if (!code) return '';
  const catalog = locale === 'he' ? BUNDLED_UI_SOURCE_HE : BUNDLED_UI_SOURCE_EN;
  return catalog[`clients.import.issues.${code}`] ?? code;
}

function buildImportResultsReport(locale: string, rows: ClientImportRowResult[]) {
  const lang = clientImportTemplateLocale(locale);
  const grid = importResultsReportGrid(lang, rows, (code) => issueCopy(lang, code));
  const bytes = buildXlsxGrid(grid.headers, grid.rows, {
    rtl: lang === 'he',
    columnWidths: [14, 28, 18, 16, 16, 42],
  });
  return {
    report_xlsx_base64: Buffer.from(bytes).toString('base64'),
    report_filename: lang === 'he' ? 'NodexPro_Clients_Import_Report_HE.xlsx' : 'NodexPro_Clients_Import_Report_EN.xlsx',
  };
}

function incomingImportFields(row: CsvRow) {
  const mappedType = mapImportedBusinessType(row.business_type ?? '');
  return {
    canonicalType: mappedType.ok ? mappedType.canonical : null,
    email: (row.email ?? '').trim(),
    phone: preserveImportedPhone(row.phone ?? ''),
    website: (row.website ?? '').trim(),
    countryCode: (row.country ?? '').trim().slice(0, 2) || null,
    city: (row.city ?? '').trim(),
    address: ((row.street ?? '').trim() || (row.address ?? '').trim()),
    postalCode: (row.postal_code ?? '').trim(),
  };
}

function resultRow(
  excel_row: number,
  name: string,
  tax_id: string,
  outcome: ClientImportRowResult['outcome'],
  decision: ClientImportRowDecision,
  codes: ClientImportIssueCode[] = [],
  source_value?: string,
): ClientImportRowResult {
  return {
    excel_row,
    name,
    tax_id,
    outcome,
    decision,
    reason_code: codes[0],
    problem_fields: importIssueProblemFields(codes),
    source_value,
  };
}

export async function executeImport(ctx: RequestContext, orgId: string, input: ImportFileInput | string): Promise<ImportResult> {
  assertOrg(ctx, orgId);
  assertClientsWrite(ctx);
  assertOfficeAdministration(ctx);

  const source: ImportFileInput = typeof input === 'string' ? { csv: input } : input;
  const preview = await previewImport(ctx, orgId, source);
  if (preview.needs_column_mapping) throw badRequest('Column mapping required', 'COLUMN_MAPPING_REQUIRED');

  const decisions = parseImportRowDecisions(source.row_decisions);
  if (!preview.review_ready) {
    throw badRequest('Import review required', 'IMPORT_REVIEW_INCOMPLETE');
  }

  const grid = parseImportGrid(source);
  const columnMap = resolveClientImportColumnMap(grid.headers, source.column_map);
  const rows = applyColumnMap(grid.headers, grid.rows, columnMap);
  const excelRows = grid.excel_rows.length === rows.length ? grid.excel_rows : rows.map((_, index) => index + 2);
  const orgTaxIds = await findOrgDuplicateTaxIds(orgId, rows);
  const results: ClientImportRowResult[] = [];
  const createdIds: string[] = [];
  const includedTaxKeys = new Set<string>();

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const excel_row = excelRows[i] ?? i + 2;
    const name = preserveIdentifierText(row.name ?? '');
    const taxId = preserveIdentifierText(row.tax_id ?? '');
    const chosen = decisions.get(excel_row);
    if (chosen === 'exclude') {
      results.push(resultRow(excel_row, name, taxId, 'skipped', 'exclude', ['SKIPPED_BY_USER']));
      continue;
    }

    const liveIssues = validateImportRow(row);
    const taxKey = taxIdDuplicateKey(taxId);
    const orgDuplicate = Boolean(taxId) && orgTaxIds.has(taxKey);
    const fileDuplicate = Boolean(taxId) && includedTaxKeys.has(taxKey);
    const classified = classifyClientImportRow({
      issues: liveIssues,
      hasTaxId: Boolean(taxId),
      orgDuplicate,
      fileDuplicate,
    });
    if (classified.kind === 'org_duplicate') {
      results.push(resultRow(excel_row, name, taxId, 'unchanged', 'auto', ['DUPLICATE_IN_ORGANIZATION']));
      continue;
    }
    if (classified.kind === 'file_duplicate') {
      results.push(resultRow(excel_row, name, taxId, 'unchanged', 'auto', ['DUPLICATE_IN_FILE']));
      continue;
    }
    const decision: ClientImportRowDecision = chosen ?? 'auto';
    if (liveIssues.includes('TAX_ID_MISSING') && chosen !== 'include') {
      results.push(resultRow(excel_row, name, taxId, 'rejected', decision, ['TAX_ID_MISSING']));
      continue;
    }
    const blocking = staticBlockingReasons(classified.codes);
    if (blocking.length) {
      results.push(
        resultRow(
          excel_row,
          name,
          taxId,
          'rejected',
          decision,
          classified.codes,
          importIssueSourceValue(row, classified.codes),
        ),
      );
      continue;
    }

    const incoming = incomingImportFields(row);
    try {
      const { data: client, error } = await supabaseAdmin
        .from('clients')
        .insert({
          organization_id: orgId,
          tax_id: persistImportedTaxId(taxId),
          display_name: name,
          legal_name: (row.company_name ?? '').trim() || null,
          email: incoming.email || null,
          phone: incoming.phone || null,
          website: incoming.website || null,
          country_code: incoming.countryCode,
          address: incoming.address || null,
          city: incoming.city || null,
          postal_code: incoming.postalCode || null,
          notes: (row.notes ?? '').trim() || null,
          status: 'active',
          lifecycle_state: 'lead',
          created_by: ctx.user.id,
          treatment_started_on: businessYmd(new Date()),
          business_opened_on: businessYmd(new Date()),
        })
        .select()
        .single();

      if (error || !client) {
        const duplicate = error?.code === '23505' || /duplicate|unique/i.test(error?.message ?? '');
        results.push(
          resultRow(
            excel_row,
            name,
            taxId,
            duplicate ? 'rejected' : 'failed',
            decision,
            [duplicate ? 'DUPLICATE_IN_ORGANIZATION' : 'SAVE_FAILED'],
          ),
        );
        continue;
      }

      const createdId = (client as { id: string }).id;
      createdIds.push(createdId);
      if (taxId) {
        includedTaxKeys.add(taxKey);
        orgTaxIds.add(taxKey);
      }
      try {
        await upsertImportedBusinessType(orgId, createdId, incoming.canonicalType);
        await upsertClientSearchIndex(orgId, createdId, buildClientSearchText(client));
        try {
          await seedStandardClientDocumentFolders(orgId, createdId);
        } catch {
          // Client row already persisted; folders can be healed by the idempotent backfill.
        }
        await addTimelineEvent({
          organizationId: orgId,
          entityType: ENTITY_TYPE_CLIENT,
          entityId: createdId,
          eventType: TIMELINE_EVENTS.CLIENT_CREATED,
          sourceType: TIMELINE_SOURCE.SYSTEM,
          sourceModule: 'shared',
          actorUserId: ctx.user.id,
          payload: { display_name: (client as { display_name: string }).display_name, source: 'import' },
        });
      } catch {
        // Client row already persisted; keep created so the row is not silently dropped.
      }
      results.push(resultRow(excel_row, name, taxId, 'created', decision, []));
    } catch {
      results.push(resultRow(excel_row, name, taxId, 'failed', decision, ['SAVE_FAILED']));
    }
  }

  let reconciliation_ok = true;
  if (createdIds.length > 0) {
    const { data: persisted, error: persistError } = await supabaseAdmin
      .from('clients')
      .select('id')
      .eq('organization_id', orgId)
      .in('id', createdIds);
    const found = new Set(((persisted ?? []) as Array<{ id: string }>).map((row) => row.id));
    if (persistError || found.size !== createdIds.length) reconciliation_ok = false;
  }

  const imported = results.filter((row) => row.outcome === 'created').length;

  const locale = resolvePersistedUiLanguage(ctx.user.uiLanguage);
  const summary = summarizeImportRowResults(results, {
    skipped_blank_count: grid.skipped_blank_count,
    header_excel_row: grid.header_excel_row,
    file_duplicate_count: preview.file_duplicate_skipped_count,
    reconciliation_ok,
  });
  const report = buildImportResultsReport(locale, results);
  const import_results: ImportCommandResults = { ...summary, ...report };
  const errors = results
    .filter((row) => row.outcome === 'rejected' || row.outcome === 'failed')
    .map((row) => ({
      row_index: row.excel_row,
      code: row.reason_code ?? 'GENERIC',
      source_value: row.source_value,
    }));
  const skipped = summary.skipped_count;
  const idempotencyKey = crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        orgId,
        tax_ids: preview.valid_rows.map((row) => row.tax_id),
        row_decisions: [...decisions.entries()].sort(([a], [b]) => a - b),
      }),
    )
    .digest('hex');

  await writeAudit({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    entityType: 'client',
    entityId: null,
    action: AUDIT_ACTIONS.CLIENTS_IMPORT,
    payload: {
      imported_count: summary.created_count,
      updated_count: summary.updated_count,
      unchanged_count: summary.unchanged_count,
      skipped_by_user_count: summary.skipped_count,
      rejected_count: summary.rejected_count,
      failed_count: summary.failed_count,
      data_row_count: summary.data_row_count,
      skipped_count: skipped,
      invalid_count: preview.invalid_count,
      problem_count: preview.problem_count,
      row_decisions: [...decisions.entries()].map(([excel_row, decision]) => ({ excel_row, decision })),
      total_rows: rows.length,
      completion: summary.completion,
      reconciliation_ok,
      idempotency_key: idempotencyKey,
      timestamp: new Date().toISOString(),
    },
  });

  const { listClients } = await import('./clients.service.js');
  const clients_list = await listClients(ctx, orgId, {
    view: 'all',
    limit: 20,
    offset: 0,
    locale,
  });
  return { imported, skipped, errors, import_results, clients_list };
}

export function buildClientImportExample(locale: string) {
  return clientImportExampleModel(locale);
}

export function buildImportTemplate(locale: string, format: 'csv' | 'xlsx'): { body: Buffer; contentType: string; filename: string } {
  const lang = clientImportTemplateLocale(locale);
  const headers = templateHeaders(lang);
  const row = clientImportExampleRow(lang);
  if (format === 'xlsx') {
    return {
      body: Buffer.from(
        buildXlsxClientImportTemplate(headers, row, {
          rtl: lang === 'he',
          columnWidths: CLIENT_IMPORT_TEMPLATE_COLUMNS.map((column) => column.width),
        }),
      ),
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      filename: clientImportExampleFilename(lang),
    };
  }
  return {
    body: Buffer.from(csvFromGrid(headers, [row]), 'utf8'),
    contentType: 'text/csv; charset=utf-8',
    filename: lang === 'he' ? 'NodexPro_Clients_Example_HE.csv' : 'NodexPro_Clients_Example_EN.csv',
  };
}

/**
 * Export clients for organization as CSV. Tenant-scoped.
 */
export async function exportClientsCsv(ctx: RequestContext, orgId: string): Promise<string> {
  assertOrg(ctx, orgId);
  assertClientsWrite(ctx);

  const {
    resolveOrganizationClientAccessScopeFromContext,
    filterAuthorizedClientIds,
  } = await import('../client-operations/organization-client-access.js');
  const accessScope = await resolveOrganizationClientAccessScopeFromContext(ctx);
  if (accessScope.authorized_client_ids && accessScope.authorized_client_ids.length === 0) {
    return 'name,email,phone,company_name,tax_id,address,city,country,notes\r\n';
  }

  let query = supabaseAdmin
    .from('clients')
    .select('id, display_name, email, phone, legal_name, tax_id, address, city, country_code, notes')
    .eq('organization_id', orgId)
    .eq('is_archived', false)
    .order('display_name');
  if (accessScope.authorized_client_ids) {
    const ids = filterAuthorizedClientIds(accessScope, accessScope.authorized_client_ids);
    if (ids.length === 0) {
      return 'name,email,phone,company_name,tax_id,address,city,country,notes\r\n';
    }
    query = query.in('id', ids);
  }

  const { data: clients } = await query;

  const rows = (clients ?? []) as Array<{
    display_name: string;
    email: string | null;
    phone: string | null;
    legal_name: string | null;
    tax_id: string;
    address: string | null;
    city: string | null;
    country_code: string | null;
    notes: string | null;
  }>;

  const header = 'name,email,phone,company_name,tax_id,address,city,country,notes';
  const escape = (v: string | null | undefined): string => {
    if (v == null) return '';
    const s = String(v);
    if (s.includes(',') || s.includes('"') || s.includes('\n')) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const lines = [
    header,
    ...rows.map((r) =>
      [
        escape(r.display_name),
        escape(r.email),
        escape(r.phone),
        escape(r.legal_name),
        escape(r.tax_id),
        escape(r.address),
        escape(r.city),
        escape(r.country_code),
        escape(r.notes),
      ].join(',')
    ),
  ];
  return lines.join('\r\n');
}

/**
 * Export selected clients as CSV by id. Tenant-scoped; only clients in org are exported.
 */
export async function exportSelectedClientsCsv(
  ctx: RequestContext,
  orgId: string,
  clientIds: string[]
): Promise<string> {
  assertOrg(ctx, orgId);
  assertClientsWrite(ctx);

  const idsRaw = clientIds.filter((id) => typeof id === 'string' && id.trim().length > 0).slice(0, BULK_EXPORT_MAX_IDS);
  if (idsRaw.length === 0) {
    const header = 'name,email,phone,company_name,tax_id,address,city,country,notes';
    return header + '\r\n';
  }

  const {
    resolveOrganizationClientAccessScopeFromContext,
    filterAuthorizedClientIds,
  } = await import('../client-operations/organization-client-access.js');
  const accessScope = await resolveOrganizationClientAccessScopeFromContext(ctx);
  const ids = filterAuthorizedClientIds(accessScope, idsRaw);
  if (ids.length === 0) {
    const header = 'name,email,phone,company_name,tax_id,address,city,country,notes';
    return header + '\r\n';
  }

  const { data: clients } = await supabaseAdmin
    .from('clients')
    .select('display_name, email, phone, legal_name, tax_id, address, city, country_code, notes')
    .eq('organization_id', orgId)
    .in('id', ids)
    .order('display_name');

  const rows = (clients ?? []) as Array<{
    display_name: string;
    email: string | null;
    phone: string | null;
    legal_name: string | null;
    tax_id: string;
    address: string | null;
    city: string | null;
    country_code: string | null;
    notes: string | null;
  }>;

  const header = 'name,email,phone,company_name,tax_id,address,city,country,notes';
  const escape = (v: string | null | undefined): string => {
    if (v == null) return '';
    const s = String(v);
    if (s.includes(',') || s.includes('"') || s.includes('\n')) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const lines = [
    header,
    ...rows.map((r) =>
      [
        escape(r.display_name),
        escape(r.email),
        escape(r.phone),
        escape(r.legal_name),
        escape(r.tax_id),
        escape(r.address),
        escape(r.city),
        escape(r.country_code),
        escape(r.notes),
      ].join(',')
    ),
  ];
  return lines.join('\r\n');
}
