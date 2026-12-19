/**
 * הגדרות הנה״ח tab — presentation contract only (no accounting calculations).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const profileSrc = readFileSync(join(dir, '../src/components/ClientBusinessProfileTab.tsx'), 'utf8');
const accountingSrc = readFileSync(join(dir, '../src/components/ClientAccountingSettingsTab.tsx'), 'utf8');
const panelSrc = readFileSync(join(dir, '../src/components/ClientWorkspacePanel.tsx'), 'utf8');
const accountingCss = readFileSync(join(dir, '../src/styles/nx-workspace-accounting-tab.css'), 'utf8');
const taxesCss = readFileSync(join(dir, '../src/styles/nx-workspace-taxes-tab.css'), 'utf8');
const taxesSrc = readFileSync(join(dir, '../src/components/ClientTaxesTab.tsx'), 'utf8');
const premium = readFileSync(join(dir, '../src/styles/nx-workspace-modal-premium.css'), 'utf8');

test('Accounting Settings tab still renders existing business-profile fields from the aggregate', () => {
  assert.match(profileSrc, /section\.section_label/);
  assert.match(profileSrc, /section\.fields/);
  assert.match(profileSrc, /f\.group_key/);
  assert.match(profileSrc, /f\.group_label/);
  for (const key of [
    'business_domain',
    'business_activity_description',
    'business_address',
    'private_address',
    'business_operation_mode',
    'primary_customer_type',
    'is_seasonal_business',
    'peak_months',
    'business_open_date',
    'business_close_date',
  ]) {
    assert.match(profileSrc, new RegExp(`'${key}'`));
  }
  assert.match(profileSrc, /save_accounting_business_profile/);
  assert.match(profileSrc, /onCaseUpdated\(fullCase\)/);
  assert.match(profileSrc, /formatDisplayValue\(f, f\.value/);
});

test('nested business-profile editor hides peak months and close date; open date stays editable', () => {
  assert.match(profileSrc, /BUSINESS_PROFILE_EDITOR_HIDDEN_KEYS/);
  assert.match(profileSrc, /!BUSINESS_PROFILE_EDITOR_HIDDEN_KEYS\.has\(f\.key\)/);
  assert.match(profileSrc, /editorGroups/);
  assert.match(profileSrc, /'peak_months'/);
  assert.match(profileSrc, /'business_close_date'/);
  assert.doesNotMatch(
    profileSrc.slice(profileSrc.indexOf('BUSINESS_PROFILE_EDITOR_HIDDEN_KEYS'), profileSrc.indexOf('BUSINESS_PROFILE_EDITOR_HIDDEN_KEYS') + 280),
    /'business_open_date'/,
  );
  assert.match(profileSrc, /type="date"/);
  assert.match(profileSrc, /peak_months: Array\.isArray\(draft\.peak_months\)/);
  assert.match(profileSrc, /business_open_date: \(draft\.business_open_date/);
  assert.match(profileSrc, /business_close_date: \(draft\.business_close_date/);
  assert.match(profileSrc, /for \(const f of section\.fields\) init\[f\.key\] = f\.value/);
});

test('Business Profile card hides peak months via visible and formats dates like Client Details', () => {
  assert.match(profileSrc, /filter\(\(f\) => f\.visible\)/);
  assert.match(profileSrc, /function formatDateForLang/);
  assert.match(profileSrc, /if \(f\.type === 'date'\) return formatDateForLang/);
  const harness = readFileSync(join(dir, 'client-workspace-accounting-tab-harness.tsx'), 'utf8');
  assert.match(harness, /key: 'peak_months'[\s\S]*visible: false/);
  assert.match(harness, /key: 'business_open_date'[\s\S]*editable: true/);
  assert.match(harness, /key: 'business_open_date'[\s\S]*group_key: 'general_info'/);
  assert.doesNotMatch(
    harness,
    /key: 'peak_months'[\s\S]*visible: true[\s\S]*key: 'business_open_date'/,
  );
});

test('Hebrew accounting editors inherit RTL isolate bidi on native selects; LTR locales stay LTR', () => {
  assert.match(accountingSrc, /const editorDir = lang === 'he' \? 'rtl' : 'ltr'/);
  assert.match(accountingSrc, /dir=\{editorDir\}/);
  assert.match(profileSrc, /dir=\{lang === 'he' \? 'rtl' : 'ltr'\}/);
  assert.match(panelSrc, /dir=\{lang === 'he' \? 'rtl' : 'ltr'\}/);
  assert.match(accountingCss, /unicode-bidi:\s*isolate/);
  assert.doesNotMatch(accountingCss, /unicode-bidi:\s*plaintext/);
  const gridStart = accountingCss.indexOf('.nx-ws-accounting .nx-accounting-cards-grid {');
  const grid = accountingCss.slice(gridStart, gridStart + 520);
  assert.match(grid, /direction:\s*inherit/);
  assert.match(grid, /"income expense_management"/);
  assert.doesNotMatch(grid, /direction:\s*ltr/);
  assert.match(accountingCss, /max-height:\s*min\(90dvh,\s*calc\(100dvh - 24px\)\)/);
  assert.match(accountingCss, /\[dir='rtl'\] \.nx-ws-accounting \.nx-em-zones/);
  assert.match(accountingCss, /\[dir='ltr'\] \.nx-ws-accounting \.nx-em-zones/);
  assert.match(accountingCss, /\.nx-accounting-editor-modal\[dir='rtl'\] \.nx-em-modal-2col/);
  assert.match(accountingCss, /\.nx-accounting-editor-modal\[dir='ltr'\] \.nx-em-modal-2col/);
  const modalCss = readFileSync(join(dir, '../src/styles/nx-modal.css'), 'utf8');
  assert.match(modalCss, /html\[dir='rtl'\] \.nx-accounting-editor-modal select/);
  assert.match(modalCss, /html\[dir='ltr'\] \.nx-accounting-editor-modal select/);
  assert.match(modalCss, /unicode-bidi:\s*isolate/);
  assert.doesNotMatch(modalCss, /unicode-bidi:\s*plaintext/);
  const editorModalStart = modalCss.indexOf('.nx-modal.nx-accounting-editor-modal {');
  const editorModal = modalCss.slice(editorModalStart, editorModalStart + 420);
  assert.match(editorModal, /max-height:\s*min\(90dvh,\s*calc\(100dvh - 24px\)\)/);
  assert.match(editorModal, /overflow-y:\s*auto/);
  assert.doesNotMatch(editorModal, /overflow-y:\s*hidden/);
});

test('Expense Management editor keeps named commands and a harness-seeded populated modal path', () => {
  assert.match(accountingSrc, /save_accounting_expense_management_block/);
  assert.match(accountingSrc, /nx-em-modal-2col/);
  assert.match(accountingSrc, /__NX_HARNESS_EXPENSE_MODAL__/);
  assert.match(accountingSrc, /harnessShouldAutopenExpenseEditor/);
  assert.match(accountingSrc, /get\('dump'\) === 'expense-editor'/);
  assert.match(accountingSrc, /WorkspaceNestedDialogClose/);
  const nestedCss = readFileSync(join(dir, '../src/styles/nx-workspace-nested-dialogs.css'), 'utf8');
  assert.match(nestedCss, /\.nx-em-modal-2col/);
  assert.match(nestedCss, /linear-gradient\(180deg, rgba\(23, 84, 122, 0\.38\) 0%, rgba\(16, 45, 73, 0\.44\) 100%\)/);
  const harness = readFileSync(join(dir, 'client-workspace-accounting-tab-harness.tsx'), 'utf8');
  assert.match(harness, /dump=expense-editor|expense-editor/);
  assert.match(harness, /עריכת ניהול הוצאות/);
  assert.match(harness, /expense_software_password/);
});

test('Accounting income and expense summary rows render backend-owned summary_primary_entries', () => {
  assert.match(accountingSrc, /summary_primary_entries/);
  assert.match(accountingSrc, /formatAccountingSummaryPrimaryEntry/);
  assert.match(accountingSrc, /accountingSummaryPrimaryDisplayRows/);
  assert.doesNotMatch(
    accountingSrc,
    /\(b\.summary_primary_rows \?\? \[\]\)\.map\(\(row, idx\) =>/,
  );
});

test('Accounting Settings blocks stay in existing order with named commands and full-case refresh', () => {
  assert.match(accountingSrc, /blockOrder:\s*BlockKey\[\]\s*=\s*\['income',\s*'expense_management',\s*'expenses',\s*'vehicles'\]/);
  assert.match(accountingSrc, /documents.*מוסתר/);
  assert.match(accountingSrc, /moduleClientOperationsAccountingCommands/);
  assert.match(accountingSrc, /onAccountingCaseUpdated/);
  assert.match(accountingSrc, /openModal\(b\)/);
  assert.match(accountingSrc, /b\.expense_management_zones/);
  assert.match(accountingSrc, /b\.block_key === 'income'/);
  assert.match(accountingSrc, /b\.block_key === 'expenses'/);
  assert.match(accountingSrc, /b\.block_key === 'vehicles'/);
});

test('Accounting Settings premium skin is scoped to the workspace modal Accounting interior', () => {
  assert.match(profileSrc, /nx-workspace-accounting-tab\.css/);
  assert.match(accountingSrc, /nx-workspace-accounting-tab\.css/);
  assert.match(panelSrc, /className="nx-ws-accounting"/);
  assert.match(accountingCss, /\.nx-modal\.nx-workspace-modal \.nx-ws-accounting/);
  assert.match(accountingCss, /nx-ws-accounting-card/);
  assert.match(accountingCss, /nx-ws-accounting-profile-groups/);
  assert.match(accountingCss, /--nx-ws-acc-row:\s*minmax\(0,\s*0\.72fr\)\s*minmax\(8rem,\s*1\.4fr\)/);
  assert.match(accountingCss, /repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(accountingCss, /grid-template-areas:/);
  assert.match(accountingCss, /grid-area:\s*income/);
  assert.match(accountingCss, /grid-area:\s*expense_management/);
  assert.match(accountingCss, /grid-area:\s*expenses/);
  assert.match(accountingCss, /grid-area:\s*vehicles/);
  assert.match(accountingCss, /overflow-y:\s*auto/);
  assert.match(accountingCss, /nx-taxes-section-edit-btn/);
  assert.doesNotMatch(accountingCss, /grid-template-columns:\s*subgrid/);
  assert.doesNotMatch(accountingCss, /--nx-ws-acc-label-value/);
  assert.doesNotMatch(accountingCss, /overflow-wrap:\s*anywhere/);
  assert.doesNotMatch(accountingCss, /createPortal|translateY\(max\(-60px/);
});

test('Income and expense editors open from tab.block_modals and use compact NodexPro fields', () => {
  assert.match(accountingSrc, /prefetchKeys:\s*BlockKey\[\]\s*=\s*\['income',\s*'expense_management',\s*'expenses',\s*'vehicles',\s*'documents'\]/);
  assert.match(accountingSrc, /tab\.block_modals/);
  assert.doesNotMatch(accountingSrc, /moduleClientOperationsAccountingSettingsBlockModal/);
  assert.match(accountingSrc, /fromTab && fromTab\.version === block\.version/);
  assert.match(accountingSrc, /setModalOpen\(true\)/);
  assert.match(accountingSrc, /cached && cached\.version === block\.version/);
  assert.match(accountingCss, /nx-accounting-editor-modal \.client-field-box[\s\S]*rgba\(51,\s*116,\s*147/);
  assert.match(accountingCss, /caret-color:\s*#ffffff/);
  assert.match(accountingCss, /-webkit-autofill/);
  assert.match(accountingCss, /input::placeholder[\s\S]*rgba\(183,\s*217,\s*255,\s*0\.72\)/);
  assert.match(accountingSrc, /nx-income-source-list/);
  assert.match(accountingSrc, /nx-expense-source-list/);
  assert.match(accountingSrc, /nx-income-source-row/);
  assert.match(accountingCss, /nx-co-login-block/);
  assert.match(accountingCss, /grid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*1fr\)/);
  assert.match(
    accountingCss,
    /nx-income-source-row[\s\S]{0,220}nx-expense-source-row \{[\s\S]{0,120}display:\s*grid;[\s\S]{0,80}grid-template-columns:\s*minmax\(0,\s*1fr\)\s*112px;/,
  );
  assert.match(accountingCss, /nx-income-source-row__amount[\s\S]*max-width:\s*112px/);
  assert.match(accountingCss, /overflow-x:\s*hidden/);
  assert.match(accountingCss, /box-sizing:\s*border-box/);
  assert.match(accountingCss, /padding:\s*0 14px/);
  assert.match(accountingCss, /nx-co-software-secret__infield/);
  assert.match(accountingCss, /nx-co-software-secret__icon-btn/);
  assert.doesNotMatch(accountingCss, /grid-template-columns:\s*minmax\(0,\s*1fr\)\s*140px/);
  assert.match(accountingSrc, /INCOME_SOFTWARE_ACCESS_KEYS/);
  assert.match(accountingSrc, /EXPENSE_MANAGEMENT_MODAL_LEFT_KEYS/);
  assert.match(accountingSrc, /nx-co-login-block/);
  assert.match(accountingSrc, /income_software_business_identifier/);
  assert.match(accountingSrc, /nx-income-notes-col/);
  assert.doesNotMatch(accountingSrc, /setCustomFieldOwner\('income'\)/);
  assert.doesNotMatch(accountingSrc, /enterSoftwareWithAssistant/);
  assert.match(accountingSrc, /save_accounting_income_block/);
  assert.match(accountingSrc, /save_accounting_expense_management_block/);
});

test('Fixed-expense circles toggle locally and add-vehicle chrome opens before the GET', () => {
  assert.match(accountingSrc, /next\[idx\] = \{ \.\.\.next\[idx\], selected: e\.target\.checked \}/);
  assert.match(accountingSrc, /setDraft\(\(d\) => \(\{ \.\.\.d, \[f\.key\]: next \}\)\)/);
  assert.doesNotMatch(accountingSrc, /NormalizeDraft\(clientId, 'expenses'\)/);
  assert.doesNotMatch(accountingSrc, /NormalizeDraft\(clientId, 'income'\)/);
  assert.doesNotMatch(accountingSrc, /AccountingSettingsModalVisibility/);
  assert.doesNotMatch(accountingSrc, /VehicleFleetItemModalVisibility/);
  assert.match(accountingSrc, /save_accounting_fixed_expenses_block/);
  assert.match(accountingSrc, /setVehicleItemOpen\(true\)/);
  assert.match(accountingSrc, /fetchVehicleItemModal\(null\)/);
  assert.match(accountingSrc, /vehicleItemLoading && !vehicleItemModal/);
  assert.match(accountingSrc, /create_vehicle_fleet_item/);
});

test('Accounting Settings empty fleet and split rows do not use a parent two-column subgrid', () => {
  assert.match(accountingSrc, /nx-ws-accounting-empty-fleet/);
  assert.match(accountingSrc, /t\('clientOperations\.accounting\.noVehicles'\)/);
  assert.match(accountingSrc, /vehicles_yes_no/);
  assert.match(accountingSrc, /add_vehicle/);
  assert.match(accountingCss, /nx-ws-accounting-empty-fleet__message/);
  assert.match(accountingCss, /min-width:\s*12rem/);
  assert.match(accountingCss, /min-width:\s*8rem/);
  assert.match(accountingCss, /\.nx-income-table-stretch[\s\S]*display:\s*flex/);
  assert.match(accountingCss, /\.nx-income-table-row-split[\s\S]*grid-template-columns:\s*var\(--nx-ws-acc-row\)/);
  assert.doesNotMatch(accountingSrc, /nx-income-table-row-split[\s\S]{0,80}אין רכבים/);
});

test('Client Details, Taxes, portal and raise are not altered by the Accounting Settings restyle', () => {
  assert.match(panelSrc, /createPortal\(\s*overlay,\s*document\.body\s*\)/);
  assert.match(
    premium,
    /transform:\s*translateY\(\s*max\(\s*-60px,\s*calc\(\s*16px\s*-\s*50dvh\s*\+\s*50%\s*\)\s*\)\s*\)/,
  );
  assert.doesNotMatch(premium, /nx-ws-accounting/);
  assert.doesNotMatch(taxesCss, /nx-ws-accounting/);
  assert.match(taxesSrc, /client-profile-card nx-ws-taxes/);
  assert.match(panelSrc, /activeTab === 'taxes'/);
  assert.match(panelSrc, /ClientTaxesTab/);
});
