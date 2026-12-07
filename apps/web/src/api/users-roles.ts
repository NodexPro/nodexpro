/**
 * Users & Roles — thin transport + types.
 *
 * Strict rules (Stage 5.6):
 *   - Every visible value, count, label and action comes from the backend aggregate.
 *   - The UI sends named commands only; each command returns refreshed backend truth.
 *   - No role/permission logic lives here. Actions are rendered from `available_actions`.
 *
 * Source of truth: apps/api/src/domains/memberships/users-roles-aggregate.service.ts
 * (endpoints.ts is intentionally untouched: these routes belong to this module.)
 */

import { apiJson } from './client';
import type { UsersRolesUi } from '../components/users-roles/users-roles-selection.pure';

const base = (orgId: string) => `/organizations/${orgId}`;

export type UsersRolesMemberActions = {
  edit_profile: boolean;
  manage_clients: boolean;
  manage_modules: boolean;
  close_access: boolean;
  change_role: boolean;
};

export type UsersRolesMemberRow = {
  member_id: string;
  user_id: string;
  profile: {
    first_name: string | null;
    last_name: string | null;
    phone: string | null;
    display_name: string;
    email: string | null;
  };
  role: { code: string; label: string };
  membership: { status: { code: string; label: string }; start_date: string | null };
  client_access: { applicable: boolean; mode: 'all' | 'selected'; selected_count: number; summary: string };
  module_access: {
    applicable: boolean;
    enabled_modules: Array<{ module_id: string; name: string }>;
    summary: string;
  };
  close_access: {
    blockers: { handler_client_count: number; open_todo_count: number };
    blocked: boolean;
    message: string | null;
  } | null;
  is_self: boolean;
  available_actions: UsersRolesMemberActions;
  role_options: Array<{ code: string; label: string }>;
  /** Display order only (backend-recomputed on every read); null for the owner. Never an identity. */
  display_number: number | null;
};

export type UsersRolesStaffSeats = {
  included_staff_seats: number;
  grandfathered_staff_seats: number;
  purchased_additional_staff_seats: number;
  occupied_staff_seats: number;
  available_staff_seats: number;
  entitled_staff_seats: number;
  owner_included_in_base: boolean;
  current_rate_label: string;
  current_rate_note: string;
  next_seat_price_label: string;
  next_seat_note: string;
  unit_price_amount: number;
  unit_price_with_vat_amount: number;
  currency: string;
  billing_period: string;
  vat_percent_label: string;
  price_label: string;
  vat_note: string;
  add_seat: {
    action_key: string | null;
    enabled: boolean;
    checkout_status: 'available' | 'unavailable';
    message: string;
  };
  purchase_quote?: {
    quantity: number;
    currency: string;
    billing_period: string;
    unit_price_net: number;
    net_amount: number;
    vat_rate: number;
    vat_percent_label: string;
    vat_amount: number;
    total_amount: number;
    price_source: 'office_commercial_terms' | 'platform_catalog';
    catalog_unit_price_net: number;
    checkout_available: false;
    pay_enabled: false;
    labels: { unit: string; net: string; vat: string; total: string };
  };
  open_intent?: { id: string; status: string; quantity: number } | null;
  available_commands?: {
    quote: { action_key: 'quote_staff_seat_purchase'; enabled: boolean };
    create_intent: { action_key: 'create_staff_seat_purchase_intent'; enabled: boolean };
    cancel_intent: { action_key: 'cancel_staff_seat_purchase_intent'; enabled: boolean };
    pay: { enabled: false };
  };
};

export type UsersRolesInvitationRow = {
  invitation_id: string;
  email: string;
  role: { code: string; label: string };
  status: { code: string; label: string };
  send_count: number;
  last_sent_date: string | null;
  sent_summary: string;
  cancel_confirm: string;
  available_actions: { resend: boolean; cancel: boolean };
};

export type UsersRolesAggregate = {
  aggregate_key: 'users_roles_aggregate';
  organization_id: string;
  ui: UsersRolesUi;
  available_actions: { invite_member: boolean };
  invite_roles: Array<{ code: string; label: string }>;
  owners: UsersRolesMemberRow[];
  members: UsersRolesMemberRow[];
  invitations: UsersRolesInvitationRow[];
  staff_seats: UsersRolesStaffSeats;
};

export type MemberClientAccessEditorAggregate = {
  aggregate_key: 'member_client_access_editor';
  organization_id: string;
  member: { member_id: string; display_name: string; role_label: string };
  access_mode: 'all' | 'selected';
  selected_client_ids: string[];
  selected_client_count: number;
  clients: Array<{ client_id: string; display_name: string; tax_id: string | null }>;
  catalog_truncated: boolean;
};

export type MemberModuleAssignabilityAggregate = {
  aggregate_key: 'member_module_assignability';
  organization_id: string;
  membership_id: string;
  role_code: string;
  member_display_name: string;
  applicable: boolean;
  modules: Array<{
    module_id: string;
    code: string;
    display_name: string;
    organization_entitled: boolean;
    member_assignable: boolean;
    member_enabled: boolean;
    navigation_available: boolean;
  }>;
};

export type MemberProfilePayload = {
  first_name: string;
  last_name: string;
  phone: string;
  role_code?: string;
};

export const fetchUsersRolesAggregate = (orgId: string, init?: RequestInit) =>
  apiJson<UsersRolesAggregate>(`${base(orgId)}/aggregates/users-roles`, init);

export const setMemberProfileCommand = (orgId: string, memberId: string, payload: MemberProfilePayload) =>
  apiJson<UsersRolesAggregate>(`${base(orgId)}/members/${memberId}/commands/set_member_profile`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const closeMemberAccessCommand = (orgId: string, memberId: string) =>
  apiJson<UsersRolesAggregate>(`${base(orgId)}/members/${memberId}/commands/close_member_access`, {
    method: 'POST',
    body: JSON.stringify({}),
  });

export const changeMemberRoleCommand = (orgId: string, memberId: string, role_code: string) =>
  apiJson<UsersRolesAggregate>(`${base(orgId)}/members/${memberId}/commands/change_member_role`, {
    method: 'POST',
    body: JSON.stringify({ role_code }),
  });

export const fetchMemberClientAccessEditor = (orgId: string, memberId: string) =>
  apiJson<MemberClientAccessEditorAggregate>(`${base(orgId)}/members/${memberId}/aggregates/client-access`);

export const setMemberClientAccessCommand = (
  orgId: string,
  memberId: string,
  payload: { access_mode: 'all' | 'selected'; selected_client_ids: string[] },
) =>
  apiJson<{ users_roles_aggregate: UsersRolesAggregate }>(
    `${base(orgId)}/members/${memberId}/commands/set_member_client_access`,
    { method: 'POST', body: JSON.stringify(payload) },
  );

export const fetchMemberModuleAssignability = (orgId: string, memberId: string) =>
  apiJson<MemberModuleAssignabilityAggregate>(`${base(orgId)}/members/${memberId}/aggregates/module-assignability`);

export const setMemberModuleAccessCommand = (orgId: string, memberId: string, moduleIds: string[]) =>
  apiJson<{
    users_roles_aggregate: UsersRolesAggregate;
    module_assignability_aggregate: MemberModuleAssignabilityAggregate;
  }>(`${base(orgId)}/members/${memberId}/commands/set_member_module_access`, {
    method: 'POST',
    body: JSON.stringify({ enabled_modules: moduleIds }),
  });

export const quoteStaffSeatPurchaseCommand = (orgId: string, quantity: number) =>
  apiJson<{ users_roles_aggregate: UsersRolesAggregate }>(`${base(orgId)}/commands/quote_staff_seat_purchase`, {
    method: 'POST',
    body: JSON.stringify({ quantity }),
  });

export const createStaffSeatPurchaseIntentCommand = (orgId: string, quantity: number) =>
  apiJson<{ users_roles_aggregate: UsersRolesAggregate }>(`${base(orgId)}/commands/create_staff_seat_purchase_intent`, {
    method: 'POST',
    body: JSON.stringify({ quantity }),
  });

export const cancelStaffSeatPurchaseIntentCommand = (orgId: string, intentId: string) =>
  apiJson<{ users_roles_aggregate: UsersRolesAggregate }>(`${base(orgId)}/commands/cancel_staff_seat_purchase_intent`, {
    method: 'POST',
    body: JSON.stringify({ intent_id: intentId }),
  });
