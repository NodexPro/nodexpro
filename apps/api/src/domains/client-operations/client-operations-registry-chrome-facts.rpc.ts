/**
 * Tenant-scoped registry chrome RPC. Raw rows only — TypeScript still builds the aggregate.
 * If PostgREST reports the function missing (PGRST202), fall back to existing loaders.
 */
import { supabaseAdmin } from '../../db/client.js';
import { jsonByteLength } from '../../shared/observability.js';
import { recordRpcOutcome } from '../../shared/performance-observability.js';
import {
  isSupabaseMissingRpcError,
  isSupabasePermissionDeniedError,
} from '../../shared/supabase-errors.js';
import type { ClientOperationsManualWorkspaceKey } from './client-operations-manual-rows.pure.js';
import {
  mapClientOperationsRegistryChromeFactsJson,
  type ClientOperationsRegistryChromeFacts,
} from './client-operations-registry-chrome-facts.pure.js';

export const CLIENT_OPERATIONS_REGISTRY_CHROME_FACTS_RPC = 'client_operations_registry_chrome_facts';
export { mapClientOperationsRegistryChromeFactsJson };
export type { ClientOperationsRegistryChromeFacts };

let chromeRpcDisabled = false;

export async function loadClientOperationsRegistryChromeFactsRpc(input: {
  organizationId: string;
  userId: string;
  periodKey: string;
  workspace: ClientOperationsManualWorkspaceKey;
  officeScope: boolean;
}): Promise<ClientOperationsRegistryChromeFacts | null> {
  if (chromeRpcDisabled) {
    recordRpcOutcome({
      name: CLIENT_OPERATIONS_REGISTRY_CHROME_FACTS_RPC,
      result: 'fallback',
      reason: 'rpc_disabled',
      duration_ms: 0,
      payload_bytes: null,
    });
    return null;
  }
  const started = performance.now();
  const { data, error } = await supabaseAdmin.rpc(CLIENT_OPERATIONS_REGISTRY_CHROME_FACTS_RPC, {
    p_organization_id: input.organizationId,
    p_user_id: input.userId,
    p_period_key: input.periodKey,
    p_workspace_kind: input.workspace.workspace_kind,
    p_subject_user_id: input.workspace.subject_user_id,
    p_office_scope: input.officeScope === true,
  });
  const duration_ms = performance.now() - started;
  if (error) {
    if (isSupabasePermissionDeniedError(error)) {
      recordRpcOutcome({
        name: CLIENT_OPERATIONS_REGISTRY_CHROME_FACTS_RPC,
        result: 'error',
        reason: 'permission_denied',
        duration_ms,
        payload_bytes: null,
      });
      throw new Error(error.message || 'Failed to load client operations registry chrome facts');
    }
    if (isSupabaseMissingRpcError(error, CLIENT_OPERATIONS_REGISTRY_CHROME_FACTS_RPC)) {
      chromeRpcDisabled = true;
      recordRpcOutcome({
        name: CLIENT_OPERATIONS_REGISTRY_CHROME_FACTS_RPC,
        result: 'fallback',
        reason: 'missing_rpc',
        duration_ms,
        payload_bytes: null,
      });
      return null;
    }
    recordRpcOutcome({
      name: CLIENT_OPERATIONS_REGISTRY_CHROME_FACTS_RPC,
      result: 'error',
      reason: 'rpc_error',
      duration_ms,
      payload_bytes: null,
    });
    throw new Error(error.message || 'Failed to load client operations registry chrome facts');
  }
  const mapped = mapClientOperationsRegistryChromeFactsJson(data);
  recordRpcOutcome({
    name: CLIENT_OPERATIONS_REGISTRY_CHROME_FACTS_RPC,
    result: 'success',
    reason: null,
    duration_ms,
    payload_bytes: jsonByteLength(data),
  });
  return mapped;
}
