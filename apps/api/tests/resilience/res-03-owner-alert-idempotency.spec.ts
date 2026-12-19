import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { ownerAlertIdempotencyKey, parseResendSendResponse } from '../../src/shared/owner-resilience-alert.pure.js';
import { sendOwnerResilienceAlertEmail } from '../../src/shared/owner-resilience-alert.service.js';

const ID = '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794';

test('Idempotency-Key is stable for one logical alert and distinct across incidents', () => {
  const accident = {
    kind: 'accident' as const,
    recordedAt: '2026-12-19T08:00:00.000Z',
    to: 'owner@example.com',
    reasons: ['postgres', 'auth'],
  };
  const again = ownerAlertIdempotencyKey(accident);
  assert.equal(ownerAlertIdempotencyKey(accident), again);
  assert.match(again, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  const recovery = ownerAlertIdempotencyKey({ ...accident, kind: 'recovery' });
  const otherIncident = ownerAlertIdempotencyKey({ ...accident, recordedAt: '2026-12-19T09:00:00.000Z' });
  const otherTo = ownerAlertIdempotencyKey({ ...accident, to: 'other@example.com' });
  assert.notEqual(recovery, again);
  assert.notEqual(otherIncident, again);
  assert.notEqual(otherTo, again);
});

test('409 with a Resend id is treated as the original send, not a new success', () => {
  const parsed = parseResendSendResponse(409, JSON.stringify({ id: ID }));
  assert.equal(parsed.sent, true);
  assert.equal(parsed.id, ID);
  assert.equal(parsed.retryable, false);
  assert.equal(parseResendSendResponse(200, '{}').sent, false);
});

test('isolated delivery endpoint: lost response retries the same Idempotency-Key and does not fake success', async () => {
  const keys: string[] = [];
  let posts = 0;
  const server = http.createServer((req, res) => {
    if (req.method !== 'POST') {
      res.statusCode = 404;
      res.end();
      return;
    }
    posts += 1;
    keys.push(String(req.headers['idempotency-key'] ?? ''));
    if (posts === 1) {
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: ID }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const endpoint = `http://127.0.0.1:${address.port}/emails`;
  try {
    const result = await sendOwnerResilienceAlertEmail({
      kind: 'accident',
      reasons: ['postgres'],
      recordedAt: '2026-12-19T10:00:00.000Z',
      env: {
        RESEND_API_KEY: 're_test_isolated',
        PLATFORM_OWNER_EMAIL: 'owner@example.com',
        RESILIENCE_ALERT_FROM: 'NodexPro <alerts@example.com>',
      },
      sleep: async () => undefined,
      endpoint,
      deadlineMs: 80,
    });
    assert.equal(result.sent, true);
    assert.equal(result.id, ID);
    assert.ok(posts >= 2);
    assert.ok(keys.every((key) => key === keys[0] && key.length > 0));
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});
