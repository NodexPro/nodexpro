/**
 * Stage 5.6 — Users & Roles owner management.
 * Pure rules + source contracts (no live Supabase env). Database behaviour of migration 187 is
 * validated separately on a disposable PostgreSQL.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildClientAccessProjection,
  buildModuleAccessProjection,
  computeMemberActions,
  hasCloseAccessBlockers,
  normalizeMemberProfileInput,
  normalizeOptionalText,
  resolveInvitationStatus,
  resolveMemberDisplayName,
  resolveMemberStatus,
  resolveRoleLabel,
  toDateOnly,
} from '../../src/domains/memberships/users-roles.pure.js';
import {
  classifyModule,
  projectModuleAssignability,
  type ModuleCatalogRow,
} from '../../src/domains/modules/member-module-assignability.pure.js';
import {
  buildClientAccessPayload,
  buildModuleAccessPayload,
  fillCount,
  filterCatalogClients,
  initialModuleDraft,
  toggleSelected,
  uiText,
} from '../../../web/src/components/users-roles/users-roles-selection.pure.js';
import {
  buildUsersRolesUi,
  closeAccessBlockedMessageFor,
  resolveUsersRolesLocale,
  resolveUsersRolesPresentation,
  USERS_ROLES_TEXT,
} from '../../src/domains/memberships/users-roles-locale.pure.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const readRepo = (rel: string): string => readFileSync(join(root, rel), 'utf8');
const api = (rel: string): string => readRepo(`apps/api/src/${rel}`);
const web = (rel: string): string => readRepo(`apps/web/src/${rel}`);

const OWNER = { actorRoleCode: 'owner', actorCanWriteMembers: true, actorCanRevokeAccess: true, actorUserId: 'u-owner' };
const ADMIN = { actorRoleCode: 'admin', actorCanWriteMembers: true, actorCanRevokeAccess: false, actorUserId: 'u-admin' };
const STAFF = { actorRoleCode: 'staff', actorCanWriteMembers: false, actorCanRevokeAccess: false, actorUserId: 'u-staff' };
const VIEWER = { actorRoleCode: 'viewer', actorCanWriteMembers: false, actorCanRevokeAccess: false, actorUserId: 'u-viewer' };
const target = (role: string, status = 'active', userId = 'u-target') => ({
  targetRoleCode: role,
  targetStatus: status,
  targetUserId: userId,
});

// 1–2. Authorization: Owner/Admin manage, Staff/Viewer denied.
test('1. Owner manages employees', () => {
  const a = computeMemberActions({ ...OWNER, ...target('staff') });
  assert.deepEqual(a, {
    edit_profile: true,
    manage_clients: true,
    manage_modules: true,
    close_access: true,
    change_role: true,
  });
});

test('2. Admin manages employees but cannot close access; Staff/Viewer get no actions', () => {
  const admin = computeMemberActions({ ...ADMIN, ...target('viewer') });
  assert.equal(admin.manage_clients, true);
  assert.equal(admin.manage_modules, true);
  assert.equal(admin.edit_profile, true);
  assert.equal(admin.close_access, false);
  assert.equal(admin.change_role, false);
  for (const actor of [STAFF, VIEWER]) {
    const none = computeMemberActions({ ...actor, ...target('staff') });
    assert.ok(Object.values(none).every((v) => v === false));
  }
});

test('3. Owner can grant admin clients/modules; Admin cannot self-elevate or manage other admins', () => {
  const ownerOnAdmin = computeMemberActions({ ...OWNER, ...target('admin') });
  assert.equal(ownerOnAdmin.manage_clients, true);
  assert.equal(ownerOnAdmin.manage_modules, true);
  assert.equal(ownerOnAdmin.edit_profile, true);
  assert.equal(ownerOnAdmin.close_access, true);
  assert.equal(ownerOnAdmin.change_role, true);
  const adminOnOwner = computeMemberActions({ ...ADMIN, ...target('owner') });
  assert.equal(adminOnOwner.edit_profile, false);
  assert.equal(adminOnOwner.manage_clients, false);
  const adminOnAdmin = computeMemberActions({ ...ADMIN, ...target('admin', 'active', 'u-other-admin') });
  assert.equal(adminOnAdmin.manage_clients, false);
  assert.equal(adminOnAdmin.manage_modules, false);
  const adminOnSelf = computeMemberActions({ ...ADMIN, ...target('admin', 'active', 'u-admin') });
  assert.equal(adminOnSelf.manage_clients, false);
  assert.equal(adminOnSelf.manage_modules, false);
  const ownerOnOwner = computeMemberActions({ ...OWNER, ...target('owner', 'active', 'u-owner') });
  assert.equal(ownerOnOwner.close_access, false);
});

test('4. Cannot close own access; closed members get no management actions', () => {
  assert.equal(computeMemberActions({ ...OWNER, ...target('staff', 'active', 'u-owner') }).close_access, false);
  const closed = computeMemberActions({ ...OWNER, ...target('staff', 'revoked') });
  assert.ok(Object.values(closed).every((v) => v === false));
});

// Profile editing + display fallback.
test('5. Profile input is normalized: whitespace collapsed, empty → null, unchanged fields omitted', () => {
  assert.equal(normalizeOptionalText('  Yossi   Levi \n'), 'Yossi Levi');
  assert.equal(normalizeOptionalText('   '), null);
  const r = normalizeMemberProfileInput({ first_name: '  Dana ', last_name: '', phone: ' 050 123 4567 ' });
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.patch.first_name, 'Dana');
    assert.equal(r.patch.last_name, null);
    assert.equal(r.patch.phone, '050 123 4567');
  }
  const partial = normalizeMemberProfileInput({ first_name: 'Dana' });
  assert.ok(partial.ok);
  if (partial.ok) assert.equal(partial.patch.phone, undefined);
});

test('6. Profile validation mirrors migration 187 limits', () => {
  assert.equal(normalizeMemberProfileInput({}).ok, false);
  assert.equal(normalizeMemberProfileInput({ first_name: 'a'.repeat(81) }).ok, false);
  assert.equal(normalizeMemberProfileInput({ first_name: 'a'.repeat(80) }).ok, true);
  assert.equal(normalizeMemberProfileInput({ phone: '123' }).ok, false);
  assert.equal(normalizeMemberProfileInput({ phone: '1'.repeat(33) }).ok, false);
  assert.equal(normalizeMemberProfileInput({ phone: 'abc12345' }).ok, false);
  assert.equal(normalizeMemberProfileInput({ phone: '+972-50-123-4567' }).ok, true);
});

test('7. Display name fallback: structured → users.full_name → email; never parses full_name', () => {
  assert.equal(
    resolveMemberDisplayName({ firstName: 'Yossi', lastName: 'Levi', fullName: 'Someone Else', email: 'a@b.c' }),
    'Yossi Levi',
  );
  assert.equal(resolveMemberDisplayName({ firstName: 'Yossi', fullName: 'Yossi Levi Mizrahi', email: 'a@b.c' }), 'Yossi');
  assert.equal(resolveMemberDisplayName({ fullName: 'Dana Cohen', email: 'a@b.c' }), 'Dana Cohen');
  assert.equal(resolveMemberDisplayName({ fullName: '  ', email: 'a@b.c' }), 'a@b.c');
  const pure = api('domains/memberships/users-roles.pure.ts');
  assert.doesNotMatch(pure, /full_?name\s*\.\s*split|split\(\s*['"`]\s/);
});

test('8. Start date is date-only (organization timezone) and membership status is labelled by backend', () => {
  assert.equal(toDateOnly('2026-03-05T22:30:00.000Z', 'Asia/Jerusalem'), '2026-03-06');
  assert.equal(toDateOnly('2026-03-05T22:30:00.000Z', 'UTC'), '2026-03-05');
  assert.equal(toDateOnly(null), null);
  assert.equal(toDateOnly('not-a-date'), null);
  assert.deepEqual(resolveMemberStatus('active'), { code: 'active', label: 'Active' });
  assert.deepEqual(resolveMemberStatus('invited'), { code: 'invited', label: 'Invited' });
  assert.deepEqual(resolveMemberStatus('revoked'), { code: 'access_closed', label: 'Access closed' });
  assert.equal(resolveRoleLabel('staff'), 'Employee');
  assert.equal(resolveRoleLabel('admin'), 'Administrator');
  assert.equal(resolveInvitationStatus('pending').label, 'Invited');
});

// Client access.
test('9. Client access projection: ALL, SELECTED, empty SELECTED, missing policy fails closed', () => {
  assert.deepEqual(buildClientAccessProjection({ applicable: true, policyMode: 'all', activeGrantCount: 7 }), {
    applicable: true,
    mode: 'all',
    selected_count: 0,
    summary: 'All clients',
  });
  const selected = buildClientAccessProjection({ applicable: true, policyMode: 'selected', activeGrantCount: 3 });
  assert.equal(selected.mode, 'selected');
  assert.equal(selected.selected_count, 3);
  const empty = buildClientAccessProjection({ applicable: true, policyMode: 'selected', activeGrantCount: 0 });
  assert.equal(empty.selected_count, 0);
  const missing = buildClientAccessProjection({ applicable: true, policyMode: null, activeGrantCount: 5 });
  assert.equal(missing.mode, 'selected');
  const office = buildClientAccessProjection({ applicable: false, policyMode: 'selected', activeGrantCount: 9 });
  assert.equal(office.applicable, false);
});

test('10. Client access payload: SELECTED empty is valid; ALL sends no ids; search is only a visual filter', () => {
  assert.deepEqual(buildClientAccessPayload('selected', new Set()), { access_mode: 'selected', selected_client_ids: [] });
  assert.deepEqual(buildClientAccessPayload('all', new Set(['c1'])), { access_mode: 'all', selected_client_ids: [] });
  assert.deepEqual(buildClientAccessPayload('selected', new Set(['c1', 'c2'])).selected_client_ids, ['c1', 'c2']);
  const clients = [
    { client_id: '1', display_name: 'Alpha Ltd', tax_id: '515' },
    { client_id: '2', display_name: 'Beta', tax_id: '999' },
  ];
  assert.equal(filterCatalogClients(clients, 'alp').length, 1);
  assert.equal(filterCatalogClients(clients, '999')[0]?.client_id, '2');
  assert.equal(filterCatalogClients(clients, '').length, 2);
  assert.deepEqual([...toggleSelected(new Set(['a']), 'a')], []);
});

// Module access.
const catalog = (rows: Partial<ModuleCatalogRow>[]): ModuleCatalogRow[] =>
  rows.map((r, i) => ({
    id: `m${i}`,
    code: `m${i}`,
    name: `Module ${i}`,
    route: `/m/${i}`,
    is_system: false,
    ...r,
  })) as unknown as ModuleCatalogRow[];

test('11. Module assignability: only user-facing modules are assignable; Work Engine never gets a checkbox', () => {
  const rows = catalog([
    { id: 'income', code: 'income', name: 'Income', route: '/m/income' },
    { id: 'we', code: 'work-engine', name: 'Work Engine', route: null, is_system: true },
  ]);
  assert.equal(classifyModule(rows[0]!), 'user_facing');
  assert.equal(classifyModule(rows[1]!), 'infrastructure');
  assert.deepEqual(buildModuleAccessPayload(
    [
      { module_id: 'income', member_assignable: true },
      { module_id: 'we', member_assignable: false },
    ],
    new Set(['income', 'we']),
  ), ['income']);
  assert.deepEqual([...initialModuleDraft([
    { module_id: 'a', member_assignable: true, member_enabled: true },
    { module_id: 'b', member_assignable: false, member_enabled: true },
    { module_id: 'c', member_assignable: true, member_enabled: false },
  ])], ['a']);
  void projectModuleAssignability;
});

test('12. Module access projection: summary names only enabled assignable modules; Owner/Admin show office modules', () => {
  const p = buildModuleAccessProjection({ applicable: true, enabledModules: [{ module_id: 'i', name: 'Income' }] });
  assert.equal(p.summary, 'Income');
  assert.equal(buildModuleAccessProjection({ applicable: true, enabledModules: [] }).summary, 'No modules');
  const office = buildModuleAccessProjection({ applicable: false, enabledModules: [{ module_id: 'i', name: 'Income' }] });
  assert.equal(office.applicable, false);
  assert.deepEqual(office.enabled_modules, []);
});

// Close access.
test('13. Close-access blockers are counted by the backend and rendered, never cleaned up by the UI', () => {
  assert.equal(hasCloseAccessBlockers({ handler_client_count: 0, open_todo_count: 0 }), false);
  assert.equal(hasCloseAccessBlockers({ handler_client_count: 2, open_todo_count: 0 }), true);
  assert.equal(hasCloseAccessBlockers({ handler_client_count: 0, open_todo_count: 1 }), true);
  // The sentence is built by the backend (localized); the UI renders `close_access.message` as-is.
  assert.equal(closeAccessBlockedMessageFor({ handler_client_count: 0, open_todo_count: 0 }, 'en'), null);
  assert.match(
    closeAccessBlockedMessageFor({ handler_client_count: 2, open_todo_count: 1 }, 'en')!,
    /2 clients.*1 open task\b/,
  );

  const rbac = api('domains/memberships/memberships-rbac.service.ts');
  assert.match(rbac, /assertNoCloseAccessBlockers\(orgId, targetUserId\)/);
  assert.match(rbac, /status === 'revoked'\) return \{ success: true \}/);
  const blockers = api('domains/memberships/member-close-access-blockers.service.ts');
  assert.match(blockers, /MEMBER_HAS_ACTIVE_RESPONSIBILITIES/);
  assert.doesNotMatch(blockers, /\.delete\(\)/); // history is never deleted
  assert.doesNotMatch(blockers, /\.update\(/); // no silent reassignment
});

// Route + command contracts.
test('14. Routes: office administration + permission on every users-roles read/command', () => {
  const routes = api('domains/memberships/memberships.routes.ts');
  assert.match(routes, /const withViewUsers = \[authMiddleware, requireOrg, requireOfficeAdministration, requirePermission\('view_users', 'members:read'\)\]/);
  for (const path of ['aggregates/users-roles', 'commands/set_member_profile', 'commands/close_member_access', 'commands/set_member_client_access', 'commands/set_member_module_access']) {
    assert.ok(routes.includes(path), `missing route ${path}`);
  }
  assert.match(routes, /requirePermission\('revoke_user_access', 'members:revoke'\)/);
  // Every route in the file is behind one of the guarded bundles.
  const bare = routes.match(/router\.(get|post|patch|delete)\(\s*'[^']+',\s*async/g) ?? [];
  assert.equal(bare.length, 0);
});

test('15. Commands return the refreshed aggregate; profile command audits and is org-scoped', () => {
  const routes = api('domains/memberships/memberships.routes.ts');
  assert.match(routes, /users_roles_aggregate = await buildUsersRolesAggregate/);
  const svc = api('domains/memberships/users-roles-aggregate.service.ts');
  assert.match(svc, /return buildUsersRolesAggregate\(ctx, orgId\);/);
  assert.match(svc, /AUDIT_ACTIONS\.MEMBER_PROFILE_SET/);
  assert.match(svc, /changed_fields/);
  assert.match(svc, /target_membership_id/);
  assert.match(svc, /target_user_id/);
  assert.match(svc, /\.eq\('organization_id', orgId\)\s*\.eq\('id', targetId\)/); // cross-org membership id never resolves
  assert.match(svc, /onConflict: 'membership_id'/);
  assert.match(svc, /maskPhone/); // phone is masked in audit payloads
  assert.match(api('shared/audit-events.ts'), /MEMBER_PROFILE_SET/);
});

test('16. Aggregate separates pending invitations from members and has no self-profile command', () => {
  const svc = api('domains/memberships/users-roles-aggregate.service.ts');
  assert.match(svc, /owners,\s*members: employees,\s*invitations,/);
  const routes = api('domains/memberships/memberships.routes.ts');
  assert.doesNotMatch(routes, /set_my_member_profile/);
  assert.doesNotMatch(svc, /set_my_member_profile/);
});

test('17. Owner can change staff/admin role on the existing membership; owner/self stay locked', () => {
  assert.equal(computeMemberActions({ ...OWNER, ...target('staff') }).change_role, true);
  assert.equal(computeMemberActions({ ...OWNER, ...target('admin') }).change_role, true);
  assert.equal(computeMemberActions({ ...OWNER, ...target('owner') }).change_role, false);
  assert.equal(computeMemberActions({ ...OWNER, ...target('staff', 'active', 'u-owner') }).change_role, false);
  assert.equal(computeMemberActions({ ...ADMIN, ...target('staff') }).change_role, false);
  const routes = api('domains/memberships/memberships.routes.ts');
  assert.match(routes, /const withChangeRole = \[[^\]]*requireOfficeAdministration[^\]]*requirePermission\('change_user_role', 'members:write'\)/s);
  const rbac = api('domains/memberships/memberships-rbac.service.ts');
  assert.match(rbac, /Only the Owner may change member roles/);
  assert.match(rbac, /Cannot modify owner/);
  const page = web('pages/UsersRoles.tsx');
  assert.doesNotMatch(page, /\/role['"`]/);
  const modal = web('components/users-roles/UsersRolesModals.tsx');
  assert.match(modal, /role_options/);
  assert.match(modal, /role_code/);
  const aggregate = api('domains/memberships/users-roles-aggregate.service.ts');
  assert.match(aggregate, /changeUserRoleRbac/);
  assert.match(aggregate, /role_options/);
});

// Migration 187 contract (database behaviour is validated on disposable PostgreSQL).
test('18. Migration 187 contract: composite FK, lengths, RLS forced, service_role only, no backfill', () => {
  const sql = readRepo('supabase/migrations/187_organization_member_profiles.sql');
  assert.match(sql, /membership_id uuid primary key/);
  assert.match(sql, /foreign key \(membership_id, organization_id\)\s+references public\.organization_memberships \(id, organization_id\)/);
  assert.match(sql, /unique \(id, organization_id\)/);
  assert.match(sql, /between 1 and 80/);
  assert.match(sql, /between 5 and 32/);
  assert.match(sql, /enable row level security/);
  assert.match(sql, /force row level security/);
  assert.match(sql, /revoke all on table public\.organization_member_profiles from anon, authenticated/);
  assert.match(sql, /to service_role/);
  assert.doesNotMatch(sql, /\binsert\s+into\b/i); // no backfill
  assert.doesNotMatch(sql, /alter table public\.(users|user_invitations)\b/i);
  assert.doesNotMatch(sql, /update\s+public\.users/i);
});

// Frontend must stay dumb.
test('19. Web has no authorization matrix, no role logic, no ids shown, no duplicate endpoints', () => {
  const files = [
    web('pages/UsersRoles.tsx'),
    web('components/users-roles/UsersRolesModals.tsx'),
    web('api/users-roles.ts'),
    web('components/users-roles/users-roles-selection.pure.ts'),
  ].join('\n');
  assert.doesNotMatch(files, /role\s*(===|!==|==|!=)\s*['"`]/);
  assert.doesNotMatch(files, /\.role\.code\s*(===|!==)/);
  assert.doesNotMatch(files, /permissions?\.(includes|has)\(/);
  assert.doesNotMatch(files, /['"`](staff|viewer|owner)['"`]\s*\)?\s*(\?|&&|\|\|)/);
  // Actions come from backend available_actions only.
  const page = web('pages/UsersRoles.tsx');
  assert.match(page, /available_actions\.edit_profile/);
  assert.match(page, /available_actions\.manage_clients/);
  assert.match(page, /available_actions\.manage_modules/);
  assert.match(page, /available_actions\.close_access/);
  // Ids are keys/params only, never rendered text.
  assert.doesNotMatch(page, />\s*\{[^}]*\b(member_id|user_id)\b[^}]*\}\s*</);
  // endpoints.ts (local WIP) is not used for the new endpoints.
  assert.match(web('api/users-roles.ts'), /commands\/set_member_profile/);
  assert.match(web('api/users-roles.ts'), /commands\/close_member_access/);
});

test('20. Web renders from returned truth: every command result replaces the aggregate', () => {
  const modals = web('components/users-roles/UsersRolesModals.tsx');
  assert.match(modals, /onSaved\(aggregate\)|onSaved\(/);
  assert.match(modals, /onClosed\(/);
  const page = web('pages/UsersRoles.tsx');
  assert.match(page, /setData\(/);
  assert.doesNotMatch(page, /setData\(\(prev\)[^)]*\.map\(/); // no local row mutation
});

test('21. Manage Modules uses the 5.5 assignability aggregate; no prices/plans/internal ids shown', () => {
  const m = web('components/users-roles/UsersRolesModals.tsx');
  assert.match(m, /fetchMemberModuleAssignability/);
  assert.match(m, /member_assignable/);
  assert.doesNotMatch(m, /price|plan_code|billing/i);
});

test('22. Invitations: invite / resend / cancel preserved; user_invitations migration untouched', () => {
  const page = web('pages/UsersRoles.tsx');
  assert.match(page, /orgMembersInvite/);
  assert.match(page, /orgInviteResend/);
  assert.match(page, /orgInviteRevoke/);
  const mig = readRepo('supabase/migrations/187_organization_member_profiles.sql');
  assert.doesNotMatch(mig, /(alter table|update|insert into|delete from)\s+public\.user_invitations/i);
});

test('23. Migrations 184-186 exist and 187 is the next additive migration', () => {
  const names = readdirSync(join(root, 'supabase/migrations'));
  for (const prefix of ['184', '185', '186', '187']) {
    assert.ok(names.some((n) => n.startsWith(`${prefix}_`)), `missing migration ${prefix}`);
  }
  assert.equal(names.filter((n) => n.startsWith('187_')).length, 1);
});

// Office UI language is the persisted user preference. Country is only the first-time default.
test('25. Users & Roles presentation follows persisted UI language, not organization country', () => {
  assert.deepEqual(resolveUsersRolesPresentation('IL'), { locale: 'he', direction: 'rtl' });
  assert.deepEqual(resolveUsersRolesPresentation(' il '), { locale: 'he', direction: 'rtl' });
  for (const other of ['US', 'GB', 'DE', '', null, undefined]) {
    assert.deepEqual(resolveUsersRolesPresentation(other), { locale: 'en', direction: 'ltr' });
  }
  const he = buildUsersRolesUi('he');
  assert.equal(he.direction, 'rtl');
  assert.equal(he.text.title, 'משתמשים והרשאות');
  assert.equal(buildUsersRolesUi('en').text.title, 'Users & Roles');
  assert.equal(resolveUsersRolesLocale('ru'), 'ru');
  assert.equal(resolveUsersRolesLocale('he'), 'he');
  assert.equal(resolveUsersRolesLocale('en'), 'en');
  assert.equal(buildUsersRolesUi('ru').text.title, 'Пользователи и права');
  assert.equal(resolveRoleLabel('admin', 'ru'), 'Администратор');

  const agg = api('domains/memberships/users-roles-aggregate.service.ts');
  assert.match(agg, /resolveUsersRolesLocale\(ctx\.user\.uiLanguage\)/);
  assert.match(agg, /buildUsersRolesUi\(resolveUsersRolesLocale/);
  assert.doesNotMatch(agg, /buildUsersRolesUi\(orgRow\?\.country_code\)/);
  for (const rel of ['pages/UsersRoles.tsx', 'components/users-roles/UsersRolesModals.tsx']) {
    const src = web(rel);
    assert.doesNotMatch(src, /navigator\.language|Accept-Language|i18n/i, `${rel}: no client-side locale truth`);
  }
  assert.match(web('pages/UsersRoles.tsx'), /dir=\{ui\?\.direction \?\? \(sessionLang === 'he' \? 'rtl' : 'ltr'\)\}/);
  assert.match(web('components/users-roles/UsersRolesModals.tsx'), /dir=\{props\.ui\.direction\}/);
});

test('26. Hebrew, English and Russian dictionaries are complete, and the screens only use keys that exist', () => {
  const en = Object.keys(USERS_ROLES_TEXT.en).sort();
  const he = Object.keys(USERS_ROLES_TEXT.he).sort();
  const ru = Object.keys(USERS_ROLES_TEXT.ru).sort();
  assert.deepEqual(he, en);
  assert.deepEqual(ru, en);
  for (const value of Object.values(USERS_ROLES_TEXT.he)) assert.ok(value.trim().length > 0);
  for (const value of Object.values(USERS_ROLES_TEXT.ru)) assert.ok(value.trim().length > 0);

  const expectedHe: Record<string, string> = {
    title: 'משתמשים והרשאות',
    invite_member: 'הזמנת משתמש',
    name: 'שם',
    role: 'תפקיד',
    clients: 'לקוחות',
    modules: 'מודולים',
    start_date: 'תאריך התחלה',
    status: 'סטטוס',
    edit_details: 'עריכת פרטים',
    manage_clients: 'לקוחות',
    manage_modules: 'מודולים',
    close_access: 'סגירת גישה',
    invitations: 'הזמנות',
    first_name: 'שם פרטי',
    last_name: 'שם משפחה',
    phone: 'טלפון',
    save: 'שמירה',
    close: 'סגירה',
    all_clients: 'כל הלקוחות',
    selected_clients: 'לקוחות נבחרים',
    search_placeholder: 'חיפוש לפי שם או מספר מזהה',
  };
  for (const [key, text] of Object.entries(expectedHe)) assert.equal(USERS_ROLES_TEXT.he[key], text, key);
  assert.equal(resolveMemberStatus('active', 'he').label, 'פעיל');
  assert.equal(resolveRoleLabel('owner', 'he'), 'בעלים');
  assert.equal(buildClientAccessProjection({ applicable: false, policyMode: null, activeGrantCount: 0, locale: 'he' }).summary, 'כל הלקוחות');
  assert.equal(
    buildClientAccessProjection({ applicable: true, policyMode: 'selected', activeGrantCount: 3, locale: 'he' }).summary,
    'לקוחות נבחרים · 3',
  );
  assert.match(closeAccessBlockedMessageFor({ handler_client_count: 2, open_todo_count: 1 }, 'he')!, /2 לקוחות.*משימה פתוחה אחת/);

  const used = new Set<string>();
  for (const rel of ['pages/UsersRoles.tsx', 'components/users-roles/UsersRolesModals.tsx']) {
    const src = web(rel);
    for (const m of src.matchAll(/\b(?:T|t)\('([a-z_]+)'\)/g)) used.add(m[1]);
    for (const m of src.matchAll(/uiText\(\w+, '([a-z_]+)'\)/g)) used.add(m[1]);
  }
  assert.ok(used.size > 20);
  for (const key of used) assert.ok(key in USERS_ROLES_TEXT.en, `unknown ui text key: ${key}`);
  assert.equal(uiText({ locale: 'en', direction: 'ltr', text: { a: 'x' } }, 'a'), 'x');
  assert.equal(fillCount('{count} selected', 4), '4 selected');
  // The screens carry no hard-coded English labels any more.
  const page = web('pages/UsersRoles.tsx');
  for (const literal of ['Invite member', 'Edit details', 'Manage clients', 'Close access', 'Start date', 'Invitations']) {
    assert.ok(!page.includes(`>${literal}<`) && !page.includes(`${literal}\n`), `hard-coded: ${literal}`);
  }
});

test('27. Manage Clients editor reads its independent parts concurrently within the same aggregate', () => {
  const agg = api('domains/memberships/users-roles-aggregate.service.ts');
  const editor = agg.slice(agg.indexOf('export async function buildMemberClientAccessEditorAggregate'));
  assert.match(editor, /await Promise\.all\(\[\s*resolveOrganizationClientAccessScope\(/);
  assert.match(editor, /loadClientCatalog\(orgId\)/);
  // Authorization/target resolution still happens first and the catalog stays organization-scoped.
  assert.ok(editor.indexOf('loadTargetMembership') < editor.indexOf('Promise.all'));
  assert.match(agg, /\.eq\('organization_id', orgId\)\s*\.eq\('is_archived', false\)/);
});

test('24. organization_memberships has two FKs to users (user_id, invited_by): embeds must name user_id', () => {
  const migration021 = readRepo('supabase/migrations/021_rbac_organization_memberships.sql');
  assert.match(migration021, /user_id uuid not null references public\.users\(id\)/);
  assert.match(migration021, /invited_by uuid references public\.users\(id\)/);
  for (const rel of [
    'apps/api/src/domains/memberships/users-roles-aggregate.service.ts',
    'apps/api/src/domains/modules/member-module-access.service.ts',
    'apps/api/src/domains/memberships/memberships-rbac.service.ts',
  ]) {
    const src = readRepo(rel);
    assert.match(src, /users!organization_memberships_user_id_fkey\(/, `${rel}: explicit user_id relation`);
    // An unhinted `users(...)` embed on organization_memberships is ambiguous in PostgREST (PGRST201 -> 500).
    assert.doesNotMatch(
      src,
      /from\('organization_memberships'\)\s*\.select\(\s*'[^']*[ ,]users\(/,
      `${rel}: ambiguous users(...) embed on organization_memberships`,
    );
  }
});

test('28. Users & Roles uses the canonical working shell: same collapsible rail, no header strip, compact data table', () => {
  const layout = web('templates/template-1/TemplateLayout.tsx');
  assert.match(layout, /const isUsersRolesWorkspace = location\.pathname === '\/users-roles';/);
  assert.match(layout, /usesCanonicalWorkingShell \|\| isIncomeModule \|\| isWorkEngineSection \? 'collapsedHover'/);
  assert.match(layout, /appearance=\{usesCanonicalWorkingShell \? 'co-navy-glass' : 'default'\}/);
  assert.match(layout, /usesCanonicalWorkingShell \? ' t1-appShell--client-operations'/);
  assert.match(layout, /header = isUsersRolesWorkspace \|\| isDashboard \|\| isSettings \|\| isOfficeGlassSurface \? null :/);
  // No second sidebar implementation: the page never renders its own rail.
  const page = web('pages/UsersRoles.tsx');
  assert.doesNotMatch(page, /<AppSidebar|t1-sidebar/);
  // Compact table: header row + one actions cell, columns from backend text.
  assert.match(page, /<table className="nx-ur-table">/);
  assert.match(page, /<th className="nx-ur-th--actions">\{T\('actions'\)\}<\/th>/);
  assert.equal((page.match(/<td className="nx-ur-td--actions">/g) ?? []).length, 2);
  assert.doesNotMatch(page, /nx-ur-grid|nx-ur-row\b/);
  // Primary action stays above the table, as the canonical blue/cyan action.
  assert.ok(page.indexOf('nx-ur-btn--primary') < page.indexOf('<table'));
  assert.match(web('components/users-roles/UsersRoles.css'), /linear-gradient\(180deg, rgba\(54, 169, 198, 0\.62\)/);
});

test('29. Owner is separate from the employee table; numbering is display-order only (backend ordered)', () => {
  const svc = api('domains/memberships/users-roles-aggregate.service.ts');
  assert.match(svc, /const owners = rows\.filter\(\(r\) => r\.role\.code === 'owner'\);/);
  assert.match(svc, /\.filter\(\(r\) => r\.role\.code !== 'owner'\)\s*\.map\(\(r, index\) => \(\{ \.\.\.r, display_number: index \+ 1 \}\)\)/);
  // Active first, closed access last — decided before numbering.
  assert.ok(svc.indexOf('statusRank(a) - statusRank(b)') < svc.indexOf('display_number: index + 1'));
  // Never persisted: no write mentions display_number.
  assert.doesNotMatch(svc, /(insert|upsert|update)\([^)]*display_number/);
  assert.match(svc, /display_number: null,/);

  const page = web('pages/UsersRoles.tsx');
  assert.match(page, /data-testid="users-roles-owner-section"/);
  assert.ok(page.indexOf('users-roles-owner-section') < page.indexOf('<table'));
  assert.match(page, /\{m\.display_number \?\? ''\}/);
  assert.match(page, /<th className="nx-ur-th--num">\{T\('number_short'\)\}<\/th>/);
  // Column order for the employee table (RTL reads right → left): מס׳, שם, תפקיד, לקוחות, מודולים, תאריך, סטטוס, פעולות.
  const head = page.slice(page.indexOf('nx-ur-th--num'), page.indexOf('</thead>'));
  const order = ['number_short', 'name', 'role', 'clients', 'modules', 'start_date', 'status', 'actions'].map((k) =>
    head.indexOf(`T('${k}')`),
  );
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.ok(order.every((i) => i >= 0));
  // Modal lookup also resolves the owner row (owner profile edit stays available to the Owner).
  assert.match(page, /\[\.\.\.\(data\?\.owners \?\? \[\]\), \.\.\.\(data\?\.members \?\? \[\]\)\]/);
});

test('30. Row actions are compact icon actions (reused glyphs, locale tooltips, restrained destructive)', () => {
  const page = web('pages/UsersRoles.tsx');
  assert.match(page, /function RowIconAction/);
  assert.match(page, /title=\{props\.label\}\s*aria-label=\{props\.label\}/);
  for (const k of ['edit_details', 'manage_clients', 'manage_modules', 'close_access']) {
    assert.match(page, new RegExp(`label=\\{T\\('${k}'\\)\\}`));
  }
  assert.match(page, /tone="destructive"/);
  // No text-button cluster in the members table any more.
  const members = page.slice(page.indexOf('nx-ur-table--members'), page.indexOf('</table>'));
  assert.doesNotMatch(members, /nx-ur-btn--action/);
  const sidebar = web('templates/template-1/components/AppSidebar.tsx');
  assert.match(sidebar, /export const ROW_ACTION_GLYPH/);
  assert.match(sidebar, /clients: '🗂️',\s*modules: '🧩',/); // the EXISTING sidebar glyph keys (no duplicate icons)
  const css = web('components/users-roles/UsersRoles.css');
  assert.doesNotMatch(css, /position: sticky/);
  assert.match(css, /font-family: Arial, sans-serif/);
});

test('30. Employee seats come from the users-roles aggregate, not a second GET or a fake purchase', () => {
  const agg = api('domains/memberships/users-roles-aggregate.service.ts');
  const page = web('pages/UsersRoles.tsx');
  assert.match(agg, /resolveStaffSeatEntitlement\(orgId\)/);
  assert.match(agg, /buildStaffSeatWorkspaceBlock/);
  assert.match(agg, /checkout_available: false/);
  assert.match(agg, /staff_seats,/);
  assert.doesNotMatch(agg, /purchased_additional_staff_seats\s*\+/);
  assert.doesNotMatch(page, /data-testid="users-roles-staff-seats"/);
  assert.doesNotMatch(page, /data\.staff_seats\.current_rate_label/);
  assert.match(page, /data-testid="users-roles-add-seat-billing"/);
  assert.match(page, /\/billing\?tab=staff-licenses/);
  assert.doesNotMatch(page, /quoteStaffSeatPurchaseCommand/);
  assert.match(page, /AbortController/);
  assert.doesNotMatch(page, /staff-seat-entitlement/);
  assert.doesNotMatch(page, /selectPlan|createCheckout|purchaseStaffSeat/);
  assert.equal(USERS_ROLES_TEXT.he.staff_seats_title, 'רישיונות עובדים');
  assert.equal(USERS_ROLES_TEXT.he.staff_seats_add, 'הוספת מקום');
  assert.match(agg, /loadOrganizationAssignableModuleNames\(orgId, locale\)/);
});

test('31. Migration 254 fail-closes existing admins without granting ALL clients or modules', () => {
  const sql = readRepo('supabase/migrations/254_admin_grant_based_rbac.sql');
  assert.match(sql, /v_target_role not in \('staff', 'viewer', 'admin'\)/);
  assert.match(sql, /v_target_role = 'admin' and v_actor_role is distinct from 'owner'/);
  assert.match(sql, /v_target_user = p_actor_user_id/);
  const backfill = sql.slice(sql.indexOf('-- Existing admins'));
  assert.match(backfill, /role_code = 'admin'/);
  assert.match(backfill, /'selected'/);
  assert.match(backfill, /prior_automatic_office_not_explicit_grant/);
  assert.doesNotMatch(backfill, /'all'/);
  assert.doesNotMatch(backfill, /organization_member_module_access/);
  const agg = api('domains/memberships/users-roles-aggregate.service.ts');
  assert.match(agg, /roleUsesMemberGrantPolicy/);
  assert.match(agg, /canManageTargetMemberGrants/);
  const rbac = api('domains/memberships/memberships-rbac.service.ts');
  assert.match(rbac, /ensureFailClosedSelectedClientAccessIfMissing/);
  assert.match(rbac, /targetRole === 'admin' && roleCode !== 'admin'/);
  assert.doesNotMatch(rbac, /access_mode:\s*'all'/);
});

test('32. Users & Roles loads member policies and grants in org-scoped batches, not per employee', () => {
  const agg = api('domains/memberships/users-roles-aggregate.service.ts');
  const build = agg.slice(agg.indexOf('export async function buildUsersRolesAggregate'));
  const mapStart = build.indexOf('memberships.map');
  assert.ok(mapStart > 0);
  const memberMap = build.slice(mapStart, build.indexOf('rows.sort'));
  assert.match(build, /loadOrganizationMemberClientAccessBundle\(orgId\)/);
  assert.match(build, /loadOrganizationMemberModuleGrantSets\(orgId\)/);
  assert.match(build, /loadCloseAccessBlockersForUsers\(orgId, closeAccessUserIds\)/);
  assert.match(memberMap, /resolveOrganizationClientAccessScopeFromBundle/);
  assert.doesNotMatch(memberMap, /resolveOrganizationClientAccessScope\s*\(/);
  assert.doesNotMatch(memberMap, /loadEnabledMemberModuleIdSet/);
  assert.doesNotMatch(memberMap, /loadCloseAccessBlockers\(/);
  const access = api('domains/client-operations/organization-client-access.ts');
  assert.match(access, /organization_member_client_access/);
  assert.match(access, /organization_member_client_grants/);
  assert.match(access, /viewerScopeByContext/);
});
