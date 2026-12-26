import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeSessionShellFromModules } from '../../src/domains/auth/session-shell.pure.js';

const authRoutes = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../../src/domains/auth/auth.routes.ts'),
  'utf8',
);

const coreNav = [
  { path: '/dashboard', label: 'Dashboard', order: 0 },
  { path: '/settings', label: 'Settings', order: 10 },
  { path: '/clients', label: 'Clients', order: 25 },
];

const moduleNav = [
  { path: '/m/income', label: 'הכנסות', order: 50 },
  { path: '/m/client-operations', label: 'Nodex לקוחות', order: 60 },
];

test('income-only commercial module set returns income_only shell', () => {
  const shell = computeSessionShellFromModules({
    commercialModuleCodes: ['income'],
    permissions: ['settings:read'],
    allCoreNavItems: coreNav,
    moduleAppNavItems: moduleNav,
    incomeOnboardingComplete: true,
  });
  assert.equal(shell.shell_profile, 'income_only');
  assert.equal(shell.default_route, '/m/income');
  assert.equal(shell.income_onboarding_complete, true);
  const paths = shell.visible_nav_items.map((n) => n.path);
  assert.deepEqual(paths, ['/m/income', '/settings']);
  assert.ok(!paths.includes('/dashboard'));
  assert.ok(!paths.includes('/clients'));
});

test('invoice-only commercial module (legacy code) returns income_only shell', () => {
  const shell = computeSessionShellFromModules({
    commercialModuleCodes: ['invoice'],
    permissions: ['settings:read'],
    allCoreNavItems: coreNav,
    moduleAppNavItems: moduleNav,
    incomeOnboardingComplete: true,
  });
  assert.equal(shell.shell_profile, 'income_only');
  assert.equal(shell.default_route, '/m/income');
});

test('income-only incomplete onboarding routes to settings', () => {
  const shell = computeSessionShellFromModules({
    commercialModuleCodes: ['income'],
    permissions: [],
    allCoreNavItems: coreNav,
    moduleAppNavItems: moduleNav,
    incomeOnboardingComplete: false,
  });
  assert.equal(shell.default_route, '/settings');
  assert.equal(shell.income_onboarding_complete, false);
});

test('multiple commercial modules returns full_platform shell', () => {
  const shell = computeSessionShellFromModules({
    commercialModuleCodes: ['client-operations', 'income'],
    permissions: ['settings:read'],
    allCoreNavItems: coreNav,
    moduleAppNavItems: moduleNav,
    incomeOnboardingComplete: true,
  });
  assert.equal(shell.shell_profile, 'full_platform');
  assert.equal(shell.default_route, '/dashboard');
  const paths = shell.visible_nav_items.map((n) => n.path);
  assert.ok(paths.includes('/dashboard'));
  assert.ok(paths.includes('/m/income'));
  assert.ok(paths.includes('/m/client-operations'));
});

test('core nav label_key is preserved on the session shell', () => {
  const shell = computeSessionShellFromModules({
    commercialModuleCodes: ['client-operations', 'income'],
    permissions: ['accounting_base.view'],
    allCoreNavItems: [
      ...coreNav,
      {
        path: '/accounting-base',
        label: 'Accounting Base',
        label_key: 'nav.accountingBase',
        order: 27,
      },
    ],
    moduleAppNavItems: moduleNav,
    incomeOnboardingComplete: true,
  });
  const accounting = shell.visible_nav_items.find((item) => item.path === '/accounting-base');
  assert.equal(accounting?.label_key, 'nav.accountingBase');
});

test('auth session core nav is NavItemDto', () => {
  assert.match(authRoutes, /import type \{ NavItemDto \} from '\.\/session-shell\.pure\.js'/);
  assert.match(authRoutes, /const navItems: NavItemDto\[\] = \[\]/);
  assert.doesNotMatch(
    authRoutes,
    /const navItems: \{ path: string; label: string; order: number \}\[\]/,
  );
});

test('auth session core nav does not expose accounting-base in the menu', () => {
  assert.doesNotMatch(authRoutes, /navItems\.push\(\{ path: '\/accounting-base'/);
  assert.doesNotMatch(authRoutes, /path: '\/accounting-base'/);
  assert.match(authRoutes, /path: '\/dashboard'/);
  assert.match(authRoutes, /path: '\/settings'/);
  assert.match(authRoutes, /path: '\/users-roles'/);
  assert.match(authRoutes, /path: '\/clients'/);
  assert.match(authRoutes, /path: '\/documents'/);
  assert.match(authRoutes, /path: '\/modules'/);
  assert.match(authRoutes, /path: '\/billing'/);
});
