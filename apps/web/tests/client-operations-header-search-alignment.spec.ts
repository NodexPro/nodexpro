/**
 * Client Operations — route header + header search relocation (presentation only).
 *
 * Contract:
 *  - CO route header shows "ניהול לקוחות" on the right (RTL) and NO duplicated
 *    account / language chrome (owned by the sidebar account block).
 *  - Inner sheet title "תפעול לקוחות" is no longer rendered.
 *  - The EXISTING search renderer lives once in the sheet toolbar — one state,
 *    one debounce, one clear path, one aggregate `onQueryChange` path.
 *  - The header centre slot receives the existing KPI row, not a second search.
 *  - Other routes keep the generic AppHeader (org / language / user chrome).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(dir, rel), 'utf8');

const layoutSource = read('../src/templates/template-1/TemplateLayout.tsx');
const appHeaderSource = read('../src/templates/template-1/components/AppHeader.tsx');
const coHeaderSource = read('../src/templates/template-1/components/ClientOperationsAppHeader.tsx');
const slotSource = read('../src/components/client-operations/ClientOperationsHeaderSearchSlot.tsx');
const viewSource = read('../src/components/client-operations/ClientOperationsRegistryView.tsx');
const pageSource = read('../src/pages/ClientOperationsRegistry.tsx');
const shellCss = read('../src/styles/nx-client-operations-shell.css');
const sheetCss = read('../src/styles/nx-client-operations-spreadsheet.css');

/** Slice of the view between the toolbar renderer and the filter-bar renderer. */
const toolbarSlice = (() => {
  const start = viewSource.indexOf('const renderSpreadsheetToolbar = () => {');
  const end = viewSource.indexOf('const renderFilterBar = () => {');
  assert.ok(start > 0 && end > start, 'toolbar / filter-bar renderers must exist in order');
  return viewSource.slice(start, end);
})();

test('1 CO route header shows the module title from existing i18n', () => {
  assert.match(coHeaderSource, /CLIENT_OPERATIONS_HEADER_TITLE_KEY = 'clientOperations\.moduleTitle'/);
  assert.match(coHeaderSource, /<h1 className="nx-co-app-header__title">\{moduleTitle\}<\/h1>/);
  assert.match(layoutSource, /isClientOperationsModule \? \(\s*<ClientOperationsAppHeader/);
});

test('1b title sits at inline-start and follows platform direction', () => {
  assert.doesNotMatch(coHeaderSource, /dir="rtl"/);
  // Title wrap is the first grid cell → inline-start → right side under dir=rtl.
  assert.match(
    coHeaderSource,
    /<header[^>]*>\s*<div className="nx-co-app-header__title-wrap">/,
  );
  assert.match(shellCss, /\.nx-co-app-header__title-wrap\s*\{[^}]*justify-self:\s*start/);
});

test('2 duplicate inner title תפעול לקוחות is not rendered in the sheet', () => {
  assert.doesNotMatch(viewSource, /<h1 className="nx-co-sheet__title">/);
  assert.doesNotMatch(viewSource, /\{titleHe \?\? 'תפעול לקוחות'\}/);
  // Sheet root: fullscreen marker, then optional Stage 4/5B header-end cluster
  // (workspace selector + ToDo) — portaled when slot exists — then toolbar.
  assert.match(viewSource, /data-fullscreen=\{fullscreenOpen \? 'true' : 'false'\}/);
  assert.match(
    viewSource,
    /headerWorkspaceSlot\s*\?\s*createPortal\(headerEndCluster, headerWorkspaceSlot\)\s*:\s*headerEndCluster/,
  );
  assert.match(viewSource, /isHistoricalSheet \? null : renderSpreadsheetToolbar\(\)/);
  const fullscreenIdx = viewSource.indexOf("data-fullscreen={fullscreenOpen ? 'true' : 'false'}");
  const portalIdx = viewSource.indexOf('createPortal(headerEndCluster, headerWorkspaceSlot)');
  const toolbarIdx = viewSource.indexOf('isHistoricalSheet ? null : renderSpreadsheetToolbar()');
  assert.ok(
    fullscreenIdx > 0 && portalIdx > fullscreenIdx && toolbarIdx > portalIdx,
    'fullscreen → header cluster → toolbar order',
  );
  // Print HTML keeps its own document heading (separate print renderer, unchanged).
  assert.match(viewSource, /<h1>\$\{t\('clientOperations\.moduleTitle'\)\} — \$\{periodHeading\}<\/h1>/);
});

test('3 CO header hides duplicated account / language chrome', () => {
  assert.doesNotMatch(coHeaderSource, /topBar\.language/);
  // CO header has workspace <select> (Stage 4) — not account/language chrome.
  assert.doesNotMatch(coHeaderSource, /onSelectOrg|onSignOut|user\.fullName|user\.email|activeOrg/);
  assert.doesNotMatch(coHeaderSource, /language_selector|setLang|topBar\.language/);
  // No fake chrome either.
  assert.doesNotMatch(coHeaderSource, /Add Client|הוסף לקוח|notification|התראות|help|עזרה|settings|הגדרות/i);
  // Layout: CO header gets search + workspace slots; never generic AppHeader on CO route.
  assert.match(coHeaderSource, /workspaceSlotRef/);
  assert.match(
    layoutSource,
    /<ClientOperationsAppHeader\s+searchSlotRef=\{coHeaderSearchSlotRef\}\s+workspaceSlotRef=\{coHeaderWorkspaceSlotRef\}/,
  );
  assert.match(layoutSource, /isClientOperationsModule \? \(\s*<ClientOperationsAppHeader/);
  assert.match(layoutSource, /ClientOperationsHeaderWorkspaceSlotContext\.Provider/);
});

test('4 search field renderer exists exactly once (single renderSearchField)', () => {
  const fieldSource = read('../src/components/client-operations/ClientOperationsRegistrySearchField.tsx');
  const inputs = fieldSource.match(/type="search"/g) ?? [];
  assert.equal(inputs.length, 1, 'exactly one <input type="search"> in the registry search field');
  const placeholders = fieldSource.match(/placeholder=\{t\('clientOperations\.searchPlaceholder'\)\}/g) ?? [];
  assert.equal(placeholders.length, 1);
  assert.match(viewSource, /const renderSearchField = \(placement: 'toolbar'\) =>/);
  assert.match(fieldSource, /data-testid="client-operations-search"/);
  assert.doesNotMatch(viewSource, /type="search"/);
  assert.doesNotMatch(coHeaderSource, /type="search"|<input/);
});

test('5 search stays in the toolbar; KPI row is portaled into the header slot', () => {
  assert.match(viewSource, /import \{ createPortal \} from 'react-dom'/);
  assert.match(toolbarSlice, /nx-co-sheet__toolbar-group--search/);
  assert.match(toolbarSlice, /renderSearchField\('toolbar'\)/);
  assert.doesNotMatch(toolbarSlice, /renderSearchField\('header'\)/);
  assert.doesNotMatch(toolbarSlice, /createPortal\(renderSearchField/);
  assert.doesNotMatch(
    toolbarSlice,
    /<div className="nx-co-sheet__toolbar-group">\s*<div className="nx-co-sheet__search">/,
  );
  assert.match(viewSource, /createPortal\(renderReportingKpis\(\), headerSearchSlot\)/);
  assert.match(coHeaderSource, /ref=\{searchSlotRef\}/);
  assert.match(coHeaderSource, /CLIENT_OPERATIONS_HEADER_SEARCH_SLOT_TEST_ID/);
  assert.match(layoutSource, /ClientOperationsHeaderSearchSlotContext\.Provider/);
  assert.match(layoutSource, /value=\{isClientOperationsModule \? coHeaderSearchSlot : null\}/);
  assert.match(slotSource, /createContext<HTMLElement \| null>\(null\)/);
  assert.match(viewSource, /const headerSearchSlot = useClientOperationsHeaderSearchSlot\(\);/);
});

test('6 header search drives the same canonical search query (one state, one path)', () => {
  const fieldSource = read('../src/components/client-operations/ClientOperationsRegistrySearchField.tsx');
  assert.equal((viewSource.match(/useState\(query\?\.q \?\? ''\)/g) ?? []).length, 0);
  assert.equal((viewSource.match(/const searchDebounceRef = useRef/g) ?? []).length, 0);
  assert.match(viewSource, /const renderSearchField[\s\S]*?ClientOperationsRegistrySearchField/);
  assert.match(fieldSource, /value=\{searchDraft\}[\s\S]*?onChange=\{\(e\) => onSearchDraftChange\(e\.target\.value\)\}/);
  assert.match(fieldSource, /confirmTypedSearch\(\)/);
  assert.match(fieldSource, /matchClientOperationsRegistrySuggestionsFromIndex\(searchIndex, searchDraft\)/);
  // applyLiveSearch → onQueryChange({ q, ... }, { quiet: true }) — aggregate read, not a command.
  assert.match(viewSource, /const applyLiveSearch = useCallback\([\s\S]*?onQueryChange\(\s*\{\s*q,/);
  assert.doesNotMatch(viewSource, /const applyLiveSearch[\s\S]{0,900}onRegistryCommand/);
  assert.doesNotMatch(viewSource, /setTimeout\(\(\) => \{\s*applyLiveSearch/);
  // No search state / handler in header or layout — header is a dumb slot.
  assert.doesNotMatch(coHeaderSource, /useState|onChange|searchDraft|onQueryChange/);
  assert.doesNotMatch(layoutSource, /searchDraft|onQueryChange|setSearch/);
  const slotCode = slotSource.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(slotCode, /useState|onQueryChange/);
});

test('7 clear still works — native clear / empty draft restores immediately', () => {
  const fieldSource = read('../src/components/client-operations/ClientOperationsRegistrySearchField.tsx');
  assert.match(fieldSource, /if \(!value\.trim\(\)\) \{[\s\S]*?onClear\(\);\s*return;\s*\}/);
  assert.match(viewSource, /onClear=\{\(\) => applyLiveSearch\(''\)\}/);
  assert.match(viewSource, /const q = raw\.trim\(\) \|\| null;/);
  assert.match(viewSource, /Typing only updates suggestions/);
  assert.doesNotMatch(viewSource, /setTimeout\(\(\) => \{\s*applyLiveSearch/);
  assert.match(sheetCss, /\.nx-co-sheet__search-field input::-webkit-search-cancel-button/);
});

test('8 filters + search remain combinable (search carries active filters; filters carry q)', () => {
  assert.match(
    viewSource,
    /const applyLiveSearch = useCallback\([\s\S]*?filter_operational_reporting: query\?\.filter_operational_reporting \?\? null,[\s\S]*?filter_handler: query\?\.filter_handler \?\? null,/,
  );
  assert.match(
    viewSource,
    /const applyBusinessFilterChange = useCallback\([\s\S]*?q: query\?\.q \?\? null,/,
  );
  assert.match(viewSource, /const clearBusinessFilters = useCallback\([\s\S]*?q: query\?\.q \?\? null,/);
  // Page merges next query over current (q + filters + period) — untouched.
  assert.match(pageSource, /\.\.\.query,\s*\.\.\.next,\s*operational_period_key: query\.operational_period_key,/);
});

test('9 unrelated routes retain account header chrome; office language lives in the sidebar', () => {
  // AppHeader kept org + user chrome. Per-user language is the sidebar selector, not the CO header.
  assert.doesNotMatch(appHeaderSource, /t\('topBar\.language'\)/);
  assert.doesNotMatch(appHeaderSource, /<option value="en">EN<\/option>/);
  assert.match(appHeaderSource, /\{user\.fullName \|\| user\.email\}/);
  assert.match(appHeaderSource, /activeOrg\?\.name \?\? 'Select organization'/);
  assert.match(appHeaderSource, /t\('topBar\.signOut'\)/);
  assert.match(layoutSource, /<AppHeader\s+organizations=\{organizations\}/);
  assert.match(layoutSource, /if \(!isWorkEngineQueuePage\) \{/);
  assert.match(layoutSource, /isClientOperationsModule \? coHeaderSearchSlot : null/);
  const sidebar = read('../src/templates/template-1/components/SidebarAccountBlock.tsx');
  assert.doesNotMatch(sidebar, /UiLanguageSwitch/);
  assert.match(sidebar, /data-testid="sidebar-language-selector"/);
  assert.match(sidebar, /onSetLanguage/);
});

test('10b compact search leaves room for Reports on one desktop toolbar line', () => {
  assert.match(
    sheetCss,
    /\.nx-co-sheet__toolbar\s*\{[\s\S]*?flex-wrap:\s*nowrap/,
  );
  assert.match(
    sheetCss,
    /\.nx-co-sheet__search-field input\s*\{[\s\S]*?width:\s*176px/,
  );
  assert.match(
    sheetCss,
    /\.nx-co-sheet__search-field input\s*\{[\s\S]*?max-width:\s*176px/,
  );
  assert.match(
    sheetCss,
    /\.nx-co-sheet__search-field input\s*\{[\s\S]*?height:\s*30px/,
  );
  assert.match(
    sheetCss,
    /\.nx-co-sheet__search-field input\s*\{[\s\S]*?color:\s*#ffffff/,
  );
  assert.doesNotMatch(sheetCss, /width:\s*min\(240px,\s*42vw\)/);
  assert.match(
    sheetCss,
    /\.nx-co-sheet__search-suggestions\s*\{[\s\S]*?width:\s*min\(320px,\s*calc\(100vw - 24px\)\)/,
  );
  assert.match(
    sheetCss,
    /\.nx-co-sheet__search-suggestions\s*\{[\s\S]*?min-width:\s*min\(320px,\s*calc\(100vw - 24px\)\)/,
  );
  assert.match(
    sheetCss,
    /\.nx-co-sheet__search-field\s*\{[\s\S]*?overflow:\s*visible/,
  );
  assert.match(
    sheetCss,
    /@media \(max-width: 768px\)[\s\S]*?\.nx-co-sheet__toolbar\s*\{[\s\S]*?flex-wrap:\s*wrap/,
  );
  assert.match(
    sheetCss,
    /\.nx-co-sheet__toolbar-group\s*\{[\s\S]*?flex:\s*0 0 auto/,
  );
  assert.match(sheetCss, /grid-template-columns:\s*repeat\(7,\s*minmax\(0,\s*1fr\)\)/);
});

test('10 header styles: KPI slot in the approved navy header — scoped to CO only', () => {
  assert.match(shellCss, /\.nx-co-app-header\s*\{[^}]*linear-gradient\(\s*90deg,\s*#082447/);
  assert.match(shellCss, /\.nx-co-app-header\s*\{[^}]*grid-template-columns:\s*auto minmax\(0,\s*1fr\) auto/);
  assert.doesNotMatch(shellCss, /\.nx-co-sheet__search--header/);
  assert.match(sheetCss, /grid-template-columns:\s*repeat\(7,\s*minmax\(0,\s*1fr\)\)/);
  assert.doesNotMatch(sheetCss, /grid-template-columns:\s*repeat\(8,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(shellCss, /--nx-navy-950: #061a33/);
  assert.match(shellCss, /--nx-navy-900: #082447/);
  assert.match(shellCss, /--nx-navy-850: #0a2d55/);
  assert.match(shellCss, /--nx-navy-800: #0d3764/);
  assert.match(shellCss, /--nx-blue-500: #268cff/);
  assert.match(shellCss, /--nx-cyan-500: #00cfef/);
  assert.match(shellCss, /--nx-cyan-400: #39e6f4/);
  assert.match(shellCss, /--nx-cyan-300: #7decf7/);
  assert.match(shellCss, /--nx-violet-500: #6657e8/);
  assert.match(shellCss, /--nx-violet-400: #8074f2/);
  assert.match(sheetCss, /border:\s*1px solid rgba\(54, 169, 198, 0\.62\)/);
  assert.match(sheetCss, /\.nx-co-sheet__canvas \{[\s\S]*?max-height:\s*none/);
  assert.match(sheetCss, /\.nx-co-sheet__canvas \{[\s\S]*?overflow-y:\s*auto/);
  assert.match(sheetCss, /\.nx-co-sheet__table thead th \{[\s\S]*?position:\s*sticky/);
  assert.match(
    sheetCss,
    /\.nx-co-sheet__period-tab\.is-current-working-period\s*\{[\s\S]*?linear-gradient\(180deg, rgba\(54, 169, 198, 0\.62\) 0%, rgba\(19, 191, 208, 0\.48\) 100%\)/,
  );
  assert.match(sheetCss, /0 0 16px rgba\(19, 191, 208, 0\.38\)/);
  // Old generic-header overrides for the CO route are gone (no header chrome to restyle).
  assert.doesNotMatch(shellCss, /> div > header > div > label > select/);
  // Every shell rule is scoped: either under the CO shell class or the CO header class.
  const selectors = shellCss
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('}')
    .map((chunk) => chunk.split('{')[0]?.trim() ?? '')
    .filter(Boolean);
  for (const sel of selectors) {
    assert.ok(
      /^\.t1-appShell--client-operations/.test(sel) ||
        /^\.nx-co-app-header/.test(sel) ||
        /^\.nx-co-route-error/.test(sel) ||
        /^html:has\(\.t1-appShell--client-operations/.test(sel) ||
        /^body:has\(\.t1-appShell--client-operations/.test(sel) ||
        /^@media\b/.test(sel) ||
        /^@keyframes\b/.test(sel),
      `unscoped selector in CO shell css: ${sel}`,
    );
  }
});
