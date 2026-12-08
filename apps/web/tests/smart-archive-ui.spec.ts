import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function read(rel: string): string {
  return readFileSync(join(root, rel), 'utf8');
}

test('Smart Archive trigger is the glasses button next to Print in Client Operations', () => {
  const layout = read('src/templates/template-1/TemplateLayout.tsx');
  const host = read('src/components/smart-archive/SmartArchiveHost.tsx');
  const header = read('src/templates/template-1/components/AppHeader.tsx');
  const coHeader = read('src/templates/template-1/components/ClientOperationsAppHeader.tsx');
  const view = read('src/components/client-operations/ClientOperationsRegistryView.tsx');
  const css = read('src/styles/nx-client-operations-spreadsheet.css');
  assert.match(layout, /SmartArchiveHost/);
  assert.match(layout, /<SmartArchiveHost>/);
  assert.doesNotMatch(header, /smartArchiveSlotRef/);
  assert.doesNotMatch(coHeader, /smartArchiveSlotRef/);
  assert.doesNotMatch(header, /smart-archive-header-slot/);
  assert.doesNotMatch(coHeader, /smart-archive-header-slot/);
  assert.match(view, /data-testid="smart-archive-trigger"/);
  assert.match(view, /nx-co-sheet__btn nx-co-sheet__btn--icon/);
  assert.match(view, /smartArchive\.title/);
  const triggerAt = view.indexOf('data-testid="smart-archive-trigger"');
  const printAt = view.indexOf('data-testid="print-control"');
  assert.ok(triggerAt > 0 && printAt > triggerAt);
  assert.ok(printAt - triggerAt < 1200);
  const triggerSlice = view.slice(triggerAt, printAt);
  assert.match(triggerSlice, /<rect /);
  assert.match(triggerSlice, /<path d="M10\.5 11\.7/);
  assert.match(css, /max-width: min\(522px, calc\(46vw - 38px\)\)/);
  assert.match(host, /useSmartArchive/);
  assert.match(host, /orgSmartArchive/);
  assert.match(host, /orgDocumentOpen/);
  assert.match(host, /orgClientFileOpen/);
  assert.doesNotMatch(host, /localStorage|sessionStorage|indexedDB/i);
  assert.match(host, /Escape/);
  assert.match(host, /smart-archive-scope/);
  assert.match(host, /page_number/);
});

test('Smart Archive chrome exists in HE/EN/RU', () => {
  const en = JSON.parse(read('src/i18n/en.json')) as { smartArchive: { title: string; idleHint: string } };
  const he = JSON.parse(read('src/i18n/he.json')) as { smartArchive: { title: string; idleHint: string } };
  const ru = JSON.parse(read('src/i18n/ru.json')) as { smartArchive: { title: string; idleHint: string } };
  assert.equal(en.smartArchive.title, 'Smart Archive');
  assert.equal(he.smartArchive.title, 'ארכיון חכם');
  assert.equal(ru.smartArchive.title, 'Умный архив');
  assert.ok(en.smartArchive.idleHint.length > 20);
  assert.ok(he.smartArchive.idleHint.length > 20);
  assert.ok(ru.smartArchive.idleHint.length > 20);
});

test('frontend does not compute access scope or empty-state copy', () => {
  const host = read('src/components/smart-archive/SmartArchiveHost.tsx');
  const modal = read('src/components/users-roles/UsersRolesModals.tsx');
  assert.match(host, /model\.scope\.label/);
  assert.match(host, /empty_state\.label/);
  assert.doesNotMatch(host, /none_full|ASSIGNED_TO_SELF|authorizedClientIds/);
  assert.match(modal, /role_options/);
  assert.match(modal, /t\('role'\)/);
});

test('Smart Archive opens idle and does not auto-search or suggest titles', () => {
  const host = read('src/components/smart-archive/SmartArchiveHost.tsx');
  const archiveCss = read('src/styles/nx-smart-archive.css');
  assert.match(host, /hasActiveSearch/);
  assert.match(host, /smart-archive-idle/);
  assert.match(host, /smartArchive\.idleHint/);
  assert.doesNotMatch(host, /suggestions_only/);
  assert.doesNotMatch(host, /model\?\.suggestions/);
  assert.doesNotMatch(host, /setTimeout\(\(\) => \{\s*if \(draft\.trim\(\)\.length >= 2/);
  assert.match(host, /ac\.abort\(\)/);
  assert.match(host, /signal: ac\.signal/);
  assert.match(host, /client-field-label/);
  assert.match(host, /archiveTypeLabel/);
  assert.match(host, /documents\.types\./);
  assert.match(host, /nx-workspace-modal/);
  assert.match(host, /nx-btn-secondary/);
  assert.match(host, /nx-workspace-logo/);
  assert.match(host, /nodexpro-logo\.png/);
  assert.match(host, /nx-workspace-logo-text-pro/);
  assert.match(host, /CLIENT_FIELD_CONTROL_STYLE/);
  assert.match(host, /appearance: 'none'/);
  assert.match(host, /background: 'transparent'/);
  assert.doesNotMatch(host, /nx-accounting-editor-modal/);
  assert.doesNotMatch(host, /nx-btn-primary/);
  assert.match(archiveCss, /font-family: Arial/);
  assert.match(archiveCss, /transform: none/);
  assert.match(archiveCss, /background: transparent !important/);
  assert.match(archiveCss, /appearance: none/);
  assert.match(archiveCss, /color-scheme: dark/);
});
