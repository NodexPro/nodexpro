import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(dir, rel), 'utf8');

const premium = read('../src/styles/nx-workspace-modal-premium.css');
const nested = read('../src/styles/nx-workspace-nested-dialogs.css');
const standard = read('../src/styles/nx-deep-ocean-modal.css');
const helper = read('../src/components/glass/deep-ocean-modal.ts');
const folder = read('../src/components/ClientWorkspacePanel.tsx');

const PANEL_GRADIENT = [
  'radial-gradient(ellipse at 12% 0%, rgba(51, 116, 147, 0.34), transparent 58%)',
  'radial-gradient(ellipse at 90% 108%, rgba(19, 191, 208, 0.18), transparent 50%)',
  'linear-gradient(180deg, rgba(23, 84, 122, 0.38) 0%, rgba(16, 45, 73, 0.44) 100%)',
  '#102d49',
];

const FIELD_GRADIENT = [
  'radial-gradient(ellipse at 10% 0%, rgba(255, 255, 255, 0.22), transparent 56%)',
  'linear-gradient(180deg, rgba(51, 116, 147, 0.28) 0%, rgba(23, 84, 122, 0.16) 100%)',
];

const PRIMARY_GRADIENT = [
  'radial-gradient(ellipse at 12% 0%, rgba(255, 255, 255, 0.34), transparent 48%)',
  'linear-gradient(180deg, rgba(54, 169, 198, 0.62) 0%, rgba(19, 191, 208, 0.48) 100%)',
];

test('Client Folder Modal remains the Deep Ocean source of truth', () => {
  assert.match(folder, /className="nx-modal nx-workspace-modal"/);
  assert.match(folder, /nx-workspace-modal-premium\.css/);
  assert.match(folder, /nx-workspace-nested-dialogs\.css/);
  assert.doesNotMatch(folder, /nx-deep-ocean-modal/);
  assert.doesNotMatch(folder, /withDeepOceanModalClass/);
  assert.match(premium, /background:\s*rgba\(16, 45, 73, 0\.48\)/);
  assert.match(premium, /border-radius:\s*22px/);
  assert.match(premium, /border:\s*1px solid rgba\(54, 169, 198, 0\.62\)/);
  for (const chunk of PANEL_GRADIENT) assert.match(premium, new RegExp(chunk.replace(/[().]/g, '\\$&')));
});

test('reusable Deep Ocean modal copies folder tokens and stays opt-in', () => {
  assert.match(helper, /nx-deep-ocean-modal\.css/);
  assert.match(helper, /DEEP_OCEAN_OVERLAY_CLASS = 'nx-deep-ocean-overlay'/);
  assert.match(helper, /DEEP_OCEAN_MODAL_CLASS = 'nx-deep-ocean-modal'/);
  assert.match(standard, /:not\(\.nx-workspace-modal\)/);
  assert.match(standard, /direction:\s*inherit/);
  assert.match(standard, /inset:\s*14px 16px auto auto/);
  assert.match(premium, /inset:\s*14px 16px auto auto/);
  assert.match(standard, /text-align:\s*start/);
  assert.match(standard, /@media \(max-width: 768px\)/);
  assert.match(standard, /nx-btn-taxes-compact/);
  for (const chunk of PANEL_GRADIENT) assert.match(standard, new RegExp(chunk.replace(/[().]/g, '\\$&')));
  for (const chunk of FIELD_GRADIENT) assert.match(standard, new RegExp(chunk.replace(/[().]/g, '\\$&')));
  for (const chunk of PRIMARY_GRADIENT) assert.match(standard, new RegExp(chunk.replace(/[().]/g, '\\$&')));
});

test('nested folder dialogs keep the same ocean shell without using the opt-in class', () => {
  assert.doesNotMatch(nested, /nx-deep-ocean-modal/);
  for (const chunk of PANEL_GRADIENT) assert.match(nested, new RegExp(chunk.replace(/[().]/g, '\\$&')));
});
