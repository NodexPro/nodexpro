/**
 * Office Vault V2 pure contracts. No I/O.
 * D5 remains BLOCKED: seal reuse is not implemented; production file-grant activation stays blocked.
 */

import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { roleIsOwner } from '../client-operations/organization-client-access.pure.js';

export const OFFICE_VAULT_MODULE_CODE = 'office-vault' as const;

export const OFFICE_VAULT_CATALOG_AGGREGATE_KEY = 'office_vault_catalog_aggregate' as const;
export const OFFICE_VAULT_DEVICE_AGGREGATE_KEY = 'office_vault_device_aggregate' as const;
export const OFFICE_VAULT_GRANT_AGGREGATE_KEY = 'office_vault_grant_aggregate' as const;
export const OFFICE_VAULT_RUN_AGGREGATE_KEY = 'office_vault_run_aggregate' as const;
export const OFFICE_VAULT_ENTITLEMENT_AGGREGATE_KEY = 'office_vault_entitlement_aggregate' as const;
export const OFFICE_VAULT_INSTALLER_AGGREGATE_KEY = 'office_vault_installer_aggregate' as const;
export const OFFICE_VAULT_WORKSPACE_AGGREGATE_KEY = 'office_vault_workspace_aggregate' as const;
export const OWNER_OFFICE_VAULT_MODULE_AGGREGATE_KEY = 'owner_office_vault_module_aggregate' as const;

export const OFFICE_VAULT_COMMANDS = [
  'office_vault.enroll_device',
  'office_vault.refresh_device_session',
  'office_vault.revoke_device',
  'office_vault.issue_file_grant',
  'office_vault.begin_run',
  'office_vault.finalize_run',
  'office_vault.record_run_stats',
  'office_vault.activate_free',
  'office_vault.upgrade_pro',
  'office_vault.issue_installer',
  'office_vault.confirm_installer_download',
  'office_vault.issue_library_transfer_grant',
  'office_vault.set_owner_config',
  'office_vault.simulate_cost',
  'office_vault.reconcile_usage_month',
  'office_vault.set_org_license_purpose',
] as const;

export type OfficeVaultCommand = (typeof OFFICE_VAULT_COMMANDS)[number];

export const OFFICE_VAULT_SOURCE_KEYS = [
  'client_operations.documents',
  'client_operations.annual_report',
  'client_operations.capital_declaration',
] as const;

export type OfficeVaultSourceKey = (typeof OFFICE_VAULT_SOURCE_KEYS)[number];

export const CATALOG_PAGE_SIZE_DEFAULT = 200;
export const CATALOG_PAGE_SIZE_MAX = 200;
export const SIGNED_URL_TTL_DEFAULT_SEC = 60;
export const SIGNED_URL_TTL_MAX_SEC = 120;
export const DEVICE_ACCESS_TOKEN_TTL_SEC_DEFAULT = 15 * 60;
export const GRANT_CONCURRENCY_DEFAULT = 4;
export const COMPLETENESS_EXTRA_SCANS_MAX = 2;

/** Production file-grant activation stays blocked until a separate owner decision after D5. */
export const FILE_GRANT_ACTIVATION_BLOCKED = true;
export const SEAL_REUSE_IMPLEMENTED = false;
export const D5_STATUS = 'BLOCKED_NOT_VERIFIED' as const;

export type OfficeVaultEntry = {
  visible: true;
  enabled: boolean;
  lock_visible: boolean;
  label_key: string;
  disabled_reason_key: string | null;
  allowed_actions: string[];
};

export type HistoryWindow =
  | { kind: 'all' }
  | { kind: 'calendar_year'; year: number }
  | { kind: 'period'; year: number; month: number };

export type CatalogIdentity = {
  source_key: string;
  document_id: string;
  file_asset_id: string;
  version_identity: string;
};

export type CatalogDigest = {
  count: number;
  hash: string;
};

export function isOfficeVaultCommand(value: string): value is OfficeVaultCommand {
  return (OFFICE_VAULT_COMMANDS as readonly string[]).includes(value);
}

export function clampCatalogPageSize(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return CATALOG_PAGE_SIZE_DEFAULT;
  return Math.min(CATALOG_PAGE_SIZE_MAX, Math.floor(n));
}

export function clampSignedUrlTtlSec(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return SIGNED_URL_TTL_DEFAULT_SEC;
  return Math.min(SIGNED_URL_TTL_MAX_SEC, Math.max(1, Math.floor(n)));
}

export function parseHistoryWindow(raw: unknown): HistoryWindow {
  if (raw == null || raw === 'all') return { kind: 'all' };
  if (raw === 'calendar_year') {
    return { kind: 'calendar_year', year: new Date().getUTCFullYear() };
  }
  if (typeof raw === 'object') {
    const obj = raw as { kind?: unknown; year?: unknown; month?: unknown };
    const year = Number(obj.year);
    const month = Number(obj.month);
    if (obj.kind === 'calendar_year' && Number.isInteger(year)) {
      return { kind: 'calendar_year', year };
    }
    if (Number.isInteger(year) && Number.isInteger(month) && month >= 1 && month <= 12) {
      return { kind: 'period', year, month };
    }
  }
  return { kind: 'all' };
}

export function identityKey(row: CatalogIdentity): string {
  return `${row.source_key}|${row.document_id}|${row.file_asset_id}|${row.version_identity}`;
}

export function foldCatalogDigest(identities: readonly CatalogIdentity[]): CatalogDigest {
  const keys = [...new Set(identities.map(identityKey))].sort();
  const hash = createHash('sha256');
  for (const key of keys) {
    hash.update(key);
    hash.update('\n');
  }
  return { count: keys.length, hash: hash.digest('hex') };
}

export function digestsEqual(a: CatalogDigest | null | undefined, b: CatalogDigest | null | undefined): boolean {
  if (!a || !b) return false;
  return a.count === b.count && a.hash === b.hash;
}

export type CompletenessDecision =
  | { status: 'successful' }
  | { status: 'retry_scan'; extra_scans_used: number }
  | { status: 'incomplete'; reason: string };

export function decideArchiveCompleteness(input: {
  received: CatalogDigest;
  end: CatalogDigest;
  extra_scans_used: number;
  required_items_satisfied: boolean;
  unsafe_filesystem_skip: boolean;
  quota_exhausted: boolean;
}): CompletenessDecision {
  if (input.quota_exhausted) {
    return { status: 'incomplete', reason: 'quota_exhausted' };
  }
  if (input.unsafe_filesystem_skip) {
    return { status: 'incomplete', reason: 'unsafe_filesystem_skip' };
  }
  if (!digestsEqual(input.received, input.end)) {
    if (input.extra_scans_used < COMPLETENESS_EXTRA_SCANS_MAX) {
      return { status: 'retry_scan', extra_scans_used: input.extra_scans_used + 1 };
    }
    return { status: 'incomplete', reason: 'catalog_digest_mismatch' };
  }
  if (!input.required_items_satisfied) {
    return { status: 'incomplete', reason: 'required_items_missing' };
  }
  return { status: 'successful' };
}

export function lastSuccessfulArchiveAdvances(status: string): boolean {
  return status === 'successful';
}

export type QuotaThresholdState = 'ok' | 'quota_warning' | 'quota_critical' | 'quota_exhausted';

export function evaluateQuotaThreshold(input: {
  allowance_bytes: number;
  used_bytes: number;
  reserved_bytes: number;
  warning_ratio: number;
  critical_ratio: number;
}): {
  remaining_bytes: number;
  used_ratio: number;
  threshold_state: QuotaThresholdState;
  download_paused: boolean;
} {
  const allowance = Math.max(0, Number(input.allowance_bytes) || 0);
  const used = Math.max(0, Number(input.used_bytes) || 0);
  const reserved = Math.max(0, Number(input.reserved_bytes) || 0);
  const consumed = used + reserved;
  const remaining = Math.max(0, allowance - consumed);
  const used_ratio = allowance <= 0 ? 1 : consumed / allowance;
  const warning = Number.isFinite(input.warning_ratio) ? input.warning_ratio : 0.8;
  const critical = Number.isFinite(input.critical_ratio) ? input.critical_ratio : 0.9;
  let threshold_state: QuotaThresholdState = 'ok';
  if (used_ratio >= 1 || remaining <= 0) threshold_state = 'quota_exhausted';
  else if (used_ratio >= critical) threshold_state = 'quota_critical';
  else if (used_ratio >= warning) threshold_state = 'quota_warning';
  return {
    remaining_bytes: remaining,
    used_ratio,
    threshold_state,
    download_paused: threshold_state === 'quota_exhausted',
  };
}

export function commercialBytesForGrant(input: {
  logical_bytes: number;
  already_delivered_identity: boolean;
}): number {
  if (input.already_delivered_identity) return 0;
  return Math.max(0, Math.floor(input.logical_bytes) || 0);
}

export function hashDeviceSecret(secret: string): { salt: string; hash: string } {
  const salt = randomBytes(16).toString('base64url');
  const hash = scryptSync(secret.trim(), salt, 32).toString('base64url');
  return { salt, hash };
}

export function deviceSecretMatches(secret: string, salt: string, hash: string): boolean {
  const candidate = scryptSync(secret.trim(), salt, 32);
  const expected = Buffer.from(hash, 'base64url');
  if (candidate.length !== expected.length) return false;
  return timingSafeEqual(candidate, expected);
}

export function generateDeviceSecret(): string {
  return randomBytes(32).toString('base64url');
}

export function hashAccessToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function buildOfficeVaultCoEntry(input: {
  role_code: string | null | undefined;
  module_globally_active: boolean;
  entitlement_status: string;
  org_module_active: boolean;
}): OfficeVaultEntry {
  const owner = roleIsOwner(input.role_code);
  const entitled = input.entitlement_status === 'entitled' || input.entitlement_status === 'trial';
  const enabled = owner && input.module_globally_active && entitled && input.org_module_active;
  let disabled_reason_key: string | null = null;
  if (!owner) disabled_reason_key = 'officeVault.ownerOnly';
  else if (!input.module_globally_active) disabled_reason_key = 'officeVault.moduleOff';
  else if (!entitled) disabled_reason_key = 'officeVault.notEntitled';
  else if (!input.org_module_active) disabled_reason_key = 'officeVault.orgInactive';
  return {
    visible: true,
    enabled,
    lock_visible: !enabled,
    label_key: 'officeVault.archive',
    disabled_reason_key,
    allowed_actions: enabled
      ? [
          'office_vault.enroll_device',
          'office_vault.issue_installer',
          'office_vault.activate_free',
          'office_vault.upgrade_pro',
        ]
      : [],
  };
}

export function assertOfficeOwnerRole(roleCode: string | null | undefined): boolean {
  return roleIsOwner(roleCode);
}

export function nightWindowGroup(organizationId: string): 2 | 3 | 4 | 5 {
  const hex = createHash('sha256').update(organizationId).digest('hex').slice(0, 8);
  const n = Number.parseInt(hex, 16);
  return ([2, 3, 4, 5] as const)[n % 4];
}

export function defaultOwnerConfig() {
  return {
    signed_url_ttl_sec: SIGNED_URL_TTL_DEFAULT_SEC,
    grant_concurrency_per_org: GRANT_CONCURRENCY_DEFAULT,
    platform_hash_concurrency: 2,
    device_access_token_ttl_sec: DEVICE_ACCESS_TOKEN_TTL_SEC_DEFAULT,
    max_devices_per_org: 5,
    quota_warning_ratio: 0.8,
    quota_critical_ratio: 0.9,
    pause_new_downloads_at_quota: true,
    auto_upgrade_free_to_pro: false,
    auto_charge_overage: false,
    installer_free_downloads: 2,
    installer_subsequent_price_ils: 0,
    enabled_sources: [...OFFICE_VAULT_SOURCE_KEYS],
    file_grant_activation: 'blocked_d5' as const,
    seal_reuse: false,
    night_window_timezone: 'Asia/Jerusalem',
    night_window_hours: [2, 3, 4, 5],
  };
}

export type OfficeVaultLicensePurpose = 'accounting_office' | 'vault_standalone';

export const STANDALONE_ALLOWED_MODULE_CODES = [OFFICE_VAULT_MODULE_CODE] as const;

export const STANDALONE_DENIED_PRODUCT_MODULE_CODES = [
  'client-operations',
  'accounting',
  'payroll',
  'docflow',
  'invoice',
  'clients',
  'income',
  'reminder',
] as const;

export function parseLicensePurpose(raw: unknown): OfficeVaultLicensePurpose {
  return raw === 'vault_standalone' ? 'vault_standalone' : 'accounting_office';
}

/**
 * Overlay after evaluateModuleEntitlement. Accounting offices are unchanged.
 * Standalone Pro may entitle office-vault only; accounting product modules stay not_entitled.
 * System modules are not filtered here (Core auth/org/session).
 */
export function applyVaultStandaloneAllowlist(input: {
  module_code: string;
  is_system: boolean;
  license_purpose: OfficeVaultLicensePurpose;
  entitlement: { status: string; reason?: string };
}): { status: 'entitled' | 'trial' | 'not_entitled' | 'expired'; reason?: string } {
  const status = input.entitlement.status as 'entitled' | 'trial' | 'not_entitled' | 'expired';
  if (input.license_purpose !== 'vault_standalone') {
    return { status, reason: input.entitlement.reason };
  }
  if (input.is_system) {
    return { status, reason: input.entitlement.reason };
  }
  const code = String(input.module_code ?? '').trim();
  if (code === OFFICE_VAULT_MODULE_CODE) {
    return { status, reason: input.entitlement.reason };
  }
  return {
    status: 'not_entitled',
    reason: 'Standalone Office Vault tenant cannot use accounting product modules',
  };
}

export function standaloneCatalogSources(licensePurpose: OfficeVaultLicensePurpose): readonly string[] {
  if (licensePurpose === 'vault_standalone') return [];
  return OFFICE_VAULT_SOURCE_KEYS;
}

export function featureFlagsFromPlanLimits(
  limits: ReadonlyArray<{ limit_code: string; limit_value: number | null; is_unlimited: boolean }>,
): Record<string, boolean | number | null> {
  const out: Record<string, boolean | number | null> = {};
  for (const row of limits) {
    if (row.limit_code.startsWith('vault_feature_')) {
      out[row.limit_code] = row.is_unlimited ? true : Number(row.limit_value) > 0;
    } else {
      out[row.limit_code] = row.is_unlimited ? null : row.limit_value;
    }
  }
  return out;
}
