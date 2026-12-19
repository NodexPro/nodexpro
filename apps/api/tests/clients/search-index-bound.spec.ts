import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const search = readFileSync(join(dir, '../../src/domains/clients/search-index.service.ts'), 'utf8');

test('searchClients does not prefetch every office client id', () => {
  const fn = search.slice(
    search.indexOf('export async function searchClients'),
    search.indexOf('export async function searchClientsWithData'),
  );
  assert.match(fn, /\.limit\(50\)/);
  assert.match(fn, /\.in\('id', hits\)/);
  assert.doesNotMatch(fn, /\.eq\('is_archived', false\);\s*const ids = \(clientIds/);
});
