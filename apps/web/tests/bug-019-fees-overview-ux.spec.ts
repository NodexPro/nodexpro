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
const taxesCss = read('../src/styles/nx-workspace-taxes-tab.css');
const profileCss = read('../src/styles/nx-workspace-modal-premium.css');

test('BUG-019 overview keeps one full-width compact הסכם שכ״ט section and one editor pencil', () => {
  assert.match(feesSrc, /nx-fees-card nx-fees-agreement-overview/);
  assert.match(feesSrc, /onEdit=\{openFeesModal\}/);
  assert.equal((feesSrc.match(/onEdit=\{openFeesModal\}/g) ?? []).length, 1);
  assert.match(feesCss, /\.nx-fees-agreement-overview \{[\s\S]*width:\s*100%/);
  assert.match(feesCss, /\.nx-fees-agreement-overview \.nx-fees-summary-lines \{[\s\S]*grid-template-columns:\s*repeat\(3/);
  assert.match(workspaceFeesCss, /\.nx-fees-agreement-overview \{[\s\S]*width:\s*100%/);
});

test('BUG-019 returns included/extra services to the middle of the overview', () => {
  assert.match(feesSrc, /nx-fees-overview-services/);
  assert.doesNotMatch(feesSrc, /nx-fees-overview-hidden/);
  assert.doesNotMatch(feesCss, /nx-fees-overview-hidden/);
  assert.match(feesSrc, /function ServicesDisplayTable/);
  assert.match(feesSrc, /section=\{feesTab\.included_services\}/);
  assert.match(feesSrc, /section=\{feesTab\.custom_services\}/);
  const includedAt = feesSrc.indexOf('section={feesTab.included_services}');
  const customAt = feesSrc.indexOf('section={feesTab.custom_services}');
  const lowerAt = feesSrc.indexOf('nx-fees-overview-lower');
  assert.ok(includedAt > 0 && customAt > includedAt && lowerAt > customAt);
  assert.match(feesSrc, /id="fees-modal-inc"/);
  assert.match(feesSrc, /id="fees-modal-cust"/);
  assert.match(feesSrc, /id="fees-modal-discount"/);
  assert.match(feesSrc, /id="fees-modal-renewal"/);
  assert.match(feesSrc, /add_fee_service_line/);
  assert.match(feesSrc, /add_custom_fee_service_line/);
  assert.match(feesSrc, /update_fee_agreement/);
});

test('BUG-019 keeps compact financial blocks below services without a discarded layout', () => {
  assert.match(feesSrc, /nx-fees-grid nx-fees-overview-lower/);
  const financialAt = feesSrc.indexOf('feesTab.financial_summary.card_title_key');
  const priceAt = feesSrc.indexOf('feesTab.price_history.section_anchor_id');
  const servicesAt = feesSrc.indexOf('nx-fees-overview-services');
  assert.ok(servicesAt > 0 && financialAt > servicesAt && priceAt > financialAt);
  assert.match(feesCss, /\.nx-fees-container \{[\s\S]*gap:\s*10px/);
  assert.match(feesCss, /\.nx-fees-grid \{[\s\S]*gap:\s*10px/);
});

test('BUG-019 reuses client-card glass tokens and does not invent a saturated cyan rail', () => {
  assert.match(
    profileCss,
    /radial-gradient\(ellipse at 12% 0%, rgba\(51, 116, 147, 0\.34\), transparent 58%\)/,
  );
  assert.match(
    workspaceFeesCss,
    /radial-gradient\(ellipse at 12% 0%, rgba\(51, 116, 147, 0\.34\), transparent 58%\)/,
  );
  assert.match(workspaceFeesCss, /border:\s*1px solid rgba\(54, 169, 198, 0\.62\)/);
  assert.doesNotMatch(
    workspaceFeesCss,
    /linear-gradient\(180deg, rgba\(54, 169, 198, 0\.28\) 0%, rgba\(19, 191, 208, 0\.16\) 100%\)/,
  );
  assert.doesNotMatch(taxesCss, /nx-fees-agreement-overview/);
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

test('fees agreement editor keeps four contract fields on one compact desktop row', () => {
  assert.match(
    feesSrc,
    /\['has_agreement',\s*'agreement_start_date',\s*'agreement_end_date',\s*'agreement_status'\]/,
  );
  assert.doesNotMatch(feesSrc, /\['has_agreement'\],/);
  assert.match(feesSrc, /nx-fees-modal-agreement-row--compact-4/);
  assert.match(feesCss, /\.nx-fees-modal-agreement-row--compact-4 \{/);
  assert.match(feesSrc, /update_fee_agreement/);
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
