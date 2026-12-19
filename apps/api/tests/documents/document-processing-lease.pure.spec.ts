import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  leaseOwnershipHeld,
  terminalAttemptsReached,
} from '../../src/domains/documents/document-processing-lease.pure.js';

test('stale worker lease cannot finish a job claimed by a newer lease', () => {
  const first = 'lease-a';
  const second = 'lease-b';
  assert.equal(leaseOwnershipHeld({ callerLease: first, rowLease: first }), true);
  assert.equal(leaseOwnershipHeld({ callerLease: first, rowLease: second }), false);
  assert.equal(leaseOwnershipHeld({ callerLease: null, rowLease: second }), false);
  assert.equal(leaseOwnershipHeld({ callerLease: first, rowLease: null }), false);
});

test('exhausted attempts are terminal', () => {
  assert.equal(terminalAttemptsReached(5, 5), true);
  assert.equal(terminalAttemptsReached(4, 5), false);
});

test('document worker fails closed on lost lease and missing touch RPC', () => {
  const worker = readFileSync(
    fileURLToPath(new URL('../../src/domains/documents/document-processing.worker.ts', import.meta.url)),
    'utf8',
  );
  assert.match(worker, /leaseOwnershipHeld/);
  assert.match(worker, /if \(isMissingRpc\(touched\.error\)\) return false/);
  assert.doesNotMatch(worker, /if \(isMissingRpc\(touched\.error\)\) return true/);
});
