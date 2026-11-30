/**
 * /clients Excel import review: clickable counts, decisions stay in the modal, Continue after every row.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  importReviewDecisionsComplete,
  importRowDecisionsPayload,
  visibleImportProblemRows,
} from '../src/pages/client-import-review.pure.ts';

const dir = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(dir, '../src/pages/Clients.tsx'), 'utf8');
const ocean = readFileSync(join(dir, '../src/styles/nx-client-create-deep-ocean-glass.css'), 'utf8');
const en = JSON.parse(readFileSync(join(dir, '../src/i18n/en.json'), 'utf8')) as {
  clients: { import: { excelTitle: string; hint: string; review: Record<string, string>; results: { outcome: Record<string, string> } } };
};
const he = JSON.parse(readFileSync(join(dir, '../src/i18n/he.json'), 'utf8')) as {
  clients: { import: { excelTitle: string; hint: string; review: Record<string, string>; results: { outcome: Record<string, string> } } };
};

test('Excel import title is Excel, not CSV, and the hint is hidden', () => {
  assert.equal(en.clients.import.excelTitle, 'Import Clients from Excel');
  assert.equal(he.clients.import.excelTitle, 'ייבוא לקוחות Excel');
  assert.match(src, /importAccept === '\.xlsx' \? t\('clients\.import\.excelTitle'\)/);
  assert.match(src, /importAccept !== '\.xlsx' && <p className="nx-clients-hint">\{t\('clients\.import\.hint'\)\}/);
  assert.doesNotMatch(src, /ייבוא לקוחות CSV/);
});

test('Clickable preview counts open the Deep Ocean review modal without importing', () => {
  assert.match(src, /openImportReview\('duplicate'\)/);
  assert.match(src, /openImportReview\('error'\)/);
  assert.match(src, /openImportReview\('all'\)/);
  assert.match(src, /data-testid="clients-import-review-dialog"/);
  assert.match(src, /nx-clients-import-review-modal/);
  assert.match(ocean, /nx-clients-import-review-modal/);
  const decide = src.slice(src.indexOf('const decideImportRow'), src.indexOf('const confirmImport'));
  assert.match(decide, /setImportRowDecisions/);
  assert.match(decide, /orgClientsImportReviewCommand\(orgId\)/);
  assert.doesNotMatch(decide, /setShowImportReview\(false\)/);
  assert.doesNotMatch(decide, /orgClientsImportCommand/);
  assert.doesNotMatch(decide, /\.insert\(/);
  assert.match(src, /onClick=\{\(\) => setShowImportReview\(false\)\}/);
  assert.match(src, /data-testid="clients-import-review-continue"/);
  assert.match(src, /disabled=\{!row\.can_import \|\| importReviewRefreshing\}/);
  assert.match(src, /row\.blocking_reasons/);
  assert.doesNotMatch(src, /taxIdDuplicateKey/);
});

test('Continue Import stays disabled until every problem row has a decision, then sends row_decisions', () => {
  assert.match(src, /disabled=\{importLoading \|\| importReviewRefreshing \|\| !importReviewReady\}/);
  assert.match(src, /importPreview\?\.review_ready/);
  assert.match(src, /data-testid="clients-import-review-continue"/);
  assert.match(src, /clients\.import\.review\.continue/);
  const confirm = src.slice(src.indexOf('const confirmImport'), src.indexOf('const requestImport'));
  assert.match(confirm, /row_decisions: importRowDecisionsPayload\(importRowDecisions\)/);
  assert.match(confirm, /orgClientsImportCommand\(orgId\)/);
  assert.doesNotMatch(confirm, /method: 'PATCH'/);
  assert.equal(en.clients.import.review.continue, 'Continue Import');
  assert.equal(he.clients.import.review.continue, 'המשך ייבוא');
  assert.equal(en.clients.import.results.outcome.skipped, 'Skipped by user');
  assert.equal(he.clients.import.results.outcome.skipped, 'דולג לפי בחירת המשתמש');
  const rows = [
    { excel_row: 2, category: 'duplicate', codes: ['DUPLICATE_IN_FILE'] },
    { excel_row: 3, category: 'duplicate', codes: ['DUPLICATE_IN_FILE'] },
  ];
  assert.equal(visibleImportProblemRows(rows, 'duplicate').length, 2);
  assert.equal(importReviewDecisionsComplete(rows, { 2: 'include' }), false);
  assert.equal(importReviewDecisionsComplete(rows, { 2: 'include', 3: 'exclude' }), true);
  assert.deepEqual(importRowDecisionsPayload({ 2: 'include', 3: 'exclude' }), [
    { excel_row: 2, decision: 'include' },
    { excel_row: 3, decision: 'exclude' },
  ]);
});
