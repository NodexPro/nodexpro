/**
 * Client Operations — period cache isolation + FE no dash-from-applicability.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shouldApplyPeriodAggregateResponse } from '../src/lib/client-operations-period-aggregate-cache.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const pageSource = readFileSync(join(dir, '../src/pages/ClientOperationsRegistry.tsx'), 'utf8');
const viewSource = readFileSync(
  join(dir, '../src/components/client-operations/ClientOperationsRegistryView.tsx'),
  'utf8',
);

test('frontend period cache helpers stay deleted', () => {
  const cacheSource = readFileSync(
    join(dir, '../src/lib/client-operations-period-aggregate-cache.pure.ts'),
    'utf8',
  );
  assert.doesNotMatch(cacheSource, /export function putPeriodAggregateCache/);
  assert.doesNotMatch(cacheSource, /export function getPeriodAggregateCache/);
  assert.doesNotMatch(cacheSource, /export function buildClientOperationsRegistryCacheKey/);
  assert.doesNotMatch(pageSource, /putPeriodAggregateCache|periodCacheRef/);
});

test('stale period response cannot paint viewed period', () => {
  assert.equal(
    shouldApplyPeriodAggregateResponse({
      responsePeriodKey: '2026-08',
      viewedPeriodKey: '2026-09',
    }),
    false,
  );
});

test('page does not prefetch adjacent periods', () => {
  assert.doesNotMatch(pageSource, /prefetchPeriods/);
  assert.match(pageSource, /appendClientOperationsWorkspaceQuery\(moduleClientOperationsRegistry\(params\)/);
});

test('FE does not blank configured labels via obligationApplicable', () => {
  assert.doesNotMatch(
    viewSource,
    /if \(applicable === false\)[\s\S]{0,200}nx-co-sheet__na[\s\S]{0,80}—/,
  );
});

test('FE greys inactive VAT/ITA from backend applicable, not month parity or vat_status skip', () => {
  assert.match(viewSource, /reportingCell\.configured === false/);
  assert.match(viewSource, /return reportingCell\.applicable/);
  assert.doesNotMatch(viewSource, /if \(row\.vat_status\) return null/);
  assert.doesNotMatch(viewSource, /month\s*%\s*2/);
});
