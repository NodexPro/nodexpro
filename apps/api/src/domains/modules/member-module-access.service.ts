/**
 * Stage 5.4 — member module grants for admin/staff/viewer.
 * Owner skips the grant. A grant never activates an organization module.
 */

import { supabaseAdmin } from '../../db/client.js';
import type { RequestContext } from '../../shared/context.js';
import { AppError, badRequest, forbidden } from '../../shared/errors.js';
import {
  canManageTargetMemberGrants,
  roleHasOfficeAdministration,
  roleHasOfficeClientAccess,
  roleUsesMemberGrantPolicy,
} from '../client-operations/organization-client-access.pure.js';
import { resolveMemberDisplayName } from '../memberships/users-roles.pure.js';
import { resolveUsersRolesLocale } from '../memberships/users-roles-locale.pure.js';
import { userFacingModuleDisplayName } from './user-facing-module-label.pure.js';
import { filterSessionEnabledModuleCodes, resolveEntitlement } from './entitlement.service.js';
import { resolveModuleEntitlementCode } from '../../shared/module-entitlement.pure.js';
import {
  classifyModule,
  deriveEffectiveMemberModuleIds,
  findNonAssignableModuleIds,
  projectModuleAssignability,
  type ModuleAssignabilityProjection,
  type ModuleCatalogRow,
} from './member-module-assignability.pure.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type MemberModuleAccessItem = {
  module_id: string;
  code: string;
};

export type MemberModuleAccessAggregate = {
  aggregate_key: 'member_module_access';
  organization_id: string;
  membership_id: string;
  user_id: string;
  role_code: string;
  status: string;
  enabled_module_ids: string[];
  enabled_modules: MemberModuleAccessItem[];
};

function mapRpcError(message: string): AppError {
  if (message.includes('MEMBER_MODULE_ACCESS_FORBIDDEN')) {
    return forbidden('Only Owner or Admin may set module access', 'MEMBER_MODULE_ACCESS_FORBIDDEN');
  }
  if (message.includes('MEMBER_MODULE_ACCESS_CROSS_ORG_MEMBER')) {
    return forbidden('Member not found', 'MEMBER_MODULE_ACCESS_FORBIDDEN');
  }
  if (message.includes('MEMBER_MODULE_ACCESS_TARGET_INACTIVE')) {
    return badRequest('Target membership is not active', 'MEMBER_MODULE_ACCESS_TARGET_INACTIVE');
  }
  if (message.includes('MEMBER_MODULE_ACCESS_TARGET_ROLE')) {
    return forbidden('Module access applies to grant-configurable members only', 'MEMBER_MODULE_ACCESS_TARGET_ROLE');
  }
  if (message.includes('MEMBER_MODULE_ACCESS_UNKNOWN_MODULE')) {
    return badRequest('Unknown module', 'MEMBER_MODULE_ACCESS_UNKNOWN_MODULE');
  }
  if (message.includes('MEMBER_MODULE_ACCESS_UNENTITLED')) {
    return forbidden('Organization is not entitled to this module', 'MEMBER_MODULE_ACCESS_UNENTITLED');
  }
  if (message.includes('MEMBER_MODULE_ACCESS_TOO_MANY')) {
    return badRequest('Too many modules', 'MEMBER_MODULE_ACCESS_TOO_MANY');
  }
  return new AppError(500, message || 'Failed to set module access', 'MEMBER_MODULE_ACCESS_FAILED');
}

export function normalizeMemberModuleAccessInput(body: unknown): string[] {
  const raw = (body ?? {}) as { enabled_modules?: unknown };
  if (!Array.isArray(raw.enabled_modules)) {
    throw badRequest('enabled_modules is required', 'MEMBER_MODULE_ACCESS_REQUIRED');
  }
  const values = raw.enabled_modules.map((item) => String(item ?? '').trim()).filter(Boolean);
  if (values.length > 100) throw badRequest('Too many modules', 'MEMBER_MODULE_ACCESS_TOO_MANY');
  return [...new Set(values)];
}

async function resolveCanonicalModuleIds(tokens: string[]): Promise<string[]> {
  const ids: string[] = [];
  const codes: string[] = [];
  for (const token of tokens) {
    if (UUID_RE.test(token)) ids.push(token.toLowerCase());
    else codes.push(token);
  }
  if (codes.length > 0) {
    const { data, error } = await supabaseAdmin.from('modules').select('id, code').in('code', codes);
    if (error) throw error;
    const byCode = new Map((data ?? []).map((row) => [String(row.code), String(row.id)]));
    for (const code of codes) {
      const id = byCode.get(code);
      if (!id) throw badRequest('Unknown module', 'MEMBER_MODULE_ACCESS_UNKNOWN_MODULE');
      ids.push(id);
    }
  }
  if (ids.length > 0) {
    const { data, error } = await supabaseAdmin.from('modules').select('id').in('id', ids);
    if (error) throw error;
    const found = new Set((data ?? []).map((row) => String(row.id)));
    for (const id of ids) {
      if (!found.has(id)) throw badRequest('Unknown module', 'MEMBER_MODULE_ACCESS_UNKNOWN_MODULE');
    }
  }
  return [...new Set(ids)];
}

export async function setMemberModuleAccess(
  ctx: RequestContext,
  orgId: string,
  membershipId: string,
  body: unknown,
): Promise<MemberModuleAccessAggregate> {
  if (ctx.organizationId !== orgId) throw forbidden('Organization context required');
  if (!roleHasOfficeAdministration(ctx.membership?.roleCode)) {
    throw forbidden('Only Owner or Admin may set module access', 'MEMBER_MODULE_ACCESS_FORBIDDEN');
  }
  const targetId = String(membershipId ?? '').trim().toLowerCase();
  if (!UUID_RE.test(targetId)) throw forbidden('Member not found');
  const moduleIds = await resolveCanonicalModuleIds(normalizeMemberModuleAccessInput(body));
  // Stage 5.5: only user-facing, active catalog modules are assignable. Infrastructure
  // modules (Work Engine) are never member grants; they follow their host module.
  const nonAssignable = findNonAssignableModuleIds(await loadModuleCatalog(), moduleIds);
  if (nonAssignable.length > 0) {
    throw badRequest('Module is not assignable to members', 'MEMBER_MODULE_ACCESS_NOT_ASSIGNABLE');
  }

  const { data, error } = await supabaseAdmin.rpc('set_organization_member_module_access', {
    p_organization_id: orgId,
    p_actor_user_id: ctx.user.id,
    p_membership_id: targetId,
    p_module_ids: moduleIds,
  });
  if (error) throw mapRpcError(String(error.message ?? ''));
  const row = (data ?? {}) as MemberModuleAccessAggregate;
  const enabledModules = Array.isArray(row.enabled_modules)
    ? row.enabled_modules.map((item) => ({
        module_id: String(item.module_id ?? ''),
        code: String(item.code ?? ''),
      }))
    : [];
  return {
    aggregate_key: 'member_module_access',
    organization_id: String(row.organization_id ?? orgId),
    membership_id: String(row.membership_id ?? targetId),
    user_id: String(row.user_id ?? ''),
    role_code: String(row.role_code ?? ''),
    status: String(row.status ?? ''),
    enabled_module_ids: Array.isArray(row.enabled_module_ids) ? row.enabled_module_ids.map(String) : [],
    enabled_modules: enabledModules,
  };
}

export async function loadModuleCatalog(): Promise<ModuleCatalogRow[]> {
  const { data, error } = await supabaseAdmin
    .from('modules')
    .select('id, code, name, is_active, is_system, nav_path');
  if (error) throw error;
  return (data ?? []).map((row) => ({
    id: String(row.id),
    code: String(row.code),
    name: (row.name as string | null) ?? null,
    is_active: Boolean(row.is_active),
    is_system: Boolean(row.is_system),
    nav_path: (row.nav_path as string | null) ?? null,
  }));
}

const MODULE_GRANT_PAGE = 1000;
const MODULE_GRANT_MAX = 10000;

/** Org-scoped enabled module grants, keyed by membership id. One paged read. */
export async function loadOrganizationMemberModuleGrantSets(
  organizationId: string,
): Promise<Map<string, Set<string>>> {
  const grantsByMembershipId = new Map<string, Set<string>>();
  for (let from = 0; from < MODULE_GRANT_MAX; from += MODULE_GRANT_PAGE) {
    const { data, error } = await supabaseAdmin
      .from('organization_member_module_access')
      .select('membership_id, module_id')
      .eq('organization_id', organizationId)
      .eq('enabled', true)
      .range(from, from + MODULE_GRANT_PAGE - 1);
    if (error) throw error;
    const page = data ?? [];
    for (const row of page) {
      const membershipId = String((row as { membership_id: string }).membership_id);
      const moduleId = String((row as { module_id: string }).module_id);
      const set = grantsByMembershipId.get(membershipId) ?? new Set<string>();
      set.add(moduleId);
      grantsByMembershipId.set(membershipId, set);
    }
    if (page.length < MODULE_GRANT_PAGE) break;
  }
  return grantsByMembershipId;
}

export type MemberModuleAssignabilityAggregate = {
  aggregate_key: 'member_module_assignability';
  organization_id: string;
  membership_id: string;
  role_code: string;
  /** Presentation only: structured name, else users.full_name, else email. */
  member_display_name: string;
  /** false for Owner and inactive members: module grants do not apply. */
  applicable: boolean;
  modules: ModuleAssignabilityProjection[];
};

/**
 * Backend truth for the Users & Roles module picker. The UI renders `modules` as-is and
 * shows a checkbox only where `member_assignable` is true.
 */
export async function buildMemberModuleAssignabilityAggregate(
  ctx: RequestContext,
  orgId: string,
  membershipId: string,
): Promise<MemberModuleAssignabilityAggregate> {
  if (ctx.organizationId !== orgId) throw forbidden('Organization context required');
  if (!roleHasOfficeAdministration(ctx.membership?.roleCode)) {
    throw forbidden('Only Owner or Admin may read module access', 'MEMBER_MODULE_ACCESS_FORBIDDEN');
  }
  const targetId = String(membershipId ?? '').trim().toLowerCase();
  if (!UUID_RE.test(targetId)) throw forbidden('Member not found');

  const { data: target, error: targetError } = await supabaseAdmin
    .from('organization_memberships')
    .select('id, user_id, role_code, status, users!organization_memberships_user_id_fkey(email, full_name)')
    .eq('organization_id', orgId)
    .eq('id', targetId)
    .maybeSingle();
  if (targetError) throw targetError;
  if (!target) throw forbidden('Member not found');
  if (
    target.status !== 'active' ||
    !canManageTargetMemberGrants({
      actorRoleCode: ctx.membership?.roleCode,
      actorUserId: ctx.user.id,
      targetRoleCode: String(target.role_code),
      targetUserId: String(target.user_id),
    })
  ) {
    throw badRequest('Module access applies to active grant-configurable members only', 'MEMBER_MODULE_ACCESS_TARGET_ROLE');
  }
  const { data: profile } = await supabaseAdmin
    .from('organization_member_profiles')
    .select('first_name, last_name')
    .eq('organization_id', orgId)
    .eq('membership_id', targetId)
    .maybeSingle();
  const userEmbed = (Array.isArray(target.users) ? target.users[0] : target.users) as
    | { email?: string | null; full_name?: string | null }
    | null
    | undefined;
  const memberDisplayName = resolveMemberDisplayName({
    firstName: (profile as { first_name?: string | null } | null)?.first_name,
    lastName: (profile as { last_name?: string | null } | null)?.last_name,
    fullName: userEmbed?.full_name,
    email: userEmbed?.email,
  });

  const catalog = (await loadModuleCatalog()).filter((row) => row.is_active);
  const { data: orgModules, error: orgModulesError } = await supabaseAdmin
    .from('organization_modules')
    .select('module_id')
    .eq('organization_id', orgId)
    .eq('status', 'active');
  if (orgModulesError) throw orgModulesError;
  const activeIds = new Set((orgModules ?? []).map((row) => String(row.module_id)));
  const entitledCodes = await filterSessionEnabledModuleCodes({
    organizationId: orgId,
    modules: catalog.filter((row) => activeIds.has(row.id)).map((row) => ({ moduleId: row.id, code: row.code })),
  });

  const effective = await loadEnabledMemberModuleIdSet(orgId, String(target.user_id), {
    membershipId: targetId,
    roleCode: String(target.role_code),
  });

  return {
    aggregate_key: 'member_module_assignability',
    organization_id: orgId,
    membership_id: targetId,
    role_code: String(target.role_code),
    member_display_name: memberDisplayName,
    applicable: true,
    modules: catalog.map((row) =>
      projectModuleAssignability({
        row,
        organizationEntitled: activeIds.has(row.id) && entitledCodes.has(row.code),
        memberEnabled: effective.has(row.id),
        locale: resolveUsersRolesLocale(ctx.user.uiLanguage),
      }),
    ),
  };
}

/**
 * Employee-assignable modules of the organization (active, user-facing, entitled) with display
 * names. Used by the Users & Roles aggregate to summarise a member's enabled modules.
 */
export async function loadOrganizationAssignableModuleNames(
  orgId: string,
  locale: 'en' | 'he' | string | null = 'en',
): Promise<Map<string, string>> {
  const catalog = (await loadModuleCatalog()).filter((row) => row.is_active && classifyModule(row) === 'user_facing');
  const { data: orgModules, error } = await supabaseAdmin
    .from('organization_modules')
    .select('module_id')
    .eq('organization_id', orgId)
    .eq('status', 'active');
  if (error) throw error;
  const activeIds = new Set((orgModules ?? []).map((row) => String(row.module_id)));
  const candidates = catalog.filter((row) => activeIds.has(row.id));
  const entitledCodes = await filterSessionEnabledModuleCodes({
    organizationId: orgId,
    modules: candidates.map((row) => ({ moduleId: row.id, code: row.code })),
  });
  const out = new Map<string, string>();
  for (const row of candidates) {
    if (entitledCodes.has(row.code)) {
      out.set(row.id, userFacingModuleDisplayName(row.code, locale, String(row.name ?? '').trim() || row.code));
    }
  }
  return out;
}

/**
 * Effective module ids of an active Staff/Viewer: explicit grants on user-facing modules plus
 * infrastructure modules reached through a granted host module (Stage 5.5 canonical rule).
 * Session, modules-state and requireModuleActive all read this one function.
 */
export async function loadEnabledMemberModuleIdSet(
  organizationId: string,
  userId: string,
  opts?: { membershipId?: string; roleCode?: string; preloadedGrantIds?: string[] | null },
): Promise<Set<string>> {
  const granted = Array.isArray(opts?.preloadedGrantIds)
    ? new Set(opts.preloadedGrantIds.map((id) => String(id)).filter(Boolean))
    : await loadExplicitMemberModuleGrantIdSet(organizationId, userId, opts);
  if (granted.size === 0) return new Set();
  return deriveEffectiveMemberModuleIds(await loadModuleCatalog(), granted);
}

/** Explicit `organization_member_module_access` grants. Missing membership → empty. */
async function loadExplicitMemberModuleGrantIdSet(
  organizationId: string,
  userId: string,
  opts?: { membershipId?: string; roleCode?: string },
): Promise<Set<string>> {
  const knownId = String(opts?.membershipId ?? '').trim();
  const role = String(opts?.roleCode ?? '').trim().toLowerCase();
  let membershipId = UUID_RE.test(knownId) && roleUsesMemberGrantPolicy(role) ? knownId : '';
  if (!membershipId) {
    const { data: membership, error: membershipError } = await supabaseAdmin
      .from('organization_memberships')
      .select('id')
      .eq('organization_id', organizationId)
      .eq('user_id', userId)
      .eq('status', 'active')
      .in('role_code', ['admin', 'staff', 'viewer'])
      .maybeSingle();
    if (membershipError) throw membershipError;
    membershipId = String(membership?.id ?? '').trim();
  }
  if (!membershipId) return new Set();

  const { data, error } = await supabaseAdmin
    .from('organization_member_module_access')
    .select('module_id')
    .eq('organization_id', organizationId)
    .eq('membership_id', membershipId)
    .eq('enabled', true);
  if (error) throw error;
  return new Set((data ?? []).map((row) => String(row.module_id)));
}

/**
 * Grant-policy members require an enabled grant on this module id.
 * Owner returns without a row. Revoked membership has no active row, so deny.
 */
export async function assertStaffViewerMayUseModule(
  ctx: RequestContext,
  moduleId: string,
  /**
   * Optional LIVE reads started earlier by `prefetchStaffViewerModuleGrant` (same request). They only overlap the
   * round trips with other independent reads of the gate; decisions, errors and their order are unchanged and
   * nothing is cached across requests.
   */
  prefetched?: StaffViewerModuleGrantPrefetch | null,
): Promise<void> {
  if (roleHasOfficeClientAccess(ctx.membership?.roleCode)) return;
  if (!ctx.organizationId || !ctx.user?.id) throw forbidden('Organization context required');

  const granted = await (prefetched ? prefetched.granted : loadStaffViewerGrantedModuleIds(ctx));

  // Direct grant on a user-facing module, or infrastructure reached through a granted host.
  const effective = prefetched
    ? deriveEffectiveMemberModuleIds(await prefetched.catalog, granted)
    : deriveEffectiveMemberModuleIds(await loadModuleCatalog(), granted);
  if (!effective.has(moduleId)) {
    throw forbidden('Module access is not granted', 'MEMBER_MODULE_ACCESS_DENIED');
  }
}

export type StaffViewerModuleGrantPrefetch = {
  granted: Promise<Set<string>>;
  catalog: Promise<ModuleCatalogRow[]>;
};

/** Staff/Viewer: the member's live enabled module grants (membership → grants). Throws exactly like the gate. */
async function loadStaffViewerGrantedModuleIds(ctx: RequestContext): Promise<Set<string>> {
  const roleCode = String(ctx.membership?.roleCode ?? '').trim();
  const knownId = String(ctx.membership?.membershipId ?? '').trim();
  let membershipId = UUID_RE.test(knownId) ? knownId : '';
  if (!membershipId) {
    const { data: membership, error: membershipError } = await supabaseAdmin
      .from('organization_memberships')
      .select('id, status')
      .eq('organization_id', ctx.organizationId)
      .eq('user_id', ctx.user.id)
      .eq('status', 'active')
      .in('role_code', ['admin', 'staff', 'viewer'])
      .maybeSingle();
    if (membershipError) throw membershipError;
    if (!membership?.id) {
      throw forbidden('Membership is not active', 'MEMBERSHIP_INACTIVE');
    }
    membershipId = String(membership.id);
  } else if (!roleUsesMemberGrantPolicy(roleCode)) {
    throw forbidden('Membership is not active', 'MEMBERSHIP_INACTIVE');
  }

  const { data: grant, error: grantError } = await supabaseAdmin
    .from('organization_member_module_access')
    .select('module_id')
    .eq('organization_id', ctx.organizationId)
    .eq('membership_id', membershipId)
    .eq('enabled', true);
  if (grantError) throw grantError;
  return new Set((grant ?? []).map((row) => String(row.module_id)));
}

/**
 * Starts the Staff/Viewer reads of `assertStaffViewerMayUseModule` (grants chain + module catalog) WITHOUT
 * waiting, so a caller can overlap them with its other independent reads. Returns null when no staff check
 * applies (Owner/Admin, or no org context — the assert itself reports that). The promises never produce an
 * unhandled rejection; the assert awaits them in its original order (grants first, then catalog).
 */
export function prefetchStaffViewerModuleGrant(ctx: RequestContext): StaffViewerModuleGrantPrefetch | null {
  if (roleHasOfficeClientAccess(ctx.membership?.roleCode)) return null;
  if (!ctx.organizationId || !ctx.user?.id) return null;
  const granted = loadStaffViewerGrantedModuleIds(ctx);
  const catalog = loadModuleCatalog();
  granted.catch(() => undefined);
  catalog.catch(() => undefined);
  return { granted, catalog };
}

/** Staff/Viewer DocFlow paths that skip requireModuleActive still require entitlement and a grant. */
export async function assertStaffViewerMayUseEntitledModuleCode(
  ctx: RequestContext,
  moduleCode: string,
): Promise<void> {
  if (roleHasOfficeClientAccess(ctx.membership?.roleCode)) return;
  if (!ctx.organizationId) throw forbidden('Organization context required', 'ORGANIZATION_CONTEXT_REQUIRED');
  const entitlementCode = resolveModuleEntitlementCode(moduleCode);
  const { data: mod, error } = await supabaseAdmin
    .from('modules')
    .select('id, is_active')
    .eq('code', entitlementCode)
    .maybeSingle();
  if (error) throw error;
  if (!mod?.id || mod.is_active === false) {
    throw forbidden('Module not active for this organization', 'MODULE_NOT_ACTIVE');
  }
  const entitlement = await resolveEntitlement(ctx.organizationId, String(mod.id));
  if (entitlement.status !== 'entitled' && entitlement.status !== 'trial') {
    throw forbidden(entitlement.reason ?? 'Not entitled to use this module', 'MODULE_NOT_ENTITLED');
  }
  await assertStaffViewerMayUseModule(ctx, String(mod.id));
}
