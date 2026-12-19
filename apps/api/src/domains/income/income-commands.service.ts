/**
 * INC-2 — Income named commands (customers, items, drafts).
 * No issuing, accounting, work engine, or docflow.
 */

import { supabaseAdmin } from '../../db/client.js';
import type { RequestContext } from '../../shared/context.js';
import { AUDIT_ACTIONS, writeAudit } from '../../shared/audit-events.js';
import { badRequest, forbidden, notFound } from '../../shared/errors.js';
import { throwIfSupabaseError } from '../../shared/supabase-errors.js';
import {
  assertRowMatchesIssuerScope,
  optionalJsonObject,
  optionalPriceReference,
  optionalString,
  optionalUuid,
  parseIncomeDocumentType,
  parseIncomeItemType,
  reqJsonArray,
  reqNonEmptyString,
  reqUuid,
  type ActiveIncomeIssuerScope,
} from './income.guards.js';
import {
  applySelectIncomeIssuerContext,
  buildIncomeWorkspaceContextAggregate,
} from './income-issuer-context.service.js';
import {
  activeIncomeIssuerScopeFromContextAggregate,
  assertIncomeEditPermission,
  assertIncomeIssuePermission,
  loadActiveIncomeIssuerScope,
} from './income-issuer-scope.service.js';
import {
  parseDraftPayloadBody,
  validateDraftAgainstDocumentTypeRules,
} from './income-document-draft.helpers.js';
import {
  assertDocumentTypeEnabled,
  findAvailableDocumentType,
  resolveAvailableDocumentTypes,
} from './income-document-types.resolver.js';
import { retryAccountingPostingForIssuedDocument } from './income-accounting-posting.service.js';
import { executeIssueIncomeDocument } from './income-document-issue.service.js';
import { logIncomeIssueStage, withIncomeIssueStage } from './income-issue-diagnostic.js';
import { executeIssueAndSendIncomeDocument } from './income-document-issue-and-send.service.js';
import { renderIncomeDocumentPdf } from './income-document-pdf.service.js';
import {
  buildIncomeWorkspaceAggregate,
  buildIncomeWorkspaceWizardPatchAggregate,
} from './income-workspace-aggregate.service.js';
import {
  createIncomeCommandTimings,
  logIncomeCommandTimings,
} from './income-command-timings.pure.js';
import { jsonByteLength } from '../../shared/observability.js';
import {
  insertSavedIncomeRecipient,
  loadIncomeRecipientById,
  searchIncomeRecipients,
  selectedFromSavedRow,
  type RecipientSearchOverlay,
} from './income-recipient.service.js';
import {
  DEFAULT_INCOME_CUSTOMER_PAYMENT_TERMS,
  parseIncomeCustomerPaymentTermsKey,
} from './income-customer-payment-terms.pure.js';
import {
  assertRecipientInputValid,
  parseRecipientInputBody,
  validateRecipientInputFields,
} from './income-recipient.validation.js';
import {
  beginIncomeWizardDocumentDraft,
  addIncomeDocumentLine,
  updateIncomeDocumentLine,
  deleteIncomeDocumentLine,
  reorderIncomeDocumentLines,
  saveIncomeDocumentDraft,
  resumeIncomeDocumentDraft,
  resumeIncomeDocumentDraftFromContext,
  generateIncomeDocumentPreview,
  updateIncomeDocumentDiscount,
  updateIncomeDocumentDraftSettings,
  updateIncomeDocumentNotes,
  updateIncomeDocumentAllocationNumber,
  updateIncomeDocumentDeliveryContact,
  loadWizardDraftRow,
  recipientOverlayForDraftRow,
  type WizardDraftOverlay,
} from './income-document-draft-editor.service.js';
import { executeSendIncomeDocumentByEmail } from './income-document-email-delivery.service.js';
import { buildIncomeDocumentEmailHistoryAggregate } from './income-document-email-history.service.js';
import { executeSendIncomeDocumentByDocflow } from './income-document-docflow-delivery.service.js';
import { buildIncomeDocumentDocflowSendAggregate } from './income-document-docflow-send.service.js';
import { buildIncomeIssuedDocumentViewAggregate } from './income-issued-document-view.service.js';
import { parseRecurringCycleReviewCommandContext } from '../work-engine/work-engine-invoice-retainer-cycle-draft-review-context.pure.js';
import { refreshRecurringCycleDraftReviewCase } from '../work-engine/work-engine-invoice-retainer-cycle-draft-review.service.js';
import { buildWorkEngineInvoiceRetainerSetupAggregate } from '../work-engine/work-engine-invoice-retainer.read-model.service.js';
import { buildWorkEngineInvoicesTabAggregate } from '../work-engine/work-engine-invoices-tab.read-model.service.js';
import { buildWorkEngineInvoicesClientDocumentsByTypeAggregate } from '../work-engine/work-engine-invoices-client-documents-by-type.read-model.service.js';
import {
  loadRecurringCycleReviewRefsByGeneratedDraft,
  resolveAndApplyIssuerScopeFromTrustedOfficeDraftIfNeeded,
  resolveAndApplyRecurringCycleIssueIssuerScope,
} from './income-recurring-cycle-issue-issuer-scope.service.js';
import { clientSuppliedUserSavedAt } from './income-document-draft-user-saved.pure.js';
import type { RecurringCycleReviewCommandContext } from '../work-engine/work-engine-invoice-retainer-cycle-draft-review-context.pure.js';
import type { WorkEngineRecurringCycleDraftReviewAggregate } from '../work-engine/work-engine-invoice-retainer.types.js';
import type { WorkEngineInvoiceRetainerSetupAggregate } from '../work-engine/work-engine-invoice-retainer.types.js';
import {
  executeUpdateIncomeDocumentBrandingProfile,
  executeUpdateIncomeDocumentBrandingProfilePreviewDraft,
  executeUploadIncomeDocumentLogo,
  executeUploadIncomeDocumentSignature,
} from './income-document-branding.commands.js';
import {
  INCOME_COMMAND_ADD_LINE,
  INCOME_COMMAND_BEGIN_WIZARD_DRAFT,
  INCOME_COMMAND_CANCEL_DRAFT,
  INCOME_COMMAND_DELETE_LINE,
  INCOME_COMMAND_ISSUE_DOCUMENT,
  INCOME_COMMAND_ISSUE_AND_SEND_DOCUMENT,
  INCOME_COMMAND_REORDER_LINES,
  INCOME_COMMAND_SAVE_DRAFT,
  INCOME_COMMAND_RESUME_DRAFT,
  INCOME_COMMAND_GENERATE_PREVIEW,
  INCOME_COMMAND_UPDATE_DISCOUNT,
  INCOME_COMMAND_UPDATE_BRANDING_PROFILE,
  INCOME_COMMAND_UPDATE_BRANDING_PROFILE_PREVIEW_DRAFT,
  INCOME_COMMAND_UPLOAD_DOCUMENT_LOGO,
  INCOME_COMMAND_UPLOAD_DOCUMENT_SIGNATURE,
  INCOME_COMMAND_SEARCH_RECIPIENTS,
  INCOME_COMMAND_SELECT_RECIPIENT,
  INCOME_COMMAND_SET_RECIPIENT_SNAPSHOT,
  INCOME_COMMAND_SAVE_RECIPIENT_FOR_FUTURE,
  INCOME_COMMAND_RETRY_ACCOUNTING_POSTING,
  INCOME_COMMAND_RETRY_PDF_RENDER,
  INCOME_COMMAND_SEND_DOCUMENT_BY_EMAIL,
  INCOME_COMMAND_SEND_DOCUMENT_BY_DOCFLOW,
  INCOME_COMMAND_CREATE_CUSTOMER,
  INCOME_COMMAND_CREATE_CUSTOMER_FOR_ISSUER,
  INCOME_COMMAND_UPDATE_CUSTOMER_FOR_ISSUER,
  INCOME_COMMAND_CREATE_DRAFT,
  INCOME_COMMAND_CREATE_ITEM,
  INCOME_COMMAND_CREATE_ONE_TIME_CUSTOMER,
  INCOME_COMMAND_SELECT_ISSUER,
  INCOME_COMMAND_UPDATE_DRAFT,
  INCOME_COMMAND_UPDATE_DRAFT_SETTINGS,
  INCOME_COMMAND_UPDATE_DELIVERY_CONTACT,
  INCOME_COMMAND_UPDATE_ALLOCATION_NUMBER,
  INCOME_COMMAND_UPDATE_LINE,
  INCOME_COMMAND_UPDATE_NOTES,
  INCOME_COMMAND_RECORD_DOCUMENT_PAYMENT,
  INCOME_COMMAND_CONVERT_DOCUMENT_TO_DRAFT,
  INCOME_COMMAND_CANCEL_PRELIMINARY_DOCUMENT,
  INCOME_COMMAND_BEGIN_EDIT_PRELIMINARY_DOCUMENT,
  INCOME_COMMAND_REOPEN_PRELIMINARY_DOCUMENT,
  INCOME_COMMAND_BEGIN_TAX_INVOICE_CREDIT,
  type IncomeCommandResponse,
  type IncomeCommandType,
  type IncomeBrandingPreviewDraftCommandResponse,
  type SelectIncomeIssuerContextCommandResponse,
} from './income.types.js';
import { executeRecordIncomeDocumentPayment } from './income-document-payment.service.js';
import {
  executeBeginEditIncomePreliminaryDocument,
  executeCancelIncomePreliminaryDocument,
  executeConvertIncomeDocumentToDraft,
  executeReopenIncomePreliminaryDocument,
} from './income-document-conversion.service.js';
import {
  assertCreditDraftIdentityLocked,
  executeBeginIncomeTaxInvoiceCredit,
} from './income-document-tax-invoice-credit.service.js';

const ALLOWED_COMMANDS = new Set<IncomeCommandType>([
  INCOME_COMMAND_SELECT_ISSUER,
  INCOME_COMMAND_CREATE_CUSTOMER,
  INCOME_COMMAND_CREATE_CUSTOMER_FOR_ISSUER,
  INCOME_COMMAND_UPDATE_CUSTOMER_FOR_ISSUER,
  INCOME_COMMAND_CREATE_ONE_TIME_CUSTOMER,
  INCOME_COMMAND_CREATE_ITEM,
  INCOME_COMMAND_CREATE_DRAFT,
  INCOME_COMMAND_UPDATE_DRAFT,
  INCOME_COMMAND_CANCEL_DRAFT,
  INCOME_COMMAND_ISSUE_DOCUMENT,
  INCOME_COMMAND_ISSUE_AND_SEND_DOCUMENT,
  INCOME_COMMAND_SEARCH_RECIPIENTS,
  INCOME_COMMAND_SELECT_RECIPIENT,
  INCOME_COMMAND_SET_RECIPIENT_SNAPSHOT,
  INCOME_COMMAND_SAVE_RECIPIENT_FOR_FUTURE,
  INCOME_COMMAND_RETRY_ACCOUNTING_POSTING,
  INCOME_COMMAND_RETRY_PDF_RENDER,
  INCOME_COMMAND_SEND_DOCUMENT_BY_EMAIL,
  INCOME_COMMAND_SEND_DOCUMENT_BY_DOCFLOW,
  INCOME_COMMAND_BEGIN_WIZARD_DRAFT,
  INCOME_COMMAND_ADD_LINE,
  INCOME_COMMAND_UPDATE_LINE,
  INCOME_COMMAND_DELETE_LINE,
  INCOME_COMMAND_REORDER_LINES,
  INCOME_COMMAND_UPDATE_DRAFT_SETTINGS,
  INCOME_COMMAND_UPDATE_NOTES,
  INCOME_COMMAND_UPDATE_ALLOCATION_NUMBER,
  INCOME_COMMAND_UPDATE_DELIVERY_CONTACT,
  INCOME_COMMAND_SAVE_DRAFT,
  INCOME_COMMAND_RESUME_DRAFT,
  INCOME_COMMAND_GENERATE_PREVIEW,
  INCOME_COMMAND_UPDATE_DISCOUNT,
  INCOME_COMMAND_UPDATE_BRANDING_PROFILE,
  INCOME_COMMAND_UPDATE_BRANDING_PROFILE_PREVIEW_DRAFT,
  INCOME_COMMAND_UPLOAD_DOCUMENT_LOGO,
  INCOME_COMMAND_UPLOAD_DOCUMENT_SIGNATURE,
  INCOME_COMMAND_RECORD_DOCUMENT_PAYMENT,
  INCOME_COMMAND_CONVERT_DOCUMENT_TO_DRAFT,
  INCOME_COMMAND_CANCEL_PRELIMINARY_DOCUMENT,
  INCOME_COMMAND_BEGIN_EDIT_PRELIMINARY_DOCUMENT,
  INCOME_COMMAND_REOPEN_PRELIMINARY_DOCUMENT,
  INCOME_COMMAND_BEGIN_TAX_INVOICE_CREDIT,
]);

async function commandResponse(
  ctx: RequestContext,
  command: IncomeCommandType,
  recipientOverlay: RecipientSearchOverlay = {},
  wizardDraftOverlay: WizardDraftOverlay = {},
): Promise<IncomeCommandResponse> {
  return {
    ok: true,
    command,
    income_workspace_aggregate: await buildIncomeWorkspaceAggregate(
      ctx,
      undefined,
      recipientOverlay,
      wizardDraftOverlay,
    ),
  };
}

function hasDraftIdInBody(body: Record<string, unknown>): boolean {
  const raw = body.draft_id;
  return raw !== null && raw !== undefined && String(raw).trim() !== '';
}

/**
 * Resolve authoritative issuer for wizard draft mutations.
 * Recurring cycle review / office generated drafts: trusted draft→cycle→profile.
 * Ordinary self drafts: leave active workspace scope unchanged.
 */
async function resolveIncomeWizardMutationIssuerScope(
  ctx: RequestContext,
  body: Record<string, unknown>,
): Promise<ActiveIncomeIssuerScope> {
  const review = parseRecurringCycleReviewCommandContext(body);
  if (review && hasDraftIdInBody(body)) {
    return resolveAndApplyRecurringCycleIssueIssuerScope(ctx, {
      draftId: reqUuid(body.draft_id, 'draft_id'),
      review,
    });
  }
  if (hasDraftIdInBody(body)) {
    const resolved = await resolveAndApplyIssuerScopeFromTrustedOfficeDraftIfNeeded(ctx, {
      draftId: reqUuid(body.draft_id, 'draft_id'),
    });
    if (resolved) return resolved;
  }
  return loadActiveIncomeIssuerScope(ctx);
}

async function refreshRecurringCycleDraftReviewMutationCase(params: {
  ctx: RequestContext;
  review: RecurringCycleReviewCommandContext;
  includeDraftListAggregates: boolean;
}): Promise<{
  reviewAggregate: WorkEngineRecurringCycleDraftReviewAggregate;
  setupAggregate: WorkEngineInvoiceRetainerSetupAggregate;
  invoicesTabAggregate: Awaited<ReturnType<typeof buildWorkEngineInvoicesTabAggregate>> | null;
  clientDocumentsByTypeAggregate: Awaited<
    ReturnType<typeof buildWorkEngineInvoicesClientDocumentsByTypeAggregate>
  > | null;
}> {
  const reviewAggregate = await refreshRecurringCycleDraftReviewCase({
    ctx: params.ctx,
    representedClientId: params.review.represented_client_id,
    profileId: params.review.profile_id,
    cycleId: params.review.cycle_id,
    generatedDraftId: params.review.generated_draft_id,
    periodKey: params.review.period_key,
    linkedWorkItemId: params.review.linked_work_item_id,
  });
  const orgId = params.ctx.organizationId;
  if (!orgId) throw badRequest('Organization context required');
  const { data: profile, error: profileErr } = await supabaseAdmin
    .from('income_recurring_document_profiles')
    .select('end_customer_id')
    .eq('organization_id', orgId)
    .eq('id', params.review.profile_id)
    .eq('represented_client_id', params.review.represented_client_id)
    .maybeSingle();
  throwIfSupabaseError(profileErr, 'loadRecurringProfileForDraftMutationRefresh');
  if (!profile) throw notFound('Recurring profile not found');

  const setupAggregate = await buildWorkEngineInvoiceRetainerSetupAggregate({
    ctx: params.ctx,
    representedClientId: params.review.represented_client_id,
    endCustomerId: String((profile as { end_customer_id: string }).end_customer_id),
    buildMode: 'schedule_refresh',
  });

  if (!params.includeDraftListAggregates) {
    return {
      reviewAggregate,
      setupAggregate,
      invoicesTabAggregate: null,
      clientDocumentsByTypeAggregate: null,
    };
  }

  const [invoicesTabAggregate, clientDocumentsByTypeAggregate] = await Promise.all([
    buildWorkEngineInvoicesTabAggregate({ ctx: params.ctx }),
    buildWorkEngineInvoicesClientDocumentsByTypeAggregate({
      ctx: params.ctx,
      representedClientId: params.review.represented_client_id,
      incomeCustomerId: String((profile as { end_customer_id: string }).end_customer_id),
      documentTypeKey: 'draft',
    }),
  ]);
  return {
    reviewAggregate,
    setupAggregate,
    invoicesTabAggregate,
    clientDocumentsByTypeAggregate,
  };
}

async function brandingCommandResponse(
  ctx: RequestContext,
  command: IncomeCommandType,
  body: Record<string, unknown>,
  run: (
    scope: ActiveIncomeIssuerScope,
    body: Record<string, unknown>,
  ) => Promise<WizardDraftOverlay>,
): Promise<IncomeCommandResponse> {
  const scope = await loadActiveIncomeIssuerScope(ctx);
  assertIncomeEditPermission(scope);
  const overlay = await run(scope, body);
  if (hasDraftIdInBody(body)) {
    return wizardDraftCommandResponse(ctx, command, scope, {}, overlay, 'preview');
  }
  const income_workspace_aggregate = await buildIncomeWorkspaceAggregate(ctx, scope, {}, overlay);
  return {
    ok: true,
    command,
    income_workspace_aggregate,
    meta: { workspace_aggregate_mode: 'full' },
  };
}

async function wizardDraftCommandResponse(
  _ctx: RequestContext,
  command: IncomeCommandType,
  scope: ActiveIncomeIssuerScope,
  recipientOverlay: RecipientSearchOverlay,
  wizardDraftOverlay: WizardDraftOverlay,
  startingStepKey: string | null = null,
): Promise<IncomeCommandResponse> {
  const timings = createIncomeCommandTimings();
  const income_workspace_aggregate = await buildIncomeWorkspaceWizardPatchAggregate(
    scope,
    wizardDraftOverlay,
    recipientOverlay,
    startingStepKey,
    { includeBrandingProfile: false },
  );
  timings.mark('wizard_patch_aggregate_ms');
  const command_timings = timings.snapshot();
  const branding = (income_workspace_aggregate as { document_branding_profile?: { studio_live_preview?: unknown } })
    .document_branding_profile;
  logIncomeCommandTimings(command, command_timings, {
    serialized_workspace_bytes: jsonByteLength(income_workspace_aggregate),
    has_studio_live_preview: Boolean(
      (income_workspace_aggregate as { studio_live_preview?: unknown }).studio_live_preview ??
        branding?.studio_live_preview,
    ),
  });
  return {
    ok: true,
    command,
    // Wizard mutations already carry document_details_step; FE merge preserves prior
    // document_branding_profile. Skip a second expensive branding/studio rebuild.
    income_workspace_aggregate,
    meta: { workspace_aggregate_mode: 'wizard_patch', command_timings },
  };
}

async function recipientCommandResponse(
  ctx: RequestContext,
  command: IncomeCommandType,
  scope: ActiveIncomeIssuerScope,
  overlay: RecipientSearchOverlay,
): Promise<IncomeCommandResponse> {
  return {
    ok: true,
    command,
    income_workspace_aggregate: await buildIncomeWorkspaceAggregate(ctx, scope, overlay),
  };
}

async function selectIssuerContextCommandResponse(
  ctx: RequestContext,
): Promise<SelectIncomeIssuerContextCommandResponse> {
  const income_workspace_context_aggregate = await buildIncomeWorkspaceContextAggregate(ctx);
  const scope = activeIncomeIssuerScopeFromContextAggregate(income_workspace_context_aggregate);
  const income_workspace_aggregate = await buildIncomeWorkspaceAggregate(ctx, scope);
  return {
    ok: true,
    command: INCOME_COMMAND_SELECT_ISSUER,
    income_workspace_context_aggregate,
    income_workspace_aggregate,
  };
}

async function loadIncomeCustomerInScope(
  scope: ActiveIncomeIssuerScope,
  customerId: string,
): Promise<{
  id: string;
  organization_id: string;
  issuer_business_id: string;
  represented_client_id: string | null;
  status: string;
}> {
  const { data, error } = await supabaseAdmin
    .from('income_customers')
    .select('id, organization_id, issuer_business_id, represented_client_id, status')
    .eq('id', customerId)
    .eq('organization_id', scope.org_id)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw notFound('Income customer not found');
  const row = data as {
    id: string;
    organization_id: string;
    issuer_business_id: string;
    represented_client_id: string | null;
    status: string;
  };
  assertRowMatchesIssuerScope(scope, row);
  if (row.status !== 'active') throw badRequest('Income customer is not active');
  return row;
}

async function loadDraftInScope(
  scope: ActiveIncomeIssuerScope,
  draftId: string,
): Promise<{
  id: string;
  organization_id: string;
  issuer_business_id: string;
  represented_client_id: string | null;
  status: string;
  document_settings_json: unknown;
}> {
  const { data, error } = await supabaseAdmin
    .from('income_document_drafts')
    .select('id, organization_id, issuer_business_id, represented_client_id, status, document_settings_json')
    .eq('id', draftId)
    .eq('organization_id', scope.org_id)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw notFound('Income document draft not found');
  const row = data as {
    id: string;
    organization_id: string;
    issuer_business_id: string;
    represented_client_id: string | null;
    status: string;
    document_settings_json: unknown;
  };
  assertRowMatchesIssuerScope(scope, row);
  return row;
}

async function insertIncomeCustomer(
  scope: ActiveIncomeIssuerScope,
  body: Record<string, unknown>,
  isOneTime: boolean,
  auditAction: string,
): Promise<{ id: string }> {
  assertIncomeEditPermission(scope);
  const display_name = reqNonEmptyString(body.display_name, 'display_name');
  const default_payment_terms =
    'default_payment_terms' in body
      ? parseIncomeCustomerPaymentTermsKey(body.default_payment_terms)
      : DEFAULT_INCOME_CUSTOMER_PAYMENT_TERMS;
  const { data, error } = await supabaseAdmin
    .from('income_customers')
    .insert({
      organization_id: scope.org_id,
      represented_client_id: scope.represented_client_id,
      issuer_business_id: scope.issuer_business_id,
      display_name,
      phone: optionalString(body.phone),
      email: optionalString(body.email),
      tax_id: optionalString(body.tax_id),
      address_json: optionalJsonObject(body.address_json, 'address_json'),
      default_payment_terms,
      is_one_time: isOneTime,
      status: 'active',
      created_by_user_id: scope.actor_user_id,
    })
    .select('id')
    .single();
  if (error) throw error;
  const row = data as { id: string };
  await writeAudit({
    organizationId: scope.org_id,
    actorUserId: scope.actor_user_id,
    moduleCode: 'income',
    entityType: 'income_customer',
    entityId: row.id,
    action: auditAction,
    payload: { display_name, is_one_time: isOneTime, issuer_business_id: scope.issuer_business_id },
  });
  return row;
}

async function executeUpdateIncomeCustomerForIssuer(
  ctx: RequestContext,
  body: Record<string, unknown>,
): Promise<IncomeCommandResponse> {
  const scope = await loadActiveIncomeIssuerScope(ctx);
  assertIncomeEditPermission(scope);
  const income_customer_id = reqUuid(body.income_customer_id, 'income_customer_id');
  await loadIncomeCustomerInScope(scope, income_customer_id);

  const patch: Record<string, unknown> = {};
  if ('display_name' in body) {
    patch.display_name = reqNonEmptyString(body.display_name, 'display_name');
  }
  if ('phone' in body) {
    patch.phone = optionalString(body.phone);
  }
  if ('email' in body) {
    patch.email = optionalString(body.email);
  }
  if ('tax_id' in body) {
    patch.tax_id = optionalString(body.tax_id);
  }
  if ('default_payment_terms' in body) {
    patch.default_payment_terms = parseIncomeCustomerPaymentTermsKey(body.default_payment_terms);
  }
  if (Object.keys(patch).length === 0) {
    throw badRequest('At least one customer field is required');
  }

  const { error } = await supabaseAdmin
    .from('income_customers')
    .update(patch)
    .eq('id', income_customer_id)
    .eq('organization_id', scope.org_id);
  if (error) throw error;

  await writeAudit({
    organizationId: scope.org_id,
    actorUserId: scope.actor_user_id,
    moduleCode: 'income',
    entityType: 'income_customer',
    entityId: income_customer_id,
    action: AUDIT_ACTIONS.INCOME_CUSTOMER_UPDATED,
    payload: {
      issuer_business_id: scope.issuer_business_id,
      represented_client_id: scope.represented_client_id,
      fields: Object.keys(patch),
    },
  });

  return commandResponse(ctx, INCOME_COMMAND_UPDATE_CUSTOMER_FOR_ISSUER);
}

async function executeCreateIncomeItem(
  ctx: RequestContext,
  body: Record<string, unknown>,
): Promise<void> {
  const scope = await loadActiveIncomeIssuerScope(ctx);
  assertIncomeEditPermission(scope);
  const item_type = parseIncomeItemType(body.item_type);
  const name = reqNonEmptyString(body.name, 'name');
  const { error } = await supabaseAdmin.from('income_items').insert({
    organization_id: scope.org_id,
    represented_client_id: scope.represented_client_id,
    issuer_business_id: scope.issuer_business_id,
    item_type,
    name,
    description: optionalString(body.description),
    default_unit_price_reference: optionalPriceReference(body.default_unit_price_reference),
    currency: optionalString(body.currency) ?? 'ILS',
    active: true,
    created_by_user_id: scope.actor_user_id,
  });
  if (error) throw error;
  await writeAudit({
    organizationId: scope.org_id,
    actorUserId: scope.actor_user_id,
    moduleCode: 'income',
    entityType: 'income_item',
    action: AUDIT_ACTIONS.INCOME_ITEM_CREATED,
    payload: { name, item_type, issuer_business_id: scope.issuer_business_id },
  });
}

async function executeCreateDraft(ctx: RequestContext, body: Record<string, unknown>): Promise<void> {
  if (clientSuppliedUserSavedAt(body)) {
    throw badRequest('user_saved_at cannot be set by client', 'VALIDATION_ERROR');
  }
  const scope = await loadActiveIncomeIssuerScope(ctx);
  assertIncomeEditPermission(scope);
  const { available_document_types } = await resolveAvailableDocumentTypes(scope.org_id, scope);
  const payload = parseDraftPayloadBody(
    body,
    parseIncomeDocumentType,
    optionalUuid,
    reqJsonArray,
  );
  assertDocumentTypeEnabled(available_document_types, payload.document_type);
  const docType = findAvailableDocumentType(available_document_types, payload.document_type!);
  if (!docType) throw badRequest('document_type is invalid');

  if (payload.income_customer_id) {
    await loadIncomeCustomerInScope(scope, payload.income_customer_id);
  }

  const { validation_warnings_json, draft_totals_preview_json } =
    await validateDraftAgainstDocumentTypeRules(payload, docType);

  const { error } = await supabaseAdmin.from('income_document_drafts').insert({
    organization_id: scope.org_id,
    represented_client_id: scope.represented_client_id,
    issuer_business_id: scope.issuer_business_id,
    actor_user_id: scope.actor_user_id,
    acting_mode: scope.acting_mode,
    document_type: payload.document_type,
    income_customer_id: payload.income_customer_id,
    one_time_customer_snapshot_json: payload.one_time_customer_snapshot_json,
    draft_lines_json: payload.draft_lines_json,
    payment_terms_json: payload.payment_terms_json,
    due_date: payload.due_date,
    document_date: payload.document_date,
    payment_received_json: payload.payment_received_json,
    notes: payload.notes,
    currency: payload.currency,
    language: payload.language,
    draft_totals_preview_json,
    validation_warnings_json,
    status: 'draft',
    // Explicit create_income_document_draft is a user-saved draft (listable as טיוטה).
    user_saved_at: new Date().toISOString(),
  });
  if (error) throw error;
  await writeAudit({
    organizationId: scope.org_id,
    actorUserId: scope.actor_user_id,
    moduleCode: 'income',
    entityType: 'income_document_draft',
    action: AUDIT_ACTIONS.INCOME_DOCUMENT_DRAFT_CREATED,
    payload: {
      document_type: payload.document_type,
      income_customer_id: payload.income_customer_id,
      issuer_business_id: scope.issuer_business_id,
      line_count: payload.draft_lines_json.length,
    },
  });
}

async function executeUpdateDraft(ctx: RequestContext, body: Record<string, unknown>): Promise<void> {
  const scope = await loadActiveIncomeIssuerScope(ctx);
  assertIncomeEditPermission(scope);
  const draft_id = reqUuid(body.draft_id, 'draft_id');
  const existing = await loadDraftInScope(scope, draft_id);
  if (existing.status === 'cancelled') {
    throw badRequest('Cannot update a cancelled draft');
  }
  if (existing.status === 'issued') {
    throw badRequest('Cannot update an issued draft');
  }

  const { available_document_types } = await resolveAvailableDocumentTypes(scope.org_id, scope);
  const payload = parseDraftPayloadBody(
    body,
    parseIncomeDocumentType,
    optionalUuid,
    reqJsonArray,
  );
  assertDocumentTypeEnabled(available_document_types, payload.document_type);
  const docType = findAvailableDocumentType(available_document_types, payload.document_type!);
  if (!docType) throw badRequest('document_type is invalid');

  if (payload.income_customer_id) {
    await loadIncomeCustomerInScope(scope, payload.income_customer_id);
  }
  assertCreditDraftIdentityLocked({
    documentSettingsJson: existing.document_settings_json,
    documentType: payload.document_type,
    incomeCustomerId: payload.income_customer_id,
    currency: (payload as { currency?: string | null }).currency,
  });

  const { validation_warnings_json, draft_totals_preview_json } =
    await validateDraftAgainstDocumentTypeRules(payload, docType);

  const { error } = await supabaseAdmin
    .from('income_document_drafts')
    .update({
      document_type: payload.document_type,
      income_customer_id: payload.income_customer_id,
      one_time_customer_snapshot_json: payload.one_time_customer_snapshot_json,
      draft_lines_json: payload.draft_lines_json,
      payment_terms_json: payload.payment_terms_json,
      due_date: payload.due_date,
      document_date: payload.document_date,
      payment_received_json: payload.payment_received_json,
      notes: payload.notes,
      currency: payload.currency,
      language: payload.language,
      draft_totals_preview_json,
      validation_warnings_json,
    })
    .eq('id', draft_id)
    .eq('organization_id', scope.org_id);
  if (error) throw error;

  await writeAudit({
    organizationId: scope.org_id,
    actorUserId: scope.actor_user_id,
    moduleCode: 'income',
    entityType: 'income_document_draft',
    entityId: draft_id,
    action: AUDIT_ACTIONS.INCOME_DOCUMENT_DRAFT_UPDATED,
    payload: {
      document_type: payload.document_type,
      income_customer_id: payload.income_customer_id,
      line_count: payload.draft_lines_json.length,
    },
  });
}

async function executeCancelDraft(ctx: RequestContext, body: Record<string, unknown>): Promise<void> {
  const scope = await loadActiveIncomeIssuerScope(ctx);
  assertIncomeEditPermission(scope);
  const draft_id = reqUuid(body.draft_id, 'draft_id');
  const reason = optionalString(body.reason);
  const existing = await loadDraftInScope(scope, draft_id);
  if (existing.status === 'cancelled') {
    throw badRequest('Draft is already cancelled');
  }
  if (existing.status === 'issued') {
    throw badRequest('Cannot cancel an issued draft');
  }

  const { error } = await supabaseAdmin
    .from('income_document_drafts')
    .update({
      status: 'cancelled',
      cancelled_at: new Date().toISOString(),
      cancelled_by_user_id: scope.actor_user_id,
    })
    .eq('id', draft_id)
    .eq('organization_id', scope.org_id);
  if (error) throw error;

  await writeAudit({
    organizationId: scope.org_id,
    actorUserId: scope.actor_user_id,
    moduleCode: 'income',
    entityType: 'income_document_draft',
    entityId: draft_id,
    action: AUDIT_ACTIONS.INCOME_DOCUMENT_DRAFT_CANCELLED,
    payload: { reason, issuer_business_id: scope.issuer_business_id },
  });
}

export async function executeIncomeCommand(
  ctx: RequestContext,
  body: Record<string, unknown>,
  auditMeta?: { ipAddress?: string | null; userAgent?: string | null },
): Promise<
  IncomeCommandResponse | SelectIncomeIssuerContextCommandResponse | IncomeBrandingPreviewDraftCommandResponse
> {
  const command = String(body.command ?? '').trim() as IncomeCommandType;
  if (!command) throw badRequest('command is required');
  if (!ALLOWED_COMMANDS.has(command)) {
    throw badRequest(`Unknown income command: ${command}`);
  }

  if (command === INCOME_COMMAND_SELECT_ISSUER) {
    await applySelectIncomeIssuerContext(ctx, body, auditMeta);
    return selectIssuerContextCommandResponse(ctx);
  }

  if (command === INCOME_COMMAND_CREATE_CUSTOMER) {
    const scope = await loadActiveIncomeIssuerScope(ctx);
    await insertIncomeCustomer(scope, body, false, AUDIT_ACTIONS.INCOME_CUSTOMER_CREATED);
    return commandResponse(ctx, command);
  }

  if (command === INCOME_COMMAND_CREATE_CUSTOMER_FOR_ISSUER) {
    const scope = await loadActiveIncomeIssuerScope(ctx);
    await insertIncomeCustomer(scope, body, false, AUDIT_ACTIONS.INCOME_CUSTOMER_CREATED);
    return commandResponse(ctx, command);
  }

  if (command === INCOME_COMMAND_UPDATE_CUSTOMER_FOR_ISSUER) {
    return executeUpdateIncomeCustomerForIssuer(ctx, body);
  }

  if (command === INCOME_COMMAND_CREATE_ONE_TIME_CUSTOMER) {
    const scope = await loadActiveIncomeIssuerScope(ctx);
    await insertIncomeCustomer(scope, body, true, AUDIT_ACTIONS.INCOME_ONE_TIME_CUSTOMER_CREATED);
    return commandResponse(ctx, command);
  }

  if (command === INCOME_COMMAND_CREATE_ITEM) {
    await executeCreateIncomeItem(ctx, body);
    return commandResponse(ctx, command);
  }

  if (command === INCOME_COMMAND_CREATE_DRAFT) {
    await executeCreateDraft(ctx, body);
    return commandResponse(ctx, command);
  }

  if (command === INCOME_COMMAND_UPDATE_DRAFT) {
    await executeUpdateDraft(ctx, body);
    return commandResponse(ctx, command);
  }

  if (command === INCOME_COMMAND_CANCEL_DRAFT) {
    await executeCancelDraft(ctx, body);
    return commandResponse(ctx, command);
  }

  if (command === INCOME_COMMAND_SEARCH_RECIPIENTS) {
    const scope = await loadActiveIncomeIssuerScope(ctx);
    assertIncomeEditPermission(scope);
    const query = String(body.query ?? '').trim();
    const search_results = await searchIncomeRecipients(scope, query);
    return recipientCommandResponse(ctx, command, scope, {
      search_query: query,
      search_results,
    });
  }

  if (command === INCOME_COMMAND_SELECT_RECIPIENT) {
    const scope = await loadActiveIncomeIssuerScope(ctx);
    assertIncomeEditPermission(scope);
    const income_customer_id = reqUuid(body.income_customer_id, 'income_customer_id');
    const row = await loadIncomeRecipientById(scope, income_customer_id);
    if (!row) {
      throw notFound(
        'Income recipient not found for the active issuer. Refresh the list and try again.',
        'INCOME_RECIPIENT_NOT_FOUND',
      );
    }
    const overlay: RecipientSearchOverlay = {
      selected: selectedFromSavedRow(row),
    };
    const searchQuery = String(body.search_query ?? '').trim();
    if (searchQuery) overlay.search_query = searchQuery;
    return recipientCommandResponse(ctx, command, scope, overlay);
  }

  if (command === INCOME_COMMAND_SET_RECIPIENT_SNAPSHOT) {
    // Product rule: newly entered document recipients are always canonical income_customers.
    // Snapshot-only identity is not used for the normal create path (legacy issued docs may still store snapshots).
    const scope = await loadActiveIncomeIssuerScope(ctx);
    assertIncomeEditPermission(scope);
    const fields = parseRecipientInputBody(body);
    const field_errors = validateRecipientInputFields(fields);
    if (Object.keys(field_errors).length > 0) {
      return recipientCommandResponse(ctx, command, scope, { field_errors, selected: null });
    }
    const row = await insertSavedIncomeRecipient(scope, fields, scope.actor_user_id);
    await writeAudit({
      organizationId: scope.org_id,
      actorUserId: scope.actor_user_id,
      moduleCode: 'income',
      entityType: 'income_customer',
      entityId: row.income_customer_id,
      action: AUDIT_ACTIONS.INCOME_CUSTOMER_CREATED,
      payload: {
        display_name: fields.display_name,
        is_one_time: false,
        issuer_business_id: scope.issuer_business_id,
        represented_client_id: scope.represented_client_id,
        via: INCOME_COMMAND_SET_RECIPIENT_SNAPSHOT,
      },
    });
    return recipientCommandResponse(ctx, command, scope, {
      selected: selectedFromSavedRow(row),
      field_errors: {},
    });
  }

  if (command === INCOME_COMMAND_SAVE_RECIPIENT_FOR_FUTURE) {
    const scope = await loadActiveIncomeIssuerScope(ctx);
    assertIncomeEditPermission(scope);
    const fields = assertRecipientInputValid(body);
    const row = await insertSavedIncomeRecipient(scope, fields, scope.actor_user_id);
    await writeAudit({
      organizationId: scope.org_id,
      actorUserId: scope.actor_user_id,
      moduleCode: 'income',
      entityType: 'income_customer',
      entityId: row.income_customer_id,
      action: AUDIT_ACTIONS.INCOME_CUSTOMER_CREATED,
      payload: {
        display_name: fields.display_name,
        is_one_time: false,
        issuer_business_id: scope.issuer_business_id,
        represented_client_id: scope.represented_client_id,
        save_for_future: true,
      },
    });
    return recipientCommandResponse(ctx, command, scope, {
      selected: selectedFromSavedRow(row),
      field_errors: {},
    });
  }

  if (command === INCOME_COMMAND_RECORD_DOCUMENT_PAYMENT) {
    return executeRecordIncomeDocumentPayment(ctx, body);
  }

  if (command === INCOME_COMMAND_CONVERT_DOCUMENT_TO_DRAFT) {
    return executeConvertIncomeDocumentToDraft(ctx, body);
  }

  if (command === INCOME_COMMAND_CANCEL_PRELIMINARY_DOCUMENT) {
    return executeCancelIncomePreliminaryDocument(ctx, body);
  }

  if (command === INCOME_COMMAND_REOPEN_PRELIMINARY_DOCUMENT) {
    return executeReopenIncomePreliminaryDocument(ctx, body);
  }

  if (command === INCOME_COMMAND_BEGIN_EDIT_PRELIMINARY_DOCUMENT) {
    return executeBeginEditIncomePreliminaryDocument(ctx, body);
  }

  if (command === INCOME_COMMAND_BEGIN_TAX_INVOICE_CREDIT) {
    return executeBeginIncomeTaxInvoiceCredit(ctx, body);
  }

  if (command === INCOME_COMMAND_ISSUE_DOCUMENT) {
    const issueResult = await executeIssueIncomeDocument(ctx, body);
    const orgId = ctx.organizationId;
    if (!orgId) throw badRequest('Organization context required');
    const draftId = reqUuid(body.draft_id, 'draft_id');
    const reviewContext =
      parseRecurringCycleReviewCommandContext(body) ??
      (await loadRecurringCycleReviewRefsByGeneratedDraft({
        orgId,
        draftId,
      }));
    if (reviewContext) {
      issueResult.diagnostic.recurring_cycle_id =
        issueResult.diagnostic.recurring_cycle_id ?? reviewContext.cycle_id;
      issueResult.diagnostic.issued_document_id = issueResult.issuedDocumentId;
      const reviewAggregate = await withIncomeIssueStage(
        issueResult.diagnostic,
        {
          started: 'refreshed_case_started',
          completed: 'refreshed_case_completed',
          failing_stage: 'refreshed_case',
        },
        async () => {
          const refreshed = await refreshRecurringCycleDraftReviewCase({
            ctx,
            representedClientId: reviewContext.represented_client_id,
            profileId: reviewContext.profile_id,
            cycleId: reviewContext.cycle_id,
            generatedDraftId: reviewContext.generated_draft_id,
            periodKey: reviewContext.period_key,
            linkedWorkItemId: reviewContext.linked_work_item_id,
            issuedDocumentId: issueResult.issuedDocumentId,
          });
          const { data: profile, error: profileErr } = await supabaseAdmin
            .from('income_recurring_document_profiles')
            .select('end_customer_id')
            .eq('organization_id', orgId)
            .eq('id', reviewContext.profile_id)
            .eq('represented_client_id', reviewContext.represented_client_id)
            .maybeSingle();
          throwIfSupabaseError(profileErr, 'loadRecurringProfileForIssueRefresh');
          if (!profile) throw notFound('Recurring profile not found');
          // Affected open UI after retainer review issue: review + schedule (setup).
          // Do NOT rebuild invoices-tab / by-type lists (not open; counters refresh on next read).
          const setupAggregate = await buildWorkEngineInvoiceRetainerSetupAggregate({
            ctx,
            representedClientId: reviewContext.represented_client_id,
            endCustomerId: String((profile as { end_customer_id: string }).end_customer_id),
            buildMode: 'schedule_refresh',
          });
          return {
            reviewAggregate: refreshed,
            setupAggregate,
          };
        },
      );
      logIncomeIssueStage(issueResult.diagnostic, 'issue_command_completed', {
        duration_ms: Date.now() - issueResult.diagnostic.command_started_ms,
      });
      return {
        ok: true,
        command,
        income_workspace_aggregate: reviewAggregate.reviewAggregate.income_workspace_aggregate,
        work_engine_recurring_cycle_draft_review_aggregate: reviewAggregate.reviewAggregate,
        work_engine_invoice_retainer_setup_aggregate: reviewAggregate.setupAggregate,
        issue_result: issueResult.issue_result,
        meta: {
          idempotent_replay: issueResult.idempotentReplay,
          income_document_id: issueResult.issuedDocumentId,
          pdf_render_status: issueResult.issue_result.pdf_render_status,
        },
      };
    }

    // Non-cycle issue: workspace truth only. Optional retainer setup refresh when open Setup UI
    // sends end_customer_id (no invoices-tab / by-type rebuild).
    const response = await withIncomeIssueStage(
      issueResult.diagnostic,
      {
        started: 'refreshed_case_started',
        completed: 'refreshed_case_completed',
        failing_stage: 'refreshed_case',
      },
      async () => {
        const base = await commandResponse(ctx, command);
        const endCustomerId = optionalUuid(body.end_customer_id, 'end_customer_id');
        const representedClientId =
          base.income_workspace_aggregate?.issuer_context?.represented_client_id ?? null;
        if (issueResult.issue_result.document_type_key === 'credit_tax_invoice') {
          const issuedYear = Number(
            String(issueResult.issue_result.issued_date ?? '').slice(0, 4),
          );
          const year = Number.isFinite(issuedYear) && issuedYear > 0 ? issuedYear : new Date().getFullYear();
          // invoices-tab aggregate embeds client_document_management_panel (לא שולם).
          // documents-by-type for credit_tax_invoice refreshes credit counters/list.
          // Ledger card is opened via its own aggregate GET when the modal opens (not open in this flow).
          const [invoicesTab, documentsByType] = await Promise.all([
            buildWorkEngineInvoicesTabAggregate({ ctx }),
            representedClientId
              ? buildWorkEngineInvoicesClientDocumentsByTypeAggregate({
                  ctx,
                  representedClientId,
                  incomeCustomerId: endCustomerId,
                  documentTypeKey: 'credit_tax_invoice',
                  year,
                })
              : Promise.resolve(null),
          ]);
          return {
            ...base,
            work_engine_invoices_tab_aggregate: invoicesTab,
            work_engine_invoices_client_documents_by_type_aggregate: documentsByType ?? undefined,
          };
        }
        if (endCustomerId && representedClientId) {
          const setupAggregate = await buildWorkEngineInvoiceRetainerSetupAggregate({
            ctx,
            representedClientId,
            endCustomerId,
            buildMode: 'schedule_refresh',
          });
          return {
            ...base,
            work_engine_invoice_retainer_setup_aggregate: setupAggregate,
          };
        }
        return base;
      },
    );
    logIncomeIssueStage(issueResult.diagnostic, 'issue_command_completed', {
      duration_ms: Date.now() - issueResult.diagnostic.command_started_ms,
    });
    return {
      ...response,
      issue_result: issueResult.issue_result,
      meta: {
        idempotent_replay: issueResult.idempotentReplay,
        income_document_id: issueResult.issuedDocumentId,
        pdf_render_status: issueResult.issue_result.pdf_render_status,
      },
    };
  }

  if (command === INCOME_COMMAND_ISSUE_AND_SEND_DOCUMENT) {
    const orchestrationResult = await executeIssueAndSendIncomeDocument(ctx, body);
    const reviewContext = parseRecurringCycleReviewCommandContext(body);
    const deliveryOutcome = {
      status:
        orchestrationResult.deliveryResult === 'sent'
          ? ('sent' as const)
          : orchestrationResult.deliveryResult === 'failed'
            ? ('failed' as const)
            : ('not_attempted' as const),
      failure_reason: orchestrationResult.failureReason,
      delivery_attempt_id: orchestrationResult.deliveryAttemptId,
    };
    if (reviewContext) {
      const reviewAggregate = await refreshRecurringCycleDraftReviewCase({
        ctx,
        representedClientId: reviewContext.represented_client_id,
        profileId: reviewContext.profile_id,
        cycleId: reviewContext.cycle_id,
        generatedDraftId: reviewContext.generated_draft_id,
        periodKey: reviewContext.period_key,
        linkedWorkItemId: reviewContext.linked_work_item_id,
        issuedDocumentId: orchestrationResult.issuedDocumentId,
        deliveryOutcome,
      });
      return {
        ok: true,
        command,
        income_workspace_aggregate: reviewAggregate.income_workspace_aggregate,
        work_engine_recurring_cycle_draft_review_aggregate: reviewAggregate,
        meta: {
          idempotent_replay: orchestrationResult.idempotentReplay,
          income_document_id: orchestrationResult.issuedDocumentId,
          delivery_attempt_id: orchestrationResult.deliveryAttemptId ?? undefined,
          delivery_result:
            orchestrationResult.deliveryResult === 'not_attempted'
              ? undefined
              : orchestrationResult.deliveryResult,
          failure_reason: orchestrationResult.failureReason ?? undefined,
        },
      };
    }
    const response = await commandResponse(ctx, command);
    return {
      ...response,
      meta: {
        idempotent_replay: orchestrationResult.idempotentReplay,
        income_document_id: orchestrationResult.issuedDocumentId,
        delivery_attempt_id: orchestrationResult.deliveryAttemptId ?? undefined,
        delivery_result:
          orchestrationResult.deliveryResult === 'not_attempted'
            ? undefined
            : orchestrationResult.deliveryResult,
        failure_reason: orchestrationResult.failureReason ?? undefined,
      },
    };
  }

  if (command === INCOME_COMMAND_RETRY_ACCOUNTING_POSTING) {
    const scope = await loadActiveIncomeIssuerScope(ctx);
    assertIncomeIssuePermission(scope);
    const income_document_id = reqUuid(body.income_document_id, 'income_document_id');
    await retryAccountingPostingForIssuedDocument(ctx, scope.org_id, income_document_id);
    return commandResponse(ctx, command);
  }

  if (command === INCOME_COMMAND_RETRY_PDF_RENDER) {
    const scope = await loadActiveIncomeIssuerScope(ctx);
    assertIncomeIssuePermission(scope);
    const income_document_id = reqUuid(body.income_document_id, 'income_document_id');
    const pdfResult = await renderIncomeDocumentPdf(ctx, scope.org_id, income_document_id);
    const [response, income_document_docflow_send_aggregate, income_issued_document_view_aggregate] =
      await Promise.all([
        commandResponse(ctx, command),
        buildIncomeDocumentDocflowSendAggregate({ ctx, incomeDocumentId: income_document_id }),
        buildIncomeIssuedDocumentViewAggregate({ ctx, incomeDocumentId: income_document_id }),
      ]);
    return {
      ...response,
      income_document_docflow_send_aggregate,
      income_issued_document_view_aggregate,
      meta: {
        income_document_id,
        pdf_render_status:
          pdfResult.pdf_render_status === 'rendered' ||
          pdfResult.pdf_render_status === 'failed' ||
          pdfResult.pdf_render_status === 'pending'
            ? pdfResult.pdf_render_status
            : undefined,
      },
    };
  }

  if (command === INCOME_COMMAND_SEND_DOCUMENT_BY_EMAIL) {
    const sendResult = await executeSendIncomeDocumentByEmail(ctx, body);
    const incomeDocumentId = reqUuid(body.income_document_id, 'income_document_id');
    const [response, income_document_email_history_aggregate] = await Promise.all([
      commandResponse(ctx, command),
      buildIncomeDocumentEmailHistoryAggregate({ ctx, incomeDocumentId }),
    ]);
    return {
      ...response,
      income_document_email_history_aggregate,
      meta: {
        idempotent_replay: sendResult.idempotentReplay,
        income_document_id: incomeDocumentId,
        delivery_attempt_id: sendResult.deliveryAttemptId,
        delivery_result: sendResult.deliveryResult,
        provider_message_id: sendResult.providerMessageId,
        failure_reason: sendResult.failureReason,
      },
    };
  }

  if (command === INCOME_COMMAND_SEND_DOCUMENT_BY_DOCFLOW) {
    const sendResult = await executeSendIncomeDocumentByDocflow(ctx, body);
    const incomeDocumentId = reqUuid(body.income_document_id, 'income_document_id');
    const [response, income_document_docflow_send_aggregate, income_issued_document_view_aggregate] =
      await Promise.all([
        commandResponse(ctx, command),
        buildIncomeDocumentDocflowSendAggregate({ ctx, incomeDocumentId }),
        buildIncomeIssuedDocumentViewAggregate({ ctx, incomeDocumentId }),
      ]);
    return {
      ...response,
      income_document_docflow_send_aggregate,
      income_issued_document_view_aggregate,
      meta: {
        idempotent_replay: sendResult.idempotentReplay,
        income_document_id: incomeDocumentId,
        delivery_attempt_id: sendResult.deliveryAttemptId,
        delivery_result: sendResult.deliveryResult,
        docflow_thread_id: sendResult.docflowThreadId,
        docflow_message_id: sendResult.docflowMessageId,
        failure_reason: sendResult.failureReason,
      },
    };
  }

  if (command === INCOME_COMMAND_BEGIN_WIZARD_DRAFT) {
    if (clientSuppliedUserSavedAt(body)) {
      throw badRequest('user_saved_at cannot be set by client', 'VALIDATION_ERROR');
    }
    const scope = await loadActiveIncomeIssuerScope(ctx);
    assertIncomeEditPermission(scope);
    const { wizardOverlay, recipientOverlay } = await beginIncomeWizardDocumentDraft(scope, body, {});
    return wizardDraftCommandResponse(ctx, command, scope, recipientOverlay, wizardOverlay);
  }
  if (command === INCOME_COMMAND_RESUME_DRAFT) {
    const resumed = await resumeIncomeDocumentDraftFromContext(ctx, body);
    return wizardDraftCommandResponse(
      ctx,
      command,
      resumed.scope,
      resumed.result.recipientOverlay,
      resumed.result.wizardOverlay,
      resumed.result.starting_step_key,
    );
  }

  const wizardDraftCmd = async (
    runner: (scope: ActiveIncomeIssuerScope, body: Record<string, unknown>) => Promise<WizardDraftOverlay>,
  ): Promise<IncomeCommandResponse> => {
    const scope = await resolveIncomeWizardMutationIssuerScope(ctx, body);
    assertIncomeEditPermission(scope);
    const overlay = await runner(scope, body);
    return wizardDraftCommandResponse(ctx, command, scope, {}, overlay);
  };

  if (command === INCOME_COMMAND_ADD_LINE) {
    return wizardDraftCmd(addIncomeDocumentLine);
  }
  if (command === INCOME_COMMAND_UPDATE_LINE) {
    return wizardDraftCmd(updateIncomeDocumentLine);
  }
  if (command === INCOME_COMMAND_DELETE_LINE) {
    return wizardDraftCmd(deleteIncomeDocumentLine);
  }
  if (command === INCOME_COMMAND_REORDER_LINES) {
    return wizardDraftCmd(reorderIncomeDocumentLines);
  }
  if (command === INCOME_COMMAND_UPDATE_DRAFT_SETTINGS) {
    return wizardDraftCmd(updateIncomeDocumentDraftSettings);
  }
  if (command === INCOME_COMMAND_UPDATE_NOTES) {
    return wizardDraftCmd(updateIncomeDocumentNotes);
  }
  if (command === INCOME_COMMAND_UPDATE_ALLOCATION_NUMBER) {
    const { isIssuedAllocationNumberCommandBody, updateIssuedIncomeDocumentAllocationNumber } =
      await import('./income-issued-document-view.service.js');
    if (isIssuedAllocationNumberCommandBody(body)) {
      const income_issued_document_view_aggregate =
        await updateIssuedIncomeDocumentAllocationNumber(ctx, body);
      return {
        ok: true,
        command,
        income_workspace_aggregate: await buildIncomeWorkspaceAggregate(ctx),
        income_issued_document_view_aggregate,
        meta: {
          income_document_id: income_issued_document_view_aggregate.income_document_id,
        },
      };
    }
    return wizardDraftCmd(updateIncomeDocumentAllocationNumber);
  }
  if (command === INCOME_COMMAND_UPDATE_DELIVERY_CONTACT) {
    return wizardDraftCmd(updateIncomeDocumentDeliveryContact);
  }
  if (command === INCOME_COMMAND_SAVE_DRAFT) {
    // Explicit שמור טיוטה — stamps user_saved_at (migration 151).
    const scope = await resolveIncomeWizardMutationIssuerScope(ctx, body);
    assertIncomeEditPermission(scope);
    const overlay = await saveIncomeDocumentDraft(scope, body);
    const reviewContext = parseRecurringCycleReviewCommandContext(body);
    if (!reviewContext) {
      // Conversion-sourced drafts (income_document_conversions → conversion_source on
      // document_details_step): return FULL workspace so FE can full-replace.
      // Do not use wizard_patch merge for this path. Other non-conversion saves stay lean.
      const conversionSource = overlay.document_details_step?.conversion_source ?? null;
      if (conversionSource) {
        const draftId = reqUuid(body.draft_id, 'draft_id');
        const draftRow = await loadWizardDraftRow(scope, draftId);
        const recipientOverlay = await recipientOverlayForDraftRow(scope, draftRow);
        const income_workspace_aggregate = await buildIncomeWorkspaceAggregate(
          ctx,
          scope,
          recipientOverlay,
          overlay,
        );
        return {
          ok: true,
          command,
          income_workspace_aggregate,
          meta: { workspace_aggregate_mode: 'full' },
        };
      }
      return wizardDraftCommandResponse(ctx, command, scope, {}, overlay);
    }
    const refreshed = await refreshRecurringCycleDraftReviewMutationCase({
      ctx,
      review: reviewContext,
      includeDraftListAggregates: true,
    });
    return {
      ok: true,
      command,
      income_workspace_aggregate: refreshed.reviewAggregate.income_workspace_aggregate,
      work_engine_recurring_cycle_draft_review_aggregate: refreshed.reviewAggregate,
      work_engine_invoice_retainer_setup_aggregate: refreshed.setupAggregate,
      work_engine_invoices_tab_aggregate: refreshed.invoicesTabAggregate ?? undefined,
      work_engine_invoices_client_documents_by_type_aggregate:
        refreshed.clientDocumentsByTypeAggregate ?? undefined,
    };
  }
  if (command === INCOME_COMMAND_GENERATE_PREVIEW) {
    // Normal recurring review Save: rebuild preview + refreshed case; does not stamp user draft list visibility.
    const scope = await resolveIncomeWizardMutationIssuerScope(ctx, body);
    assertIncomeEditPermission(scope);
    const overlay = await generateIncomeDocumentPreview(scope, body);
    const reviewContext = parseRecurringCycleReviewCommandContext(body);
    if (!reviewContext) {
      return wizardDraftCommandResponse(ctx, command, scope, {}, overlay, 'preview');
    }
    const refreshed = await refreshRecurringCycleDraftReviewMutationCase({
      ctx,
      review: reviewContext,
      includeDraftListAggregates: false,
    });
    return {
      ok: true,
      command,
      income_workspace_aggregate: refreshed.reviewAggregate.income_workspace_aggregate,
      work_engine_recurring_cycle_draft_review_aggregate: refreshed.reviewAggregate,
      work_engine_invoice_retainer_setup_aggregate: refreshed.setupAggregate,
    };
  }
  if (command === INCOME_COMMAND_UPDATE_DISCOUNT) {
    return wizardDraftCmd(updateIncomeDocumentDiscount);
  }
  if (command === INCOME_COMMAND_UPDATE_BRANDING_PROFILE_PREVIEW_DRAFT) {
    const scope = await loadActiveIncomeIssuerScope(ctx);
    assertIncomeEditPermission(scope);
    const document_branding_studio_preview = await executeUpdateIncomeDocumentBrandingProfilePreviewDraft(
      scope,
      body,
    );
    return {
      ok: true,
      command: INCOME_COMMAND_UPDATE_BRANDING_PROFILE_PREVIEW_DRAFT,
      document_branding_studio_preview,
    };
  }
  if (command === INCOME_COMMAND_UPDATE_BRANDING_PROFILE) {
    return brandingCommandResponse(ctx, command, body, executeUpdateIncomeDocumentBrandingProfile);
  }
  if (command === INCOME_COMMAND_UPLOAD_DOCUMENT_LOGO) {
    return brandingCommandResponse(ctx, command, body, (scope, b) => executeUploadIncomeDocumentLogo(ctx, scope, b));
  }
  if (command === INCOME_COMMAND_UPLOAD_DOCUMENT_SIGNATURE) {
    return brandingCommandResponse(ctx, command, body, (scope, b) =>
      executeUploadIncomeDocumentSignature(ctx, scope, b),
    );
  }

  throw badRequest(`Unhandled income command: ${command}`);
}
