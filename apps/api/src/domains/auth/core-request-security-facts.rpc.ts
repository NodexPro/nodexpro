/**
 * Request-scoped Core security facts. Live every request. Not a cache of rights.
 * If PostgREST reports the function missing (PGRST202), callers fall back to
 * the existing per-table reads. Permission-denied never falls back.
 */
import { supabaseAdmin } from '../../db/client.js';
import { jsonByteLength } from '../../shared/observability.js';
import { recordRpcOutcome } from '../../shared/performance-observability.js';
import {
  isSupabaseMissingRpcError,
  isSupabasePermissionDeniedError,
} from '../../shared/supabase-errors.js';
import {
  mapCoreRequestSecurityFactsJson,
  type CoreRequestSecurityFacts,
} from './core-request-security-facts.pure.js';

export const CORE_REQUEST_SECURITY_FACTS_RPC = 'core_request_security_facts';

export {
  mapCoreRequestSecurityFactsJson,
  projectAppUserFromSecurityFacts,
  projectOrgMembershipFromSecurityFacts,
  canonicalMembershipAccessFromFacts,
  mustDenyLegacyOrganizationUsersFallback,
  isSecurityFactsUserActive,
  type CoreRequestSecurityFacts,
  type CanonicalMembershipFactAccess,
} from './core-request-security-facts.pure.js';

let factsRpcDisabled = false;

export async function loadCoreRequestSecurityFactsRpc(input: {
  authUserId: string;
  organizationId: string | null;
}): Promise<CoreRequestSecurityFacts | null> {
  if (factsRpcDisabled) {
    recordRpcOutcome({
      name: CORE_REQUEST_SECURITY_FACTS_RPC,
      result: 'fallback',
      reason: 'rpc_disabled',
      duration_ms: 0,
      payload_bytes: null,
    });
    return null;
  }
  const started = performance.now();
  const { data, error } = await supabaseAdmin.rpc(CORE_REQUEST_SECURITY_FACTS_RPC, {
    p_auth_user_id: input.authUserId,
    p_organization_id: input.organizationId,
  });
  const duration_ms = performance.now() - started;
  if (error) {
    if (isSupabasePermissionDeniedError(error)) {
      recordRpcOutcome({
        name: CORE_REQUEST_SECURITY_FACTS_RPC,
        result: 'error',
        reason: 'permission_denied',
        duration_ms,
        payload_bytes: null,
      });
      throw new Error(error.message || 'Failed to load request security facts');
    }
    if (isSupabaseMissingRpcError(error, CORE_REQUEST_SECURITY_FACTS_RPC)) {
      factsRpcDisabled = true;
      recordRpcOutcome({
        name: CORE_REQUEST_SECURITY_FACTS_RPC,
        result: 'fallback',
        reason: 'missing_rpc',
        duration_ms,
        payload_bytes: null,
      });
      return null;
    }
    recordRpcOutcome({
      name: CORE_REQUEST_SECURITY_FACTS_RPC,
      result: 'error',
      reason: 'rpc_error',
      duration_ms,
      payload_bytes: null,
    });
    throw new Error(error.message || 'Failed to load request security facts');
  }
  const mapped = mapCoreRequestSecurityFactsJson(data);
  recordRpcOutcome({
    name: CORE_REQUEST_SECURITY_FACTS_RPC,
    result: mapped ? 'success' : 'fallback',
    reason: mapped ? null : 'empty_user',
    duration_ms,
    payload_bytes: data == null ? 0 : jsonByteLength(data),
  });
  return mapped;
}
