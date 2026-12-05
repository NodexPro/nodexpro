import { evaluateModuleEntitlement } from './evaluate-module-entitlement.pure.js';
import type { ModuleCatalogRow } from './member-module-assignability.pure.js';

export type CoreModuleGateFacts = {
  module: {
    id: string;
    code: string;
    is_active: boolean;
    is_system: boolean;
  } | null;
  organization_module_active: boolean;
  subscription: {
    status: string;
    ends_at: string | null;
    trial_ends_at: string | null;
  } | null;
  trial_valid: boolean;
  membership_id: string | null;
  membership_role_code: string | null;
  granted_module_ids: string[];
  catalog: ModuleCatalogRow[];
};

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function str(value: unknown): string {
  return String(value ?? '').trim();
}

export function mapCoreModuleGateFactsJson(data: unknown): CoreModuleGateFacts | null {
  const root = asObject(data);
  if (!root) return null;
  const moduleRow = asObject(root.module);
  const sub = asObject(root.subscription);
  const catalog: ModuleCatalogRow[] = [];
  for (const item of asArray(root.catalog)) {
    const row = asObject(item);
    if (!row) continue;
    const id = str(row.id);
    const code = str(row.code);
    if (!id || !code) continue;
    catalog.push({
      id,
      code,
      name: row.name == null ? null : String(row.name),
      is_active: Boolean(row.is_active),
      is_system: Boolean(row.is_system),
      nav_path: row.nav_path == null ? null : String(row.nav_path),
    });
  }
  return {
    module: moduleRow && str(moduleRow.id)
      ? {
          id: str(moduleRow.id),
          code: str(moduleRow.code),
          is_active: Boolean(moduleRow.is_active),
          is_system: Boolean(moduleRow.is_system),
        }
      : null,
    organization_module_active: Boolean(root.organization_module_active),
    subscription: sub
      ? {
          status: str(sub.status),
          ends_at: sub.ends_at == null ? null : String(sub.ends_at),
          trial_ends_at: sub.trial_ends_at == null ? null : String(sub.trial_ends_at),
        }
      : null,
    trial_valid: Boolean(root.trial_valid),
    membership_id: str(root.membership_id) || null,
    membership_role_code: str(root.membership_role_code) || null,
    granted_module_ids: asArray(root.granted_module_ids).map((id) => str(id)).filter(Boolean),
    catalog,
  };
}

export function evaluateModuleGateFromFacts(facts: CoreModuleGateFacts): {
  status: 'entitled' | 'trial' | 'not_entitled' | 'expired';
  reason?: string;
} {
  if (!facts.module) return { status: 'not_entitled', reason: 'Module not found' };
  return evaluateModuleEntitlement({
    moduleFound: true,
    isSystem: facts.module.is_system,
    subscription: facts.subscription,
    trialValid: facts.trial_valid,
  });
}
