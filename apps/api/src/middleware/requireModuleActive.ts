import { Request, Response, NextFunction } from 'express';
import { supabaseAdmin } from '../db/client.js';
import { forbidden } from '../shared/errors.js';
import { writeAudit, AUDIT_ACTIONS } from '../shared/audit-events.js';
import { recordRequestStageTimings } from '../shared/request-timing.js';
import { resolveEntitlement } from '../domains/modules/entitlement.service.js';
import {
  assertStaffViewerMayUseModule,
  prefetchStaffViewerModuleGrant,
} from '../domains/modules/member-module-access.service.js';
import {
  evaluateModuleGateFromFacts,
  loadCoreModuleGateFactsRpc,
} from '../domains/modules/core-module-gate-facts.rpc.js';
import { resolveModuleEntitlementCode } from '../shared/module-entitlement.pure.js';
import { applyVaultStandaloneAllowlist } from '../domains/office-vault/office-vault.pure.js';
import { loadOfficeVaultLicensePurpose } from '../domains/office-vault/office-vault-license.service.js';

type ModuleCatalogRow = { id: string; code: string; is_active?: boolean; is_system?: boolean | null };

async function loadModuleCatalogRow(code: string): Promise<ModuleCatalogRow | null> {
  const { data: mod } = await supabaseAdmin
    .from('modules')
    .select('id, code, is_active, is_system')
    .eq('code', code)
    .single();
  if (!mod) return null;
  return mod as ModuleCatalogRow;
}

export function requireModuleActive(moduleCode: string) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const entitlementModuleCode = resolveModuleEntitlementCode(moduleCode);
    const ctx = req.context;
    const email = (ctx?.user?.email ?? '').trim().toLowerCase();
    const gateStarted = performance.now();
    if (!ctx?.organizationId) {
      console.warn('[docflow][deny] requireModuleActive: missing organization context', {
        module: moduleCode,
        user_email: email || null,
        user_id: ctx?.user?.id ?? null,
      });
      next(forbidden('Organization context required', 'ORGANIZATION_CONTEXT_REQUIRED'));
      return;
    }

    let gateFacts: Awaited<ReturnType<typeof loadCoreModuleGateFactsRpc>> = null;
    try {
      gateFacts = await loadCoreModuleGateFactsRpc({
        organizationId: ctx.organizationId,
        userId: ctx.user.id,
        moduleCode: entitlementModuleCode,
      });
    } catch (error) {
      next(error);
      return;
    }
    if (gateFacts) {
      const deny = (code: string, message: string, reason: string, modCode: string) => {
        console.warn('[docflow][deny] requireModuleActive: combined gate', {
          module: moduleCode,
          user_email: email || null,
          user_id: ctx.user.id,
          org_id: ctx.organizationId,
          code,
        });
        return writeAudit({
          organizationId: ctx.organizationId!,
          actorUserId: ctx.user.id,
          moduleCode: modCode,
          entityType: 'module',
          action: AUDIT_ACTIONS.MODULE_ACCESS_DENIED,
          payload: { reason },
        }).then(() => next(forbidden(message, code)));
      };
      if (!gateFacts.module) {
        recordRequestStageTimings({ tenant: performance.now() - gateStarted });
        next(forbidden('Module not found', 'MODULE_NOT_FOUND'));
        return;
      }
      if (!gateFacts.module.is_active) {
        recordRequestStageTimings({ tenant: performance.now() - gateStarted });
        await deny(
          'MODULE_GLOBALLY_DISABLED',
          'Module is globally disabled',
          'Module is globally disabled (modules.is_active=false)',
          gateFacts.module.code,
        );
        return;
      }
      if (!gateFacts.organization_module_active) {
        recordRequestStageTimings({ tenant: performance.now() - gateStarted });
        await deny(
          'MODULE_NOT_ACTIVE',
          'Module not active for this organization',
          'Module not active for organization',
          gateFacts.module.code,
        );
        return;
      }
      const evaluated = evaluateModuleGateFromFacts(gateFacts);
      const licensePurpose = await loadOfficeVaultLicensePurpose(ctx.organizationId);
      const entitlement = applyVaultStandaloneAllowlist({
        module_code: gateFacts.module.code,
        is_system: gateFacts.module.is_system,
        license_purpose: licensePurpose,
        entitlement: evaluated,
      });
      if (entitlement.status !== 'entitled' && entitlement.status !== 'trial') {
        recordRequestStageTimings({ tenant: performance.now() - gateStarted });
        await deny(
          'MODULE_NOT_ENTITLED',
          entitlement.reason ?? 'Not entitled to use this module',
          entitlement.reason ?? 'Not entitled to use this module',
          gateFacts.module.code,
        );
        return;
      }
      const role = String(ctx.membership?.roleCode ?? '').trim().toLowerCase();
      if (!['owner', 'admin', 'staff', 'viewer'].includes(role)) {
        recordRequestStageTimings({ tenant: performance.now() - gateStarted });
        next(forbidden('Membership is not active', 'MEMBERSHIP_INACTIVE'));
        return;
      }
      try {
        await assertStaffViewerMayUseModule(ctx, String(gateFacts.module.id), {
          granted: Promise.resolve(new Set(gateFacts.granted_module_ids)),
          catalog: Promise.resolve(gateFacts.catalog),
        });
      } catch (e) {
        recordRequestStageTimings({ tenant: performance.now() - gateStarted });
        next(e);
        return;
      }
      recordRequestStageTimings({ tenant: performance.now() - gateStarted });
      next();
      return;
    }

    // Staff/Viewer grant reads do not depend on the module row (the module id is only compared afterwards), so they
    // start now and overlap the module read. null for Owner/Admin. LIVE reads, never cached; they are consumed
    // below, after entitlement, exactly where the grant check always ran.
    const staffGrantPrefetch = prefetchStaffViewerModuleGrant(ctx);

    const mod = await loadModuleCatalogRow(entitlementModuleCode);
    if (!mod) {
      console.warn('[docflow][deny] requireModuleActive: module not found', {
        module: moduleCode,
        user_email: email || null,
        user_id: ctx.user.id,
        org_id: ctx.organizationId,
      });
      next(forbidden('Module not found', 'MODULE_NOT_FOUND'));
      return;
    }

    if (!(mod as { is_active?: boolean }).is_active) {
      console.warn('[docflow][deny] requireModuleActive: module globally inactive', {
        module: moduleCode,
        user_email: email || null,
        user_id: ctx.user.id,
        org_id: ctx.organizationId,
      });
      await writeAudit({
        organizationId: ctx.organizationId,
        actorUserId: ctx.user.id,
        moduleCode: mod.code,
        entityType: 'module',
        action: AUDIT_ACTIONS.MODULE_ACCESS_DENIED,
        payload: { reason: 'Module is globally disabled (modules.is_active=false)' },
      });
      next(forbidden('Module is globally disabled', 'MODULE_GLOBALLY_DISABLED'));
      return;
    }

    // The remaining checks are independent LIVE reads that only need the module id. They are started together
    // (one network round trip instead of up to four in a row) and EVALUATED below in the original order, so every
    // decision, deny reason, audit entry and error precedence is unchanged. Nothing is cached.
    // (Query builders are lazy thenables: Promise.resolve() is what actually starts the request here.)
    const organizationModuleRead = Promise.resolve(
      supabaseAdmin
        .from('organization_modules')
        .select('id')
        .eq('organization_id', ctx.organizationId)
        .eq('module_id', mod.id)
        .eq('status', 'active')
        .single(),
    );
    const entitlementRead = resolveEntitlement(ctx.organizationId, mod.id, {
      id: String(mod.id),
      is_system: (mod as { is_system?: boolean | null }).is_system ?? false,
    });
    // Only a denial that returns before a read is awaited could leave it unobserved; never an unhandled rejection.
    organizationModuleRead.catch(() => undefined);
    entitlementRead.catch(() => undefined);

    const { data: om } = await organizationModuleRead;

    if (!om) {
      console.warn('[docflow][deny] requireModuleActive: module not active', {
        module: moduleCode,
        user_email: email || null,
        user_id: ctx.user.id,
        org_id: ctx.organizationId,
      });
      await writeAudit({
        organizationId: ctx.organizationId,
        actorUserId: ctx.user.id,
        moduleCode: mod.code,
        entityType: 'module',
        action: AUDIT_ACTIONS.MODULE_ACCESS_DENIED,
        payload: { reason: 'Module not active for organization' },
      });
      next(forbidden('Module not active for this organization', 'MODULE_NOT_ACTIVE'));
      return;
    }

    const entitlement = await entitlementRead;
    if (entitlement.status !== 'entitled' && entitlement.status !== 'trial') {
      console.warn('[docflow][deny] requireModuleActive: not entitled', {
        module: moduleCode,
        user_email: email || null,
        user_id: ctx.user.id,
        org_id: ctx.organizationId,
        entitlement_status: entitlement.status,
        entitlement_reason: entitlement.reason ?? null,
      });
      await writeAudit({
        organizationId: ctx.organizationId,
        actorUserId: ctx.user.id,
        moduleCode: mod.code,
        entityType: 'module',
        action: AUDIT_ACTIONS.MODULE_ACCESS_DENIED,
        payload: { reason: entitlement.reason ?? 'Not entitled to use this module' },
      });
      next(forbidden(entitlement.reason ?? 'Not entitled to use this module', 'MODULE_NOT_ENTITLED'));
      return;
    }

    // Staff/Viewer: organization entitlement is not member access.
    // Runs before module handlers and their caches, so a removed grant
    // cannot reuse a previous response.
    try {
      await assertStaffViewerMayUseModule(ctx, String(mod.id), staffGrantPrefetch);
    } catch (e) {
      next(e);
      return;
    }

    recordRequestStageTimings({ tenant: performance.now() - gateStarted });
    next();
  };
}
