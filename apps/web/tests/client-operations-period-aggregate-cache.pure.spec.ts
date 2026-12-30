import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  canRenderPeriodBoundRows,
  clientOperationsRegistryViewFingerprint,
  shouldApplyPeriodAggregateResponse,
  shouldApplyRegistryViewAggregate,
} from '../src/lib/client-operations-period-aggregate-cache.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const cacheSource = readFileSync(
  join(dir, '../src/lib/client-operations-period-aggregate-cache.pure.ts'),
  'utf8',
);

test('frontend period cache helpers are removed', () => {
  assert.doesNotMatch(cacheSource, /export function putPeriodAggregateCache/);
  assert.doesNotMatch(cacheSource, /export function getPeriodAggregateCache/);
  assert.doesNotMatch(cacheSource, /export function shouldPrefetchAdjacentPeriods/);
  assert.doesNotMatch(cacheSource, /export function selectPeriodPrefetchKeys/);
  assert.doesNotMatch(cacheSource, /export function shouldCachePrefetchAggregate/);
  assert.doesNotMatch(cacheSource, /export function buildClientOperationsRegistryCacheKey/);
  assert.match(cacheSource, /Business data is never cached on the frontend/);
});

test('stale period aggregate cannot paint viewed period', () => {
  assert.equal(
    shouldApplyPeriodAggregateResponse({
      responsePeriodKey: '2026-09',
      viewedPeriodKey: '2026-10',
    }),
    false,
  );
  assert.equal(
    shouldApplyPeriodAggregateResponse({
      responsePeriodKey: '2026-10',
      viewedPeriodKey: '2026-10',
    }),
    true,
  );
});

test('INITIAL BOOTSTRAP: null viewed + explicit response period may paint only with flag', () => {
  assert.equal(
    shouldApplyPeriodAggregateResponse({
      responsePeriodKey: '2026-08',
      viewedPeriodKey: null,
    }),
    false,
  );
  assert.equal(
    shouldApplyPeriodAggregateResponse({
      responsePeriodKey: '2026-08',
      viewedPeriodKey: null,
      allowUnresolvedBootstrap: true,
    }),
    true,
  );
  assert.equal(
    shouldApplyPeriodAggregateResponse({
      responsePeriodKey: null,
      viewedPeriodKey: null,
      allowUnresolvedBootstrap: true,
    }),
    false,
  );
  assert.equal(
    canRenderPeriodBoundRows({
      selectedPeriodKey: '2026-08',
      renderedAggregatePeriodKey: '2026-08',
    }),
    true,
  );
});

test('bootstrap flag does not weaken explicit mismatch', () => {
  assert.equal(
    shouldApplyPeriodAggregateResponse({
      responsePeriodKey: '2026-08',
      viewedPeriodKey: '2026-09',
      allowUnresolvedBootstrap: true,
    }),
    false,
  );
});

test('period-bound rows require selected === rendered aggregate period', () => {
  assert.equal(
    canRenderPeriodBoundRows({
      selectedPeriodKey: '2026-11',
      renderedAggregatePeriodKey: '2026-11',
    }),
    true,
  );
  assert.equal(
    canRenderPeriodBoundRows({
      selectedPeriodKey: '2026-11',
      renderedAggregatePeriodKey: '2026-08',
    }),
    false,
  );
});

test('same-period stale command/GET cannot paint a newer view generation or fingerprint', () => {
  assert.equal(
    shouldApplyRegistryViewAggregate({
      responsePeriodKey: '2026-12',
      viewedPeriodKey: '2026-12',
      capturedLoadSeq: 4,
      currentLoadSeq: 5,
    }),
    false,
  );
  assert.equal(
    shouldApplyRegistryViewAggregate({
      responsePeriodKey: '2026-12',
      viewedPeriodKey: '2026-12',
      capturedLoadSeq: 5,
      currentLoadSeq: 5,
    }),
    true,
  );
  const payroll = clientOperationsRegistryViewFingerprint({
    operational_period_key: '2026-12',
    filter_payroll: 'yes',
  });
  const all = clientOperationsRegistryViewFingerprint({
    operational_period_key: '2026-12',
    filter_payroll: null,
  });
  assert.notEqual(payroll, all);
  const year2025 = clientOperationsRegistryViewFingerprint({
    operational_period_key: '2026-12',
    annual_kpi_tax_year: 2025,
  });
  const year2026 = clientOperationsRegistryViewFingerprint({
    operational_period_key: '2026-12',
    annual_kpi_tax_year: 2026,
  });
  assert.notEqual(year2025, year2026);
  assert.equal(
    shouldApplyRegistryViewAggregate({
      responsePeriodKey: '2026-12',
      viewedPeriodKey: '2026-12',
      capturedViewFingerprint: payroll,
      viewedViewFingerprint: all,
    }),
    false,
  );
  assert.equal(
    shouldApplyRegistryViewAggregate({
      responsePeriodKey: '2026-11',
      viewedPeriodKey: '2026-12',
      capturedLoadSeq: 9,
      currentLoadSeq: 9,
    }),
    false,
  );
});
