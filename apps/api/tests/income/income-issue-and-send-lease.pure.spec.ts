import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  decideIssueAndSendLeaseKind,
  resolveIssueAndSendEmailDeliveryAction,
  shouldCompleteIssueAndSendLease,
} from '../../src/domains/income/income-document-issue-and-send.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));

test('in_flight without issued document stays a conflict; issued document heals to send_only', () => {
  assert.equal(
    decideIssueAndSendLeaseKind({
      uniqueConflict: true,
      completed: false,
      issuedDocumentId: null,
    }),
    'in_flight',
  );
  assert.equal(
    decideIssueAndSendLeaseKind({
      uniqueConflict: true,
      completed: false,
      issuedDocumentId: 'doc-1',
    }),
    'send_only',
  );
  assert.equal(
    decideIssueAndSendLeaseKind({
      uniqueConflict: true,
      completed: true,
      issuedDocumentId: 'doc-1',
    }),
    'replay',
  );
});

test('lease completes only after a confirmed sent delivery', () => {
  assert.equal(shouldCompleteIssueAndSendLease('sent'), true);
  assert.equal(shouldCompleteIssueAndSendLease('failed'), false);
  assert.equal(shouldCompleteIssueAndSendLease('not_attempted'), false);
});

test('issued+sent does not resend; issued+failed retries with a new delivery key', () => {
  const commandKey = 'cmd-1';
  assert.deepEqual(
    resolveIssueAndSendEmailDeliveryAction({
      commandIdempotencyKey: commandKey,
      attempts: [{ result: 'sent' }],
    }),
    { action: 'skip_sent' },
  );
  assert.deepEqual(
    resolveIssueAndSendEmailDeliveryAction({
      commandIdempotencyKey: commandKey,
      attempts: [{ result: 'failed' }],
    }),
    { action: 'send', commandIdempotencyKey: `${commandKey}:retry1` },
  );
  assert.deepEqual(
    resolveIssueAndSendEmailDeliveryAction({
      commandIdempotencyKey: commandKey,
      attempts: [{ result: 'pending' }],
    }),
    { action: 'send', commandIdempotencyKey: commandKey },
  );
});

test('issue lease begin heals from domain document instead of throwing in_flight', () => {
  const source = readFileSync(join(dir, '../../src/domains/income/income-issue-idempotency.ts'), 'utf8');
  assert.match(source, /findIssuedIncomeDocumentIdBySourceDraft/);
  assert.match(source, /organization_id/);
  assert.match(source, /source_draft_id/);
  assert.match(source, /completeIncomeIssueIdempotency/);
  assert.match(source, /idempotency_in_flight/);
});

test('issue-and-send does not complete lease or report success when send failed', () => {
  const orchestrator = readFileSync(
    join(dir, '../../src/domains/income/income-document-issue-and-send.service.ts'),
    'utf8',
  );
  const begin = readFileSync(
    join(dir, '../../src/domains/income/income-issue-and-send-idempotency.ts'),
    'utf8',
  );
  assert.match(orchestrator, /INCOME_ISSUE_AND_SEND_DELIVERY_FAILED/);
  assert.match(orchestrator, /listAttempts/);
  assert.match(orchestrator, /shouldCompleteIssueAndSendLease/);
  assert.match(orchestrator, /inspectExistingDelivery/);
  assert.match(orchestrator, /kind === 'send_only'/);
  assert.match(orchestrator, /findIssuedIncomeDocumentIdBySourceDraft/);
  assert.match(begin, /send_only/);
  assert.match(begin, /decideIssueAndSendLeaseKind/);
  assert.doesNotMatch(orchestrator, /completeIncomeIssueAndSendIdempotency\(\{[\s\S]*deliveryResult === 'failed'/);
});
