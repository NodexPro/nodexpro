import { supabaseAdmin } from '../../db/client.js';
import { forbidden, badRequest, conflict } from '../../shared/errors.js';
import { writeAudit, AUDIT_ACTIONS } from '../../shared/audit-events.js';
import type { RequestContext } from '../../shared/context.js';
import { addTimelineEvent, TIMELINE_SOURCE, TIMELINE_EVENTS } from './timeline.service.js';
import { buildClientSearchText, upsertClientSearchIndex, refreshClientSearchIndexWithContacts, searchClients as searchClientsByIds } from './search-index.service.js';
import {
  assertCanAccessClientFromContext,
  filterAuthorizedClientIds,
  resolveOrganizationClientAccessScopeFromContext,
} from '../client-operations/organization-client-access.js';
import { assertOfficeAdministration } from '../../shared/office-administration.js';
import {
  coreClientsBusinessTypeOptions,
  formatCoreClientsListBusinessTypeDisplay,
  parseClientsListLocale,
  type ClientsListLocale,
} from './clients-list-presentation.pure.js';
import { mapImportedBusinessType } from './client-import-mapping.pure.js';
import { seedStandardClientDocumentFolders } from '../client-operations/client-documents-tab.service.js';
import { businessYmd, parseIsoDateOnly } from '../../shared/business-time.js';

const ENTITY_TYPE_CLIENT = 'client';
const ALLOWED_CLIENT_TYPES = new Set([
  'business_customer',
  'individual_customer',
  'supplier',
  'partner',
  'other',
]);

function assertOrg(ctx: RequestContext, orgId: string): void {
  if (ctx.organizationId !== orgId) throw forbidden('Organization context required');
}

function assertPermission(ctx: RequestContext, permission: string): void {
  const perms = ctx.membership?.permissions ?? [];
  if (!perms.includes(permission)) throw forbidden('Insufficient permission');
}

function assertClientsRead(ctx: RequestContext): void {
  assertPermission(ctx, 'clients:read');
}

function assertClientsWrite(ctx: RequestContext): void {
  assertPermission(ctx, 'clients:write');
}

function assertClientsViewSensitive(ctx: RequestContext): void {
  assertPermission(ctx, 'clients:view_sensitive');
}

function assertClientsArchive(ctx: RequestContext): void {
  assertPermission(ctx, 'clients:archive');
}

const CLIENT_EMAIL_FORMAT = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Client must have at least one contact method: phone OR email. */
function assertContactMethod(phone: string | null | undefined, email: string | null | undefined): void {
  const p = (phone ?? '').trim();
  const e = (email ?? '').trim();
  if (!p && !e) throw badRequest('Client must have at least one contact method: phone or email.');
}

function assertEmailFormat(email: string | null): void {
  if (email && !CLIENT_EMAIL_FORMAT.test(email)) throw badRequest('Invalid email');
}

const ALLOWED_SORT_FIELDS = new Set(['display_name', 'created_at', 'updated_at', 'status']);
const DEFAULT_SORT_BY = 'display_name';
const DEFAULT_SORT_DIR = 'asc' as const;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

/** Predefined list views. Backend maps these to query filters. */
export const CLIENT_LIST_VIEWS = [
  'all',
  'active',
  'inactive',
  'archived',
  'business_customer',
  'individual_customer',
  'supplier',
  'partner',
  'other',
  'recently_updated',
  'missing_tax_id',
  'duplicate_candidates',
] as const;
export type ClientListView = (typeof CLIENT_LIST_VIEWS)[number];

export interface ListClientsOptions {
  view?: string;
  search?: string;
  includeArchived?: boolean;
  sort_by?: string;
  sort_dir?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
  locale?: string;
}

export type ClientsListItem = {
  id: string;
  tax_id?: string;
  client_type: string;
  display_name: string;
  legal_name: string | null;
  status: string;
  lifecycle_state: string;
  is_archived: boolean;
  created_at: string;
  updated_at?: string;
  email: string | null;
  phone: string | null;
  website: string | null;
  country_code: string | null;
  city: string | null;
  street: string | null;
  postal_code: string | null;
  /** Canonical operational-profile token (Hebrew legal value), or null when unset. */
  business_type: string | null;
  /** Ready-to-render legal business type from client_operational_profiles (active UI locale). */
  business_type_display: string;
  /** Hebrew display kept for existing HE consumers. */
  business_type_display_he: string;
};

export interface ListClientsResult {
  items: ClientsListItem[];
  total: number;
  limit: number;
  offset: number;
  has_more: boolean;
  business_type_options: Array<{ value: string; label: string }>;
}

function emptyClientsList(limit: number, offset: number, locale: ClientsListLocale): ListClientsResult {
  return {
    items: [],
    total: 0,
    limit,
    offset,
    has_more: false,
    business_type_options: coreClientsBusinessTypeOptions(locale),
  };
}

function presentClientListItem(
  row: {
    id: string;
    tax_id?: string;
    client_type: string;
    display_name: string;
    legal_name: string | null;
    status: string;
    lifecycle_state: string;
    is_archived: boolean;
    created_at: string;
    updated_at?: string;
    email: string | null;
    phone: string | null;
    website: string | null;
    country_code: string | null;
    city: string | null;
    address: string | null;
    postal_code: string | null;
  },
  storedType: string | null | undefined,
  locale: ClientsListLocale,
): ClientsListItem {
  const { address, ...rest } = row;
  return {
    ...rest,
    street: address ?? null,
    business_type: storedType ?? null,
    business_type_display: formatCoreClientsListBusinessTypeDisplay(storedType, locale),
    business_type_display_he: formatCoreClientsListBusinessTypeDisplay(storedType, 'he'),
  };
}

export async function listClients(
  ctx: RequestContext,
  orgId: string,
  options: ListClientsOptions = {}
): Promise<ListClientsResult> {
  assertOrg(ctx, orgId);
  assertClientsRead(ctx);
  assertOfficeAdministration(ctx);

  const accessScope = await resolveOrganizationClientAccessScopeFromContext(ctx);
  const locale = parseClientsListLocale(options.locale);
  if (accessScope.authorized_client_ids && accessScope.authorized_client_ids.length === 0) {
    const limit = Math.min(Math.max(1, Math.floor(Number(options.limit) || DEFAULT_LIMIT)), MAX_LIMIT);
    const offset = Math.max(0, Math.floor(Number(options.offset) || 0));
    return emptyClientsList(limit, offset, locale);
  }

  const view: ClientListView =
    typeof options.view === 'string' && (CLIENT_LIST_VIEWS as readonly string[]).includes(options.view)
      ? (options.view as ClientListView)
      : 'all';
  const searchQ = typeof options.search === 'string' ? options.search.trim() : '';
  const includeArchivedByView = view === 'all' || view === 'archived';
  const includeArchived =
    accessScope.kind === 'MEMBER_ALL'
      ? false
      : options.includeArchived === true || includeArchivedByView;

  let sortBy = ALLOWED_SORT_FIELDS.has(options.sort_by ?? '') ? options.sort_by! : DEFAULT_SORT_BY;
  const sortDir = options.sort_dir === 'desc' ? 'desc' : 'asc';
  const limit = Math.min(Math.max(1, Math.floor(Number(options.limit) || DEFAULT_LIMIT)), MAX_LIMIT);
  const offset = Math.max(0, Math.floor(Number(options.offset) || 0));
  if (accessScope.kind === 'MEMBER_ALL' && view === 'archived') {
    return emptyClientsList(limit, offset, locale);
  }

  if (view === 'recently_updated') {
    sortBy = 'updated_at';
  }

  const selectCols = 'id, tax_id, client_type, display_name, legal_name, status, lifecycle_state, is_archived, created_at, updated_at, email, phone, website, country_code, city, address, postal_code';

  let clientIdsFilter: string[] | null = null;
  if (searchQ) {
    const searchResults = await searchClientsByIds(orgId, searchQ, { includeArchived });
    clientIdsFilter = filterAuthorizedClientIds(
      accessScope,
      searchResults.map((r) => r.entityId),
    );
    if (clientIdsFilter.length === 0) {
      return emptyClientsList(limit, offset, locale);
    }
  } else if (accessScope.authorized_client_ids) {
    clientIdsFilter = [...accessScope.authorized_client_ids];
  }

  let countQ = supabaseAdmin
    .from('clients')
    .select('id', { count: 'exact', head: true })
    .eq('organization_id', orgId);

  if (!includeArchived && (view as string) !== 'archived') {
    countQ = countQ.eq('is_archived', false);
  }
  if ((view as string) === 'archived') {
    countQ = countQ.eq('is_archived', true);
  }
  if (view === 'active') {
    countQ = countQ.eq('status', 'active');
  }
  if (view === 'inactive') {
    countQ = countQ.eq('status', 'inactive');
  }
  if (ALLOWED_CLIENT_TYPES.has(view)) {
    countQ = countQ.eq('client_type', view);
  }
  if (view === 'missing_tax_id') {
    countQ = countQ.or('tax_id.is.null,tax_id.eq.');
  }

  let duplicateTaxIds: string[] = [];
  if (view === 'duplicate_candidates') {
    let dupQuery = supabaseAdmin
      .from('clients')
      .select('tax_id')
      .eq('organization_id', orgId)
      .not('tax_id', 'is', null)
      .neq('tax_id', '');
    if (accessScope.kind === 'MEMBER_ALL') dupQuery = dupQuery.eq('is_archived', false);
    if (accessScope.authorized_client_ids) dupQuery = dupQuery.in('id', accessScope.authorized_client_ids);
    const { data: dupTaxIds } = await dupQuery;
    const taxIdCounts = (dupTaxIds ?? []).reduce((acc: Record<string, number>, r: { tax_id: string }) => {
      acc[r.tax_id] = (acc[r.tax_id] ?? 0) + 1;
      return acc;
    }, {});
    duplicateTaxIds = Object.keys(taxIdCounts).filter((t) => taxIdCounts[t] > 1);
    if (duplicateTaxIds.length === 0) {
      countQ = countQ.eq('id', 'never-match');
    } else {
      countQ = countQ.in('tax_id', duplicateTaxIds);
    }
  }
  if (clientIdsFilter) {
    countQ = countQ.in('id', clientIdsFilter);
  }

  const { count: total } = await countQ;
  const totalCount = total ?? 0;

  let q = supabaseAdmin
    .from('clients')
    .select(selectCols)
    .eq('organization_id', orgId)
    .order(sortBy, { ascending: sortDir === 'asc' })
    .range(offset, offset + limit - 1);

  if (!includeArchived && (view as string) !== 'archived') {
    q = q.eq('is_archived', false);
  }
  if ((view as string) === 'archived') {
    q = q.eq('is_archived', true);
  }
  if (view === 'active') {
    q = q.eq('status', 'active');
  }
  if (view === 'inactive') {
    q = q.eq('status', 'inactive');
  }
  if (ALLOWED_CLIENT_TYPES.has(view)) {
    q = q.eq('client_type', view);
  }
  if (view === 'missing_tax_id') {
    q = q.or('tax_id.is.null,tax_id.eq.');
  }
  if (view === 'duplicate_candidates') {
    if (duplicateTaxIds.length === 0) {
      q = q.eq('id', 'never-match');
    } else {
      q = q.in('tax_id', duplicateTaxIds);
    }
  }
  if (clientIdsFilter) {
    q = q.in('id', clientIdsFilter);
  }

  const { data } = await q;
  const rows = (Array.isArray(data) ? data : []) as {
    id: string;
    tax_id?: string;
    client_type: string;
    display_name: string;
    legal_name: string | null;
    status: string;
    lifecycle_state: string;
    is_archived: boolean;
    created_at: string;
    updated_at?: string;
    email: string | null;
    phone: string | null;
    website: string | null;
    country_code: string | null;
    city: string | null;
    address: string | null;
    postal_code: string | null;
  }[];

  const typeByClientId = new Map<string, string | null>();
  if (rows.length > 0) {
    const { data: profiles, error: profileErr } = await supabaseAdmin
      .from('client_operational_profiles')
      .select('client_id, business_type')
      .eq('organization_id', orgId)
      .in(
        'client_id',
        rows.map((r) => r.id)
      );
    if (profileErr) throw profileErr;
    for (const p of (profiles ?? []) as Array<{ client_id: string; business_type: string | null }>) {
      typeByClientId.set(p.client_id, p.business_type);
    }
  }

  const items = rows.map((row) => presentClientListItem(row, typeByClientId.get(row.id), locale));

  return {
    items,
    total: totalCount,
    limit,
    offset,
    has_more: offset + items.length < totalCount,
    business_type_options: coreClientsBusinessTypeOptions(locale),
  };
}

export async function getClientById(ctx: RequestContext, orgId: string, clientId: string, _options?: { includeSensitive?: boolean }) {
  assertOrg(ctx, orgId);
  assertClientsRead(ctx);
  await assertCanAccessClientFromContext(ctx, clientId);

  const { data: client, error } = await supabaseAdmin
    .from('clients')
    .select('*')
    .eq('id', clientId)
    .eq('organization_id', orgId)
    .single();

  if (error || !client) throw forbidden('Client not found');

  const out = { ...client } as Record<string, unknown>;

  await writeAudit({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    entityType: 'client',
    entityId: clientId,
    action: AUDIT_ACTIONS.CLIENT_VIEWED,
    payload: {},
  });

  return out;
}

/** Normalize contact fields from request body: accept string (trimmed) or null; reject other types. */
function normalizeContactValue(v: unknown): string | null {
  if (v == null) return null;
  if (typeof v === 'string') {
    const s = v.trim();
    return s === '' ? null : s;
  }
  return null;
}

function resolveCreateClientDate(value: unknown, fallbackYmd: string, field: string): string {
  if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) {
    return fallbackYmd;
  }
  const parsed = parseIsoDateOnly(value);
  if (!parsed) throw badRequest(`Invalid ${field}`);
  return parsed;
}

export async function createClient(
  ctx: RequestContext,
  orgId: string,
  body: {
    tax_id?: string;
    client_type?: string;
    display_name?: string;
    legal_name?: string | null;
    external_code?: string | null;
    country_code?: string | null;
    email?: string | null;
    phone?: string | null;
    website?: string | null;
    city?: string | null;
    street?: string | null;
    postal_code?: string | null;
    treatment_started_on?: string | null;
    business_opened_on?: string | null;
  }
) {
  assertOrg(ctx, orgId);
  assertClientsWrite(ctx);
  assertOfficeAdministration(ctx);

  const taxId = String(body.tax_id ?? '').trim();
  if (!taxId) throw badRequest('tax_id is required');

  const clientType = String(body.client_type ?? '').trim();
  if (!ALLOWED_CLIENT_TYPES.has(clientType)) {
    throw badRequest('Invalid client_type');
  }

  const displayName = String(body.display_name ?? '').trim();
  if (!displayName) throw badRequest('display_name is required');

  const phone = normalizeContactValue(body.phone);
  const email = normalizeContactValue(body.email);
  assertContactMethod(phone, email);
  assertEmailFormat(email);

  const { data: existing } = await supabaseAdmin
    .from('clients')
    .select('id')
    .eq('organization_id', orgId)
    .eq('tax_id', taxId)
    .maybeSingle();
  if (existing) throw conflict('A client with this tax ID (HP) already exists in this organization');

  const todayYmd = businessYmd(new Date());
  const treatmentStartedOn = resolveCreateClientDate(body.treatment_started_on, todayYmd, 'treatment_started_on');
  const businessOpenedOn = resolveCreateClientDate(body.business_opened_on, todayYmd, 'business_opened_on');

  const insertPayload = {
    organization_id: orgId,
    tax_id: taxId,
    client_type: clientType,
    display_name: displayName,
    legal_name: body.legal_name != null && typeof body.legal_name === 'string' ? body.legal_name.trim() || null : null,
    external_code: body.external_code != null && typeof body.external_code === 'string' ? body.external_code.trim() || null : null,
    country_code: body.country_code != null && typeof body.country_code === 'string' ? body.country_code.slice(0, 2).trim() || null : null,
    email,
    phone,
    website: normalizeContactValue(body.website),
    address: body.street != null && typeof body.street === 'string' ? body.street.trim() || null : null,
    city: body.city != null && typeof body.city === 'string' ? body.city.trim() || null : null,
    postal_code: body.postal_code != null && typeof body.postal_code === 'string' ? body.postal_code.trim() || null : null,
    status: 'active',
    lifecycle_state: 'lead',
    created_by: ctx.user.id,
    treatment_started_on: treatmentStartedOn,
    business_opened_on: businessOpenedOn,
  };

  const { data: client, error } = await supabaseAdmin
    .from('clients')
    .insert(insertPayload)
    .select()
    .single();

  if (error || !client) throw new Error('Failed to create client');
  const canonicalId = String((client as { id?: unknown }).id ?? '').trim();
  if (!canonicalId) throw new Error('Failed to create client');
  const created = { ...client, id: canonicalId };

  await upsertClientSearchIndex(orgId, canonicalId, buildClientSearchText(created));
  await addTimelineEvent({
    organizationId: orgId,
    entityType: ENTITY_TYPE_CLIENT,
    entityId: canonicalId,
    eventType: TIMELINE_EVENTS.CLIENT_CREATED,
    sourceType: TIMELINE_SOURCE.SYSTEM,
    sourceModule: 'shared',
    actorUserId: ctx.user.id,
    payload: { display_name: created.display_name },
  });
  await writeAudit({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    entityType: 'client',
    entityId: canonicalId,
    action: AUDIT_ACTIONS.CLIENT_CREATED,
    payload: { display_name: created.display_name, tax_id_masked: '***' },
  });

  try {
    await seedStandardClientDocumentFolders(orgId, canonicalId);
  } catch (err) {
    console.error('[clients] standard document folder seed failed', canonicalId, err);
  }

  return created;
}

export async function updateClient(
  ctx: RequestContext,
  orgId: string,
  clientId: string,
  body: Partial<{
    tax_id: string;
    client_type: string;
    display_name: string;
    legal_name: string | null;
    external_code: string | null;
    country_code: string | null;
    email: string | null;
    phone: string | null;
    website: string | null;
    city: string | null;
    street: string | null;
    postal_code: string | null;
    status: string;
    lifecycle_state: string;
    owner_user_id: string | null;
  }>
) {
  assertOrg(ctx, orgId);
  assertClientsWrite(ctx);
  await assertCanAccessClientFromContext(ctx, clientId);

  const { data: existing } = await supabaseAdmin
    .from('clients')
    .select('id, tax_id, display_name, legal_name, external_code, email, phone, address, city, postal_code, website')
    .eq('id', clientId)
    .eq('organization_id', orgId)
    .single();
  if (!existing) throw forbidden('Client not found');

  const email = body.email !== undefined ? normalizeContactValue(body.email) : (existing.email ?? null);
  const phone = body.phone !== undefined ? normalizeContactValue(body.phone) : (existing.phone ?? null);
  assertContactMethod(phone, email);
  assertEmailFormat(email);

  if (body.tax_id != null && body.tax_id !== existing.tax_id) {
    const taxId = String(body.tax_id).trim();
    const { data: dup } = await supabaseAdmin
      .from('clients')
      .select('id')
      .eq('organization_id', orgId)
      .eq('tax_id', taxId)
      .maybeSingle();
    if (dup) throw conflict('A client with this tax ID (HP) already exists');
    await writeAudit({
      organizationId: orgId,
      actorUserId: ctx.user.id,
      entityType: 'client',
      entityId: clientId,
      action: AUDIT_ACTIONS.CLIENT_TAX_ID_CHANGED,
      payload: { previous_tax_id_masked: '***' },
    });
  }

  if (body.client_type != null && !ALLOWED_CLIENT_TYPES.has(String(body.client_type))) {
    throw badRequest('Invalid client_type');
  }

  const updatePayload: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (body.tax_id !== undefined) updatePayload.tax_id = String(body.tax_id).trim();
  if (body.client_type !== undefined) updatePayload.client_type = body.client_type;
  if (body.display_name !== undefined) updatePayload.display_name = body.display_name.trim();
  if (body.legal_name !== undefined) updatePayload.legal_name = body.legal_name?.trim() ?? null;
  if (body.external_code !== undefined) updatePayload.external_code = body.external_code?.trim() ?? null;
  if (body.country_code !== undefined) updatePayload.country_code = body.country_code != null && typeof body.country_code === 'string' ? body.country_code.slice(0, 2).trim() || null : null;
  if (body.email !== undefined) updatePayload.email = normalizeContactValue(body.email);
  if (body.phone !== undefined) updatePayload.phone = normalizeContactValue(body.phone);
  if (body.website !== undefined) updatePayload.website = normalizeContactValue(body.website);
  if (body.city !== undefined) updatePayload.city = body.city?.trim() ?? null;
  if (body.street !== undefined) updatePayload.address = body.street?.trim() ?? null;
  if (body.postal_code !== undefined) updatePayload.postal_code = body.postal_code?.trim() ?? null;
  if (body.status !== undefined) updatePayload.status = body.status;
  if (body.lifecycle_state !== undefined) updatePayload.lifecycle_state = body.lifecycle_state;
  if (body.owner_user_id !== undefined) updatePayload.owner_user_id = body.owner_user_id;

  const { data: client, error } = await supabaseAdmin
    .from('clients')
    .update(updatePayload)
    .eq('id', clientId)
    .eq('organization_id', orgId)
    .select()
    .single();

  if (error || !client) throw new Error('Failed to update client');

  await upsertClientSearchIndex(orgId, clientId, buildClientSearchText(client));
  await addTimelineEvent({
    organizationId: orgId,
    entityType: ENTITY_TYPE_CLIENT,
    entityId: clientId,
    eventType: TIMELINE_EVENTS.CLIENT_UPDATED,
    sourceType: TIMELINE_SOURCE.SYSTEM,
    sourceModule: 'shared',
    actorUserId: ctx.user.id,
    payload: { display_name: client.display_name },
  });
  await writeAudit({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    entityType: 'client',
    entityId: clientId,
    action: AUDIT_ACTIONS.CLIENT_UPDATED,
    payload: {},
  });

  return client;
}

/** Persist office-editor business type onto the org-scoped operational profile. Empty clears. */
export async function upsertClientListBusinessType(
  ctx: RequestContext,
  orgId: string,
  clientId: string,
  incoming: string | null,
): Promise<void> {
  assertOrg(ctx, orgId);
  assertClientsWrite(ctx);
  await assertCanAccessClientFromContext(ctx, clientId);

  const mapped = mapImportedBusinessType(incoming ?? '');
  if (!mapped.ok) throw badRequest('Invalid business_type');
  const next = mapped.canonical;

  const { data: existing } = await supabaseAdmin
    .from('client_operational_profiles')
    .select('business_type')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .maybeSingle();

  const prev = String((existing as { business_type?: string | null } | null)?.business_type ?? '').trim() || null;
  if (prev === next) return;

  const now = new Date().toISOString();
  if (existing) {
    const { error } = await supabaseAdmin
      .from('client_operational_profiles')
      .update({ business_type: next, updated_at: now })
      .eq('organization_id', orgId)
      .eq('client_id', clientId);
    if (error) throw new Error('Failed to update client business type');
    return;
  }
  if (!next) return;
  const { error } = await supabaseAdmin.from('client_operational_profiles').insert({
    organization_id: orgId,
    client_id: clientId,
    business_type: next,
    created_at: now,
    updated_at: now,
  });
  if (error) throw new Error('Failed to update client business type');
}

export async function archiveClient(ctx: RequestContext, orgId: string, clientId: string) {
  assertOrg(ctx, orgId);
  assertClientsArchive(ctx);
  assertOfficeAdministration(ctx);
  await assertCanAccessClientFromContext(ctx, clientId);

  const { data: client, error } = await supabaseAdmin
    .from('clients')
    .update({
      is_archived: true,
      archived_at: new Date().toISOString(),
      archived_by: ctx.user.id,
      updated_at: new Date().toISOString(),
    })
    .eq('id', clientId)
    .eq('organization_id', orgId)
    .select()
    .single();

  if (error || !client) throw forbidden('Client not found');

  await addTimelineEvent({
    organizationId: orgId,
    entityType: ENTITY_TYPE_CLIENT,
    entityId: clientId,
    eventType: TIMELINE_EVENTS.CLIENT_ARCHIVED,
    sourceType: TIMELINE_SOURCE.SYSTEM,
    actorUserId: ctx.user.id,
  });
  await writeAudit({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    entityType: 'client',
    entityId: clientId,
    action: AUDIT_ACTIONS.CLIENT_ARCHIVED,
    payload: {},
  });

  return client;
}

export async function restoreClient(ctx: RequestContext, orgId: string, clientId: string) {
  assertOrg(ctx, orgId);
  assertClientsArchive(ctx);
  assertOfficeAdministration(ctx);
  await assertCanAccessClientFromContext(ctx, clientId);

  const { data: client, error } = await supabaseAdmin
    .from('clients')
    .update({
      is_archived: false,
      archived_at: null,
      archived_by: null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', clientId)
    .eq('organization_id', orgId)
    .select()
    .single();

  if (error || !client) throw forbidden('Client not found');

  await upsertClientSearchIndex(orgId, clientId, buildClientSearchText(client));
  await addTimelineEvent({
    organizationId: orgId,
    entityType: ENTITY_TYPE_CLIENT,
    entityId: clientId,
    eventType: TIMELINE_EVENTS.CLIENT_RESTORED,
    sourceType: TIMELINE_SOURCE.SYSTEM,
    actorUserId: ctx.user.id,
  });
  await writeAudit({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    entityType: 'client',
    entityId: clientId,
    action: AUDIT_ACTIONS.CLIENT_RESTORED,
    payload: {},
  });

  return client;
}

const BULK_MAX_IDS = 500;

function parseBulkClientIds(body: unknown): string[] {
  const arr = Array.isArray((body as { clientIds?: unknown })?.clientIds)
    ? (body as { clientIds: unknown[] }).clientIds
    : [];
  return arr
    .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
    .slice(0, BULK_MAX_IDS);
}

/** Ensure all client ids belong to org AND are within the actor's client access scope. */
async function resolveBulkClientsInOrg(
  ctx: RequestContext,
  orgId: string,
  clientIds: string[],
): Promise<string[]> {
  if (clientIds.length === 0) return [];
  const accessScope = await resolveOrganizationClientAccessScopeFromContext(ctx);
  const scopedIds = filterAuthorizedClientIds(accessScope, clientIds);
  if (scopedIds.length === 0) return [];
  const { data } = await supabaseAdmin
    .from('clients')
    .select('id')
    .eq('organization_id', orgId)
    .in('id', scopedIds);
  return ((data ?? []) as unknown as Array<{ id: string }>).map((r) => r.id);
}

export interface BulkResult {
  updated: number;
  clientIds: string[];
}

export async function bulkMarkActive(ctx: RequestContext, orgId: string, body: unknown): Promise<BulkResult> {
  assertOrg(ctx, orgId);
  assertClientsWrite(ctx);
  assertOfficeAdministration(ctx);
  const clientIds = parseBulkClientIds(body);
  const inOrg = await resolveBulkClientsInOrg(ctx, orgId, clientIds);
  if (inOrg.length === 0) return { updated: 0, clientIds: [] };
  const { data } = await supabaseAdmin
    .from('clients')
    .update({ status: 'active', updated_at: new Date().toISOString() })
    .eq('organization_id', orgId)
    .in('id', inOrg)
    .select('id');
  const updated = Array.isArray(data) ? data.length : 0;
  await writeAudit({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    entityType: 'client',
    entityId: null,
    action: AUDIT_ACTIONS.CLIENT_UPDATED,
    payload: { bulk: true, action: 'mark_active', count: updated, client_ids: inOrg },
  });
  return { updated, clientIds: inOrg };
}

export async function bulkMarkInactive(ctx: RequestContext, orgId: string, body: unknown): Promise<BulkResult> {
  assertOrg(ctx, orgId);
  assertClientsWrite(ctx);
  assertOfficeAdministration(ctx);
  const clientIds = parseBulkClientIds(body);
  const inOrg = await resolveBulkClientsInOrg(ctx, orgId, clientIds);
  if (inOrg.length === 0) return { updated: 0, clientIds: [] };
  const { data } = await supabaseAdmin
    .from('clients')
    .update({ status: 'inactive', updated_at: new Date().toISOString() })
    .eq('organization_id', orgId)
    .in('id', inOrg)
    .select('id');
  const updated = Array.isArray(data) ? data.length : 0;
  await writeAudit({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    entityType: 'client',
    entityId: null,
    action: AUDIT_ACTIONS.CLIENT_UPDATED,
    payload: { bulk: true, action: 'mark_inactive', count: updated, client_ids: inOrg },
  });
  return { updated, clientIds: inOrg };
}

export async function bulkArchive(ctx: RequestContext, orgId: string, body: unknown): Promise<BulkResult> {
  assertOrg(ctx, orgId);
  assertClientsArchive(ctx);
  assertOfficeAdministration(ctx);
  const clientIds = parseBulkClientIds(body);
  const inOrg = await resolveBulkClientsInOrg(ctx, orgId, clientIds);
  if (inOrg.length === 0) return { updated: 0, clientIds: [] };
  const { data } = await supabaseAdmin
    .from('clients')
    .update({
      is_archived: true,
      archived_at: new Date().toISOString(),
      archived_by: ctx.user.id,
      updated_at: new Date().toISOString(),
    })
    .eq('organization_id', orgId)
    .in('id', inOrg)
    .select('id');
  const updated = Array.isArray(data) ? data.length : 0;
  for (const clientId of inOrg) {
    await addTimelineEvent({
      organizationId: orgId,
      entityType: ENTITY_TYPE_CLIENT,
      entityId: clientId,
      eventType: TIMELINE_EVENTS.CLIENT_ARCHIVED,
      sourceType: TIMELINE_SOURCE.SYSTEM,
      actorUserId: ctx.user.id,
    });
  }
  await writeAudit({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    entityType: 'client',
    entityId: null,
    action: AUDIT_ACTIONS.CLIENT_ARCHIVED,
    payload: { bulk: true, count: updated, client_ids: inOrg },
  });
  return { updated, clientIds: inOrg };
}

export async function bulkRestore(ctx: RequestContext, orgId: string, body: unknown): Promise<BulkResult> {
  assertOrg(ctx, orgId);
  assertClientsArchive(ctx);
  assertOfficeAdministration(ctx);
  const clientIds = parseBulkClientIds(body);
  const inOrg = await resolveBulkClientsInOrg(ctx, orgId, clientIds);
  if (inOrg.length === 0) return { updated: 0, clientIds: [] };
  const { data: clients } = await supabaseAdmin
    .from('clients')
    .update({
      is_archived: false,
      archived_at: null,
      archived_by: null,
      updated_at: new Date().toISOString(),
    })
    .eq('organization_id', orgId)
    .in('id', inOrg)
    .select();
  const updated = Array.isArray(clients) ? clients.length : 0;
  for (const c of clients ?? []) {
    await upsertClientSearchIndex(orgId, (c as { id: string }).id, buildClientSearchText(c as Parameters<typeof buildClientSearchText>[0]));
    await addTimelineEvent({
      organizationId: orgId,
      entityType: ENTITY_TYPE_CLIENT,
      entityId: (c as { id: string }).id,
      eventType: TIMELINE_EVENTS.CLIENT_RESTORED,
      sourceType: TIMELINE_SOURCE.SYSTEM,
      actorUserId: ctx.user.id,
    });
  }
  await writeAudit({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    entityType: 'client',
    entityId: null,
    action: AUDIT_ACTIONS.CLIENT_RESTORED,
    payload: { bulk: true, count: updated, client_ids: inOrg },
  });
  return { updated, clientIds: inOrg };
}

export { buildClientSearchText, refreshClientSearchIndexWithContacts };
