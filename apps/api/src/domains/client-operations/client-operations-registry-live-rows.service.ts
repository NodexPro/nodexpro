/**
 * Tenant-scoped Postgres live registry rows.
 * Shared across API instances. Per-client upsert — not a process snapshot.
 */
import { supabaseAdmin } from '../../db/client.js';
import { isSupabaseMissingRpcError } from '../../shared/supabase-errors.js';
import {
  readClientOperationsClientNeedingSetup,
  type ClientOperationsClientNeedingSetup,
} from './client-operations-reporting-setup-gaps.pure.js';

export const CLIENT_OPERATIONS_REGISTRY_LIVE_LOAD_RPC = 'client_operations_registry_live_load' as const;
export const CLIENT_OPERATIONS_REGISTRY_LIVE_REPLACE_RPC = 'client_operations_registry_live_replace' as const;
export const CLIENT_OPERATIONS_REGISTRY_LIVE_UPSERT_RPC =
  'client_operations_registry_live_upsert_one' as const;

let liveRowsRpcDisabled = false;

export type RegistryLivePayload<TRow extends { client_id: string }> = {
  rows: TRow[];
  clients_needing_setup: ClientOperationsClientNeedingSetup[];
  previous_periods: unknown;
  outstanding_payment_periods: unknown;
  as_of: string | null;
};

export function liveRowsAreWarm<TRow extends { client_id: string }>(
  live: RegistryLivePayload<TRow> | null,
): live is RegistryLivePayload<TRow> {
  return Boolean(live && Array.isArray(live.rows) && live.rows.length > 0);
}

export async function loadClientOperationsRegistryLiveRows<TRow extends { client_id: string }>(input: {
  organizationId: string;
  periodKey: string;
  workspaceKey: string;
}): Promise<RegistryLivePayload<TRow> | null> {
  if (liveRowsRpcDisabled) return null;
  const { data, error } = await supabaseAdmin.rpc(CLIENT_OPERATIONS_REGISTRY_LIVE_LOAD_RPC, {
    p_organization_id: input.organizationId,
    p_operational_period_key: input.periodKey,
    p_workspace_key: input.workspaceKey,
  });
  if (error) {
    if (isSupabaseMissingRpcError(error, CLIENT_OPERATIONS_REGISTRY_LIVE_LOAD_RPC)) {
      liveRowsRpcDisabled = true;
      return null;
    }
    throw new Error(error.message || 'Failed to load registry live rows');
  }
  const row = (data ?? {}) as Record<string, unknown>;
  const rows = Array.isArray(row.rows) ? (row.rows as TRow[]) : [];
  const setup: ClientOperationsClientNeedingSetup[] = [];
  if (Array.isArray(row.setup)) {
    for (const item of row.setup) {
      const parsed = readClientOperationsClientNeedingSetup(item);
      if (parsed) setup.push(parsed);
    }
  }
  return {
    rows,
    clients_needing_setup: setup,
    previous_periods: row.previous_periods ?? {},
    outstanding_payment_periods: row.outstanding_payment_periods ?? [],
    as_of: row.as_of == null ? null : String(row.as_of),
  };
}

export async function replaceClientOperationsRegistryLiveRows<TRow extends { client_id: string }>(input: {
  organizationId: string;
  periodKey: string;
  workspaceKey: string;
  rows: TRow[];
  clientsNeedingSetup?: ClientOperationsClientNeedingSetup[];
  previousPeriods?: unknown;
  outstandingPaymentPeriods?: unknown;
  snapshotAt?: string | null;
}): Promise<void> {
  if (liveRowsRpcDisabled) return;
  const setupById = new Map(
    (input.clientsNeedingSetup ?? []).map((item) => [item.client_id, item] as const),
  );
  const payload = input.rows
    .map((row) => {
      const id = String(row.client_id ?? '').trim();
      if (!id) return null;
      return {
        client_id: id,
        row,
        setup_gap: setupById.get(id) ?? null,
      };
    })
    .filter(Boolean);
  const { error } = await supabaseAdmin.rpc(CLIENT_OPERATIONS_REGISTRY_LIVE_REPLACE_RPC, {
    p_organization_id: input.organizationId,
    p_operational_period_key: input.periodKey,
    p_workspace_key: input.workspaceKey,
    p_rows: payload,
    p_previous_periods: input.previousPeriods ?? {},
    p_outstanding_payment_periods: input.outstandingPaymentPeriods ?? [],
    p_snapshot_at: input.snapshotAt ?? null,
  });
  if (error) {
    if (isSupabaseMissingRpcError(error, CLIENT_OPERATIONS_REGISTRY_LIVE_REPLACE_RPC)) {
      liveRowsRpcDisabled = true;
      return;
    }
    throw new Error(error.message || 'Failed to replace registry live rows');
  }
}

export async function upsertClientOperationsRegistryLiveRow<TRow extends { client_id: string }>(input: {
  organizationId: string;
  periodKey: string;
  workspaceKey: string;
  clientId: string;
  row: TRow | null;
  setupGap?: ClientOperationsClientNeedingSetup | null;
  observedAt?: string | null;
}): Promise<void> {
  if (liveRowsRpcDisabled) return;
  const { error } = await supabaseAdmin.rpc(CLIENT_OPERATIONS_REGISTRY_LIVE_UPSERT_RPC, {
    p_organization_id: input.organizationId,
    p_operational_period_key: input.periodKey,
    p_workspace_key: input.workspaceKey,
    p_client_id: input.clientId,
    p_row: input.row,
    p_setup_gap: input.setupGap ?? null,
    p_observed_at: input.observedAt ?? null,
  });
  if (error) {
    if (isSupabaseMissingRpcError(error, CLIENT_OPERATIONS_REGISTRY_LIVE_UPSERT_RPC)) {
      liveRowsRpcDisabled = true;
      return;
    }
    throw new Error(error.message || 'Failed to upsert registry live row');
  }
}
