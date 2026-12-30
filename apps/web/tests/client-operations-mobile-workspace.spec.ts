import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const view = readFileSync(
  join(dir, '../src/components/client-operations/ClientOperationsRegistryView.tsx'),
  'utf8',
);
const css = readFileSync(join(dir, '../src/styles/nx-client-operations-spreadsheet.css'), 'utf8');
const shell = readFileSync(join(dir, '../src/styles/nx-client-operations-shell.css'), 'utf8');
const en = JSON.parse(readFileSync(join(dir, '../src/i18n/en.json'), 'utf8'));
const he = JSON.parse(readFileSync(join(dir, '../src/i18n/he.json'), 'utf8'));

const desktopCss = css.slice(0, css.indexOf('/* Mobile workspace:'));
const mobileCss = css.slice(css.indexOf('@media (max-width: 768px)'));

test('CO mobile workspace hides the working table at 768px and does not convert it to cards', () => {
  assert.match(view, /max-width: 768px/);
  assert.match(view, /client-operations-mobile-filters/);
  assert.match(view, /clientOperations\.todo\.list/);
  assert.match(view, /headerWorkspaceSlot/);
  assert.match(view, /ClientOperationsPeriodSheetTabs/);
  assert.match(view, /reportingDashboard\.kpi_cards\.map/);
  assert.match(view, /data-testid="client-operations-annual-kpi-year"/);
  assert.doesNotMatch(view, /filter_reporting_kpi: selected \? null : card\.id/);
  assert.match(view, /t\('clientOperations\.mobileDesktopOnly'\)/);
  assert.match(view, /data-testid="client-operations-mobile-desktop-only"/);
  assert.match(view, /headerSearchSlot && !fullscreenOpen && !mobileWorkspace/);
  assert.doesNotMatch(view, /nx-co-client-card/);
  assert.doesNotMatch(mobileCss, /data-col='client_name'/);
  assert.match(mobileCss, /\.nx-co-sheet__workspace[\s\S]*?display:\s*none\s*!important/);
  assert.match(mobileCss, /\.nx-co-sheet__toolbar[\s\S]*?display:\s*none\s*!important/);
  assert.match(css, /nx-co-registry__kpis \{\s*overflow:\s*visible/);
  assert.match(css, /grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(css, /aspect-ratio:\s*1\s*\/\s*1/);
  assert.match(shell, /@media \(max-width: 768px\)[\s\S]*nx-co-app-header__search-slot[\s\S]*display:\s*none/);
  assert.match(desktopCss, /\.nx-co-sheet__reporting-period,\s*\.nx-co-sheet__mobile-previous\s*\{[^}]*display:\s*none/s);
  assert.match(mobileCss, /\.nx-co-sheet__period-tabs-scroll,\s*\.nx-co-sheet__period-tabs-extra\s*\{[^}]*display:\s*none\s*!important/s);
  assert.match(mobileCss, /\.nx-co-sheet__reporting-period\s*\{[^}]*display:\s*flex/s);
  assert.match(mobileCss, /\.nx-co-sheet__period-tabs\s*\{[^}]*order:\s*-1/s);
  assert.match(view, /value_kind === 'count'/);
  const mobileShell = shell.slice(shell.indexOf('@media (max-width: 768px)'));
  assert.match(mobileShell, /nx-co-app-header__title-wrap\s*\{[^}]*display:\s*inline-flex/);
  assert.doesNotMatch(
    mobileShell,
    /nx-co-app-header__title-wrap,\s*\.nx-co-app-header__search-slot\s*\{[^}]*display:\s*none/,
  );
  assert.match(mobileShell, /nx-co-app-header__search-slot[\s\S]*display:\s*none/);
  assert.equal(
    en.clientOperations.mobileDesktopOnly,
    'The full working table is available on desktop only.',
  );
  assert.equal(
    he.clientOperations.mobileDesktopOnly,
    'טבלת העבודה המלאה זמינה בגרסת המחשב בלבד.',
  );
  assert.equal(en.clientOperations.mobileTools, 'Tools');
  assert.equal(he.clientOperations.mobileTools, 'כלים');
  assert.equal(en.clientOperations.mobileFilters, 'Filters');
  assert.equal(he.clientOperations.mobileFilters, 'סינון');
  assert.equal(en.clientOperations.periods.workYear, 'Work year');
  assert.equal(he.clientOperations.periods.workYear, 'שנת עבודה');
  assert.equal(en.clientOperations.periods.reportingPeriod, 'Reporting period');
  assert.equal(he.clientOperations.periods.reportingPeriod, 'תקופת דיווח');
});

test('desktop Excel toolbar, 7-col KPIs, and header title remain the default outside the mobile media query', () => {
  assert.match(desktopCss, /\.nx-co-sheet__toolbar \{/);
  assert.match(desktopCss, /grid-template-columns:\s*repeat\(7,\s*minmax\(0,\s*1fr\)\)/);
  assert.doesNotMatch(
    desktopCss,
    /\.nx-co-sheet:not\(\.is-mobile-tools-open\) \.nx-co-sheet__toolbar-group:not/,
  );
  assert.doesNotMatch(desktopCss, /\.nx-co-sheet\.is-mobile-workspace \.nx-co-sheet__workspace/);
  assert.match(view, /createPortal\(renderReportingKpis\(\), headerSearchSlot\)/);
  assert.match(shell, /\.nx-co-app-header\s*\{[^}]*grid-template-columns:\s*auto minmax\(0,\s*1fr\) auto/);
  const desktopHeader = shell.slice(0, shell.indexOf('@media (max-width: 768px)'));
  assert.match(desktopHeader, /\.nx-co-app-header__title-wrap\s*\{[^}]*display:\s*inline-flex/);
  assert.doesNotMatch(desktopHeader, /\.nx-co-app-header__title-wrap[\s\S]{0,80}display:\s*none/);
});
