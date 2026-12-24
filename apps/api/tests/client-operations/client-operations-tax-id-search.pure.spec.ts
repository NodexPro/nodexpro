/**
 * BUG-021 — תעודת זהות search compare (leading zeros) on the existing registry filter.
 * Compare-only. Does not rewrite stored tax_id, uniqueness, or validation.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyRegistryQueryToRows,
  registryTaxIdMatchesSearchQuery,
  registryTaxIdSearchNeedles,
} from '../../src/domains/client-operations/client-operations-registry-presentation.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const presentationSource = readFileSync(
  join(dir, '../../src/domains/client-operations/client-operations-registry-presentation.pure.ts'),
  'utf8',
);
const searchServiceSource = readFileSync(
  join(dir, '../../src/domains/client-operations/client-operations-registry-client-search.service.ts'),
  'utf8',
);
const clientsServiceSource = readFileSync(
  join(dir, '../../src/domains/clients/clients.service.ts'),
  'utf8',
);

type Row = { client_id: string; client_name: string | null; cells: Record<string, string> };

function row(id: string, name: string, taxId: string): Row {
  return { client_id: id, client_name: name, cells: { client_name: name, tax_id: taxId } };
}

const rows: Row[] = [
  row('c-pad', 'משה כהן', '032000333'),
  row('c-raw', 'Alpha Ltd', '32000333'),
  row('c-other', 'Other Office', '514000001'),
];

const ids = (q: string) => applyRegistryQueryToRows(rows, { q }).map((r) => r.client_id);

test('BUG-021 full tax id matches with and without the stored leading zero', () => {
  assert.deepEqual(ids('032000333'), ['c-pad', 'c-raw']);
  assert.deepEqual(ids('32000333'), ['c-pad', 'c-raw']);
  assert.equal(registryTaxIdMatchesSearchQuery('032000333', '032000333'), true);
  assert.equal(registryTaxIdMatchesSearchQuery('032000333', '32000333'), true);
  assert.equal(registryTaxIdMatchesSearchQuery('32000333', '032000333'), true);
  assert.equal(registryTaxIdMatchesSearchQuery('32000333', '32000333'), true);
});

test('BUG-021 partial tax id matches with and without the leading zero', () => {
  assert.deepEqual(ids('0320'), ['c-pad', 'c-raw']);
  assert.deepEqual(ids('3200'), ['c-pad', 'c-raw']);
  assert.deepEqual(ids('032000'), ['c-pad', 'c-raw']);
  assert.deepEqual(ids('320003'), ['c-pad', 'c-raw']);
  assert.equal(registryTaxIdMatchesSearchQuery('032000333', '032'), true);
  assert.equal(registryTaxIdMatchesSearchQuery('032000333', '320'), true);
  assert.equal(registryTaxIdMatchesSearchQuery('32000333', '0320'), true);
  assert.equal(registryTaxIdMatchesSearchQuery('32000333', '3200'), true);
});

test('BUG-021 name and other identifiers stay on the existing includes path', () => {
  assert.deepEqual(ids('כהן'), ['c-pad']);
  assert.deepEqual(ids('alpha'), ['c-raw']);
  assert.deepEqual(ids('514000001'), ['c-other']);
  assert.deepEqual(ids('5140'), ['c-other']);
  assert.deepEqual(ids('no-such-client'), []);
});

test('BUG-021 search needles expand leading-zero variants without extra queries', () => {
  assert.deepEqual(registryTaxIdSearchNeedles('032000333'), ['032000333', '32000333']);
  assert.deepEqual(registryTaxIdSearchNeedles('32000333'), ['32000333']);
  assert.deepEqual(registryTaxIdSearchNeedles('כהן'), ['כהן']);
  assert.match(searchServiceSource, /taxIdIlikeOrFilter/);
  assert.match(searchServiceSource, /Promise\.all\(\[byName, byTax\]\)/);
  assert.doesNotMatch(searchServiceSource, /for \(const .+ of assignedOnlyIds\)/);
});

test('BUG-021 does not rewrite stored tax_id or uniqueness/validation', () => {
  const before = rows.map((r) => r.cells.tax_id);
  applyRegistryQueryToRows(rows, { q: '32000333' });
  assert.deepEqual(
    rows.map((r) => r.cells.tax_id),
    before,
  );
  assert.doesNotMatch(presentationSource, /cells\.tax_id\s*=/);
  assert.doesNotMatch(searchServiceSource, /\.update\(/);
  assert.match(clientsServiceSource, /unique|tax_id/);
});
