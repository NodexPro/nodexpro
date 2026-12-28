/**
 * Period switch consistency + current-working tab state (presentation contracts).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  canRenderPeriodBoundRows,
  resolveRegistryAggregatePeriodKey,
  shouldApplyPeriodAggregateResponse,
} from '../src/lib/client-operations-period-aggregate-cache.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));

test('0 — INITIAL BOOTSTRAP: null viewed accepts backend selected period', () => {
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
      responsePeriodKey: '2026-08',
      viewedPeriodKey: null,
      allowUnresolvedBootstrap: false,
    }),
    false,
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
  const page = readFileSync(join(dir, '../src/pages/ClientOperationsRegistry.tsx'), 'utf8');
  assert.match(page, /allowUnresolvedBootstrap:\s*!periodKey/);
  assert.match(page, /allowUnresolvedBootstrap/);
  // Commands must not pass bootstrap by default.
  assert.match(page, /applyAggregate\(data/);
  assert.match(page, /applyAggregate\(data, \{ capturedLoadSeq, capturedViewFingerprint \}\)/);
  assert.doesNotMatch(page, /allowUnresolvedBootstrap:\s*true/);
  assert.match(page, /resolveRegistryCommandRequestedPeriod/);
  assert.match(page, /resolveRegistryCommandApplyDecision/);
});

test('1 — cache miss: selected B cannot keep A rows visible (contract)', () => {
  assert.equal(
    canRenderPeriodBoundRows({
      selectedPeriodKey: '2026-09',
      renderedAggregatePeriodKey: '2026-08',
    }),
    false,
  );
  assert.equal(
    canRenderPeriodBoundRows({
      selectedPeriodKey: '2026-09',
      renderedAggregatePeriodKey: null,
    }),
    false,
  );
  const page = readFileSync(join(dir, '../src/pages/ClientOperationsRegistry.tsx'), 'utf8');
  assert.match(page, /canRenderPeriodBoundRows|renderedAggregatePeriodKey|periodContentPending/);
  assert.match(page, /setRows\(\[\]\)/);
  assert.match(page, /setManualRows\(\[\]\)/);
});

test('2 — period switch does not paint another period from FE cache', () => {
  const page = readFileSync(join(dir, '../src/pages/ClientOperationsRegistry.tsx'), 'utf8');
  assert.doesNotMatch(page, /preferCache/);
  assert.doesNotMatch(page, /getPeriodAggregateCache/);
  assert.doesNotMatch(page, /applyAggregate\(cached/);
  assert.match(page, /clearPeriodBoundPresentation\(\)/);
});

test('3 — rapid A→B→C→D: loadSeq drops superseded GETs', () => {
  const page = readFileSync(join(dir, '../src/pages/ClientOperationsRegistry.tsx'), 'utf8');
  assert.match(page, /seq !== loadSeqRef\.current/);
  assert.match(page, /loadAbortRef\.current\?\.abort/);
});

test('4 — late A GET cannot paint B', () => {
  assert.equal(
    shouldApplyPeriodAggregateResponse({
      responsePeriodKey: '2026-08',
      viewedPeriodKey: '2026-09',
    }),
    false,
  );
});

test('5 — missing response period cannot paint', () => {
  assert.equal(
    shouldApplyPeriodAggregateResponse({
      responsePeriodKey: null,
      viewedPeriodKey: '2026-09',
    }),
    false,
  );
  assert.equal(
    shouldApplyPeriodAggregateResponse({
      responsePeriodKey: '',
      viewedPeriodKey: '2026-09',
    }),
    false,
  );
});

test('6 — matching period may paint', () => {
  assert.equal(
    shouldApplyPeriodAggregateResponse({
      responsePeriodKey: '2026-11',
      viewedPeriodKey: '2026-11',
    }),
    true,
  );
});

test('7 — command aggregate missing period cannot paint (source contract)', () => {
  const page = readFileSync(join(dir, '../src/pages/ClientOperationsRegistry.tsx'), 'utf8');
  assert.match(page, /shouldApplyRegistryViewAggregate/);
  assert.match(page, /resolveRegistryAggregatePeriodKey/);
  // Guard must reject before setRows when period missing (no truthy-only short-circuit).
  assert.doesNotMatch(
    page,
    /if\s*\(\s*responsePeriod\s*&&\s*viewed\s*&&\s*!shouldApplyRegistryViewAggregate/,
  );
});

test('8 — frontend period cache helpers stay deleted', () => {
  const cache = readFileSync(
    join(dir, '../src/lib/client-operations-period-aggregate-cache.pure.ts'),
    'utf8',
  );
  assert.doesNotMatch(cache, /export function shouldCachePrefetchAggregate/);
  assert.doesNotMatch(cache, /export function putPeriodAggregateCache/);
  assert.doesNotMatch(cache, /export function getPeriodAggregateCache/);
});

test('9 — registry page does not keep a period aggregate cache', () => {
  const page = readFileSync(join(dir, '../src/pages/ClientOperationsRegistry.tsx'), 'utf8');
  assert.doesNotMatch(page, /putPeriodAggregateCache|periodCacheRef/);
  assert.doesNotMatch(page, /shouldCachePrefetchAggregate/);
});

test('10 — resolveRegistryAggregatePeriodKey prefers period.selected then query', () => {
  assert.equal(
    resolveRegistryAggregatePeriodKey({
      period: { selected_period_key: '2026-08' },
      query: { operational_period_key: '2026-09' },
    }),
    '2026-08',
  );
  assert.equal(
    resolveRegistryAggregatePeriodKey({
      period: null,
      query: { operational_period_key: '2026-09' },
    }),
    '2026-09',
  );
  assert.equal(resolveRegistryAggregatePeriodKey({}), null);
});

test('11 — selected vs current-working tab states are independent', () => {
  const tabs = readFileSync(
    join(dir, '../src/components/client-operations/ClientOperationsPeriodSheetTabs.tsx'),
    'utf8',
  );
  assert.match(tabs, /is-current-working-period/);
  assert.match(tabs, /is-active/);
  assert.match(tabs, /defaultPeriodKey/);
  assert.match(tabs, /selectedPeriodKey/);
  assert.doesNotMatch(tabs, /businessMonthKey|getMonth\(\)/);
  // Both classes can coexist independently (selected 11, current 08).
  assert.match(tabs, /key === defaultPeriodKey|key === selectedPeriodKey/);
});

test('12 — no adjacent-period prefetch', () => {
  const page = readFileSync(join(dir, '../src/pages/ClientOperationsRegistry.tsx'), 'utf8');
  assert.doesNotMatch(page, /prefetchPeriods/);
  assert.doesNotMatch(page, /shouldCachePrefetchAggregate/);
  assert.match(page, /viewedPeriodKeyRef\.current/);
});

test('13 — period switch uses backend sheet_kind immediately and does not wait for historical flush', () => {
  const page = readFileSync(join(dir, '../src/pages/ClientOperationsRegistry.tsx'), 'utf8');
  const view = readFileSync(
    join(dir, '../src/components/client-operations/ClientOperationsRegistryView.tsx'),
    'utf8',
  );
  assert.match(page, /available_period_sheets\?\.find/);
  assert.match(page, /chromeSheetKind === 'working'/);
  assert.match(page, /quiet:\s*true/);
  assert.match(page, /backgroundSaveCount/);
  assert.match(view, /if \(historicalFlush\) void historicalFlush/);
  assert.doesNotMatch(view, /\.finally\(\(\) => onPeriodChange/);
  assert.match(view, /backgroundSavePending/);
  assert.doesNotMatch(view, /ClientOperationsPeriodSheetTabs[\s\S]*disabled=\{loading\}/);
  assert.doesNotMatch(view, /ClientOperationsHistoricalSheetGrid[\s\S]*disabled=\{loading \|\| periodContentPending\}/);
});

test('14 — selected non-current period uses gold frame; current working keeps teal glow', () => {
  const css = readFileSync(join(dir, '../src/styles/nx-client-operations-spreadsheet.css'), 'utf8');
  assert.match(css, /#E9D58A/);
  assert.match(
    css,
    /\.nx-co-sheet__period-tab\.is-active:not\(\.is-current-working-period\) \{[\s\S]*outline:\s*1px solid #E9D58A/,
  );
  assert.match(
    css,
    /\.nx-co-sheet__period-tab\.is-current-working-period \{[\s\S]*0 0 16px rgba\(19, 191, 208, 0\.38\)/,
  );
  const loadingCanvas = css.match(
    /\.nx-co-sheet__workspace\.is-loading \.nx-co-sheet__canvas \{[^}]+\}/,
  );
  const pendingCanvas = css.match(
    /\.nx-co-sheet__workspace\.is-period-pending \.nx-co-sheet__canvas \{[^}]+\}/,
  );
  assert.ok(loadingCanvas);
  assert.ok(pendingCanvas);
  assert.doesNotMatch(loadingCanvas[0], /pointer-events:\s*none/);
  assert.doesNotMatch(pendingCanvas[0], /pointer-events:\s*none/);
});

test('period switch clears KPI/previous-period dashboard and does not render them while pending', () => {
  const page = readFileSync(join(dir, '../src/pages/ClientOperationsRegistry.tsx'), 'utf8');
  const view = readFileSync(
    join(dir, '../src/components/client-operations/ClientOperationsRegistryView.tsx'),
    'utf8',
  );
  assert.match(page, /setReportingDashboard\(null\)/);
  assert.match(page, /queryRef\.current/);
  assert.match(page, /capturedLoadSeq/);
  assert.match(view, /if \(periodContentPending\) return null;/);
});

test('P0 — off-period cell save does not paint or cache another period as truth', () => {
  const view = readFileSync(
    join(dir, '../src/components/client-operations/ClientOperationsRegistryView.tsx'),
    'utf8',
  );
  assert.match(view, /shouldApplyCellSaveAggregate/);
  assert.match(view, /Off-period command completion is not applied/);
  assert.doesNotMatch(view, /Off-period completion: cache under response period only/);
  const page = readFileSync(join(dir, '../src/pages/ClientOperationsRegistry.tsx'), 'utf8');
  assert.doesNotMatch(page, /putPeriodAggregateCache/);
  assert.doesNotMatch(page, /preferCache/);
});
