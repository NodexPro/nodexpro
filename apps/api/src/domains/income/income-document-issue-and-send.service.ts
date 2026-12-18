/**
 * INV-2.2C — Issue & Send orchestrator (single command entry point).
 * Reuses issue_income_document + send_income_document_by_email pipelines only.
 */

import { supabaseAdmin } from '../../db/client.js';
import type { RequestContext } from '../../shared/context.js';
import { AUDIT_ACTIONS, writeAudit } from '../../shared/audit-events.js';
import { AppError, conflict } from '../../shared/errors.js';
import { listAttempts } from '../delivery/index.js';
import { parseRecurringCycleReviewCommandContext } from '../work-engine/work-engine-invoice-retainer-cycle-draft-review-context.pure.js';
import { parseIssueMonthFromCommandBody } from '../work-engine/work-engine-invoice-retainer-issue-month-selector.pure.js';
import { reqUuid } from './income.guards.js';
import {
  assertIncomeIssuePermission,
  loadActiveIncomeIssuerScope,
} from './income-issuer-scope.service.js';
import { executeIssueIncomeDocument } from './income-document-issue.service.js';
import {
  executeSendIncomeDocumentByEmail,
  type SendIncomeDocumentByEmailResult,
} from './income-document-email-delivery.service.js';
import { renderIncomeDocumentPdf } from './income-document-pdf.service.js';
import {
  resolveIssueAndSendEmailDeliveryAction,
  resolveIssueAndSendRecipientEmail,
  shouldCompleteIssueAndSendLease,
} from './income-document-issue-and-send.pure.js';
import { resolveAndApplyRecurringCycleIssueIssuerScope } from './income-recurring-cycle-issue-issuer-scope.service.js';
import { findIssuedIncomeDocumentIdBySourceDraft } from './income-issue-idempotency.js';
import {
  abortIncomeIssueAndSendIdempotency,
  beginIncomeIssueAndSendIdempotency,
  completeIncomeIssueAndSendIdempotency,
  canonicalIssueAndSendIncomeDocumentKey,
  parseIssueAndSendIdempotencyKey,
  type IncomeIssueAndSendIdempotencyLease,
} from './income-issue-and-send-idempotency.js';

export type IssueAndSendIncomeDocumentResult = {
  issuedDocumentId: string;
  deliveryAttemptId: string | null;
  deliveryResult: 'sent' | 'failed' | 'not_attempted';
  idempotentReplay: boolean;
  providerMessageId: string | null;
  failureReason: string | null;
};

async function loadDraftDeliveryContactJson(
  orgId: string,
  draftId: string,
): Promise<Record<string, unknown> | null> {
  const { data, error } = await supabaseAdmin
    .from('income_document_drafts')
    .select('delivery_contact_json')
    .eq('organization_id', orgId)
    .eq('id', draftId)
    .maybeSingle();
  if (error) throw error;
  const row = data as { delivery_contact_json?: Record<string, unknown> | null } | null;
  return row?.delivery_contact_json ?? null;
}

async function ensureIssuedDocumentPdfReady(
  ctx: RequestContext,
  orgId: string,
  incomeDocumentId: string,
): Promise<void> {
  const { data, error } = await supabaseAdmin
    .from('income_documents')
    .select('pdf_render_status, pdf_asset_id')
    .eq('organization_id', orgId)
    .eq('id', incomeDocumentId)
    .maybeSingle();
  if (error) throw error;
  const row = data as { pdf_render_status?: string; pdf_asset_id?: string | null } | null;
  if (row?.pdf_render_status === 'rendered' && row.pdf_asset_id) return;
  await renderIncomeDocumentPdf(ctx, orgId, incomeDocumentId);
}

function toDeliveryOutcome(
  sendResult: SendIncomeDocumentByEmailResult | null,
  sendErrorMessage: string | null,
): Pick<
  IssueAndSendIncomeDocumentResult,
  'deliveryAttemptId' | 'deliveryResult' | 'providerMessageId' | 'failureReason'
> {
  if (sendResult) {
    return {
      deliveryAttemptId: sendResult.deliveryAttemptId,
      deliveryResult: sendResult.deliveryResult,
      providerMessageId: sendResult.providerMessageId,
      failureReason: sendResult.failureReason,
    };
  }
  return {
    deliveryAttemptId: null,
    deliveryResult: 'failed',
    providerMessageId: null,
    failureReason: sendErrorMessage ?? 'שליחת המסמך נכשלה',
  };
}

async function runEmailSendStep(
  ctx: RequestContext,
  params: {
    issuedDocumentId: string;
    recipientEmail: string;
    idempotencyKey: string;
  },
): Promise<{ result: SendIncomeDocumentByEmailResult | null; errorMessage: string | null }> {
  try {
    const result = await executeSendIncomeDocumentByEmail(ctx, {
      income_document_id: params.issuedDocumentId,
      recipient_email: params.recipientEmail,
      idempotency_key: params.idempotencyKey,
    });
    return { result, errorMessage: null };
  } catch (error) {
    const message =
      error instanceof Error && error.message.trim()
        ? error.message.trim()
        : 'שליחת המסמך נכשלה';
    return { result: null, errorMessage: message };
  }
}

async function writeIssueAndSendAudit(params: {
  ctx: RequestContext;
  orgId: string;
  draftId: string;
  issuedDocumentId: string;
  deliveryAttemptId: string | null;
  deliveryResult: 'sent' | 'failed' | 'not_attempted';
  recipientEmail: string;
  reviewContext: ReturnType<typeof parseRecurringCycleReviewCommandContext>;
  idempotentReplay: boolean;
}): Promise<void> {
  if (params.idempotentReplay) return;
  await writeAudit({
    organizationId: params.orgId,
    actorUserId: params.ctx.user?.id ?? null,
    moduleCode: 'income',
    entityType: 'income_document',
    entityId: params.issuedDocumentId,
    action: AUDIT_ACTIONS.INCOME_DOCUMENT_ISSUE_AND_SEND,
    payload: {
      source_draft_id: params.draftId,
      generated_draft_id: params.reviewContext?.generated_draft_id ?? params.draftId,
      recurring_cycle_id: params.reviewContext?.cycle_id ?? null,
      profile_id: params.reviewContext?.profile_id ?? null,
      issued_document_id: params.issuedDocumentId,
      delivery_attempt_id: params.deliveryAttemptId,
      delivery_result: params.deliveryResult,
      recipient_email: params.recipientEmail,
    },
  });
}

async function loadDocumentEmailAttempts(organizationId: string, incomeDocumentId: string) {
  return listAttempts({
    organizationId,
    sourceModule: 'income',
    sourceEntityType: 'income_document',
    sourceEntityId: incomeDocumentId,
    channel: 'email',
  });
}

async function completeLeaseIfOpen(
  lease: IncomeIssueAndSendIdempotencyLease | null,
  issuedDocumentId: string,
  draftId: string,
): Promise<void> {
  if (lease?.kind === 'fresh' || lease?.kind === 'send_only') {
    await completeIncomeIssueAndSendIdempotency({
      leaseRowId: lease.leaseRowId,
      incomeDocumentId: issuedDocumentId,
      sourceDraftId: draftId,
    });
  }
}

async function finishIssueAndSend(
  ctx: RequestContext,
  params: {
    draftId: string;
    issuedDocumentId: string;
    recipientEmail: string;
    idempotencyKey: string;
    lease: IncomeIssueAndSendIdempotencyLease | null;
    reviewContext: ReturnType<typeof parseRecurringCycleReviewCommandContext>;
    idempotentReplay: boolean;
    inspectExistingDelivery: boolean;
  },
): Promise<IssueAndSendIncomeDocumentResult> {
  const scope = await loadActiveIncomeIssuerScope(ctx);

  await ensureIssuedDocumentPdfReady(ctx, scope.org_id, params.issuedDocumentId);

  const existingAttempts = params.inspectExistingDelivery
    ? await loadDocumentEmailAttempts(scope.org_id, params.issuedDocumentId)
    : [];
  const deliveryAction = resolveIssueAndSendEmailDeliveryAction({
    commandIdempotencyKey: params.idempotencyKey,
    attempts: existingAttempts,
  });

  if (deliveryAction.action === 'skip_sent') {
    const sent = existingAttempts.find((attempt) => attempt.result === 'sent');
    await completeLeaseIfOpen(params.lease, params.issuedDocumentId, params.draftId);
    await writeIssueAndSendAudit({
      ctx,
      orgId: scope.org_id,
      draftId: params.draftId,
      issuedDocumentId: params.issuedDocumentId,
      deliveryAttemptId: sent?.id ?? null,
      deliveryResult: 'sent',
      recipientEmail: params.recipientEmail,
      reviewContext: params.reviewContext,
      idempotentReplay: params.lease?.kind !== 'send_only',
    });
    return {
      issuedDocumentId: params.issuedDocumentId,
      deliveryAttemptId: sent?.id ?? null,
      deliveryResult: 'sent',
      idempotentReplay: true,
      providerMessageId: sent?.providerMessageId ?? null,
      failureReason: null,
    };
  }

  if (deliveryAction.action === 'skip_pending') {
    throw conflict('Duplicate idempotency request in flight', 'idempotency_in_flight');
  }

  const sendStep = await runEmailSendStep(ctx, {
    issuedDocumentId: params.issuedDocumentId,
    recipientEmail: params.recipientEmail,
    idempotencyKey: deliveryAction.commandIdempotencyKey,
  });
  const delivery = toDeliveryOutcome(sendStep.result, sendStep.errorMessage);

  if (!shouldCompleteIssueAndSendLease(delivery.deliveryResult)) {
    throw conflict(delivery.failureReason ?? 'שליחת המסמך נכשלה', 'INCOME_ISSUE_AND_SEND_DELIVERY_FAILED', {
      income_document_id: params.issuedDocumentId,
      delivery_attempt_id: delivery.deliveryAttemptId,
      delivery_result: delivery.deliveryResult,
    });
  }

  await completeLeaseIfOpen(params.lease, params.issuedDocumentId, params.draftId);

  await writeIssueAndSendAudit({
    ctx,
    orgId: scope.org_id,
    draftId: params.draftId,
    issuedDocumentId: params.issuedDocumentId,
    deliveryAttemptId: delivery.deliveryAttemptId,
    deliveryResult: delivery.deliveryResult,
    recipientEmail: params.recipientEmail,
    reviewContext: params.reviewContext,
    idempotentReplay: params.idempotentReplay,
  });

  return {
    issuedDocumentId: params.issuedDocumentId,
    idempotentReplay: params.idempotentReplay,
    ...delivery,
  };
}

export async function executeIssueAndSendIncomeDocument(
  ctx: RequestContext,
  body: Record<string, unknown>,
): Promise<IssueAndSendIncomeDocumentResult> {
  const draftId = reqUuid(body.draft_id, 'draft_id');
  parseIssueAndSendIdempotencyKey(body);
  const idempotencyKey = canonicalIssueAndSendIncomeDocumentKey(draftId);
  const reviewContext = parseRecurringCycleReviewCommandContext(body);

  if (reviewContext) {
    await resolveAndApplyRecurringCycleIssueIssuerScope(ctx, {
      draftId,
      review: reviewContext,
    });
  }

  const scope = await loadActiveIncomeIssuerScope(ctx);
  assertIncomeIssuePermission(scope);

  const deliveryContactJson = await loadDraftDeliveryContactJson(scope.org_id, draftId);
  const recipientEmail = resolveIssueAndSendRecipientEmail({
    body_recipient_email: body.recipient_email,
    draft_delivery_contact_json: deliveryContactJson,
  });

  const lease = await beginIncomeIssueAndSendIdempotency({
    organizationId: scope.org_id,
    idempotencyKey,
    sourceDraftId: draftId,
  });

  if (lease.kind === 'replay' || lease.kind === 'send_only') {
    return finishIssueAndSend(ctx, {
      draftId,
      issuedDocumentId: lease.incomeDocumentId,
      recipientEmail,
      idempotencyKey,
      lease: lease.kind === 'send_only' ? lease : null,
      reviewContext,
      idempotentReplay: lease.kind === 'replay',
      inspectExistingDelivery: true,
    });
  }

  try {
    const issueMonth = parseIssueMonthFromCommandBody(body);
    const issueResult = await executeIssueIncomeDocument(ctx, {
      draft_id: draftId,
      ...(issueMonth ? { issue_month: issueMonth } : {}),
      ...(reviewContext
        ? { recurring_cycle_review: body.recurring_cycle_review }
        : {}),
    });
    return finishIssueAndSend(ctx, {
      draftId,
      issuedDocumentId: issueResult.issuedDocumentId,
      recipientEmail,
      idempotencyKey,
      lease,
      reviewContext,
      idempotentReplay: issueResult.idempotentReplay,
      inspectExistingDelivery: false,
    });
  } catch (error) {
    if (error instanceof AppError && error.code === 'INCOME_ISSUE_AND_SEND_DELIVERY_FAILED') {
      throw error;
    }
    const issuedId = await findIssuedIncomeDocumentIdBySourceDraft(scope.org_id, draftId);
    if (issuedId) throw error;
    await abortIncomeIssueAndSendIdempotency(lease.leaseRowId);
    throw error;
  }
}
