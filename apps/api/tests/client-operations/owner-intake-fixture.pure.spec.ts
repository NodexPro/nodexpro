import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { identitiesMatchStoredTaxId } from '../../src/domains/client-operations/client-secure-document-intake.pure.js';
import {
  OWNER_INTAKE_FIXTURE_FILES,
  OWNER_INTAKE_FIXTURE_JPEG_BYTES,
  OWNER_INTAKE_FIXTURE_PDF_BYTES,
  OWNER_INTAKE_FIXTURE_TAX_ID,
  AUTHORIZE_CLIENT_SECURE_INTAKE_TEST_COMMAND,
  REVOKE_CLIENT_SECURE_INTAKE_TEST_COMMAND,
  isOwnerIntakeFixtureCommand,
  jerusalemCalendarYear,
  ownerIntakeFixtureAllowlist,
} from '../../src/domains/client-operations/owner-intake-fixture.pure.js';
import { inspectIntakePdfPasswordProtection } from '../../src/domains/client-operations/client-secure-document-intake.pure.js';
import { guardUploadContent } from '../../src/shared/file-content-guard.pure.js';
import { CLIENT_SECURE_INTAKE_ALLOWED_KINDS } from '../../src/domains/client-operations/client-secure-document-intake.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));

test('owner fixture files are allowlisted SHA-256 bytes and valid TZ identity', () => {
  assert.equal(identitiesMatchStoredTaxId(OWNER_INTAKE_FIXTURE_TAX_ID, OWNER_INTAKE_FIXTURE_TAX_ID), true);
  assert.equal(inspectIntakePdfPasswordProtection(OWNER_INTAKE_FIXTURE_PDF_BYTES), null);
  const kinds = [...CLIENT_SECURE_INTAKE_ALLOWED_KINDS];
  const pdf = guardUploadContent({
    buf: OWNER_INTAKE_FIXTURE_PDF_BYTES,
    fileName: 'nodexpro-owner-intake-fixture.pdf',
    claimedMime: 'application/pdf',
    maxBytes: 10 * 1024 * 1024,
    allowedKinds: kinds,
  });
  const jpeg = guardUploadContent({
    buf: OWNER_INTAKE_FIXTURE_JPEG_BYTES,
    fileName: 'nodexpro-owner-intake-fixture.jpg',
    claimedMime: 'image/jpeg',
    maxBytes: 10 * 1024 * 1024,
    allowedKinds: kinds,
  });
  assert.equal(pdf.ok, true);
  assert.equal(jpeg.ok, true);
  const allow = ownerIntakeFixtureAllowlist();
  for (const file of OWNER_INTAKE_FIXTURE_FILES) {
    const digest = createHash('sha256').update(file.bytes).digest('hex');
    assert.equal(file.sha256, digest);
    assert.ok(allow.includes(digest));
  }
  assert.equal(isOwnerIntakeFixtureCommand('start_owner_intake_fixture'), true);
  assert.equal(isOwnerIntakeFixtureCommand('open_client_secure_document_intake'), false);
  assert.equal(AUTHORIZE_CLIENT_SECURE_INTAKE_TEST_COMMAND, 'authorize_client_secure_intake_test');
  assert.equal(REVOKE_CLIENT_SECURE_INTAKE_TEST_COMMAND, 'revoke_client_secure_intake_test');
  assert.equal(isOwnerIntakeFixtureCommand(AUTHORIZE_CLIENT_SECURE_INTAKE_TEST_COMMAND), false);
  assert.ok(jerusalemCalendarYear(Date.parse('2026-12-20T12:00:00.000Z')) >= 2026);
});

test('owner fixture service stays owner-only and reuses collect intake', () => {
  const svc = readFileSync(join(dir, '../../src/domains/client-operations/owner-intake-fixture.service.ts'), 'utf8');
  assert.match(svc, /assertPlatformOwner\(ctx\)/);
  assert.match(svc, /client_secure_document_intakes/);
  assert.match(svc, /owner_fixture: true/);
  assert.match(svc, /mintClientSecureDocumentIntakeLink/);
  assert.doesNotMatch(svc, /organization_memberships/);
  assert.doesNotMatch(svc, /CLIENT_SECURE_DOCUMENT_INTAKE_ENABLED/);
  assert.doesNotMatch(svc, /persistPendingWorkEventForScheduler/);
  assert.doesNotMatch(svc, /annual_token|capital_token/);
  assert.doesNotMatch(svc, /storedToken/);
});
