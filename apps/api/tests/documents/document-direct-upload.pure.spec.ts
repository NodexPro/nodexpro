import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertSafeDocumentStorageKey,
  buildDocumentDirectUploadStorageKey,
  buildPublishedDocumentStorageKey,
  canBeginDocumentUploadSession,
  canClaimDocumentProcessingJob,
  canRequeueDeadDocumentProcessingJob,
  canCompleteDocumentUploadSession,
  DOCUMENT_DIRECT_UPLOAD_MAX_BYTES,
  DOCUMENT_DIRECT_UPLOAD_MAX_CONCURRENT_PER_ORG,
  chooseDirectUploadBinaryStrategy,
  evaluateDocumentDirectUploadGate,
  isDocumentDirectUploadFlagEnabled,
  parseDocumentProcessingWorkerMode,
  isExpiredUploadSession,
  objectSizeWithinDeclaredLimit,
  officeStorageUsageSnapshot,
  sanitizeDocumentUploadFileName,
  scanStatusForDirectUploadAvailability,
  sha256Hex,
  tusEndpointFromSupabaseUrl,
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

test('direct upload stays off until backend flag and scanner are both ready', () => {
  assert.equal(
    evaluateDocumentDirectUploadGate({ flagEnabled: false, scannerConfigured: true, scannerReady: true }).ok,
    false,
  );
  assert.equal(
    evaluateDocumentDirectUploadGate({ flagEnabled: true, scannerConfigured: false, scannerReady: false }).code,
    'DIRECT_UPLOAD_SCANNER_NOT_READY',
  );
  assert.equal(
    evaluateDocumentDirectUploadGate({ flagEnabled: true, scannerConfigured: true, scannerReady: false }).ok,
    false,
  );
  assert.equal(
    evaluateDocumentDirectUploadGate({ flagEnabled: true, scannerConfigured: true, scannerReady: true }).ok,
    true,
  );
  assert.equal(isDocumentDirectUploadFlagEnabled('true'), true);
  assert.equal(isDocumentDirectUploadFlagEnabled('TRUE'), true);
  assert.equal(isDocumentDirectUploadFlagEnabled('1'), false);
  assert.equal(parseDocumentProcessingWorkerMode('standalone'), 'standalone');
  assert.equal(parseDocumentProcessingWorkerMode('disabled'), 'disabled');
  assert.equal(parseDocumentProcessingWorkerMode(''), 'embedded');
});

test('signed TUS uses the Storage hostname and published keys stay org-prefixed', () => {
  assert.equal(
    tusEndpointFromSupabaseUrl('https://abc123.supabase.co'),
    'https://abc123.storage.supabase.co/storage/v1/upload/resumable',
  );
  assert.equal(
    buildPublishedDocumentStorageKey({
      organizationId: 'org-1',
      documentId: 'doc-1',
      versionId: 'ver-1',
    }),
    'org-1/documents/doc-1/v/ver-1',
  );
  assert.equal(
    objectSizeWithinDeclaredLimit({ objectSize: 100, declaredSize: 100 }),
    true,
  );
  assert.equal(
    objectSizeWithinDeclaredLimit({ objectSize: 50_000_000, declaredSize: 100 }),
    false,
  );
  assert.equal(
    canClaimDocumentProcessingJob({
      status: 'uploaded',
      attempts: 0,
      lockedAt: null,
      nowMs: Date.now(),
      hasDocument: true,
    }).ok,
    true,
  );
  assert.equal(
    canClaimDocumentProcessingJob({
      status: 'uploaded',
      attempts: 5,
      lockedAt: null,
      nowMs: Date.now(),
      hasDocument: true,
    }).ok,
    false,
  );
  assert.equal(canRequeueDeadDocumentProcessingJob({ status: 'failed', attempts: 5 }).ok, true);
  assert.equal(canRequeueDeadDocumentProcessingJob({ status: 'uploaded', attempts: 5 }).ok, true);
  assert.equal(canRequeueDeadDocumentProcessingJob({ status: 'uploaded', attempts: 1 }).ok, false);
  assert.equal(canRequeueDeadDocumentProcessingJob({ status: 'completed', attempts: 5 }).ok, false);
});

test('TUS fallback to PUT is only allowed before TUS create succeeds', () => {
  assert.equal(
    chooseDirectUploadBinaryStrategy({
      tusPostStarted: false,
      tusCompleted: false,
      hasResumeLocation: false,
      tokenExpired: false,
    }),
    'signed_put',
  );
  assert.equal(
    chooseDirectUploadBinaryStrategy({
      tusPostStarted: true,
      tusCompleted: false,
      hasResumeLocation: true,
      tokenExpired: false,
    }),
    'tus_resume',
  );
  assert.equal(
    chooseDirectUploadBinaryStrategy({
      tusPostStarted: true,
      tusCompleted: false,
      hasResumeLocation: true,
      tokenExpired: true,
    }),
    'fail',
  );
  assert.equal(
    chooseDirectUploadBinaryStrategy({
      tusPostStarted: true,
      tusCompleted: true,
      hasResumeLocation: true,
      tokenExpired: false,
    }),
    'complete',
  );
});

test('complete stays metadata-only and the document worker is not Work Engine', () => {
  const dir = dirname(fileURLToPath(import.meta.url));
  const completeSrc = readFileSync(
    join(dir, '../../src/domains/documents/document-direct-upload.service.ts'),
    'utf8',
  );
  const workerSrc = readFileSync(
    join(dir, '../../src/domains/documents/document-processing.worker.ts'),
    'utf8',
  );
  assert.doesNotMatch(completeSrc, /\.download\(/);
  assert.match(completeSrc, /storage\.from\(BUCKET\)\.info/);
  assert.match(completeSrc, /document_upload_session_reserve/);
  assert.match(completeSrc, /document_upload_session_attach_commit/);
  assert.match(completeSrc, /Upload session is not a document-files session/);
  assert.match(completeSrc, /file_asset_id/);
  assert.match(completeSrc, /row\.bucket === 'client-files'/);
  assert.match(workerSrc, /requireGuardedUpload/);
  assert.match(workerSrc, /document_upload_session_claim_job/);
  assert.match(workerSrc, /freezeUploadedObjectToPublishedKey/);
  assert.doesNotMatch(workerSrc, /work-engine|createWorkItem|WorkEngine/);
  const workerEntry = readFileSync(join(dir, '../../src/document-worker.ts'), 'utf8');
  assert.match(workerEntry, /standalone/);
  assert.doesNotMatch(workerEntry, /express|listen\(/);
});
