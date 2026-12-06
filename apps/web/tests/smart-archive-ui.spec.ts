import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function read(rel: string): string {
  return readFileSync(join(root, rel), 'utf8');
}

test('Smart Archive is a global chrome control and does not persist search locally', () => {
  const layout = read('src/templates/template-1/TemplateLayout.tsx');
  const host = read('src/components/smart-archive/SmartArchiveHost.tsx');
  const header = read('src/templates/template-1/components/AppHeader.tsx');
  const co = read('src/templates/template-1/components/ClientOperationsAppHeader.tsx');
  assert.match(layout, /SmartArchiveHost/);
  assert.match(header, /smartArchiveSlotRef/);
  assert.match(co, /smartArchiveSlotRef/);
  assert.match(host, /orgSmartArchive/);
  assert.match(host, /orgDocumentOpen/);
  assert.match(host, /orgClientFileOpen/);
  assert.doesNotMatch(host, /localStorage|sessionStorage|indexedDB/i);
  assert.match(host, /Escape/);
  assert.match(host, /smart-archive-scope/);
});

test('Smart Archive chrome exists in HE/EN/RU', () => {
  const en = JSON.parse(read('src/i18n/en.json')) as { smartArchive: { title: string } };
  const he = JSON.parse(read('src/i18n/he.json')) as { smartArchive: { title: string } };
  const ru = JSON.parse(read('src/i18n/ru.json')) as { smartArchive: { title: string } };
  assert.equal(en.smartArchive.title, 'Smart Archive');
  assert.equal(he.smartArchive.title, 'ארכיון חכם');
  assert.equal(ru.smartArchive.title, 'Умный архив');
});

test('frontend does not compute access scope or empty-state copy', () => {
  const host = read('src/components/smart-archive/SmartArchiveHost.tsx');
  assert.match(host, /model\.scope\.label/);
  assert.match(host, /empty_state\.label/);
  assert.doesNotMatch(host, /none_full|ASSIGNED_TO_SELF|authorizedClientIds/);
});
