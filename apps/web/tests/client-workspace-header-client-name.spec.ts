/**
 * Client folder header: logo + client name from the case aggregate, close in flow.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const panel = readFileSync(join(dir, '../src/components/ClientWorkspacePanel.tsx'), 'utf8');
const modalCss = readFileSync(join(dir, '../src/styles/nx-modal.css'), 'utf8');
const premium = readFileSync(join(dir, '../src/styles/nx-workspace-modal-premium.css'), 'utf8');
const authRoutes = readFileSync(
  join(dir, '../../api/src/domains/auth/auth.routes.ts'),
  'utf8',
);

test('workspace header shows the open client name from the case aggregate on every tab', () => {
  assert.match(panel, /function WorkspaceChromeHeader/);
  assert.match(panel, /data-testid="workspace-client-name"/);
  assert.match(panel, /clientName=\{localWorkspace\.client\.client_name\}/);
  assert.doesNotMatch(panel, /workspace-logo-text-pro/);
  assert.doesNotMatch(panel, /Nodex<span className="nx-workspace-logo-text-pro">Pro<\/span>/);
});

test('workspace close stays in header flow so it cannot cover the logo', () => {
  assert.match(modalCss, /\.nx-workspace-close \{[\s\S]*?position:\s*relative/);
  assert.match(modalCss, /\.nx-workspace-close \{[\s\S]*?margin-inline-start:\s*auto/);
  assert.match(premium, /\.nx-workspace-close \{[\s\S]*?position:\s*relative/);
  assert.doesNotMatch(premium, /inset:\s*14px 16px auto auto/);
});

test('client card is slightly wider so nine top tabs can fit without a frontend-only hide', () => {
  assert.match(modalCss, /width:\s*min\(1280px,\s*calc\(100% - 32px\)\)/);
});

test('accounting-base is omitted from server core navigation only', () => {
  assert.doesNotMatch(authRoutes, /navItems\.push\(\{ path: '\/accounting-base'/);
  assert.doesNotMatch(authRoutes, /path: '\/accounting-base'/);
  assert.match(authRoutes, /path: '\/documents'/);
  assert.match(authRoutes, /path: '\/modules'/);
});
