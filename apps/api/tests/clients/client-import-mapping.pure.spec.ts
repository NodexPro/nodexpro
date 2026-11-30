import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyColumnMap,
  coalesceImportedValue,
  csvFromGrid,
  detectColumnMap,
  fieldForHeader,
  fileDuplicateTaxIdIndices,
  importIssueSourceValue,
  mapImportedBusinessType,
  parseCsvGrid,
  preserveIdentifierText,
  preserveImportedPhone,
  resolveClientImportColumnMap,
  templateHeaders,
  validateImportRow,
  validateImportedTaxId,
} from '../../src/domains/clients/client-import-mapping.pure.js';

const VALID_TZ = '123456782';
const VALID_TZ_LEADING = '000000018';
const VALID_TZ_2 = '000000026';

test('recognizes English and Hebrew name/tax_id headers independently of UI language', () => {
  for (const name of ['name', 'full_name', 'שם', 'שם מלא', 'שם לקוח']) {
    assert.equal(fieldForHeader(name), 'name', name);
  }
  for (const id of ['tax_id', 'תעודת זהות', 'ת.ז.', 'מספר זהות', 'ח.פ.', 'מספר עוסק']) {
    assert.equal(fieldForHeader(id), 'tax_id', id);
  }
  const en = detectColumnMap(['name', 'tax_id']);
  const he = detectColumnMap(['שם מלא', 'מספר עוסק']);
  assert.equal(en.missingRequired, false);
  assert.equal(he.missingRequired, false);
  assert.equal(en.ambiguous, false);
  assert.equal(he.ambiguous, false);
});

test('ambiguous duplicate headers require mapping instead of guessing', () => {
  const detected = detectColumnMap(['name', 'full_name', 'tax_id']);
  assert.equal(detected.collisions.includes('name'), true);
  assert.equal(detected.ambiguous, true);
  assert.equal(detected.map.name, 'name');
  assert.equal(detected.map.tax_id, 'tax_id');
});

test('required fields are only name and tax_id; optional blanks still validate', () => {
  assert.deepEqual(validateImportRow({ name: 'Dana', tax_id: VALID_TZ }), []);
  assert.deepEqual(validateImportRow({ name: 'Dana', tax_id: VALID_TZ, email: '', phone: '' }), []);
  assert.equal(validateImportRow({ name: '', tax_id: VALID_TZ }).includes('NAME_MISSING'), true);
  assert.equal(validateImportRow({ name: 'Dana', tax_id: '' }).includes('TAX_ID_MISSING'), true);
});

test('known IL identifiers use checksum; other shapes stay opaque; leading zeros kept', () => {
  assert.equal(validateImportedTaxId(VALID_TZ), null);
  assert.equal(validateImportedTaxId(VALID_TZ_LEADING), null);
  assert.equal(validateImportedTaxId('123456781'), 'TAX_ID_INVALID_FORMAT');
  assert.equal(validateImportedTaxId('VAT-99-X'), null);
  assert.equal(preserveIdentifierText('  000000018  '), VALID_TZ_LEADING);
});

test('CSV UTF-8 Hebrew, extra columns, and in-file duplicates', () => {
  const csv = csvFromGrid(
    ['שם מלא', 'מספר עוסק', 'email'],
    [
      ['דנה כהן', VALID_TZ, 'dana@example.com'],
      ['רועי לוי', VALID_TZ_LEADING, ''],
      ['דנה כהן', VALID_TZ, ''],
    ],
  );
  const grid = parseCsvGrid(csv);
  const detected = detectColumnMap(grid.headers);
  const rows = applyColumnMap(grid.headers, grid.rows, detected.map);
  assert.equal(rows[0].name, 'דנה כהן');
  assert.equal(rows[1].tax_id, VALID_TZ_LEADING);
  assert.equal(rows[0].email, 'dana@example.com');
  const dups = fileDuplicateTaxIdIndices(rows);
  assert.equal(dups.has(2), true);
});

test('three isolated test clients with only required columns are valid', () => {
  const rows = [
    { name: 'Client One', tax_id: VALID_TZ },
    { name: 'לקוח שני', tax_id: VALID_TZ_LEADING },
    { name: 'Client Three', tax_id: VALID_TZ_2 },
  ];
  for (const row of rows) assert.deepEqual(validateImportRow(row), []);
  assert.equal(fileDuplicateTaxIdIndices(rows).size, 0);
});

test('templates expose only the two required columns in the active language', () => {
  assert.deepEqual(templateHeaders('en'), { name: 'name', tax_id: 'tax_id' });
  assert.deepEqual(templateHeaders('he'), { name: 'שם מלא', tax_id: 'מספר עוסק' });
});

test('maps סוג עסק / email / phone headers and keeps user name/tax_id columns', () => {
  assert.equal(fieldForHeader('סוג עסק'), 'business_type');
  assert.equal(fieldForHeader('business type'), 'business_type');
  assert.equal(fieldForHeader('אימייל'), 'email');
  assert.equal(fieldForHeader('Email'), 'email');
  assert.equal(fieldForHeader('טלפון'), 'phone');
  assert.equal(fieldForHeader('Phone'), 'phone');
  const detected = detectColumnMap(['שם מלא', 'מספר עוסק', 'סוג עסק', 'אימייל', 'טלפון']);
  assert.equal(detected.map.business_type, 'סוג עסק');
  assert.equal(detected.map.email, 'אימייל');
  assert.equal(detected.map.phone, 'טלפון');
  const merged = resolveClientImportColumnMap(
    ['שם מלא', 'מספר עוסק', 'סוג עסק', 'אימייל', 'טלפון'],
    { name: 'שם מלא', tax_id: 'מספר עוסק' },
  );
  assert.equal(merged.business_type, 'סוג עסק');
  assert.equal(merged.email, 'אימייל');
  assert.equal(merged.phone, 'טלפון');
});

test('canonical business types stay Hebrew legal tokens; unknown values are not replaced', () => {
  assert.deepEqual(mapImportedBusinessType('חברה'), { ok: true, canonical: 'חברה' });
  assert.deepEqual(mapImportedBusinessType('Company'), { ok: true, canonical: 'חברה' });
  assert.deepEqual(mapImportedBusinessType('עוסק מורשה'), { ok: true, canonical: 'עוסק מורשה' });
  assert.deepEqual(mapImportedBusinessType('עוסק פטור'), { ok: true, canonical: 'עוסק פטור' });
  assert.deepEqual(mapImportedBusinessType(''), { ok: true, canonical: null });
  assert.deepEqual(mapImportedBusinessType('שותפות'), { ok: false });
  const unknownRow = { name: 'Dana', tax_id: VALID_TZ, business_type: 'שותפות' };
  const unknownIssues = validateImportRow(unknownRow);
  assert.equal(unknownIssues.includes('BUSINESS_TYPE_UNMAPPED'), true);
  assert.equal(importIssueSourceValue(unknownRow, unknownIssues), 'שותפות');
  assert.equal(importIssueSourceValue({ name: 'Dana', tax_id: VALID_TZ, business_type: 'חברה' }, []), undefined);
  assert.deepEqual(validateImportRow({ name: 'Dana', tax_id: VALID_TZ, business_type: 'חברה' }), []);
});

test('imported phones keep leading zero and plus prefix; empty cells do not overwrite', () => {
  assert.equal(preserveImportedPhone('0501234567'), '0501234567');
  assert.equal(preserveImportedPhone('+972501234567'), '+972501234567');
  assert.equal(preserveImportedPhone('501234567'), '0501234567');
  assert.equal(coalesceImportedValue('', 'kept@example.com'), 'kept@example.com');
  assert.equal(coalesceImportedValue('new@example.com', ''), 'new@example.com');
  assert.equal(coalesceImportedValue('new@example.com', 'kept@example.com'), 'kept@example.com');
  assert.equal(coalesceImportedValue('', null), null);
});
