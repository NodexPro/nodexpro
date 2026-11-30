/**
 * Users & Clients page glass — Dashboard / Settings tokens, layout unchanged, modals untouched.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(dir, rel), 'utf8');

const urCss = read('../src/components/users-roles/UsersRoles.css');
const clientsCss = read('../src/styles/nx-clients.css');
const dashCss = read('../src/styles/nx-dashboard.css');
const urSrc = read('../src/pages/UsersRoles.tsx');
const clientsSrc = read('../src/pages/Clients.tsx');

test('Users page sheets reuse Dashboard Deep Ocean glass without restyling modals', () => {
  assert.match(urCss, /\.nx-ur-sheet \{[\s\S]*backdrop-filter: blur\(18px\)/);
  assert.match(urCss, /\.nx-ur-sheet \{[\s\S]*rgba\(51, 116, 147, 0\.34\)/);
  assert.match(urCss, /\.nx-ur-owner \{[\s\S]*backdrop-filter: blur\(18px\)/);
  assert.match(urCss, /\.nx-ur-invite-form \{[\s\S]*backdrop-filter: blur\(18px\)/);
  assert.match(urCss, /\.nx-ur-seats \{[\s\S]*backdrop-filter: blur\(18px\)/);
  assert.match(dashCss, /\.nx-dashboard-card \{[\s\S]*backdrop-filter: blur\(18px\)/);
  assert.match(urCss, /\.nx-ur-modal \{[\s\S]*backdrop-filter: blur\(12px\)/);
  assert.match(urCss, /\.nx-ur-modal \{[\s\S]*rgba\(248, 252, 255, 0\.2\)/);
  assert.doesNotMatch(urCss, /nx-deep-ocean-modal/);
  assert.match(urSrc, /className="nx-ur-sheet"/);
  assert.match(urSrc, /className="nx-ur-owner"/);
});

test('Users layout tokens stay in place after glass restyle', () => {
  assert.match(urCss, /\.nx-ur-sheet \{[\s\S]*border-radius:\s*14px/);
  assert.match(urCss, /\.nx-ur-owner \{[\s\S]*padding:\s*16px 20px/);
  assert.match(urCss, /\.nx-ur-owner \{[\s\S]*min-height:\s*72px/);
  assert.match(urCss, /\.nx-ur-table th,[\s\S]*padding:\s*6px 12px/);
  assert.match(urCss, /\.nx-ur-invite-form__email \{[\s\S]*max-width:\s*220px/);
  assert.match(urCss, /\.nx-ur-seats \{[\s\S]*padding:\s*14px 16px/);
});

test('Clients page cards and table use scoped Deep Ocean glass', () => {
  assert.match(clientsSrc, /nx-clients--deep-ocean/);
  assert.match(clientsCss, /> \.nx-glass-card:not\(\.nx-clients-modal\) \{[\s\S]*backdrop-filter: blur\(18px\)/);
  assert.match(clientsCss, /> \.nx-glass-card:not\(\.nx-clients-modal\) \{[\s\S]*rgba\(51, 116, 147, 0\.34\)/);
  assert.match(clientsCss, /\.nx-clients\.nx-clients--deep-ocean \.nx-clients-pager \{[\s\S]*backdrop-filter: blur\(18px\)/);
  const modalCard = clientsCss.match(/\.nx-clients-modal \{[\s\S]*?\n\}/)?.[0] ?? '';
  assert.match(modalCard, /max-height:/);
  assert.doesNotMatch(modalCard, /blur\(18px\)/);
});

test('Clients Excel layout tokens stay in place after glass restyle', () => {
  assert.match(clientsCss, /\.nx-clients-table \{[\s\S]*min-width:\s*980px/);
  assert.match(clientsCss, /\.nx-clients-table-wrap \{[\s\S]*overflow-x:\s*auto/);
  assert.match(clientsCss, /\.nx-clients-table-wrap \{[\s\S]*max-height:\s*min\(62vh, 640px\)/);
  assert.match(clientsCss, /inset-inline-start:\s*44px/);
  assert.match(clientsCss, /\.nx-clients-toolbar__row \{[\s\S]*flex-wrap:\s*nowrap/);
  assert.match(clientsCss, /\.nx-clients-pager \{[\s\S]*padding:\s*10px 12px/);
  assert.match(clientsSrc, /data-testid="clients-pagination"/);
});
