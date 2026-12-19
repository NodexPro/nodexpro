import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { sendEmail } from '../../src/domains/delivery/delivery-email.transport.js';
import type { DeliveryEmailTransportDeps } from '../../src/domains/delivery/delivery-email.transport.js';
import type { DeliveryEmailEnvelope } from '../../src/domains/delivery/delivery-email.types.js';
import {
  buildResendApiAttachments,
  type EmailDeliveryAdapter,
  type EmailSendInput,
} from '../../src/shared/email-delivery.adapter.js';
import type { OwnerEmailProviderConfigResolved } from '../../src/shared/owner-email-provider-config.service.js';
import {
  EMAIL_SEND_RESULT_UNCERTAIN,
  isUncertainEmailDeliveryFailure,
  normalizeDeliveryEmailFailureReason,
  shouldMintNewEmailIdempotencyKey,
  validateDeliveryEmailEnvelope,
} from '../../src/domains/delivery/delivery-email.pure.js';
import { randomUUID } from 'node:crypto';

const dir = dirname(fileURLToPath(import.meta.url));
const deliveryDir = join(dir, '../../src/domains/delivery');

test('delivery email transport source has no forbidden module imports', () => {
  const source = readFileSync(join(deliveryDir, 'delivery-email.transport.ts'), 'utf8');
  assert.doesNotMatch(source, /from\s+['"].*\/docflow\//i);
  assert.doesNotMatch(source, /from\s+['"].*\/income\//i);
  assert.doesNotMatch(source, /invoice/i);
});

function baseEnvelope(overrides: Partial<DeliveryEmailEnvelope> = {}): DeliveryEmailEnvelope {
  return {
    organizationId: randomUUID(),
    to: 'recipient@example.com',
    subject: 'Subject',
    body_text: 'Plain body',
    body_html: '<p>HTML body</p>',
    ...overrides,
  };
}

function mockProviderConfig(): OwnerEmailProviderConfigResolved {
  return {
    providerType: 'resend',
    providerDisplayName: 'Resend',
    fromEmail: 'noreply@example.com',
    fromName: 'Example',
    apiKey: 'test-key',
    smtp: { host: null, port: null, user: null, password: null },
    customApi: {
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
    },
    isConfigured: true,
  };
}

function mockDeps(handler: (input: EmailSendInput) => Promise<{ providerMessageId: string | null }>): DeliveryEmailTransportDeps {
  return {
    resolveProvider: async () => mockProviderConfig(),
    createAdapter: () =>
      ({
        sendEmail: handler,
      }) as EmailDeliveryAdapter,
    sendViaAdapter: (adapter, input) => adapter.sendEmail(input),
  };
}

test('sendEmail returns sent with provider_message_id', async () => {
  const captured: EmailSendInput[] = [];
  const result = await sendEmail(
    baseEnvelope({
      reply_to: 'reply@example.com',
      attachments: [{ filename: 'doc.pdf', content_type: 'application/pdf', content_base64: 'aGVsbG8=' }],
    }),
    mockDeps(async (input) => {
      captured.push(input);
      return { providerMessageId: 'msg-123' };
    }),
  );
  assert.equal(result.status, 'sent');
  assert.equal(result.provider_message_id, 'msg-123');
  assert.equal(result.failure_reason, null);
  assert.equal(captured.length, 1);
  assert.equal(captured[0]?.reply_to, 'reply@example.com');
  assert.equal(captured[0]?.attachments?.[0]?.filename, 'doc.pdf');
});

test('sendEmail returns failed when provider is not configured', async () => {
  const result = await sendEmail(baseEnvelope(), {
    resolveProvider: async () => null,
    createAdapter: () => ({ sendEmail: async () => ({ providerMessageId: null }) }) as EmailDeliveryAdapter,
    sendViaAdapter: (adapter, input) => adapter.sendEmail(input),
  });
  assert.equal(result.status, 'failed');
  assert.equal(result.failure_reason, 'email_provider_not_configured');
});

test('sendEmail returns failed when adapter throws', async () => {
  const result = await sendEmail(
    baseEnvelope(),
    mockDeps(async () => {
      throw new Error('email_send_failed:provider_timeout');
    }),
  );
  assert.equal(result.status, 'failed');
  assert.equal(result.failure_reason, 'provider_timeout');
});

test('validateDeliveryEmailEnvelope requires recipient and body', () => {
  assert.throws(() => validateDeliveryEmailEnvelope(baseEnvelope({ to: '' })));
  assert.throws(() =>
    validateDeliveryEmailEnvelope(baseEnvelope({ body_text: '', body_html: '' })),
  );
});

test('shared email adapter is re-exported by docflow without logic duplication', () => {
  const docflowAdapter = readFileSync(
    join(dir, '../../src/domains/docflow/email-delivery.adapter.ts'),
    'utf8',
  );
  assert.match(docflowAdapter, /shared\/email-delivery\.adapter/);
});

test('SMTP adapter bounds connect/socket wait and closes the transport', () => {
  const adapter = readFileSync(join(dir, '../../src/shared/email-delivery.adapter.ts'), 'utf8');
  assert.match(adapter, /connectionTimeout: 8_000/);
  assert.match(adapter, /greetingTimeout: 8_000/);
  assert.match(adapter, /socketTimeout: 15_000/);
  assert.match(adapter, /transporter\.close\(\)/);
});

test('provider path is org-resolved Resend, SMTP, SendGrid, or custom API', () => {
  const adapter = readFileSync(join(dir, '../../src/shared/email-delivery.adapter.ts'), 'utf8');
  const transport = readFileSync(join(dir, '../../src/domains/delivery/delivery-email.transport.ts'), 'utf8');
  assert.match(transport, /resolveEmailProvider/);
  assert.match(transport, /createEmailDeliveryAdapter/);
  assert.match(adapter, /providerType === 'resend'/);
  assert.match(adapter, /providerType === 'sendgrid'/);
  assert.match(adapter, /providerType === 'smtp'/);
  assert.match(adapter, /providerType === 'custom_api'/);
});

test('provider failure reasons redact credentials and stay bounded', async () => {
  const redacted = normalizeDeliveryEmailFailureReason(
    new Error('email_send_failed:Invalid login: password=secret smtp://user:pass@smtp.example.com'),
  );
  assert.doesNotMatch(redacted, /secret/);
  assert.doesNotMatch(redacted, /user:pass@/);
  assert.ok(redacted.length <= 180);
  const viaSend = await sendEmail(
    baseEnvelope(),
    mockDeps(async () => {
      throw new Error('email_send_failed:Authorization: Bearer super-secret-token');
    }),
  );
  assert.equal(viaSend.status, 'failed');
  assert.doesNotMatch(String(viaSend.failure_reason), /super-secret-token/);
});

test('timeout and network failures stay uncertain and do not mint a new idempotency key', () => {
  assert.equal(isUncertainEmailDeliveryFailure('email_send_failed:Timeout'), true);
  assert.equal(isUncertainEmailDeliveryFailure('smtp socket hang up'), true);
  assert.equal(isUncertainEmailDeliveryFailure('email_provider_not_configured'), false);
  assert.equal(shouldMintNewEmailIdempotencyKey(null), false);
  assert.equal(shouldMintNewEmailIdempotencyKey({ result: 'pending' }), false);
  assert.equal(
    shouldMintNewEmailIdempotencyKey({ result: 'failed', failureReason: 'ETIMEDOUT' }),
    false,
  );
  assert.equal(
    shouldMintNewEmailIdempotencyKey({ result: 'failed', failureReason: 'email_provider_not_configured' }),
    true,
  );
  assert.equal(
    shouldMintNewEmailIdempotencyKey({ result: 'failed', failureReason: EMAIL_SEND_RESULT_UNCERTAIN }),
    true,
  );
  assert.equal(isUncertainEmailDeliveryFailure(EMAIL_SEND_RESULT_UNCERTAIN), false);
  assert.equal(shouldMintNewEmailIdempotencyKey({ result: 'sent' }), true);
});

test('Resend wire attachments are base64 strings, not Buffer JSON', () => {
  const pdf = Buffer.from('%PDF-hello').toString('base64');
  const wire = buildResendApiAttachments([
    { filename: 'client-document-list.pdf', content_type: 'application/pdf', content_base64: pdf },
  ]);
  const serialized = JSON.stringify({ attachments: wire });
  assert.equal(JSON.parse(serialized).attachments[0]?.content, pdf);
  assert.equal(typeof JSON.parse(serialized).attachments[0]?.content, 'string');
  assert.doesNotMatch(serialized, /"type":"Buffer"/);
  assert.equal(Buffer.isBuffer(wire?.[0]?.content), false);
});

test('Resend adapter matches working owner-config send: base64 content and Idempotency-Key header', () => {
  const adapter = readFileSync(join(dir, '../../src/shared/email-delivery.adapter.ts'), 'utf8');
  const docflowInvite = readFileSync(
    join(dir, '../../src/domains/docflow/docflow-commands.service.ts'),
    'utf8',
  );
  const annualEmail = readFileSync(
    join(dir, '../../src/domains/client-operations/client-annual-client-document-list.service.ts'),
    'utf8',
  );
  const ownerAlert = readFileSync(join(dir, '../../src/shared/owner-resilience-alert.service.ts'), 'utf8');
  assert.match(adapter, /buildResendApiAttachments/);
  assert.match(adapter, /content: requireAttachmentBase64\(attachment\)/);
  assert.doesNotMatch(
    adapter.slice(adapter.indexOf('function resendAttachments'), adapter.indexOf('function smtpAttachments')),
    /attachmentContentBuffer/,
  );
  assert.match(adapter, /headers: \{ 'Idempotency-Key': idempotencyKey \}/);
  assert.doesNotMatch(adapter, /emails\.send\(payload, \{ idempotencyKey \}\)/);
  assert.match(ownerAlert, /'Idempotency-Key': idempotencyKey/);
  assert.match(docflowInvite, /return adapter\.sendEmail\(\{/);
  assert.doesNotMatch(
    docflowInvite.slice(
      docflowInvite.indexOf('return adapter.sendEmail({'),
      docflowInvite.indexOf('return adapter.sendEmail({') + 220,
    ),
    /idempotencyKey|attachments/,
  );
  assert.match(annualEmail, /sendEmail\(envelope\)/);
  assert.match(annualEmail, /content_base64: file\.fileBase64/);
  assert.match(annualEmail, /idempotencyKey: attempt\.idempotencyKey/);
});

test('sendEmail forwards idempotencyKey to the adapter', async () => {
  const captured: EmailSendInput[] = [];
  await sendEmail(
    baseEnvelope({ idempotencyKey: 'client-document-list-email:send-1' }),
    mockDeps(async (input) => {
      captured.push(input);
      return { providerMessageId: 'msg-idemp' };
    }),
  );
  assert.equal(captured[0]?.idempotencyKey, 'client-document-list-email:send-1');
});
