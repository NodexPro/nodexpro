import { badRequest } from '../../shared/errors.js';
import type { OwnerEmailProviderConfigResolved } from '../../shared/owner-email-provider-config.service.js';
import {
  PLATFORM_PRODUCTION_RESEND_ROUTE,
  type DeliveryEmailEnvelope,
} from './delivery-email.types.js';

const EMPTY_CUSTOM_API: OwnerEmailProviderConfigResolved['customApi'] = {
  apiEndpointUrl: null,
  httpMethod: 'POST',
  authType: null,
  authHeaderName: null,
  recipientField: null,
  subjectField: null,
  htmlBodyField: null,
  textBodyField: null,
  staticHeaders: {},
  staticPayload: {},
  successResponsePath: null,
  errorResponsePath: null,
};

function parseFromEmail(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.includes('<')) {
    return (trimmed.match(/<([^>]+)>/)?.[1] ?? '').trim();
  }
  return trimmed;
}

/** Working Production Resend used by invitation/client mail env. Not owner-alert from-address. */
export function resolvePlatformProductionResendConfig(
  env: NodeJS.ProcessEnv = process.env,
): OwnerEmailProviderConfigResolved | null {
  const apiKey = String(env.RESEND_API_KEY ?? '').trim();
  const fromEmail = parseFromEmail(String(env.EMAIL_FROM ?? env.INVITE_FROM_EMAIL ?? ''));
  if (!apiKey || !fromEmail.includes('@')) return null;
  return {
    providerType: 'resend',
    providerDisplayName: 'Resend',
    fromEmail,
    fromName: 'NodexPro',
    apiKey,
    smtp: { host: null, port: null, user: null, password: null },
    customApi: { ...EMPTY_CUSTOM_API, staticHeaders: {}, staticPayload: {} },
    isConfigured: true,
  };
}

export function isPlatformProductionResendRoute(route: string | null | undefined): boolean {
  return String(route ?? '').trim() === PLATFORM_PRODUCTION_RESEND_ROUTE;
}

export function validateDeliveryEmailEnvelope(envelope: DeliveryEmailEnvelope): void {
  if (!String(envelope.organizationId ?? '').trim()) {
    throw badRequest('organization_id is required');
  }
  const to = String(envelope.to ?? '').trim();
  if (!to || !to.includes('@')) {
    throw badRequest('to is required');
  }
  if (!String(envelope.subject ?? '').trim()) {
    throw badRequest('subject is required');
  }
  if (!String(envelope.body_text ?? '').trim() && !String(envelope.body_html ?? '').trim()) {
    throw badRequest('body_text or body_html is required');
  }
  if (envelope.attachments) {
    for (const attachment of envelope.attachments) {
      if (!String(attachment.filename ?? '').trim()) {
        throw badRequest('attachment filename is required');
      }
      if (!String(attachment.content_base64 ?? '').trim()) {
        throw badRequest('attachment content_base64 is required');
      }
    }
  }
}

/** Resend Idempotency-Key TTL is 24 hours; after expiry the same key sends again. */
export const RESEND_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
/** Retry the same key only inside this window so we never cross provider expiry. */
export const RESEND_IDEMPOTENCY_RETRY_WINDOW_MS = 23 * 60 * 60 * 1000;
/**
 * SMTP/SendGrid/custom have no provider lookup. Socket timeout is 15s; keep the
 * pending row in-flight past that, then expire without retrying the same send.
 */
export const SMTP_UNCERTAIN_PENDING_RELEASE_MS = 2 * 60 * 1000;
export const EMAIL_SEND_RESULT_UNCERTAIN = 'email_send_result_uncertain';

export type PendingEmailDeliveryAction =
  | 'lookup_provider'
  | 'retry_same_key'
  | 'leave_pending'
  | 'expire_uncertain';

export function resendProviderSupportsEmailLookup(providerType: string | null): boolean {
  return String(providerType ?? '').trim().toLowerCase() === 'resend';
}

export function decidePendingEmailDeliveryAction(input: {
  providerType: string | null;
  createdAtIso: string;
  nowMs: number;
  providerMessageId: string | null;
}): PendingEmailDeliveryAction {
  const provider = String(input.providerType ?? '').trim().toLowerCase();
  const hasProviderMessageId = Boolean(String(input.providerMessageId ?? '').trim());
  // emails.get is not bound to Idempotency-Key TTL.
  if (hasProviderMessageId && resendProviderSupportsEmailLookup(provider)) {
    return 'lookup_provider';
  }
  const createdAtMs = Date.parse(input.createdAtIso);
  if (!Number.isFinite(createdAtMs)) return 'leave_pending';
  const ageMs = input.nowMs - createdAtMs;
  if (provider === 'resend' && ageMs >= 0 && ageMs < RESEND_IDEMPOTENCY_RETRY_WINDOW_MS) {
    return 'retry_same_key';
  }
  const releaseMs =
    provider === 'resend' ? RESEND_IDEMPOTENCY_RETRY_WINDOW_MS : SMTP_UNCERTAIN_PENDING_RELEASE_MS;
  if (ageMs >= releaseMs) return 'expire_uncertain';
  return 'leave_pending';
}

export function isUncertainEmailDeliveryFailure(reason: string | null | undefined): boolean {
  return /timeout|etimedout|esockettimedout|econnreset|socket hang up|network|econnrefused|enotfound|temporarily unavailable/i.test(
    String(reason ?? ''),
  );
}

/** New key only after a proven sent send or a definitive provider rejection. */
export function shouldMintNewEmailIdempotencyKey(last: {
  result: string | null | undefined;
  failureReason?: string | null;
} | null): boolean {
  if (!last) return false;
  if (last.result === 'sent') return true;
  if (last.result === 'failed' && !isUncertainEmailDeliveryFailure(last.failureReason)) return true;
  return false;
}

export function isResendIdempotencyConflict(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /email_send_idempotency:|invalid_idempotent_request|concurrent_idempotent_requests/i.test(
    message,
  );
}

export function redactDeliveryFailureSecrets(message: string): string {
  return message
    .replace(/\bBearer\s+\S+/gi, 'Bearer ***')
    .replace(/(pass(word)?|user(name)?|api[_-]?key|authorization)\s*[=:]\s*\S+/gi, '$1=***')
    .replace(/\/\/[^@/\s]+@/g, '//***@')
    .slice(0, 180);
}

export function normalizeDeliveryEmailFailureReason(error: unknown): string {
  if (error instanceof Error) {
    const message = error.message.trim();
    const raw = message.startsWith('email_send_failed:')
      ? message.slice('email_send_failed:'.length) || 'email_send_failed'
      : message || 'email_send_failed';
    return redactDeliveryFailureSecrets(raw) || 'email_send_failed';
  }
  return 'email_send_failed';
}
