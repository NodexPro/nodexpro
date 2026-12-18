import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(dir, rel), 'utf8');

test('Accounting Base journal pages from backend table.page and does not sum the visible page', () => {
  const page = read('../src/pages/AccountingEntriesWorkspacePage.tsx');
  const routes = read('../src/App.tsx');
  const api = read('../src/api/endpoints.ts');
  assert.match(api, /entriesWorkspace: '\/accounting-base\/aggregates\/entries-workspace'/);
  assert.match(routes, /path="accounting-base"/);
  assert.match(page, /table\.page/);
  assert.match(page, /page\.has_more/);
  assert.match(page, /page\.offset \+ page\.limit/);
  assert.match(page, /financial_totals/);
  assert.match(page, /key=\{`\$\{row\.direction\}:\$\{row\.currency\}`\}/);
  assert.doesNotMatch(page, /reduce\(\s*\(.*amount/);
  assert.doesNotMatch(page, /rows\.reduce/);
});
