/**
 * /clients Excel import: compact backend-owned review, auto-skip duplicates, working ✓.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  decisionsFromPreview,
  importFailedResultCount,
  importRowDecisionsPayload,
  importSkippedResultCount,
} from '../src/pages/client-import-review.pure.ts';

const dir = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(dir, '../src/pages/Clients.tsx'), 'utf8');
const en = JSON.parse(readFileSync(join(dir, '../src/i18n/en.json'), 'utf8')) as {
  clients: { import: { existingSkipped: string; review: Record<string, string> } };
};
const he = JSON.parse(readFileSync(join(dir, '../src/i18n/he.json'), 'utf8')) as {
  clients: { import: { existingSkipped: string; review: Record<string, string> } };
};

test('Excel import title is Excel, not CSV, and the hint is hidden', () => {
  assert.match(src, /importAccept === '\.xlsx' \? t\('clients\.import\.excelTitle'\)/);
  assert.match(src, /importAccept !== '\.xlsx' && <p className="nx-clients-hint">\{t\('clients\.import\.hint'\)\}/);
  assert.doesNotMatch(src, /ייבוא לקוחות CSV/);
});

test('Duplicates are a summary line, not a second modal of every existing client', () => {
  assert.match(src, /clients-import-summary/);
  assert.match(src, /clients\.import\.existingSkipped/);
  assert.match(src, /clients-import-existing-skipped/);
  assert.doesNotMatch(src, /openImportReview\('duplicate'\)/);
  assert.doesNotMatch(src, /data-testid="clients-import-review-dialog"/);
  assert.doesNotMatch(src, /showImportReview/);
  assert.equal(he.clients.import.existingSkipped, '{{count}} לקוחות קיימים — דולגו אוטומטית');
  assert.equal(en.clients.import.existingSkipped, '{{count}} existing clients — skipped automatically');
});

test('✓ sends review_client_import and renders the refreshed aggregate', () => {
  const decide = src.slice(src.indexOf('const decideImportRow'), src.indexOf('const confirmImport'));
  assert.match(decide, /orgClientsImportReviewCommand\(orgId\)/);
  assert.match(decide, /setImportPreview\(preview\)/);
  assert.match(decide, /decisionsFromPreview\(preview\.row_decisions\)/);
  assert.doesNotMatch(decide, /orgClientsImportCommand/);
  assert.doesNotMatch(decide, /\.insert\(/);
  assert.match(src, /data-testid=\{`clients-import-include-\$\{row\.excel_row\}`\}/);
  assert.match(src, /disabled=\{!row\.can_import \|\| importReviewRefreshing\}/);
  assert.match(src, /clients\.import\.review\.confirmedWithoutTaxId/);
  assert.equal(he.clients.import.review.confirmedWithoutTaxId, 'יובא ללא מספר זהות');
});

test('Import is enabled from the compact screen when the backend says review_ready', () => {
  assert.match(src, /data-testid="clients-import-confirm"/);
  assert.match(src, /!importReviewReady/);
  assert.match(src, /if \(!importPreview\?\.review_ready\) return/);
  const confirm = src.slice(src.indexOf('const confirmImport'), src.indexOf('const requestImport'));
  assert.match(confirm, /importRequestBody\(importColumnMap\)/);
  assert.match(confirm, /orgClientsImportCommand\(orgId\)/);
  assert.doesNotMatch(confirm, /method: 'PATCH'/);
});

test('Closing the import panel clears decisions; preview restores them from the aggregate', () => {
  const close = src.slice(src.indexOf('const closeImportPanel'), src.indexOf('const openImportPanel'));
  assert.match(close, /setImportRowDecisions\(\{\}\)/);
  assert.match(close, /setImportPreview\(null\)/);
  assert.match(src, /decisionsFromPreview\(preview\.row_decisions\)/);
  assert.deepEqual(decisionsFromPreview([{ excel_row: 2, decision: 'include' }]), { 2: 'include' });
  assert.deepEqual(importRowDecisionsPayload({ 2: 'include', 3: 'exclude' }), [
    { excel_row: 2, decision: 'include' },
    { excel_row: 3, decision: 'exclude' },
  ]);
});

test('Result counts fold unchanged + skipped and rejected + failed', () => {
  assert.equal(importSkippedResultCount({ unchanged_count: 84, skipped_count: 1 }), 85);
  assert.equal(importFailedResultCount({ rejected_count: 2, failed_count: 1 }), 3);
});
