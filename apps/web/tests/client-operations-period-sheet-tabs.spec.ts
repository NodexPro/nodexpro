/**
 * Client Operations Phase 2 — month tabs / period label presentation (pure + source contracts).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildClientOperationsOperationalPeriodKey,
  formatClientOperationsOperationalPeriodTabLabel,
  isClientOperationsOperationalPeriodKey,
  parseClientOperationsOperationalPeriodKey,
} from '../src/lib/client-operations-operational-period-label.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));

test('period tab label is presentation-only MM.YY', () => {
  assert.equal(formatClientOperationsOperationalPeriodTabLabel('2026-09'), '09.26');
  assert.equal(formatClientOperationsOperationalPeriodTabLabel('2027-01'), '01.27');
  assert.equal(buildClientOperationsOperationalPeriodKey(8, 2026), '2026-08');
  assert.equal(isClientOperationsOperationalPeriodKey('2026-08'), true);
  assert.equal(isClientOperationsOperationalPeriodKey('08.26'), false);
  assert.deepEqual(parseClientOperationsOperationalPeriodKey('2026-08'), { year: 2026, month: 8 });
});

test('page default/available periods and period switch come from backend aggregate', () => {
  const page = readFileSync(join(dir, '../src/pages/ClientOperationsRegistry.tsx'), 'utf8');
  assert.match(page, /period\.selected_period_key|data\.period\?\.selected_period_key/);
  assert.match(page, /available_periods/);
  assert.match(page, /default_period_key/);
  assert.match(page, /onPeriodChange/);
  assert.match(page, /operational_period_key/);
  assert.match(page, /loadSeqRef/);
  assert.match(page, /AbortController/);
  assert.doesNotMatch(page, /for\s*\(.*month.*12/);
  assert.doesNotMatch(page, /new Date\(\)\.getMonth/);
});

test('search/sort preserve selected operational_period_key', () => {
  const page = readFileSync(join(dir, '../src/pages/ClientOperationsRegistry.tsx'), 'utf8');
  assert.match(page, /operational_period_key:\s*query\.operational_period_key/);
});

test('commands include selected period query; material command is period-scoped', () => {
  const page = readFileSync(join(dir, '../src/pages/ClientOperationsRegistry.tsx'), 'utf8');
  const view = readFileSync(
    join(dir, '../src/components/client-operations/ClientOperationsRegistryView.tsx'),
    'utf8',
  );
  assert.match(page, /\{\s*\.\.\.body,\s*query:\s*\{/);
  assert.match(page, /operational_period_key:/);
  assert.match(view, /set_material_brought/);
  assert.match(view, /operational_period_key:\s*query\?\.operational_period_key/);
});

test('mobile reporting-period dropdown reuses available_periods and onSelectPeriod', () => {
  const tabs = readFileSync(
    join(dir, '../src/components/client-operations/ClientOperationsPeriodSheetTabs.tsx'),
    'utf8',
  );
  const css = readFileSync(
    join(dir, '../src/styles/nx-client-operations-spreadsheet.css'),
    'utf8',
  );
  const desktopCss = css.slice(0, css.indexOf('/* Mobile workspace:'));
  const mobileCss = css.slice(css.indexOf('@media (max-width: 768px)'));
  assert.match(tabs, /clientOperations\.periods\.reportingPeriod/);
  assert.match(tabs, /data-testid="client-operations-reporting-period-select"/);
  assert.match(tabs, /onChange=\{[\s\S]*?onSelectPeriod\(next\)/);
  assert.match(tabs, /tabs\.map\(\(key\) =>/);
  assert.match(tabs, /formatClientOperationsOperationalPeriodTabLabel\(key\)/);
  assert.doesNotMatch(tabs, /new Date\(\)|getMonth\(\)|businessMonthKey/);
  assert.match(desktopCss, /\.nx-co-sheet__reporting-period,\s*\.nx-co-sheet__mobile-previous\s*\{[^}]*display:\s*none/s);
  assert.match(mobileCss, /\.nx-co-sheet__period-tabs-scroll[\s\S]*?display:\s*none\s*!important/);
  assert.doesNotMatch(desktopCss, /\.nx-co-sheet__period-tabs-scroll[\s\S]{0,80}display:\s*none\s*!important/);
});

test('month tabs render backend available_periods; + opens period without cloning table', () => {
  const tabs = readFileSync(
    join(dir, '../src/components/client-operations/ClientOperationsPeriodSheetTabs.tsx'),
    'utf8',
  );
  const view = readFileSync(
    join(dir, '../src/components/client-operations/ClientOperationsRegistryView.tsx'),
    'utf8',
  );
  assert.match(tabs, /availablePeriods/);
  assert.match(tabs, /onSelectPeriod/);
  assert.match(tabs, /clientOperations\.periods\.open/);
  assert.match(view, /ClientOperationsPeriodSheetTabs/);
  assert.match(view, /fullscreenOpen/);
  assert.ok((view.match(/ClientOperationsPeriodSheetTabs/g) || []).length >= 2);
  assert.doesNotMatch(tabs, /cloneTable|duplicateTable|createTable/);
});

test('NOT APPLICABLE material is visually distinct from unchecked', () => {
  const view = readFileSync(
    join(dir, '../src/components/client-operations/ClientOperationsRegistryView.tsx'),
    'utf8',
  );
  assert.match(view, /nx-co-sheet__material-slot is-na/);
  assert.match(view, /stream\.cell\?\.configured \?\? stream\.cell\?\.applicable/);
  assert.match(view, /is-inactive/);
  assert.match(view, /clientOperations\.configuredNoReportThisMonth/);
  assert.match(view, /obligationApplicable/);
});

test('no FE applicability / VAT frequency / legal-date math', () => {
  const view = readFileSync(
    join(dir, '../src/components/client-operations/ClientOperationsRegistryView.tsx'),
    'utf8',
  );
  const page = readFileSync(join(dir, '../src/pages/ClientOperationsRegistry.tsx'), 'utf8');
  const tabs = readFileSync(
    join(dir, '../src/components/client-operations/ClientOperationsPeriodSheetTabs.tsx'),
    'utf8',
  );
  for (const src of [view, page, tabs]) {
    assert.doesNotMatch(src, /computeOperationalPeriodApplicability|isVatBiMonthlyApplicable/);
    assert.doesNotMatch(src, /vat_frequency\s*===\s*['\"]bi_monthly['\"]/);
    assert.doesNotMatch(src, /annual_report_due|capital_declaration_due/);
  }
});

test('folder / widths / custom columns contracts preserved across period UI', () => {
  const view = readFileSync(
    join(dir, '../src/components/client-operations/ClientOperationsRegistryView.tsx'),
    'utf8',
  );
  assert.match(view, /📁/);
  assert.match(view, /persistSystemColumnWidth|CLIENT_OPERATIONS_USER_SYSTEM_COLUMN_WIDTH_COMMAND/);
  assert.doesNotMatch(view, /column-widths.*operational_period|operational_period.*column-widths/);
});

test('default aggregate 2026-08 renders active tab label 08.26', () => {
  assert.equal(formatClientOperationsOperationalPeriodTabLabel('2026-08'), '08.26');
  const tabs = readFileSync(
    join(dir, '../src/components/client-operations/ClientOperationsPeriodSheetTabs.tsx'),
    'utf8',
  );
  // Active tab is selectedPeriodKey from backend aggregate — not FE "today".
  assert.match(tabs, /key === selectedPeriodKey/);
  assert.doesNotMatch(tabs, /businessMonthKey|getMonth\(\)|defaultPeriodKey\s*===\s*key/);
});

test('09.26 may appear in available periods but is not auto-active', () => {
  const tabs = readFileSync(
    join(dir, '../src/components/client-operations/ClientOperationsPeriodSheetTabs.tsx'),
    'utf8',
  );
  const page = readFileSync(join(dir, '../src/pages/ClientOperationsRegistry.tsx'), 'utf8');
  assert.match(tabs, /availablePeriods/);
  assert.match(tabs, /selectedPeriodKey/);
  // Page trusts backend selected_period_key; does not prefer calendar month.
  assert.match(page, /selected_period_key/);
  assert.doesNotMatch(page, /new Date\(\)\.getMonth|businessMonthKey/);
});

test('clicking a tab requests that operational_period_key only', () => {
  const tabs = readFileSync(
    join(dir, '../src/components/client-operations/ClientOperationsPeriodSheetTabs.tsx'),
    'utf8',
  );
  assert.match(tabs, /onSelectPeriod\(key\)/);
  assert.match(tabs, /onSelectPeriod\(key\)/);
});

test('FE does not filter registry rows by row_visible / applicability', () => {
  const view = readFileSync(
    join(dir, '../src/components/client-operations/ClientOperationsRegistryView.tsx'),
    'utf8',
  );
  const page = readFileSync(join(dir, '../src/pages/ClientOperationsRegistry.tsx'), 'utf8');
  assert.doesNotMatch(view, /row_visible\s*===\s*false|!.*row_visible/);
  assert.doesNotMatch(page, /row_visible/);
  assert.doesNotMatch(view, /rows\.filter\(/);
});

test('month tabs stretch equally across the period strip; plus stays compact', () => {
  const css = readFileSync(
    join(dir, '../src/styles/nx-client-operations-spreadsheet.css'),
    'utf8',
  );
  assert.match(css, /\.nx-co-sheet__period-tab\s*\{[^}]*flex:\s*1 1 0/s);
  assert.match(css, /\.nx-co-sheet__period-tab\s*\{[^}]*min-width:\s*56px/s);
  assert.match(css, /\.nx-co-sheet__period-tabs-scroll\s*\{[^}]*overflow-x:\s*auto/s);
  assert.match(css, /\.nx-co-sheet__period-tab--plus\s*\{[^}]*flex:\s*0 0 auto/s);
  assert.match(css, /\.nx-co-sheet__period-tab--plus\s*\{[^}]*margin-inline-start:\s*0/s);
  assert.match(css, /\.nx-co-sheet__work-year\s*\{[^}]*flex:\s*0 0 auto/s);
  assert.match(css, /\.nx-co-sheet__period-tabs-extra\s*\{[^}]*flex:\s*0 0 auto/s);
  assert.match(css, /\.nx-co-sheet__period-tab\.is-historical\s*\{/);
});

test('sheet tab strip is compact; native scrollbar ▲▼ buttons are suppressed', () => {
  const css = readFileSync(
    join(dir, '../src/styles/nx-client-operations-spreadsheet.css'),
    'utf8',
  );
  const view = readFileSync(
    join(dir, '../src/components/client-operations/ClientOperationsRegistryView.tsx'),
    'utf8',
  );
  assert.match(css, /\.nx-co-sheet__period-tabs-scroll\s*\{[^}]*overflow-y:\s*hidden/s);
  assert.match(css, /\.nx-co-sheet__period-tabs-scroll\s*\{[^}]*overflow-x:\s*auto/s);
  assert.match(css, /\.nx-co-sheet__canvas\s*\{[^}]*overflow-x:\s*auto/s);
  assert.match(css, /\.nx-co-sheet__canvas\s*\{[^}]*overflow-y:\s*auto/s);
  assert.match(css, /\.nx-co-sheet__workspace\s*\{[^}]*overflow:\s*hidden/s);
  assert.match(css, /\.nx-co-sheet__workspace\s*\{[^}]*flex:\s*1 1 0%/s);
  assert.match(css, /\.nx-co-sheet__canvas\s*\{[^}]*flex:\s*1 1 0%/s);
  assert.match(css, /\.nx-co-sheet__period-tabs\s*\{[^}]*flex:\s*0 0 auto/s);
  assert.match(css, /\.nx-co-sheet__period-tabs\s*\{[^}]*min-height:\s*32px/s);
  const shell = readFileSync(join(dir, '../src/styles/nx-client-operations-shell.css'), 'utf8');
  assert.match(shell, /html:has\(\.t1-appShell--client-operations \.nx-co-sheet\)[\s\S]*margin:\s*0/);
  assert.match(shell, /\.t1-appShell--client-operations:has\(\.nx-co-sheet\)\s*\{[^}]*height:\s*100dvh/s);
  assert.match(
    shell,
    /\.t1-appShell--client-operations:has\(\.nx-co-sheet\) \.t1-pageMain > div > \.nx-co-route\s*\{[^}]*flex:\s*1 1 0%/s,
  );
  const boundary = readFileSync(
    join(dir, '../src/components/client-operations/ClientOperationsRouteErrorBoundary.tsx'),
    'utf8',
  );
  assert.match(boundary, /className="nx-co-route"/);
  assert.match(css, /\.nx-co-sheet__table\.is-frozen \[data-col='folder'\]\s*\{[^}]*inset-inline-start:\s*0/s);
  assert.match(css, /::-webkit-scrollbar-button\s*\{[^}]*display:\s*none/s);
  assert.doesNotMatch(css, /fake-scroll|scroll-arrow|nx-co-sheet__scroll-btn/);
  const workspaceOpen = view.indexOf('className={`nx-co-sheet__workspace');
  const workspaceClose = view.indexOf('</div>', view.indexOf('{renderSpreadsheetTable()}'));
  const tabsIdx = view.indexOf('<ClientOperationsPeriodSheetTabs');
  assert.ok(workspaceOpen > 0 && workspaceClose > workspaceOpen && tabsIdx > workspaceClose);
});

test('חומר column renders three backend-driven subcontrols מע״מ / מה״כ / שכר', () => {
  const view = readFileSync(
    join(dir, '../src/components/client-operations/ClientOperationsRegistryView.tsx'),
    'utf8',
  );
  const css = readFileSync(
    join(dir, '../src/styles/nx-client-operations-spreadsheet.css'),
    'utf8',
  );
  assert.match(view, /material_cells/);
  assert.match(view, /set_material_brought/);
  assert.match(view, /set_income_tax_advance_material_brought/);
  assert.match(view, /set_payroll_material_brought/);
  assert.match(view, /nx-co-sheet__material-header-title/);
  assert.match(view, /clientOperations\.material/);
  assert.match(view, /clientOperations\.registry\.columns\.vat/);
  assert.match(view, /clientOperations\.registry\.columns\.incomeTaxAdvance/);
  assert.match(view, /clientOperations\.registry\.columns\.payroll/);
  assert.match(view, /material_cells\?\.vat|cells\?\.vat/);
  assert.match(view, /income_tax_advance/);
  assert.match(view, /payroll/);
  assert.match(view, /\.applicable/);
  assert.match(css, /\.nx-co-sheet__material\s*\{/);
  assert.match(css, /\.nx-co-sheet__material-slot\.is-na/);
  assert.doesNotMatch(view, /vat_frequency|isVatBiMonthlyApplicable/);
  assert.doesNotMatch(view, /income_tax_advance_frequency/);
  assert.doesNotMatch(view, /mapOperationalPeriodKeyToPayrollPeriodKey|businessPreviousMonthKey/);
});

