/**
 * Client folder modal top navigation — hide התחייבויות + full-width remaining tabs.
 * Source-contract checks (no network).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const panelSrc = readFileSync(join(dir, '../src/components/ClientWorkspacePanel.tsx'), 'utf8');
const modalCss = readFileSync(join(dir, '../src/styles/nx-modal.css'), 'utf8');
const periodTabsSrc = readFileSync(
  join(dir, '../src/components/client-operations/ClientOperationsPeriodSheetTabs.tsx'),
  'utf8',
);

test('DocFlow tab visibility comes from the case aggregate, not a hidden client-tab GET', () => {
  assert.match(panelSrc, /docflow_tab\?\.visible === true/);
  assert.doesNotMatch(panelSrc, /docflowClientTabAggregate/);
  assert.doesNotMatch(panelSrc, /probeDocflowEntitlement/);
});

test('folder-icon modal hides DocFlow from top nav without deleting the module', () => {
  assert.match(panelSrc, /key:\s*'docflow',\s*labelKey:\s*'clientOperations\.tabs\.docflow'/);
  assert.match(panelSrc, /FOLDER_MODAL_HIDDEN_NAV_TAB_KEYS/);
  assert.match(panelSrc, /new Set<WorkspaceTabKey>\(\['docflow'\]\)/);
  assert.match(panelSrc, /folderModal/);
  assert.match(panelSrc, /activeTab === 'docflow'/);
  assert.match(panelSrc, /ClientDocflowTab/);
  assert.match(panelSrc, /<ClientWorkspacePanel[\s\S]*folderModal/);
});

test('התחייבויות is defined in TAB_ORDER but hidden from modal top nav', () => {
  assert.match(panelSrc, /key:\s*'obligations',\s*labelKey:\s*'clientOperations\.tabs\.obligations'/);
  assert.match(panelSrc, /HIDDEN_WORKSPACE_NAV_TAB_KEYS/);
  assert.match(panelSrc, /new Set<WorkspaceTabKey>\(\['obligations'\]\)/);
  assert.match(panelSrc, /isWorkspaceNavTabVisible/);
  assert.match(panelSrc, /TAB_ORDER\.filter\(\(t\) => isWorkspaceNavTabVisible/);
});

test('remaining top tabs stay in TAB_ORDER for rendering content', () => {
  for (const key of [
    'clientOperations.tabs.client',
    'clientOperations.tabs.taxes',
    'clientOperations.tabs.accounting',
    'clientOperations.tabs.documents',
    'clientOperations.tabs.annual',
    'clientOperations.tabs.equity',
    'clientOperations.tabs.fees',
    'clientOperations.tabs.salary',
    'clientOperations.tabs.history',
  ]) {
    assert.match(panelSrc, new RegExp(key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
});

test('hidden obligations tab falls back to a visible default tab', () => {
  assert.match(panelSrc, /!isWorkspaceNavTabVisible\(activeTab/);
  assert.match(panelSrc, /setActiveTab\('client'\)/);
  assert.match(
    panelSrc,
    /useState<WorkspaceTabKey>\(\s*TAB_ORDER\.some\(\(t\) => t\.key === initialTab\) \? \(initialTab as WorkspaceTabKey\) : 'client',?\s*\)/,
  );
});

test('obligations domain content is retained (not deleted)', () => {
  assert.match(panelSrc, /activeTab === 'obligations'/);
  assert.match(panelSrc, /client_obligations_tab/);
  assert.match(panelSrc, /ClientObligationsTab/);
});

test('full-width equal distribution CSS for remaining modal top tabs', () => {
  assert.match(modalCss, /\.nx-workspace-panel-root \.nx-workspace-tabs-bar/);
  assert.match(modalCss, /flex:\s*1\s+1\s+0/);
  assert.match(modalCss, /width:\s*100%/);
  assert.match(modalCss, /direction:\s*inherit/);
  assert.match(modalCss, /\.nx-workspace-tab-link-active/);
  assert.match(modalCss, /:focus-visible/);
});

test('workspace tab labels are slightly larger Arial without wrapping', () => {
  assert.match(modalCss, /\.nx-workspace-panel-root \.nx-workspace-tab-link \{[\s\S]*font-family: Arial, sans-serif !important;[\s\S]*font-size: 13px !important;/);
  assert.match(modalCss, /white-space: nowrap/);
  assert.match(modalCss, /overflow: hidden/);
  assert.match(modalCss, /text-overflow: ellipsis/);
  assert.match(modalCss, /font-family: Arial, sans-serif;/);
  assert.doesNotMatch(modalCss, /font-family: Inter, system-ui, sans-serif;/);
});

test('client profile persists only through the existing update_profile command with serialized autosave', () => {
  assert.match(panelSrc, /moduleClientOperationsUpdateClientProfile/);
  assert.match(panelSrc, /createClientProfileAutosaver/);
  assert.match(panelSrc, /CLIENT_PROFILE_AUTOSAVE_DEBOUNCE_MS/);
  assert.doesNotMatch(panelSrc, />\s*שמירה\s*</);
  assert.doesNotMatch(panelSrc, />\s*ביטול\s*</);
  assert.match(panelSrc, /nx-workspace-client-footer/);
  assert.match(panelSrc, /clientOperations\.retry/);
  const premium = readFileSync(join(dir, '../src/styles/nx-workspace-modal-premium.css'), 'utf8');
  assert.doesNotMatch(premium, /nx-workspace-client-footer[^{]*\{[^}]*display:\s*none/);
});

test('premium modal skin is scoped and keeps a 3-column client-profile grid on desktop', () => {
  assert.match(panelSrc, /nx-workspace-modal-premium\.css/);
  assert.match(panelSrc, /createPortal/);
  assert.match(panelSrc, /createPortal\(\s*overlay,\s*document\.body\s*\)/);
  const premium = readFileSync(join(dir, '../src/styles/nx-workspace-modal-premium.css'), 'utf8');
  assert.match(premium, /\.nx-modal-overlay:has\(>\s*\.nx-modal\.nx-workspace-modal\)/);
  assert.match(premium, /\.nx-modal\.nx-workspace-modal/);
  assert.match(premium, /font-family:\s*Arial, sans-serif !important;/);
  assert.match(premium, /height:\s*auto\s*!important/);
  assert.match(premium, /max-height:\s*100%\s*!important/);
  assert.doesNotMatch(premium, /height:\s*100dvh/);
  assert.doesNotMatch(premium, /\.nx-modal-overlay:has\(>\s*\.nx-modal\.nx-workspace-modal\)::after/);
  assert.doesNotMatch(premium, /flex:\s*0 1 120px/);
  assert.match(
    premium,
    /transform:\s*translateY\(\s*max\(\s*-60px,\s*calc\(\s*16px\s*-\s*50dvh\s*\+\s*50%\s*\)\s*\)\s*\)/,
  );
  assert.match(premium, /grid-template-columns:\s*repeat\(3, minmax\(0, 1fr\)\)/);
  assert.match(premium, /@container nx-workspace-modal \(max-width: 860px\)/);
  assert.match(premium, /@container nx-workspace-modal \(max-width: 520px\)/);
  assert.doesNotMatch(premium, /url\(|\.png|\.svg|animation:/);
  assert.match(premium, /0 0 12px rgba\(54, 169, 198, 0\.28\)/);
  assert.doesNotMatch(premium, /#659ad8|#457fca|#2c65ae/);
  assert.match(
    premium,
    /linear-gradient\(180deg, rgba\(23, 84, 122, 0\.38\) 0%, rgba\(16, 45, 73, 0\.44\) 100%\)/,
  );
  assert.match(
    premium,
    /linear-gradient\(180deg, rgba\(54, 169, 198, 0\.62\) 0%, rgba\(19, 191, 208, 0\.48\) 100%\)/,
  );
  assert.match(premium, /:focus-within/);
  assert.match(premium, /linear-gradient\(\s*180deg,\s*#102d49 0%,\s*#17547a 100%\)/);
  assert.match(premium, /-webkit-text-fill-color:\s*#eaf6ff/);
  assert.match(premium, /column-gap:\s*22px/);
  assert.match(premium, /row-gap:\s*12px/);
  assert.match(premium, /padding:\s*16px 20px/);
  assert.match(premium, /border-radius:\s*11px/);
  assert.match(premium, /height:\s*38px/);
  assert.doesNotMatch(premium, /margin-bottom:\s*-/);
  assert.doesNotMatch(premium, /^\s*top:\s*-?\d+px/m);
  assert.match(premium, /padding:\s*14px 16px 12px\s*!important/);
  assert.match(premium, /\.nx-workspace-close \{[\s\S]*?position:\s*relative/);
  assert.match(premium, /\.nx-workspace-close \{[\s\S]*?margin-inline-start:\s*auto/);
  assert.match(premium, /\.nx-workspace-logo \{[\s\S]*?width:\s*44px/);
});

test('client details field icons are decorative only and do not add a Notes field', () => {
  assert.match(panelSrc, /function ClientFieldDecorIcon/);
  assert.match(panelSrc, /aria-hidden="true"/);
  assert.match(panelSrc, /kind="building"/);
  assert.match(panelSrc, /kind="id-card"/);
  assert.match(panelSrc, /kind="briefcase"/);
  assert.match(panelSrc, /kind="calendar"/);
  assert.match(panelSrc, /client-field-decor-icon--status/);
  const premium = readFileSync(join(dir, '../src/styles/nx-workspace-modal-premium.css'), 'utf8');
  assert.match(premium, /\.client-field-decor-icon \{[^}]*order:\s*2;/);
  assert.match(premium, /client-field-decor-icon--status/);
  assert.doesNotMatch(panelSrc, /kind="notes"|kind="document"/);
  assert.doesNotMatch(panelSrc, /client-field-label">הערות</);
});

test('bottom month period tabs are a separate navigation system (untouched contract)', () => {
  assert.match(periodTabsSrc, /selectedPeriodKey/);
  assert.match(periodTabsSrc, /available_periods|availablePeriods/);
  assert.doesNotMatch(periodTabsSrc, /HIDDEN_WORKSPACE_NAV_TAB_KEYS|התחייבויות/);
  assert.doesNotMatch(periodTabsSrc, /nx-workspace-tabs-bar/);
});
