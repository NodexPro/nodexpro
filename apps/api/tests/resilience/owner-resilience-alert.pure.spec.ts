import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyOwnerAlertSendResult,
  classifyResendResponseBody,
  isValidResendEmailId,
  OWNER_ALERT_MAX_SEND_ATTEMPTS,
  parseResendSendResponse,
  planOwnerAlertSend,
} from '../../src/shared/owner-resilience-alert.pure.js';

const ID = '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794';

test('Resend success is HTTP 2xx plus a valid email id only', () => {
  assert.equal(isValidResendEmailId(ID), true);
  assert.equal(isValidResendEmailId('not-an-id'), false);
  assert.equal(isValidResendEmailId(''), false);
  assert.equal(isValidResendEmailId(null), false);
  assert.deepEqual(parseResendSendResponse(200, JSON.stringify({ id: ID })), {
    sent: true,
    id: ID,
    retryable: false,
    errorName: null,
  });
  assert.equal(parseResendSendResponse(201, JSON.stringify({ id: ID })).sent, true);
  assert.equal(parseResendSendResponse(200, '{}').sent, false);
  assert.equal(parseResendSendResponse(200, '{"id":"ok"}').sent, false);
  assert.equal(parseResendSendResponse(200, '').sent, false);
  assert.equal(parseResendSendResponse(200, 'not-json').sent, false);
  assert.equal(parseResendSendResponse(200, JSON.stringify({ id: ID, extra: true })).id, ID);
});

test('Resend 4xx is not sent and not retryable; 5xx/429 are retryable', () => {
  const unauthorized = parseResendSendResponse(401, '{"name":"validation_error","message":"API key is invalid"}');
  assert.equal(unauthorized.sent, false);
  assert.equal(unauthorized.retryable, false);
  assert.equal(unauthorized.id, null);
  assert.equal(parseResendSendResponse(403, '{"id":"' + ID + '"}').sent, false);
  assert.equal(parseResendSendResponse(409, JSON.stringify({ id: ID })).sent, true);
  assert.equal(parseResendSendResponse(422, '{"name":"validation_error"}').retryable, false);
  assert.equal(parseResendSendResponse(429, '{"name":"rate_limit"}').retryable, true);
  assert.equal(parseResendSendResponse(500, '{}').retryable, true);
  assert.equal(parseResendSendResponse(0, '').retryable, true);
  assert.equal(classifyResendResponseBody(403, 'text/html', '<!DOCTYPE html><html>cloudflare</html>'), 'html');
  assert.equal(parseResendSendResponse(403, '<!DOCTYPE html><html>Attention Required</html>').errorName, 'edge_block');
  assert.equal(parseResendSendResponse(403, '<!DOCTYPE html><html>Attention Required</html>').sent, false);
});

test('failed send is not marked lastKind; pending retries then stops', () => {
  const planned = planOwnerAlertSend({ kind: 'accident', pendingKind: null, pendingAttempts: 0 });
  assert.equal(planned.toSend, 'accident');
  const failed = applyOwnerAlertSendResult({
    pendingKind: planned.pendingKind,
    pendingAttempts: planned.pendingAttempts,
    lastKind: null,
    lastAt: null,
    toSend: planned.toSend,
    sent: false,
    now: 1000,
  });
  assert.equal(failed.lastKind, null);
  assert.equal(failed.lastAt, null);
  assert.equal(failed.pendingKind, 'accident');
  assert.equal(failed.pendingAttempts, 1);

  const retry = planOwnerAlertSend({
    kind: 'none',
    pendingKind: failed.pendingKind,
    pendingAttempts: failed.pendingAttempts,
  });
  assert.equal(retry.toSend, 'accident');

  let state = failed;
  for (let i = 0; i < OWNER_ALERT_MAX_SEND_ATTEMPTS; i++) {
    const plan = planOwnerAlertSend({
      kind: 'none',
      pendingKind: state.pendingKind,
      pendingAttempts: state.pendingAttempts,
    });
    if (!plan.toSend) break;
    state = applyOwnerAlertSendResult({
      ...state,
      pendingKind: plan.pendingKind,
      pendingAttempts: plan.pendingAttempts,
      toSend: plan.toSend,
      sent: false,
      now: 2000 + i,
    });
  }
  assert.equal(state.lastKind, null);
  assert.equal(state.pendingKind, null);
  assert.equal(state.pendingAttempts >= OWNER_ALERT_MAX_SEND_ATTEMPTS, true);
  assert.equal(
    planOwnerAlertSend({ kind: 'none', pendingKind: state.pendingKind, pendingAttempts: state.pendingAttempts }).toSend,
    null,
  );
});

test('successful send stores lastKind and clears pending; recovery still sends after failed accident', () => {
  const ok = applyOwnerAlertSendResult({
    pendingKind: 'accident',
    pendingAttempts: 0,
    lastKind: null,
    lastAt: null,
    toSend: 'accident',
    sent: true,
    now: 50,
  });
  assert.equal(ok.lastKind, 'accident');
  assert.equal(ok.lastAt, 50);
  assert.equal(ok.pendingKind, null);

  const afterFail = applyOwnerAlertSendResult({
    pendingKind: 'accident',
    pendingAttempts: 1,
    lastKind: null,
    lastAt: null,
    toSend: 'accident',
    sent: false,
    now: 60,
  });
  const recoveryPlan = planOwnerAlertSend({
    kind: 'recovery',
    pendingKind: afterFail.pendingKind,
    pendingAttempts: afterFail.pendingAttempts,
  });
  assert.equal(recoveryPlan.toSend, 'recovery');
  assert.equal(recoveryPlan.pendingAttempts, 0);
});
