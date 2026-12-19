import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  OFFICE_MAIL_COMPOSE_PATH,
  buildOfficeMailChooserPath,
  buildOfficeMailtoHref,
  parseOfficeMailComposeSearch,
} from '../src/pages/office-mail-compose.pure.ts';

const dir = dirname(fileURLToPath(import.meta.url));

test('mail chooser query accepts only office email and kind, never redirect params or client identity', () => {
  assert.equal(OFFICE_MAIL_COMPOSE_PATH, '/mail');
  const ok = parseOfficeMailComposeSearch('?to=office@firm.co.il&k=capital');
  assert.deepEqual(ok, { officeEmail: 'office@firm.co.il', kind: 'capital' });
  assert.equal(parseOfficeMailComposeSearch('?to=office@firm.co.il&redirect=https://evil.example'), null);
  assert.equal(parseOfficeMailComposeSearch('?to=office@firm.co.il&next=/admin'), null);
  assert.equal(parseOfficeMailComposeSearch('?to=not-an-email&k=annual'), null);
  assert.doesNotMatch(buildOfficeMailChooserPath('office@firm.co.il', 'annual'), /client/i);
  assert.equal(
    buildOfficeMailChooserPath('office@firm.co.il', 'annual'),
    '/mail?to=office%40firm.co.il&k=annual',
  );
  assert.match(buildOfficeMailtoHref('office@firm.co.il', 'מסמכים להצהרת הון'), /^mailto:office@firm\.co\.il\?subject=/);
  const app = readFileSync(join(dir, '../src/App.tsx'), 'utf8');
  assert.match(app, /path="\/mail"/);
  assert.match(app, /OfficeMailComposePage/);
  const page = readFileSync(join(dir, '../src/pages/OfficeMailComposePage.tsx'), 'utf8');
  assert.match(page, /mailCompose\.noAutoSend/);
  assert.doesNotMatch(page, /sessionStorage|localStorage|indexedDB/i);
});
