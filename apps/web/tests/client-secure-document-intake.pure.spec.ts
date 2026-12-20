import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CLIENT_SECURE_DOCUMENT_INTAKE_PATH,
  parseClientSecureIntakeSearch,
} from '../src/pages/client-secure-document-intake.pure.ts';

const dir = dirname(fileURLToPath(import.meta.url));

test('collect page is Deep Ocean, session-in-memory, and separate from /mail', () => {
  assert.equal(CLIENT_SECURE_DOCUMENT_INTAKE_PATH, '/collect');
  assert.deepEqual(parseClientSecureIntakeSearch('?t=abcDEF_-123'), { token: 'abcDEF_-123' });
  assert.equal(parseClientSecureIntakeSearch('?t=abc&redirect=/admin'), null);
  const app = readFileSync(join(dir, '../src/App.tsx'), 'utf8');
  assert.match(app, /path="\/collect"/);
  assert.match(app, /path="\/mail"/);
  const page = readFileSync(join(dir, '../src/pages/ClientSecureDocumentIntakePage.tsx'), 'utf8');
  assert.match(page, /nx-collect/);
  assert.match(page, /ClientDocumentPublicShell/);
  assert.match(page, /mailCompose\.attachAndSend/);
  assert.match(page, /collect\.unavailable/);
  assert.match(page, /collect\.testBanner/);
  assert.match(page, /test_mode/);
  assert.equal(existsSync(join(dir, '../src/pages/OwnerIntakeFixtureSection.tsx')), false);
  const shell = readFileSync(join(dir, '../src/pages/PlatformOwnerShell.tsx'), 'utf8');
  const ownerLegal = readFileSync(join(dir, '../src/pages/PlatformOwnerLegalControl.tsx'), 'utf8');
  assert.doesNotMatch(shell, /intake_fixture|Intake Test/);
  assert.doesNotMatch(ownerLegal, /OwnerIntakeFixtureSection|intake_fixture/);
  assert.doesNotMatch(page, /PublicSiteShell/);
  assert.doesNotMatch(page, /mailto:/);
  assert.doesNotMatch(page, /localStorage|sessionStorage|indexedDB/i);
  assert.match(page, /X-Client-Intake-Session/);
  const css = readFileSync(join(dir, '../src/styles/nx-collect.css'), 'utf8');
  assert.match(css, /overflow-wrap:\s*anywhere/);
  assert.match(css, /text-overflow:\s*unset/);
  assert.doesNotMatch(css, /text-overflow:\s*ellipsis/);
  assert.match(css, /\.nx-collect,\s*\.nx-collect \*[\s\S]*font-family:\s*Arial,\s*sans-serif !important;/);
  assert.match(css, /\.nx-collect__powered/);
  assert.doesNotMatch(css, /Georgia|Times New Roman|Playfair|Merriweather|Sora|font-family:\s*serif\b/);
  const tab = readFileSync(join(dir, '../src/components/ClientAnnualReportTab.tsx'), 'utf8');
  assert.match(tab, /ack_client_received_documents/);
  assert.match(tab, /nx-received-unread/);
  assert.match(tab, /received\.intake_command/);
  assert.match(tab, /intake_test_command/);
  assert.match(tab, /can_authorize_intake_test/);
  const types = readFileSync(join(dir, '../src/components/annual-tab-types.ts'), 'utf8');
  assert.match(types, /open_client_secure_document_intake/);
  assert.match(types, /close_client_secure_document_intake/);
  assert.match(types, /authorize_client_secure_intake_test/);
  assert.match(types, /revoke_client_secure_intake_test/);
});
