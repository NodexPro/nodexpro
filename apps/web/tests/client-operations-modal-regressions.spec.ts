/**
 * Client Operations modal regressions after e732170b.
 * Presentation + save-lock contract only — no tax/finance logic.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const taxesSrc = readFileSync(join(dir, '../src/components/ClientTaxesTab.tsx'), 'utf8');
const chromeSrc = readFileSync(
  join(dir, '../src/components/client-operations/ClientOperationsModalSaveChrome.tsx'),
  'utf8',
);
const notesSrc = readFileSync(join(dir, '../src/components/ClientNoteModal.tsx'), 'utf8');
const registrySrc = readFileSync(
  join(dir, '../src/components/client-operations/ClientOperationsRegistryView.tsx'),
  'utf8',
);
const taxesCss = readFileSync(join(dir, '../src/styles/nx-workspace-taxes-tab.css'), 'utf8');
const coCss = readFileSync(join(dir, '../src/styles/nx-client-operations-spreadsheet.css'), 'utf8');

test('ITA advances save does not steal the lock via file-number blur in the modal', () => {
  const advanceBlock = taxesSrc.slice(
    taxesSrc.indexOf('מקדמות — חלון מרכזי'),
    taxesSrc.indexOf('ניכויים — חלון מרכזי'),
  );
  assert.doesNotMatch(advanceBlock, /commitIncomeTaxFileNumber/);
  assert.doesNotMatch(advanceBlock, /onBlur=\{\(e\) => commitIncomeTaxFileNumber/);
  assert.match(taxesSrc, /if \(taxSave\.saving\) return/);
  assert.match(taxesSrc, /keepEditorOpen: true/);
  assert.match(taxesSrc, /update_income_tax_file_number/);
});

test('ITA advances can close after a confirmed save without trapping the overlay', () => {
  assert.match(taxesSrc, /advanceModalDismissed/);
  assert.match(taxesSrc, /dismissServerModal: 'advances'/);
  assert.match(taxesSrc, /taxCloseLocked = taxSave\.saving/);
  assert.match(taxesSrc, /disabled=\{taxCloseLocked\}/);
  assert.match(taxesSrc, /setAdvanceModalDismissed\(false\);\s*setDeductionsModalDismissed\(false\);[\s\S]*\}, \[clientId\]\)/);
  assert.match(taxesSrc, /if \(!taxTab\) return;\s*setModalDraft\(cloneSettings\(taxTab\.baseline\.settings\)\);\s*\}, \[taxTab\]\)/);
  assert.match(taxesSrc, /\(\(ui\?\.income_tax_advance_modal \?\? false\) && !advanceModalDismissed\) \|\| advanceModalOpen/);
});

test('save chrome keeps שמירה / ביטול size stable and does not inject a success row', () => {
  assert.doesNotMatch(chromeSrc, /className="nx-co-save-success"/);
  assert.match(chromeSrc, /nx-co-save-btn__check/);
  assert.match(chromeSrc, /disabled=\{saving\}/);
  assert.doesNotMatch(chromeSrc, /disabled=\{saving \|\| saved\}/);
});

test('תיק במס הכנסה uses the Taxes tab value chrome instead of a white input', () => {
  assert.match(taxesSrc, /className="nx-ws-taxes-file-number-input"/);
  assert.doesNotMatch(taxesSrc, /maxWidth: 220/);
  assert.match(taxesCss, /nx-ws-taxes-file-number-input/);
  assert.match(taxesCss, /background:\s*transparent\s*!important/);
});

test('notes modal drops the white empty block and keeps compact save chrome', () => {
  assert.doesNotMatch(notesSrc, /!children && <div className="nx-empty-note"/);
  assert.match(notesSrc, /ClientOperationsModalSaveChrome/);
  assert.match(coCss, /nx-modal\.nx-co-ops-modal \.nx-empty-note/);
  assert.match(coCss, /background:\s*transparent/);
});

test('column settings start-period field is not a white select', () => {
  assert.doesNotMatch(
    coCss,
    /nx-co-column-settings-modal[\s\S]{0,400}rgba\(255, 255, 255, 0\.96\)/,
  );
  assert.match(coCss, /nx-co-column-settings-modal \.nx-co-ni-modal__field select/);
  assert.match(registrySrc, /!beforeStart && settingsSelectedPeriods\.includes\(key\)/);
});
