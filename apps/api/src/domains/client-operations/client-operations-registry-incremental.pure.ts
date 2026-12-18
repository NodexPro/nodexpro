/**
 * Row helpers for registry command refresh.
 *
 * Process-local snapshots are not live truth (concurrent staff, ACL changes,
 * parallel commands, multiple API instances). Command refresh rebuilds the
 * mutated client from the database and splices into tenant-scoped Postgres
 * live rows (per-client upsert). `ensureMutatedClientsInRegistryRows`
 * only pins the saved client when search/KPI filters would hide it.
 */

export type RegistryMaterializationSlice<
  TRow extends { client_id: string },
  TSetup extends { client_id: string } = { client_id: string },
> = {
  built_rows: TRow[];
  stage_timings?: Record<string, number>;
  materialized_at_ms?: number;
  clients_needing_setup?: TSetup[];
};

export function spliceClientRowIntoRegistryMaterialization<
  TRow extends { client_id: string },
  TSetup extends { client_id: string },
  TCached extends RegistryMaterializationSlice<TRow, TSetup>,
>(cached: TCached, rebuilt: RegistryMaterializationSlice<TRow, TSetup>, clientId: string): TCached {
  const id = String(clientId ?? '').trim();
  if (!id) return cached;
  const rebuiltRow = rebuilt.built_rows.find((row) => row.client_id === id);
  const existingIndex = cached.built_rows.findIndex((row) => row.client_id === id);
  const nextRows = cached.built_rows.slice();
  if (existingIndex >= 0) nextRows.splice(existingIndex, 1);
  if (rebuiltRow) {
    nextRows.splice(existingIndex >= 0 ? existingIndex : nextRows.length, 0, rebuiltRow);
  }
  const cachedGaps = Array.isArray(cached.clients_needing_setup) ? cached.clients_needing_setup : [];
  const nextGaps = cachedGaps.filter((client) => client.client_id !== id);
  const rebuiltGap = (rebuilt.clients_needing_setup ?? []).find((client) => client.client_id === id);
  if (rebuiltGap) nextGaps.push(rebuiltGap);
  return {
    ...cached,
    built_rows: nextRows,
    clients_needing_setup: nextGaps,
    materialized_at_ms: rebuilt.materialized_at_ms ?? Date.now(),
    stage_timings: {
      ...(cached.stage_timings ?? {}),
      ...(rebuilt.stage_timings ?? {}),
      incremental_client_refresh: 1,
    },
  };
}

/**
 * Command responses stay a full aggregate. Search/KPI may hide the mutated client;
 * keep that rematerialized row in `rows` so the UI can confirm the write from backend chrome.
 */
export function ensureMutatedClientsInRegistryRows<T extends { client_id: string }>(
  filtered: readonly T[],
  builtRows: readonly T[],
  mutatedClientIds: readonly string[],
): T[] {
  const next = filtered.slice();
  for (const rawId of mutatedClientIds) {
    const id = String(rawId ?? '').trim();
    if (!id || next.some((row) => row.client_id === id)) continue;
    const rebuilt = builtRows.find((row) => row.client_id === id);
    if (rebuilt) next.unshift(rebuilt);
  }
  return next;
}

const exclusiveTails = new Map<string, Promise<unknown>>();

/** Serialize incremental write-through per cache key so concurrent staff splices cannot clobber each other. */
export function runExclusiveByKey<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = exclusiveTails.get(key) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  exclusiveTails.set(
    key,
    next.then(
      () => undefined,
      () => undefined,
    ),
  );
  return next;
}

export const SINGLE_CLIENT_REGISTRY_REFRESH_COMMANDS = new Set([
  'set_material_brought',
  'set_income_tax_advance_material_brought',
  'set_payroll_material_brought',
  'set_annual_report_operational_target_date',
  'open_capital_declaration_instance',
  'set_capital_declaration_operational_target_date',
  'complete_capital_declaration_instance',
  'file_client_operations_annual_report',
  'file_client_operations_capital_declaration',
  'set_ni_deductions_reported_102',
  'set_ni_deductions_reported_100',
  'complete_ni_deductions_126_cycle',
  'set_income_tax_deductions_reported',
  'set_client_operations_custom_column_value',
  'set_client_operations_notes_cell',
  'set_income_tax_deductions_file_inactive',
  'set_national_insurance_deductions_file_inactive',
  'set_client_operations_cell_manual_status',
  'mark_client_operations_obligation_reported',
  'mark_client_operations_obligation_not_reported',
  'confirm_client_operations_obligation_filed_with_payment',
  'confirm_client_operations_obligation_tax_payment',
  'attach_client_operations_filing_evidence',
  'save_client_operations_self_employed_ni',
  'ensure_client_operations_period_vat_obligation',
]);
