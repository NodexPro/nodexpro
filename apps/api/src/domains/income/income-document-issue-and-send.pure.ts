/**
 * Issue & Send orchestration — eligibility, recipient resolution, and send-status decisions.
 */

import { badRequest } from '../../shared/errors.js';
import { normalizeIncomeDocumentRecipientEmail } from './income-document-email-delivery.pure.js';

export type IssueAndSendLeaseDecision = 'fresh' | 'replay' | 'send_only' | 'in_flight';

export type IssueAndSendEmailDeliveryAction =
  | { action: 'skip_sent' }
  | { action: 'skip_pending' }
  | { action: 'send'; commandIdempotencyKey: string };

export function decideIssueAndSendLeaseKind(input: {
  uniqueConflict: boolean;
  completed: boolean;
  issuedDocumentId: string | null;
}): IssueAndSendLeaseDecision {
  if (!input.uniqueConflict) return 'fresh';
  if (input.completed && input.issuedDocumentId) return 'replay';
  if (input.issuedDocumentId) return 'send_only';
  return 'in_flight';
}

export function shouldCompleteIssueAndSendLease(
  deliveryResult: 'sent' | 'failed' | 'not_attempted',
): boolean {
  return deliveryResult === 'sent';
}

export function resolveIssueAndSendEmailDeliveryAction(input: {
  commandIdempotencyKey: string;
  attempts: Array<{ result: string }>;
}): IssueAndSendEmailDeliveryAction {
  if (input.attempts.some((attempt) => attempt.result === 'sent')) {
    return { action: 'skip_sent' };
  }
  if (input.attempts.some((attempt) => attempt.result === 'pending')) {
    return { action: 'send', commandIdempotencyKey: input.commandIdempotencyKey };
  }
  const failedCount = input.attempts.filter((attempt) => attempt.result === 'failed').length;
  const commandIdempotencyKey =
    failedCount === 0
      ? input.commandIdempotencyKey
      : `${input.commandIdempotencyKey}:retry${failedCount}`;
  return { action: 'send', commandIdempotencyKey };
}

export function resolveDraftDeliveryContactEmail(
  deliveryContactJson: unknown,
): string | null {
  if (!deliveryContactJson || typeof deliveryContactJson !== 'object') return null;
  const raw = (deliveryContactJson as { email?: unknown }).email;
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    return normalizeIncomeDocumentRecipientEmail(raw);
  } catch {
    return null;
  }
}

export function resolveIssueAndSendRecipientEmail(params: {
  body_recipient_email: unknown;
  draft_delivery_contact_json: unknown;
}): string {
  const bodyEmail =
    params.body_recipient_email != null && String(params.body_recipient_email).trim()
      ? String(params.body_recipient_email).trim()
      : null;
  if (bodyEmail) return normalizeIncomeDocumentRecipientEmail(bodyEmail);
  const draftEmail = resolveDraftDeliveryContactEmail(params.draft_delivery_contact_json);
  if (draftEmail) return draftEmail;
  throw badRequest('recipient_email is required');
}
