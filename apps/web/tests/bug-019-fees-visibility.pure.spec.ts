/**
 * BUG-019 — hide invoice/renewal-only fields via aggregate visibility.
 * Does not change fees math, RPC, Dashboard expects, or save merge.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(dir, rel), 'utf8');

const feesSrc = read('../src/components/ClientFeesTab.tsx');
const feesCss = read('../src/styles/nx-fees-tab.css');
const feesSvc = read('../../api/src/domains/client-operations/client-fees-tab.service.ts');

test('BUG-019 hides renewal, billing day, and auto-renewal in the fees aggregate', () => {
  assert.match(feesSvc, /show_renew_section:\s*false/);
  assert.doesNotMatch(feesSvc, /show_renew_section:\s*hasAgreement/);
  assert.match(feesSvc, /status_chip:\s*null/);
  assert.match(feesSvc, /key: 'auto_renewal'[\s\S]*?visible:\s*false[\s\S]*?editable:\s*false/);
  assert.match(feesSvc, /key: 'billing_day_range'[\s\S]*?visible:\s*false[\s\S]*?editable:\s*false/);
  assert.match(feesSvc, /key: 'reminder_days_before'[\s\S]*?visible:\s*false[\s\S]*?editable:\s*false/);
  assert.match(feesSvc, /apply_client_fee_agreement_write/);
});

test('BUG-019 UI follows visibility and does not send hidden agreement fields', () => {
  assert.match(feesSrc, /if \(!f\.editable \|\| !f\.visible\) continue/);
  assert.match(feesSrc, /v\.show_renew_section \?/);
  assert.match(feesSrc, /id="fees-modal-renewal"/);
  assert.doesNotMatch(feesSrc, /chip=\{\s*feesTab\.agreement_summary\.status_chip/);
  assert.match(feesSrc, /nx-fees-field-inline-radio/);
  assert.match(feesSrc, /nx-fees-field-date/);
  assert.match(feesSrc, /String\(h\)\.trim\(\) \?/);
});

test('BUG-019 keeps table-cell layout on the delete column and widens שירות', () => {
  assert.doesNotMatch(feesCss, /\.nx-fees-td-actions \{\s*display:\s*flex/);
  assert.match(feesCss, /\.nx-fees-td-actions \{\s*text-align:\s*center/);
  assert.match(feesCss, /\.nx-fees-col-service \{\s*width:\s*24%/);
  assert.match(feesCss, /\.nx-fees-field-date \.nx-fees-inp \{\s*width:\s*auto/);
  assert.match(feesCss, /\.nx-fees-field-inline-radio \{/);
  assert.match(feesSrc, /update_fee_agreement/);
  assert.doesNotMatch(feesSrc, /method:\s*'PATCH'/);
});
