import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyColumnMap,
  CLIENT_IMPORT_EXAMPLE_VALUES,
  clientImportExampleModel,
  clientImportExampleRow,
  coalesceImportedValue,
  csvFromGrid,
  describeImportHeaders,
  detectColumnMap,
  fieldForHeader,
  fileDuplicateTaxIdGroupIndices,
  fileDuplicateTaxIdIndices,
  importIssueSourceValue,
  mapImportedBusinessType,
  needsClientImportColumnMapping,
  parseCsvGrid,
  persistImportedTaxId,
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
  for (const name of ['name', 'full_name', 'שם', 'שם מלא', 'שם לקוח', 'Client Name', '  CLIENT   NAME  ']) {
    assert.equal(fieldForHeader(name), 'name', name);
  }
  for (const id of ['tax_id', 'תעודת זהות', 'ת.ז.', 'מספר זהות', 'ח.פ.', 'מספר עוסק', 'Tax ID', 'ח.פ / מספר עוסק', 'ח.פ/מספר עוסק']) {
    assert.equal(fieldForHeader(id), 'tax_id', id);
  }
  const en = detectColumnMap(['name', 'tax_id']);
  const he = detectColumnMap(['שם מלא', 'מספר עוסק']);
  const official = detectColumnMap(['Client Name', 'ח.פ / מספר עוסק']);
  assert.equal(en.missingRequired, false);
  assert.equal(he.missingRequired, false);
  assert.equal(official.missingRequired, false);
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
  assert.equal(persistImportedTaxId(''), null);
  assert.equal(persistImportedTaxId('  '), null);
  assert.equal(persistImportedTaxId(VALID_TZ), VALID_TZ);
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
  const grouped = fileDuplicateTaxIdGroupIndices(rows);
  assert.equal(grouped.has(0), true);
  assert.equal(grouped.has(2), true);
  assert.equal(grouped.has(1), false);
});

test('two rows without tax ID are not treated as the same client', () => {
  const rows = [
    { name: 'Dana', tax_id: '' },
    { name: 'Noam', tax_id: '' },
  ];
  assert.equal(fileDuplicateTaxIdIndices(rows).size, 0);
  assert.equal(fileDuplicateTaxIdGroupIndices(rows).size, 0);
  assert.equal(validateImportRow(rows[0]).includes('TAX_ID_MISSING'), true);
  assert.equal(validateImportRow(rows[1]).includes('TAX_ID_MISSING'), true);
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

test('templates expose the official bilingual schema in the active language', () => {
  assert.deepEqual(templateHeaders('en'), [
    'Client Name',
    'Tax ID',
    'Business Type',
    'Email',
    'Phone',
  ]);
  assert.deepEqual(templateHeaders('he'), [
    'שם לקוח',
    'ח.פ / מספר עוסק',
    'סוג עסק',
    'אימייל',
    'טלפון',
  ]);
  assert.equal(templateHeaders('en').length, 5);
  assert.equal(templateHeaders('he').length, 5);
  for (const header of templateHeaders('en')) assert.ok(fieldForHeader(header), header);
  for (const header of templateHeaders('he')) assert.ok(fieldForHeader(header), header);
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
  assert.deepEqual(mapImportedBusinessType('Authorized Dealer'), { ok: true, canonical: 'עוסק מורשה' });
  assert.deepEqual(mapImportedBusinessType('עוסק פטור'), { ok: true, canonical: 'עוסק פטור' });
  assert.deepEqual(mapImportedBusinessType('Exempt Dealer'), { ok: true, canonical: 'עוסק פטור' });
  assert.deepEqual(mapImportedBusinessType('תאגיד'), { ok: true, canonical: 'תאגיד' });
  assert.deepEqual(mapImportedBusinessType('Corporation'), { ok: true, canonical: 'תאגיד' });
  assert.deepEqual(mapImportedBusinessType('אחר'), { ok: true, canonical: 'אחר' });
  assert.deepEqual(mapImportedBusinessType('Other'), { ok: true, canonical: 'אחר' });
  assert.deepEqual(mapImportedBusinessType(''), { ok: true, canonical: null });
  assert.deepEqual(mapImportedBusinessType('שותפות'), { ok: true, canonical: 'שותפות' });
  assert.deepEqual(mapImportedBusinessType('Partnership'), { ok: true, canonical: 'שותפות' });
  const unknownRow = { name: 'Dana', tax_id: VALID_TZ, business_type: 'עמותה' };
  const unknownIssues = validateImportRow(unknownRow);
  assert.equal(unknownIssues.includes('BUSINESS_TYPE_UNMAPPED'), true);
  assert.equal(importIssueSourceValue(unknownRow, unknownIssues), 'עמותה');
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

test('bilingual mixed headers, random order, and bidi marks still map phone and business type', () => {
  const bidiPhone = `\u200fטלפון`;
  const headers = [bidiPhone, 'Tax ID', 'Website', 'Client Name', 'אימייל', 'Business Type', 'עיר'];
  const detected = detectColumnMap(headers);
  assert.equal(detected.map.phone, bidiPhone);
  assert.equal(detected.map.tax_id, 'Tax ID');
  assert.equal(detected.map.name, 'Client Name');
  assert.equal(detected.map.email, 'אימייל');
  assert.equal(detected.map.business_type, 'Business Type');
  assert.equal(detected.map.website, 'Website');
  const rows = applyColumnMap(
    headers,
    [['0501234567', VALID_TZ, 'https://example.com', 'Joe Cohen', 'joe@example.com', 'Company', 'Tel Aviv']],
    detected.map,
  );
  assert.equal(rows[0].name, 'Joe Cohen');
  assert.equal(rows[0].phone, '0501234567');
  assert.equal(rows[0].email, 'joe@example.com');
  assert.equal(rows[0].business_type, 'Company');
  assert.deepEqual(validateImportRow(rows[0]), []);
  assert.deepEqual(mapImportedBusinessType(rows[0].business_type), { ok: true, canonical: 'חברה' });
});

test('phone in column A and business type in column H still map by header, not position', () => {
  const headers = ['Phone', 'Extra', 'Client Name', 'Notes2', 'Tax ID', 'City', 'Website', 'Business Type'];
  const detected = detectColumnMap(headers);
  assert.equal(detected.map.phone, 'Phone');
  assert.equal(detected.map.business_type, 'Business Type');
  const rows = applyColumnMap(
    headers,
    [['+972501234567', 'skip', 'Joe Cohen', 'x', VALID_TZ, 'Tel Aviv', '', 'חברה']],
    detected.map,
  );
  assert.equal(rows[0].phone, '+972501234567');
  assert.equal(rows[0].business_type, 'חברה');
  assert.equal(rows[0].name, 'Joe Cohen');
  assert.deepEqual(validateImportRow(rows[0]), []);
});

test('unrecognized columns with values require mapping instead of silent empty import', () => {
  const headers = ['Client Name', 'Tax ID', 'Tel No', 'Biz'];
  const gridRows = [['Joe Cohen', VALID_TZ, '0501234567', 'Company']];
  assert.equal(needsClientImportColumnMapping(headers, gridRows, null), true);
  const recognition = describeImportHeaders(headers, gridRows);
  assert.deepEqual(recognition.unmapped_with_values.sort(), ['Biz', 'Tel No']);
  const confirmed = needsClientImportColumnMapping(headers, gridRows, {
    name: 'Client Name',
    tax_id: 'Tax ID',
    phone: 'Tel No',
    business_type: 'Biz',
  });
  assert.equal(confirmed, false);
  const mapped = resolveClientImportColumnMap(headers, {
    name: 'Client Name',
    tax_id: 'Tax ID',
    phone: 'Tel No',
    business_type: 'Biz',
  });
  const rows = applyColumnMap(headers, gridRows, mapped);
  assert.equal(rows[0].phone, '0501234567');
  assert.equal(rows[0].business_type, 'Company');
});

test('colliding optional columns are not silently chosen', () => {
  const headers = ['Client Name', 'Tax ID', 'Phone', 'Mobile'];
  const detected = detectColumnMap(headers);
  assert.equal(detected.collisions.includes('phone'), true);
  assert.equal(needsClientImportColumnMapping(headers, [['Joe', VALID_TZ, '0501111111', '0502222222']], null), true);
  const chosen = resolveClientImportColumnMap(headers, {
    name: 'Client Name',
    tax_id: 'Tax ID',
    phone: 'Mobile',
  });
  assert.equal(chosen.phone, 'Mobile');
});

test('downloaded example rows validate and keep official headers', () => {
  const he = clientImportExampleModel('he');
  const en = clientImportExampleModel('en');
  assert.equal(he.filename, 'NodexPro_Clients_Example_HE.xlsx');
  assert.equal(en.filename, 'NodexPro_Clients_Example_EN.xlsx');
  assert.equal(he.rtl, true);
  assert.equal(en.rtl, false);
  const heMap = detectColumnMap(he.columns.map((column) => column.label));
  const enMap = detectColumnMap(en.columns.map((column) => column.label));
  const heRows = applyColumnMap(
    he.columns.map((column) => column.label),
    [clientImportExampleRow('he')],
    heMap.map,
  );
  const enRows = applyColumnMap(
    en.columns.map((column) => column.label),
    [clientImportExampleRow('en')],
    enMap.map,
  );
  assert.deepEqual(validateImportRow(heRows[0]), []);
  assert.deepEqual(validateImportRow(enRows[0]), []);
  assert.equal(he.columns.length, 5);
  assert.equal(en.columns.length, 5);
  assert.equal(clientImportExampleRow('en').length, 5);
  assert.equal(heRows[0].phone, CLIENT_IMPORT_EXAMPLE_VALUES.phone);
  assert.equal(enRows[0].phone, CLIENT_IMPORT_EXAMPLE_VALUES.phone);
  assert.equal(heRows[0].name, 'Joe Cohen');
  assert.equal(heRows[0].tax_id, CLIENT_IMPORT_EXAMPLE_VALUES.tax_id);
  assert.deepEqual(mapImportedBusinessType(heRows[0].business_type), { ok: true, canonical: 'חברה' });
  assert.deepEqual(mapImportedBusinessType(enRows[0].business_type), { ok: true, canonical: 'חברה' });
  assert.equal(validateImportedTaxId(CLIENT_IMPORT_EXAMPLE_VALUES.tax_id), null);
});

test('legacy Excel with extra columns still maps website, city, street and postal code', () => {
  const headers = [
    'שם לקוח',
    'ח.פ / מספר עוסק',
    'סוג עסק',
    'אימייל',
    'טלפון',
    'אתר אינטרנט',
    'מדינה',
    'עיר',
    'רחוב',
    'מיקוד',
  ];
  const detected = detectColumnMap(headers);
  assert.equal(detected.map.website, 'אתר אינטרנט');
  assert.equal(detected.map.city, 'עיר');
  assert.equal(detected.map.street, 'רחוב');
  assert.equal(detected.map.postal_code, 'מיקוד');
  const rows = applyColumnMap(headers, [[
    'Joe Cohen',
    CLIENT_IMPORT_EXAMPLE_VALUES.tax_id,
    'חברה',
    'joe@example.com',
    '0501234567',
    'https://example.com',
    'IL',
    'Tel Aviv',
    'Herzl 10',
    '6100000',
  ]], detected.map);
  assert.equal(rows[0].website, 'https://example.com');
  assert.equal(rows[0].city, 'Tel Aviv');
  assert.equal(rows[0].postal_code, '6100000');
  assert.deepEqual(validateImportRow(rows[0]), []);
});
