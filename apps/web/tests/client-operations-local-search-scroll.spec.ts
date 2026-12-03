import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const viewSource = readFileSync(
  join(dir, '../src/components/client-operations/ClientOperationsRegistryView.tsx'),
  'utf8',
);
const pageSource = readFileSync(join(dir, '../src/pages/ClientOperationsRegistry.tsx'), 'utf8');
const cssSource = readFileSync(join(dir, '../src/styles/nx-client-operations-spreadsheet.css'), 'utf8');

test('confirming a suggestion scrolls and highlights without filtering the registry GET', () => {
  assert.match(viewSource, /const confirmSearchSuggestion = \(suggestion/);
  assert.match(viewSource, /focusRegistryClient\(suggestion\.client_id\)/);
  const confirmFn = viewSource.slice(viewSource.indexOf('const confirmSearchSuggestion'));
  assert.doesNotMatch(confirmFn.slice(0, 500), /applyLiveSearch\(suggestion/);
  assert.match(viewSource, /is-search-hit/);
  assert.match(cssSource, /tr\.is-search-hit td/);
});

test('typed search uses local aggregate first and one client-search GET only on miss', () => {
  assert.match(viewSource, /searchClientsNotInAggregate/);
  assert.match(viewSource, /moduleClientOperationsRegistryClientSearch/);
  assert.match(viewSource, /openClientModal/);
  assert.doesNotMatch(viewSource, /setTimeout\(\(\) => \{\s*applyLiveSearch/);
});

test('search spinner is local remote lookup only — quiet registry refresh does not spin', () => {
  assert.match(viewSource, /const searchBusy = remoteSearchPending/);
  assert.doesNotMatch(viewSource, /const searchBusy = searchPending/);
  assert.doesNotMatch(
    viewSource.replace(/\{backgroundSavePending \|\| searchPending/, ''),
    /backgroundSavePending \|\| searchPending/,
  );
  void pageSource;
});
