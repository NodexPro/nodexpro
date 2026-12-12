/**
 * Client Operations — user Excel columns × operational periods (I/O + commands helpers).
 * GET remains pure for setup/init writes; callers invoke named commands.
 */
import { supabaseAdmin } from '../../db/client.js';
import { AUDIT_ACTIONS, writeAudit } from '../../shared/audit-events.js';
import type { RequestContext } from '../../shared/context.js';
import { AppError, badRequest, forbidden } from '../../shared/errors.js';
import { isSupabaseMissingRpcError } from '../../shared/supabase-errors.js';
import {
  clampClientOperationsCustomColumnWidth,
  isBlankCustomColumnLabel,
} from './client-operations-registry-presentation.pure.js';
import {
  customColumnStartPeriodKey,
  inheritCustomColumnPeriodValue,
  isCustomColumnVisibleInPeriod,
  isMeaningfulTypedValue,
  latestEarlierPeriodKey,
  mapEligibleColumnsForPeriodSetupDialog,
  resolveCustomColumnSelectedPeriodsOnSave,
  resolveCustomColumnStartPeriodOnSave,
  type PeriodTypedValue,
  type PeriodValueRow,
} from './client-operations-user-columns-periods.pure.js';
import {
  loadUserColumnsPeriodFactsRpc,
  type UserColumnsPeriodFactsRpc,
} from './client-operations-tab-facts.rpc.js';

export type RegistryCustomColumnDefinitionExtended = {
  id: string;
  organization_id: string;
  key: string;
  label: string;
  data_type: 'text' | 'number' | 'date' | 'boolean';
  position: number;
  visible: boolean;
  width_px?: number;
  auto_extend_to_future: boolean;
  auto_extend_from_period_key: string | null;
  legacy_baseline_period_key: string | null;
  legacy_baseline_completed_at: string | null;
};

export const APPLY_CUSTOM_COLUMN_PERIOD_SETTINGS_RPC =
  'apply_client_operations_custom_column_period_settings';

function assertQueryError(error: { message?: string } | null, description: string): void {
  if (error) throw new AppError(500, error.message || description, 'SUPABASE_ERROR');
}

function mapCustomColumnSettingsRpcError(error: { message?: string; code?: string }): never {
  const message = error.message || 'Failed to save custom column period settings';
  if (error.code === '42501' || /not an active member/i.test(message)) {
    throw forbidden('Custom column settings write was rejected by tenant checks');
  }
  if (error.code === '22023' || /invalid|required|not found|bulk size/i.test(message)) {
    throw badRequest(message);
  }
  throw new AppError(500, message, 'SUPABASE_ERROR');
}

/** Sequential PostgREST path used only when migration 259 RPC is not in schema cache. */
async function applyCustomColumnPeriodSettingsSequential(input: {
  organizationId: string;
  actorUserId: string;
  columnId: string;
  toAdd: string[];
  toRemove: string[];
  autoExtendToFuture: boolean;
  autoExtendFromPeriodKey: string | null;
}): Promise<void> {
  await ensureVisibilityRowsForPeriods({
    organizationId: input.organizationId,
    columnId: input.columnId,
    operationalPeriodKeys: input.toAdd,
    actorUserId: input.actorUserId,
  });
  if (input.toRemove.length) {
    const { error } = await supabaseAdmin
      .from('client_operations_registry_custom_column_period_visibility')
      .delete()
      .eq('organization_id', input.organizationId)
      .eq('column_id', input.columnId)
      .in('operational_period_key', input.toRemove);
    assertQueryError(error, 'Failed to update custom column period visibility');
  }
  const { error } = await supabaseAdmin
    .from('client_operations_registry_custom_columns')
    .update({
      auto_extend_to_future: input.autoExtendToFuture,
      auto_extend_from_period_key: input.autoExtendFromPeriodKey,
      updated_at: new Date().toISOString(),
    })
    .eq('organization_id', input.organizationId)
    .eq('id', input.columnId);
  assertQueryError(error, 'Failed to update custom column period settings');
}

async function applyCustomColumnPeriodSettingsAtomic(input: {
  organizationId: string;
  actorUserId: string;
  columnId: string;
  toAdd: string[];
  toRemove: string[];
  autoExtendToFuture: boolean;
  autoExtendFromPeriodKey: string | null;
}): Promise<void> {
  const { error } = await supabaseAdmin.rpc(APPLY_CUSTOM_COLUMN_PERIOD_SETTINGS_RPC, {
    p_organization_id: input.organizationId,
    p_actor_user_id: input.actorUserId,
    p_column_id: input.columnId,
    p_add_period_keys: input.toAdd,
    p_remove_period_keys: input.toRemove,
    p_auto_extend_to_future: input.autoExtendToFuture,
    p_auto_extend_from_period_key: input.autoExtendFromPeriodKey,
  });
  if (!error) return;
  if (!isSupabaseMissingRpcError(error, APPLY_CUSTOM_COLUMN_PERIOD_SETTINGS_RPC)) {
    mapCustomColumnSettingsRpcError(error);
  }
  await applyCustomColumnPeriodSettingsSequential(input);
}

function periodKeyFrom(value: unknown): string {
  const key = typeof value === 'string' ? value.trim() : '';
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(key)) throw badRequest('operational_period_key must be YYYY-MM');
  return key;
}

export async function loadActiveCustomColumnsExtended(
  orgId: string,
): Promise<RegistryCustomColumnDefinitionExtended[]> {
  const { data, error } = await supabaseAdmin
    .from('client_operations_registry_custom_columns')
    .select(
      'id, organization_id, key, label, data_type, position, visible, width_px, auto_extend_to_future, auto_extend_from_period_key, legacy_baseline_period_key, legacy_baseline_completed_at',
    )
    .eq('organization_id', orgId)
    .is('archived_at', null)
    .order('position', { ascending: true })
    .order('created_at', { ascending: true });
  assertQueryError(error, 'Failed to load custom registry columns');
  return ((data ?? []) as RegistryCustomColumnDefinitionExtended[]).map((row) => ({
    ...row,
    width_px: clampClientOperationsCustomColumnWidth(row.width_px),
    auto_extend_to_future: Boolean(row.auto_extend_to_future),
    auto_extend_from_period_key: row.auto_extend_from_period_key ?? null,
    legacy_baseline_period_key: row.legacy_baseline_period_key ?? null,
    legacy_baseline_completed_at: row.legacy_baseline_completed_at ?? null,
  }));
}

export async function loadPeriodVisibilityColumnIds(
  orgId: string,
  operationalPeriodKey: string,
): Promise<Set<string>> {
  const { data, error } = await supabaseAdmin
    .from('client_operations_registry_custom_column_period_visibility')
    .select('column_id')
    .eq('organization_id', orgId)
    .eq('operational_period_key', operationalPeriodKey);
  assertQueryError(error, 'Failed to load custom column period visibility');
  return new Set(((data ?? []) as Array<{ column_id: string }>).map((r) => r.column_id));
}

export async function loadAllVisibilityByColumn(
  orgId: string,
): Promise<Map<string, string[]>> {
  const { data, error } = await supabaseAdmin
    .from('client_operations_registry_custom_column_period_visibility')
    .select('column_id, operational_period_key')
    .eq('organization_id', orgId);
  assertQueryError(error, 'Failed to load custom column visibility map');
  const map = new Map<string, string[]>();
  for (const row of (data ?? []) as Array<{ column_id: string; operational_period_key: string }>) {
    const list = map.get(row.column_id) ?? [];
    list.push(row.operational_period_key);
    map.set(row.column_id, list);
  }
  for (const [id, list] of map) map.set(id, list.sort());
  return map;
}

export async function isUserColumnsPeriodSetupComplete(
  orgId: string,
  operationalPeriodKey: string,
): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from('client_operations_user_columns_period_setup')
    .select('operational_period_key')
    .eq('organization_id', orgId)
    .eq('operational_period_key', operationalPeriodKey)
    .maybeSingle();
  assertQueryError(error, 'Failed to load user columns period setup');
  return Boolean(data);
}

export function projectPeriodCustomColumnValues(input: {
  selectedPeriodKey: string;
  clientIds: string[];
  columns: Array<{
    id: string;
    auto_extend_to_future?: boolean;
    auto_extend_from_period_key?: string | null;
  }>;
  rows: Array<PeriodValueRow & { client_id: string; column_id: string }>;
}): Map<string, PeriodTypedValue> {
  const rowsByClientColumn = new Map<string, PeriodValueRow[]>();
  const columnIds = new Set(input.columns.map((column) => column.id).filter(Boolean));
  const clientIds = new Set(input.clientIds);
  for (const row of input.rows) {
    if (!clientIds.has(row.client_id) || !columnIds.has(row.column_id)) continue;
    const mapKey = `${row.client_id}:${row.column_id}`;
    const list = rowsByClientColumn.get(mapKey) ?? [];
    list.push(row);
    rowsByClientColumn.set(mapKey, list);
  }
  const out = new Map<string, PeriodTypedValue>();
  for (const column of input.columns) {
    for (const clientId of input.clientIds) {
      const inherited = inheritCustomColumnPeriodValue({
        selectedPeriodKey: input.selectedPeriodKey,
        autoExtendToFuture: Boolean(column.auto_extend_to_future),
        autoExtendFromPeriodKey: column.auto_extend_from_period_key ?? null,
        columnVisibleInSelectedPeriod: true,
        rows: rowsByClientColumn.get(`${clientId}:${column.id}`) ?? [],
      });
      if (inherited) out.set(`${clientId}:${column.id}`, inherited);
    }
  }
  return out;
}

export async function loadPeriodCustomColumnValues(
  orgId: string,
  operationalPeriodKey: string,
  clientIds: string[],
  columns: Array<{
    id: string;
    auto_extend_to_future?: boolean;
    auto_extend_from_period_key?: string | null;
  }>,
): Promise<Map<string, PeriodTypedValue>> {
  const columnIds = [...new Set(columns.map((column) => column.id).filter(Boolean))];
  if (!clientIds.length || !columnIds.length) return new Map();
  const { data, error } = await supabaseAdmin
    .from('client_operations_registry_custom_column_period_values')
    .select('client_id, column_id, operational_period_key, value_text, value_number, value_date, value_bool')
    .eq('organization_id', orgId)
    .in('client_id', clientIds)
    .in('column_id', columnIds)
    .lte('operational_period_key', operationalPeriodKey);
  assertQueryError(error, 'Failed to load period custom column values');
  return projectPeriodCustomColumnValues({
    selectedPeriodKey: operationalPeriodKey,
    clientIds,
    columns,
    rows: (data ?? []) as Array<PeriodValueRow & { client_id: string; column_id: string }>,
  });
}

async function loadLegacyValuesForColumn(
  orgId: string,
  columnId: string,
): Promise<Array<{ client_id: string } & PeriodTypedValue>> {
  const { data, error } = await supabaseAdmin
    .from('client_operations_registry_custom_column_values')
    .select('client_id, value_text, value_number, value_date, value_bool')
    .eq('organization_id', orgId)
    .eq('column_id', columnId);
  assertQueryError(error, 'Failed to load legacy custom column values');
  return (data ?? []) as Array<{ client_id: string } & PeriodTypedValue>;
}

export async function columnHasMeaningfulLegacyValues(orgId: string, columnId: string): Promise<boolean> {
  const rows = await loadLegacyValuesForColumn(orgId, columnId);
  return rows.some((row) => isMeaningfulTypedValue(row));
}

/**
 * Which of the given columns hold at least one meaningful user value.
 * `period` scans the period-values table (full history of the columns), `legacy` the pre-period table.
 * Both scans are independent and run in parallel; a scan with no column ids is skipped entirely.
 * Single batched read per table — no per-column round trips.
 */
export async function loadMeaningfulCustomColumnValueSignals(input: {
  organizationId: string;
  periodColumnIds: string[];
  legacyColumnIds: string[];
}): Promise<{ period: Set<string>; legacy: Set<string> }> {
  const scan = async (
    table: 'client_operations_registry_custom_column_period_values' | 'client_operations_registry_custom_column_values',
    columnIds: string[],
    description: string,
  ): Promise<Set<string>> => {
    const meaningful = new Set<string>();
    if (!columnIds.length) return meaningful;
    const { data, error } = await supabaseAdmin
      .from(table)
      .select('column_id, value_text, value_number, value_date, value_bool')
      .eq('organization_id', input.organizationId)
      .in('column_id', columnIds);
    assertQueryError(error, description);
    for (const row of (data ?? []) as Array<{ column_id: string } & PeriodTypedValue>) {
      if (isMeaningfulTypedValue(row)) meaningful.add(row.column_id);
    }
    return meaningful;
  };
  const [period, legacy] = await Promise.all([
    scan(
      'client_operations_registry_custom_column_period_values',
      input.periodColumnIds,
      'Failed to scan period custom values for eligibility',
    ),
    scan(
      'client_operations_registry_custom_column_values',
      input.legacyColumnIds,
      'Failed to scan legacy custom values for eligibility',
    ),
  ]);
  return { period, legacy };
}

export function columnNeedsLegacyBaseline(
  column: RegistryCustomColumnDefinitionExtended,
  hasMeaningfulLegacy: boolean,
): boolean {
  return hasMeaningfulLegacy && !column.legacy_baseline_completed_at;
}

/** Columns rendered for selected period (backend visibility truth). */
export function resolveVisibleCustomColumnsForPeriod(input: {
  columns: RegistryCustomColumnDefinitionExtended[];
  visibilityIds: Set<string>;
  setupComplete: boolean;
  columnsNeedingLegacyBaseline: Set<string>;
  selectedPeriodKey: string;
}): RegistryCustomColumnDefinitionExtended[] {
  return input.columns.filter((column) =>
    isCustomColumnVisibleInPeriod({
      columnVisible: column.visible,
      startPeriodKey: customColumnStartPeriodKey(column),
      operationalPeriodKey: input.selectedPeriodKey,
      hasVisibilityRow: input.visibilityIds.has(column.id),
      needsLegacyBaseline: input.columnsNeedingLegacyBaseline.has(column.id),
      setupComplete: input.setupComplete,
      blankLabel: isBlankCustomColumnLabel(column.label),
    }),
  );
}

export async function buildUserColumnsPeriodAggregateExtras(input: {
  organizationId: string;
  columns: RegistryCustomColumnDefinitionExtended[];
  selectedPeriodKey: string;
  availablePeriods: string[];
  canEdit: boolean;
  preloadedUserColumnFacts?: UserColumnsPeriodFactsRpc | null;
}): Promise<{
  visibleColumns: RegistryCustomColumnDefinitionExtended[];
  visibilityByColumn: Map<string, string[]>;
  user_column_period_setup: {
    needed: boolean;
    operational_period_key: string;
    eligible_columns: Array<{ column_id: string; label: string; key: string; preselected: boolean }>;
  } | null;
  columns_needing_legacy_baseline: Array<{
    column_id: string;
    label: string;
    key: string;
    available_baseline_periods: string[];
  }>;
}> {
  // A column needs the legacy-baseline prompt only while `legacy_baseline_completed_at` is unset, so only
  // those columns need the legacy scan up front (one batched read — never one read per column).
  const unbaselinedColumnIds = input.columns.filter((c) => !c.legacy_baseline_completed_at).map((c) => c.id);
  const rpc =
    input.preloadedUserColumnFacts ??
    (await loadUserColumnsPeriodFactsRpc({
      organizationId: input.organizationId,
      periodKey: input.selectedPeriodKey,
      columnIds: input.columns.map((c) => c.id),
      unbaselinedColumnIds,
    }));
  let visibilityIds: Set<string>;
  let visibilityByColumn: Map<string, string[]>;
  let setupComplete: boolean;
  let unbaselinedLegacy: Set<string>;
  const meaningfulPrior = new Set<string>();
  if (rpc) {
    visibilityIds = rpc.visibilityIds;
    visibilityByColumn = rpc.visibilityByColumn;
    setupComplete = rpc.setupComplete;
    unbaselinedLegacy = rpc.unbaselinedLegacyMeaningful;
    if (!setupComplete && input.columns.length) {
      for (const id of rpc.periodMeaningful) meaningfulPrior.add(id);
      for (const id of rpc.legacyMeaningful) meaningfulPrior.add(id);
    }
  } else {
    const [loadedVisibilityIds, loadedVisibilityByColumn, loadedSetupComplete, unbaselinedSignals] = await Promise.all([
      loadPeriodVisibilityColumnIds(input.organizationId, input.selectedPeriodKey),
      loadAllVisibilityByColumn(input.organizationId),
      isUserColumnsPeriodSetupComplete(input.organizationId, input.selectedPeriodKey),
      loadMeaningfulCustomColumnValueSignals({
        organizationId: input.organizationId,
        periodColumnIds: [],
        legacyColumnIds: unbaselinedColumnIds,
      }),
    ]);
    visibilityIds = loadedVisibilityIds;
    visibilityByColumn = loadedVisibilityByColumn;
    setupComplete = loadedSetupComplete;
    unbaselinedLegacy = unbaselinedSignals.legacy;
    if (!setupComplete && input.columns.length) {
      const baselinedColumnIds = input.columns.filter((c) => c.legacy_baseline_completed_at).map((c) => c.id);
      const prior = await loadMeaningfulCustomColumnValueSignals({
        organizationId: input.organizationId,
        periodColumnIds: input.columns.map((c) => c.id),
        legacyColumnIds: baselinedColumnIds,
      });
      for (const id of prior.period) meaningfulPrior.add(id);
      for (const id of prior.legacy) meaningfulPrior.add(id);
    }
  }

  const legacyFlags = new Map<string, boolean>();
  for (const column of input.columns) {
    legacyFlags.set(column.id, unbaselinedLegacy.has(column.id));
  }

  const needingBaseline = new Set<string>();
  const columns_needing_legacy_baseline: Array<{
    column_id: string;
    label: string;
    key: string;
    available_baseline_periods: string[];
  }> = [];
  for (const column of input.columns) {
    const needs = columnNeedsLegacyBaseline(column, Boolean(legacyFlags.get(column.id)));
    if (needs) {
      needingBaseline.add(column.id);
      columns_needing_legacy_baseline.push({
        column_id: column.id,
        label: String(column.label ?? '').trim() || column.key,
        key: column.key,
        available_baseline_periods: input.availablePeriods,
      });
    }
  }

  const visibleColumns = resolveVisibleCustomColumnsForPeriod({
    columns: input.columns,
    visibilityIds,
    setupComplete,
    columnsNeedingLegacyBaseline: needingBaseline,
    selectedPeriodKey: input.selectedPeriodKey,
  });

  let user_column_period_setup: {
    needed: boolean;
    operational_period_key: string;
    eligible_columns: Array<{ column_id: string; label: string; key: string; preselected: boolean }>;
  } | null = null;

  if (!setupComplete) {
    const eligibleDefs = input.columns.filter((column) => {
      const start = customColumnStartPeriodKey(column);
      if (start && input.selectedPeriodKey < start) return false;
      return (
        meaningfulPrior.has(column.id) &&
        !needingBaseline.has(column.id) &&
        !isBlankCustomColumnLabel(column.label)
      );
    });
    user_column_period_setup = {
      needed: true,
      operational_period_key: input.selectedPeriodKey,
      eligible_columns: mapEligibleColumnsForPeriodSetupDialog({
        eligible: eligibleDefs.map((column) => ({
          id: column.id,
          key: column.key,
          label: column.label,
          auto_extend_to_future: column.auto_extend_to_future,
          auto_extend_from_period_key: column.auto_extend_from_period_key,
        })),
        operational_period_key: input.selectedPeriodKey,
      }),
    };
  }

  return {
    visibleColumns,
    visibilityByColumn,
    user_column_period_setup: input.canEdit ? user_column_period_setup : null,
    columns_needing_legacy_baseline: input.canEdit ? columns_needing_legacy_baseline : [],
  };
}

export async function upsertPeriodCustomColumnValueRow(input: {
  organizationId: string;
  clientId: string;
  columnId: string;
  operationalPeriodKey: string;
  values: PeriodTypedValue;
}): Promise<void> {
  const { error } = await supabaseAdmin.from('client_operations_registry_custom_column_period_values').upsert(
    {
      organization_id: input.organizationId,
      client_id: input.clientId,
      column_id: input.columnId,
      operational_period_key: input.operationalPeriodKey,
      ...input.values,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'organization_id,client_id,column_id,operational_period_key' },
  );
  assertQueryError(error, 'Failed to upsert period custom column value');
}

/** Visibility only — never copies cell VALUES into the period. */
export async function ensureVisibilityRowForPeriod(input: {
  organizationId: string;
  columnId: string;
  operationalPeriodKey: string;
  actorUserId: string | null;
}): Promise<void> {
  await ensureVisibilityRowsForPeriods({
    organizationId: input.organizationId,
    columnId: input.columnId,
    operationalPeriodKeys: [input.operationalPeriodKey],
    actorUserId: input.actorUserId,
  });
}

/** One upsert statement for the whole selected-period set — atomic add, no partial visibility. */
export async function ensureVisibilityRowsForPeriods(input: {
  organizationId: string;
  columnId: string;
  operationalPeriodKeys: string[];
  actorUserId: string | null;
}): Promise<void> {
  const keys = [...new Set(input.operationalPeriodKeys.map((key) => periodKeyFrom(key)).filter(Boolean))];
  if (!keys.length) return;
  const { error } = await supabaseAdmin.from('client_operations_registry_custom_column_period_visibility').upsert(
    keys.map((operationalPeriodKey) => ({
      organization_id: input.organizationId,
      column_id: input.columnId,
      operational_period_key: operationalPeriodKey,
      created_by: input.actorUserId,
    })),
    { onConflict: 'organization_id,column_id,operational_period_key', ignoreDuplicates: true },
  );
  assertQueryError(error, 'Failed to ensure period visibility');
}

export async function applyLegacyBaselineTransition(input: {
  ctx: RequestContext;
  organizationId: string;
  column: RegistryCustomColumnDefinitionExtended;
  baselinePeriodKey: string;
}): Promise<void> {
  if (input.column.legacy_baseline_completed_at) return;
  const baseline = periodKeyFrom(input.baselinePeriodKey);
  const legacyRows = await loadLegacyValuesForColumn(input.organizationId, input.column.id);
  for (const row of legacyRows) {
    if (!isMeaningfulTypedValue(row)) continue;
    await upsertPeriodCustomColumnValueRow({
      organizationId: input.organizationId,
      clientId: row.client_id,
      columnId: input.column.id,
      operationalPeriodKey: baseline,
      values: {
        value_text: row.value_text,
        value_number: row.value_number,
        value_date: row.value_date,
        value_bool: row.value_bool,
      },
    });
  }
  await ensureVisibilityRowForPeriod({
    organizationId: input.organizationId,
    columnId: input.column.id,
    operationalPeriodKey: baseline,
    actorUserId: input.ctx.user.id,
  });
  const { error } = await supabaseAdmin
    .from('client_operations_registry_custom_columns')
    .update({
      legacy_baseline_period_key: baseline,
      legacy_baseline_completed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('organization_id', input.organizationId)
    .eq('id', input.column.id);
  assertQueryError(error, 'Failed to mark legacy baseline completed');
  await writeAudit({
    organizationId: input.organizationId,
    actorUserId: input.ctx.user.id,
    moduleCode: 'client-operations',
    entityType: 'client_operations_registry_custom_column',
    entityId: input.column.id,
    action: AUDIT_ACTIONS.CLIENT_OPERATIONS_CUSTOM_COLUMN_LEGACY_BASELINE,
    payload: { baseline_period_key: baseline, key: input.column.key },
  });
}

export async function setCustomColumnPeriodSettings(input: {
  ctx: RequestContext;
  organizationId: string;
  column: RegistryCustomColumnDefinitionExtended;
  selectedPeriodKey: string;
  selectedPeriods: string[];
  autoExtendToFuture: boolean;
  startPeriodKey?: string | null;
  legacyBaselinePeriodKey?: string | null;
}): Promise<void> {
  const selectedPeriodKey = periodKeyFrom(input.selectedPeriodKey);
  const existingStartWasNull = !String(input.column.auto_extend_from_period_key ?? '').trim();
  const { data: existingVis, error: visLoadError } = await supabaseAdmin
    .from('client_operations_registry_custom_column_period_visibility')
    .select('operational_period_key')
    .eq('organization_id', input.organizationId)
    .eq('column_id', input.column.id);
  assertQueryError(visLoadError, 'Failed to load existing visibility');
  const existingVisibility = (
    (existingVis ?? []) as Array<{ operational_period_key: string }>
  ).map((row) => row.operational_period_key);

  const { data: valuePeriodRows, error: valuePeriodError } = await supabaseAdmin
    .from('client_operations_registry_custom_column_period_values')
    .select('operational_period_key, value_text, value_number, value_date, value_bool')
    .eq('organization_id', input.organizationId)
    .eq('column_id', input.column.id);
  assertQueryError(valuePeriodError, 'Failed to load existing custom column values');
  const earliestMeaningfulValuePeriod =
    ((valuePeriodRows ?? []) as Array<{ operational_period_key: string } & PeriodTypedValue>)
      .filter((row) => isMeaningfulTypedValue(row))
      .map((row) => row.operational_period_key)
      .sort()[0] ?? null;

  const startPeriodKey = periodKeyFrom(
    resolveCustomColumnStartPeriodOnSave({
      requestedStart: input.startPeriodKey ?? null,
      existingStart: input.column.auto_extend_from_period_key,
      selectedPeriodKey,
      existingVisibility,
      earliestMeaningfulValuePeriod,
    }),
  );
  const selected = resolveCustomColumnSelectedPeriodsOnSave({
    requestedSelected: input.selectedPeriods.map((period) => periodKeyFrom(period)),
    existingVisibility,
    startPeriodKey,
    existingStartWasNull,
  });

  const needsLegacy = await columnHasMeaningfulLegacyValues(input.organizationId, input.column.id);
  if (columnNeedsLegacyBaseline(input.column, needsLegacy)) {
    const baseline = input.legacyBaselinePeriodKey;
    if (!baseline) throw badRequest('legacy_baseline_period_key is required for this column');
    await applyLegacyBaselineTransition({
      ctx: input.ctx,
      organizationId: input.organizationId,
      column: input.column,
      baselinePeriodKey: baseline,
    });
  }

  const autoExtend = Boolean(input.autoExtendToFuture);
  const existing = new Set(existingVisibility);
  const toAdd = selected.filter((p) => !existing.has(p));
  const toRemove = [...existing].filter((p) => !selected.includes(p));

  // Visibility/config only — cell VALUES never silently propagate across periods.
  // One DB transaction (upsert + delete + prefs) via 259 RPC; sequential fallback
  // only when that RPC is missing. Period init still uses ensureVisibilityRowForPeriod.
  await applyCustomColumnPeriodSettingsAtomic({
    organizationId: input.organizationId,
    actorUserId: input.ctx.user.id,
    columnId: input.column.id,
    toAdd,
    toRemove,
    autoExtendToFuture: autoExtend,
    autoExtendFromPeriodKey: startPeriodKey,
  });

  await writeAudit({
    organizationId: input.organizationId,
    actorUserId: input.ctx.user.id,
    moduleCode: 'client-operations',
    entityType: 'client_operations_registry_custom_column',
    entityId: input.column.id,
    action: AUDIT_ACTIONS.CLIENT_OPERATIONS_CUSTOM_COLUMN_PERIOD_SETTINGS,
    payload: {
      key: input.column.key,
      selected_periods: selected,
      auto_extend_to_future: autoExtend,
      auto_extend_from_period_key: startPeriodKey,
    },
  });
}

export async function initializeUserColumnsForPeriod(input: {
  ctx: RequestContext;
  organizationId: string;
  operationalPeriodKey: string;
  columnIds: string[];
  allColumns: RegistryCustomColumnDefinitionExtended[];
}): Promise<void> {
  const periodKey = periodKeyFrom(input.operationalPeriodKey);
  const already = await isUserColumnsPeriodSetupComplete(input.organizationId, periodKey);
  if (already) {
    // Idempotent: still ensure blank slots remain visible if requested empty init.
  }

  const selectedIds = new Set(
    input.columnIds.map((id) => {
      const trimmed = String(id ?? '').trim();
      if (!trimmed) throw badRequest('column_ids items must be non-empty');
      return trimmed;
    }),
  );
  for (const id of selectedIds) {
    if (!input.allColumns.some((c) => c.id === id)) throw forbidden('Custom registry column not found');
  }

  // Always keep blank slots discoverable after setup.
  for (const column of input.allColumns) {
    if (isBlankCustomColumnLabel(column.label)) selectedIds.add(column.id);
  }

  // Visibility/config only — cell VALUES never silently propagate on period init.
  // Named columns cannot appear before their start period.
  for (const columnId of selectedIds) {
    const column = input.allColumns.find((c) => c.id === columnId);
    const start = column ? customColumnStartPeriodKey(column) : null;
    if (start && periodKey < start && column && !isBlankCustomColumnLabel(column.label)) continue;
    await ensureVisibilityRowForPeriod({
      organizationId: input.organizationId,
      columnId,
      operationalPeriodKey: periodKey,
      actorUserId: input.ctx.user.id,
    });
  }

  const { error } = await supabaseAdmin.from('client_operations_user_columns_period_setup').upsert(
    {
      organization_id: input.organizationId,
      operational_period_key: periodKey,
      initialized_at: new Date().toISOString(),
      initialized_by: input.ctx.user.id,
    },
    { onConflict: 'organization_id,operational_period_key' },
  );
  assertQueryError(error, 'Failed to mark user columns period setup');

  await writeAudit({
    organizationId: input.organizationId,
    actorUserId: input.ctx.user.id,
    moduleCode: 'client-operations',
    entityType: 'client_operations_user_columns_period_setup',
    entityId: `${input.organizationId}:${periodKey}`,
    action: AUDIT_ACTIONS.CLIENT_OPERATIONS_USER_COLUMNS_PERIOD_INITIALIZED,
    payload: { operational_period_key: periodKey, column_ids: [...selectedIds] },
  });
}

export async function setPeriodCustomColumnValue(input: {
  organizationId: string;
  clientId: string;
  columnId: string;
  operationalPeriodKey: string;
  values: PeriodTypedValue;
  actorUserId: string;
  columnKey: string;
}): Promise<void> {
  const periodKey = periodKeyFrom(input.operationalPeriodKey);
  await upsertPeriodCustomColumnValueRow({
    organizationId: input.organizationId,
    clientId: input.clientId,
    columnId: input.columnId,
    operationalPeriodKey: periodKey,
    values: input.values,
  });
  await writeAudit({
    organizationId: input.organizationId,
    actorUserId: input.actorUserId,
    moduleCode: 'client-operations',
    entityType: 'client_operations_registry_custom_column',
    entityId: input.columnId,
    action: AUDIT_ACTIONS.CLIENT_OPERATIONS_CUSTOM_COLUMN_VALUE_SET,
    payload: {
      client_id: input.clientId,
      key: input.columnKey,
      operational_period_key: periodKey,
    },
  });
}

export { latestEarlierPeriodKey, periodKeyFrom };
