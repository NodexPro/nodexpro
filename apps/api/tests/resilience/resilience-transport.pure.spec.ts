import test from 'node:test';
import assert from 'node:assert/strict';
import { CircuitOpenError, DeadlineExceededError } from '../../src/shared/fetch-deadline.js';
import {
  classifyResilienceFailure,
  isDependencyTransportFailure,
  isUserCancellation,
} from '../../src/shared/resilience-transport.pure.js';

function withCause(code: string, message = 'connect failed'): Error {
  return Object.assign(new TypeError('fetch failed'), {
    cause: Object.assign(new Error(message), { code }),
  });
}

test('transport failures include refused, reset, DNS, TLS, and undici socket codes', () => {
  for (const code of [
    'ECONNREFUSED',
    'ECONNRESET',
    'ETIMEDOUT',
    'EHOSTUNREACH',
    'ENETUNREACH',
    'EAI_AGAIN',
    'ENOTFOUND',
    'UND_ERR_SOCKET',
    'UND_ERR_CONNECT_TIMEOUT',
    'UND_ERR_HEADERS_TIMEOUT',
    'UND_ERR_BODY_TIMEOUT',
  ]) {
    assert.equal(isDependencyTransportFailure(withCause(code)), true, code);
    assert.equal(classifyResilienceFailure(withCause(code)), 'network_failure', code);
  }
  assert.equal(
    isDependencyTransportFailure(Object.assign(new TypeError('fetch failed'), { code: 'UND_ERR_SOCKET' })),
    true,
  );
  assert.equal(isDependencyTransportFailure(new DeadlineExceededError(4000, 'https://x')), true);
  assert.equal(classifyResilienceFailure(new DeadlineExceededError(4000, 'https://x')), 'http_deadline');
});

test('non-transport errors are not counted as dependency loss', () => {
  assert.equal(isDependencyTransportFailure(new CircuitOpenError()), false);
  assert.equal(classifyResilienceFailure(new CircuitOpenError()), 'circuit_open');
  const abort = Object.assign(new Error('aborted'), { name: 'AbortError', code: 'ABORT_ERR' });
  assert.equal(isUserCancellation(abort), true);
  assert.equal(isDependencyTransportFailure(abort), false);
  assert.equal(isDependencyTransportFailure(new TypeError('x is not a function')), false);
  assert.equal(isDependencyTransportFailure(new TypeError('Cannot invoke an object which is possibly undefined')), false);
  assert.equal(classifyResilienceFailure({ code: 'TOO_MANY_REQUESTS', message: 'GLOBAL_BULKHEAD' }), 'bulkhead_rejection');
  assert.equal(classifyResilienceFailure({ message: 'canceling statement due to statement timeout' }), 'statement_timeout');
  assert.equal(classifyResilienceFailure({ message: 'canceling statement due to lock timeout' }), 'lock_timeout');
  assert.equal(
    classifyResilienceFailure({ message: 'remaining connection slots are reserved' }),
    'pool_acquisition_timeout',
  );
});
