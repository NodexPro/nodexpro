import type { RequestContext } from '../../shared/context.js';
import { badRequest, forbidden } from '../../shared/errors.js';
import {
  assignClientHandler,
  bulkAssignClientHandler,
  getClientOperationsCase,
  refreshClientOperationsRegistryAfterMutation,
  updateClientOperationsClientOfficeStatus,
  updateClientOperationsClientProfile,
} from './client-operations.service.js';
import { canManageClientHandlerAssignment } from './organization-client-access.js';
import { parseRegistryQueryInput } from './client-operations-notes.service.js';
import { parseFeesPriceChartView } from './client-fees-tab.service.js';
import { type UpdateClientTaxSettingsBody, updateClientTaxSettings } from './client-tax-settings.service.js';
import { recomputeClientObligationsAndTasks } from './client-obligations-tasks-core.service.js';
import { reconcileCurrentOpenPeriodApplicabilitySnapshotForClient } from './client-operations-operational-period.service.js';

type UpdateProfilePayload = Parameters<typeof updateClientOperationsClientProfile>[2];

export async function executeClientOperationsProfileCommand(
  ctx: RequestContext,
  clientId: string,
  command: string,
  payload: unknown
) {
  if (command === 'update_client_office_status') {
    const raw =
      payload && typeof payload === 'object' && !Array.isArray(payload)
        ? (payload as Record<string, unknown>)
        : {};
    const registryQuery = parseRegistryQueryInput(raw.registry_query);
    const hasRegistryQuery = Boolean(
      raw.registry_query && typeof raw.registry_query === 'object' && !Array.isArray(raw.registry_query),
    );
    const status = typeof raw.status === 'string' ? raw.status : '';
    const endedAtProvided = Object.prototype.hasOwnProperty.call(raw, 'ended_at');
    await updateClientOperationsClientOfficeStatus(ctx, clientId, {
      status,
      ended_at: endedAtProvided
        ? raw.ended_at == null || String(raw.ended_at).trim() === ''
          ? undefined
          : String(raw.ended_at)
        : undefined,
    });
    const [caseOut, registry] = await Promise.all([
      getClientOperationsCase(ctx, clientId),
      hasRegistryQuery
        ? refreshClientOperationsRegistryAfterMutation(ctx, registryQuery, { mutatedClientId: clientId })
        : Promise.resolve(undefined),
    ]);
    return registry ? { ...caseOut, client_operations_registry: registry } : caseOut;
  }
  if (command === 'assign_client_handler') {
    if (!canManageClientHandlerAssignment(ctx.membership?.roleCode)) {
      throw forbidden('Only Owner or Admin may assign client handlers', 'CLIENT_HANDLER_ASSIGNMENT_FORBIDDEN');
    }
    const body =
      payload && typeof payload === 'object' && !Array.isArray(payload)
        ? (payload as { assigned_handler_user_id?: string | null })
        : {};
    return assignClientHandler(ctx, {
      client_id: clientId,
      assigned_handler_user_id:
        body.assigned_handler_user_id === undefined
          ? null
          : body.assigned_handler_user_id == null || String(body.assigned_handler_user_id).trim() === ''
            ? null
            : String(body.assigned_handler_user_id),
    });
  }
  if (command !== 'update_profile') {
    throw badRequest(`Unknown profile command: ${command || '(empty)'}`);
  }
  const raw =
    payload && typeof payload === 'object' && !Array.isArray(payload)
      ? (payload as Record<string, unknown>)
      : {};
  const registryQuery = parseRegistryQueryInput(raw.registry_query);
  const hasRegistryQuery = Boolean(
    raw.registry_query && typeof raw.registry_query === 'object' && !Array.isArray(raw.registry_query),
  );
  const { registry_query: _ignored, ...profileFields } = raw;
  await updateClientOperationsClientProfile(ctx, clientId, profileFields as UpdateProfilePayload);
  const [caseOut, registry] = await Promise.all([
    getClientOperationsCase(ctx, clientId),
    hasRegistryQuery
      ? refreshClientOperationsRegistryAfterMutation(ctx, registryQuery, { mutatedClientId: clientId })
      : Promise.resolve(undefined),
  ]);
  return registry ? { ...caseOut, client_operations_registry: registry } : caseOut;
}

export async function executeBulkAssignClientHandlerCommand(
  ctx: RequestContext,
  payload: unknown,
) {
  const body =
    payload && typeof payload === 'object' && !Array.isArray(payload)
      ? (payload as { client_ids?: unknown; assigned_handler_user_id?: string | null })
      : {};
  const client_ids = Array.isArray(body.client_ids) ? body.client_ids.map((id) => String(id)) : [];
  const result = await bulkAssignClientHandler(ctx, {
    client_ids,
    assigned_handler_user_id:
      body.assigned_handler_user_id === undefined
        ? null
        : body.assigned_handler_user_id == null || String(body.assigned_handler_user_id).trim() === ''
          ? null
          : String(body.assigned_handler_user_id),
  });
  return {
    ...result,
    registry: await refreshClientOperationsRegistryAfterMutation(ctx, {}),
  };
}

export async function executeClientOperationsTaxSettingsCommand(
  ctx: RequestContext,
  clientId: string,
  command: string,
  payload: unknown,
  opts?: { fees_price_chart_view?: unknown }
) {
  if (command !== 'update_tax_settings') {
    throw badRequest(`Unknown tax-settings command: ${command || '(empty)'}`);
  }
  const raw =
    payload && typeof payload === 'object' && !Array.isArray(payload)
      ? (payload as Record<string, unknown>)
      : {};
  const body = raw as UpdateClientTaxSettingsBody;
  const registryQuery = parseRegistryQueryInput(raw.registry_query);
  const selectedPeriodKey =
    (typeof raw.operational_period_key === 'string' ? raw.operational_period_key.trim() : '') ||
    registryQuery.operational_period_key ||
    null;
  const updated = await updateClientTaxSettings(ctx, clientId, body, { skipReadback: true });
  const afterWrite: Array<Promise<unknown>> = [];
  if (updated.needs_period_reconcile && ctx.organizationId) {
    afterWrite.push(
      reconcileCurrentOpenPeriodApplicabilitySnapshotForClient({
        organizationId: ctx.organizationId,
        clientId,
        operationalPeriodKey: selectedPeriodKey,
      }),
    );
  }
  if (updated.obligation_identity_changed) {
    afterWrite.push(recomputeClientObligationsAndTasks(ctx, clientId, new Date()));
  }
  if (afterWrite.length) await Promise.all(afterWrite);
  const feesPv = parseFeesPriceChartView(opts?.fees_price_chart_view);
  return getClientOperationsCase(ctx, clientId, { feesPriceChartView: feesPv });
}
