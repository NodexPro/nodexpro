import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveClientOperationsRegistryCommandErrorKey } from '../src/lib/client-operations-registry-command-error.pure.js';

test('distinct filing HTTP 400 codes are not collapsed into one key', () => {
  assert.equal(
    resolveClientOperationsRegistryCommandErrorKey({ code: 'OBLIGATION_PERIOD_MISMATCH' }),
    'clientOperations.registry.reporting.filing.periodMismatch',
  );
  assert.equal(
    resolveClientOperationsRegistryCommandErrorKey({ code: 'VAT_PERIOD_NOT_FILEABLE' }),
    'clientOperations.registry.reporting.filing.periodNotFileable',
  );
  assert.equal(
    resolveClientOperationsRegistryCommandErrorKey({
      message: 'cannot create VAT obligation for this period',
    }),
    'clientOperations.registry.reporting.filing.periodNotFileable',
  );
  assert.equal(
    resolveClientOperationsRegistryCommandErrorKey({ code: 'OBLIGATION_NOT_READY' }),
    'clientOperations.registry.reporting.filing.notReady',
  );
  assert.notEqual(
    resolveClientOperationsRegistryCommandErrorKey({ code: 'VAT_PERIOD_NOT_FILEABLE' }),
    resolveClientOperationsRegistryCommandErrorKey({ code: 'OBLIGATION_FILING_NOT_RECORDED' }),
  );
  assert.equal(
    resolveClientOperationsRegistryCommandErrorKey({ code: 'UPLOAD_ACTIVE_CONTENT_REJECTED' }),
    'clientOperations.registry.errors.activePdfRejected',
  );
  assert.equal(
    resolveClientOperationsRegistryCommandErrorKey({
      message: 'PDF contains active or scripted content',
    }),
    'clientOperations.registry.errors.activePdfRejected',
  );
});
