import test from 'node:test';
import assert from 'node:assert/strict';
import { sendOwnerResilienceAlertEmail } from '../../src/shared/owner-resilience-alert.service.js';

const ID = '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794';
const env = {
  RESEND_API_KEY: 're_test_not_a_live_key',
  PLATFORM_OWNER_EMAIL: 'owner@example.com',
  RESILIENCE_ALERT_FROM: 'alerts@nodexpro.com',
};

test('owner alert send returns id only on HTTP 2xx with Resend id', async () => {
  const original = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    urls.push(String(input));
    const headers = new Headers(init?.headers);
    assert.match(String(headers.get('user-agent') || ''), /^resend-node:/);
    assert.equal(headers.get('accept'), 'application/json');
    return new Response(JSON.stringify({ id: ID }), { status: 200 });
  }) as typeof fetch;
  try {
    const result = await sendOwnerResilienceAlertEmail({
      kind: 'accident',
      reasons: ['postgres'],
      recordedAt: '2026-12-18T00:00:00Z',
      env,
      sleep: async () => undefined,
    });
    assert.equal(result.sent, true);
    assert.equal(result.id, ID);
    assert.equal(urls.length, 1);
    assert.match(urls[0], /api\.resend\.com\/emails/);
  } finally {
    globalThis.fetch = original;
  }
});

test('owner alert send does not mark sent on 200 without id', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response('{}', { status: 200 })) as typeof fetch;
  try {
    await assert.rejects(
      () =>
        sendOwnerResilienceAlertEmail({
          kind: 'accident',
          reasons: ['postgres'],
          recordedAt: '2026-12-18T00:00:00Z',
          env,
          sleep: async () => undefined,
        }),
      /owner alert Resend failed: 200/,
    );
  } finally {
    globalThis.fetch = original;
  }
});

test('owner alert send does not retry 401 and does not mark sent', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return new Response(JSON.stringify({ name: 'validation_error', message: 'API key is invalid' }), { status: 401 });
  }) as typeof fetch;
  try {
    await assert.rejects(
      () =>
        sendOwnerResilienceAlertEmail({
          kind: 'recovery',
          reasons: ['postgres', 'auth'],
          recordedAt: '2026-12-18T00:00:00Z',
          env,
          sleep: async () => undefined,
        }),
      /owner alert Resend failed: 401/,
    );
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = original;
  }
});

test('owner alert send retries 503 then succeeds with id', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    if (calls === 1) return new Response('upstream', { status: 503 });
    return new Response(JSON.stringify({ id: ID }), { status: 200 });
  }) as typeof fetch;
  try {
    const result = await sendOwnerResilienceAlertEmail({
      kind: 'accident',
      reasons: ['auth'],
      recordedAt: '2026-12-18T00:00:00Z',
      env,
      sleep: async () => undefined,
    });
    assert.equal(result.sent, true);
    assert.equal(result.id, ID);
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = original;
  }
});

test('owner alert send ignores invitation from and skips without RESILIENCE_ALERT_FROM', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return new Response(JSON.stringify({ id: ID }), { status: 200 });
  }) as typeof fetch;
  try {
    const result = await sendOwnerResilienceAlertEmail({
      kind: 'accident',
      reasons: ['postgres'],
      recordedAt: '2026-12-18T00:00:00Z',
      env: {
        RESEND_API_KEY: 're_test_not_a_live_key',
        PLATFORM_OWNER_EMAIL: 'owner@example.com',
        EMAIL_FROM: 'invites@mailer.nodexpro.com',
        INVITE_FROM_EMAIL: 'NodexPro <noreply@mailer.nodexpro.com>',
      },
      sleep: async () => undefined,
    });
    assert.equal(result.sent, false);
    assert.equal(result.skipped, 'RESILIENCE_ALERT_FROM');
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = original;
  }
});

test('owner alert send skips missing secrets without calling Resend', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return new Response(JSON.stringify({ id: ID }), { status: 200 });
  }) as typeof fetch;
  try {
    const result = await sendOwnerResilienceAlertEmail({
      kind: 'accident',
      reasons: ['postgres'],
      recordedAt: '2026-12-18T00:00:00Z',
      env: {},
      sleep: async () => undefined,
    });
    assert.equal(result.sent, false);
    assert.equal(result.skipped, 'RESEND_API_KEY');
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = original;
  }
});
