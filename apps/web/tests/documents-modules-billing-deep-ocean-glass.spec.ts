/**
 * Documents, Modules, Billing page glass — Dashboard / Settings tokens.
 * Layout, commands, aggregates, and modals stay unchanged.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(dir, rel), 'utf8');

const docsCss = read('../src/styles/nx-documents.css');
const modulesCss = read('../src/styles/nx-modules-showcase.css');
const billingCss = read('../src/styles/nx-billing.css');
const settingsCss = read('../src/styles/nx-settings-deep-ocean.css');
const dashCss = read('../src/styles/nx-dashboard.css');
const docsSrc = read('../src/pages/Documents.tsx');
const modulesSrc = read('../src/pages/Modules.tsx');
const billingSrc = read('../src/pages/Billing.tsx');
const ownerPaymentsSrc = read('../src/pages/PlatformOwnerPaymentsPage.tsx');

const glassCardBlock = (css: string, selector: string) =>
  css.match(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{[\\s\\S]*?\\n\\}`))?.[0] ?? '';

const docsCard = glassCardBlock(docsCss, '.nx-documents.nx-documents--deep-ocean .nx-glass-card:not(.nx-glass-modal)');
const modulesCard = glassCardBlock(modulesCss, '.nx-modules.nx-modules--deep-ocean .nx-glass-card:not(.nx-glass-modal)');
const billingCard = glassCardBlock(billingCss, '[data-testid="nx-billing"].nx-billing .nx-glass-card:not(.nx-glass-modal)');

function assertDashboardGlass(block: string, label: string) {
  assert.match(block, /linear-gradient\(180deg, rgba\(255, 255, 255, 0\.1\) 0%, transparent 28%\)/, label);
  assert.match(block, /radial-gradient\(ellipse at 12% 0%, rgba\(51, 116, 147, 0\.34\)/, label);
  assert.match(block, /radial-gradient\(ellipse at 90% 108%, rgba\(19, 191, 208, 0\.18\)/, label);
  assert.match(block, /linear-gradient\(180deg, rgba\(23, 84, 122, 0\.38\) 0%, rgba\(16, 45, 73, 0\.44\) 100%\)/, label);
  assert.match(block, /rgba\(16, 45, 73, 0\.62\)/, label);
  assert.match(block, /border: 1px solid rgba\(54, 169, 198, 0\.62\)/, label);
  assert.match(block, /backdrop-filter: blur\(18px\)/, label);
}

test('Documents list cards reuse Dashboard Deep Ocean glass without restyling modals', () => {
  assert.match(docsSrc, /nx-documents nx-documents--deep-ocean nx-office-ocean/);
  assert.match(docsSrc, /data-testid="nx-documents"/);
  assertDashboardGlass(docsCard, 'documents card');
  assert.match(docsCss, /\.nx-glass-card:not\(\.nx-glass-modal\)::before/);
  assert.match(docsCss, /tbody tr\.is-clickable:hover td \{[\s\S]*rgba\(19, 191, 208, 0\.12\)/);
  assert.doesNotMatch(docsCss, /nx-glass-modal \{/);
  assert.doesNotMatch(docsSrc, /method: 'PATCH'/);
});

test('Documents toolbar and table layout tokens stay in place', () => {
  assert.match(docsCss, /\.nx-documents--deep-ocean \.nx-glass-toolbar \.nx-glass-btn,[\s\S]*padding:\s*8px 16px/);
  assert.match(docsCss, /\.nx-documents--deep-ocean \.nx-glass-toolbar \.nx-glass-input \{[\s\S]*height:\s*34px/);
  assert.match(docsSrc, /uploadOrganizationDocumentFile/);
  assert.match(docsSrc, /includeArchived/);
});

test('Modules cards and banners reuse Dashboard glass and keep the 45/55 grid', () => {
  assert.match(modulesSrc, /nx-modules nx-modules--deep-ocean/);
  assert.doesNotMatch(modulesSrc, /nx-office-ocean/);
  assertDashboardGlass(modulesCard, 'modules card');
  assert.match(modulesCss, /\.nx-modules--deep-ocean \.nx-modules-banner \{[\s\S]*backdrop-filter: blur\(18px\)/);
  assert.match(modulesCss, /grid-template-columns:\s*minmax\(0, 45%\) minmax\(0, 55%\)/);
  assert.match(modulesCss, /@media \(max-width: 860px\)/);
  assert.match(modulesCss, /\.nx-glass-card:not\(\.nx-glass-modal\)/);
  assert.doesNotMatch(modulesCss, /\.nx-glass-modal \{/);
  assert.match(modulesSrc, /createPortal|GlassModal/);
  assert.match(modulesSrc, /orgModuleActivate/);
  assert.doesNotMatch(modulesSrc, /method: 'PATCH'/);
});

test('Billing office page reuses Dashboard glass without touching Owner Payments or money', () => {
  assert.match(billingSrc, /data-testid="nx-billing"/);
  assert.match(ownerPaymentsSrc, /data-testid="owner-payments"/);
  assertDashboardGlass(billingCard, 'billing card');
  assert.match(billingCss, /\[data-testid="nx-billing"\]\.nx-billing \.nx-billing__tabs \{[\s\S]*backdrop-filter: blur\(18px\)/);
  assert.match(billingCss, /\[data-testid="nx-billing"\]\.nx-billing \.nx-billing-staff-kpi \{[\s\S]*backdrop-filter: blur\(18px\)/);
  assert.match(billingCss, /grid-template-columns: repeat\(6, minmax\(0, 1fr\)\)/);
  assert.match(billingCss, /overflow-x: auto/);
  assert.match(billingCss, /position: sticky/);
  assert.match(settingsCss, /:not\(\.nx-billing\):not\(\.nx-owner-taxes\) \.nx-glass-card/);
  assert.doesNotMatch(billingCss, /data-testid="owner-payments"/);
  assert.doesNotMatch(billingCss, /\.nx-glass-modal \{/);
  assert.doesNotMatch(billingSrc, /vat_rate \*|1\.18|priceAmount\s*\+/);
  assert.match(billingSrc, /orgBillingWorkspace/);
});

test('Dashboard glass tokens remain the source recipe', () => {
  assert.match(dashCss, /\.nx-dashboard-card \{[\s\S]*backdrop-filter: blur\(18px\)/);
  assert.match(dashCss, /\.nx-dashboard-card \{[\s\S]*rgba\(51, 116, 147, 0\.34\)/);
});
