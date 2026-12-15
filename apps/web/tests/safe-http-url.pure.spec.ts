import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { safeExternalHttpUrl } from '../src/lib/safe-http-url.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const accountingSrc = readFileSync(join(dir, '../src/components/ClientAccountingSettingsTab.tsx'), 'utf8');

test('web helper matches API: only http(s), strip credentials, reject javascript/data', () => {
  assert.equal(safeExternalHttpUrl('https://a.example/x'), 'https://a.example/x');
  assert.equal(safeExternalHttpUrl('javascript:alert(1)'), null);
  assert.equal(safeExternalHttpUrl('data:text/html,x'), null);
  assert.equal(safeExternalHttpUrl('https://u:p@a.example/'), 'https://a.example/');
});

test('UX-01.2 income/expense editors open saved links with noopener noreferrer', () => {
  assert.match(accountingSrc, /SOFTWARE_OPEN_LINK_KEYS/);
  assert.match(accountingSrc, /income_software_open_link/);
  assert.match(accountingSrc, /expense_software_url/);
  assert.match(accountingSrc, /rel="noopener noreferrer"/);
  assert.match(accountingSrc, /safeExternalHttpUrl/);
  assert.doesNotMatch(accountingSrc, /target="_blank" rel="noreferrer"/);
});

test('UX-02.3 URL field uses a compact external-link icon with i18n tooltip', () => {
  assert.match(accountingSrc, /function SoftwareExternalLinkIcon/);
  assert.match(accountingSrc, /title=\{openLabel\}/);
  assert.match(accountingSrc, /aria-label=\{openLabel\}/);
  const inField = accountingSrc.slice(accountingSrc.indexOf('SOFTWARE_OPEN_LINK_KEYS.has(f.key)'));
  assert.doesNotMatch(
    inField.slice(0, inField.indexOf('renderExpenseManagementModalField')),
    />\{t\('clientOperations\.accounting\.openSoftware'\)\}</,
  );
});
