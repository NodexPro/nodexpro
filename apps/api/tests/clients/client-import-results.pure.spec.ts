/**
 * Per-row Excel import accounting: every data row has an outcome; counts never mix.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyColumnMap,
  detectColumnMap,
  fileDuplicateTaxIdIndices,
  importIssueSourceValue,
  parseCsvGrid,
  validateImportRow,
} from '../../src/domains/clients/client-import-mapping.pure.js';
import {
  CLIENT_IMPORT_OUTCOME_LABELS,
  CLIENT_IMPORT_REPORT_HEADERS,
  importCompletionStatus,
  importIssueProblemFields,
  importResultsReportGrid,
  summarizeImportRowResults,
  type ClientImportRowResult,
} from '../../src/domains/clients/client-import-results.pure.js';
import { buildXlsxGrid, parseXlsxFirstSheet } from '../../src/domains/clients/client-import-xlsx.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(dir, '../../../..');
const en = JSON.parse(readFileSync(join(repoRoot, 'apps/web/src/i18n/en.json'), 'utf8')) as {
  clients: { import: { results: { title: string; partial: string; downloadReport: string; outcome: Record<string, string>; colExcelRow: string } } };
};
const he = JSON.parse(readFileSync(join(repoRoot, 'apps/web/src/i18n/he.json'), 'utf8')) as {
  clients: { import: { results: { title: string; partial: string; downloadReport: string; outcome: Record<string, string>; colExcelRow: string } } };
};

function classifyLocal(csv: string): ClientImportRowResult[] {
  const grid = parseCsvGrid(csv);
  const rows = applyColumnMap(grid.headers, grid.rows, detectColumnMap(grid.headers).map);
  const fileDup = fileDuplicateTaxIdIndices(rows);
  return rows.map((row, index) => {
    const excel_row = grid.excel_rows[index] ?? index + 2;
    const name = row.name ?? '';
    const tax_id = row.tax_id ?? '';
    const issues = validateImportRow(row);
    if (issues.length) {
      return {
        excel_row,
        name,
        tax_id,
        outcome: 'rejected',
        decision: 'auto',
        reason_code: issues[0],
        problem_fields: importIssueProblemFields(issues),
        source_value: importIssueSourceValue(row, issues),
      };
    }
    if (fileDup.has(index)) {
      return {
        excel_row,
        name,
        tax_id,
        outcome: 'rejected',
        decision: 'auto',
        reason_code: 'DUPLICATE_IN_FILE',
        problem_fields: importIssueProblemFields(['DUPLICATE_IN_FILE']),
      };
    }
    return { excel_row, name, tax_id, outcome: 'created', decision: 'auto', problem_fields: [] };
  });
}

function csv86(): string {
  const lines = ['שם מלא,מספר עוסק,סוג עסק'];
  for (let i = 0; i < 86; i++) {
    const name = i % 2 === 0 ? `Client ${i + 1}` : `לקוח ${i + 1}`;
    const tax = `ID-${String(i + 1).padStart(3, '0')}`;
    if (i === 13) {
      lines.push(`,${tax},`);
      continue;
    }
    if (i === 26) {
      lines.push(`${name},123456780,`);
      continue;
    }
    if (i === 50) {
      lines.push(`${name},ID-001,`);
      continue;
    }
    if (i === 71) {
      lines.push(`${name},${tax},עמותה`);
      continue;
    }
    lines.push(`${name},${tax},`);
  }
  return `${lines.join('\n')}\n`;
}

test('86 data rows produce 86 outcomes and unmixed counts', () => {
  const results = classifyLocal(csv86());
  assert.equal(results.length, 86);
  const summary = summarizeImportRowResults(results);
  assert.equal(summary.data_row_count, 86);
  assert.equal(
    summary.created_count + summary.updated_count + summary.unchanged_count + summary.rejected_count + summary.failed_count,
    86,
  );
  assert.equal(summary.created_count, 82);
  assert.equal(summary.updated_count, 0);
  assert.equal(summary.unchanged_count, 0);
  assert.equal(summary.rejected_count, 4);
  assert.equal(summary.failed_count, 0);
  assert.equal(summary.file_duplicate_count, 1);
  assert.equal(summary.completion, 'partial');
});

test('three invalid rows keep Excel row numbers and original values', () => {
  const results = classifyLocal(csv86());
  const missingName = results.find((row) => row.excel_row === 15);
  assert.equal(missingName?.outcome, 'rejected');
  assert.equal(missingName?.reason_code, 'NAME_MISSING');
  assert.deepEqual(missingName?.problem_fields, ['name']);
  const badTax = results.find((row) => row.excel_row === 28);
  assert.equal(badTax?.outcome, 'rejected');
  assert.equal(badTax?.reason_code, 'TAX_ID_INVALID_FORMAT');
  assert.equal(badTax?.tax_id, '123456780');
  const badType = results.find((row) => row.excel_row === 73);
  assert.equal(badType?.outcome, 'rejected');
  assert.equal(badType?.reason_code, 'BUSINESS_TYPE_UNMAPPED');
  assert.equal(badType?.source_value, 'עמותה');
  const fileDup = results.find((row) => row.excel_row === 52);
  assert.equal(fileDup?.outcome, 'rejected');
  assert.equal(fileDup?.reason_code, 'DUPLICATE_IN_FILE');
});

test('blank CSV lines are counted separately and do not steal Excel row numbers', () => {
  const csv = 'name,tax_id\nClient 1,ID-001\n\nלקוח 2,ID-002\n';
  const grid = parseCsvGrid(csv);
  assert.equal(grid.rows.length, 2);
  assert.deepEqual(grid.excel_rows, [2, 4]);
  assert.equal(grid.skipped_blank_count, 1);
  assert.equal(grid.header_excel_row, 1);
  const mapped = applyColumnMap(grid.headers, grid.rows, detectColumnMap(grid.headers).map);
  assert.equal(mapped[0].name, 'Client 1');
  assert.equal(mapped[1].name, 'לקוח 2');
});

test('xlsx keeps physical row numbers and mixed-language names', () => {
  const bytes = buildXlsxGrid(
    ['Client Name', 'Tax ID'],
    [
      ['יוסי כהן', 'ID-014'],
      ['Sara Cohen', 'ID-072'],
    ],
  );
  const grid = parseXlsxFirstSheet(bytes);
  assert.deepEqual(grid.excel_rows, [2, 3]);
  const mapped = applyColumnMap(grid.headers, grid.rows, detectColumnMap(grid.headers).map);
  assert.equal(mapped[0].name, 'יוסי כהן');
  assert.equal(mapped[1].name, 'Sara Cohen');
});

test('created missing tax ID keeps Created plus the missing-identifier warning', () => {
  const rows: ClientImportRowResult[] = [
    {
      excel_row: 2,
      name: 'Dana',
      tax_id: '',
      outcome: 'created',
      decision: 'include',
      reason_code: 'TAX_ID_MISSING',
      problem_fields: ['tax_id'],
    },
    {
      excel_row: 3,
      name: 'Noam',
      tax_id: '',
      outcome: 'skipped',
      decision: 'exclude',
      reason_code: 'SKIPPED_BY_USER',
      problem_fields: [],
    },
    {
      excel_row: 4,
      name: 'Ido',
      tax_id: '123456781',
      outcome: 'rejected',
      decision: 'include',
      reason_code: 'TAX_ID_INVALID_FORMAT',
      problem_fields: ['tax_id'],
    },
  ];
  const summary = summarizeImportRowResults(rows);
  assert.equal(summary.created_count, 1);
  assert.equal(summary.skipped_count, 1);
  assert.equal(summary.rejected_count, 1);
  const grid = importResultsReportGrid('en', rows, (code) => {
    if (code === 'TAX_ID_MISSING') return 'Identification number is missing';
    if (code === 'SKIPPED_BY_USER') return 'Skipped by user';
    if (code === 'TAX_ID_INVALID_FORMAT') return 'Identification number format is invalid';
    return '';
  });
  assert.equal(grid.rows[0][4], CLIENT_IMPORT_OUTCOME_LABELS.en.created);
  assert.equal(grid.rows[0][5], 'Identification number is missing');
  assert.equal(grid.rows[1][4], CLIENT_IMPORT_OUTCOME_LABELS.en.skipped);
});

test('save failure is failed, not success; unchanged is not mixed into created', () => {
  const rows: ClientImportRowResult[] = [
    { excel_row: 2, name: 'A', tax_id: 'ID-001', outcome: 'created', decision: 'auto', problem_fields: [] },
    { excel_row: 3, name: 'B', tax_id: 'ID-002', outcome: 'unchanged', decision: 'auto', reason_code: 'DUPLICATE_IN_ORGANIZATION', problem_fields: [] },
    { excel_row: 4, name: 'C', tax_id: 'ID-003', outcome: 'failed', decision: 'auto', reason_code: 'SAVE_FAILED', problem_fields: [] },
  ];
  const summary = summarizeImportRowResults(rows);
  assert.equal(summary.created_count, 1);
  assert.equal(summary.unchanged_count, 1);
  assert.equal(summary.failed_count, 1);
  assert.equal(summary.completion, 'partial');
  assert.equal(
    importCompletionStatus({ created_count: 0, updated_count: 0, unchanged_count: 0, skipped_count: 0, rejected_count: 0, failed_count: 3 }, true),
    'failed',
  );
});

test('import report grid has every row and does not translate client names', () => {
  const rows: ClientImportRowResult[] = [
    { excel_row: 14, name: 'יוסי כהן', tax_id: 'ID-014', outcome: 'created', decision: 'auto', problem_fields: [] },
    { excel_row: 27, name: 'David Levi', tax_id: '123456780', outcome: 'rejected', decision: 'include', reason_code: 'TAX_ID_INVALID_FORMAT', problem_fields: ['tax_id'] },
  ];
  const heGrid = importResultsReportGrid('he', rows, (code) => (code === 'TAX_ID_INVALID_FORMAT' ? 'פורמט מספר הזהות אינו תקין' : ''));
  assert.deepEqual(heGrid.headers, [...CLIENT_IMPORT_REPORT_HEADERS.he]);
  assert.equal(heGrid.rows.length, 2);
  assert.equal(heGrid.rows[0][1], 'יוסי כהן');
  assert.equal(heGrid.rows[1][1], 'David Levi');
  assert.equal(heGrid.rows[1][0], '27');
  assert.equal(heGrid.rows[1][4], CLIENT_IMPORT_OUTCOME_LABELS.he.rejected);
  assert.match(heGrid.rows[1][5], /פורמט/);
  assert.equal(CLIENT_IMPORT_REPORT_HEADERS.en[0], en.clients.import.results.colExcelRow);
  assert.equal(CLIENT_IMPORT_OUTCOME_LABELS.en.created, en.clients.import.results.outcome.created);
  assert.equal(CLIENT_IMPORT_OUTCOME_LABELS.he.created, he.clients.import.results.outcome.created);
  assert.equal(en.clients.import.results.title, 'Client Import Results');
  assert.equal(he.clients.import.results.title, 'תוצאות ייבוא לקוחות');
  assert.equal(en.clients.import.results.partial, 'Import partially completed. Some clients were not imported.');
  assert.equal(he.clients.import.results.partial, 'הייבוא הושלם חלקית. חלק מהלקוחות לא יובאו.');
  assert.equal(en.clients.import.results.downloadReport, 'Download Import Report');
  assert.equal(he.clients.import.results.downloadReport, 'הורד דוח ייבוא');
});
