import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertSafeDocumentStorageKey,
  buildDocumentDirectUploadStorageKey,
  canBeginDocumentUploadSession,
  canCompleteDocumentUploadSession,
  DOCUMENT_DIRECT_UPLOAD_MAX_BYTES,
  DOCUMENT_DIRECT_UPLOAD_MAX_CONCURRENT_PER_ORG,
  isExpiredUploadSession,
  officeStorageUsageSnapshot,
  sanitizeDocumentUploadFileName,
  scanStatusForDirectUploadAvailability,
  sha256Hex,
} from '../../src/domains/documents/document-direct-upload.pure.js';

test('storage keys stay inside the organization prefix and reject traversal', () => {
  const key = buildDocumentDirectUploadStorageKey({
    organizationId: 'org-1',
    sessionId: 'sess-1',
    kind: 'create',
  });
  assert.equal(key, 'org-1/documents/uploads/sess-1');
  assert.equal(assertSafeDocumentStorageKey({ organizationId: 'org-1', storageKey: key }).ok, true);
  assert.equal(assertSafeDocumentStorageKey({ organizationId: 'org-2', storageKey: key }).ok, false);
  assert.equal(assertSafeDocumentStorageKey({ organizationId: 'org-1', storageKey: 'org-1/../other' }).ok, false);
});

test('begin session rejects oversized files and office flood reservations', () => {
  assert.equal(canBeginDocumentUploadSession({ declaredSize: 0, activeSessions: 0, reservedBytes: 0 }).ok, false);
  assert.equal(
    canBeginDocumentUploadSession({
      declaredSize: DOCUMENT_DIRECT_UPLOAD_MAX_BYTES + 1,
      activeSessions: 0,
      reservedBytes: 0,
    }).ok,
    false,
  );
  assert.equal(
    canBeginDocumentUploadSession({
      declaredSize: 1024,
      activeSessions: DOCUMENT_DIRECT_UPLOAD_MAX_CONCURRENT_PER_ORG,
      reservedBytes: 0,
    }).ok,
    false,
  );
  assert.equal(canBeginDocumentUploadSession({ declaredSize: 1024, activeSessions: 0, reservedBytes: 0 }).ok, true);
});

test('complete forbids tenant/key substitution and reuses completed sessions', () => {
  const open = canCompleteDocumentUploadSession({
    status: 'pending_upload',
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    nowMs: Date.now(),
    requestedOrganizationId: 'org-1',
    sessionOrganizationId: 'org-1',
    requestedStorageKey: 'org-1/documents/uploads/sess-1',
    sessionStorageKey: 'org-1/documents/uploads/sess-1',
  });
  assert.equal(open.ok, true);
  if (open.ok) assert.equal(open.idempotent, false);

  const swapped = canCompleteDocumentUploadSession({
    status: 'pending_upload',
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    nowMs: Date.now(),
    requestedOrganizationId: 'org-1',
    sessionOrganizationId: 'org-2',
    sessionStorageKey: 'org-2/documents/uploads/sess-1',
  });
  assert.equal(swapped.ok, false);

  const keySwap = canCompleteDocumentUploadSession({
    status: 'pending_upload',
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    nowMs: Date.now(),
    requestedOrganizationId: 'org-1',
    sessionOrganizationId: 'org-1',
    requestedStorageKey: 'org-1/documents/other',
    sessionStorageKey: 'org-1/documents/uploads/sess-1',
  });
  assert.equal(keySwap.ok, false);

  const done = canCompleteDocumentUploadSession({
    status: 'completed',
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    nowMs: Date.now(),
    requestedOrganizationId: 'org-1',
    sessionOrganizationId: 'org-1',
    sessionStorageKey: 'org-1/documents/uploads/sess-1',
  });
  assert.equal(done.ok, true);
  if (done.ok) assert.equal(done.idempotent, true);

  const closed = canCompleteDocumentUploadSession({
    status: 'expired',
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    nowMs: Date.now(),
    requestedOrganizationId: 'org-1',
    sessionOrganizationId: 'org-1',
    sessionStorageKey: 'org-1/documents/uploads/sess-1',
  });
  assert.equal(closed.ok, false);
});

test('direct-upload availability is fail-closed until a file is clean', () => {
  assert.equal(scanStatusForDirectUploadAvailability('clean'), 'clean');
  assert.equal(scanStatusForDirectUploadAvailability('not_configured'), 'pending');
  assert.equal(scanStatusForDirectUploadAvailability('unavailable'), 'unavailable');
  assert.equal(scanStatusForDirectUploadAvailability('blocked'), 'blocked');
  assert.equal(isExpiredUploadSession(new Date(Date.now() - 1000).toISOString(), Date.now()), true);
  assert.equal(sanitizeDocumentUploadFileName('../../invoice.pdf'), 'invoice.pdf');
  assert.match(sha256Hex(Buffer.from('abc')), /^[a-f0-9]{64}$/);
  const usage = officeStorageUsageSnapshot({
    usedBytes: 10,
    documentCount: 2,
    versionBytes: 10,
    quarantineBytes: 1,
    pendingUploadBytes: 3,
    reservedBytes: 3,
  });
  assert.equal(usage.quota_policy, 'existing_plan_unchanged');
  assert.equal(usage.document_count, 2);
});
