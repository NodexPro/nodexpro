/**
 * RBAC service - single source of truth for permissions.
 * Uses organization_memberships + rbac_role_permissions.
 * Maps new permission codes to legacy codes for backward compatibility.
 */

import { supabaseAdmin } from '../../db/client.js';
import { forbidden } from '../../shared/errors.js';
import type { RequestContext } from '../../shared/context.js';
import { expandRbacPermissionCodes, RBAC_TO_LEGACY } from './rbac-permission-codes.pure.js';

export { expandRbacPermissionCodes };

/** New RBAC permission codes */
export const RBAC_PERMISSIONS = {
  view_clients: 'view_clients',
  edit_clients: 'edit_clients',
  archive_clients: 'archive_clients',
  view_documents: 'view_documents',
  upload_documents: 'upload_documents',
  delete_documents: 'delete_documents',
  view_users: 'view_users',
  invite_users: 'invite_users',
  change_user_role: 'change_user_role',
  revoke_user_access: 'revoke_user_access',
  access_settings: 'access_settings',
  access_billing: 'access_billing',
  payments_office_read: 'payments.office.read',
  payments_office_connect: 'payments.office.connect',
  /** DocFlow: run communication rules, review drafts, office communication commands using legal-value templates */
  docflow_review: 'docflow.review',
} as const;

export interface MembershipWithPermissions {
  organizationId: string;
  userId: string;
  roleCode: string;
  permissions: string[];
  membershipId?: string;
}

/**
 * Legacy `organization_users.roles.code` values → `rbac_role_permissions.role_code`.
 * Used when JWT context is built from organization_users (no organization_memberships row).
 */
export const LEGACY_ORG_ROLE_TO_RBAC_ROLE: Record<string, string> = {
  owner: 'owner',
  admin: 'admin',
  member: 'admin',
  staff: 'staff',
  viewer: 'viewer',
  admin_manager: 'admin',
};

function expandPermissionCodesWithRbacLegacy(codes: string[]): string[] {
  return expandRbacPermissionCodes(codes);
}

/** Role catalog is loaded live so RBAC grant/revoke takes effect immediately. */
async function loadRolePermissionCodes(roleCode: string): Promise<string[]> {
  const key = String(roleCode ?? '').trim();
  if (!key) return [];
  const { data: perms } = await supabaseAdmin
    .from('rbac_role_permissions')
    .select('permission_code')
    .eq('role_code', key);
  return (perms ?? []).map((p) => (p as { permission_code: string }).permission_code);
}

/**
 * Merge legacy role_permissions rows with rbac_role_permissions for the mapped RBAC role.
 * Without this, users only in organization_users never receive module RBAC rows (e.g. DocFlow).
 */
export async function mergeLegacyOrganizationUserPermissions(
  legacyRoleCode: string,
  directPermissionCodesFromRolePermissions: string[]
): Promise<string[]> {
  const key = (legacyRoleCode ?? '').trim().toLowerCase();
  const rbacRole = LEGACY_ORG_ROLE_TO_RBAC_ROLE[key] ?? 'staff';
  const rbacCodes = await loadRolePermissionCodes(rbacRole);
  const combined = [...new Set([...directPermissionCodesFromRolePermissions, ...rbacCodes])];
  return expandPermissionCodesWithRbacLegacy(combined);
}

/**
 * Load membership from organization_memberships with permissions from rbac_role_permissions.
 * Returns permissions including both RBAC codes and legacy codes.
 */
export async function loadMembershipWithPermissions(
  userId: string,
  organizationId: string
): Promise<MembershipWithPermissions | null> {
  const { data: m } = await supabaseAdmin
    .from('organization_memberships')
    .select('id, organization_id, user_id, role_code')
    .eq('user_id', userId)
    .eq('organization_id', organizationId)
    .eq('status', 'active')
    .single();

  if (!m) return null;

  const roleCode = (m as { role_code: string }).role_code;
  const rbacCodes = await loadRolePermissionCodes(roleCode);
  const permissions = expandRbacPermissionCodes(rbacCodes);

  return {
    organizationId: (m as { organization_id: string }).organization_id,
    userId: (m as { user_id: string }).user_id,
    roleCode,
    permissions,
    membershipId: String((m as { id?: string }).id ?? ''),
  };
}

/**
 * Central permission check. All APIs must use this.
 */
export async function checkPermission(
  userId: string,
  organizationId: string,
  permissionCode: string
): Promise<boolean> {
  const { data } = await supabaseAdmin.rpc('check_permission', {
    p_user_id: userId,
    p_organization_id: organizationId,
    p_permission_code: permissionCode,
  });
  return data === true;
}

/**
 * Check if user has permission (from pre-loaded membership).
 * Supports both RBAC and legacy permission codes.
 */
export function hasPermission(permissions: string[], permissionCode: string): boolean {
  if (permissions.includes(permissionCode)) return true;
  if (
    permissionCode === 'docflow:system_message_write' &&
    permissions.includes(RBAC_PERMISSIONS.docflow_review)
  ) {
    return true;
  }
  if (
    permissionCode === RBAC_PERMISSIONS.docflow_review &&
    permissions.includes('docflow:system_message_write')
  ) {
    return true;
  }
  const legacy = RBAC_TO_LEGACY[permissionCode];
  if (legacy?.some((l) => permissions.includes(l))) return true;
  return false;
}

/**
 * Require permission or throw. Use in route handlers.
 */
export function requireRbacPermission(ctx: RequestContext, orgId: string, permissionCode: string): void {
  if (ctx.organizationId !== orgId || !ctx.membership) throw forbidden('Organization context required');
  if (!hasPermission(ctx.membership.permissions ?? [], permissionCode)) throw forbidden('Insufficient permission');
}
