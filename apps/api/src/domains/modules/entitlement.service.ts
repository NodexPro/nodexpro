import { supabaseAdmin } from '../../db/client.js';
import type { EntitlementStatus } from '../../types/api.js';
import { hasValidTrial } from '../trial/trial.service.js';
import { evaluateModuleEntitlement } from './evaluate-module-entitlement.pure.js';

/**
 * Per-module entitlement. System: always entitled. Commercial: (1) paid module subscription => entitled,
 * (2) valid org trial => trial, (3) else not_entitled/expired. No mixed logic with legacy plans.
 * See docs/architecture/commerce-module-based/02-legacy-plans-deprecation.md
 * and docs/architecture/trial-commerce/01-trial-commerce-implementation-package.md
 */
export async function resolveEntitlement(
  organizationId: string,
  moduleId: string,
  /**
   * The module row (`id`, `is_system`) when the caller has JUST read it (e.g. the request gate). Skips one
   * redundant, sequential `modules` read. Omitted => the row is read here, exactly as before.
   */
  knownModule?: { id: string; is_system?: boolean | null }
): Promise<{ status: EntitlementStatus; reason?: string }> {
  const mod =
    knownModule && knownModule.id === moduleId
      ? { data: { id: knownModule.id, is_system: knownModule.is_system === true } }
      : await supabaseAdmin.from('modules').select('id, is_system').eq('id', moduleId).single();
  if (!mod.data) return { status: 'not_entitled', reason: 'Module not found' };
  if (mod.data.is_system) return { status: 'entitled' };

  const trialRead = knownModule ? hasValidTrial(organizationId) : null;
  trialRead?.catch(() => undefined);

  const sub = await supabaseAdmin
    .from('organization_module_subscriptions')
    .select('id, status, ends_at, trial_ends_at')
    .eq('organization_id', organizationId)
    .eq('module_id', moduleId)
    .single();

  const subscription = sub.data
    ? {
        status: String(sub.data.status),
        ends_at: sub.data.ends_at ?? null,
        trial_ends_at: sub.data.trial_ends_at ?? null,
      }
    : null;
  if (subscription) {
    return evaluateModuleEntitlement({
      moduleFound: true,
      isSystem: mod.data.is_system === true,
      subscription,
      trialValid: false,
    });
  }

  const validTrial = await (trialRead ?? hasValidTrial(organizationId));
  return evaluateModuleEntitlement({
    moduleFound: true,
    isSystem: mod.data.is_system === true,
    subscription: null,
    trialValid: validTrial,
  });
}

/** Matches requireModuleActive — modules exposed in session must pass this gate. */
export function isSessionEnabledModuleEntitlementStatus(status: EntitlementStatus): boolean {
  return status === 'entitled' || status === 'trial';
}

export async function filterSessionEnabledModuleCodes(params: {
  organizationId: string;
  modules: ReadonlyArray<{
    moduleId: string;
    code: string;
    is_active?: boolean | null;
    is_system?: boolean | null;
  }>;
  preloadedSubscriptions?: Array<{
    module_id: string;
    status: string;
    ends_at: string | null;
    trial_ends_at: string | null;
  }>;
  preloadedTrialValid?: boolean;
}): Promise<Set<string>> {
  const moduleIds = params.modules.map((m) => m.moduleId);
  if (!moduleIds.length) return new Set();

  const catalogFromEmbed = params.modules.every((m) => typeof m.is_active === 'boolean');
  let catalogRows: Array<{ id: string; is_active?: boolean | null; is_system?: boolean | null }> | null;
  if (catalogFromEmbed) {
    catalogRows = params.modules.map((m) => ({
      id: m.moduleId,
      is_active: m.is_active,
      is_system: m.is_system,
    }));
  } else {
    const { data, error: catalogErr } = await supabaseAdmin
      .from('modules')
      .select('id, is_active, is_system')
      .in('id', moduleIds);
    if (catalogErr) throw catalogErr;
    catalogRows = (data ?? []) as Array<{ id: string; is_active?: boolean | null; is_system?: boolean | null }>;
  }
  const globallyActiveIds = new Set(
    (catalogRows ?? [])
      .filter((r) => Boolean((r as { is_active?: boolean }).is_active))
      .map((r) => String((r as { id: string }).id))
  );

  const entitlements = await resolveEntitlementsForOrganization(params.organizationId, moduleIds, {
    modules: (catalogRows ?? []) as Array<{ id: string; is_system?: boolean | null }>,
    subscriptions: params.preloadedSubscriptions,
    trialValid: params.preloadedTrialValid,
  });
  const allowed = new Set<string>();
  for (const mod of params.modules) {
    if (!globallyActiveIds.has(mod.moduleId)) continue;
    const entitlement = entitlements.get(mod.moduleId);
    if (entitlement && isSessionEnabledModuleEntitlementStatus(entitlement.status)) {
      allowed.add(mod.code);
    }
  }
  return allowed;
}

export async function resolveEntitlementsForOrganization(
  organizationId: string,
  moduleIds: string[],
  preloaded?: {
    modules?: Array<{ id: string; is_system?: boolean | null }>;
    subscriptions?: Array<{ module_id: string; status: string; ends_at: string | null; trial_ends_at: string | null }>;
    trialValid?: boolean;
  },
): Promise<Map<string, { status: EntitlementStatus; reason?: string }>> {
  const map = new Map<string, { status: EntitlementStatus; reason?: string }>();
  const ids = [...new Set(moduleIds.map((id) => String(id ?? '').trim()).filter(Boolean))];
  if (ids.length === 0) return map;

  const modulesQuery = preloaded?.modules
    ? Promise.resolve({ data: preloaded.modules })
    : supabaseAdmin.from('modules').select('id, is_system').in('id', ids);
  const subsQuery = preloaded?.subscriptions
    ? Promise.resolve({ data: preloaded.subscriptions })
    : supabaseAdmin
        .from('organization_module_subscriptions')
        .select('module_id, status, ends_at, trial_ends_at')
        .eq('organization_id', organizationId)
        .in('module_id', ids);
  const [modulesRes, subsRes, trialValid] = await Promise.all([
    modulesQuery,
    subsQuery,
    preloaded?.trialValid !== undefined ? Promise.resolve(preloaded.trialValid) : hasValidTrial(organizationId),
  ]);

  const moduleById = new Map(
    (modulesRes.data ?? []).map((row) => [
      String((row as { id: string }).id),
      row as { id: string; is_system?: boolean | null },
    ]),
  );
  const subByModule = new Map<string, { status: string; ends_at: string | null; trial_ends_at: string | null }>();
  for (const row of subsRes.data ?? []) {
    const rec = row as {
      module_id: string;
      status: string;
      ends_at: string | null;
      trial_ends_at: string | null;
    };
    if (!subByModule.has(rec.module_id)) subByModule.set(rec.module_id, rec);
  }

  for (const id of ids) {
    const mod = moduleById.get(id);
    const sub = subByModule.get(id) ?? null;
    map.set(
      id,
      evaluateModuleEntitlement({
        moduleFound: Boolean(mod),
        isSystem: mod?.is_system === true,
        subscription: sub,
        trialValid,
      }),
    );
  }
  return map;
}
