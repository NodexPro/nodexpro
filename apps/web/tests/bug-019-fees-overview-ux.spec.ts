/**
 * BUG-019 — שכ״ט overview UX only.
 * Does not change commands, aggregates, fees math, payroll, or other tabs.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(dir, rel), 'utf8');

const feesSrc = read('../src/components/ClientFeesTab.tsx');
const feesCss = read('../src/styles/nx-fees-tab.css');
const workspaceFeesCss = read('../src/styles/nx-workspace-fees-tab.css');
const nestedCss = read('../src/styles/nx-workspace-nested-dialogs.css');
const payrollSrc = read('../src/components/ClientPayrollTab.tsx');
const historySrc = read('../src/components/ClientHistoryTab.tsx');

test('BUG-019 overview keeps one full-width הסכם שכ״ט section and one editor pencil', () => {
  assert.match(feesSrc, /nx-fees-card nx-fees-agreement-overview/);
  assert.match(feesSrc, /onEdit=\{openFeesModal\}/);
  assert.equal((feesSrc.match(/onEdit=\{openFeesModal\}/g) ?? []).length, 1);
  assert.match(feesCss, /\.nx-fees-agreement-overview \{[\s\S]*width:\s*100%/);
  assert.match(feesCss, /\.nx-fees-overview-hidden \{[\s\S]*display:\s*none/);
  assert.match(workspaceFeesCss, /\.nx-fees-agreement-overview \{[\s\S]*width:\s*100%/);
});

test('BUG-019 hides included/extra overview cards without dropping editor sections or display components', () => {
  assert.match(feesSrc, /nx-fees-overview-hidden/);
  assert.match(feesSrc, /function ServicesDisplayTable/);
  assert.match(feesSrc, /section=\{feesTab\.included_services\}/);
  assert.match(feesSrc, /section=\{feesTab\.custom_services\}/);
  assert.match(feesSrc, /id="fees-modal-inc"/);
  assert.match(feesSrc, /id="fees-modal-cust"/);
  assert.match(feesSrc, /id="fees-modal-discount"/);
  assert.match(feesSrc, /id="fees-modal-renewal"/);
  assert.match(feesSrc, /add_fee_service_line/);
  assert.match(feesSrc, /add_custom_fee_service_line/);
  assert.match(feesSrc, /update_fee_agreement/);
});

test('BUG-019 fees editor keeps header, close, and save visible while body scrolls', () => {
  assert.match(feesSrc, /nx-fees-agreement-editor-modal/);
  assert.match(feesSrc, /nx-fees-agreement-editor-overlay/);
  assert.match(feesSrc, /className="nx-modal-close"/);
  assert.match(feesSrc, /clientOperations\.save/);
  assert.match(feesSrc, /feesEditorBodyRef/);
  assert.match(feesSrc, /scrollTo\(0, 0\)/);
  assert.match(
    feesCss,
    /\.nx-fees-agreement-editor-modal \{[\s\S]*max-height:\s*calc\(100dvh - 32px\)/,
  );
  assert.match(
    workspaceFeesCss,
    /:has\(\.nx-fees-agreement-editor-overlay\)[\s\S]*transform:\s*none/,
  );
  assert.match(
    workspaceFeesCss,
    /\.nx-fees-agreement-editor-modal \{[\s\S]*max-height:\s*calc\(100dvh - 32px\)[\s\S]*overflow:\s*hidden/,
  );
  assert.doesNotMatch(
    workspaceFeesCss,
    /\.nx-ws-fees \.nx-fees-agreement-editor-modal \{[\s\S]*max-height:\s*100%/,
  );
  assert.match(
    workspaceFeesCss,
    /\.nx-fees-agreement-editor-modal \.nx-modal-header[\s\S]*flex-shrink:\s*0/,
  );
  assert.match(
    workspaceFeesCss,
    /\.nx-fees-agreement-editor-modal \.nx-modal-footer[\s\S]*flex-shrink:\s*0/,
  );
  assert.match(
    workspaceFeesCss,
    /\.nx-fees-agreement-editor-modal \.nx-fees-editor-modal-body \{[\s\S]*flex:\s*0 1 auto[\s\S]*max-height:\s*none[\s\S]*overflow-y:\s*auto/,
  );
  assert.match(feesCss, /width:\s*min\(1120px/);
  assert.match(workspaceFeesCss, /width:\s*min\(1120px/);
});

test('BUG-019 does not change fees commands, payroll/history editors, or nested dialog contract', () => {
  assert.match(feesSrc, /moduleClientOperationsFeesCommands/);
  assert.doesNotMatch(feesSrc, /method:\s*'PATCH'/);
  assert.doesNotMatch(payrollSrc, /nx-fees-agreement-editor-modal/);
  assert.doesNotMatch(historySrc, /nx-fees-agreement-editor-modal/);
  assert.match(payrollSrc, /nx-fees-editor-modal/);
  assert.match(nestedCss, /\.nx-modal\.nx-workspace-modal \.nx-fees-editor-modal\.nx-payroll-editor-modal--compact/);
  assert.doesNotMatch(workspaceFeesCss, /createPortal|translateY\(max\(-60px/);
});
