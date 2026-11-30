/**
 * /clients Excel import example modal and bilingual mapping chrome.
 * Source + i18n only. No network. Does not touch Client Operations.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(dir, '../src/pages/Clients.tsx'), 'utf8');
const endpoints = readFileSync(join(dir, '../src/api/endpoints.ts'), 'utf8');
const en = JSON.parse(readFileSync(join(dir, '../src/i18n/en.json'), 'utf8')) as {
  clients: { import: Record<string, unknown> };
};
const he = JSON.parse(readFileSync(join(dir, '../src/i18n/he.json'), 'utf8')) as {
  clients: { import: Record<string, unknown> };
};

test('Example button opens a Deep Ocean modal on /clients without changing the URL', () => {
  assert.match(src, /clients\.import\.exampleButton/);
  assert.match(src, /openImportExample/);
  assert.match(src, /data-testid="clients-import-example-dialog"/);
  assert.match(src, /nx-client-create--deep-ocean-glass/);
  assert.match(src, /nx-clients-import-example-modal/);
  assert.match(src, /dir=\{lang === 'he' \? 'rtl' : 'ltr'\}/);
  const openExample = src.slice(src.indexOf('const openImportExample'), src.indexOf('const downloadImportExample'));
  assert.doesNotMatch(openExample, /navigate\(/);
  assert.doesNotMatch(openExample, /client-operations/);
});

test('Example table is a real UI table and downloads the locale xlsx from the existing template endpoint', () => {
  assert.match(src, /nx-clients-import-example-table/);
  assert.match(src, /orgClientsImportExample\(orgId, lang\)/);
  assert.match(src, /orgClientsImportTemplateXlsx\(orgId, lang\)/);
  assert.match(src, /NodexPro_Clients_Example_HE\.xlsx/);
  assert.match(src, /NodexPro_Clients_Example_EN\.xlsx/);
  assert.match(endpoints, /clients\/import\/example/);
  assert.match(endpoints, /clients\/import\/template\.xlsx/);
  assert.equal(en.clients.import.exampleButton, 'Example');
  assert.equal(he.clients.import.exampleButton, 'דוגמה');
  assert.equal(en.clients.import.exampleTitle, 'Excel File Example');
  assert.equal(he.clients.import.exampleTitle, 'דוגמה לקובץ Excel');
  assert.equal(
    en.clients.import.exampleHint,
    'Column order does not matter. Hebrew and English headers are both supported.',
  );
  assert.equal(
    he.clients.import.exampleHint,
    'סדר העמודות אינו משנה. ניתן להשתמש בכותרות בעברית או באנגלית.',
  );
});

test('Preview mapping chrome stays on /clients and still uses the named import command', () => {
  assert.match(src, /column_recognition/);
  assert.match(src, /mapping_fields/);
  assert.match(src, /orgClientsImportPreview\(orgId\)/);
  assert.match(src, /orgClientsImportCommand\(orgId\)/);
  assert.match(src, /clients_list/);
  const importPanel = src.slice(src.indexOf('{showImport && canImport && ('), src.indexOf('{showImportExample && ('));
  assert.doesNotMatch(importPanel, /navigate\(/);
  assert.doesNotMatch(importPanel, /client-operations/);
});
