import type { EmailDeliveryAdapter, EmailSendInput } from '../../shared/email-delivery.adapter.js';
import type { OwnerEmailProviderConfigResolved } from '../../shared/owner-email-provider-config.service.js';
import {
  isPlatformProductionResendRoute,
  normalizeDeliveryEmailFailureReason,
  resolvePlatformProductionResendConfig,
  validateDeliveryEmailEnvelope,
} from './delivery-email.pure.js';
import { officeBrandedSenderOverride } from './office-branded-client-email.pure.js';
import type { DeliveryEmailEnvelope, DeliveryEmailSendResult } from './delivery-email.types.js';

export type DeliveryEmailTransportDeps = {
  resolveProvider: (organizationId: string) => Promise<OwnerEmailProviderConfigResolved | null>;
  resolvePlatformProductionResend?: () => OwnerEmailProviderConfigResolved | null;
  createAdapter: (config: OwnerEmailProviderConfigResolved) => EmailDeliveryAdapter;
  sendViaAdapter: (
    adapter: EmailDeliveryAdapter,
    input: EmailSendInput,
  ) => Promise<{ providerMessageId: string | null }>;
};

let defaultDepsPromise: Promise<DeliveryEmailTransportDeps> | null = null;

async function loadDefaultDeps(): Promise<DeliveryEmailTransportDeps> {
  if (!defaultDepsPromise) {
    defaultDepsPromise = (async () => {
      const [{ resolveEmailProvider }, { createEmailDeliveryAdapter }] = await Promise.all([
        import('../../shared/owner-email-provider-config.service.js'),
        import('../../shared/email-delivery.adapter.js'),
      ]);
      return {
        resolveProvider: resolveEmailProvider,
        resolvePlatformProductionResend: () => resolvePlatformProductionResendConfig(),
        createAdapter: createEmailDeliveryAdapter,
        sendViaAdapter: (adapter, input) => adapter.sendEmail(input),
      };
    })();
  }
  return defaultDepsPromise;
}

function envelopeToSendInput(
  envelope: DeliveryEmailEnvelope,
  options?: { omitReplyTo?: boolean },
): EmailSendInput {
  return {
    to: envelope.to.trim(),
    reply_to: options?.omitReplyTo ? null : envelope.reply_to?.trim() || null,
    subject: envelope.subject.trim(),
    text: envelope.body_text,
    html: envelope.body_html,
    attachments: envelope.attachments?.map((attachment) => ({
      filename: attachment.filename,
      content_type: attachment.content_type ?? null,
      content_base64: attachment.content_base64 ?? null,
      content_id: attachment.content_id ?? null,
    })),
    idempotencyKey: envelope.idempotencyKey?.trim() || null,
  };
}

/**
 * Generic module-agnostic email transport.
 * Caller supplies opaque envelope; provider config is resolved per organization.
 */
export async function sendEmail(
  envelope: DeliveryEmailEnvelope,
  deps?: DeliveryEmailTransportDeps,
): Promise<DeliveryEmailSendResult> {
  validateDeliveryEmailEnvelope(envelope);
  const resolvedDeps = deps ?? (await loadDefaultDeps());

  const useProductionResend = isPlatformProductionResendRoute(envelope.credentialRoute);
  const resolvedProvider = useProductionResend
    ? (resolvedDeps.resolvePlatformProductionResend ?? resolvePlatformProductionResendConfig)()
    : await resolvedDeps.resolveProvider(envelope.organizationId);
  const brandedSender =
    useProductionResend && resolvedProvider
      ? officeBrandedSenderOverride(envelope.from_display_name)
      : null;
  const provider =
    resolvedProvider && brandedSender ? { ...resolvedProvider, ...brandedSender } : resolvedProvider;
  if (!provider?.isConfigured) {
    return {
      status: 'failed',
      provider_message_id: null,
      failure_reason: 'email_provider_not_configured',
    };
  }

  try {
    const adapter = resolvedDeps.createAdapter(provider);
    const result = await resolvedDeps.sendViaAdapter(
      adapter,
      envelopeToSendInput(envelope, { omitReplyTo: Boolean(brandedSender) }),
    );
    return {
      status: 'sent',
      provider_message_id: result.providerMessageId,
      failure_reason: null,
    };
  } catch (error) {
    return {
      status: 'failed',
      provider_message_id: null,
      failure_reason: normalizeDeliveryEmailFailureReason(error),
    };
  }
}
