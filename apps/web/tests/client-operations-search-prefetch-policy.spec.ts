/**
 * Client Operations — search UX.
 * Adjacent-period prefetch and period aggregate cache are forbidden.
 * Typing updates suggestions only; a confirmed query drives the pending indicator.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasActiveClientOperationsBusinessFilters } from '../src/lib/client-operations-period-aggregate-cache.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const pageSource = readFileSync(join(dir, '../src/pages/ClientOperationsRegistry.tsx'), 'utf8');
const viewSource = readFileSync(
  join(dir, '../src/components/client-operations/ClientOperationsRegistryView.tsx'),
  'utf8',
);
const fieldSource = readFileSync(
  join(dir, '../src/components/client-operations/ClientOperationsRegistrySearchField.tsx'),
  'utf8',
);

test('page does not prefetch or cache period aggregates', () => {
  assert.doesNotMatch(pageSource, /prefetchPeriods/);
  assert.doesNotMatch(pageSource, /putPeriodAggregateCache/);
  assert.doesNotMatch(pageSource, /getPeriodAggregateCache/);
  assert.doesNotMatch(pageSource, /preferCache/);
  assert.doesNotMatch(pageSource, /periodCacheRef/);
  assert.doesNotMatch(pageSource, /toCacheQuery/);
  assert.match(pageSource, /appendClientOperationsWorkspaceQuery\(moduleClientOperationsRegistry\(params\)/);
  assert.match(pageSource, /workspace_scope/);
});

test('q is not treated as a business filter', () => {
  assert.equal(hasActiveClientOperationsBusinessFilters({ q: 'x' }), false);
});

test('page: period / load guards untouched', () => {
  assert.match(pageSource, /const \[renderedAggregatePeriodKey, setRenderedAggregatePeriodKey\] = useState<string \| null>\(null\)/);
  assert.match(pageSource, /const seq = \+\+loadSeqRef\.current/);
  assert.match(pageSource, /loadAbortRef\.current\?\.abort\(\)/);
  assert.match(pageSource, /new AbortController\(\)/);
  assert.match(pageSource, /allowUnresolvedBootstrap: !periodKey/);
  assert.match(pageSource, /clearPeriodBoundPresentation\(\)/);
  assert.match(pageSource, /shouldApplyPeriodAggregateResponse\(\{/);
});

test('search pending follows a confirmed query, not each keystroke', () => {
  assert.match(fieldSource, /t\('clientOperations\.searching'\)/);
  assert.doesNotMatch(viewSource, /setTimeout\(\(\) => \{\s*applyLiveSearch/);
  assert.match(fieldSource, /const searchBusy = remoteSearchPending;/);
  assert.match(pageSource, /if \(\(next\.q \?\? null\) !== \(query\.q \?\? null\)\) setQueryRefreshPending\(true\);/);
  assert.match(pageSource, /searchPending=\{queryRefreshPending\}/);
});
