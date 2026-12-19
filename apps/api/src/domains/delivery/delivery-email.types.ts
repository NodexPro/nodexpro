/**
 * Caller-supplied opaque email envelope — Delivery does not interpret business meaning.
 */

export type DeliveryEmailAttachment = {
  filename: string;
  content_type?: string | null;
  content_base64?: string | null;
  /** CID for inline images. Never a signed URL. */
  content_id?: string | null;
};

export const PLATFORM_PRODUCTION_RESEND_ROUTE = 'platform_production_resend' as const;

export type DeliveryEmailCredentialRoute = typeof PLATFORM_PRODUCTION_RESEND_ROUTE;

export type DeliveryEmailEnvelope = {
  organizationId: string;
  to: string;
  reply_to?: string | null;
  subject: string;
  body_text: string;
  body_html: string;
  attachments?: DeliveryEmailAttachment[];
  idempotencyKey?: string | null;
  /** Explicit Production Resend (`RESEND_API_KEY`). Default is organization provider config. */
  credentialRoute?: DeliveryEmailCredentialRoute | null;
  /**
   * Office display name for From on the Production Resend route.
   * Never an office mailbox. Omitted envelopes keep the platform from-name.
   */
  from_display_name?: string | null;
};

export type DeliveryEmailSendStatus = 'sent' | 'failed';

export type DeliveryEmailSendResult = {
  status: DeliveryEmailSendStatus;
  provider_message_id: string | null;
  failure_reason: string | null;
};
