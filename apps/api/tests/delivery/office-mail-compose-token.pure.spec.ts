import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildOfficeMailComposeAggregate,
  officeMailComposeQueryIsUnsafe,
  signOfficeMailComposeToken,
  verifyOfficeMailComposeToken,
} from '../../src/domains/delivery/office-mail-compose-token.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const secret = 'test-office-mail-compose-secret';
const nowMs = Date.UTC(2026, 3, 1);

test('office mail token binds the office address; unsigned and forged values fail', () => {
  const annual = signOfficeMailComposeToken({
    secret,
    officeEmail: 'Office@Firm.co.il',
    kind: 'annual',
    reportingYear: 2025,
    nowMs,
  });
  assert.match(annual, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.deepEqual(verifyOfficeMailComposeToken({ token: annual, secret, nowMs }), {
    officeEmail: 'office@firm.co.il',
    kind: 'annual',
    reportingYear: 2025,
  });
  const capital = signOfficeMailComposeToken({
    secret,
    officeEmail: 'office@firm.co.il',
    kind: 'capital',
    reportingYear: 2025,
    nowMs,
  });
  assert.deepEqual(verifyOfficeMailComposeToken({ token: capital, secret, nowMs }), {
    officeEmail: 'office@firm.co.il',
    kind: 'capital',
    reportingYear: null,
  });
  assert.equal(signOfficeMailComposeToken({ secret, officeEmail: 'office@firm.co.il', kind: 'annual', nowMs }), '');
  assert.equal(
    verifyOfficeMailComposeToken({ token: annual, secret: 'other-secret', nowMs }),
    null,
  );
  const tampered = `${annual.slice(0, 8)}AAAA${annual.slice(12)}`;
  assert.equal(verifyOfficeMailComposeToken({ token: tampered, secret, nowMs }), null);
  assert.equal(verifyOfficeMailComposeToken({ token: annual, secret, nowMs: nowMs + 401 * 86400000 }), null);
  assert.equal(verifyOfficeMailComposeToken({ token: 'not-a-token', secret, nowMs }), null);
  assert.equal(officeMailComposeQueryIsUnsafe(new URLSearchParams('c=abc&redirect=https://evil.example')), true);
  assert.equal(officeMailComposeQueryIsUnsafe(new URLSearchParams('c=abc')), false);
  assert.deepEqual(
    buildOfficeMailComposeAggregate({
      officeEmail: 'office@firm.co.il',
      kind: 'annual',
      reportingYear: 2025,
    }),
    {
      aggregate_key: 'office_mail_compose',
      office_email: 'office@firm.co.il',
      kind: 'annual',
      reporting_year: 2025,
    },
  );
});

test('public /mail compose aggregate is signed, has no DB lookup, and rejects unsigned to=', () => {
  const routes = readFileSync(join(dir, '../../src/domains/public-catalog/public-catalog.routes.ts'), 'utf8');
  const handler = routes.slice(
    routes.indexOf("publicCatalogRoutes.get('/office-mail-compose'"),
    routes.indexOf("publicCatalogRoutes.get('/i18n"),
  );
  assert.match(handler, /verifyOfficeMailComposeToken/);
  assert.match(handler, /officeMailComposeQueryIsUnsafe/);
  assert.match(handler, /config\.supabaseServiceRoleKey/);
  assert.doesNotMatch(handler, /supabaseAdmin|\.from\(/);
  const send = readFileSync(
    join(dir, '../../src/domains/client-operations/client-annual-client-document-list.service.ts'),
    'utf8',
  );
  assert.match(send, /signOfficeMailComposeToken/);
  assert.match(send, /config\.supabaseServiceRoleKey/);
  const pageChooser = readFileSync(
    join(dir, '../../src/domains/delivery/office-branded-client-email.pure.ts'),
    'utf8',
  );
  assert.match(pageChooser, /searchParams\.set\('c', token\)/);
  assert.doesNotMatch(pageChooser, /searchParams\.set\('to'/);
});
