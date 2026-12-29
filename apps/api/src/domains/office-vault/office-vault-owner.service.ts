/**
 * Platform Owner Office Vault management aggregate.
 * Extra fields attach only when module_code === office-vault.
 * Revenue / profitability stay Accounting Base + existing subscription reads.
 */

import { supabaseAdmin } from '../../db/client.js';
import type { RequestContext } from '../../shared/context.js';
import { assertPlatformOwner } from '../../shared/platform-owner.js';
import {
  D5_STATUS,
  OFFICE_VAULT_MODULE_CODE,
  OWNER_OFFICE_VAULT_MODULE_AGGREGATE_KEY,
  defaultOwnerConfig,
} from './office-vault.pure.js';
import { loadOfficeVaultModuleRow, loadOfficeVaultOwnerConfig } from './office-vault.service.js';

export async function buildOwnerOfficeVaultModuleAggregate(ctx: RequestContext): Promise<Record<string, unknown>> {
  assertPlatformOwner(ctx);
  const ownerConfig = await loadOfficeVaultOwnerConfig();
  const mod = await loadOfficeVaultModuleRow();
  const moduleId = mod?.id ?? null;

  const [plans, orgs, devices, installers, usage] = await Promise.all([
    moduleId
      ? supabaseAdmin
          .from('module_plans')
          .select('id, code, name, price_amount, currency, billing_period, is_active, sort_order')
          .eq('module_id', moduleId)
          .order('sort_order', { ascending: true })
      : Promise.resolve({ data: [], error: null }),
    moduleId
      ? supabaseAdmin
          .from('organization_module_subscriptions')
          .select('organization_id, status, plan_id, started_at, ends_at')
          .eq('module_id', moduleId)
      : Promise.resolve({ data: [], error: null }),
    supabaseAdmin
      .from('office_vault_devices')
      .select('id, organization_id, device_id, status, created_at, revoked_at')
      .order('created_at', { ascending: false })
      .limit(500),
    supabaseAdmin
      .from('office_vault_installer_issues')
      .select('organization_id, issue_id, kind, counted, confirmed_at')
      .limit(500),
    supabaseAdmin
      .from('office_vault_usage_ledger')
      .select('organization_id, period_ym, meter_family, meter_code, quantity, cost_basis')
      .limit(1000),
  ]);

  const planRows = (plans.data ?? []) as Array<Record<string, unknown>>;
  const planIds = planRows.map((p) => String(p.id));
  const orgIds = ((orgs.data ?? []) as Array<{ organization_id?: string }>)
    .map((row) => String(row.organization_id ?? ''))
    .filter(Boolean);
  const [limitRows, orgStateRows] = await Promise.all([
    planIds.length === 0
      ? Promise.resolve({ data: [] as Array<Record<string, unknown>> })
      : supabaseAdmin
          .from('module_plan_limits')
          .select('module_plan_id, limit_code, limit_value, is_unlimited')
          .in('module_plan_id', planIds),
    orgIds.length === 0
      ? Promise.resolve({ data: [] as Array<{ organization_id: string; license_purpose: string }> })
      : supabaseAdmin
          .from('office_vault_org_state')
          .select('organization_id, license_purpose')
          .in('organization_id', orgIds),
  ]);
  const limits = limitRows.data ?? [];
  const purposeByOrg = new Map(
    ((orgStateRows.data ?? []) as Array<{ organization_id: string; license_purpose?: string }>).map((row) => [
      String(row.organization_id),
      row.license_purpose === 'vault_standalone' ? 'vault_standalone' : 'accounting_office',
    ]),
  );

  const installerRows = (installers.data ?? []) as Array<{ counted?: boolean; kind?: string }>;
  const usageRows = (usage.data ?? []) as Array<{ meter_family?: string; meter_code?: string; quantity?: number; cost_basis?: string }>;

  return {
    aggregate_key: OWNER_OFFICE_VAULT_MODULE_AGGREGATE_KEY,
    module_code: OFFICE_VAULT_MODULE_CODE,
    globally_active: Boolean(mod?.is_active),
    initial_price_ils: 0,
    owner_config: ownerConfig ?? defaultOwnerConfig(),
    plans: planRows.map((p) => ({
      ...p,
      limits: (limits as Array<{ module_plan_id: string }>).filter((l) => String(l.module_plan_id) === String(p.id)),
    })),
    connected_organizations: ((orgs.data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      ...row,
      license_purpose: purposeByOrg.get(String(row.organization_id ?? '')) ?? 'accounting_office',
    })),
    devices: devices.data ?? [],
    installer_downloads: {
      counted: installerRows.filter((r) => r.counted && r.kind === 'installer').length,
      intents: installerRows.filter((r) => r.kind === 'installer').length,
    },
    usage_ledger: {
      commercial: usageRows.filter((r) => r.meter_family === 'commercial'),
      infrastructure: usageRows.filter((r) => r.meter_family === 'infrastructure'),
      storage_egress_cost_basis: 'estimated',
    },
    revenue: {
      source: 'accounting_base_and_existing_subscriptions',
      temporary_marker: 'TEMPORARY_ACCOUNTING_BASE_PENDING',
      note: 'Usage Ledger is technical consumption only. Revenue is not computed here.',
    },
    profitability: {
      source: 'accounting_base',
      infra_cost_basis: 'estimated',
    },
    d5_status: D5_STATUS,
    file_grant_activation: 'blocked_d5',
    seal_reuse: false,
    allowed_actions: [
      'office_vault.set_owner_config',
      'office_vault.simulate_cost',
      'office_vault.reconcile_usage_month',
      'office_vault.set_org_license_purpose',
      'set_module_global_activation',
    ],
  };
}
