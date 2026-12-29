/**
 * Office Vault V2 aggregates and Core integration.
 * Reads are tenant-scoped. File-grant activation stays blocked while D5 is unverified.
 */

import { supabaseAdmin } from '../../db/client.js';
import { config } from '../../config.js';
import type { RequestContext } from '../../shared/context.js';
import { forbidden, unauthorized } from '../../shared/errors.js';
import { isSupabaseMissingTableError, isSupabaseMissingRpcError } from '../../shared/supabase-errors.js';
import { resolveEntitlement } from '../modules/entitlement.service.js';
import { resolveOrganizationClientAccessScopeFromContext } from '../client-operations/organization-client-access.js';
import {
  CATALOG_PAGE_SIZE_DEFAULT,
  D5_STATUS,
  FILE_GRANT_ACTIVATION_BLOCKED,
  OFFICE_VAULT_CATALOG_AGGREGATE_KEY,
  OFFICE_VAULT_DEVICE_AGGREGATE_KEY,
  OFFICE_VAULT_ENTITLEMENT_AGGREGATE_KEY,
  OFFICE_VAULT_INSTALLER_AGGREGATE_KEY,
  OFFICE_VAULT_MODULE_CODE,
  OFFICE_VAULT_RUN_AGGREGATE_KEY,
  OFFICE_VAULT_WORKSPACE_AGGREGATE_KEY,
  SEAL_REUSE_IMPLEMENTED,
  assertOfficeOwnerRole,
  buildOfficeVaultCoEntry,
  clampCatalogPageSize,
  defaultOwnerConfig,
  evaluateQuotaThreshold,
  featureFlagsFromPlanLimits,
  nightWindowGroup,
  parseHistoryWindow,
  standaloneCatalogSources,
  type HistoryWindow,
  type OfficeVaultEntry,
} from './office-vault.pure.js';
import { loadOfficeVaultLicensePurpose } from './office-vault-license.service.js';

type ModuleRow = { id: string; code: string; is_active: boolean; is_system: boolean };

function schemaUnavailable(error: { message?: string; code?: string } | null): boolean {
  return Boolean(error && (isSupabaseMissingTableError(error) || isSupabaseMissingRpcError(error)));
}

export function storageDownloadHosts(): string[] {
  try {
    const host = new URL(config.supabaseUrl).host;
    return host ? [host] : [];
  } catch {
    return [];
  }
}

export async function loadOfficeVaultModuleRow(): Promise<ModuleRow | null> {
  const { data, error } = await supabaseAdmin
    .from('modules')
    .select('id, code, is_active, is_system')
    .eq('code', OFFICE_VAULT_MODULE_CODE)
    .maybeSingle();
  if (error) throw error;
  return (data as ModuleRow | null) ?? null;
}

export async function loadOfficeVaultOwnerConfig(): Promise<ReturnType<typeof defaultOwnerConfig> & Record<string, unknown>> {
  const fallback = defaultOwnerConfig();
  const { data, error } = await supabaseAdmin
    .from('office_vault_owner_config')
    .select('*')
    .eq('id', 'default')
    .maybeSingle();
  if (error) {
    if (schemaUnavailable(error)) return fallback;
    throw error;
  }
  if (!data) return fallback;
  const row = data as Record<string, unknown>;
  return {
    ...fallback,
    ...row,
    enabled_sources: Array.isArray(row.enabled_sources)
      ? (row.enabled_sources as typeof fallback.enabled_sources)
      : fallback.enabled_sources,
    file_grant_activation: 'blocked_d5',
    seal_reuse: false,
  };
}

export async function loadOfficeVaultCoEntry(ctx: RequestContext): Promise<OfficeVaultEntry> {
  const role = ctx.membership?.roleCode ?? null;
  const orgId = ctx.organizationId;
  if (!orgId) {
    return buildOfficeVaultCoEntry({
      role_code: role,
      module_globally_active: false,
      entitlement_status: 'not_entitled',
      org_module_active: false,
    });
  }
  try {
    const mod = await loadOfficeVaultModuleRow();
    if (!mod) {
      return buildOfficeVaultCoEntry({
        role_code: role,
        module_globally_active: false,
        entitlement_status: 'not_entitled',
        org_module_active: false,
      });
    }
    const [entitlement, orgMod] = await Promise.all([
      resolveEntitlement(orgId, mod.id, { id: mod.id, is_system: mod.is_system }),
      supabaseAdmin
        .from('organization_modules')
        .select('status')
        .eq('organization_id', orgId)
        .eq('module_id', mod.id)
        .maybeSingle(),
    ]);
    return buildOfficeVaultCoEntry({
      role_code: role,
      module_globally_active: Boolean(mod.is_active),
      entitlement_status: entitlement.status,
      org_module_active: String(orgMod.data?.status ?? '') === 'active',
    });
  } catch {
    return buildOfficeVaultCoEntry({
      role_code: role,
      module_globally_active: false,
      entitlement_status: 'not_entitled',
      org_module_active: false,
    });
  }
}

export async function assertOfficeVaultOfficeOwner(ctx: RequestContext): Promise<void> {
  if (!ctx.organizationId || !ctx.membership) throw forbidden('Active organization required');
  if (!assertOfficeOwnerRole(ctx.membership.roleCode)) {
    throw forbidden('Office Vault is available to the office owner only', 'OFFICE_VAULT_OWNER_ONLY');
  }
}

export async function assertOfficeVaultOperationalAccess(ctx: RequestContext): Promise<{
  module: ModuleRow;
  entitlement_status: string;
}> {
  await assertOfficeVaultOfficeOwner(ctx);
  const mod = await loadOfficeVaultModuleRow();
  if (!mod) throw forbidden('Office Vault module is not registered', 'OFFICE_VAULT_MODULE_MISSING');
  if (!mod.is_active) throw forbidden('Office Vault is globally disabled', 'MODULE_GLOBALLY_DISABLED');
  const entitlement = await resolveEntitlement(ctx.organizationId!, mod.id, { id: mod.id, is_system: mod.is_system });
  if (entitlement.status !== 'entitled' && entitlement.status !== 'trial') {
    throw forbidden('Office Vault entitlement required', 'MODULE_NOT_ENTITLED');
  }
  const { data: orgMod } = await supabaseAdmin
    .from('organization_modules')
    .select('status')
    .eq('organization_id', ctx.organizationId!)
    .eq('module_id', mod.id)
    .maybeSingle();
  if (String(orgMod?.status ?? '') !== 'active') {
    throw forbidden('Office Vault is not active for this organization', 'MODULE_NOT_ACTIVE');
  }
  return { module: mod, entitlement_status: entitlement.status };
}

async function loadPlanFeatureBlock(moduleId: string, organizationId: string) {
  const { data: sub } = await supabaseAdmin
    .from('organization_module_subscriptions')
    .select('plan_id, status, ends_at, trial_ends_at')
    .eq('organization_id', organizationId)
    .eq('module_id', moduleId)
    .maybeSingle();
  const planId = sub?.plan_id ? String(sub.plan_id) : null;
  let plan: Record<string, unknown> | null = null;
  let limits: Array<{ limit_code: string; limit_value: number | null; is_unlimited: boolean }> = [];
  if (planId) {
    const [{ data: planRow }, { data: limitRows }] = await Promise.all([
      supabaseAdmin.from('module_plans').select('id, code, name, price_amount, currency, billing_period').eq('id', planId).maybeSingle(),
      supabaseAdmin.from('module_plan_limits').select('limit_code, limit_value, is_unlimited').eq('module_plan_id', planId),
    ]);
    plan = (planRow as Record<string, unknown> | null) ?? null;
    limits = ((limitRows ?? []) as Array<{ limit_code: string; limit_value: number | null; is_unlimited: boolean }>).map((r) => ({
      limit_code: String(r.limit_code),
      limit_value: r.limit_value == null ? null : Number(r.limit_value),
      is_unlimited: Boolean(r.is_unlimited),
    }));
  }
  return {
    subscription_status: sub?.status ?? null,
    plan,
    features: featureFlagsFromPlanLimits(limits),
    limits,
  };
}

function currentPeriodYm(now = new Date()): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

export async function buildOfficeVaultQuotaBlock(organizationId: string, ownerConfig: Awaited<ReturnType<typeof loadOfficeVaultOwnerConfig>>) {
  const period = currentPeriodYm();
  const { data, error } = await supabaseAdmin
    .from('office_vault_quota_accounts')
    .select('allowance_bytes, used_bytes, reserved_bytes, period_ym')
    .eq('organization_id', organizationId)
    .maybeSingle();
  if (error && !schemaUnavailable(error)) throw error;
  const allowance = Number(data?.allowance_bytes ?? 0);
  const used = data?.period_ym === period ? Number(data?.used_bytes ?? 0) : 0;
  const reserved = data?.period_ym === period ? Number(data?.reserved_bytes ?? 0) : 0;
  const evaluated = evaluateQuotaThreshold({
    allowance_bytes: allowance,
    used_bytes: used,
    reserved_bytes: reserved,
    warning_ratio: Number(ownerConfig.quota_warning_ratio),
    critical_ratio: Number(ownerConfig.quota_critical_ratio),
  });
  return {
    allowance_bytes: allowance,
    used_bytes: used,
    reserved_bytes: reserved,
    remaining_bytes: evaluated.remaining_bytes,
    threshold_state: evaluated.threshold_state,
    download_paused: evaluated.download_paused && Boolean(ownerConfig.pause_new_downloads_at_quota),
    disabled_reason_key: evaluated.download_paused ? 'officeVault.quotaExhausted' : null,
    period_ym: period,
  };
}

export async function buildOfficeVaultDeviceAggregate(ctx: RequestContext): Promise<Record<string, unknown>> {
  await assertOfficeVaultOfficeOwner(ctx);
  const orgId = ctx.organizationId!;
  const { data, error } = await supabaseAdmin
    .from('office_vault_devices')
    .select('id, device_id, display_name, status, created_at, revoked_at, last_refresh_at, user_id')
    .eq('organization_id', orgId)
    .order('created_at', { ascending: false });
  if (error && !schemaUnavailable(error)) throw error;
  return {
    aggregate_key: OFFICE_VAULT_DEVICE_AGGREGATE_KEY,
    devices: data ?? [],
    schema_ready: !schemaUnavailable(error),
  };
}

export async function buildOfficeVaultEntitlementAggregate(ctx: RequestContext): Promise<Record<string, unknown>> {
  await assertOfficeVaultOfficeOwner(ctx);
  const access = await assertOfficeVaultOperationalAccess(ctx).catch((err) => {
    if (err && typeof err === 'object' && 'statusCode' in err) return null;
    throw err;
  });
  const mod = await loadOfficeVaultModuleRow();
  const ownerConfig = await loadOfficeVaultOwnerConfig();
  const plan = mod ? await loadPlanFeatureBlock(mod.id, ctx.organizationId!) : { subscription_status: null, plan: null, features: {}, limits: [] };
  const quota = await buildOfficeVaultQuotaBlock(ctx.organizationId!, ownerConfig);
  return {
    aggregate_key: OFFICE_VAULT_ENTITLEMENT_AGGREGATE_KEY,
    module_code: OFFICE_VAULT_MODULE_CODE,
    globally_active: Boolean(mod?.is_active),
    entitlement_status: access?.entitlement_status ?? 'not_entitled',
    plan: plan.plan,
    features: plan.features,
    quota,
    file_grant_activation: FILE_GRANT_ACTIVATION_BLOCKED ? 'blocked_d5' : ownerConfig.file_grant_activation,
    d5_status: D5_STATUS,
    seal_reuse: SEAL_REUSE_IMPLEMENTED,
  };
}

export async function buildOfficeVaultInstallerAggregate(ctx: RequestContext): Promise<Record<string, unknown>> {
  await assertOfficeVaultOfficeOwner(ctx);
  const ownerConfig = await loadOfficeVaultOwnerConfig();
  const { data, error } = await supabaseAdmin
    .from('office_vault_installer_issues')
    .select('issue_id, kind, confirmed_at, counted, created_at')
    .eq('organization_id', ctx.organizationId!)
    .order('created_at', { ascending: false });
  if (error && !schemaUnavailable(error)) throw error;
  const counted = (data ?? []).filter((r) => r.counted && r.kind === 'installer').length;
  return {
    aggregate_key: OFFICE_VAULT_INSTALLER_AGGREGATE_KEY,
    installer_available: false,
    installer_unavailable_reason_key: 'officeVault.installerNotHosted',
    free_downloads: Number(ownerConfig.installer_free_downloads),
    subsequent_price_ils: Number(ownerConfig.installer_subsequent_price_ils),
    counted_downloads: counted,
    issues: data ?? [],
    commercial_release_gate: {
      authenticode_required: true,
      trusted_timestamp_required: true,
      signed_installer_required: true,
      certificate_purchased: false,
    },
  };
}

export async function buildOfficeVaultRunAggregate(ctx: RequestContext, runId?: string | null): Promise<Record<string, unknown>> {
  await assertOfficeVaultOperationalAccess(ctx);
  let query = supabaseAdmin
    .from('office_vault_runs')
    .select('*')
    .eq('organization_id', ctx.organizationId!)
    .order('issued_at', { ascending: false })
    .limit(1);
  if (runId) {
    query = supabaseAdmin.from('office_vault_runs').select('*').eq('organization_id', ctx.organizationId!).eq('id', runId).limit(1);
  }
  const { data, error } = await query.maybeSingle();
  if (error && !schemaUnavailable(error)) throw error;
  const { data: orgState } = await supabaseAdmin
    .from('office_vault_org_state')
    .select('last_successful_archive_at, last_run_status')
    .eq('organization_id', ctx.organizationId!)
    .maybeSingle();
  return {
    aggregate_key: OFFICE_VAULT_RUN_AGGREGATE_KEY,
    run: data ?? null,
    last_successful_archive_at: orgState?.last_successful_archive_at ?? null,
    last_run_status: orgState?.last_run_status ?? null,
    completeness_protocol: {
      consistency_mode: 'live_reconcile',
      extra_scans_max: 2,
      success_requires_digest_match: true,
    },
  };
}

function historyArgs(window: HistoryWindow): { kind: string; year: number | null; month: number | null } {
  if (window.kind === 'calendar_year') return { kind: 'calendar_year', year: window.year, month: null };
  if (window.kind === 'period') return { kind: 'period', year: window.year, month: window.month };
  return { kind: 'all', year: null, month: null };
}

export async function buildOfficeVaultCatalogAggregate(
  ctx: RequestContext,
  query: {
    history_window?: unknown;
    page_size?: unknown;
    after_client_id?: string | null;
    after_source_key?: string | null;
    after_record_id?: string | null;
  },
): Promise<Record<string, unknown>> {
  const access = await assertOfficeVaultOperationalAccess(ctx);
  const ownerConfig = await loadOfficeVaultOwnerConfig();
  const licensePurpose = await loadOfficeVaultLicensePurpose(ctx.organizationId);
  const scope = await resolveOrganizationClientAccessScopeFromContext(ctx);
  const window = parseHistoryWindow(query.history_window);
  const hist = historyArgs(window);
  const pageSize = clampCatalogPageSize(query.page_size ?? CATALOG_PAGE_SIZE_DEFAULT);
  const configured = (ownerConfig.enabled_sources as string[]) ?? [];
  const enabled = [...standaloneCatalogSources(licensePurpose)].filter((key) => configured.includes(key));
  const { data, error } = await supabaseAdmin.rpc('office_vault_catalog_page', {
    p_organization_id: ctx.organizationId,
    p_client_ids: scope.authorized_client_ids,
    p_enabled_sources: enabled,
    p_history_kind: hist.kind,
    p_history_year: hist.year,
    p_history_month: hist.month,
    p_after_client_id: query.after_client_id || null,
    p_after_source_key: query.after_source_key || null,
    p_after_record_id: query.after_record_id || null,
    p_page_size: pageSize,
  });
  if (error) {
    if (schemaUnavailable(error)) {
      return {
        aggregate_key: OFFICE_VAULT_CATALOG_AGGREGATE_KEY,
        schema_ready: false,
        consistency_mode: 'live_reconcile',
        clients: [],
        folders: [],
        documents: [],
        pagination: { page_size: pageSize, has_more: false },
        enabled_sources: enabled,
        storage_download_hosts: storageDownloadHosts(),
      };
    }
    throw error;
  }
  const page = (data ?? {}) as Record<string, unknown>;
  const plan = await loadPlanFeatureBlock(access.module.id, ctx.organizationId!);
  return {
    aggregate_key: OFFICE_VAULT_CATALOG_AGGREGATE_KEY,
    schema_ready: true,
    snapshot_id: null,
    consistency_mode: 'live_reconcile',
    issued_at: new Date().toISOString(),
    timezone: 'Asia/Jerusalem',
    history_window: window,
    clients: page.clients ?? [],
    folders: page.folders ?? [],
    parents: page.folders ?? [],
    documents: page.documents ?? [],
    pagination: page.pagination ?? { page_size: pageSize, has_more: false },
    enabled_sources: enabled,
    entitlement_summary: {
      status: access.entitlement_status,
      plan_code: plan.plan ? String((plan.plan as { code?: string }).code ?? '') : null,
      feature_labels: plan.features,
    },
    storage_download_hosts: storageDownloadHosts(),
    file_bytes_included: false,
  };
}

export async function buildOfficeVaultWorkspaceAggregate(ctx: RequestContext): Promise<Record<string, unknown>> {
  const entry = await loadOfficeVaultCoEntry(ctx);
  if (!assertOfficeOwnerRole(ctx.membership?.roleCode)) {
    return {
      aggregate_key: OFFICE_VAULT_WORKSPACE_AGGREGATE_KEY,
      office_vault_entry: entry,
      owner_only: true,
    };
  }
  const ownerConfig = await loadOfficeVaultOwnerConfig();
  const [devices, entitlement, installer, run, quota] = await Promise.all([
    buildOfficeVaultDeviceAggregate(ctx),
    buildOfficeVaultEntitlementAggregate(ctx),
    buildOfficeVaultInstallerAggregate(ctx),
    buildOfficeVaultRunAggregate(ctx).catch(() => ({
      aggregate_key: OFFICE_VAULT_RUN_AGGREGATE_KEY,
      run: null,
    })),
    buildOfficeVaultQuotaBlock(ctx.organizationId!, ownerConfig),
  ]);
  return {
    aggregate_key: OFFICE_VAULT_WORKSPACE_AGGREGATE_KEY,
    office_vault_entry: entry,
    devices: devices.devices,
    entitlement,
    installer,
    run,
    quota,
    night_window: {
      timezone: ownerConfig.night_window_timezone,
      group_hour: nightWindowGroup(ctx.organizationId!),
      hours: ownerConfig.night_window_hours,
    },
    file_grant_activation: 'blocked_d5',
    d5_status: D5_STATUS,
    seal_reuse: false,
    storage_download_hosts: storageDownloadHosts(),
    allowed_actions: entry.allowed_actions,
  };
}

export async function resolveDeviceAccessSession(accessToken: string): Promise<{
  organization_id: string;
  user_id: string;
  device_row_id: string;
  session_id: string;
} | null> {
  const { hashAccessToken } = await import('./office-vault.pure.js');
  const tokenHash = hashAccessToken(accessToken);
  const { data, error } = await supabaseAdmin
    .from('office_vault_device_sessions')
    .select('id, organization_id, user_id, device_row_id, expires_at, revoked_at')
    .eq('access_token_hash', tokenHash)
    .maybeSingle();
  if (error || !data) return null;
  if (data.revoked_at) return null;
  if (new Date(String(data.expires_at)).getTime() <= Date.now()) return null;
  const { data: device } = await supabaseAdmin
    .from('office_vault_devices')
    .select('status')
    .eq('id', data.device_row_id)
    .eq('organization_id', data.organization_id)
    .maybeSingle();
  if (!device || device.status !== 'active') return null;
  return {
    organization_id: String(data.organization_id),
    user_id: String(data.user_id),
    device_row_id: String(data.device_row_id),
    session_id: String(data.id),
  };
}

export function assertDeviceSessionPresent(session: unknown): asserts session is NonNullable<typeof session> {
  if (!session) throw unauthorized('Device session required', 'OFFICE_VAULT_DEVICE_SESSION_REQUIRED');
}

export async function requireOfficeVaultDeviceSession(
  ctx: RequestContext,
  accessToken: string | null | undefined,
): Promise<{
  organization_id: string;
  user_id: string;
  device_row_id: string;
  session_id: string;
}> {
  await assertOfficeVaultOperationalAccess(ctx);
  const token = String(accessToken ?? '').trim();
  if (!token) throw unauthorized('Device session required', 'OFFICE_VAULT_DEVICE_SESSION_REQUIRED');
  const session = await resolveDeviceAccessSession(token);
  assertDeviceSessionPresent(session);
  if (session.organization_id !== ctx.organizationId || session.user_id !== ctx.user.id) {
    throw forbidden('Device session is not bound to this office user', 'OFFICE_VAULT_DEVICE_SESSION_MISMATCH');
  }
  return session;
}
