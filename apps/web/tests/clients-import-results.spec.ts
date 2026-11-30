/**
 * /clients Import Results modal: backend KPIs, per-row table, report download, RTL.
 * Source + i18n only. Does not touch Client Operations.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(dir, '../src/pages/Clients.tsx'), 'utf8');
const clientsCss = readFileSync(join(dir, '../src/styles/nx-clients.css'), 'utf8');
const oceanCss = readFileSync(join(dir, '../src/styles/nx-client-create-deep-ocean-glass.css'), 'utf8');
const en = JSON.parse(readFileSync(join(dir, '../src/i18n/en.json'), 'utf8')) as {
  clients: { import: { results: Record<string, unknown>; issues: Record<string, string> } };
};
const he = JSON.parse(readFileSync(join(dir, '../src/i18n/he.json'), 'utf8')) as {
  clients: { import: { results: Record<string, unknown>; issues: Record<string, string> } };
};

test('Import command opens results modal from backend import_results, not a second GET', () => {
  const confirm = src.slice(src.indexOf('const confirmImport'), src.indexOf('const closeImportResults'));
  assert.match(confirm, /orgClientsImportCommand\(orgId\)/);
  assert.match(confirm, /import_results/);
  assert.match(confirm, /setImportResults\(res\.import_results\)/);
  assert.match(confirm, /closeImportPanel\(\)/);
  assert.doesNotMatch(confirm, /orgClientsImportPreview/);
  assert.doesNotMatch(confirm, /apiJson\([^)]*orgClients\(/);
  assert.match(src, /data-testid="clients-import-results-dialog"/);
  assert.match(src, /nx-clients-import-results-modal/);
  assert.match(src, /nx-client-create--deep-ocean-glass/);
  assert.match(src, /clients\.import\.results\.title/);
  assert.doesNotMatch(src, /navigate\('\/client-operations/);
});

test('KPI tiles render backend counts and never list.length as the client total', () => {
  assert.match(src, /importResults\.data_row_count/);
  assert.match(src, /importResults\.created_count/);
  assert.match(src, /importResults\.updated_count/);
  assert.match(src, /importResults\.unchanged_count/);
  assert.match(src, /importResults\.skipped_count/);
  assert.match(src, /importResults\.rejected_count/);
  assert.match(src, /importResults\.failed_count/);
  const kpis = src.slice(src.indexOf('clients-import-results-kpis'), src.indexOf('nx-clients-import-results-filters'));
  assert.doesNotMatch(kpis, /list\.length/);
  assert.doesNotMatch(kpis, /created_count \+/);
  assert.match(src, /typeof res\.clients_list\.total === 'number'\) setTotal\(res\.clients_list\.total\)/);
  assert.match(src, /\{t\('clients\.of'\)\} \{total\}/);
});

test('Results table keeps Excel row, name, tax ID, outcome, reason and error filters', () => {
  assert.match(src, /clients\.import\.results\.colExcelRow/);
  assert.match(src, /clients\.import\.results\.colName/);
  assert.match(src, /clients\.import\.results\.colTaxId/);
  assert.match(src, /clients\.import\.results\.colStatus/);
  assert.match(src, /clients\.import\.results\.colReason/);
  assert.match(src, /filterAll/);
  assert.match(src, /filterCreated/);
  assert.match(src, /filterUpdated/);
  assert.match(src, /filterUnchanged/);
  assert.match(src, /filterSkipped/);
  assert.match(src, /filterErrors/);
  assert.match(src, /nx-clients-import-results-row--error/);
  assert.match(src, /dir="auto"/);
  assert.match(src, /className="nx-ltr"\{row\.tax_id\}|className="nx-ltr">\{row\.tax_id\}/);
  assert.match(src, /BUSINESS_TYPE_UNMAPPED/);
  assert.equal(en.clients.import.issues.TAX_ID_MISSING, 'Identification number is missing');
  assert.equal(he.clients.import.issues.TAX_ID_MISSING, 'מספר זהות חסר');
  assert.match(src, /report_xlsx_base64/);
  assert.match(src, /data-testid="clients-import-results-download"/);
  assert.doesNotMatch(src, /importResultsReportGrid/);
});

test('Partial and failed copy is localized; client names are not translated in i18n', () => {
  assert.equal(en.clients.import.results.title, 'Client Import Results');
  assert.equal(he.clients.import.results.title, 'תוצאות ייבוא לקוחות');
  assert.equal(
    en.clients.import.results.partial,
    'Import partially completed. Some clients were not imported.',
  );
  assert.equal(he.clients.import.results.partial, 'הייבוא הושלם חלקית. חלק מהלקוחות לא יובאו.');
  assert.equal(en.clients.import.results.downloadReport, 'Download Import Report');
  assert.equal(he.clients.import.results.downloadReport, 'הורד דוח ייבוא');
  assert.equal(en.clients.import.issues.SAVE_FAILED, 'Database save failed');
  assert.equal(he.clients.import.issues.SAVE_FAILED, 'שגיאת שמירה במסד הנתונים');
  assert.doesNotMatch(he.clients.import.issues.SAVE_FAILED, /[A-Za-z]{3,}/);
  assert.match(src, /dir=\{lang === 'he' \? 'rtl' : 'ltr'\}/);
  assert.match(oceanCss, /#123756/);
  assert.match(oceanCss, /nx-clients-import-results-modal/);
  assert.match(clientsCss, /nx-clients-import-results-kpi--alert/);
  assert.doesNotMatch(JSON.stringify(en.clients.import.results), /Joe Cohen|David Levi|Sara Cohen/);
});
