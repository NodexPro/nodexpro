/**
 * Office Vault named commands. Each command returns the full refreshed aggregate of its context.
 * Production file-grant activation is blocked while D5 is unverified. Seal reuse is not implemented.
 */

import { randomUUID } from 'node:crypto';
import { supabaseAdmin } from '../../db/client.js';
import type { RequestContext } from '../../shared/context.js';
import { badRequest, conflict, forbidden } from '../../shared/errors.js';
import { AUDIT_ACTIONS, writeAudit } from '../../shared/audit-events.js';
import { isSupabaseMissingTableError } from '../../shared/supabase-errors.js';
import { assertPlatformOwner } from '../../shared/platform-owner.js';
import { selectPlan } from '../modules/module-commerce.service.js';
import { activateModule } from '../modules/activation.service.js';
import {
  D5_STATUS,
  FILE_GRANT_ACTIVATION_BLOCKED,
  OFFICE_VAULT_GRANT_AGGREGATE_KEY,
  OFFICE_VAULT_MODULE_CODE,
  SEAL_REUSE_IMPLEMENTED,
  decideArchiveCompleteness,
  deviceSecretMatches,
  generateDeviceSecret,
  hashAccessToken,
  hashDeviceSecret,
  isOfficeVaultCommand,
  lastSuccessfulArchiveAdvances,
  parseHistoryWindow,
  parseLicensePurpose,
  standaloneCatalogSources,
  type CatalogDigest,
  type OfficeVaultCommand,
} from './office-vault.pure.js';
import {
  assertOfficeVaultOfficeOwner,
  assertOfficeVaultOperationalAccess,
  buildOfficeVaultCatalogAggregate,
  buildOfficeVaultDeviceAggregate,
  buildOfficeVaultEntitlementAggregate,
  buildOfficeVaultInstallerAggregate,
  buildOfficeVaultRunAggregate,
  buildOfficeVaultWorkspaceAggregate,
  loadOfficeVaultModuleRow,
  loadOfficeVaultOwnerConfig,
  requireOfficeVaultDeviceSession,
} from './office-vault.service.js';
import { loadOfficeVaultLicensePurpose } from './office-vault-license.service.js';
import { buildOwnerOfficeVaultModuleAggregate } from './office-vault-owner.service.js';

type CommandBody = Record<string, unknown>;

function schemaMissing(error: { message?: string; code?: string } | null): boolean {
  return Boolean(error && isSupabaseMissingTableError(error));
}

async function auditVault(
  ctx: RequestContext,
  action: string,
  entityType: string,
  entityId: string | null,
  payload: Record<string, unknown>,
) {
  await writeAudit({
    organizationId: ctx.organizationId,
    actorUserId: ctx.user.id,
    moduleCode: OFFICE_VAULT_MODULE_CODE,
    entityType,
    entityId,
    action,
    payload,
  });
}

async function issueAccessToken(params: {
  organizationId: string;
  userId: string;
  deviceRowId: string;
  ttlSec: number;
}): Promise<{ access_token: string; expires_at: string }> {
  const access_token = generateDeviceSecret();
  const expires_at = new Date(Date.now() + params.ttlSec * 1000).toISOString();
  const { error } = await supabaseAdmin.from('office_vault_device_sessions').insert({
    organization_id: params.organizationId,
    device_row_id: params.deviceRowId,
    user_id: params.userId,
    access_token_hash: hashAccessToken(access_token),
    expires_at,
  });
  if (error) throw error;
  return { access_token, expires_at };
}

async function commandEnrollDevice(ctx: RequestContext, body: CommandBody) {
  await assertOfficeVaultOperationalAccess(ctx);
  const ownerConfig = await loadOfficeVaultOwnerConfig();
  const deviceId = String(body.device_id ?? '').trim();
  const attestation = String(body.attestation ?? '').trim();
  if (!deviceId || !attestation) throw badRequest('device_id and attestation are required');
  const { count, error: countErr } = await supabaseAdmin
    .from('office_vault_devices')
    .select('id', { count: 'exact', head: true })
    .eq('organization_id', ctx.organizationId!)
    .eq('status', 'active');
  if (countErr) throw countErr;
  if ((count ?? 0) >= Number(ownerConfig.max_devices_per_org)) {
    throw forbidden('Device limit reached', 'OFFICE_VAULT_DEVICE_LIMIT');
  }
  const refresh = generateDeviceSecret();
  const hashed = hashDeviceSecret(refresh);
  const attestationHash = hashDeviceSecret(attestation);
  const { data, error } = await supabaseAdmin
    .from('office_vault_devices')
    .upsert(
      {
        organization_id: ctx.organizationId,
        user_id: ctx.user.id,
        device_id: deviceId,
        display_name: typeof body.display_name === 'string' ? body.display_name : null,
        attestation_hash: `${attestationHash.salt}:${attestationHash.hash}`,
        refresh_salt: hashed.salt,
        refresh_hash: hashed.hash,
        previous_refresh_hash: null,
        status: 'active',
        revoked_at: null,
      },
      { onConflict: 'organization_id,device_id' },
    )
    .select('id')
    .single();
  if (error) throw error;
  const tokens = await issueAccessToken({
    organizationId: ctx.organizationId!,
    userId: ctx.user.id,
    deviceRowId: String(data.id),
    ttlSec: Number(ownerConfig.device_access_token_ttl_sec),
  });
  await auditVault(ctx, AUDIT_ACTIONS.OFFICE_VAULT_DEVICE_ENROLLED, 'office_vault_device', String(data.id), {
    command: 'office_vault.enroll_device',
    device_id: deviceId,
  });
  return {
    ok: true,
    command: 'office_vault.enroll_device',
    refresh_secret: refresh,
    access_token: tokens.access_token,
    access_expires_at: tokens.expires_at,
    aggregate: await buildOfficeVaultDeviceAggregate(ctx),
  };
}

async function commandRefreshDeviceSession(ctx: RequestContext, body: CommandBody) {
  await assertOfficeVaultOfficeOwner(ctx);
  const deviceId = String(body.device_id ?? '').trim();
  const refresh = String(body.refresh_secret ?? '').trim();
  const attestation = String(body.attestation ?? '').trim();
  if (!deviceId || !refresh || !attestation) throw badRequest('device_id, refresh_secret and attestation are required');
  const { data: device, error } = await supabaseAdmin
    .from('office_vault_devices')
    .select('*')
    .eq('organization_id', ctx.organizationId!)
    .eq('device_id', deviceId)
    .maybeSingle();
  if (error) throw error;
  if (!device || device.status !== 'active') throw forbidden('Device is not authorized', 'OFFICE_VAULT_DEVICE_REVOKED');
  if (String(device.user_id) !== ctx.user.id) throw forbidden('Device is bound to another user');
  const [attSalt, attHash] = String(device.attestation_hash).split(':');
  if (!attSalt || !attHash || !deviceSecretMatches(attestation, attSalt, attHash)) {
    throw forbidden('Device attestation failed', 'OFFICE_VAULT_ATTESTATION_FAILED');
  }
  const matchesCurrent = deviceSecretMatches(refresh, String(device.refresh_salt), String(device.refresh_hash));
  if (!matchesCurrent) {
    const previous = String(device.previous_refresh_hash ?? '');
    const [prevSalt, prevHash] = previous.split(':');
    if (prevSalt && prevHash && deviceSecretMatches(refresh, prevSalt, prevHash)) {
      await supabaseAdmin
        .from('office_vault_devices')
        .update({ status: 'revoked', revoked_at: new Date().toISOString() })
        .eq('id', device.id)
        .eq('organization_id', ctx.organizationId!);
      await supabaseAdmin
        .from('office_vault_device_sessions')
        .update({ revoked_at: new Date().toISOString() })
        .eq('device_row_id', device.id)
        .eq('organization_id', ctx.organizationId!);
      await auditVault(ctx, AUDIT_ACTIONS.OFFICE_VAULT_DEVICE_REFRESH_REUSE, 'office_vault_device', String(device.id), {
        command: 'office_vault.refresh_device_session',
        reason: 'refresh_reuse',
      });
      throw forbidden('Refresh credential reuse detected; device revoked', 'OFFICE_VAULT_REFRESH_REUSE');
    }
    throw forbidden('Refresh credential rejected', 'OFFICE_VAULT_REFRESH_REJECTED');
  }
  const nextRefresh = generateDeviceSecret();
  const nextHash = hashDeviceSecret(nextRefresh);
  await supabaseAdmin
    .from('office_vault_devices')
    .update({
      previous_refresh_hash: `${device.refresh_salt}:${device.refresh_hash}`,
      refresh_salt: nextHash.salt,
      refresh_hash: nextHash.hash,
      last_refresh_at: new Date().toISOString(),
    })
    .eq('id', device.id)
    .eq('organization_id', ctx.organizationId!);
  await supabaseAdmin
    .from('office_vault_device_sessions')
    .update({ revoked_at: new Date().toISOString() })
    .eq('device_row_id', device.id)
    .is('revoked_at', null);
  const ownerConfig = await loadOfficeVaultOwnerConfig();
  const tokens = await issueAccessToken({
    organizationId: ctx.organizationId!,
    userId: ctx.user.id,
    deviceRowId: String(device.id),
    ttlSec: Number(ownerConfig.device_access_token_ttl_sec),
  });
  await auditVault(ctx, AUDIT_ACTIONS.OFFICE_VAULT_DEVICE_REFRESHED, 'office_vault_device', String(device.id), {
    command: 'office_vault.refresh_device_session',
  });
  return {
    ok: true,
    command: 'office_vault.refresh_device_session',
    refresh_secret: nextRefresh,
    access_token: tokens.access_token,
    access_expires_at: tokens.expires_at,
    aggregate: await buildOfficeVaultDeviceAggregate(ctx),
  };
}

async function commandRevokeDevice(ctx: RequestContext, body: CommandBody) {
  await assertOfficeVaultOfficeOwner(ctx);
  const deviceRowId = String(body.device_row_id ?? body.device_id ?? '').trim();
  if (!deviceRowId) throw badRequest('device_row_id is required');
  const { data: device, error } = await supabaseAdmin
    .from('office_vault_devices')
    .select('id, device_id')
    .eq('organization_id', ctx.organizationId!)
    .or(`id.eq.${deviceRowId},device_id.eq.${deviceRowId}`)
    .maybeSingle();
  if (error) throw error;
  if (!device) throw badRequest('Device not found');
  await supabaseAdmin
    .from('office_vault_devices')
    .update({ status: 'revoked', revoked_at: new Date().toISOString() })
    .eq('id', device.id)
    .eq('organization_id', ctx.organizationId!);
  await supabaseAdmin
    .from('office_vault_device_sessions')
    .update({ revoked_at: new Date().toISOString() })
    .eq('device_row_id', device.id)
    .eq('organization_id', ctx.organizationId!);
  await auditVault(ctx, AUDIT_ACTIONS.OFFICE_VAULT_DEVICE_REVOKED, 'office_vault_device', String(device.id), {
    command: 'office_vault.revoke_device',
  });
  return {
    ok: true,
    command: 'office_vault.revoke_device',
    local_library_deleted: false,
    aggregate: await buildOfficeVaultDeviceAggregate(ctx),
  };
}

async function commandIssueFileGrant(ctx: RequestContext, _body: CommandBody, deviceAccessToken?: string | null) {
  await requireOfficeVaultDeviceSession(ctx, deviceAccessToken);
  await auditVault(ctx, AUDIT_ACTIONS.OFFICE_VAULT_FILE_GRANT_BLOCKED, 'office_vault_grant', null, {
    command: 'office_vault.issue_file_grant',
    d5_status: D5_STATUS,
    seal_reuse: SEAL_REUSE_IMPLEMENTED,
    file_grant_activation: FILE_GRANT_ACTIVATION_BLOCKED ? 'blocked_d5' : 'blocked_d5',
  });
  throw forbidden(
    'Production file-grant activation is blocked until a separate owner decision after D5 verification',
    'OFFICE_VAULT_FILE_GRANT_BLOCKED_D5',
  );
}

async function digestForOrg(ctx: RequestContext, historyWindow: unknown): Promise<CatalogDigest> {
  const ownerConfig = await loadOfficeVaultOwnerConfig();
  const licensePurpose = await loadOfficeVaultLicensePurpose(ctx.organizationId);
  const window = parseHistoryWindow(historyWindow);
  const { resolveOrganizationClientAccessScopeFromContext } = await import(
    '../client-operations/organization-client-access.js'
  );
  const scope = await resolveOrganizationClientAccessScopeFromContext(ctx);
  const hist =
    window.kind === 'calendar_year'
      ? { kind: 'calendar_year', year: window.year, month: null as number | null }
      : window.kind === 'period'
        ? { kind: 'period', year: window.year, month: window.month }
        : { kind: 'all', year: null as number | null, month: null as number | null };
  const configured = (ownerConfig.enabled_sources as string[]) ?? [];
  const enabled = [...standaloneCatalogSources(licensePurpose)].filter((key) => configured.includes(key));
  const { data, error } = await supabaseAdmin.rpc('office_vault_catalog_digest', {
    p_organization_id: ctx.organizationId,
    p_client_ids: scope.authorized_client_ids,
    p_enabled_sources: enabled,
    p_history_kind: hist.kind,
    p_history_year: hist.year,
    p_history_month: hist.month,
  });
  if (error) throw error;
  const row = (data ?? {}) as { count?: number; hash?: string };
  return { count: Number(row.count ?? 0), hash: String(row.hash ?? '0') };
}

async function commandBeginRun(ctx: RequestContext, body: CommandBody, deviceAccessToken?: string | null) {
  const device = await requireOfficeVaultDeviceSession(ctx, deviceAccessToken);
  const digest = await digestForOrg(ctx, body.history_window);
  const { data, error } = await supabaseAdmin
    .from('office_vault_runs')
    .insert({
      organization_id: ctx.organizationId,
      user_id: ctx.user.id,
      device_row_id: device.device_row_id,
      history_window: parseHistoryWindow(body.history_window),
      consistency_mode: 'live_reconcile',
      catalog_digest_start: digest,
      status: 'open',
    })
    .select('id')
    .single();
  if (error) throw error;
  await auditVault(ctx, AUDIT_ACTIONS.OFFICE_VAULT_RUN_BEGUN, 'office_vault_run', String(data.id), {
    command: 'office_vault.begin_run',
  });
  return {
    ok: true,
    command: 'office_vault.begin_run',
    run_id: data.id,
    catalog_digest_start: digest,
    aggregate: await buildOfficeVaultRunAggregate(ctx, String(data.id)),
  };
}

async function commandFinalizeRun(ctx: RequestContext, body: CommandBody, deviceAccessToken?: string | null) {
  await requireOfficeVaultDeviceSession(ctx, deviceAccessToken);
  const runId = String(body.run_id ?? '').trim();
  if (!runId) throw badRequest('run_id is required');
  const { data: run, error } = await supabaseAdmin
    .from('office_vault_runs')
    .select('*')
    .eq('organization_id', ctx.organizationId!)
    .eq('id', runId)
    .maybeSingle();
  if (error) throw error;
  if (!run) throw badRequest('Run not found');
  const end = await digestForOrg(ctx, run.history_window);
  const received = (body.catalog_digest_received ?? run.catalog_digest_received) as CatalogDigest | undefined;
  const extra = Number(body.extra_scans_used ?? run.extra_scans_used ?? 0);
  const decision = decideArchiveCompleteness({
    received: received ?? { count: -1, hash: '' },
    end,
    extra_scans_used: extra,
    required_items_satisfied: body.required_items_satisfied === true,
    unsafe_filesystem_skip: body.unsafe_filesystem_skip === true,
    quota_exhausted: body.quota_exhausted === true,
  });
  const status = decision.status === 'retry_scan' ? 'open' : decision.status;
  await supabaseAdmin
    .from('office_vault_runs')
    .update({
      catalog_digest_end: end,
      catalog_digest_received: received ?? null,
      extra_scans_used: decision.status === 'retry_scan' ? decision.extra_scans_used : extra,
      status: decision.status === 'retry_scan' ? 'open' : status,
      finalized_at: decision.status === 'retry_scan' ? null : new Date().toISOString(),
    })
    .eq('id', runId)
    .eq('organization_id', ctx.organizationId!);
  if (decision.status !== 'retry_scan') {
    const patch: Record<string, unknown> = {
      last_run_status: decision.status,
      updated_at: new Date().toISOString(),
    };
    if (lastSuccessfulArchiveAdvances(decision.status)) {
      patch.last_successful_archive_at = new Date().toISOString();
    }
    await supabaseAdmin.from('office_vault_org_state').upsert({
      organization_id: ctx.organizationId,
      ...patch,
    });
  }
  await auditVault(ctx, AUDIT_ACTIONS.OFFICE_VAULT_RUN_FINALIZED, 'office_vault_run', runId, {
    command: 'office_vault.finalize_run',
    decision: decision.status,
  });
  return {
    ok: true,
    command: 'office_vault.finalize_run',
    decision,
    catalog_digest_end: end,
    aggregate: await buildOfficeVaultRunAggregate(ctx, runId),
  };
}

async function commandRecordRunStats(ctx: RequestContext, body: CommandBody, deviceAccessToken?: string | null) {
  await requireOfficeVaultDeviceSession(ctx, deviceAccessToken);
  const runId = String(body.run_id ?? '').trim();
  if (!runId) throw badRequest('run_id is required');
  const stats = {
    downloaded_count: Number(body.downloaded_count ?? 0),
    error_count: Number(body.error_count ?? 0),
    bytes_downloaded: Number(body.bytes_downloaded ?? 0),
  };
  await supabaseAdmin
    .from('office_vault_runs')
    .update({ stats_json: stats })
    .eq('id', runId)
    .eq('organization_id', ctx.organizationId!);
  await supabaseAdmin.from('office_vault_usage_ledger').insert({
    organization_id: ctx.organizationId,
    period_ym: new Date().toISOString().slice(0, 7),
    meter_family: 'infrastructure',
    meter_code: 'desktop_download_bytes',
    quantity: stats.bytes_downloaded,
    cost_basis: 'estimated',
  });
  await auditVault(ctx, AUDIT_ACTIONS.OFFICE_VAULT_RUN_STATS, 'office_vault_run', runId, {
    command: 'office_vault.record_run_stats',
  });
  return {
    ok: true,
    command: 'office_vault.record_run_stats',
    aggregate: await buildOfficeVaultRunAggregate(ctx, runId),
  };
}

async function selectVaultPlan(ctx: RequestContext, planCode: 'free' | 'pro') {
  await assertOfficeVaultOfficeOwner(ctx);
  const mod = await loadOfficeVaultModuleRow();
  if (!mod) throw badRequest('Office Vault module is not registered');
  const { data: plan, error } = await supabaseAdmin
    .from('module_plans')
    .select('id, code, price_amount')
    .eq('module_id', mod.id)
    .eq('code', planCode)
    .maybeSingle();
  if (error) throw error;
  if (!plan) throw badRequest(`Plan ${planCode} is not configured`);
  await selectPlan(ctx, ctx.organizationId!, mod.id, String(plan.id));
  if (mod.is_active) {
    await activateModule(ctx, ctx.organizationId!, mod.id);
  }
  const { data: limitRows } = await supabaseAdmin
    .from('module_plan_limits')
    .select('limit_code, limit_value, is_unlimited')
    .eq('module_plan_id', plan.id);
  const gb = (limitRows ?? []).reduce((sum, row) => {
    const code = String(row.limit_code);
    if (code !== 'vault_free_monthly_gb' && code !== 'vault_paid_monthly_gb') return sum;
    if (row.is_unlimited) return sum;
    return sum + Math.max(0, Number(row.limit_value) || 0);
  }, 0);
  const allowanceBytes = Math.floor(gb * 1024 * 1024 * 1024);
  const periodYm = new Date().toISOString().slice(0, 7);
  await supabaseAdmin.from('office_vault_quota_accounts').upsert({
    organization_id: ctx.organizationId,
    period_ym: periodYm,
    allowance_bytes: allowanceBytes,
    updated_at: new Date().toISOString(),
  });
  await supabaseAdmin.from('office_vault_org_state').upsert({
    organization_id: ctx.organizationId,
    activated_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });
}

async function commandActivateFree(ctx: RequestContext) {
  await selectVaultPlan(ctx, 'free');
  await auditVault(ctx, AUDIT_ACTIONS.OFFICE_VAULT_FREE_ACTIVATED, 'module', OFFICE_VAULT_MODULE_CODE, {
    command: 'office_vault.activate_free',
  });
  return {
    ok: true,
    command: 'office_vault.activate_free',
    aggregate: await buildOfficeVaultEntitlementAggregate(ctx),
  };
}

async function commandUpgradePro(ctx: RequestContext) {
  await selectVaultPlan(ctx, 'pro');
  await auditVault(ctx, AUDIT_ACTIONS.OFFICE_VAULT_PRO_UPGRADED, 'module', OFFICE_VAULT_MODULE_CODE, {
    command: 'office_vault.upgrade_pro',
  });
  return {
    ok: true,
    command: 'office_vault.upgrade_pro',
    aggregate: await buildOfficeVaultEntitlementAggregate(ctx),
  };
}

async function commandIssueInstaller(ctx: RequestContext, body: CommandBody) {
  await assertOfficeVaultOfficeOwner(ctx);
  const issueId = typeof body.issue_id === 'string' && body.issue_id.trim() ? body.issue_id.trim() : randomUUID();
  const { error } = await supabaseAdmin.from('office_vault_installer_issues').upsert(
    {
      organization_id: ctx.organizationId,
      user_id: ctx.user.id,
      issue_id: issueId,
      kind: 'installer',
      counted: false,
    },
    { onConflict: 'organization_id,issue_id' },
  );
  if (error && !schemaMissing(error)) throw error;
  await auditVault(ctx, AUDIT_ACTIONS.OFFICE_VAULT_INSTALLER_ISSUED, 'office_vault_installer', issueId, {
    command: 'office_vault.issue_installer',
    counted: false,
  });
  return {
    ok: true,
    command: 'office_vault.issue_installer',
    issue_id: issueId,
    counted: false,
    installer_available: false,
    aggregate: await buildOfficeVaultInstallerAggregate(ctx),
  };
}

async function commandConfirmInstallerDownload(ctx: RequestContext, body: CommandBody) {
  await assertOfficeVaultOfficeOwner(ctx);
  const issueId = String(body.issue_id ?? '').trim();
  if (!issueId) throw badRequest('issue_id is required');
  const { data: existing, error } = await supabaseAdmin
    .from('office_vault_installer_issues')
    .select('*')
    .eq('organization_id', ctx.organizationId!)
    .eq('issue_id', issueId)
    .maybeSingle();
  if (error) throw error;
  if (!existing) throw badRequest('Unknown issue_id');
  if (existing.kind === 'update') {
    return {
      ok: true,
      command: 'office_vault.confirm_installer_download',
      counted: false,
      aggregate: await buildOfficeVaultInstallerAggregate(ctx),
    };
  }
  if (!existing.counted) {
    await supabaseAdmin
      .from('office_vault_installer_issues')
      .update({ confirmed_at: new Date().toISOString(), counted: true })
      .eq('id', existing.id)
      .eq('organization_id', ctx.organizationId!);
  }
  await auditVault(ctx, AUDIT_ACTIONS.OFFICE_VAULT_INSTALLER_CONFIRMED, 'office_vault_installer', issueId, {
    command: 'office_vault.confirm_installer_download',
    first_success: !existing.counted,
  });
  return {
    ok: true,
    command: 'office_vault.confirm_installer_download',
    counted: true,
    aggregate: await buildOfficeVaultInstallerAggregate(ctx),
  };
}

async function commandIssueLibraryTransferGrant(ctx: RequestContext, body: CommandBody) {
  await assertOfficeVaultOperationalAccess(ctx);
  const destination = String(body.destination_device_id ?? '').trim();
  if (!destination) throw badRequest('destination_device_id is required');
  const { data: device } = await supabaseAdmin
    .from('office_vault_devices')
    .select('id, status')
    .eq('organization_id', ctx.organizationId!)
    .eq('device_id', destination)
    .maybeSingle();
  if (!device || device.status !== 'active') {
    throw forbidden('Destination device must be enrolled', 'OFFICE_VAULT_TRANSFER_DEVICE_REQUIRED');
  }
  await auditVault(ctx, AUDIT_ACTIONS.OFFICE_VAULT_LIBRARY_TRANSFER, 'office_vault_device', String(device.id), {
    command: 'office_vault.issue_library_transfer_grant',
  });
  return {
    ok: true,
    command: 'office_vault.issue_library_transfer_grant',
    destination_device_id: destination,
    wrapped_key_issued: false,
    wrapped_key_reason_key: 'officeVault.desktopNotImplemented',
    aggregate: await buildOfficeVaultDeviceAggregate(ctx),
  };
}

async function commandSetOwnerConfig(ctx: RequestContext, body: CommandBody) {
  assertPlatformOwner(ctx);
  const current = await loadOfficeVaultOwnerConfig();
  const next = {
    signed_url_ttl_sec: Math.min(120, Math.max(1, Number(body.signed_url_ttl_sec ?? current.signed_url_ttl_sec))),
    grant_concurrency_per_org: Number(body.grant_concurrency_per_org ?? current.grant_concurrency_per_org),
    platform_hash_concurrency: Number(body.platform_hash_concurrency ?? current.platform_hash_concurrency),
    device_access_token_ttl_sec: Number(body.device_access_token_ttl_sec ?? current.device_access_token_ttl_sec),
    max_devices_per_org: Number(body.max_devices_per_org ?? current.max_devices_per_org),
    quota_warning_ratio: Number(body.quota_warning_ratio ?? current.quota_warning_ratio),
    quota_critical_ratio: Number(body.quota_critical_ratio ?? current.quota_critical_ratio),
    pause_new_downloads_at_quota: body.pause_new_downloads_at_quota ?? current.pause_new_downloads_at_quota,
    auto_upgrade_free_to_pro: false,
    auto_charge_overage: false,
    installer_free_downloads: Number(body.installer_free_downloads ?? current.installer_free_downloads),
    installer_subsequent_price_ils: Number(body.installer_subsequent_price_ils ?? current.installer_subsequent_price_ils),
    enabled_sources: Array.isArray(body.enabled_sources) ? body.enabled_sources : current.enabled_sources,
    file_grant_activation: 'blocked_d5',
    seal_reuse: false,
    updated_at: new Date().toISOString(),
    updated_by: ctx.user.id,
  };
  const { error } = await supabaseAdmin.from('office_vault_owner_config').update(next).eq('id', 'default');
  if (error) throw error;
  await writeAudit({
    organizationId: null,
    actorUserId: ctx.user.id,
    moduleCode: OFFICE_VAULT_MODULE_CODE,
    entityType: 'office_vault_owner_config',
    entityId: 'default',
    action: AUDIT_ACTIONS.OFFICE_VAULT_OWNER_CONFIG_SET,
    payload: { command: 'office_vault.set_owner_config' },
  });
  return {
    ok: true,
    command: 'office_vault.set_owner_config',
    aggregate: await buildOwnerOfficeVaultModuleAggregate(ctx),
  };
}

async function commandSimulateCost(ctx: RequestContext, body: CommandBody) {
  assertPlatformOwner(ctx);
  const archiveGb = Number(body.archive_gb ?? 0);
  const churn = Number(body.churn_ratio ?? 0);
  const egressRate = Number(body.egress_rate ?? 0);
  const firstLoadEgressGb = archiveGb * 2;
  const monthlyEgressGb = archiveGb * Math.max(0, churn) * 2;
  return {
    ok: true,
    command: 'office_vault.simulate_cost',
    persisted_invoice: false,
    aggregate: {
      ...(await buildOwnerOfficeVaultModuleAggregate(ctx)),
      cost_simulation: {
        archive_gb: archiveGb,
        first_load_storage_egress_gb: firstLoadEgressGb,
        monthly_changed_egress_gb: monthlyEgressGb,
        estimated_infra: (firstLoadEgressGb + monthlyEgressGb) * egressRate,
        cost_basis: 'estimated',
        note: 'Infrastructure estimate only. Not Accounting Base revenue.',
      },
    },
  };
}

async function commandReconcileUsageMonth(ctx: RequestContext, body: CommandBody) {
  assertPlatformOwner(ctx);
  const organizationId = String(body.organization_id ?? '').trim();
  const periodYm = String(body.period_ym ?? new Date().toISOString().slice(0, 7));
  if (!organizationId) throw badRequest('organization_id is required');
  const { data: rows, error } = await supabaseAdmin
    .from('office_vault_usage_ledger')
    .select('meter_family, meter_code, quantity, cost_basis')
    .eq('organization_id', organizationId)
    .eq('period_ym', periodYm);
  if (error) throw error;
  return {
    ok: true,
    command: 'office_vault.reconcile_usage_month',
    aggregate: {
      ...(await buildOwnerOfficeVaultModuleAggregate(ctx)),
      reconciliation: {
        organization_id: organizationId,
        period_ym: periodYm,
        rows: rows ?? [],
        storage_egress_cost_basis: 'estimated',
        note: 'Per-organization Storage egress is not verified from the provider.',
      },
    },
  };
}

async function commandSetOrgLicensePurpose(ctx: RequestContext, body: CommandBody) {
  assertPlatformOwner(ctx);
  const organizationId = String(body.organization_id ?? '').trim();
  if (!organizationId) throw badRequest('organization_id is required');
  const purpose = parseLicensePurpose(body.license_purpose);
  const { error } = await supabaseAdmin.from('office_vault_org_state').upsert({
    organization_id: organizationId,
    license_purpose: purpose,
    updated_at: new Date().toISOString(),
  });
  if (error) throw error;
  await writeAudit({
    organizationId,
    actorUserId: ctx.user.id,
    moduleCode: OFFICE_VAULT_MODULE_CODE,
    entityType: 'office_vault_org_state',
    entityId: organizationId,
    action: AUDIT_ACTIONS.OFFICE_VAULT_LICENSE_PURPOSE_SET,
    payload: { command: 'office_vault.set_org_license_purpose', license_purpose: purpose },
  });
  return {
    ok: true,
    command: 'office_vault.set_org_license_purpose',
    license_purpose: purpose,
    aggregate: await buildOwnerOfficeVaultModuleAggregate(ctx),
  };
}

export async function executeOfficeVaultCommand(
  ctx: RequestContext,
  body: CommandBody,
  deviceAccessToken?: string | null,
) {
  const command = String(body.command ?? '').trim();
  if (!isOfficeVaultCommand(command)) throw badRequest('Unknown Office Vault command');
  switch (command as OfficeVaultCommand) {
    case 'office_vault.enroll_device':
      return commandEnrollDevice(ctx, body);
    case 'office_vault.refresh_device_session':
      return commandRefreshDeviceSession(ctx, body);
    case 'office_vault.revoke_device':
      return commandRevokeDevice(ctx, body);
    case 'office_vault.issue_file_grant':
      return commandIssueFileGrant(ctx, body, deviceAccessToken);
    case 'office_vault.begin_run':
      return commandBeginRun(ctx, body, deviceAccessToken);
    case 'office_vault.finalize_run':
      return commandFinalizeRun(ctx, body, deviceAccessToken);
    case 'office_vault.record_run_stats':
      return commandRecordRunStats(ctx, body, deviceAccessToken);
    case 'office_vault.activate_free':
      return commandActivateFree(ctx);
    case 'office_vault.upgrade_pro':
      return commandUpgradePro(ctx);
    case 'office_vault.issue_installer':
      return commandIssueInstaller(ctx, body);
    case 'office_vault.confirm_installer_download':
      return commandConfirmInstallerDownload(ctx, body);
    case 'office_vault.issue_library_transfer_grant':
      return commandIssueLibraryTransferGrant(ctx, body);
    case 'office_vault.set_owner_config':
      return commandSetOwnerConfig(ctx, body);
    case 'office_vault.simulate_cost':
      return commandSimulateCost(ctx, body);
    case 'office_vault.reconcile_usage_month':
      return commandReconcileUsageMonth(ctx, body);
    case 'office_vault.set_org_license_purpose':
      return commandSetOrgLicensePurpose(ctx, body);
    default:
      throw badRequest('Unknown Office Vault command');
  }
}

export async function officeVaultGrantAggregateBlocked(): Promise<Record<string, unknown>> {
  return {
    aggregate_key: OFFICE_VAULT_GRANT_AGGREGATE_KEY,
    file_grant_activation: 'blocked_d5',
    d5_status: D5_STATUS,
    seal_reuse: false,
    signed_url: null,
  };
}

export { buildOfficeVaultCatalogAggregate, buildOfficeVaultWorkspaceAggregate, conflict };
