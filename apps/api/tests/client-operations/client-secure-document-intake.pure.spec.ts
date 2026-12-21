import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CLIENT_SECURE_DOCUMENT_INTAKE_PATH,
  buildClientSecureIntakePath,
  buildClientSecureIntakeUrl,
  canClaimIntakeScanJob,
  countUnreadReceived,
  identitiesMatchStoredTaxId,
  intakeReportTitle,
  intakeSyntheticAllowlistPath,
  ownerIntakeFixtureBound,
  ownerIntakePublicPathOpen,
  resolveDocumentListEmailHref,
  shouldMintClientSecureIntakeCollectHref,
  contentReviewOrgMatches,
  intakeFinalScanStatus,
  isContentReviewReceivedDownloadable,
  intakeScanWorkerHadWork,
  intakeScanWorkerNextDelayMs,
  shouldInlineIntakeContentReview,
  parseContentReviewOrgId,
  parseOwnerFixtureAllowlist,
  intakeScanAdapterMode,
  intakeWorkItemCoalesceKey,
  intakeWorkPeriodKey,
  inspectIntakePdfPasswordProtection,
  parseClamdVersionBuiltAt,
  parseClamAvIntakeVerdict,
  parseIntakeSearch,
  platformHealthFromScannerFacts,
  claimedObjectIdentityMatches,
  scannerHeartbeatReady,
  shouldAdvanceReadCursor,
  syntheticFixtureScanVerdict,
  validateIntakeBatchQuota,
} from '../../src/domains/client-operations/client-secure-document-intake.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));

test('intake links are opaque, separate from /mail compose, and bind no client PII', () => {
  assert.equal(CLIENT_SECURE_DOCUMENT_INTAKE_PATH, '/collect');
  assert.equal(parseIntakeSearch('?t=abc.def'), null);
  assert.deepEqual(parseIntakeSearch('?t=abcDEF_-123'), { token: 'abcDEF_-123' });
  assert.equal(parseIntakeSearch('?t=abcDEF_-123&redirect=https://evil.example'), null);
  assert.equal(parseIntakeSearch('?to=office@firm.co.il&k=annual'), null);
  assert.equal(buildClientSecureIntakePath('abcDEF_-123'), '/collect?t=abcDEF_-123');
  assert.equal(
    buildClientSecureIntakeUrl('https://www.nodexpro.com', 'abcDEF_-123'),
    'https://www.nodexpro.com/collect?t=abcDEF_-123',
  );
  assert.equal(buildClientSecureIntakeUrl('http://localhost:3001', 'abcDEF_-123'), '');
  assert.equal(buildClientSecureIntakeUrl('www.nodexpro.com', 'abcDEF_-123'), '');
  assert.equal(buildClientSecureIntakeUrl('https:www.nodexpro.com', 'abcDEF_-123'), '');
  assert.equal(
    shouldMintClientSecureIntakeCollectHref({
      productionReady: false,
      intakeOpen: true,
      contentReviewOrg: true,
    }),
    true,
  );
  assert.equal(
    shouldMintClientSecureIntakeCollectHref({
      productionReady: false,
      intakeOpen: true,
      contentReviewOrg: false,
    }),
    true,
  );
  assert.equal(
    shouldMintClientSecureIntakeCollectHref({
      productionReady: true,
      intakeOpen: false,
      contentReviewOrg: true,
    }),
    false,
  );
  assert.deepEqual(
    resolveDocumentListEmailHref({
      mintCollect: true,
      collectHref: 'https://www.nodexpro.com/collect?t=abcDEF_-123',
      chooserHref: 'https://www.nodexpro.com/mail?c=aaa.bbb',
    }),
    { href: 'https://www.nodexpro.com/collect?t=abcDEF_-123', requiresCollect: true },
  );
  assert.deepEqual(
    resolveDocumentListEmailHref({
      mintCollect: true,
      collectHref: '',
      chooserHref: 'https://www.nodexpro.com/mail?c=aaa.bbb',
    }),
    { href: '', requiresCollect: true },
  );
  assert.deepEqual(
    resolveDocumentListEmailHref({
      mintCollect: false,
      collectHref: '',
      chooserHref: 'https://www.nodexpro.com/mail?c=aaa.bbb',
    }),
    { href: 'https://www.nodexpro.com/mail?c=aaa.bbb', requiresCollect: false },
  );
  const send = readFileSync(
    join(dir, '../../src/domains/client-operations/client-annual-client-document-list.service.ts'),
    'utf8',
  );
  assert.match(send, /ensureClientSecureDocumentIntakeLink/);
  assert.match(send, /buildClientSecureIntakeUrl/);
  const compose = readFileSync(
    join(dir, '../../src/domains/delivery/office-mail-compose-token.pure.ts'),
    'utf8',
  );
  assert.doesNotMatch(compose, /secure_document_upload/);
});

test('canonical identity matching reuses TZ normalization and stays generic on mismatch', () => {
  assert.equal(identitiesMatchStoredTaxId('123456782', '123456782'), true);
  assert.equal(identitiesMatchStoredTaxId('012345678', '123456782'), false);
  assert.equal(identitiesMatchStoredTaxId('HP-99', 'HP-99'), true);
  assert.equal(identitiesMatchStoredTaxId('HP-99', 'HP-98'), false);
  assert.equal(identitiesMatchStoredTaxId('', '123456782'), false);
});

test('unread cursor is 3 then 0 then 2 and does not drop a concurrent arrival', () => {
  const first = [
    { id: 'a', received_at: '2026-01-01T10:00:00.000Z' },
    { id: 'b', received_at: '2026-01-01T10:01:00.000Z' },
    { id: 'c', received_at: '2026-01-01T10:02:00.000Z' },
  ];
  assert.equal(countUnreadReceived(first, null), 3);
  const afterOpen = { last_seen_received_at: '2026-01-01T10:02:00.000Z', last_seen_id: 'c' };
  assert.equal(countUnreadReceived(first, afterOpen), 0);
  const later = [
    ...first,
    { id: 'd', received_at: '2026-01-01T10:03:00.000Z' },
    { id: 'e', received_at: '2026-01-01T10:04:00.000Z' },
  ];
  assert.equal(countUnreadReceived(later, afterOpen), 2);
  assert.equal(
    shouldAdvanceReadCursor({
      viewedThroughAt: '2026-01-01T10:02:00.000Z',
      viewedThroughId: 'c',
      currentCursorAt: null,
      currentCursorId: null,
    }),
    true,
  );
  assert.equal(
    shouldAdvanceReadCursor({
      viewedThroughAt: '2026-01-01T10:02:00.000Z',
      viewedThroughId: 'c',
      currentCursorAt: '2026-01-01T10:02:00.000Z',
      currentCursorId: 'c',
    }),
    false,
  );
});

test('quota policy rejects oversize files, batches, and link totals', () => {
  assert.equal(validateIntakeBatchQuota({ files: [{ bytes: 1 }], acceptedBytes: 0, reservedBytes: 0 }).ok, true);
  assert.equal(
    validateIntakeBatchQuota({ files: [{ bytes: 10 * 1024 * 1024 + 1 }], acceptedBytes: 0, reservedBytes: 0 }).ok,
    false,
  );
  assert.equal(
    validateIntakeBatchQuota({
      files: Array.from({ length: 51 }, () => ({ bytes: 1 })),
      acceptedBytes: 0,
      reservedBytes: 0,
    }).ok,
    false,
  );
  assert.equal(
    validateIntakeBatchQuota({
      files: [{ bytes: 40 * 1024 * 1024 }, { bytes: 11 * 1024 * 1024 }],
      acceptedBytes: 0,
      reservedBytes: 0,
    }).ok,
    false,
  );
  assert.equal(
    validateIntakeBatchQuota({
      files: [{ bytes: 1 * 1024 * 1024 }],
      acceptedBytes: 100 * 1024 * 1024,
      reservedBytes: 0,
    }).ok,
    false,
  );
  assert.equal(intakeReportTitle('annual', 'he', 2025), 'מסמכים לדוח שנתי לשנת 2025');
  assert.equal(intakeReportTitle('capital', 'he', 2025), 'מסמכים להצהרת הון');
  assert.doesNotMatch(intakeReportTitle('capital', 'en', 2025), /2025/);
  const encrypted = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.from('/Encrypt 12 0 R\n')]);
  assert.ok(inspectIntakePdfPasswordProtection(encrypted));
});

test('50 received files coalesce to one Work Engine key and scanner stays fail-closed', () => {
  const period = intakeWorkPeriodKey({ kind: 'annual', taxYear: 2025, capitalInstanceId: null });
  const keys = Array.from({ length: 50 }, () =>
    intakeWorkItemCoalesceKey({ clientId: 'client-1', periodKey: period }),
  );
  assert.equal(new Set(keys).size, 1);
  assert.equal(intakeScanAdapterMode({ nodeEnv: 'production', syntheticFlag: 'true' }), 'live');
  assert.equal(intakeScanAdapterMode({ nodeEnv: 'test', syntheticFlag: 'true' }), 'synthetic');
  assert.equal(syntheticFixtureScanVerdict('abc', ['abc']), 'clean');
  assert.equal(syntheticFixtureScanVerdict('evil', ['abc']), 'unavailable');
  assert.equal(ownerIntakeFixtureBound({ intakeOwnerFixture: true, organizationOwnerIntakeFixture: true }), true);
  assert.equal(ownerIntakeFixtureBound({ intakeOwnerFixture: true, organizationOwnerIntakeFixture: false }), false);
  assert.equal(
    intakeSyntheticAllowlistPath({
      intakeOwnerFixture: false,
      organizationOwnerIntakeFixture: false,
      ownerAuthorizedIntakeTest: true,
    }),
    false,
  );
  assert.equal(intakeFinalScanStatus(false), 'not_configured');
  assert.equal(intakeFinalScanStatus(true), 'clean');
  assert.equal(
    parseContentReviewOrgId('11111111-1111-4111-8111-111111111111'),
    '11111111-1111-4111-8111-111111111111',
  );
  assert.equal(parseContentReviewOrgId('not-a-uuid'), null);
  assert.equal(
    contentReviewOrgMatches('11111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111'),
    true,
  );
  assert.equal(
    contentReviewOrgMatches('11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'),
    false,
  );
  assert.equal(
    isContentReviewReceivedDownloadable({
      scanStatus: 'not_configured',
      contentReviewOrg: true,
      receivedFile: true,
    }),
    true,
  );
  assert.equal(
    isContentReviewReceivedDownloadable({
      scanStatus: 'clean',
      contentReviewOrg: true,
      receivedFile: true,
    }),
    false,
  );
  assert.equal(
    isContentReviewReceivedDownloadable({
      scanStatus: 'not_configured',
      contentReviewOrg: false,
      receivedFile: true,
    }),
    true,
  );
  assert.equal(intakeScanWorkerNextDelayMs(true), 2000);
  assert.equal(intakeScanWorkerNextDelayMs(false), 15_000);
  assert.equal(intakeScanWorkerHadWork({ processed: 0, skipped: 1, dead: 0 }), true);
  assert.equal(intakeScanWorkerHadWork({ processed: 0, skipped: 0, dead: 0 }), false);
  assert.equal(
    shouldInlineIntakeContentReview({ declaredBytes: 70_300, ownerFixture: false }),
    true,
  );
  assert.equal(
    shouldInlineIntakeContentReview({ declaredBytes: 10 * 1024 * 1024, ownerFixture: false }),
    false,
  );
  assert.equal(
    shouldInlineIntakeContentReview({ declaredBytes: 70_300, ownerFixture: true }),
    false,
  );
  assert.equal(
    intakeSyntheticAllowlistPath({
      intakeOwnerFixture: false,
      organizationOwnerIntakeFixture: false,
      ownerAuthorizedIntakeTest: false,
    }),
    false,
  );
  assert.equal(
    intakeSyntheticAllowlistPath({
      intakeOwnerFixture: true,
      organizationOwnerIntakeFixture: false,
      ownerAuthorizedIntakeTest: true,
    }),
    false,
  );
  assert.equal(
    ownerIntakePublicPathOpen({
      ownerFixture: true,
      organizationOwnerIntakeFixture: true,
      ownerAuthorizedIntakeTest: false,
      productionGateOpen: false,
    }),
    true,
  );
  assert.equal(
    ownerIntakePublicPathOpen({
      ownerFixture: false,
      organizationOwnerIntakeFixture: false,
      ownerAuthorizedIntakeTest: true,
      productionGateOpen: false,
    }),
    true,
  );
  assert.equal(
    ownerIntakePublicPathOpen({
      ownerFixture: false,
      organizationOwnerIntakeFixture: false,
      productionGateOpen: false,
      contentReviewOrg: true,
    }),
    true,
  );
  assert.equal(
    ownerIntakePublicPathOpen({
      ownerFixture: true,
      organizationOwnerIntakeFixture: false,
      ownerAuthorizedIntakeTest: false,
      productionGateOpen: false,
    }),
    false,
  );
  assert.equal(
    ownerIntakePublicPathOpen({
      ownerFixture: true,
      organizationOwnerIntakeFixture: false,
      ownerAuthorizedIntakeTest: false,
      productionGateOpen: true,
    }),
    false,
  );
  assert.equal(
    ownerIntakePublicPathOpen({
      ownerFixture: false,
      organizationOwnerIntakeFixture: false,
      ownerAuthorizedIntakeTest: false,
      productionGateOpen: false,
    }),
    true,
  );
  assert.equal(
    ownerIntakePublicPathOpen({
      ownerFixture: false,
      organizationOwnerIntakeFixture: false,
      ownerAuthorizedIntakeTest: false,
      productionGateOpen: true,
    }),
    true,
  );
  assert.equal(parseOwnerFixtureAllowlist('not-a-hash, abc').length, 0);
  assert.deepEqual(
    canClaimIntakeScanJob({ status: 'scanning', attempts: 0, lockedAt: null, nowMs: 1 }),
    { ok: true },
  );
  assert.equal(
    canClaimIntakeScanJob({ status: 'scanning', attempts: 5, lockedAt: null, nowMs: 1 }).ok,
    false,
  );
});

test('heartbeat is not a clean verdict and exceeded ClamAV limits are never clean', () => {
  assert.equal(parseClamAvIntakeVerdict('stream: OK'), 'clean');
  assert.equal(parseClamAvIntakeVerdict('stream: Eicar-Test-Signature FOUND'), 'blocked');
  assert.equal(parseClamAvIntakeVerdict('INSTREAM size limit exceeded'), 'exceeded');
  assert.equal(parseClamAvIntakeVerdict('File size limit exceeded'), 'exceeded');
  assert.equal(parseClamAvIntakeVerdict('Encrypted archive'), 'encrypted');
  assert.equal(parseClamAvIntakeVerdict(''), 'unknown');
  assert.equal(
    scannerHeartbeatReady({
      nowMs: 50_000,
      heartbeatAt: new Date(40_000).toISOString(),
      workerAvailable: true,
      clamdReady: true,
      signaturesOk: true,
      signaturesBuiltAt: new Date(30_000).toISOString(),
    }).ready,
    true,
  );
  assert.equal(
    scannerHeartbeatReady({
      nowMs: 80_000,
      heartbeatAt: new Date(10_000).toISOString(),
      workerAvailable: true,
      clamdReady: true,
      signaturesOk: true,
      signaturesBuiltAt: new Date(10_000).toISOString(),
    }).ready,
    false,
  );
  assert.equal(
    claimedObjectIdentityMatches({
      claimedEtag: 'abc',
      claimedBytes: 12,
      claimedUpdatedAt: 't1',
      liveEtag: 'abc',
      liveBytes: 12,
      liveUpdatedAt: 't1',
      scannedBytes: 12,
    }),
    true,
  );
  assert.equal(
    claimedObjectIdentityMatches({
      claimedEtag: 'abc',
      claimedBytes: 12,
      claimedUpdatedAt: 't1',
      liveEtag: 'zzz',
      liveBytes: 12,
      liveUpdatedAt: 't1',
      scannedBytes: 12,
    }),
    false,
  );
  const version = parseClamdVersionBuiltAt('ClamAV 1.4.2/27500/Fri Dec 19 2025', Date.parse('2025-12-20T00:00:00.000Z'));
  assert.equal(Boolean(version.builtAt), true);
  assert.equal(Date.parse(version.builtAt ?? '') < Date.parse('2025-12-20T00:00:00.000Z'), true);
  const missing = platformHealthFromScannerFacts({
    observed: false,
    worker_available: false,
    clamd_ready: false,
    signatures_ok: false,
    signatures_version: null,
    signatures_built_at: null,
    last_success_scan_at: null,
    heartbeat_at: null,
    queue_depth: 0,
    oldest_pending_at: null,
    failed_scans_24h: 0,
    last_check_at: new Date().toISOString(),
  });
  assert.equal(missing.status, 'not_monitored');
});
