import test from 'node:test';
import assert from 'node:assert/strict';
import {
  enterAuthorizedClient,
  isCurrentAuthorizedClient,
} from '../../src/domains/client-operations/client-operations-authorized-client.js';

test('authorized-client mark is request-scoped and tenant+client exact', () => {
  assert.equal(isCurrentAuthorizedClient('org-a', 'client-1'), false);
  enterAuthorizedClient('org-a', 'client-1');
  assert.equal(isCurrentAuthorizedClient('org-a', 'client-1'), true);
  assert.equal(isCurrentAuthorizedClient('org-a', 'client-2'), false);
  assert.equal(isCurrentAuthorizedClient('org-b', 'client-1'), false);
});
