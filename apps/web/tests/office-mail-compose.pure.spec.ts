import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  OFFICE_MAIL_COMPOSE_PATH,
  officeMailComposeSubject,
  parseOfficeMailComposeSearch,
} from '../src/pages/office-mail-compose.pure.ts';

const dir = dirname(fileURLToPath(import.meta.url));

test('mail chooser query accepts only a signed token and never unsigned office email or redirects', () => {
  assert.equal(OFFICE_MAIL_COMPOSE_PATH, '/mail');
  assert.deepEqual(parseOfficeMailComposeSearch('?c=aaa.bbb'), { token: 'aaa.bbb' });
  assert.equal(parseOfficeMailComposeSearch('?to=office@firm.co.il&k=capital'), null);
  assert.equal(parseOfficeMailComposeSearch('?c=aaa.bbb&redirect=https://evil.example'), null);
  assert.equal(parseOfficeMailComposeSearch('?c=aaa.bbb&next=/admin'), null);
  assert.equal(parseOfficeMailComposeSearch('?c=aaa.bbb&url=https://evil.example'), null);
  assert.equal(parseOfficeMailComposeSearch('?to=attacker@evil.com'), null);
  assert.equal(
    officeMailComposeSubject('annual', 'he', 2025),
    'מסמכים לדוח שנתי לשנת 2025',
  );
  assert.equal(officeMailComposeSubject('annual', 'en', 2025), 'Documents for the 2025 annual tax return');
  assert.equal(officeMailComposeSubject('annual', 'he'), '');
  assert.equal(officeMailComposeSubject('capital', 'he', 2025), 'מסמכים להצהרת הון');
  assert.equal(officeMailComposeSubject('capital', 'en', 2025), 'Documents for capital declaration');
  assert.doesNotMatch(officeMailComposeSubject('capital', 'he', 2025), /2025/);
  assert.equal(officeMailComposeSubject('capital', 'ru'), 'Документы для декларации о капитале');
  const app = readFileSync(join(dir, '../src/App.tsx'), 'utf8');
  assert.match(app, /path="\/mail"/);
  assert.match(app, /OfficeMailComposePage/);
  const page = readFileSync(join(dir, '../src/pages/OfficeMailComposePage.tsx'), 'utf8');
  assert.match(page, /fetchOfficeMailCompose/);
  assert.match(page, /mailCompose\.attachAndSend/);
  assert.match(page, /mailCompose\.unavailable/);
  assert.match(page, /ClientDocumentPublicShell/);
  assert.doesNotMatch(page, /PublicSiteShell/);
  assert.doesNotMatch(page, /mailto:/);
  assert.doesNotMatch(page, /params\.get\('to'\)/);
  assert.doesNotMatch(page, /sessionStorage|localStorage|indexedDB/i);
  const shell = readFileSync(join(dir, '../src/pages/ClientDocumentPublicShell.tsx'), 'utf8');
  assert.match(shell, /nx-collect nx-office-ocean/);
  assert.match(shell, /Powered by NodexPro/);
  const css = readFileSync(join(dir, '../src/styles/nx-collect.css'), 'utf8');
  assert.match(css, /font-family:\s*Arial,\s*sans-serif !important;/);
  assert.doesNotMatch(css, /Georgia|Times New Roman|Sora|font-family:\s*serif\b/);
  assert.doesNotMatch(shell, /PublicHeader|PublicFooter/);
  const catalog = readFileSync(join(dir, '../src/api/public-catalog.ts'), 'utf8');
  assert.match(catalog, /\/public\/office-mail-compose/);
  const he = JSON.parse(readFileSync(join(dir, '../src/i18n/he.json'), 'utf8')) as { mailCompose: { attachAndSend: string } };
  const en = JSON.parse(readFileSync(join(dir, '../src/i18n/en.json'), 'utf8')) as { mailCompose: { attachAndSend: string } };
  const ru = JSON.parse(readFileSync(join(dir, '../src/i18n/ru.json'), 'utf8')) as { mailCompose: { attachAndSend: string } };
  assert.equal(he.mailCompose.attachAndSend, 'לצרף ולשלוח מסמכים');
  assert.equal(en.mailCompose.attachAndSend, 'Attach and send documents');
  assert.equal(ru.mailCompose.attachAndSend, 'Прикрепить и отправить документы');
});
