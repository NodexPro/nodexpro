/**
 * Organization Settings Deep Ocean glass — /settings only, layout tokens unchanged.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const settingsSrc = readFileSync(join(dir, '../src/pages/Settings.tsx'), 'utf8');
const settingsCss = readFileSync(join(dir, '../src/styles/nx-settings-deep-ocean.css'), 'utf8');
const dashCss = readFileSync(join(dir, '../src/styles/nx-dashboard.css'), 'utf8');
const folderCss = readFileSync(join(dir, '../src/styles/nx-workspace-modal-premium.css'), 'utf8');

const settingsCard = settingsCss.match(
  /\.nx-settings\.nx-settings-deep-ocean:not\(\.nx-billing\):not\(\.nx-owner-taxes\) \.nx-glass-card \{[\s\S]*?\n\}/,
)?.[0] ?? '';

test('Settings /settings cards reuse Dashboard Deep Ocean glass tokens', () => {
  assert.match(settingsSrc, /data-testid="nx-settings"/);
  assert.match(settingsSrc, /nx-glass-card nx-settings-pair-card/);
  assert.match(settingsCss, /backdrop-filter: blur\(18px\)/);
  assert.match(settingsCard, /linear-gradient\(180deg, rgba\(255, 255, 255, 0\.1\) 0%, transparent 28%\)/);
  assert.match(settingsCard, /radial-gradient\(ellipse at 12% 0%, rgba\(51, 116, 147, 0\.34\)/);
  assert.match(settingsCard, /radial-gradient\(ellipse at 90% 108%, rgba\(19, 191, 208, 0\.18\)/);
  assert.match(settingsCard, /linear-gradient\(180deg, rgba\(23, 84, 122, 0\.38\) 0%, rgba\(16, 45, 73, 0\.44\) 100%\)/);
  assert.match(settingsCard, /rgba\(16, 45, 73, 0\.62\)/);
  assert.match(settingsCard, /border: 1px solid rgba\(54, 169, 198, 0\.62\)/);
  assert.match(dashCss, /\.nx-dashboard-card \{[\s\S]*rgba\(51, 116, 147, 0\.34\)/);
  assert.match(dashCss, /\.nx-dashboard-card \{[\s\S]*backdrop-filter: blur\(18px\)/);
  assert.match(folderCss, /rgba\(54, 169, 198, 0\.62\)/);
});

test('Settings glass does not restyle Dashboard, folder modal, Billing, or Owner Taxes cards', () => {
  assert.doesNotMatch(settingsCss, /nx-deep-ocean-modal/);
  assert.doesNotMatch(settingsCss, /\.nx-dashboard-card/);
  assert.doesNotMatch(settingsCss, /\.nx-workspace-modal/);
  assert.match(settingsCss, /:not\(\.nx-billing\):not\(\.nx-owner-taxes\) \.nx-glass-card/);
  assert.match(settingsCss, /\.nx-settings-deep-ocean \.nx-glass-card \{[\s\S]*rgba\(248, 252, 255, 0\.2\)/);
  assert.doesNotMatch(dashCss, /nx-settings-deep-ocean/);
});

test('Settings layout tokens stay in place after glass restyle', () => {
  assert.match(settingsCss, /\.nx-settings-pair \{[\s\S]*grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(settingsCss, /\.nx-settings-pair \{[\s\S]*gap:\s*16px 28px/);
  assert.match(settingsCss, /\.nx-settings-pair-card \{[\s\S]*padding:\s*14px 18px/);
  assert.match(settingsCss, /\.nx-settings-identity-table \{[\s\S]*grid-template-columns:\s*minmax\(7\.5rem, 38%\) minmax\(0, 1fr\)/);
  assert.match(settingsCss, /\.nx-settings-grid \{[\s\S]*grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(settingsCss, /\.nx-glass-input,[\s\S]*height:\s*34px/);
  assert.match(settingsCss, /\.nx-glass-btn \{[\s\S]*padding:\s*8px 20px/);
  assert.match(settingsCss, /border-radius:\s*14px/);
  assert.doesNotMatch(settingsSrc, /orgCountrySettings/);
});
