/**
 * Import review: org/file duplicates auto-skip; only real problems need a decision.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyImportReviewDecisions,
  buildImportProblemRow,
  classifyClientImportRow,
  importRowIsImportable,
  missingImportReviewRows,
  parseImportRowDecisions,
} from '../../src/domains/clients/client-import-review.pure.js';
import { fileDuplicateTaxIdIndices, validateImportRow } from '../../src/domains/clients/client-import-mapping.pure.js';

const missingTaxIdRow = (excel_row: number, name: string) =>
  buildImportProblemRow(
    {
      excel_row,
      name,
      tax_id: '',
      email: '',
      phone: '',
      business_type: '',
      source_values: { name, tax_id: '', email: '', phone: '', business_type: '' },
    },
    ['TAX_ID_MISSING'],
  );

test('org duplicates auto-skip; empty tax_id and name matches are not duplicates', () => {
  assert.equal(
    classifyClientImportRow({ issues: [], hasTaxId: true, orgDuplicate: true, fileDuplicate: false }).kind,
    'org_duplicate',
  );
  assert.equal(
    classifyClientImportRow({ issues: ['TAX_ID_MISSING'], hasTaxId: false, orgDuplicate: true, fileDuplicate: true }).kind,
    'problem',
  );
  assert.equal(
    classifyClientImportRow({ issues: [], hasTaxId: true, orgDuplicate: false, fileDuplicate: true }).kind,
    'file_duplicate',
  );
  assert.equal(
    classifyClientImportRow({ issues: [], hasTaxId: true, orgDuplicate: false, fileDuplicate: false }).kind,
    'new',
  );
});

test('second file copy of a tax ID is a file duplicate; first copy stays new', () => {
  const rows = [
    { name: 'Dana', tax_id: '123456782' },
    { name: 'Dana Copy', tax_id: '123456782' },
  ];
  const later = fileDuplicateTaxIdIndices(rows);
  assert.equal(later.has(0), false);
  assert.equal(later.has(1), true);
});

test('missing name cannot be included; missing tax ID can', () => {
  assert.equal(importRowIsImportable(['NAME_MISSING']), false);
  assert.equal(importRowIsImportable(['TAX_ID_MISSING']), true);
  assert.equal(importRowIsImportable(['TAX_ID_INVALID_FORMAT']), false);
  assert.equal(importRowIsImportable(['BUSINESS_TYPE_UNMAPPED']), false);
  assert.equal(importRowIsImportable(['INVALID_EMAIL']), false);
});

test('✓ include on missing tax ID confirms the row and drops it from pending problems', () => {
  const missing = missingTaxIdRow(2, 'Dana');
  assert.equal(missing.can_import, true);
  assert.equal(missing.review_required, true);

  const confirmed = applyImportReviewDecisions(
    [missing],
    parseImportRowDecisions([{ excel_row: 2, decision: 'include' }]),
  );
  assert.equal(confirmed.review_ready, true);
  assert.equal(confirmed.pending_problem_rows.length, 0);
  assert.equal(confirmed.confirmed_count, 1);
  assert.equal(confirmed.problem_rows[0].review_status, 'confirmed');
  assert.equal(confirmed.problem_rows[0].decision, 'include');
});

test('two clients without tax ID are not duplicates and can both be included', () => {
  const both = applyImportReviewDecisions(
    [missingTaxIdRow(2, 'Dana'), missingTaxIdRow(4, 'Noam')],
    parseImportRowDecisions([
      { excel_row: 2, decision: 'include' },
      { excel_row: 4, decision: 'include' },
    ]),
  );
  assert.equal(both.pending_problem_rows.length, 0);
  assert.equal(both.confirmed_count, 2);
  assert.equal(both.review_ready, true);
  assert.equal(validateImportRow({ name: 'Dana', tax_id: '' }).includes('TAX_ID_MISSING'), true);
  assert.equal(validateImportRow({ name: 'Noam', tax_id: '' }).includes('TAX_ID_MISSING'), true);
});

test('invalid tax ID stays blocked until excluded; missing name cannot create an empty client', () => {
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
  );
  assert.equal(invalid.can_import, false);
  const includedInvalid = applyImportReviewDecisions(
    [invalid],
    parseImportRowDecisions([{ excel_row: 3, decision: 'include' }]),
  );
  assert.equal(includedInvalid.review_ready, false);
  assert.equal(includedInvalid.pending_problem_rows.length, 1);

  const skippedInvalid = applyImportReviewDecisions(
    [invalid],
    parseImportRowDecisions([{ excel_row: 3, decision: 'exclude' }]),
  );
  assert.equal(skippedInvalid.review_ready, true);

  const unnamed = buildImportProblemRow(
    {
      excel_row: 5,
      name: '',
      tax_id: '123456782',
      email: '',
      phone: '',
      business_type: '',
      source_values: { name: '', tax_id: '123456782', email: '', phone: '', business_type: '' },
    },
    ['NAME_MISSING'],
  );
  assert.equal(unnamed.can_import, false);
  const includedUnnamed = applyImportReviewDecisions(
    [unnamed],
    parseImportRowDecisions([{ excel_row: 5, decision: 'include' }]),
  );
  assert.equal(includedUnnamed.review_ready, false);
});

test('100 existing clients produce zero pending problem rows', () => {
  const kinds = Array.from({ length: 100 }, () =>
    classifyClientImportRow({ issues: [], hasTaxId: true, orgDuplicate: true, fileDuplicate: false }).kind,
  );
  assert.equal(kinds.every((kind) => kind === 'org_duplicate'), true);
  const reviewed = applyImportReviewDecisions([], parseImportRowDecisions([]));
  assert.equal(reviewed.pending_problem_rows.length, 0);
  assert.equal(reviewed.review_ready, true);
});

test('84 org duplicates plus 16 new leaves zero review rows', () => {
  const rows = [
    ...Array.from({ length: 84 }, () =>
      classifyClientImportRow({ issues: [], hasTaxId: true, orgDuplicate: true, fileDuplicate: false }),
    ),
    ...Array.from({ length: 16 }, () =>
      classifyClientImportRow({ issues: [], hasTaxId: true, orgDuplicate: false, fileDuplicate: false }),
    ),
  ];
  assert.equal(rows.filter((row) => row.kind === 'org_duplicate').length, 84);
  assert.equal(rows.filter((row) => row.kind === 'new').length, 16);
  assert.equal(rows.filter((row) => row.kind === 'problem').length, 0);
});

test('pending review rows still require include or exclude', () => {
  const missing = missingImportReviewRows(
    [{ excel_row: 2 }, { excel_row: 3 }],
    parseImportRowDecisions([{ excel_row: 2, decision: 'include' }]),
  );
  assert.deepEqual(missing, [3]);
});
