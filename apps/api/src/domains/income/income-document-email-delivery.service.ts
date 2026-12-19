/**
 * INV-1 P3 — Income email command orchestrator.
 * Income owns validation, sender, message, PDF; Delivery owns ledger + transport only.
 */

import { supabaseAdmin } from '../../db/client.js';
import type { RequestContext } from '../../shared/context.js';
import { AUDIT_ACTIONS, writeAudit } from '../../shared/audit-events.js';
import { badRequest, notFound } from '../../shared/errors.js';
import { loadClientOperationsCoreClient } from '../client-operations/client-operations-client-core.read.js';
import {
  beginAttempt,
  decidePendingEmailDeliveryAction,
  EMAIL_SEND_RESULT_UNCERTAIN,
  finalizeAttempt,
  listAttempts,
  sendEmail,
  type DeliveryAttemptRecord,
  type DeliveryEmailSendResult,
} from '../delivery/index.js';
import { resolveEmailProvider } from '../../shared/owner-email-provider-config.service.js';
import { createEmailDeliveryAdapter } from '../../shared/email-delivery.adapter.js';
import { assertRowMatchesIssuerScope, reqUuid } from './income.guards.js';
import { assertIncomeIssuePermission } from './income-issuer-scope.service.js';
import { resolveIssuerScopeForIssuedDocument } from './income-issued-document-issuer-scope.service.js';
import { loadResolvedBrandingProfileForDocumentType } from './income-document-branding.service.js';
import {
  assertIncomeDocumentReadyForEmailSend,
  assertIncomeRepresentedClientScopeForEmailSend,
  buildIncomeDocumentEmailDeliveryIdempotencyKey,
  buildIncomeDocumentEmailMessage,
  buildIncomeDocumentEmailTemplateValues,
  buildIncomeEmailSenderSnapshot,
  customerDisplayNameFromSnapshot,
  normalizeIncomeDocumentRecipientEmail,
  parseIncomeDocumentEmailIdempotencyKey,
  resolveIncomeDocumentEmailSendAction,
  type IncomeIssuedDocumentEmailReadiness,
} from './income-document-email-delivery.pure.js';
import {
  ensureIssuedDocumentCanonicalPdfAsset,
  loadIssuedDocumentPdfBytesForEmail,
} from './income-document-pdf.service.js';
import { documentTypeLabel } from './income-pdf-template.resolver.js';
import { emitIncomeWorkEventAfterDocumentSentByEmail } from './income-work-engine-bridge.js';
import type { IncomeDocumentType } from './income.types.js';

const SOURCE_MODULE = 'income';
const SOURCE_ENTITY_TYPE = 'income_document';

export type SendIncomeDocumentByEmailResult = {
  deliveryAttemptId: string;
  deliveryResult: 'sent' | 'failed';
  idempotentReplay: boolean;
  providerMessageId: string | null;
  failureReason: string | null;
};

export type IncomeDocumentEmailDeliveryDeps = {
  beginAttempt: typeof beginAttempt;
  sendEmail: typeof sendEmail;
  finalizeAttempt: typeof finalizeAttempt;
};

const defaultDeps: IncomeDocumentEmailDeliveryDeps = {
  beginAttempt,
  sendEmail,
  finalizeAttempt,
};

async function loadIssuedDocumentForEmail(
  orgId: string,
  incomeDocumentId: string,
): Promise<IncomeIssuedDocumentEmailReadiness> {
  const { data, error } = await supabaseAdmin
    .from('income_documents')
    .select(
      'id, organization_id, issuer_business_id, represented_client_id, document_type, document_number, document_status, issue_date, due_date, currency, pdf_render_status, pdf_asset_id, customer_snapshot_json, totals_snapshot_json, language',
    )
    .eq('id', incomeDocumentId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw notFound('Income document not found');
  return data as IncomeIssuedDocumentEmailReadiness;
}

export async function executeSendIncomeDocumentByEmail(
  ctx: RequestContext,
  body: Record<string, unknown>,
  deps: IncomeDocumentEmailDeliveryDeps = defaultDeps,
): Promise<SendIncomeDocumentByEmailResult> {
  const orgId = ctx.organizationId;
  if (!orgId) throw badRequest('Organization context required');
  const incomeDocumentId = reqUuid(body.income_document_id, 'income_document_id');
  const recipientEmail = normalizeIncomeDocumentRecipientEmail(body.recipient_email);
  const commandIdempotencyKey = parseIncomeDocumentEmailIdempotencyKey(body);

  const doc = await loadIssuedDocumentForEmail(orgId, incomeDocumentId);
  const scope = await resolveIssuerScopeForIssuedDocument(ctx, doc);
  assertIncomeIssuePermission(scope);
  assertRowMatchesIssuerScope(scope, doc);
  if (doc.document_status === 'issued') {
    const ensured = await ensureIssuedDocumentCanonicalPdfAsset(ctx, scope.org_id, incomeDocumentId);
    doc.pdf_asset_id = ensured.pdf_asset_id;
    doc.pdf_render_status = ensured.pdf_render_status;
  }
  assertIncomeDocumentReadyForEmailSend(doc);
  const representedClientId = assertIncomeRepresentedClientScopeForEmailSend(scope.represented_client_id);

  if (doc.represented_client_id !== representedClientId) {
    throw badRequest('Document is outside active represented client scope');
  }

  const client = await loadClientOperationsCoreClient(scope.org_id, representedClientId);
  if (!client) throw notFound('Represented client profile not found');

  const branding = await loadResolvedBrandingProfileForDocumentType(scope, doc.document_type);
  const language = doc.language === 'en' ? 'en' : 'he';
  const templateValues = buildIncomeDocumentEmailTemplateValues({
    documentTypeLabel: documentTypeLabel(doc.document_type as IncomeDocumentType, language),
    documentNumber: doc.document_number,
    clientName: customerDisplayNameFromSnapshot(doc.customer_snapshot_json),
    businessName: client.display_name,
  });
  const emailMessage = buildIncomeDocumentEmailMessage({
    branding,
    templateValues,
    replyTo: client.email?.trim() || null,
  });

  const pdf = await loadIssuedDocumentPdfBytesForEmail(scope.org_id, doc.pdf_asset_id!);
  const senderSnapshot = buildIncomeEmailSenderSnapshot(client);
  const priorAttempts = await listAttempts({
    organizationId: scope.org_id,
    sourceModule: SOURCE_MODULE,
    sourceEntityType: SOURCE_ENTITY_TYPE,
    sourceEntityId: incomeDocumentId,
    channel: 'email',
  });
  const sendSlot = resolveIncomeDocumentEmailSendAction({
    incomeDocumentId,
    commandIdempotencyKey,
    attempts: priorAttempts.map((row) => ({
      result: row.result,
      idempotencyKey: row.idempotencyKey,
    })),
  });
  if (sendSlot.action === 'replay_sent') {
    const sent = priorAttempts.find((row) => row.result === 'sent');
    if (sent) {
      return {
        deliveryAttemptId: sent.id,
        deliveryResult: 'sent',
        idempotentReplay: true,
        providerMessageId: sent.providerMessageId,
        failureReason: null,
      };
    }
  }
  if (sendSlot.action === 'in_flight') {
    const pending = priorAttempts.find((row) => row.result === 'pending');
    return {
      deliveryAttemptId: pending?.id ?? '',
      deliveryResult: 'failed',
      idempotentReplay: true,
      providerMessageId: pending?.providerMessageId ?? null,
      failureReason: 'delivery_in_flight',
    };
  }

  const deliveryIdempotencyKey = buildIncomeDocumentEmailDeliveryIdempotencyKey(
    incomeDocumentId,
    commandIdempotencyKey,
  );

  const attempt = await deps.beginAttempt({
    organizationId: scope.org_id,
    representedClientId,
    sourceModule: SOURCE_MODULE,
    sourceEntityType: SOURCE_ENTITY_TYPE,
    sourceEntityId: incomeDocumentId,
    channel: 'email',
    recipientEmail,
    senderSnapshotJson: senderSnapshot,
    messageSnapshotJson: emailMessage.message_snapshot_json,
    attachmentRefsJson: [
      {
        asset_id: doc.pdf_asset_id,
        storage_ref: `${pdf.storageBucket}/${pdf.storageKey}`,
        filename: pdf.fileName,
        content_type: 'application/pdf',
      },
    ],
    idempotencyKey: deliveryIdempotencyKey,
    sentByUserId: scope.actor_user_id,
  });

  const sameDeliveryKey = attempt.idempotencyKey === deliveryIdempotencyKey;
  const alreadyTerminal = attempt.result === 'sent' || attempt.result === 'failed';
  const idempotentReplay = alreadyTerminal && sameDeliveryKey;
  let finalized: DeliveryAttemptRecord = attempt;
  let sendResult: DeliveryEmailSendResult | null = null;

  if (!alreadyTerminal && !sameDeliveryKey) {
    return {
      deliveryAttemptId: attempt.id,
      deliveryResult: 'failed',
      idempotentReplay: true,
      providerMessageId: attempt.providerMessageId,
      failureReason: 'delivery_in_flight',
    };
  }

  if (!alreadyTerminal) {
    const envelope = {
      organizationId: scope.org_id,
      to: recipientEmail,
      reply_to: emailMessage.reply_to,
      subject: emailMessage.subject,
      body_text: emailMessage.body_text,
      body_html: emailMessage.body_html,
      attachments: [
        {
          filename: pdf.fileName,
          content_type: 'application/pdf',
          content_base64: pdf.buffer.toString('base64'),
        },
      ],
      idempotencyKey: attempt.idempotencyKey,
    };
    const shouldSendFresh = attempt.reusedExisting !== true;
    if (shouldSendFresh) {
      sendResult = await deps.sendEmail(envelope);
      if (
        sendResult.status === 'sent' ||
        (sendResult.status === 'failed' &&
          !/email_send_idempotency:|invalid_idempotent_request|concurrent_idempotent_requests/i.test(
            sendResult.failure_reason ?? '',
          ))
      ) {
        finalized = await deps.finalizeAttempt({
          attemptId: attempt.id,
          organizationId: scope.org_id,
          result: sendResult.status,
          failureReason: sendResult.failure_reason,
          providerMessageId: sendResult.provider_message_id,
        });
      }
    } else {
      const provider = await resolveEmailProvider(scope.org_id);
      let pendingAction = decidePendingEmailDeliveryAction({
        providerType: provider?.providerType ?? null,
        createdAtIso: attempt.createdAt,
        nowMs: Date.now(),
        providerMessageId: attempt.providerMessageId,
      });
      if (pendingAction === 'lookup_provider' && provider && attempt.providerMessageId) {
        const adapter = createEmailDeliveryAdapter(provider);
        const found = adapter.lookupEmail
          ? await adapter.lookupEmail(attempt.providerMessageId)
          : null;
        if (found) {
          finalized = await deps.finalizeAttempt({
            attemptId: attempt.id,
            organizationId: scope.org_id,
            result: 'sent',
            failureReason: null,
            providerMessageId: found.id,
          });
        } else {
          pendingAction = decidePendingEmailDeliveryAction({
            providerType: provider.providerType ?? null,
            createdAtIso: attempt.createdAt,
            nowMs: Date.now(),
            providerMessageId: null,
          });
        }
      }
      if (finalized.result === 'pending' && pendingAction === 'retry_same_key') {
        sendResult = await deps.sendEmail(envelope);
        if (
          sendResult.status === 'sent' ||
          (sendResult.status === 'failed' &&
            !/email_send_idempotency:|invalid_idempotent_request|concurrent_idempotent_requests/i.test(
              sendResult.failure_reason ?? '',
            ))
        ) {
          finalized = await deps.finalizeAttempt({
            attemptId: attempt.id,
            organizationId: scope.org_id,
            result: sendResult.status,
            failureReason: sendResult.failure_reason,
            providerMessageId: sendResult.provider_message_id,
          });
        }
      } else if (finalized.result === 'pending' && pendingAction === 'expire_uncertain') {
        finalized = await deps.finalizeAttempt({
          attemptId: attempt.id,
          organizationId: scope.org_id,
          result: 'failed',
          failureReason: EMAIL_SEND_RESULT_UNCERTAIN,
          providerMessageId: attempt.providerMessageId,
        });
      } else if (finalized.result === 'pending' && pendingAction === 'leave_pending') {
        return {
          deliveryAttemptId: attempt.id,
          deliveryResult: 'failed',
          idempotentReplay: false,
          providerMessageId: attempt.providerMessageId,
          failureReason: 'delivery_provider_idempotency_unavailable',
        };
      }
    }
  }

  const deliveryResult = finalized.result === 'sent' ? 'sent' : 'failed';
  const failureReason = finalized.failureReason;
  const providerMessageId = finalized.providerMessageId;

  if (!idempotentReplay && finalized.result !== 'pending') {
    await writeAudit({
      organizationId: scope.org_id,
      actorUserId: scope.actor_user_id,
      moduleCode: 'income',
      entityType: 'income_document',
      entityId: incomeDocumentId,
      action:
        deliveryResult === 'sent'
          ? AUDIT_ACTIONS.INCOME_DOCUMENT_EMAIL_SENT
          : AUDIT_ACTIONS.INCOME_DOCUMENT_EMAIL_SEND_FAILED,
      payload: {
        delivery_attempt_id: finalized.id,
        recipient_email: recipientEmail,
        provider_message_id: providerMessageId,
        failure_reason: failureReason,
      },
    });

    if (deliveryResult === 'sent') {
      void emitIncomeWorkEventAfterDocumentSentByEmail({
        ctx,
        orgId: scope.org_id,
        incomeDocumentId,
        representedClientId,
        documentType: doc.document_type,
        documentNumber: doc.document_number,
        issueDate: doc.issue_date,
        dueDate: doc.due_date,
        currency: doc.currency ?? 'ILS',
        customerSnapshotJson: doc.customer_snapshot_json ?? {},
        totalsSnapshotJson: doc.totals_snapshot_json,
        recipientEmail,
        deliveryAttemptId: finalized.id,
        providerMessageId,
      }).catch(() => {
        /* fire-and-forget */
      });
    }
  }

  return {
    deliveryAttemptId: finalized.id,
    deliveryResult,
    idempotentReplay,
    providerMessageId,
    failureReason,
  };
}
