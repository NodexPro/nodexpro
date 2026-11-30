/**
 * /clients Excel import example modal: 5 local columns, instant open, download on demand.
 * Source + i18n only. No network. Does not touch Client Operations.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CLIENT_IMPORT_EXAMPLE_DEMO,
  CLIENT_IMPORT_EXAMPLE_FIELDS,
  clientImportExamplePresentation,
} from '../src/pages/client-import-example.pure.ts';

const dir = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(dir, '../src/pages/Clients.tsx'), 'utf8');
const css = readFileSync(join(dir, '../src/styles/nx-clients.css'), 'utf8');
const ocean = readFileSync(join(dir, '../src/styles/nx-client-create-deep-ocean-glass.css'), 'utf8');
const endpoints = readFileSync(join(dir, '../src/api/endpoints.ts'), 'utf8');
const en = JSON.parse(readFileSync(join(dir, '../src/i18n/en.json'), 'utf8')) as {
  clients: { import: { mapField: Record<string, string>; results?: unknown } & Record<string, string> };
};
const he = JSON.parse(readFileSync(join(dir, '../src/i18n/he.json'), 'utf8')) as {
  clients: { import: { mapField: Record<string, string> } & Record<string, string> };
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

test('Example modal opens from local presentation and does not wait for API or xlsx', () => {
  const openExample = src.slice(src.indexOf('const openImportExample'), src.indexOf('const downloadImportExample'));
  assert.match(openExample, /setShowImportExample\(true\)/);
  assert.doesNotMatch(openExample, /apiJson/);
  assert.doesNotMatch(openExample, /apiFetch/);
  assert.doesNotMatch(openExample, /orgClientsImportExample/);
  assert.doesNotMatch(openExample, /orgClientsImportTemplateXlsx/);
  assert.doesNotMatch(openExample, /orgClients\(/);
  assert.doesNotMatch(openExample, /parseXlsx|buildXlsx|file_base64|atob\(/);
  assert.doesNotMatch(src, /orgClientsImportExample\(/);
  assert.match(src, /clientImportExamplePresentation/);
  assert.match(src, /orgClientsImportTemplateXlsx\(orgId, lang\)/);
  const download = src.slice(src.indexOf('const downloadImportExample'), src.indexOf('const handleImportPickedFile'));
  assert.match(download, /orgClientsImportTemplateXlsx/);
});

test('Example table is exactly five bilingual columns and Joe Cohen demo values', () => {
  assert.deepEqual([...CLIENT_IMPORT_EXAMPLE_FIELDS], ['name', 'tax_id', 'business_type', 'email', 'phone']);
  const labels = {
    en: (field: (typeof CLIENT_IMPORT_EXAMPLE_FIELDS)[number]) => en.clients.import.mapField[field],
    he: (field: (typeof CLIENT_IMPORT_EXAMPLE_FIELDS)[number]) => he.clients.import.mapField[field],
  };
  const enModel = clientImportExamplePresentation('en', labels.en);
  const heModel = clientImportExamplePresentation('he', labels.he);
  assert.equal(enModel.columns.length, 5);
  assert.equal(heModel.columns.length, 5);
  assert.deepEqual(
    enModel.columns.map((column) => column.label),
    ['Client Name', 'Tax ID', 'Business Type', 'Email', 'Phone'],
  );
  assert.deepEqual(
    heModel.columns.map((column) => column.label),
    ['שם לקוח', 'ח.פ / מספר עוסק', 'סוג עסק', 'אימייל', 'טלפון'],
  );
  assert.equal(enModel.columns[0].value, 'Joe Cohen');
  assert.equal(enModel.columns[1].value, '515123453');
  assert.equal(enModel.columns[2].value, 'Company');
  assert.equal(heModel.columns[2].value, 'חברה');
  assert.equal(enModel.columns[3].value, 'joe@example.com');
  assert.equal(enModel.columns[4].value, '0501234567');
  assert.equal(CLIENT_IMPORT_EXAMPLE_DEMO.phone.startsWith('0'), true);
  assert.doesNotMatch(enModel.columns.map((column) => column.field).join(','), /website|country|city|street|postal/);
  assert.equal(enModel.filename, 'NodexPro_Clients_Example_EN.xlsx');
  assert.equal(heModel.filename, 'NodexPro_Clients_Example_HE.xlsx');
  assert.match(src, /importExample\.filename/);
  assert.match(endpoints, /clients\/import\/template\.xlsx/);
  assert.equal(en.clients.import.exampleButton, 'Example');
  assert.equal(he.clients.import.exampleButton, 'דוגמה');
  assert.equal(en.clients.import.exampleTitle, 'Excel File Example');
  assert.equal(he.clients.import.exampleTitle, 'דוגמה לקובץ Excel');
});

test('Example modal stays compact Deep Ocean Glass and Import Results remain on /clients', () => {
  assert.match(ocean, /nx-clients-import-example-modal/);
  assert.match(ocean, /min\(680px/);
  assert.match(css, /nx-clients-import-example-table/);
  assert.match(css, /@media \(max-width: 640px\)/);
  assert.match(src, /clients-import-results-dialog/);
  assert.match(src, /report_xlsx_base64/);
  assert.match(src, /orgClientsImportCommand\(orgId\)/);
  const importPanel = src.slice(src.indexOf('{showImport && canImport && ('), src.indexOf('{showImportExample && ('));
  assert.doesNotMatch(importPanel, /navigate\(/);
  assert.doesNotMatch(importPanel, /client-operations/);
});
