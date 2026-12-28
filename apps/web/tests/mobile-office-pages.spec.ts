/**
 * Mobile office pages ≤768px — presentation only.
 * Desktop markup, commands, RBAC and aggregates stay unchanged.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(dir, rel), 'utf8');

const mobile = read('../src/styles/nx-mobile-office.css');
const clientsSrc = read('../src/pages/Clients.tsx');
const usersSrc = read('../src/pages/UsersRoles.tsx');
const documentsSrc = read('../src/pages/Documents.tsx');
const modulesSrc = read('../src/pages/Modules.tsx');
const billingSrc = read('../src/pages/Billing.tsx');
const en = read('../src/i18n/en.json');
const he = read('../src/i18n/he.json');
const bundled = read('../../api/src/domains/platform-localization/bundled-ui-catalog.ts');
const coShell = read('../src/styles/nx-client-operations-shell.css');
const coMobile = read('../src/styles/nx-client-operations-spreadsheet.css');

const mobile768 = mobile.slice(mobile.indexOf('@media (max-width: 768px)'));

test('mobile shell uses equal gutters and header-only hamburger clearance', () => {
  assert.match(mobile768, /--t1-mobile-gutter:\s*10px/);
  assert.match(mobile768, /--t1-mobile-header-clearance:\s*52px/);
  assert.match(mobile768, /padding-inline:\s*var\(--t1-mobile-gutter\)/);
  assert.doesNotMatch(mobile768, /padding-inline-end:\s*52px/);
  const pageMainRule =
    mobile768.match(
      /\.t1-pageMain,[\s\S]*?\.t1-appShell--client-operations:not\(\.t1-appShell--general\) \.t1-pageMain,[\s\S]*?padding-inline:\s*var\(--t1-mobile-gutter\);[\s\S]*?\}/,
    )?.[0] ?? '';
  assert.match(pageMainRule, /padding-inline:\s*var\(--t1-mobile-gutter\)/);
  assert.doesNotMatch(pageMainRule, /padding-left:\s*52px/);
  assert.match(mobile768, /\.nx-ur-page__head,[\s\S]*padding-left:\s*calc\(var\(--t1-mobile-header-clearance\)/);
  assert.match(mobile768, /\.nx-co-app-header \{[\s\S]*padding-left:\s*var\(--t1-mobile-header-clearance\)/);
  assert.match(mobile768, /html\[dir='rtl'\] \.t1-mobile-nav-toggle/);
  assert.match(mobile768, /overflow-x:\s*visible/);
  const pagesBlock = mobile768.match(/\.nx-ur-page,[\s\S]*?\.nx-co-route \{[\s\S]*?\}/)?.[0] ?? '';
  assert.match(pagesBlock, /\.nx-ur-page,/);
  assert.doesNotMatch(pagesBlock, /overflow-x:\s*hidden/);
});

test('mobile shell unlocks document vertical scroll and does not trap the CO fill-chain', () => {
  const htmlRule =
    mobile768.match(
      /html:has\(\.t1-appShell\),[\s\S]*?body:has\(\.t1-appShell--client-operations \.nx-co-sheet\) \{[\s\S]*?\}/,
    )?.[0] ?? '';
  assert.match(htmlRule, /height:\s*auto/);
  assert.match(htmlRule, /overflow-y:\s*auto/);
  assert.match(htmlRule, /overflow-x:\s*clip/);
  assert.match(htmlRule, /touch-action:\s*pan-y/);
  assert.doesNotMatch(htmlRule, /overflow:\s*hidden/);
  assert.match(
    mobile768,
    /\.t1-appShell--client-operations:has\(\.nx-co-sheet\) \.t1-pageMain > div > \.nx-co-route \{[\s\S]*overflow-y:\s*visible/,
  );
  assert.match(mobile768, /min-height:\s*min-content/);
  assert.match(coMobile, /\.nx-co-sheet\.is-mobile-workspace,[\s\S]*overflow-y:\s*visible/);
  const mobileSheet = coMobile.slice(coMobile.indexOf('@media (max-width: 768px)'));
  assert.doesNotMatch(mobileSheet, /\.nx-co-sheet\.is-mobile-workspace \{\s*overflow-y:\s*auto/);
});

test('mobile office pages drop the 56px shell gutter and keep header hamburger clearance', () => {
  assert.match(
    mobile768,
    /\.t1-appShell--client-operations:not\(\.t1-appShell--general\) \.t1-pageMain,[\s\S]*padding-top:\s*8px/,
  );
  assert.match(
    mobile768,
    /\.t1-appShell--client-operations:has\(\.nx-co-app-header\) \.t1-pageMain,[\s\S]*padding-top:\s*0/,
  );
  assert.match(coShell, /padding-top:\s*56px/);
  const mobileShell = coShell.slice(coShell.indexOf('@media (max-width: 768px)'));
  assert.match(mobileShell, /padding-left:\s*52px/);
  assert.match(mobileShell, /overflow:\s*visible/);
});

test('Deep Ocean mobile buttons share compact height, radius and type', () => {
  assert.match(mobile768, /\.nx-glass-btn,[\s\S]*min-height:\s*36px/);
  assert.match(mobile768, /\.nx-billing \.nx-glass-btn,[\s\S]*border-radius:\s*6px/);
  assert.match(mobile768, /\.nx-billing__tab \{[\s\S]*min-height:\s*36px/);
  assert.match(mobile768, /font-size:\s*14px/);
  assert.match(mobile768, /font-weight:\s*600/);
  assert.match(mobile768, /\.nx-ur-btn--primary\.nx-btn,[\s\S]*height:\s*auto/);
  assert.match(mobile768, /\.nx-ur-btn--primary\.nx-btn,[\s\S]*white-space:\s*normal/);
  assert.match(mobile768, /\.nx-ur-btn--primary\.nx-btn,[\s\S]*justify-content:\s*center/);
});

test('Users & Roles keep aggregate actions and add labeled mobile field rows', () => {
  assert.match(usersSrc, /fetchUsersRolesAggregate/);
  assert.match(usersSrc, /available_actions\.invite_member/);
  assert.match(usersSrc, /available_actions\.edit_profile/);
  assert.match(usersSrc, /data-label=\{T\('name'\)\}/);
  assert.match(usersSrc, /nx-ur-td--mobile-only/);
  assert.match(usersSrc, /o\.role\.label/);
  assert.match(usersSrc, /o\.client_access\.summary/);
  assert.match(mobile, /\.nx-ur-td--mobile-only \{\s*display:\s*none/);
  assert.match(mobile768, /\.nx-ur-td--mobile-only \{[\s\S]*display:\s*grid/);
});

test('Clients mobile is view-only search + compact list with desktop hint', () => {
  assert.match(clientsSrc, /nx-office-desktop-only/);
  assert.match(clientsSrc, /clients\.mobileDesktopOnly/);
  assert.match(clientsSrc, /clients-mobile-desktop-only/);
  assert.match(clientsSrc, /clients\.searchPlaceholder/);
  assert.doesNotMatch(clientsSrc, /matchMedia\('\(max-width: 768px\)'\)/);
  assert.match(mobile768, /\.nx-office-desktop-only,[\s\S]*display:\s*none/);
  assert.match(mobile768, /\.nx-clients-table__check,[\s\S]*display:\s*none/);
  assert.match(mobile768, /\.nx-clients-bulk,[\s\S]*display:\s*none/);
  assert.match(en, /"mobileDesktopOnly": "To work and access the full version of the system, please switch to the desktop version\."/);
  assert.match(he, /"mobileDesktopOnly": "לצורך עבודה וגישה לגרסה המלאה של המערכת, יש לעבור לגרסת המחשב\."/);
  assert.match(bundled, /clients\.mobileDesktopOnly": "To work and access the full version of the system/);
  assert.match(bundled, /clients\.mobileDesktopOnly": "לצורך עבודה וגישה לגרסה המלאה של המערכת/);
  assert.match(clientsSrc, /orgClients\(/);
  assert.match(clientsSrc, /create_client/);
});

test('Documents compact rows localize uploaded and ellipsize titles', () => {
  assert.match(documentsSrc, /documents\.lifecycle\.\$\{state\}/);
  assert.match(documentsSrc, /className="nx-doc-title"/);
  assert.match(documentsSrc, /title=\{d\.title/);
  assert.match(he, /"uploaded": "הועלה"/);
  assert.match(en, /"uploaded": "Uploaded"/);
  assert.match(bundled, /documents\.lifecycle\.uploaded": "הועלה"/);
  assert.match(mobile768, /\.nx-doc-title \{[\s\S]*overflow-wrap:\s*anywhere/);
  assert.match(documentsSrc, /orgDocuments\(/);
});

test('Modules and Billing load mobile office CSS without changing finance commands', () => {
  assert.match(modulesSrc, /nx-mobile-office\.css/);
  assert.match(billingSrc, /nx-mobile-office\.css/);
  assert.match(billingSrc, /orgBillingCommand/);
  assert.match(modulesSrc, /orgModuleActivate/);
  assert.doesNotMatch(modulesSrc, /nx-office-ocean/);
});

test('Client Operations mobile header and 1:1 KPI rules remain', () => {
  assert.match(coShell, /nx-co-app-header__title-wrap \{[\s\S]*display:\s*inline-flex/);
  assert.match(coMobile, /aspect-ratio:\s*1\s*\/\s*1/);
});
