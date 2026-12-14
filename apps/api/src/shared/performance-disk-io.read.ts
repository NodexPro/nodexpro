/**
 * Independent Disk IO facts loader. Not called from office user requests.
 */

import { supabaseAdmin } from '../db/client.js';
import { isSupabaseMissingRpcError, isSupabasePermissionDeniedError } from './supabase-errors.js';

export const PLATFORM_OBSERVABILITY_DISK_IO_FACTS_RPC = 'platform_observability_disk_io_facts';
export const PLATFORM_OBSERVABILITY_RUNTIME_FACTS_RPC = 'platform_observability_runtime_facts';

export type DiskIoLoadResult =
  | { ok: true; facts: Record<string, unknown> }
  | { ok: false; reason: string };

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export async function loadDiskIoFacts(): Promise<DiskIoLoadResult> {
  const { data, error } = await supabaseAdmin.rpc(PLATFORM_OBSERVABILITY_DISK_IO_FACTS_RPC);
  if (error) {
    if (isSupabasePermissionDeniedError(error)) {
      return { ok: false, reason: 'Permission denied for platform_observability_disk_io_facts.' };
    }
    if (isSupabaseMissingRpcError(error, PLATFORM_OBSERVABILITY_DISK_IO_FACTS_RPC)) {
      return {
        ok: false,
        reason: 'platform_observability_disk_io_facts RPC is unavailable (migration 241/242 pending).',
      };
    }
    const code = typeof error.code === 'string' ? error.code : '';
    const message = typeof error.message === 'string' ? error.message : 'Disk IO facts RPC failed.';
    return { ok: false, reason: code ? `${code}: ${message}` : message };
  }
  const facts = asObject(data);
  if (!facts) {
    return { ok: false, reason: 'Disk IO facts RPC returned no object payload.' };
  }
  return { ok: true, facts };
}

export async function loadRuntimeFacts(): Promise<DiskIoLoadResult> {
  const { data, error } = await supabaseAdmin.rpc(PLATFORM_OBSERVABILITY_RUNTIME_FACTS_RPC);
  if (error) {
    if (isSupabasePermissionDeniedError(error)) {
      return { ok: false, reason: 'Permission denied for platform_observability_runtime_facts.' };
    }
    if (isSupabaseMissingRpcError(error, PLATFORM_OBSERVABILITY_RUNTIME_FACTS_RPC)) {
      return {
        ok: false,
        reason: 'platform_observability_runtime_facts RPC is unavailable (migration 266 pending).',
      };
    }
    const code = typeof error.code === 'string' ? error.code : '';
    const message = typeof error.message === 'string' ? error.message : 'Runtime facts RPC failed.';
    return { ok: false, reason: code ? `${code}: ${message}` : message };
  }
  const facts = asObject(data);
  if (!facts) {
    return { ok: false, reason: 'Runtime facts RPC returned no object payload.' };
  }
  return { ok: true, facts };
}
