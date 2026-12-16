import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SOFTWARE_BUSINESS_IDENTIFIER_MAX_LENGTH,
  sanitizeSoftwareBusinessIdentifier,
} from '../../src/domains/client-operations/software-business-identifier.pure.js';

test('מזהה עסק keeps leading zeros and punctuation; empty becomes null', () => {
  assert.equal(SOFTWARE_BUSINESS_IDENTIFIER_MAX_LENGTH, 200);
  assert.equal(sanitizeSoftwareBusinessIdentifier(' 00-AB/1 '), '00-AB/1');
  assert.equal(sanitizeSoftwareBusinessIdentifier('00123'), '00123');
  assert.equal(sanitizeSoftwareBusinessIdentifier('   '), null);
  assert.equal(sanitizeSoftwareBusinessIdentifier(null), null);
  assert.equal(sanitizeSoftwareBusinessIdentifier(undefined), null);
});
