import type { AppUser, OrgMembership } from '../../shared/context.js';
import { expandRbacPermissionCodes } from '../rbac/rbac-permission-codes.pure.js';
import { isAppUserStatusActive } from './user-authorization.pure.js';

export type CoreRequestSecurityFacts = {
  user: {
    id: string;
    auth_user_id: string;
    email: string | null;
    full_name: string | null;
    status: string;
    ui_language: string | null;
    active_organization_id: string | null;
  };
  membership: {
    id: string;
    organization_id: string;
    user_id: string;
    role_code: string;
    status: string;
  } | null;
  permission_codes: string[];
};

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function str(value: unknown): string {
  return String(value ?? '').trim();
}

export function mapCoreRequestSecurityFactsJson(data: unknown): CoreRequestSecurityFacts | null {
  const root = asObject(data);
  if (!root) return null;
  const userRow = asObject(root.user);
  const id = str(userRow?.id);
  const authUserId = str(userRow?.auth_user_id);
  if (!id || !authUserId) return null;
  const membershipRow = asObject(root.membership);
  const permissionCodes = Array.isArray(root.permission_codes)
    ? root.permission_codes.map((code) => str(code)).filter(Boolean)
    : [];
  return {
    user: {
      id,
      auth_user_id: authUserId,
      email: userRow?.email == null ? null : String(userRow.email),
      full_name: userRow?.full_name == null ? null : String(userRow.full_name),
      status: str(userRow?.status),
      ui_language: userRow?.ui_language == null ? null : String(userRow.ui_language),
      active_organization_id:
        userRow?.active_organization_id == null ? null : str(userRow.active_organization_id) || null,
    },
    membership:
      membershipRow && str(membershipRow.id) && str(membershipRow.organization_id)
        ? {
            id: str(membershipRow.id),
            organization_id: str(membershipRow.organization_id),
            user_id: str(membershipRow.user_id) || id,
            role_code: str(membershipRow.role_code),
            status: str(membershipRow.status),
          }
        : null,
    permission_codes: permissionCodes,
  };
}

export function projectAppUserFromSecurityFacts(
  facts: CoreRequestSecurityFacts,
  jwtEmail: string,
  emailVerified: boolean,
): AppUser {
  const dbEmail = typeof facts.user.email === 'string' ? facts.user.email.trim() : '';
  const rawUiLang = typeof facts.user.ui_language === 'string' ? facts.user.ui_language.trim() : '';
  const uiLanguage = /^[a-z]{2}(-[A-Z]{2})?$/.test(rawUiLang) ? rawUiLang : null;
  return {
    id: facts.user.id,
    authUserId: facts.user.auth_user_id,
    email: dbEmail || jwtEmail,
    fullName: facts.user.full_name,
    status: facts.user.status,
    uiLanguage,
    emailVerified,
  };
}

export function projectOrgMembershipFromSecurityFacts(
  facts: CoreRequestSecurityFacts,
): OrgMembership | null {
  const m = facts.membership;
  if (!m || m.status !== 'active') return null;
  return {
    organizationId: m.organization_id,
    userId: m.user_id,
    membershipId: m.id,
    roleId: '',
    roleCode: m.role_code,
    permissions: expandRbacPermissionCodes(facts.permission_codes),
  };
}

export type CanonicalMembershipFactAccess =
  | { kind: 'active'; membership: OrgMembership }
  | { kind: 'inactive'; organizationId: string; status: string }
  | { kind: 'absent' };

/**
 * Canonical membership from live security facts.
 * Inactive/revoked/invited/suspended rows are not "absent": legacy OU must not restore them.
 * `facts === null` means the RPC was not used — callers keep the existing table loaders.
 */
export function canonicalMembershipAccessFromFacts(
  facts: CoreRequestSecurityFacts | null,
): CanonicalMembershipFactAccess {
  if (!facts) return { kind: 'absent' };
  const row = facts.membership;
  if (!row) return { kind: 'absent' };
  if (row.status === 'active') {
    const membership = projectOrgMembershipFromSecurityFacts(facts);
    if (!membership) {
      return { kind: 'inactive', organizationId: row.organization_id, status: row.status };
    }
    return { kind: 'active', membership };
  }
  return { kind: 'inactive', organizationId: row.organization_id, status: row.status };
}

/** True when a canonical row exists and is not active — never consult organization_users for that org. */
export function mustDenyLegacyOrganizationUsersFallback(
  access: CanonicalMembershipFactAccess,
  organizationId: string | null | undefined,
): boolean {
  if (access.kind !== 'inactive') return false;
  const orgId = String(organizationId ?? '').trim();
  return Boolean(orgId) && access.organizationId === orgId;
}

export function isSecurityFactsUserActive(facts: CoreRequestSecurityFacts): boolean {
  return isAppUserStatusActive(facts.user.status);
}
