/**
 * Secure client document intake — Client Operations owns report binding.
 * DocFlow/Delivery/Work Engine/scanner are reused, not duplicated.
 * Identity matching is Core legal-identity, not country-pack statutory rules.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { supabaseAdmin } from '../../db/client.js';
import { config } from '../../config.js';
import type { RequestContext } from '../../shared/context.js';
import { AUDIT_ACTIONS, writeAudit } from '../../shared/audit-events.js';
import { badRequest, forbidden, notFound, serviceUnavailable, tooManyRequests } from '../../shared/errors.js';
import { isSupabaseMissingTableError } from '../../shared/supabase-errors.js';
import { supabaseEmbedOne } from '../../shared/supabase-embed.js';
import { loadScannerHeartbeatReady } from './client-secure-scanner-heartbeat.read.js';
import { recordSecurityEvent, securitySubjectKey } from '../../shared/security-event.service.js';
import { sanitizeDocumentUploadFileName } from '../documents/document-direct-upload.pure.js';
import {
  processContentReviewUploadNow,
  requestIntakeScanWake,
} from './client-secure-document-intake.scan-worker.js';
import { loadLinkedOfficeLogoBytes } from '../organization-settings/organization-settings.service.js';
import { resolveOfficeDocumentDisplayName } from '../delivery/office-branded-client-email.pure.js';
import type { AnnualTabScope } from './client-annual-document-command.rpc.js';
import {
  CLIENT_SECURE_DOCUMENT_INTAKE_FOLDER_NAME_HE,
  CLIENT_SECURE_DOCUMENT_INTAKE_PURPOSE,
  CLIENT_SECURE_INTAKE_GENERIC_IDENTITY_ERROR,
  CLIENT_SECURE_INTAKE_IDENTITY_ATTEMPTS,
  CLIENT_SECURE_INTAKE_IDENTITY_WINDOW_MS,
  CLIENT_SECURE_INTAKE_MAX_BATCH_BYTES,
  CLIENT_SECURE_INTAKE_MAX_BATCH_FILES,
  CLIENT_SECURE_INTAKE_FILE_PAGE_SIZE,
  CLIENT_SECURE_INTAKE_FAIR_BATCH,
  CLIENT_SECURE_INTAKE_MAX_FILE_BYTES,
  CLIENT_SECURE_INTAKE_MAX_LINK_BYTES,
  CLIENT_SECURE_INTAKE_SESSION_TTL_MS,
  CLIENT_SECURE_INTAKE_UPLOAD_TTL_MS,
  CONTENT_REVIEW_SCAN_KIND,
  contentReviewIntakeDisclaimer,
  identitiesMatchStoredTaxId,
  intakeActivationEnabled,
  intakeKindToTabScope,
  intakeReportTitle,
  intakeSyntheticAllowlistPath,
  isContentReviewReceivedDownloadable,
  ownerIntakeFixtureBound,
  ownerIntakePublicPathOpen,
  parseIntakeToken,
  shouldInlineIntakeContentReview,
  sessionFileStatusFromUpload,
  tabScopeToIntakeKind,
  validateIntakeBatchQuota,
  type ClientSecureIntakeKind,
} from './client-secure-document-intake.pure.js';
import {
  AUTHORIZE_CLIENT_SECURE_INTAKE_TEST_COMMAND,
  OWNER_INTAKE_FIXTURE_ORG_NAME,
  OWNER_INTAKE_FIXTURE_SCAN_KIND,
  REVOKE_CLIENT_SECURE_INTAKE_TEST_COMMAND,
  ownerIntakeFixtureDisclaimer,
} from './owner-intake-fixture.pure.js';

const BUCKET = 'client-files';

export type ClientSecureIntakePublicAggregate = {
  aggregate_key: 'client_secure_document_intake';
  state: 'identify' | 'ready' | 'closed' | 'unavailable' | 'invalid';
  office_name: string;
  office_logo_data_url: string | null;
  report_title: { he: string; en: string; ru: string };
  limits: {
    max_file_bytes: number;
    max_batch_bytes: number;
    max_batch_files: number;
    max_link_bytes: number;
    allowed_extensions: string[];
  };
  session_active: boolean;
  accepted_files: Array<{ file_name: string; byte_size: number; duplicate: boolean }>;
  session_files: Array<{ file_name: string; byte_size: number; status: string }>;
  test_mode: boolean;
  scan_kind: typeof OWNER_INTAKE_FIXTURE_SCAN_KIND | typeof CONTENT_REVIEW_SCAN_KIND | null;
  scan_disclaimer: { he: string; en: string; ru: string } | null;
};

export type ClientReceivedDocumentsSection = {
  folder_visible: boolean;
  folder_id: string | null;
  folder_name: string;
  unread_count: number;
  viewed_through_at: string | null;
  viewed_through_id: string | null;
  intake_open: boolean;
  can_manage_intake: boolean;
  can_ack: boolean;
    unread_visible: boolean;
  show_empty_files: boolean;
  ack_on_open: boolean;
  intake_command: 'open_client_secure_document_intake' | 'close_client_secure_document_intake';
  intake_reopen: boolean;
  files: Array<{
    id: string;
    file_asset_id: string;
    file_name: string;
    byte_size: number;
    received_at: string;
    comment_text: string | null;
    can_open: boolean;
    can_assign: boolean;
    show_assign: boolean;
  }>;
  assign_targets: Array<{ row_id: string; label: string }>;
  test_mode: boolean;
  intake_test_authorized: boolean;
  can_authorize_intake_test: boolean;
  intake_test_command: typeof AUTHORIZE_CLIENT_SECURE_INTAKE_TEST_COMMAND | typeof REVOKE_CLIENT_SECURE_INTAKE_TEST_COMMAND;
  scan_kind: typeof OWNER_INTAKE_FIXTURE_SCAN_KIND | typeof CONTENT_REVIEW_SCAN_KIND | null;
  scan_disclaimer: { he: string; en: string; ru: string } | null;
  test_files: Array<{
    file_name: string;
    mime: string;
    sha256: string;
    content_base64: string;
    byte_size: number;
  }>;
};

type IntakeRow = {
  id: string;
  organization_id: string;
  client_id: string;
  tab_scope: AnnualTabScope;
  tax_year: number | null;
  capital_instance_id: string | null;
  status: 'open' | 'closed';
  owner_fixture: boolean;
  organization_owner_intake_fixture: boolean;
  owner_authorized_intake_test: boolean;
};

const INTAKE_SELECT =
  'id, organization_id, client_id, tab_scope, tax_year, capital_instance_id, status, owner_fixture, organizations(owner_intake_fixture), clients(owner_authorized_intake_test)';

function mapIntakeRow(raw: Record<string, unknown> | null | undefined): IntakeRow | null {
  if (!raw?.id) return null;
  const org = supabaseEmbedOne(
    raw.organizations as { owner_intake_fixture?: boolean } | { owner_intake_fixture?: boolean }[] | null,
  );
  const client = supabaseEmbedOne(
    raw.clients as
      | { owner_authorized_intake_test?: boolean }
      | { owner_authorized_intake_test?: boolean }[]
      | null,
  );
  return {
    id: String(raw.id),
    organization_id: String(raw.organization_id),
    client_id: String(raw.client_id),
    tab_scope: raw.tab_scope as AnnualTabScope,
    tax_year: (raw.tax_year as number | null) ?? null,
    capital_instance_id: (raw.capital_instance_id as string | null) ?? null,
    status: raw.status === 'open' ? 'open' : 'closed',
    owner_fixture: raw.owner_fixture === true,
    organization_owner_intake_fixture: org?.owner_intake_fixture === true,
    owner_authorized_intake_test: client?.owner_authorized_intake_test === true,
  };
}

function canAuthorizeIntakeTest(ctx: RequestContext): boolean {
  const role = ctx.membership?.roleCode;
  return role === 'owner' || role === 'admin';
}

type LinkRow = {
  id: string;
  intake_id: string;
  organization_id: string;
  token_hash: string;
  status: string;
};

type SessionRow = {
  id: string;
  intake_id: string;
  link_id: string;
  organization_id: string;
  client_id: string;
  status: string;
  expires_at: string;
};

function hashSecret(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function mintToken(): string {
  return randomBytes(32).toString('base64url');
}

function publicIntakeHeaders(): Record<string, string> {
  return {
    'Cache-Control': 'private, no-store, no-cache, must-revalidate',
    Pragma: 'no-cache',
    'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex, nofollow, noarchive',
    'X-Content-Type-Options': 'nosniff',
  };
}

function emptyPublicAggregate(state: ClientSecureIntakePublicAggregate['state']): ClientSecureIntakePublicAggregate {
  return {
    aggregate_key: 'client_secure_document_intake',
    state,
    office_name: 'NodexPro',
    office_logo_data_url: null,
    report_title: { he: '', en: '', ru: '' },
    limits: {
      max_file_bytes: CLIENT_SECURE_INTAKE_MAX_FILE_BYTES,
      max_batch_bytes: CLIENT_SECURE_INTAKE_MAX_BATCH_BYTES,
      max_batch_files: CLIENT_SECURE_INTAKE_MAX_BATCH_FILES,
      max_link_bytes: CLIENT_SECURE_INTAKE_MAX_LINK_BYTES,
      allowed_extensions: ['.pdf', '.jpg', '.jpeg', '.xlsx', '.xls', '.docx', '.doc'],
    },
    session_active: false,
    accepted_files: [],
    session_files: [],
    test_mode: false,
    scan_kind: null,
    scan_disclaimer: null,
  };
}

function isContentReviewOffice(intake: IntakeRow): boolean {
  return intake.owner_fixture === false && intake.organization_owner_intake_fixture === false;
}

async function intakePathOpen(intake: IntakeRow): Promise<boolean> {
  return ownerIntakePublicPathOpen({
    ownerFixture: intake.owner_fixture === true,
    organizationOwnerIntakeFixture: intake.organization_owner_intake_fixture === true,
  });
}

export function clientSecureIntakeContentReviewEnabled(orgId?: string): boolean {
  void orgId;
  return true;
}

export function isClientSecureDocumentIntakeUiEnabled(): boolean {
  return intakeActivationEnabled(process.env.CLIENT_SECURE_DOCUMENT_INTAKE_ENABLED) || config.clientSecureDocumentIntakeEnabled;
}

export async function isClientSecureDocumentIntakeProductionReady(): Promise<boolean> {
  if (!isClientSecureDocumentIntakeUiEnabled()) return false;
  return loadScannerHeartbeatReady();
}

let intakeBucketEnsured = false;
async function ensureIntakeBucket(): Promise<void> {
  if (intakeBucketEnsured) return;
  const { error } = await supabaseAdmin.storage.createBucket(BUCKET, { public: false });
  if (error && !error.message?.toLowerCase().includes('already exists')) {
    console.warn('[secure-intake] bucket:', error.message);
  }
  intakeBucketEnsured = true;
}

async function consumeIdentityRateLimit(key: string): Promise<boolean> {
  try {
    const rpc = await supabaseAdmin.rpc('consume_security_rate_bucket', {
      p_key: hashSecret(`intake-id:${key}`),
      p_window_seconds: Math.ceil(CLIENT_SECURE_INTAKE_IDENTITY_WINDOW_MS / 1000),
      p_max: CLIENT_SECURE_INTAKE_IDENTITY_ATTEMPTS,
    });
    if (rpc.error) return false;
    const row = (Array.isArray(rpc.data) ? rpc.data[0] : rpc.data) as { allowed?: boolean } | null;
    return row?.allowed !== false;
  } catch {
    return false;
  }
}

async function loadLinkByToken(token: string): Promise<{ link: LinkRow; intake: IntakeRow } | null> {
  const parsed = parseIntakeToken(token);
  if (!parsed) return null;
  const { data: link, error } = await supabaseAdmin
    .from('client_secure_document_intake_links')
    .select('id, intake_id, organization_id, token_hash, status')
    .eq('token_hash', hashSecret(parsed))
    .eq('purpose', CLIENT_SECURE_DOCUMENT_INTAKE_PURPOSE)
    .maybeSingle();
  if (error || !link) return null;
  const { data: intake, error: intakeError } = await supabaseAdmin
    .from('client_secure_document_intakes')
    .select(INTAKE_SELECT)
    .eq('id', (link as LinkRow).intake_id)
    .eq('organization_id', (link as LinkRow).organization_id)
    .maybeSingle();
  if (intakeError || !intake) return null;
  const row = mapIntakeRow(intake as Record<string, unknown>);
  if (!row) return null;
  return { link: link as LinkRow, intake: row };
}

async function loadSession(sessionToken: string): Promise<{ session: SessionRow; link: LinkRow; intake: IntakeRow } | null> {
  const parsed = parseIntakeToken(sessionToken);
  if (!parsed) return null;
  const { data: session, error } = await supabaseAdmin
    .from('client_secure_document_intake_sessions')
    .select('id, intake_id, link_id, organization_id, client_id, status, expires_at')
    .eq('session_token_hash', hashSecret(parsed))
    .maybeSingle();
  if (error || !session) return null;
  const row = session as SessionRow;
  if (row.status !== 'active' || Date.parse(row.expires_at) <= Date.now()) return null;
  const bound = await loadIntakeAndLink(row.organization_id, row.intake_id, row.link_id);
  if (!bound) return null;
  return { session: row, ...bound };
}

async function loadIntakeAndLink(
  orgId: string,
  intakeId: string,
  linkId: string,
): Promise<{ intake: IntakeRow; link: LinkRow } | null> {
  const [{ data: intake }, { data: link }] = await Promise.all([
    supabaseAdmin
      .from('client_secure_document_intakes')
      .select(INTAKE_SELECT)
      .eq('id', intakeId)
      .eq('organization_id', orgId)
      .maybeSingle(),
    supabaseAdmin
      .from('client_secure_document_intake_links')
      .select('id, intake_id, organization_id, token_hash, status')
      .eq('id', linkId)
      .eq('organization_id', orgId)
      .eq('intake_id', intakeId)
      .maybeSingle(),
  ]);
  if (!intake || !link) return null;
  const row = mapIntakeRow(intake as Record<string, unknown>);
  if (!row) return null;
  return { intake: row, link: link as LinkRow };
}

async function loadOfficePublicBranding(orgId: string): Promise<{ officeName: string; logoDataUrl: string | null }> {
  const [{ data: org }, { data: settings }] = await Promise.all([
    supabaseAdmin.from('organizations').select('name').eq('id', orgId).maybeSingle(),
    supabaseAdmin
      .from('organization_settings')
      .select('organization_name, display_name_on_documents, logo_file_asset_id, display_logo_on_emails')
      .eq('organization_id', orgId)
      .maybeSingle(),
  ]);
  const officeSettings = settings as {
    organization_name?: string | null;
    display_name_on_documents?: string | null;
    logo_file_asset_id?: string | null;
    display_logo_on_emails?: boolean | null;
  } | null;
  const officeName = resolveOfficeDocumentDisplayName({
    displayNameOnDocuments: officeSettings?.display_name_on_documents,
    organizationName: officeSettings?.organization_name,
    organizationsName: (org as { name?: string | null } | null)?.name,
  });
  let logoDataUrl: string | null = null;
  if (officeSettings?.display_logo_on_emails !== false && officeSettings?.logo_file_asset_id) {
    const logo = await loadLinkedOfficeLogoBytes(orgId, officeSettings.logo_file_asset_id);
    if (logo?.base64 && logo.base64.length < 400_000) {
      logoDataUrl = `data:${logo.mime};base64,${logo.base64}`;
    }
  }
  return { officeName: officeName || 'NodexPro', logoDataUrl };
}

function titlesFor(intake: IntakeRow): { he: string; en: string; ru: string } {
  const kind = tabScopeToIntakeKind(intake.tab_scope);
  return {
    he: intakeReportTitle(kind, 'he', intake.tax_year),
    en: intakeReportTitle(kind, 'en', intake.tax_year),
    ru: intakeReportTitle(kind, 'ru', intake.tax_year),
  };
}

async function loadSessionFiles(sessionId: string, orgId: string) {
  const { data } = await supabaseAdmin
    .from('client_secure_document_intake_uploads')
    .select('file_name, declared_bytes, status')
    .eq('session_id', sessionId)
    .eq('organization_id', orgId)
    .in('status', ['pending_upload', 'scanning', 'accepted', 'duplicate', 'rejected']);
  const rows = ((data ?? []) as Array<{ file_name: string; declared_bytes: number; status: string }>).map((row) => ({
    file_name: row.file_name,
    byte_size: Number(row.declared_bytes),
    status: sessionFileStatusFromUpload(row.status),
    duplicate: row.status === 'duplicate',
  }));
  return {
    session_files: rows.map((row) => ({ file_name: row.file_name, byte_size: row.byte_size, status: row.status })),
    accepted_files: rows
      .filter((row) => row.status === 'accepted' || row.status === 'duplicate')
      .map((row) => ({ file_name: row.file_name, byte_size: row.byte_size, duplicate: row.duplicate })),
  };
}

function applyFixturePublicLabels(
  aggregate: ClientSecureIntakePublicAggregate,
  intake: IntakeRow,
): ClientSecureIntakePublicAggregate {
  const bound = ownerIntakeFixtureBound({
    intakeOwnerFixture: intake.owner_fixture,
    organizationOwnerIntakeFixture: intake.organization_owner_intake_fixture,
  });
  const synthetic = intakeSyntheticAllowlistPath({
    intakeOwnerFixture: intake.owner_fixture,
    organizationOwnerIntakeFixture: intake.organization_owner_intake_fixture,
    ownerAuthorizedIntakeTest: intake.owner_authorized_intake_test,
  });
  if (!synthetic) return aggregate;
  return {
    ...aggregate,
    office_name: bound ? OWNER_INTAKE_FIXTURE_ORG_NAME : aggregate.office_name,
    test_mode: true,
    scan_kind: OWNER_INTAKE_FIXTURE_SCAN_KIND,
    scan_disclaimer: ownerIntakeFixtureDisclaimer(),
  };
}

function applyContentReviewPublicLabels(
  aggregate: ClientSecureIntakePublicAggregate,
  intake: IntakeRow,
): ClientSecureIntakePublicAggregate {
  if (aggregate.scan_kind === OWNER_INTAKE_FIXTURE_SCAN_KIND) return aggregate;
  if (!isContentReviewOffice(intake)) return aggregate;
  return {
    ...aggregate,
    test_mode: false,
    scan_kind: CONTENT_REVIEW_SCAN_KIND,
    scan_disclaimer: contentReviewIntakeDisclaimer(),
  };
}

async function buildPublicAggregate(input: {
  intake: IntakeRow;
  link: LinkRow;
  session?: SessionRow | null;
  gateOpen: boolean;
}): Promise<ClientSecureIntakePublicAggregate> {
  if (!input.gateOpen) {
    const branding = await loadOfficePublicBranding(input.intake.organization_id);
    return applyContentReviewPublicLabels(
    applyFixturePublicLabels(
      {
        ...emptyPublicAggregate('unavailable'),
        office_name: branding.officeName,
        office_logo_data_url: branding.logoDataUrl,
        report_title: titlesFor(input.intake),
      },
      input.intake,
    ),
    input.intake,
  );
  }
  if (input.link.status !== 'active' || input.intake.status !== 'open') {
    const branding = await loadOfficePublicBranding(input.intake.organization_id);
    return applyContentReviewPublicLabels(
      applyFixturePublicLabels(
        {
          ...emptyPublicAggregate('closed'),
          office_name: branding.officeName,
          office_logo_data_url: branding.logoDataUrl,
          report_title: titlesFor(input.intake),
        },
        input.intake,
      ),
      input.intake,
    );
  }
  const branding = await loadOfficePublicBranding(input.intake.organization_id);
  const sessionActive = Boolean(input.session);
  const sessionFiles = input.session
    ? await loadSessionFiles(input.session.id, input.intake.organization_id)
    : { session_files: [], accepted_files: [] };
  return applyContentReviewPublicLabels(
    applyFixturePublicLabels(
      {
        aggregate_key: 'client_secure_document_intake',
        state: sessionActive ? 'ready' : 'identify',
        office_name: branding.officeName,
        office_logo_data_url: branding.logoDataUrl,
        report_title: titlesFor(input.intake),
        limits: emptyPublicAggregate('identify').limits,
        session_active: sessionActive,
        accepted_files: sessionFiles.accepted_files,
        session_files: sessionFiles.session_files,
        test_mode: false,
        scan_kind: null,
        scan_disclaimer: null,
      },
      input.intake,
    ),
    input.intake,
  );
}

export function clientSecureIntakeResponseHeaders(): Record<string, string> {
  return publicIntakeHeaders();
}

export async function loadClientSecureIntakePublicAggregate(input: {
  token: string;
  sessionToken?: string | null;
}): Promise<ClientSecureIntakePublicAggregate> {
  const bound = await loadLinkByToken(input.token);
  if (!bound) return emptyPublicAggregate('invalid');
  const gateOpen = await intakePathOpen(bound.intake);
  let session: SessionRow | null = null;
  if (input.sessionToken) {
    const loaded = await loadSession(input.sessionToken);
    if (
      loaded &&
      loaded.intake.id === bound.intake.id &&
      loaded.link.id === bound.link.id &&
      loaded.session.organization_id === bound.intake.organization_id
    ) {
      session = loaded.session;
    }
  }
  return buildPublicAggregate({ ...bound, session, gateOpen });
}

async function loadOpenCapitalInstanceId(orgId: string, clientId: string): Promise<string> {
  const { data, error } = await supabaseAdmin
    .from('client_capital_declaration_instances')
    .select('id')
    .eq('organization_id', orgId)
    .eq('client_id', clientId)
    .eq('status', 'open')
    .maybeSingle();
  if (error || !data?.id) throw badRequest('open capital declaration is required');
  return String((data as { id: string }).id);
}

export async function ensureClientSecureDocumentIntakeLink(input: {
  orgId: string;
  clientId: string;
  scope: AnnualTabScope;
  taxYear: number | null;
  actorUserId?: string | null;
  ensureOpen?: boolean;
}): Promise<{ token: string; intakeId: string; linkId: string }> {
  const kind = tabScopeToIntakeKind(input.scope);
  let taxYear: number | null = null;
  let capitalInstanceId: string | null = null;
  if (kind === 'annual') {
    if (input.taxYear == null || !Number.isInteger(input.taxYear)) throw badRequest('annual report period is required');
    taxYear = input.taxYear;
  } else {
    capitalInstanceId = await loadOpenCapitalInstanceId(input.orgId, input.clientId);
  }

  let query = supabaseAdmin
    .from('client_secure_document_intakes')
    .select('id, organization_id, client_id, tab_scope, tax_year, capital_instance_id, status')
    .eq('organization_id', input.orgId)
    .eq('client_id', input.clientId)
    .eq('tab_scope', input.scope);
  query = kind === 'annual' ? query.eq('tax_year', taxYear) : query.eq('capital_instance_id', capitalInstanceId);
  const existing = await query.maybeSingle();
  let intakeId = String((existing.data as { id?: string } | null)?.id ?? '');
  if (!intakeId) {
    const inserted = await supabaseAdmin
      .from('client_secure_document_intakes')
      .insert({
        organization_id: input.orgId,
        client_id: input.clientId,
        tab_scope: input.scope,
        tax_year: taxYear,
        capital_instance_id: capitalInstanceId,
        status: 'open',
      })
      .select('id')
      .single();
    if (inserted.error) {
      const retry = await query.maybeSingle();
      intakeId = String((retry.data as { id?: string } | null)?.id ?? '');
      if (!intakeId) throw badRequest('Failed to create document intake');
    } else {
      intakeId = String((inserted.data as { id: string }).id);
    }
  } else if (input.ensureOpen) {
    await supabaseAdmin
      .from('client_secure_document_intakes')
      .update({ status: 'open', updated_at: new Date().toISOString() })
      .eq('id', intakeId)
      .eq('organization_id', input.orgId)
      .eq('client_id', input.clientId);
  }

  const minted = await mintClientSecureDocumentIntakeLink({
    orgId: input.orgId,
    intakeId,
    actorUserId: input.actorUserId,
    auditPayload: { client_id: input.clientId, tab_scope: input.scope, tax_year: taxYear },
  });
  return { token: minted.token, intakeId, linkId: minted.linkId };
}

export async function mintClientSecureDocumentIntakeLink(input: {
  orgId: string;
  intakeId: string;
  actorUserId?: string | null;
  auditPayload?: Record<string, unknown>;
}): Promise<{ token: string; linkId: string }> {
  const token = mintToken();
  const { data: link, error: linkError } = await supabaseAdmin
    .from('client_secure_document_intake_links')
    .insert({
      intake_id: input.intakeId,
      organization_id: input.orgId,
      token_hash: hashSecret(token),
      purpose: CLIENT_SECURE_DOCUMENT_INTAKE_PURPOSE,
      status: 'active',
    })
    .select('id')
    .single();
  if (linkError || !link) throw badRequest('Failed to create document intake link');
  await writeAudit({
    organizationId: input.orgId,
    actorUserId: input.actorUserId ?? null,
    moduleCode: 'client-operations',
    entityType: 'client_secure_document_intake',
    entityId: input.intakeId,
    action: AUDIT_ACTIONS.CLIENT_SECURE_INTAKE_LINK_MINTED,
    payload: input.auditPayload ?? {},
  });
  return { token, linkId: String((link as { id: string }).id) };
}

export async function verifyClientSecureIntakeIdentity(input: {
  token: string;
  identity: string;
  sourceIp: string | null;
}): Promise<{ session_token: string; aggregate: ClientSecureIntakePublicAggregate }> {
  const bound = await loadLinkByToken(input.token);
  if (!bound) throw notFound('Not found', 'INVALID_INTAKE');
  const rateKey = `${bound.link.token_hash}:${input.sourceIp ?? 'unknown'}`;
  const allowed = await consumeIdentityRateLimit(rateKey);
  if (!allowed) throw tooManyRequests();
  const gateOpen = await intakePathOpen(bound.intake);
  if (!gateOpen || bound.link.status !== 'active' || bound.intake.status !== 'open') {
    throw notFound('Not found', 'INVALID_INTAKE');
  }
  const { data: client } = await supabaseAdmin
    .from('clients')
    .select('tax_id')
    .eq('id', bound.intake.client_id)
    .eq('organization_id', bound.intake.organization_id)
    .maybeSingle();
  const stored = String((client as { tax_id?: string | null } | null)?.tax_id ?? '');
  if (!identitiesMatchStoredTaxId(input.identity, stored)) {
    await recordSecurityEvent({
      action: 'security.client_intake_identity_rejected',
      dedupeKey: securitySubjectKey(`intake-id:${bound.link.id}:${input.sourceIp ?? 'ip'}`),
      organizationId: bound.intake.organization_id,
      sourceIp: input.sourceIp,
      payload: { code: 'INTAKE_IDENTITY_REJECTED' },
    });
    throw badRequest(CLIENT_SECURE_INTAKE_GENERIC_IDENTITY_ERROR, 'INTAKE_IDENTITY_REJECTED');
  }
  const sessionToken = mintToken();
  const expiresAt = new Date(Date.now() + CLIENT_SECURE_INTAKE_SESSION_TTL_MS).toISOString();
  const insertedSession = await supabaseAdmin
    .from('client_secure_document_intake_sessions')
    .insert({
      intake_id: bound.intake.id,
      link_id: bound.link.id,
      organization_id: bound.intake.organization_id,
      client_id: bound.intake.client_id,
      session_token_hash: hashSecret(sessionToken),
      status: 'active',
      expires_at: expiresAt,
    })
    .select('id')
    .single();
  if (insertedSession.error || !insertedSession.data) throw serviceUnavailable('This action is temporarily unavailable');
  await writeAudit({
    organizationId: bound.intake.organization_id,
    actorUserId: null,
    moduleCode: 'client-operations',
    entityType: 'client_secure_document_intake',
    entityId: bound.intake.id,
    action: AUDIT_ACTIONS.CLIENT_SECURE_INTAKE_IDENTITY_VERIFIED,
    payload: { client_id: bound.intake.client_id },
  });
  const aggregate = await buildPublicAggregate({
    ...bound,
    session: {
      id: String((insertedSession.data as { id: string }).id),
      intake_id: bound.intake.id,
      link_id: bound.link.id,
      organization_id: bound.intake.organization_id,
      client_id: bound.intake.client_id,
      status: 'active',
      expires_at: expiresAt,
    },
    gateOpen,
  });
  aggregate.state = 'ready';
  aggregate.session_active = true;
  return { session_token: sessionToken, aggregate };
}

export async function beginClientSecureIntakeBatch(input: {
  token: string;
  sessionToken: string;
  files: Array<{ file_name: string; declared_bytes: number; claimed_mime?: string | null; comment_text?: string | null }>;
  commentText?: string | null;
}): Promise<{
  aggregate: ClientSecureIntakePublicAggregate;
  items: Array<{ upload_id: string; signed_url: string; storage_key: string; method: 'PUT'; max_bytes: number }>;
}> {
  const loaded = await requireLiveSession(input.token, input.sessionToken);
  if (!(await intakePathOpen(loaded.intake))) throw serviceUnavailable('Document intake is not available');
  const files = input.files.map((file) => ({
    file_name: sanitizeDocumentUploadFileName(file.file_name),
    declared_bytes: Number(file.declared_bytes),
    claimed_mime: file.claimed_mime ?? null,
    comment_text: String(file.comment_text ?? input.commentText ?? '').trim().slice(0, 500) || null,
  }));
  const quota = validateIntakeBatchQuota({ files: files.map((f) => ({ bytes: f.declared_bytes })), acceptedBytes: 0, reservedBytes: 0 });
  if (!quota.ok) throw badRequest(quota.reason);
  await ensureIntakeBucket();
  const batchId = randomUUID();
  const expiresAt = new Date(Date.now() + CLIENT_SECURE_INTAKE_UPLOAD_TTL_MS).toISOString();
  const reserveFiles = files.map((file) => {
    const uploadId = randomUUID();
    return {
      upload_id: uploadId,
      storage_bucket: BUCKET,
      storage_key: `intake/${loaded.intake.organization_id}/${loaded.intake.client_id}/${loaded.intake.id}/${uploadId}`,
      file_name: file.file_name,
      declared_bytes: file.declared_bytes,
      comment_text: file.comment_text,
      claimed_mime: file.claimed_mime,
    };
  });
  const reserved = await supabaseAdmin.rpc('client_secure_intake_reserve_batch', {
    p_organization_id: loaded.intake.organization_id,
    p_intake_id: loaded.intake.id,
    p_session_id: loaded.session.id,
    p_batch_id: batchId,
    p_files: reserveFiles.map((file) => ({
      storage_bucket: file.storage_bucket,
      storage_key: file.storage_key,
      file_name: file.file_name,
      declared_bytes: file.declared_bytes,
      comment_text: file.comment_text,
    })),
    p_expires_at: expiresAt,
  });
  if (reserved.error) throw mapIntakeRpcError(reserved.error.message);
  const itemsRaw = (reserved.data as { items?: Array<{ upload_id: string; storage_key: string; declared_bytes: number }> } | null)?.items ?? [];
  const signedResults: Array<{
    item: { upload_id: string; storage_key: string; declared_bytes: number };
    signed: { error: { message?: string } | null; data: { signedUrl?: string } | null };
  }> = [];
  for (let offset = 0; offset < itemsRaw.length; offset += CLIENT_SECURE_INTAKE_FAIR_BATCH) {
    const chunk = itemsRaw.slice(offset, offset + CLIENT_SECURE_INTAKE_FAIR_BATCH);
    signedResults.push(
      ...(await Promise.all(
        chunk.map(async (item) => {
          const signed = await supabaseAdmin.storage.from(BUCKET).createSignedUploadUrl(item.storage_key, {
            upsert: false,
          });
          return { item, signed };
        }),
      )),
    );
  }
  const items: Array<{ upload_id: string; signed_url: string; storage_key: string; method: 'PUT'; max_bytes: number }> = [];
  for (const { item, signed } of signedResults) {
    if (signed.error || !signed.data?.signedUrl) {
      await supabaseAdmin.rpc('client_secure_intake_release_upload', {
        p_organization_id: loaded.intake.organization_id,
        p_upload_id: item.upload_id,
        p_status: 'aborted',
      });
      throw serviceUnavailable('Failed to create upload grant');
    }
    items.push({
      upload_id: item.upload_id,
      signed_url: signed.data.signedUrl,
      storage_key: item.storage_key,
      method: 'PUT',
      max_bytes: CLIENT_SECURE_INTAKE_MAX_FILE_BYTES,
    });
  }
  return {
    aggregate: await buildPublicAggregate({ ...loaded, gateOpen: true }),
    items,
  };
}

export async function completeClientSecureIntakeUpload(input: {
  token: string;
  sessionToken: string;
  uploadId: string;
  claimedMime?: string | null;
  sourceIp: string | null;
}): Promise<ClientSecureIntakePublicAggregate> {
  const loaded = await requireLiveSession(input.token, input.sessionToken);
  if (!(await intakePathOpen(loaded.intake))) throw serviceUnavailable('Document intake is not available');
  void input.sourceIp;
  const { data: upload, error } = await supabaseAdmin
    .from('client_secure_document_intake_uploads')
    .select('id, storage_key, declared_bytes, status')
    .eq('id', input.uploadId)
    .eq('organization_id', loaded.intake.organization_id)
    .eq('session_id', loaded.session.id)
    .maybeSingle();
  if (error || !upload) throw badRequest('Upload is not available');
  const row = upload as { id: string; storage_key: string; declared_bytes: number; status: string };
  if (row.status === 'accepted' || row.status === 'duplicate' || row.status === 'scanning') {
    return buildPublicAggregate({ ...loaded, gateOpen: true });
  }
  if (row.status !== 'pending_upload') throw badRequest('Upload is not pending');
  const info = await supabaseAdmin.storage.from(BUCKET).info(row.storage_key);
  const size = Number((info.data as { size?: number } | null)?.size ?? 0);
  if (info.error || !info.data || size <= 0) throw badRequest('Upload is incomplete');
  if (size > CLIENT_SECURE_INTAKE_MAX_FILE_BYTES || size > row.declared_bytes) {
    await rejectUpload(loaded.intake.organization_id, row.id, row.storage_key, 'rejected');
    throw badRequest('File exceeds allowed size');
  }
  const marked = await supabaseAdmin.rpc('client_secure_intake_mark_scanning', {
    p_organization_id: loaded.intake.organization_id,
    p_upload_id: row.id,
    p_claimed_mime: input.claimedMime ?? '',
  });
  if (marked.error) throw mapIntakeRpcError(marked.error.message);
  if (marked.data !== true) throw badRequest('Upload is not pending');
  const ownerFixture =
    loaded.intake.owner_fixture === true || loaded.intake.organization_owner_intake_fixture === true;
  if (
    shouldInlineIntakeContentReview({
      declaredBytes: row.declared_bytes,
      ownerFixture,
    })
  ) {
    try {
      await processContentReviewUploadNow({
        organizationId: loaded.intake.organization_id,
        uploadId: row.id,
      });
    } catch {
      requestIntakeScanWake();
    }
  } else {
    requestIntakeScanWake();
  }
  return buildPublicAggregate({ ...loaded, gateOpen: true });
}

export async function abortClientSecureIntakeUpload(input: {
  token: string;
  sessionToken: string;
  uploadId: string;
}): Promise<ClientSecureIntakePublicAggregate> {
  const loaded = await requireLiveSession(input.token, input.sessionToken);
  const { data: upload } = await supabaseAdmin
    .from('client_secure_document_intake_uploads')
    .select('id, storage_key, status')
    .eq('id', input.uploadId)
    .eq('organization_id', loaded.intake.organization_id)
    .eq('session_id', loaded.session.id)
    .maybeSingle();
  if (upload && (upload as { status: string }).status === 'pending_upload') {
    await rejectUpload(
      loaded.intake.organization_id,
      String((upload as { id: string }).id),
      String((upload as { storage_key: string }).storage_key),
      'aborted',
    );
  }
  return buildPublicAggregate({ ...loaded, gateOpen: await intakePathOpen(loaded.intake) });
}

async function requireLiveSession(token: string, sessionToken: string) {
  const bound = await loadLinkByToken(token);
  if (!bound) throw notFound('Not found', 'INVALID_INTAKE');
  const loaded = await loadSession(sessionToken);
  if (!loaded || loaded.intake.id !== bound.intake.id || loaded.link.id !== bound.link.id) {
    throw badRequest(CLIENT_SECURE_INTAKE_GENERIC_IDENTITY_ERROR, 'INTAKE_SESSION_INVALID');
  }
  if (loaded.link.status !== 'active' || loaded.intake.status !== 'open') {
    throw forbidden('Document intake is closed');
  }
  return loaded;
}

async function rejectUpload(orgId: string, uploadId: string, storageKey: string, status: string): Promise<void> {
  await supabaseAdmin.rpc('client_secure_intake_release_upload', {
    p_organization_id: orgId,
    p_upload_id: uploadId,
    p_status: status,
  });
  await supabaseAdmin.storage.from(BUCKET).remove([storageKey]).catch(() => undefined);
}

function mapIntakeRpcError(message: string): Error {
  if (/intake_closed|intake_link_revoked|intake_session_invalid/i.test(message)) return forbidden('Document intake is closed');
  if (/intake_file_limit|intake_batch|intake_link_byte/i.test(message)) return badRequest('Collection limit reached');
  return badRequest('Document intake is not available');
}

export async function loadClientReceivedDocumentsSection(input: {
  ctx: RequestContext;
  orgId: string;
  clientId: string;
  scope: AnnualTabScope;
  taxYear: number | null;
  capitalInstanceId: string | null;
  canEdit: boolean;
  assignTargets: Array<{ row_id: string; label: string }>;
}): Promise<ClientReceivedDocumentsSection> {
  const empty: ClientReceivedDocumentsSection = {
    folder_visible: false,
    folder_id: null,
    folder_name: CLIENT_SECURE_DOCUMENT_INTAKE_FOLDER_NAME_HE,
    unread_count: 0,
    viewed_through_at: null,
    viewed_through_id: null,
    intake_open: false,
    can_manage_intake: input.canEdit,
    can_ack: false,
    unread_visible: false,
    show_empty_files: true,
    ack_on_open: false,
    intake_command: 'open_client_secure_document_intake',
    intake_reopen: false,
    files: [],
    assign_targets: input.canEdit ? input.assignTargets : [],
    test_mode: false,
    intake_test_authorized: false,
    can_authorize_intake_test: false,
    intake_test_command: AUTHORIZE_CLIENT_SECURE_INTAKE_TEST_COMMAND,
    scan_kind: null,
    scan_disclaimer: null,
    test_files: [],
  };
  let intakeQuery = supabaseAdmin
    .from('client_secure_document_intakes')
    .select('id, status')
    .eq('organization_id', input.orgId)
    .eq('client_id', input.clientId)
    .eq('tab_scope', input.scope);
  intakeQuery =
    input.scope === 'annual_report'
      ? intakeQuery.eq('tax_year', input.taxYear)
      : intakeQuery.eq('capital_instance_id', input.capitalInstanceId);
  let folderQuery = supabaseAdmin
    .from('client_secure_document_received_folders')
    .select('id')
    .eq('organization_id', input.orgId)
    .eq('client_id', input.clientId)
    .eq('tab_scope', input.scope);
  folderQuery =
    input.scope === 'annual_report'
      ? folderQuery.eq('tax_year', input.taxYear)
      : folderQuery.eq('capital_instance_id', input.capitalInstanceId);
  const [intakeResult, folderResult] = await Promise.all([
    intakeQuery.maybeSingle(),
    folderQuery.maybeSingle(),
  ]);
  empty.can_authorize_intake_test = false;
  empty.intake_test_authorized = false;
  empty.intake_test_command = AUTHORIZE_CLIENT_SECURE_INTAKE_TEST_COMMAND;
  empty.can_manage_intake = input.canEdit;
  empty.test_files = [];
  empty.scan_kind = CONTENT_REVIEW_SCAN_KIND;
  empty.scan_disclaimer = contentReviewIntakeDisclaimer();
  if (intakeResult.error && isSupabaseMissingTableError(intakeResult.error)) return empty;
  if (folderResult.error && isSupabaseMissingTableError(folderResult.error)) return empty;
  if (intakeResult.data) empty.intake_open = String((intakeResult.data as { status?: string }).status) === 'open';
  empty.intake_reopen = Boolean(intakeResult.data) && !empty.intake_open;
  empty.intake_command = empty.intake_open
    ? 'close_client_secure_document_intake'
    : 'open_client_secure_document_intake';
  const folderId = folderResult.data ? String((folderResult.data as { id: string }).id) : null;
  if (!folderId) return empty;

  const [{ data: files }, { data: latest }, unreadRpc] = await Promise.all([
    supabaseAdmin
      .from('client_secure_document_received_files')
      .select('id, file_asset_id, original_name, byte_size, comment_text, received_at')
      .eq('organization_id', input.orgId)
      .eq('folder_id', folderId)
      .order('received_at', { ascending: true })
      .order('id', { ascending: true })
      .limit(CLIENT_SECURE_INTAKE_FILE_PAGE_SIZE),
    supabaseAdmin
      .from('client_secure_document_received_files')
      .select('id, received_at')
      .eq('organization_id', input.orgId)
      .eq('folder_id', folderId)
      .order('received_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabaseAdmin.rpc('client_secure_intake_unread_count', {
      p_organization_id: input.orgId,
      p_folder_id: folderId,
      p_user_id: input.ctx.user.id,
    }),
  ]);
  const unreadCount = Number(unreadRpc.data ?? 0);
  const rows = ((files ?? []) as Array<{
    id: string;
    file_asset_id: string;
    original_name: string;
    byte_size: number;
    comment_text: string | null;
    received_at: string;
  }>).map((row) => ({
    id: row.id,
    file_asset_id: row.file_asset_id,
    file_name: row.original_name,
    byte_size: Number(row.byte_size),
    received_at: row.received_at,
    comment_text: row.comment_text,
    can_open: true,
    can_assign: input.canEdit,
    show_assign: input.canEdit && input.assignTargets.length > 0,
  }));
  const last = latest
    ? {
        id: String((latest as { id: string }).id),
        received_at: String((latest as { received_at: string }).received_at),
      }
    : rows[rows.length - 1] ?? null;
  const canAck = input.canEdit || Boolean(input.ctx.membership);
  return {
    folder_visible: true,
    folder_id: folderId,
    folder_name: CLIENT_SECURE_DOCUMENT_INTAKE_FOLDER_NAME_HE,
    unread_count: unreadCount,
    viewed_through_at: last?.received_at ?? null,
    viewed_through_id: last?.id ?? null,
    intake_open: empty.intake_open,
    can_manage_intake: empty.can_manage_intake,
    can_ack: canAck,
    unread_visible: unreadCount > 0,
    show_empty_files: !last,
    ack_on_open: canAck && Boolean(last),
    intake_command: empty.intake_open
      ? 'close_client_secure_document_intake'
      : 'open_client_secure_document_intake',
    intake_reopen: empty.intake_reopen,
    files: rows,
    assign_targets: input.canEdit ? input.assignTargets : [],
    test_mode: empty.test_mode,
    intake_test_authorized: empty.intake_test_authorized,
    can_authorize_intake_test: empty.can_authorize_intake_test,
    intake_test_command: empty.intake_test_command,
    scan_kind: empty.scan_kind,
    scan_disclaimer: empty.scan_disclaimer,
    test_files: empty.test_files,
  };
}

export async function setClientSecureDocumentIntakeOpen(input: {
  ctx: RequestContext;
  orgId: string;
  clientId: string;
  scope: AnnualTabScope;
  taxYear: number | null;
  open: boolean;
}): Promise<void> {
  if (input.open) {
    await ensureClientSecureDocumentIntakeLink({
      orgId: input.orgId,
      clientId: input.clientId,
      scope: input.scope,
      taxYear: input.taxYear,
      actorUserId: input.ctx.user.id,
    });
    let q = supabaseAdmin
      .from('client_secure_document_intakes')
      .update({ status: 'open', updated_at: new Date().toISOString() })
      .eq('organization_id', input.orgId)
      .eq('client_id', input.clientId)
      .eq('tab_scope', input.scope);
    q = input.scope === 'annual_report' ? q.eq('tax_year', input.taxYear) : q;
    if (input.scope === 'capital_declaration') {
      const instanceId = await loadOpenCapitalInstanceId(input.orgId, input.clientId);
      q = q.eq('capital_instance_id', instanceId);
    }
    const { error } = await q;
    if (error) throw badRequest('Failed to open document intake');
    await writeAudit({
      organizationId: input.orgId,
      actorUserId: input.ctx.user.id,
      moduleCode: 'client-operations',
      entityType: 'client_secure_document_intake',
      entityId: input.clientId,
      action: AUDIT_ACTIONS.CLIENT_SECURE_INTAKE_OPENED,
      payload: { tab_scope: input.scope, tax_year: input.taxYear },
    });
    return;
  }
  let intakeQuery = supabaseAdmin
    .from('client_secure_document_intakes')
    .select('id')
    .eq('organization_id', input.orgId)
    .eq('client_id', input.clientId)
    .eq('tab_scope', input.scope);
  if (input.scope === 'annual_report') intakeQuery = intakeQuery.eq('tax_year', input.taxYear);
  else {
    const instanceId = await loadOpenCapitalInstanceId(input.orgId, input.clientId);
    intakeQuery = intakeQuery.eq('capital_instance_id', instanceId);
  }
  const { data: intake } = await intakeQuery.maybeSingle();
  const intakeId = intake ? String((intake as { id: string }).id) : '';
  if (!intakeId) return;
  await supabaseAdmin
    .from('client_secure_document_intakes')
    .update({ status: 'closed', updated_at: new Date().toISOString() })
    .eq('id', intakeId)
    .eq('organization_id', input.orgId);
  await supabaseAdmin
    .from('client_secure_document_intake_links')
    .update({ status: 'revoked', revoked_at: new Date().toISOString() })
    .eq('intake_id', intakeId)
    .eq('organization_id', input.orgId)
    .eq('status', 'active');
  await supabaseAdmin
    .from('client_secure_document_intake_sessions')
    .update({ status: 'revoked' })
    .eq('intake_id', intakeId)
    .eq('organization_id', input.orgId)
    .eq('status', 'active');
  await writeAudit({
    organizationId: input.orgId,
    actorUserId: input.ctx.user.id,
    moduleCode: 'client-operations',
    entityType: 'client_secure_document_intake',
    entityId: intakeId,
    action: AUDIT_ACTIONS.CLIENT_SECURE_INTAKE_CLOSED,
    payload: { tab_scope: input.scope, tax_year: input.taxYear },
  });
}

export async function ackClientReceivedDocuments(input: {
  ctx: RequestContext;
  orgId: string;
  folderId: string;
  viewedThroughAt: string;
  viewedThroughId: string;
}): Promise<void> {
  const { data: folder } = await supabaseAdmin
    .from('client_secure_document_received_folders')
    .select('id')
    .eq('id', input.folderId)
    .eq('organization_id', input.orgId)
    .maybeSingle();
  if (!folder) throw notFound('Folder not found');
  const { error } = await supabaseAdmin.rpc('client_secure_intake_ack_cursor', {
    p_organization_id: input.orgId,
    p_user_id: input.ctx.user.id,
    p_folder_id: input.folderId,
    p_seen_through_at: input.viewedThroughAt,
    p_seen_through_id: input.viewedThroughId,
  });
  if (error) throw badRequest('Failed to confirm folder view');
}

export async function loadReceivedFileAssetForAssign(input: {
  orgId: string;
  clientId: string;
  receivedFileId: string;
}): Promise<{ file_asset_id: string }> {
  const { data, error } = await supabaseAdmin
    .from('client_secure_document_received_files')
    .select('file_asset_id')
    .eq('id', input.receivedFileId)
    .eq('organization_id', input.orgId)
    .eq('client_id', input.clientId)
    .maybeSingle();
  if (error || !data) throw notFound('Received document not found');
  return { file_asset_id: String((data as { file_asset_id: string }).file_asset_id) };
}

export async function loadClientSecureDocumentIntakeIsOpen(input: {
  orgId: string;
  clientId: string;
  scope: AnnualTabScope;
  taxYear: number | null;
}): Promise<boolean> {
  let query = supabaseAdmin
    .from('client_secure_document_intakes')
    .select('status')
    .eq('organization_id', input.orgId)
    .eq('client_id', input.clientId)
    .eq('tab_scope', input.scope);
  if (input.scope === 'annual_report') {
    query = query.eq('tax_year', input.taxYear);
  } else {
    try {
      query = query.eq('capital_instance_id', await loadOpenCapitalInstanceId(input.orgId, input.clientId));
    } catch {
      return false;
    }
  }
  const { data } = await query.maybeSingle();
  return String((data as { status?: string } | null)?.status ?? '') === 'open';
}

export async function loadClientSecureIntakeRegistryUnread(
  orgId: string,
  userId: string,
): Promise<Map<string, number>> {
  const unread = new Map<string, number>();
  if (!orgId || !userId) return unread;
  const { data, error } = await supabaseAdmin.rpc('client_secure_intake_registry_unread', {
    p_organization_id: orgId,
    p_user_id: userId,
  });
  if (error || !data || typeof data !== 'object') return unread;
  for (const [clientId, count] of Object.entries(data as Record<string, unknown>)) {
    const value = Number(count);
    if (clientId && Number.isFinite(value) && value > 0) unread.set(clientId, value);
  }
  return unread;
}

export function receivedIntakeFileMayOpen(input: {
  orgId: string;
  scanStatus: string | null | undefined;
  receivedFile: boolean;
}): boolean {
  void input.orgId;
  return isContentReviewReceivedDownloadable({
    scanStatus: input.scanStatus,
    receivedFile: input.receivedFile,
  });
}

export async function clientHasOwnerAuthorizedIntakeTest(orgId: string, clientId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from('clients')
    .select('owner_authorized_intake_test')
    .eq('organization_id', orgId)
    .eq('id', clientId)
    .maybeSingle();
  if (error) return false;
  return (data as { owner_authorized_intake_test?: boolean } | null)?.owner_authorized_intake_test === true;
}

export async function setOwnerAuthorizedIntakeTestClient(input: {
  ctx: RequestContext;
  orgId: string;
  clientId: string;
  authorized: boolean;
}): Promise<void> {
  if (!canAuthorizeIntakeTest(input.ctx)) {
    throw forbidden('Only office owner or admin can authorize intake test access');
  }
  const updated = await supabaseAdmin
    .from('clients')
    .update({
      owner_authorized_intake_test: input.authorized,
      updated_at: new Date().toISOString(),
    })
    .eq('organization_id', input.orgId)
    .eq('id', input.clientId)
    .select('id')
    .maybeSingle();
  if (updated.error) {
    if (/uq_clients_owner_authorized_intake_test|23505/.test(`${updated.error.code ?? ''} ${updated.error.message ?? ''}`)) {
      throw badRequest('Only one authorized intake test client is allowed per office');
    }
    throw badRequest('Failed to update intake test authorization');
  }
  if (!updated.data) throw notFound('Client not found');
  await writeAudit({
    organizationId: input.orgId,
    actorUserId: input.ctx.user.id,
    moduleCode: 'client-operations',
    entityType: 'client',
    entityId: input.clientId,
    action: input.authorized
      ? AUDIT_ACTIONS.CLIENT_SECURE_INTAKE_TEST_AUTHORIZED
      : AUDIT_ACTIONS.CLIENT_SECURE_INTAKE_TEST_REVOKED,
    payload: { owner_authorized_intake_test: input.authorized },
  });
}

export function intakeKindFromScope(scope: AnnualTabScope): ClientSecureIntakeKind {
  return tabScopeToIntakeKind(scope);
}

export function intakeScopeFromKind(kind: ClientSecureIntakeKind): AnnualTabScope {
  return intakeKindToTabScope(kind);
}
