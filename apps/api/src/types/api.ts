// DTOs and API types. Frontend consumes these; no business logic here.

export type UiLanguageCode = string;

export interface SidebarAccountBlockModel {
  organization_name: string | null;
  user_display_name: string;
  user_email: string;
  organization_switcher: {
    visible: boolean;
    label: string;
    organizations: Array<{ organization_id: string; name: string; selected: boolean }>;
  };
  language_selector: {
    /** Backend-owned: false hides the control in the UI (capability is kept). */
    visible: boolean;
    label: string;
    current_value: UiLanguageCode;
    options: Array<{ value: UiLanguageCode; label: string }>;
  };
  logout_action: {
    /** false for employees: sign-out is not shown in the sidebar (logout capability is untouched). */
    visible: boolean;
    label: string;
    command_key: 'logout';
  };
  /** Employee-only office identity line (משרד / name). */
  office_context: {
    visible: boolean;
    label: string;
    name: string | null;
  };
  /** Employee workspace top line (היי, <first name>); null for everyone else. */
  workspace_greeting: { text: string; direction: 'ltr' | 'rtl' } | null;
  /** NodexPro Drive installer chrome. Hidden when the caller cannot read documents. */
  drive?: {
    visible: boolean;
    label: string;
    download_label: string;
    close_label: string;
    instruction: string;
    download_error: string;
    installer_available: boolean;
    installer_file_name: string;
  };
}

export type ShellProfile = 'income_only' | 'full_platform' | 'worker' | 'closed';

export interface SessionNavItemDto {
  path: string;
  label: string;
  label_key?: string;
  order: number;
}

export interface AccountSecurityAggregate {
  primary_login_email: string;
  primary_email_verified: boolean;
  additional_login_email: string | null;
  additional_status: string | null;
  additional_pending_email: string | null;
  allowed_actions: string[];
  password_indicator: string;
  password_reveal_forbidden: boolean;
}

export interface LocalizationAggregate {
  country: {
    code: string | null;
    options: Array<{ code: string; label: string }>;
    pack_status: string | null;
    legal_jurisdiction_note: string;
  };
  language: {
    current: string;
    persisted: boolean;
    options: Array<{ locale: string; name: string; direction: 'ltr' | 'rtl' }>;
  };
  timezone: {
    current: string;
    options: Array<{ value: string; label: string }>;
    historical_note: string;
  };
  date_format: {
    current: string;
    options: Array<{ value: string; label: string }>;
  };
  display_currency: {
    current: string;
    options: Array<{ code: string; label: string; symbol: string }>;
    accounting_base_note: string;
  };
}

export interface MeResponse {
  user: {
    id: string;
    email: string;
    fullName: string | null;
    status: string;
    email_verified?: boolean;
  };
  account_security?: AccountSecurityAggregate;
  localization?: LocalizationAggregate;
  organizations: { id: string; name: string }[];
  activeOrganizationId: string | null;
  permissions: string[];
  enabledModules: string[];
  /** Nav items for sidebar: core routes only (no /m/* module apps). */
  navItems: SessionNavItemDto[];
  /** Active module apps shown under Modules in sidebar. */
  moduleAppNavItems?: { path: string; label: string }[];
  /** Backend-owned shell routing (INC-3.5). */
  shell_profile: ShellProfile;
  default_route: string;
  /** Backend-filtered nav for the active shell. */
  visible_nav_items: SessionNavItemDto[];
  /** Same truth as visible_nav_items. Workers do not receive office-admin entries. */
  available_navigation: SessionNavItemDto[];
  /** Entitled module apps. Stage 5.4 will filter this list per member. */
  available_modules: SessionNavItemDto[];
  /** Office-administration actions. Empty for Staff/Viewer. */
  available_actions: string[];
  income_onboarding_complete: boolean;
  /** Ready-to-render sidebar account block (session aggregate). */
  sidebar_account_block: SidebarAccountBlockModel;
}

export type AuthSessionState =
  | 'platform_owner'
  | 'needs_onboarding'
  | 'needs_org_selection'
  | 'ready'
  | 'blocked'
  | 'mfa_challenge';

export type MfaEnrollmentState = 'not_enrolled' | 'enrollment_pending' | 'enabled';

export interface AuthSessionMfaSnapshot {
  enrollment_state: MfaEnrollmentState;
  challenge_required: boolean;
  policy_requirement: 'optional' | 'mandatory';
}

export interface AuthSessionAggregateResponse extends MeResponse {
  session_state: AuthSessionState;
  redirect_to: string;
  allowed_actions: string[];
  mfa: AuthSessionMfaSnapshot;
}

export type EntitlementStatus = 'not_entitled' | 'entitled' | 'trial' | 'expired' | 'restricted';
export type ActivationStatus = 'inactive' | 'activating' | 'active' | 'suspended' | 'deactivated';

export interface ModulePlanLimitDto {
  limitCode: string;
  limitValue: number | null;
  isUnlimited: boolean;
}

export interface ModulePlanItemDto {
  id: string;
  code: string;
  name: string;
  nameKey: string;
  billingPeriod: string;
  currency: string;
  priceAmount: number;
  sortOrder: number;
  limits: ModulePlanLimitDto[];
}

export interface ModuleSubscriptionItemDto {
  id: string;
  modulePlanId: string;
  planName: string;
  planNameKey: string;
  statusKey: string;
  currency: string;
  priceAmount: number;
  status: string;
  startedAt: string;
  endsAt: string | null;
}

export interface ModuleStateItem {
  moduleId: string;
  code: string;
  name: string;
  nameKey: string;
  version: string;
  scopeType: string;
  category: string | null;
  dependencies: string[];
  entitlementStatus: EntitlementStatus;
  activationStatus: ActivationStatus;
  canActivate: boolean;
  canDeactivate: boolean;
  blockReason: string | null;
  blockReasonKey: string | null;
  navPath: string | null;
  navLabel: string | null;
  navOrder: number;
  isSystem: boolean;
  availablePlans: ModulePlanItemDto[];
  currentSubscription: ModuleSubscriptionItemDto | null;
  canSelectPlan: boolean;
  canChangePlan: boolean;
}

export interface TrialStateDto {
  hasLegalIdentity: boolean;
  trialStatus: 'none' | 'not_started' | 'trialing' | 'trial_expired' | 'converted' | 'blocked';
  startedAt: string | null;
  endsAt: string | null;
  blocked: boolean;
}

export interface ModulesBillingSubscriptionRow {
  module_id: string;
  name: string;
  activation_status: string;
  billing_period: string | null;
  currency: string;
  price_amount: number;
  started_at: string;
  ends_at: string | null;
}

export interface ModulesStateResponse {
  trialState: TrialStateDto;
  modules: ModuleStateItem[];
  billing: {
    subscribed_commercial_modules: ModulesBillingSubscriptionRow[];
  };
}

export interface CreateOrganizationBody {
  name: string;
  legalName?: string;
  countryCode: string;
  timezone?: string;
}

/** Response from POST /organizations. Enough for frontend to set context and refetch /me. */
export interface CreateOrganizationResponse {
  id: string;
  name: string;
  /** Same as id for create flow; set as X-Organization-Id when calling /me. */
  activeOrganizationId: string;
  /** Confirms current user was added as member (admin role). */
  membershipCreated: boolean;
}

export interface SetActiveOrgBody {
  organizationId: string;
}

export interface AddMemberBody {
  userId: string;
  roleId: string;
}

export interface UpdateMemberBody {
  roleId?: string;
}
