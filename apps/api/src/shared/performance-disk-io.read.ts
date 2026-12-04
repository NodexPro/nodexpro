/**
 * Independent Disk IO facts loader. Not called from office user requests.
 */

import { supabaseAdmin } from '../db/client.js';
import { isSupabaseMissingRpcError, isSupabasePermissionDeniedError } from './supabase-errors.js';

export const PLATFORM_OBSERVABILITY_DISK_IO_FACTS_RPC = 'platform_observability_disk_io_facts';

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export async function loadDiskIoFacts(): Promise<Record<string, unknown> | null> {
  const { data, error } = await supabaseAdmin.rpc(PLATFORM_OBSERVABILITY_DISK_IO_FACTS_RPC);
  if (error) {
    if (isSupabasePermissionDeniedError(error)) return null;
    if (isSupabaseMissingRpcError(error, PLATFORM_OBSERVABILITY_DISK_IO_FACTS_RPC)) return null;
    return null;
  }
  return asObject(data);
}
