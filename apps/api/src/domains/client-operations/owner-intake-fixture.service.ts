/**
 * Platform Owner isolated intake fixture.
 * Reuses client_secure_document_* tables, public /collect commands, and SHA-256 allowlist scan.
 * Does not open the production intake gate and does not emit Work Engine items.
 */
import { createHash, randomBytes } from 'node:crypto';
import { supabaseAdmin } from '../../db/client.js';
import type { RequestContext } from '../../shared/context.js';
import { AUDIT_ACTIONS, writeAudit } from '../../shared/audit-events.js';
import { assertPlatformOwner } from '../../shared/platform-owner.js';
import { badRequest } from '../../shared/errors.js';
import { getPlatformPublicUrlForInvite } from '../../shared/owner-email-provider-config.service.js';
import {
  ackClientReceivedDocuments,
  isClientSecureDocumentIntakeProductionReady,
  loadClientReceivedDocumentsSection,
  type ClientReceivedDocumentsSection,
} from './client-secure-document-intake.service.js';
import {
  CLIENT_SECURE_DOCUMENT_INTAKE_PURPOSE,
  buildClientSecureIntakePath,
  buildClientSecureIntakeUrl,
  intakeReportTitle,
} from './client-secure-document-intake.pure.js';
import {
  ACK_OWNER_INTAKE_FIXTURE_DOCUMENTS_COMMAND,
  OWNER_INTAKE_FIXTURE_CLIENT_NAME,
  OWNER_INTAKE_FIXTURE_FILES,
  OWNER_INTAKE_FIXTURE_ORG_NAME,
  OWNER_INTAKE_FIXTURE_SCAN_KIND,
  OWNER_INTAKE_FIXTURE_TAX_ID,
  OWNER_INTAKE_FIXTURE_TIMEZONE,
  START_OWNER_INTAKE_FIXTURE_COMMAND,
  isOwnerIntakeFixtureCommand,
  jerusalemCalendarYear,
  ownerIntakeFixtureDisclaimer,
} from './owner-intake-fixture.pure.js';

type FixtureContextRow = {
  organization_id: string;
  client_id: string;
  tax_year: number;
  capital_instance_id: string;
  annual_intake_id: string;
  capital_intake_id: string;
  annual_token: string;
  capital_token: string;
};

export type OwnerIntakeFixtureScope = {
  tab_scope: 'annual_report' | 'capital_declaration';
  title: { he: string; en: string; ru: string };
  collect_path: string;
  collect_url: string;
  received: ClientReceivedDocumentsSection;
};

export type OwnerIntakeFixtureAggregate = {
  aggregate_key: 'owner_intake_fixture_aggregate';
  started: boolean;
  test_mode: true;
  production_gate_open: boolean;
  scan_kind: typeof OWNER_INTAKE_FIXTURE_SCAN_KIND;
  disclaimer: { he: string; en: string; ru: string };
  test_client: { display_name: string; tax_id: string };
  fixture_files: Array<{
    file_name: string;
    mime: string;
    sha256: string;
    content_base64: string;
    byte_size: number;
  }>;
  annual: OwnerIntakeFixtureScope | null;
  capital: OwnerIntakeFixtureScope | null;
  allowed_actions: Array<{
    action_key: typeof START_OWNER_INTAKE_FIXTURE_COMMAND | typeof ACK_OWNER_INTAKE_FIXTURE_DOCUMENTS_COMMAND;
    label: string;
    enabled: boolean;
    tab_scope?: 'annual_report' | 'capital_declaration';
  }>;
};

function hashSecret(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function mintToken(): string {
  return randomBytes(32).toString('base64url');
}

function fixtureFiles() {
  return OWNER_INTAKE_FIXTURE_FILES.map((file) => ({
    file_name: file.file_name,
    mime: file.mime,
    sha256: file.sha256,
    content_base64: file.bytes.toString('base64'),
    byte_size: file.bytes.length,
  }));
}

function emptyAggregate(productionGateOpen: boolean): OwnerIntakeFixtureAggregate {
  return {
    aggregate_key: 'owner_intake_fixture_aggregate',
    started: false,
    test_mode: true,
    production_gate_open: productionGateOpen,
    scan_kind: OWNER_INTAKE_FIXTURE_SCAN_KIND,
    disclaimer: ownerIntakeFixtureDisclaimer(),
    test_client: {
      display_name: OWNER_INTAKE_FIXTURE_CLIENT_NAME,
      tax_id: OWNER_INTAKE_FIXTURE_TAX_ID,
    },
    fixture_files: fixtureFiles(),
    annual: null,
    capital: null,
    allowed_actions: [
      {
        action_key: START_OWNER_INTAKE_FIXTURE_COMMAND,
        label: 'Start isolated intake test',
        enabled: true,
      },
    ],
  };
}

async function loadContext(): Promise<FixtureContextRow | null> {
  const { data, error } = await supabaseAdmin
    .from('owner_intake_fixture_context')
    .select(
      'organization_id, client_id, tax_year, capital_instance_id, annual_intake_id, capital_intake_id, annual_token, capital_token',
    )
    .eq('id', 1)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as FixtureContextRow;
  if (!row.organization_id || !row.client_id) return null;
  return row;
}

async function requireId<T extends { id?: string }>(
  result: { data: T | null; error: { message?: string } | null },
  label: string,
): Promise<string> {
  const id = String(result.data?.id ?? '');
  if (!id) throw badRequest(`Failed to create ${label}`);
  return id;
}

async function loadOrMintLink(input: {
  orgId: string;
  intakeId: string;
  storedToken: string | null;
  actorUserId: string;
}): Promise<string> {
  if (input.storedToken) {
    const { data } = await supabaseAdmin
      .from('client_secure_document_intake_links')
      .select('id, status')
      .eq('organization_id', input.orgId)
      .eq('intake_id', input.intakeId)
      .eq('token_hash', hashSecret(input.storedToken))
      .maybeSingle();
    if (data && String((data as { status?: string }).status) === 'active') return input.storedToken;
  }
  const token = mintToken();
  const inserted = await supabaseAdmin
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
  if (inserted.error || !inserted.data) throw badRequest('Failed to create document intake link');
  await writeAudit({
    organizationId: input.orgId,
    actorUserId: input.actorUserId,
    moduleCode: 'client-operations',
    entityType: 'client_secure_document_intake',
    entityId: input.intakeId,
    action: AUDIT_ACTIONS.CLIENT_SECURE_INTAKE_LINK_MINTED,
    payload: { owner_fixture: true },
  });
  return token;
}

async function ensureIntake(input: {
  orgId: string;
  clientId: string;
  scope: 'annual_report' | 'capital_declaration';
  taxYear: number | null;
  capitalInstanceId: string | null;
}): Promise<string> {
  let query = supabaseAdmin
    .from('client_secure_document_intakes')
    .select('id')
    .eq('organization_id', input.orgId)
    .eq('client_id', input.clientId)
    .eq('tab_scope', input.scope);
  query =
    input.scope === 'annual_report'
      ? query.eq('tax_year', input.taxYear)
      : query.eq('capital_instance_id', input.capitalInstanceId);
  const existing = await query.maybeSingle();
  let intakeId = String((existing.data as { id?: string } | null)?.id ?? '');
  if (!intakeId) {
    const inserted = await supabaseAdmin
      .from('client_secure_document_intakes')
      .insert({
        organization_id: input.orgId,
        client_id: input.clientId,
        tab_scope: input.scope,
        tax_year: input.taxYear,
        capital_instance_id: input.capitalInstanceId,
        status: 'open',
        owner_fixture: true,
      })
      .select('id')
      .single();
    intakeId = await requireId(inserted, 'intake');
  } else {
    await supabaseAdmin
      .from('client_secure_document_intakes')
      .update({ status: 'open', owner_fixture: true, updated_at: new Date().toISOString() })
      .eq('id', intakeId)
      .eq('organization_id', input.orgId);
  }
  return intakeId;
}

async function ensureFixtureContext(ctx: RequestContext): Promise<FixtureContextRow> {
  const existing = await loadContext();
  const taxYear = existing?.tax_year || jerusalemCalendarYear();
  let orgId = existing?.organization_id ?? '';
  if (!orgId) {
    const found = await supabaseAdmin
      .from('organizations')
      .select('id')
      .eq('owner_intake_fixture', true)
      .limit(1)
      .maybeSingle();
    orgId = String((found.data as { id?: string } | null)?.id ?? '');
  }
  if (!orgId) {
    const inserted = await supabaseAdmin
      .from('organizations')
      .insert({
        name: OWNER_INTAKE_FIXTURE_ORG_NAME,
        legal_name: OWNER_INTAKE_FIXTURE_ORG_NAME,
        country_code: 'IL',
        timezone: OWNER_INTAKE_FIXTURE_TIMEZONE,
        status: 'active',
        owner_intake_fixture: true,
      })
      .select('id')
      .single();
    orgId = await requireId(inserted, 'fixture organization');
  } else {
    await supabaseAdmin
      .from('organizations')
      .update({
        name: OWNER_INTAKE_FIXTURE_ORG_NAME,
        owner_intake_fixture: true,
        updated_at: new Date().toISOString(),
      })
      .eq('id', orgId);
  }

  await supabaseAdmin.from('organization_settings').upsert(
    {
      organization_id: orgId,
      organization_name: OWNER_INTAKE_FIXTURE_ORG_NAME,
      country: 'IL',
      default_currency: 'ILS',
      default_document_language: 'he',
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'organization_id' },
  );

  let clientId = existing?.client_id ?? '';
  if (!clientId) {
    const found = await supabaseAdmin
      .from('clients')
      .select('id')
      .eq('organization_id', orgId)
      .eq('tax_id', OWNER_INTAKE_FIXTURE_TAX_ID)
      .maybeSingle();
    clientId = String((found.data as { id?: string } | null)?.id ?? '');
  }
  if (!clientId) {
    const inserted = await supabaseAdmin
      .from('clients')
      .insert({
        organization_id: orgId,
        tax_id: OWNER_INTAKE_FIXTURE_TAX_ID,
        display_name: OWNER_INTAKE_FIXTURE_CLIENT_NAME,
        legal_name: OWNER_INTAKE_FIXTURE_CLIENT_NAME,
        client_type: 'individual_customer',
        country_code: 'IL',
        status: 'active',
        lifecycle_state: 'customer',
        created_by: ctx.user.id,
      })
      .select('id')
      .single();
    clientId = await requireId(inserted, 'fixture client');
  }

  let capitalInstanceId = existing?.capital_instance_id ?? '';
  if (!capitalInstanceId) {
    const found = await supabaseAdmin
      .from('client_capital_declaration_instances')
      .select('id')
      .eq('organization_id', orgId)
      .eq('client_id', clientId)
      .eq('status', 'open')
      .maybeSingle();
    capitalInstanceId = String((found.data as { id?: string } | null)?.id ?? '');
  }
  if (!capitalInstanceId) {
    const inserted = await supabaseAdmin
      .from('client_capital_declaration_instances')
      .insert({
        organization_id: orgId,
        client_id: clientId,
        status: 'open',
        sequence_no: 1,
        label_he: '[TEST] הצהרת הון',
        created_by: ctx.user.id,
      })
      .select('id')
      .single();
    capitalInstanceId = await requireId(inserted, 'fixture capital instance');
  }

  const [annualIntakeId, capitalIntakeId] = await Promise.all([
    ensureIntake({
      orgId,
      clientId,
      scope: 'annual_report',
      taxYear,
      capitalInstanceId: null,
    }),
    ensureIntake({
      orgId,
      clientId,
      scope: 'capital_declaration',
      taxYear: null,
      capitalInstanceId,
    }),
  ]);

  const [annualToken, capitalToken] = await Promise.all([
    loadOrMintLink({
      orgId,
      intakeId: annualIntakeId,
      storedToken: existing?.annual_token ?? null,
      actorUserId: ctx.user.id,
    }),
    loadOrMintLink({
      orgId,
      intakeId: capitalIntakeId,
      storedToken: existing?.capital_token ?? null,
      actorUserId: ctx.user.id,
    }),
  ]);

  const row: FixtureContextRow = {
    organization_id: orgId,
    client_id: clientId,
    tax_year: taxYear,
    capital_instance_id: capitalInstanceId,
    annual_intake_id: annualIntakeId,
    capital_intake_id: capitalIntakeId,
    annual_token: annualToken,
    capital_token: capitalToken,
  };
  const upserted = await supabaseAdmin.from('owner_intake_fixture_context').upsert(
    {
      id: 1,
      ...row,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'id' },
  );
  if (upserted.error) throw badRequest('Failed to store fixture context');
  await writeAudit({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    moduleCode: 'client-operations',
    entityType: 'owner_intake_fixture_context',
    entityId: orgId,
    action: AUDIT_ACTIONS.CLIENT_SECURE_INTAKE_OWNER_FIXTURE_STARTED,
    payload: {
      client_id: clientId,
      tax_year: taxYear,
      capital_instance_id: capitalInstanceId,
    },
  });
  return row;
}

async function buildScope(
  ctx: RequestContext,
  input: {
    orgId: string;
    clientId: string;
    scope: 'annual_report' | 'capital_declaration';
    taxYear: number | null;
    capitalInstanceId: string | null;
    token: string;
    publicBase: string | null;
  },
): Promise<OwnerIntakeFixtureScope> {
  const received = await loadClientReceivedDocumentsSection({
    ctx,
    orgId: input.orgId,
    clientId: input.clientId,
    scope: input.scope,
    taxYear: input.taxYear,
    capitalInstanceId: input.capitalInstanceId,
    canEdit: true,
    assignTargets: [],
  });
  const kind = input.scope === 'capital_declaration' ? 'capital' : 'annual';
  const collectPath = buildClientSecureIntakePath(input.token);
  return {
    tab_scope: input.scope,
    title: {
      he: intakeReportTitle(kind, 'he', input.taxYear),
      en: intakeReportTitle(kind, 'en', input.taxYear),
      ru: intakeReportTitle(kind, 'ru', input.taxYear),
    },
    collect_path: collectPath,
    collect_url: buildClientSecureIntakeUrl(input.publicBase, input.token) || collectPath,
    received: {
      ...received,
      can_manage_intake: false,
      assign_targets: [],
    },
  };
}

async function buildOwnerIntakeFixtureAggregateFromContext(
  ctx: RequestContext,
  row: FixtureContextRow,
): Promise<OwnerIntakeFixtureAggregate> {
  const [productionGateOpen, publicBase] = await Promise.all([
    isClientSecureDocumentIntakeProductionReady(),
    getPlatformPublicUrlForInvite(),
  ]);
  const [annual, capital] = await Promise.all([
    buildScope(ctx, {
      orgId: row.organization_id,
      clientId: row.client_id,
      scope: 'annual_report',
      taxYear: row.tax_year,
      capitalInstanceId: null,
      token: row.annual_token,
      publicBase,
    }),
    buildScope(ctx, {
      orgId: row.organization_id,
      clientId: row.client_id,
      scope: 'capital_declaration',
      taxYear: null,
      capitalInstanceId: row.capital_instance_id,
      token: row.capital_token,
      publicBase,
    }),
  ]);
  return {
    ...emptyAggregate(productionGateOpen),
    started: true,
    annual,
    capital,
    allowed_actions: [
      {
        action_key: START_OWNER_INTAKE_FIXTURE_COMMAND,
        label: 'Refresh isolated intake test',
        enabled: true,
      },
      {
        action_key: ACK_OWNER_INTAKE_FIXTURE_DOCUMENTS_COMMAND,
        label: 'Mark annual folder viewed',
        enabled: Boolean(annual.received.folder_id && annual.received.unread_count > 0),
        tab_scope: 'annual_report',
      },
      {
        action_key: ACK_OWNER_INTAKE_FIXTURE_DOCUMENTS_COMMAND,
        label: 'Mark capital folder viewed',
        enabled: Boolean(capital.received.folder_id && capital.received.unread_count > 0),
        tab_scope: 'capital_declaration',
      },
    ],
  };
}

export async function buildOwnerIntakeFixtureAggregate(ctx: RequestContext): Promise<OwnerIntakeFixtureAggregate> {
  assertPlatformOwner(ctx);
  const productionGateOpen = await isClientSecureDocumentIntakeProductionReady();
  const row = await loadContext();
  if (!row) return emptyAggregate(productionGateOpen);
  return buildOwnerIntakeFixtureAggregateFromContext(ctx, row);
}

async function ackFixtureScope(
  ctx: RequestContext,
  row: FixtureContextRow,
  scope: 'annual_report' | 'capital_declaration',
): Promise<void> {
  const section = await loadClientReceivedDocumentsSection({
    ctx,
    orgId: row.organization_id,
    clientId: row.client_id,
    scope,
    taxYear: scope === 'annual_report' ? row.tax_year : null,
    capitalInstanceId: scope === 'capital_declaration' ? row.capital_instance_id : null,
    canEdit: true,
    assignTargets: [],
  });
  if (!section.folder_id || !section.viewed_through_id || !section.viewed_through_at) return;
  await ackClientReceivedDocuments({
    ctx,
    orgId: row.organization_id,
    folderId: section.folder_id,
    viewedThroughAt: section.viewed_through_at,
    viewedThroughId: section.viewed_through_id,
  });
  await writeAudit({
    organizationId: row.organization_id,
    actorUserId: ctx.user.id,
    moduleCode: 'client-operations',
    entityType: 'owner_intake_fixture_context',
    entityId: row.organization_id,
    action: AUDIT_ACTIONS.CLIENT_SECURE_INTAKE_OWNER_FIXTURE_ACKED,
    payload: { tab_scope: scope, folder_id: section.folder_id },
  });
}

export { isOwnerIntakeFixtureCommand };

export async function executeOwnerIntakeFixtureCommand(
  ctx: RequestContext,
  command: string,
  payload: Record<string, unknown>,
) {
  assertPlatformOwner(ctx);
  if (command === START_OWNER_INTAKE_FIXTURE_COMMAND) {
    const row = await ensureFixtureContext(ctx);
    const aggregate = await buildOwnerIntakeFixtureAggregateFromContext(ctx, row);
    return {
      ok: true as const,
      command,
      refreshed: {
        aggregate_key: 'owner_intake_fixture_aggregate',
        aggregate,
      },
    };
  }
  if (command === ACK_OWNER_INTAKE_FIXTURE_DOCUMENTS_COMMAND) {
    const scope = payload.tab_scope === 'capital_declaration' ? 'capital_declaration' : 'annual_report';
    const row = await loadContext();
    if (!row) throw badRequest('Owner intake fixture is not started');
    await ackFixtureScope(ctx, row, scope);
    const aggregate = await buildOwnerIntakeFixtureAggregateFromContext(ctx, row);
    return {
      ok: true as const,
      command,
      refreshed: {
        aggregate_key: 'owner_intake_fixture_aggregate',
        aggregate,
      },
    };
  }
  throw badRequest('Unknown owner intake fixture command');
}
