/**
 * Import problem review: existing validation codes, both file copies, include cannot bypass uniqueness.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyImportReviewDecisions,
  buildImportProblemRow,
  collectImportRowCodes,
  importRowIsImportable,
  missingImportReviewRows,
  parseImportRowDecisions,
} from '../../src/domains/clients/client-import-review.pure.js';
import { fileDuplicateTaxIdGroupIndices, validateImportRow } from '../../src/domains/clients/client-import-mapping.pure.js';

test('both Excel copies of the same tax ID are problem rows', () => {
  const rows = [
    { name: 'Dana', tax_id: '123456782', email: '', phone: '', business_type: '' },
    { name: 'Dana Copy', tax_id: '123456782', email: '', phone: '', business_type: '' },
  ];
  const grouped = fileDuplicateTaxIdGroupIndices(rows);
  assert.equal(grouped.has(0), true);
  assert.equal(grouped.has(1), true);
  const firstCodes = collectImportRowCodes(validateImportRow(rows[0]), grouped.has(0), false);
  const secondCodes = collectImportRowCodes(validateImportRow(rows[1]), grouped.has(1), false);
  assert.ok(firstCodes.includes('DUPLICATE_IN_FILE'));
  assert.ok(secondCodes.includes('DUPLICATE_IN_FILE'));
  assert.equal(importRowIsImportable(firstCodes), true);
});

test('org uniqueness and missing identifiers are not importable', () => {
  assert.equal(importRowIsImportable(['DUPLICATE_IN_ORGANIZATION']), false);
  assert.equal(importRowIsImportable(['NAME_MISSING']), false);
  assert.equal(importRowIsImportable(['TAX_ID_MISSING']), true);
  assert.equal(importRowIsImportable(['TAX_ID_INVALID_FORMAT']), false);
  assert.equal(importRowIsImportable(['BUSINESS_TYPE_UNMAPPED']), false);
  assert.equal(importRowIsImportable(['INVALID_EMAIL']), false);
});

test('every problem row needs an include or exclude decision', () => {
  const missing = missingImportReviewRows(
    [{ excel_row: 2 }, { excel_row: 3 }],
    parseImportRowDecisions([{ excel_row: 2, decision: 'include' }]),
  );
  assert.deepEqual(missing, [3]);
  assert.deepEqual(
    missingImportReviewRows(
      [{ excel_row: 2 }, { excel_row: 3 }],
      parseImportRowDecisions([
        { excel_row: 2, decision: 'include' },
        { excel_row: 3, decision: 'exclude' },
      ]),
    ),
    [],
  );
});

test('problem row keeps all codes and match comparison from existing fields', () => {
  const row = buildImportProblemRow(
    {
      excel_row: 4,
      name: 'Dana',
      tax_id: '123456782',
      email: 'a@example.com',
      phone: '0501111111',
      business_type: 'חברה',
      source_values: {
        name: 'Dana',
        tax_id: '123456782',
        email: 'a@example.com',
        phone: '0501111111',
        business_type: 'חברה',
      },
    },
    ['DUPLICATE_IN_ORGANIZATION'],
    [
      {
        kind: 'organization_client',
        name: 'Dana Cohen',
        tax_id: '123456782',
        email: 'old@example.com',
        phone: '0501111111',
        business_type: 'חברה',
      },
    ],
  );
  assert.equal(row.category, 'duplicate');
  assert.equal(row.importable, false);
  assert.equal(row.can_import, false);
  assert.deepEqual(row.blocking_reasons, ['DUPLICATE_IN_ORGANIZATION']);
  assert.equal(row.review_required, true);
  assert.equal(row.field_comparisons.find((item) => item.field === 'name')?.same, false);
  assert.equal(row.field_comparisons.find((item) => item.field === 'phone')?.same, true);
});

test('two file copies stay importable until one is included; then the other is blocked', () => {
  const rows = [
    buildImportProblemRow(
      {
        excel_row: 2,
        name: 'Dana',
        tax_id: '123456782',
        email: '',
        phone: '',
        business_type: '',
        source_values: { name: 'Dana', tax_id: '123456782', email: '', phone: '', business_type: '' },
      },
      ['DUPLICATE_IN_FILE'],
      [],
    ),
    buildImportProblemRow(
      {
        excel_row: 3,
        name: 'Dana Copy',
        tax_id: '123456782',
        email: '',
        phone: '',
        business_type: '',
        source_values: { name: 'Dana Copy', tax_id: '123456782', email: '', phone: '', business_type: '' },
      },
      ['DUPLICATE_IN_FILE'],
      [],
    ),
  ];
  const initial = applyImportReviewDecisions(rows, parseImportRowDecisions([]));
  assert.equal(initial.problem_rows[0].can_import, true);
  assert.equal(initial.problem_rows[1].can_import, true);
  assert.equal(initial.review_ready, false);

  const oneIncluded = applyImportReviewDecisions(
    rows,
    parseImportRowDecisions([{ excel_row: 2, decision: 'include' }]),
  );
  assert.equal(oneIncluded.problem_rows[0].can_import, true);
  assert.equal(oneIncluded.problem_rows[1].can_import, false);
  assert.ok(oneIncluded.problem_rows[1].blocking_reasons.includes('DUPLICATE_IN_FILE'));
  assert.equal(oneIncluded.review_ready, false);

  const switched = applyImportReviewDecisions(
    rows,
    parseImportRowDecisions([
      { excel_row: 2, decision: 'exclude' },
      { excel_row: 3, decision: 'include' },
    ]),
  );
  assert.equal(switched.problem_rows[0].can_import, false);
  assert.equal(switched.problem_rows[1].can_import, true);
  assert.equal(switched.review_ready, true);

  const bothIncluded = applyImportReviewDecisions(
    rows,
    parseImportRowDecisions([
      { excel_row: 2, decision: 'include' },
      { excel_row: 3, decision: 'include' },
    ]),
  );
  assert.equal(bothIncluded.problem_rows[0].can_import, true);
  assert.equal(bothIncluded.problem_rows[1].can_import, false);
  assert.equal(bothIncluded.review_ready, false);
});

test('missing tax ID is a review warning: include creates, exclude skips, two blanks are not duplicates', () => {
  const missing = buildImportProblemRow(
    {
      excel_row: 2,
      name: 'Dana',
      tax_id: '',
      email: '',
      phone: '',
      business_type: '',
      source_values: { name: 'Dana', tax_id: '', email: '', phone: '', business_type: '' },
    },
    ['TAX_ID_MISSING'],
    [],
  );
  assert.equal(missing.can_import, true);
  assert.deepEqual(missing.blocking_reasons, []);
  assert.equal(missing.category, 'error');

  const invalid = buildImportProblemRow(
    {
      excel_row: 3,
      name: 'Dana',
      tax_id: '123456781',
      email: '',
      phone: '',
      business_type: '',
      source_values: { name: 'Dana', tax_id: '123456781', email: '', phone: '', business_type: '' },
    },
    ['TAX_ID_INVALID_FORMAT'],
    [],
  );
  assert.equal(invalid.can_import, false);
  assert.deepEqual(invalid.blocking_reasons, ['TAX_ID_INVALID_FORMAT']);

  const blanks = [
    missing,
    buildImportProblemRow(
      {
        excel_row: 4,
        name: 'Noam',
        tax_id: '',
        email: '',
        phone: '',
        business_type: '',
        source_values: { name: 'Noam', tax_id: '', email: '', phone: '', business_type: '' },
      },
      ['TAX_ID_MISSING'],
      [],
    ),
  ];
  const bothIncluded = applyImportReviewDecisions(
    blanks,
    parseImportRowDecisions([
      { excel_row: 2, decision: 'include' },
      { excel_row: 4, decision: 'include' },
    ]),
  );
  assert.equal(bothIncluded.problem_rows[0].can_import, true);
  assert.equal(bothIncluded.problem_rows[1].can_import, true);
  assert.equal(bothIncluded.review_ready, true);

  const skipped = applyImportReviewDecisions(
    [missing],
    parseImportRowDecisions([{ excel_row: 2, decision: 'exclude' }]),
  );
  assert.equal(skipped.review_ready, true);
});
