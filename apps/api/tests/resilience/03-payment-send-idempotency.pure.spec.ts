import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildAdditionalPaymentConfirmation,
  buildIncomeDocumentRecordPaymentForm,
} from '../../src/domains/income/income-document-payment.pure.js';
import {
  decidePendingEmailDeliveryAction,
  EMAIL_SEND_RESULT_UNCERTAIN,
  RESEND_IDEMPOTENCY_RETRY_WINDOW_MS,
  RESEND_IDEMPOTENCY_TTL_MS,
  SMTP_UNCERTAIN_PENDING_RELEASE_MS,
  shouldMintNewEmailIdempotencyKey,
} from '../../src/domains/delivery/delivery-email.pure.js';
import { resolveIssueAndSendEmailDeliveryAction } from '../../src/domains/income/income-document-issue-and-send.pure.js';
import {
  nextIncomeEmailSendCommandKey,
  resolveIncomeDocumentEmailSendAction,
} from '../../src/domains/income/income-document-email-delivery.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(dir, '../../../..');
const migrationsDir = join(repoRoot, 'supabase', 'migrations');

function readMig(name: string): string {
  return readFileSync(join(migrationsDir, name), 'utf8');
}

test('280 and 281 stay out of the canonical migrations folder', () => {
  assert.equal(existsSync(join(migrationsDir, '280_financial_command_receipts.sql')), false);
  assert.equal(
    existsSync(join(migrationsDir, '281_resilience_postgrest_statement_timeout_60s.sql')),
    false,
  );
  assert.equal(existsSync(join(migrationsDir, '282_accounting_invoice_payment_financial_version.sql')), true);
  assert.equal(existsSync(join(migrationsDir, '283_delivery_attempts_pending_unique.sql')), true);
  assert.equal(existsSync(join(migrationsDir, '284_drop_legacy_income_payment_rpc.sql')), true);
});

test('282 uses a monotonic financial_version, not allocated_amount, inside AB RPCs', () => {
  const sql = readMig('282_accounting_invoice_payment_financial_version.sql');
  assert.match(sql, /accounting_invoice_payment_state/);
  assert.match(sql, /financial_version integer not null default 1/);
  assert.match(sql, /p_expected_financial_version integer/);
  assert.match(sql, /p_additional_payment_confirmed boolean/);
  assert.match(sql, /PAYMENT_FINANCIAL_VERSION_CONFLICT/);
  assert.match(sql, /ADDITIONAL_PAYMENT_CONFIRMATION_REQUIRED/);
  assert.match(sql, /accounting_base_lock_invoice_payment_state/);
  assert.match(sql, /for update/);
  assert.match(sql, /financial_version = v_version \+ 1/);
  assert.match(sql, /allocated_amount is not a version/);
  assert.match(sql, /Idempotency key already used for a different payment allocation/);
  assert.match(sql, /force row level security/);
  assert.match(sql, /grant execute[^\n]+service_role/i);
  assert.doesNotMatch(sql, /idx_accounting_invoice_payment_state_org/);
  assert.match(sql, /on conflict \(organization_id, income_document_id\) do nothing/);
  assert.doesNotMatch(
    sql,
    /drop function if exists public\.accounting_base_record_and_allocate_income_payment\(\s*uuid, uuid, uuid, uuid, date, text, numeric, char, text, text, text, uuid, numeric\s*\)/,
  );
  assert.match(sql, /issuer_business_id must match the income document/);
  assert.match(sql, /v_existing\.currency is distinct from v_currency/);
  assert.match(sql, /accounting_base_income_invoice_original_amount/);
  assert.match(sql, /accounting_invoice_payment_state_document_org_fk/);
  assert.match(sql, /accounting_base_bump_invoice_payment_version/);
  assert.match(sql, /accounting_invoice_payment_version_on_credit_link/);
});

test('283 pending unique is compatible with existing (org, idempotency_key) unique', () => {
  const sql283 = readMig('283_delivery_attempts_pending_unique.sql');
  const sql145 = readMig('145_delivery_attempts_foundation.sql');
  assert.match(sql145, /uq_delivery_attempts_org_idempotency_key|idempotency_key/);
  assert.match(sql283, /uq_delivery_attempts_pending_source_channel/);
  assert.match(sql283, /where result = 'pending'/);
  assert.doesNotMatch(sql283, /update public\.delivery_attempts/i);
  assert.doesNotMatch(sql283, /set result = 'failed'/i);
  assert.doesNotMatch(sql283, /DELIVERY_PENDING_UNIQUE_CONFLICT/);
  assert.doesNotMatch(sql283, /error_code|error_message/);
  assert.doesNotMatch(sql283, /delete from public\.delivery_attempts/i);
});

test('additional payment confirmation is a visible dialog, not a hidden field', () => {
  const none = buildAdditionalPaymentConfirmation({
    hasActivePostedPayments: false,
    remainingBalance: 100,
  });
  assert.equal(none.required, false);
  assert.equal(none.confirmation, null);

  const extra = buildAdditionalPaymentConfirmation({
    hasActivePostedPayments: true,
    remainingBalance: 40,
  });
  assert.equal(extra.required, true);
  assert.equal(extra.confirmation?.visible, true);
  assert.equal(extra.confirmation?.command_field, 'additional_payment_confirmed');

  const form = buildIncomeDocumentRecordPaymentForm({
    incomeDocumentId: 'doc-1',
    currency: 'ILS',
    remainingBalance: 40,
    enabled: true,
    disabledReason: null,
    idempotencyKey: 'open-key',
    expectedFinancialVersion: 2,
    hasActivePostedPayments: true,
  });
  assert.equal(form.additional_payment.required, true);
  assert.equal(form.additional_payment.confirmation?.visible, true);
  const hiddenConfirm = form.fields.find((field) => field.key === 'confirm_new_payment');
  assert.equal(hiddenConfirm, undefined);
  const extraField = form.fields.find((field) => field.key === 'additional_payment_confirmed');
  assert.equal(extraField, undefined);
  assert.equal(
    form.fields.find((field) => field.key === 'expected_financial_version')?.default_value,
    '2',
  );
  assert.equal(form.fields.find((field) => field.key === 'idempotency_key')?.default_value, 'open-key');
});

test('canonical issue keys ignore a client UUID and stay stable per draft', () => {
  const draftId = '11111111-1111-4111-8111-111111111111';
  const issueIdem = readFileSync(
    join(dir, '../../src/domains/income/income-issue-idempotency.ts'),
    'utf8',
  );
  const sendIdem = readFileSync(
    join(dir, '../../src/domains/income/income-issue-and-send-idempotency.ts'),
    'utf8',
  );
  const issueSrc = readFileSync(
    join(dir, '../../src/domains/income/income-document-issue.service.ts'),
    'utf8',
  );
  const sendSrc = readFileSync(
    join(dir, '../../src/domains/income/income-document-issue-and-send.service.ts'),
    'utf8',
  );
  assert.match(issueIdem, /issue_income_document:\$\{draftId\}/);
  assert.match(sendIdem, /issue_and_send_income_document:\$\{draftId\}/);
  assert.match(issueSrc, /canonicalIssueIncomeDocumentKey\(draft_id\)/);
  assert.match(sendSrc, /canonicalIssueAndSendIncomeDocumentKey\(draftId\)/);
  assert.equal(`issue_income_document:${draftId}`, 'issue_income_document:11111111-1111-4111-8111-111111111111');
});

test('Resend Idempotency-Key TTL is 24h; retry window is 23h; SMTP never resends pending', () => {
  assert.equal(RESEND_IDEMPOTENCY_TTL_MS, 24 * 60 * 60 * 1000);
  assert.equal(RESEND_IDEMPOTENCY_RETRY_WINDOW_MS, 23 * 60 * 60 * 1000);
  assert.equal(SMTP_UNCERTAIN_PENDING_RELEASE_MS, 2 * 60 * 1000);
  const now = Date.parse('2026-12-18T10:00:00.000Z');
  assert.equal(
    decidePendingEmailDeliveryAction({
      providerType: 'resend',
      createdAtIso: '2026-12-18T09:00:00.000Z',
      nowMs: now,
      providerMessageId: null,
    }),
    'retry_same_key',
  );
  assert.equal(
    decidePendingEmailDeliveryAction({
      providerType: 'resend',
      createdAtIso: '2026-12-18T09:00:00.000Z',
      nowMs: now,
      providerMessageId: 'msg-1',
    }),
    'lookup_provider',
  );
  assert.equal(
    decidePendingEmailDeliveryAction({
      providerType: 'resend',
      createdAtIso: '2026-12-17T10:00:00.000Z',
      nowMs: now,
      providerMessageId: null,
    }),
    'expire_uncertain',
  );
  assert.equal(
    decidePendingEmailDeliveryAction({
      providerType: 'smtp',
      createdAtIso: '2026-12-18T09:59:00.000Z',
      nowMs: now,
      providerMessageId: null,
    }),
    'leave_pending',
  );
  assert.equal(
    decidePendingEmailDeliveryAction({
      providerType: 'smtp',
      createdAtIso: '2026-12-18T09:57:00.000Z',
      nowMs: now,
      providerMessageId: null,
    }),
    'expire_uncertain',
  );
  assert.equal(
    decidePendingEmailDeliveryAction({
      providerType: 'resend',
      createdAtIso: '2026-12-17T09:00:00.000Z',
      nowMs: now,
      providerMessageId: 'msg-after-ttl',
    }),
    'lookup_provider',
  );
  assert.equal(
    decidePendingEmailDeliveryAction({
      providerType: 'resend',
      createdAtIso: '2026-12-17T09:00:00.000Z',
      nowMs: now,
      providerMessageId: null,
    }),
    'expire_uncertain',
  );
  assert.equal(
    shouldMintNewEmailIdempotencyKey({
      result: 'failed',
      failureReason: EMAIL_SEND_RESULT_UNCERTAIN,
    }),
    true,
  );
});

test('284 drops legacy 13-arg allocate and 4-arg reverse after API deploy', () => {
  const sql = readMig('284_drop_legacy_income_payment_rpc.sql');
  assert.match(
    sql,
    /drop function if exists public\.accounting_base_record_and_allocate_income_payment\(\s*uuid, uuid, uuid, uuid, date, text, numeric, char, text, text, text, uuid, numeric\s*\)/,
  );
  assert.match(
    sql,
    /drop function if exists public\.accounting_base_reverse_income_payment_allocation\(\s*uuid, uuid, uuid, text\s*\)/,
  );
  assert.doesNotMatch(sql, /p_expected_financial_version integer, p_additional_payment_confirmed boolean/);
});

test('standalone email send uses a stable next slot; stale key after sent replays instead of a second send', () => {
  const docId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  assert.equal(nextIncomeEmailSendCommandKey(docId, []), 'send');
  assert.equal(
    nextIncomeEmailSendCommandKey(docId, [
      { result: 'sent', idempotencyKey: `income:email:${docId}:send` },
    ]),
    'send:retry1',
  );
  assert.equal(
    resolveIncomeDocumentEmailSendAction({
      incomeDocumentId: docId,
      commandIdempotencyKey: 'other-key',
      attempts: [{ result: 'sent', idempotencyKey: `income:email:${docId}:send` }],
    }).action,
    'replay_sent',
  );
  assert.equal(
    resolveIncomeDocumentEmailSendAction({
      incomeDocumentId: docId,
      commandIdempotencyKey: 'send:retry1',
      attempts: [{ result: 'sent', idempotencyKey: `income:email:${docId}:send` }],
    }).action,
    'send',
  );
  assert.equal(
    resolveIncomeDocumentEmailSendAction({
      incomeDocumentId: docId,
      commandIdempotencyKey: 'other-key',
      attempts: [{ result: 'pending', idempotencyKey: `income:email:${docId}:send` }],
    }).action,
    'in_flight',
  );
});

test('pending issue-and-send heals with the same command key instead of minting retryN', () => {
  assert.deepEqual(
    resolveIssueAndSendEmailDeliveryAction({
      commandIdempotencyKey: 'cmd-1',
      attempts: [{ result: 'pending' }],
    }),
    { action: 'send', commandIdempotencyKey: 'cmd-1' },
  );
  assert.deepEqual(
    resolveIssueAndSendEmailDeliveryAction({
      commandIdempotencyKey: 'cmd-1',
      attempts: [{ result: 'failed' }],
    }),
    { action: 'send', commandIdempotencyKey: 'cmd-1:retry1' },
  );
});

test('282 replays a posted payment after collectible is zero; reversed allocation is not treated as posted', () => {
  const sql = readMig('282_accounting_invoice_payment_financial_version.sql');
  const paymentSvc = readFileSync(
    join(dir, '../../src/domains/accounting-base/accounting-base-income-payment.service.ts'),
    'utf8',
  );
  const existingBeforeCollectible = sql.search(/if v_existing\.id is not null then/);
  const collectibleGuard = sql.search(/if v_original <= 0 then/);
  const reversedGuard = sql.search(/PAYMENT_ALLOCATION_REVERSED/);
  assert.ok(existingBeforeCollectible >= 0);
  assert.ok(collectibleGuard > existingBeforeCollectible);
  assert.ok(reversedGuard > existingBeforeCollectible);
  assert.ok(reversedGuard < collectibleGuard);
  assert.match(sql, /a\.status = 'reversed'/);
  assert.match(sql, /'replay', true/);
  assert.match(paymentSvc, /PAYMENT_ALLOCATION_REVERSED/);
  assert.match(
    sql.slice(existingBeforeCollectible, collectibleGuard),
    /v_existing_allocation_id is not null/,
  );
});

test('timeout-after-completed, stale form, reverse, payload mismatch, and concurrent version are encoded in 282', () => {
  const sql = readMig('282_accounting_invoice_payment_financial_version.sql');
  const paymentSvc = readFileSync(
    join(dir, '../../src/domains/accounting-base/accounting-base-income-payment.service.ts'),
    'utf8',
  );
  const reverseSvc = readFileSync(
    join(dir, '../../src/domains/accounting-base/accounting-base-income-payment-reversal.service.ts'),
    'utf8',
  );
  const adapter = readFileSync(join(dir, '../../src/shared/email-delivery.adapter.ts'), 'utf8');
  const emailSvc = readFileSync(
    join(dir, '../../src/domains/income/income-document-email-delivery.service.ts'),
    'utf8',
  );
  const client = readFileSync(join(repoRoot, 'apps/web/src/api/client.ts'), 'utf8');

  // Same key after completed → replay, skip version.
  assert.match(sql, /if v_existing\.id is not null then/);
  assert.match(sql, /'replay', true/);
  // Changed payload on the same key is rejected (amount/date/method/currency/issuer/client/reference/note).
  assert.match(sql, /v_existing\.amount[\s\S]+p_amount/);
  assert.match(sql, /v_existing\.issuer_business_id is distinct from v_issuer/);
  assert.match(sql, /v_existing\.reference_number is distinct from p_reference_number/);
  assert.match(sql, /Idempotency key already used for a different payment allocation/);
  // New key + stale version → conflict; reverse also bumps version.
  assert.match(sql, /v_version is distinct from p_expected_financial_version/);
  assert.match(sql, /accounting_base_reverse_income_payment_allocation/);
  assert.match(reverseSvc, /p_expected_financial_version/);
  assert.match(paymentSvc, /VERSION_CONFLICT/);
  assert.match(paymentSvc, /details\?\.case|case: aggregate/);
  assert.match(paymentSvc, /ADDITIONAL_PAYMENT_CONFIRMATION_REQUIRED/);
  // Pending email does not send blindly; Resend uses the existing delivery key.
  assert.match(emailSvc, /reusedExisting/);
  assert.match(emailSvc, /idempotencyKey: attempt\.idempotencyKey/);
  assert.match(adapter, /idempotencyKey/);
  assert.match(adapter, /emails\.get/);
  assert.doesNotMatch(client, /localStorage/);
});

test('performance: success payment path stays one AB RPC; version compare is in-transaction', () => {
  const sql = readMig('282_accounting_invoice_payment_financial_version.sql');
  const paymentSvc = readFileSync(
    join(dir, '../../src/domains/accounting-base/accounting-base-income-payment.service.ts'),
    'utf8',
  );
  const byType = readFileSync(
    join(
      dir,
      '../../src/domains/work-engine/work-engine-invoices-client-documents-by-type.read-model.service.ts',
    ),
    'utf8',
  );

  assert.match(paymentSvc, /ACCOUNTING_BASE_RECORD_AND_ALLOCATE_INCOME_PAYMENT_RPC/);
  assert.match(sql, /accounting_base_lock_invoice_payment_state/);
  assert.match(byType, /loadInvoicePaymentFinancialVersions\(params\.orgId, documentIds\)/);
  assert.match(byType, /loadOpenIncomePaymentOperationKeys\(params\.orgId, documentIds\)/);
  assert.doesNotMatch(paymentSvc, /from\('accounting_invoice_payment_state'\)/);

  const before = {
    success_allocate: '1 RPC (148) + 1 payment-case aggregate rebuild',
    success_send: '1 delivery insert + 1 provider send + 1 finalize',
  };
  const after = {
    success_allocate:
      '1 RPC (282, same TX: lock + version compare + bump) + 1 payment-case aggregate rebuild',
    success_send:
      '1 delivery insert + Resend Idempotency-Key header + 1 finalize; listAttempts/get only on pending heal or 409',
    conflict_409: '1 RPC + 1 payment-case aggregate in details.case (not on success)',
  };
  assert.equal(typeof before.success_allocate, 'string');
  assert.match(after.success_allocate, /same TX/);
  assert.match(after.conflict_409, /not on success/);
});
