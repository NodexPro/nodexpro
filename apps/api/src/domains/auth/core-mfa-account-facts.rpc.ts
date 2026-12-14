/**
 * Request-scoped MFA prompt audit + trusted devices. Live every request.
 * PGRST202 falls back to existing table reads. Permission-denied never falls back.
 */
import { supabaseAdmin } from '../../db/client.js';
import { jsonByteLength } from '../../shared/observability.js';
import { recordRpcOutcome } from '../../shared/performance-observability.js';
import type { RequestContext } from '../../shared/context.js';
import {
  isSupabaseMissingRpcError,
  isSupabasePermissionDeniedError,
} from '../../shared/supabase-errors.js';
import { mapTrustedDeviceListRows } from './mfa-trusted-device.pure.js';

export const CORE_MFA_ACCOUNT_FACTS_RPC = 'core_mfa_account_facts';

export type CoreMfaAccountFacts = {
  prompt_rows: Array<{ payload_json: unknown; created_at: string }>;
  trusted_devices: Array<{ id: string; expires_at: string; revoked_at: string | null }>;
};

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function str(value: unknown): string {
  return String(value ?? '').trim();
}

export function mapCoreMfaAccountFactsJson(data: unknown): CoreMfaAccountFacts | null {
  const root = asObject(data);
  if (!root) return null;
  return {
    prompt_rows: asArray(root.prompt_rows)
      .map((item) => asObject(item))
      .filter((row): row is Record<string, unknown> => Boolean(row))
      .map((row) => ({
        payload_json: row.payload_json,
        created_at: row.created_at == null ? '' : String(row.created_at),
      })),
    trusted_devices: asArray(root.trusted_devices)
      .map((item) => asObject(item))
      .filter((row): row is Record<string, unknown> => Boolean(row && str(row.id)))
      .map((row) => ({
        id: str(row.id),
        expires_at: row.expires_at == null ? '' : String(row.expires_at),
        revoked_at: row.revoked_at == null ? null : String(row.revoked_at),
      })),
  };
}

export function trustedDeviceViewsFromMfaFacts(
  facts: CoreMfaAccountFacts,
): Array<{ id: string; expires_at: string; revoked: boolean }> {
  return mapTrustedDeviceListRows(facts.trusted_devices);
}

let factsRpcDisabled = false;

export async function loadCoreMfaAccountFactsRpc(ctx: RequestContext): Promise<CoreMfaAccountFacts | null> {
  const userId = ctx.user.id;
  if (factsRpcDisabled) {
    recordRpcOutcome({
      name: CORE_MFA_ACCOUNT_FACTS_RPC,
      result: 'fallback',
      reason: 'rpc_disabled',
      duration_ms: 0,
      payload_bytes: null,
    });
    return null;
  }
  const started = performance.now();
  const { data, error } = await supabaseAdmin.rpc(CORE_MFA_ACCOUNT_FACTS_RPC, {
    p_user_id: userId,
  });
  const duration_ms = performance.now() - started;
  if (error) {
    if (isSupabasePermissionDeniedError(error)) {
      recordRpcOutcome({
        name: CORE_MFA_ACCOUNT_FACTS_RPC,
        result: 'error',
        reason: 'permission_denied',
        duration_ms,
        payload_bytes: null,
      });
      throw new Error(error.message || 'Failed to load MFA account facts');
    }
    if (isSupabaseMissingRpcError(error, CORE_MFA_ACCOUNT_FACTS_RPC)) {
      factsRpcDisabled = true;
      recordRpcOutcome({
        name: CORE_MFA_ACCOUNT_FACTS_RPC,
        result: 'fallback',
        reason: 'missing_rpc',
        duration_ms,
        payload_bytes: null,
      });
      return null;
    }
    recordRpcOutcome({
      name: CORE_MFA_ACCOUNT_FACTS_RPC,
      result: 'error',
      reason: 'rpc_error',
      duration_ms,
      payload_bytes: null,
    });
    throw new Error(error.message || 'Failed to load MFA account facts');
  }
  const mapped = mapCoreMfaAccountFactsJson(data);
  recordRpcOutcome({
    name: CORE_MFA_ACCOUNT_FACTS_RPC,
    result: mapped ? 'success' : 'fallback',
    reason: mapped ? null : 'empty_payload',
    duration_ms,
    payload_bytes: data == null ? 0 : jsonByteLength(data),
  });
  return mapped;
}
