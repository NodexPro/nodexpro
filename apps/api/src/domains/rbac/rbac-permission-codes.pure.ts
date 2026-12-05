/** Map RBAC codes to legacy API permission codes (for backward compatibility) */
export const RBAC_TO_LEGACY: Record<string, string[]> = {
  view_clients: ['clients:read'],
  edit_clients: ['clients:write'],
  archive_clients: ['clients:archive'],
  view_documents: ['documents:read'],
  upload_documents: ['documents:write'],
  delete_documents: ['documents:archive'],
  view_users: ['members:read', 'roles:read'],
  invite_users: ['members:write'],
  change_user_role: ['members:write'],
  revoke_user_access: ['members:revoke'],
  access_settings: ['settings:read', 'settings:write'],
  access_billing: ['subscriptions:read'],
  'payments.office.read': ['settings:read', 'access_settings'],
  'payments.office.connect': ['settings:write', 'access_settings'],
  'docflow.review': ['docflow:system_message_write'],
};

export function expandRbacPermissionCodes(codes: string[]): string[] {
  const out = new Set<string>();
  for (const code of codes) {
    out.add(code);
    for (const leg of RBAC_TO_LEGACY[code] ?? []) out.add(leg);
  }
  return [...out];
}
