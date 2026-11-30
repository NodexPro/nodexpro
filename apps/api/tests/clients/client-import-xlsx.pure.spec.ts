import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyColumnMap,
  detectColumnMap,
  formatExcelNumericIdentifier,
  importIssueSourceValue,
  mapImportedBusinessType,
  preserveImportedPhone,
  resolveClientImportColumnMap,
  validateImportRow,
} from '../../src/domains/clients/client-import-mapping.pure.js';
import { formatCoreClientsListBusinessTypeDisplay } from '../../src/domains/clients/clients-list-presentation.pure.js';
import { buildXlsxGrid, buildXlsxTwoColumnTemplate, parseXlsxFirstSheet } from '../../src/domains/clients/client-import-xlsx.pure.js';

test('Excel template round-trip keeps Hebrew headers and tax_id as text', () => {
  const bytes = buildXlsxTwoColumnTemplate(['שם מלא', 'מספר עוסק']);
  const grid = parseXlsxFirstSheet(bytes);
  assert.deepEqual(grid.headers, ['שם מלא', 'מספר עוסק']);
  const detected = detectColumnMap(grid.headers);
  assert.equal(detected.missingRequired, false);
  assert.match(new TextDecoder().decode(bytes), /numFmtId="164"/);
  assert.match(new TextDecoder().decode(bytes), /formatCode="@"/);
});

test('Excel English template has only the two required columns', () => {
  const bytes = buildXlsxTwoColumnTemplate(['name', 'tax_id']);
  const grid = parseXlsxFirstSheet(bytes);
  assert.deepEqual(grid.headers, ['name', 'tax_id']);
  assert.equal(grid.headers.length, 2);
});

test('numeric Excel identifiers are not rendered in scientific notation', () => {
  assert.equal(formatExcelNumericIdentifier(123456782), '123456782');
  assert.equal(formatExcelNumericIdentifier(1.23456782e8), '123456782');
  assert.doesNotMatch(formatExcelNumericIdentifier(123456782), /e/i);
});

test('Excel with סוג עסק, email and phone maps, saves canonical type, and displays HE/EN', () => {
  const bytes = buildXlsxGrid(
    ['שם מלא', 'מספר עוסק', 'סוג עסק', 'אימייל', 'טלפון'],
    [
      ['חברת אלון', '123456782', 'חברה', 'alon@example.com', '0501234567'],
      ['עוסק מורשה א', '000000018', 'עוסק מורשה', 'murshe@example.com', '+972501111111'],
      ['עוסק פטור ב', '000000026', 'עוסק פטור', 'patur@example.com', '502222222'],
    ],
  );
  const grid = parseXlsxFirstSheet(bytes);
  const columnMap = resolveClientImportColumnMap(grid.headers, { name: 'שם מלא', tax_id: 'מספר עוסק' });
  const rows = applyColumnMap(grid.headers, grid.rows, columnMap);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].business_type, 'חברה');
  assert.equal(rows[0].email, 'alon@example.com');
  assert.equal(rows[0].phone, '0501234567');
  assert.equal(rows[1].phone, '+972501111111');
  assert.equal(rows[2].phone, '0502222222');
  for (const row of rows) assert.deepEqual(validateImportRow(row), []);
  const company = mapImportedBusinessType(rows[0].business_type);
  assert.equal(company.ok, true);
  if (company.ok) {
    assert.equal(company.canonical, 'חברה');
    assert.equal(formatCoreClientsListBusinessTypeDisplay(company.canonical, 'he'), 'חברה');
    assert.equal(formatCoreClientsListBusinessTypeDisplay(company.canonical, 'en'), 'Company');
  }
  const murshe = mapImportedBusinessType(rows[1].business_type);
  assert.equal(murshe.ok, true);
  if (murshe.ok) {
    assert.equal(formatCoreClientsListBusinessTypeDisplay(murshe.canonical, 'he'), 'עוסק מורשה');
  }
  const patur = mapImportedBusinessType(rows[2].business_type);
  assert.equal(patur.ok, true);
  if (patur.ok) {
    assert.equal(formatCoreClientsListBusinessTypeDisplay(patur.canonical, 'he'), 'עוסק פטור');
  }
  assert.equal(preserveImportedPhone(formatExcelNumericIdentifier(502222222)), '0502222222');
  assert.equal(detectColumnMap(grid.headers).map.business_type, 'סוג עסק');
});

test('unknown business type is reported per row with original value; valid rows still pass', () => {
  const bytes = buildXlsxGrid(
    ['שם מלא', 'מספר עוסק', 'סוג עסק', 'אימייל', 'טלפון'],
    [
      ['חברת אלון', '123456782', 'חברה', 'alon@example.com', '0501234567'],
      ['שותפות דנה', '000000018', 'שותפות', 'dana@example.com', '+972501111111'],
    ],
  );
  const grid = parseXlsxFirstSheet(bytes);
  const rows = applyColumnMap(grid.headers, grid.rows, resolveClientImportColumnMap(grid.headers));
  assert.deepEqual(validateImportRow(rows[0]), []);
  const issues = validateImportRow(rows[1]);
  assert.equal(issues.includes('BUSINESS_TYPE_UNMAPPED'), true);
  assert.equal(importIssueSourceValue(rows[1], issues), 'שותפות');
  assert.equal(rows[1].email, 'dana@example.com');
});
