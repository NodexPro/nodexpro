/**
 * Small companion bags for Client Case GET, parallel with 245.
 * Raw rows only. PGRST202 falls back to existing table reads.
 */
import { supabaseAdmin } from '../../db/client.js';
import { jsonByteLength } from '../../shared/observability.js';
import { recordRpcOutcome } from '../../shared/performance-observability.js';
import {
  isSupabaseMissingRpcError,
  isSupabasePermissionDeniedError,
} from '../../shared/supabase-errors.js';
import {
  mapClientOperationsCaseAuxFactsJson,
  type ClientOperationsCaseAuxFacts,
} from './client-operations-case-aux-facts.pure.js';

export const CLIENT_OPERATIONS_CASE_AUX_FACTS_RPC = 'client_operations_case_aux_facts';

export {
  mapClientOperationsCaseAuxFactsJson,
  type ClientOperationsCaseAuxFacts,
} from './client-operations-case-aux-facts.pure.js';

let factsRpcDisabled = false;

export async function loadCaseAuxFactsRpc(
  organizationId: string,
  clientId: string,
): Promise<ClientOperationsCaseAuxFacts | null> {
  if (factsRpcDisabled) {
    recordRpcOutcome({
      name: CLIENT_OPERATIONS_CASE_AUX_FACTS_RPC,
      result: 'fallback',
      reason: 'rpc_disabled',
      duration_ms: 0,
      payload_bytes: null,
    });
    return null;
  }
  const started = performance.now();
  const { data, error } = await supabaseAdmin.rpc(CLIENT_OPERATIONS_CASE_AUX_FACTS_RPC, {
    p_organization_id: organizationId,
    p_client_id: clientId,
  });
  const duration_ms = performance.now() - started;
  if (error) {
    if (isSupabasePermissionDeniedError(error)) {
      recordRpcOutcome({
        name: CLIENT_OPERATIONS_CASE_AUX_FACTS_RPC,
        result: 'error',
        reason: 'permission_denied',
        duration_ms,
        payload_bytes: null,
      });
      throw new Error(error.message || 'Failed to load case auxiliary facts');
    }
    if (isSupabaseMissingRpcError(error, CLIENT_OPERATIONS_CASE_AUX_FACTS_RPC)) {
      factsRpcDisabled = true;
      recordRpcOutcome({
        name: CLIENT_OPERATIONS_CASE_AUX_FACTS_RPC,
        result: 'fallback',
        reason: 'missing_rpc',
        duration_ms,
        payload_bytes: null,
      });
      return null;
    }
    recordRpcOutcome({
      name: CLIENT_OPERATIONS_CASE_AUX_FACTS_RPC,
      result: 'error',
      reason: 'rpc_error',
      duration_ms,
      payload_bytes: null,
    });
    throw new Error(error.message || 'Failed to load case auxiliary facts');
  }
  const mapped = mapClientOperationsCaseAuxFactsJson(data);
  recordRpcOutcome({
    name: CLIENT_OPERATIONS_CASE_AUX_FACTS_RPC,
    result: mapped ? 'success' : 'fallback',
    reason: mapped ? null : 'empty_payload',
    duration_ms,
    payload_bytes: data == null ? 0 : jsonByteLength(data),
  });
  return mapped;
}
