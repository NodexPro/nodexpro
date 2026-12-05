/**
 * Request-scoped module entitlement + staff-grant facts. Live every request.
 * Not a cache of rights. PGRST202 falls back to existing table reads.
 * Permission-denied never falls back.
 */
import { supabaseAdmin } from '../../db/client.js';
import { jsonByteLength } from '../../shared/observability.js';
import { recordRpcOutcome } from '../../shared/performance-observability.js';
import {
  isSupabaseMissingRpcError,
  isSupabasePermissionDeniedError,
} from '../../shared/supabase-errors.js';
import {
  mapCoreModuleGateFactsJson,
  type CoreModuleGateFacts,
} from './core-module-gate-facts.pure.js';

export const CORE_MODULE_GATE_FACTS_RPC = 'core_module_gate_facts';

export {
  mapCoreModuleGateFactsJson,
  evaluateModuleGateFromFacts,
  type CoreModuleGateFacts,
} from './core-module-gate-facts.pure.js';

let factsRpcDisabled = false;

export async function loadCoreModuleGateFactsRpc(input: {
  organizationId: string;
  userId: string;
  moduleCode: string;
}): Promise<CoreModuleGateFacts | null> {
  if (factsRpcDisabled) {
    recordRpcOutcome({
      name: CORE_MODULE_GATE_FACTS_RPC,
      result: 'fallback',
      reason: 'rpc_disabled',
      duration_ms: 0,
      payload_bytes: null,
    });
    return null;
  }
  const started = performance.now();
  const { data, error } = await supabaseAdmin.rpc(CORE_MODULE_GATE_FACTS_RPC, {
    p_organization_id: input.organizationId,
    p_user_id: input.userId,
    p_module_code: input.moduleCode,
  });
  const duration_ms = performance.now() - started;
  if (error) {
    if (isSupabasePermissionDeniedError(error)) {
      recordRpcOutcome({
        name: CORE_MODULE_GATE_FACTS_RPC,
        result: 'error',
        reason: 'permission_denied',
        duration_ms,
        payload_bytes: null,
      });
      throw new Error(error.message || 'Failed to load module gate facts');
    }
    if (isSupabaseMissingRpcError(error, CORE_MODULE_GATE_FACTS_RPC)) {
      factsRpcDisabled = true;
      recordRpcOutcome({
        name: CORE_MODULE_GATE_FACTS_RPC,
        result: 'fallback',
        reason: 'missing_rpc',
        duration_ms,
        payload_bytes: null,
      });
      return null;
    }
    recordRpcOutcome({
      name: CORE_MODULE_GATE_FACTS_RPC,
      result: 'error',
      reason: 'rpc_error',
      duration_ms,
      payload_bytes: null,
    });
    throw new Error(error.message || 'Failed to load module gate facts');
  }
  const mapped = mapCoreModuleGateFactsJson(data);
  recordRpcOutcome({
    name: CORE_MODULE_GATE_FACTS_RPC,
    result: mapped ? 'success' : 'fallback',
    reason: mapped ? null : 'empty_facts',
    duration_ms,
    payload_bytes: data == null ? 0 : jsonByteLength(data),
  });
  return mapped;
}
