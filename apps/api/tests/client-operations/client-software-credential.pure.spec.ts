import assert from 'node:assert/strict';
import test from 'node:test';
import { sanitizeSoftwareAccessWrite } from '../../src/domains/client-operations/client-software-credential.pure.js';

test('a typed username matching the office email is kept as a client software identity', () => {
  const write = sanitizeSoftwareAccessWrite({
    incomingUsername: '  Owner@Office.com  ',
    incomingPassword: 'client-software-secret',
  });
  assert.equal(write.username, 'Owner@Office.com');
  assert.equal(write.password, 'client-software-secret');
});

test('empty password does not overwrite a stored secret', () => {
  const write = sanitizeSoftwareAccessWrite({
    incomingUsername: 'owner@office.com',
    incomingPassword: '   ',
  });
  assert.equal(write.username, 'owner@office.com');
  assert.equal(write.password, null);
  assert.equal(write.clearPassword, false);
});

test('explicit clearPassword nulls the stored secret without requiring a typed replacement', () => {
  const write = sanitizeSoftwareAccessWrite({
    incomingUsername: 'client.software.user',
    incomingPassword: '',
    clearPassword: true,
  });
  assert.equal(write.username, 'client.software.user');
  assert.equal(write.password, null);
  assert.equal(write.clearPassword, true);
});

test('unrelated client software usernames keep the typed password', () => {
  const write = sanitizeSoftwareAccessWrite({
    incomingUsername: 'client.software.user',
    incomingPassword: 'client-software-secret',
  });
  assert.equal(write.username, 'client.software.user');
  assert.equal(write.password, 'client-software-secret');
});
