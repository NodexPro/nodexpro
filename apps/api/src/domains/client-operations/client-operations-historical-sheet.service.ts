/**
 * Persistence for Client Operations historical Excel sheets.
 * Org-scoped table content only. Never Core clients, snapshots, obligations, or Work Engine.
 */

import { randomUUID } from 'node:crypto';
import { supabaseAdmin } from '../../db/client.js';
import { AUDIT_ACTIONS, writeAudit } from '../../shared/audit-events.js';
import type { RequestContext } from '../../shared/context.js';
import { AppError, badRequest, conflict, forbidden, serviceUnavailable } from '../../shared/errors.js';
import { isSupabaseMissingRpcError, isSupabaseMissingTableError } from '../../shared/supabase-errors.js';
import { isOperationalPeriodKey } from './client-operations-operational-period.pure.js';
import {
  emptyHistoricalSheetAggregate,
  HISTORICAL_SHEET_MAX_ROWS,
  parseExpectedSheetRevision,
  parseHistoricalSheetMutations,
  resolveClientOperationsPeriodSheetKind,
  sanitizeHistoricalSheetCellText,
  type ClientOperationsHistoricalSheetAggregate,
  type ClientOperationsHistoricalSheetMutation,
  type ClientOperationsHistoricalSheetRow,
} from './client-operations-historical-sheet.pure.js';

const ROWS_TABLE = 'client_operations_historical_sheet_rows';
const CELLS_TABLE = 'client_operations_historical_sheet_cells';
const REVISIONS_TABLE = 'client_operations_historical_sheet_revisions';
const CHANGE_LOG_TABLE = 'client_operations_historical_sheet_change_log';

function assertQueryError(error: { message?: string } | null, fallback: string): void {
  if (error) throw new AppError(500, error.message || fallback, 'SUPABASE_ERROR');
}

function missingStore(error: { message?: string } | null): boolean {
  return (
    isSupabaseMissingTableError(error, ROWS_TABLE) ||
    isSupabaseMissingTableError(error, CELLS_TABLE) ||
    isSupabaseMissingTableError(error, REVISIONS_TABLE) ||
    isSupabaseMissingTableError(error, CHANGE_LOG_TABLE)
  );
}

function throwIfStoreMissing(error: { message?: string } | null): void {
  if (missingStore(error)) {
    throw serviceUnavailable(
      'Historical sheet store is not applied',
      'CLIENT_OPERATIONS_HISTORICAL_SHEET_STORE_UNAVAILABLE',
    );
  }
}

/**
 * Periods that already hold real working Client Operations data.
 * Used only to refuse converting those months into historical Excel.
 * Read-only. GET must not write.
 */
export async function listProtectedWorkingPeriodKeys(organizationId: string): Promise<string[]> {
  const { data, error } = await supabaseAdmin.rpc(
    'list_client_operations_protected_working_period_keys',
    { p_organization_id: organizationId },
  );
  if (!error) {
    return [
      ...new Set(
        ((data ?? []) as Array<{ operational_period_key?: string }>)
          .map((row) => String(row.operational_period_key ?? ''))
          .filter(isOperationalPeriodKey),
      ),
    ].sort();
  }
  if (!isSupabaseMissingRpcError(error, 'list_client_operations_protected_working_period_keys')) {
    assertQueryError(error, 'Failed to list protected working periods');
  }
  const [snapshots, facts] = await Promise.all([
    supabaseAdmin
      .from('client_operations_period_applicability_snapshots')
      .select('operational_period_key')
      .eq('organization_id', organizationId),
    supabaseAdmin
      .from('client_operations_period_material_facts')
      .select('operational_period_key')
      .eq('organization_id', organizationId),
  ]);
  if (
    snapshots.error &&
    !isSupabaseMissingTableError(snapshots.error, 'client_operations_period_applicability_snapshots')
  ) {
    assertQueryError(snapshots.error, 'Failed to list snapshot periods');
  }
  if (
    facts.error &&
    !isSupabaseMissingTableError(facts.error, 'client_operations_period_material_facts')
  ) {
    assertQueryError(facts.error, 'Failed to list material-fact periods');
  }
  return [
    ...new Set(
      [
        ...(((snapshots.data ?? []) as Array<{ operational_period_key?: string }>).map((row) =>
          String(row.operational_period_key ?? ''),
        )),
        ...(((facts.data ?? []) as Array<{ operational_period_key?: string }>).map((row) =>
          String(row.operational_period_key ?? ''),
        )),
      ].filter(isOperationalPeriodKey),
    ),
  ].sort();
}

export async function loadClientOperationsHistoricalSheet(input: {
  organizationId: string;
  operationalPeriodKey: string;
  canEdit: boolean;
}): Promise<ClientOperationsHistoricalSheetAggregate> {
  if (!isOperationalPeriodKey(input.operationalPeriodKey)) {
    throw badRequest('operational_period_key is invalid', 'PERIOD_KEY_INVALID');
  }
  const empty = emptyHistoricalSheetAggregate({
    operationalPeriodKey: input.operationalPeriodKey,
    canEdit: input.canEdit,
  });
  const [rowsResult, cellsResult, revisionResult] = await Promise.all([
    supabaseAdmin
      .from(ROWS_TABLE)
      .select('id, sort_index')
      .eq('organization_id', input.organizationId)
      .eq('operational_period_key', input.operationalPeriodKey)
      .order('sort_index', { ascending: true }),
    supabaseAdmin
      .from(CELLS_TABLE)
      .select('row_id, column_key, value_text')
      .eq('organization_id', input.organizationId)
      .eq('operational_period_key', input.operationalPeriodKey),
    supabaseAdmin
      .from(REVISIONS_TABLE)
      .select('sheet_revision')
      .eq('organization_id', input.organizationId)
      .eq('operational_period_key', input.operationalPeriodKey)
      .maybeSingle(),
  ]);
  if (missingStore(rowsResult.error) || missingStore(cellsResult.error) || missingStore(revisionResult.error)) {
    return empty;
  }
  assertQueryError(rowsResult.error, 'Failed to load historical sheet rows');
  assertQueryError(cellsResult.error, 'Failed to load historical sheet cells');
  assertQueryError(revisionResult.error, 'Failed to load historical sheet revision');

  const cellsByRow = new Map<string, Record<string, string>>();
  for (const cell of (cellsResult.data ?? []) as Array<{
    row_id: string;
    column_key: string;
    value_text: string | null;
  }>) {
    const rowId = String(cell.row_id);
    const current = cellsByRow.get(rowId) ?? {};
    current[String(cell.column_key)] = sanitizeHistoricalSheetCellText(cell.value_text);
    cellsByRow.set(rowId, current);
  }
  const rows: ClientOperationsHistoricalSheetRow[] = (
    (rowsResult.data ?? []) as Array<{ id: string; sort_index: number }>
  ).map((row) => ({
    row_id: String(row.id),
    sort_index: Number(row.sort_index) || 0,
    cells: cellsByRow.get(String(row.id)) ?? {},
  }));
  const revisionRow = revisionResult.data as { sheet_revision?: number } | null;
  return {
    ...empty,
    sheet_revision: Number(revisionRow?.sheet_revision ?? 0) || 0,
    rows,
  };
}

async function loadSheetRevision(
  organizationId: string,
  operationalPeriodKey: string,
): Promise<number> {
  const { data, error } = await supabaseAdmin
    .from(REVISIONS_TABLE)
    .select('sheet_revision')
    .eq('organization_id', organizationId)
    .eq('operational_period_key', operationalPeriodKey)
    .maybeSingle();
  throwIfStoreMissing(error);
  assertQueryError(error, 'Failed to load historical sheet revision');
  return Number((data as { sheet_revision?: number } | null)?.sheet_revision ?? 0) || 0;
}

async function persistSheetRevision(input: {
  organizationId: string;
  operationalPeriodKey: string;
  nextRevision: number;
  actorUserId: string | null;
}): Promise<void> {
  const { error } = await supabaseAdmin.from(REVISIONS_TABLE).upsert(
    {
      organization_id: input.organizationId,
      operational_period_key: input.operationalPeriodKey,
      sheet_revision: input.nextRevision,
      updated_at: new Date().toISOString(),
      updated_by: input.actorUserId,
    },
    { onConflict: 'organization_id,operational_period_key' },
  );
  throwIfStoreMissing(error);
  assertQueryError(error, 'Failed to persist historical sheet revision');
}

function inverseMutations(
  mutations: ClientOperationsHistoricalSheetMutation[],
  current: ClientOperationsHistoricalSheetAggregate,
): ClientOperationsHistoricalSheetMutation[] {
  const byId = new Map(current.rows.map((row) => [row.row_id, row]));
  const inverse: ClientOperationsHistoricalSheetMutation[] = [];
  for (const mutation of [...mutations].reverse()) {
    if (mutation.op === 'insert_row') {
      inverse.push({ op: 'delete_row', row_id: mutation.row_id });
      continue;
    }
    if (mutation.op === 'delete_row') {
      const existing = byId.get(mutation.row_id);
      if (!existing) continue;
      inverse.push({
        op: 'insert_row',
        row_id: existing.row_id,
        sort_index: existing.sort_index,
        cells: { ...existing.cells },
      });
      continue;
    }
    const existing = byId.get(mutation.row_id);
    const previous: Record<string, string> = {};
    for (const key of Object.keys(mutation.cells)) {
      previous[key] = existing?.cells[key] ?? '';
    }
    inverse.push({ op: 'upsert_cells', row_id: mutation.row_id, cells: previous });
  }
  return inverse;
}

async function applyMutations(input: {
  organizationId: string;
  operationalPeriodKey: string;
  actorUserId: string | null;
  mutations: ClientOperationsHistoricalSheetMutation[];
  current: ClientOperationsHistoricalSheetAggregate;
}): Promise<void> {
  const nowIso = new Date().toISOString();
  const existingIds = new Set(input.current.rows.map((row) => row.row_id));
  let nextCount = input.current.rows.length;

  for (const mutation of input.mutations) {
    if (mutation.op === 'insert_row') {
      if (existingIds.has(mutation.row_id)) {
        throw conflict('Historical row already exists', 'HISTORICAL_SHEET_ROW_EXISTS');
      }
      nextCount += 1;
      if (nextCount > HISTORICAL_SHEET_MAX_ROWS) {
        throw badRequest('Historical sheet row limit reached', 'HISTORICAL_SHEET_ROW_LIMIT');
      }
      const { error } = await supabaseAdmin.from(ROWS_TABLE).insert({
        id: mutation.row_id,
        organization_id: input.organizationId,
        operational_period_key: input.operationalPeriodKey,
        sort_index: mutation.sort_index,
        created_at: nowIso,
        updated_at: nowIso,
        updated_by: input.actorUserId,
      });
      throwIfStoreMissing(error);
      if (error?.code === '23505') {
        throw conflict('Historical row already exists', 'HISTORICAL_SHEET_ROW_EXISTS');
      }
      assertQueryError(error, 'Failed to insert historical sheet row');
      existingIds.add(mutation.row_id);
      if (Object.keys(mutation.cells).length) {
        const { error: cellError } = await supabaseAdmin.from(CELLS_TABLE).upsert(
          Object.entries(mutation.cells).map(([column_key, value_text]) => ({
            organization_id: input.organizationId,
            operational_period_key: input.operationalPeriodKey,
            row_id: mutation.row_id,
            column_key,
            value_text,
            updated_at: nowIso,
            updated_by: input.actorUserId,
          })),
          { onConflict: 'organization_id,row_id,column_key' },
        );
        throwIfStoreMissing(cellError);
        assertQueryError(cellError, 'Failed to insert historical sheet cells');
      }
      continue;
    }
    if (mutation.op === 'delete_row') {
      if (!existingIds.has(mutation.row_id)) continue;
      const { error } = await supabaseAdmin
        .from(ROWS_TABLE)
        .delete()
        .eq('organization_id', input.organizationId)
        .eq('operational_period_key', input.operationalPeriodKey)
        .eq('id', mutation.row_id);
      throwIfStoreMissing(error);
      assertQueryError(error, 'Failed to delete historical sheet row');
      existingIds.delete(mutation.row_id);
      nextCount = Math.max(0, nextCount - 1);
      continue;
    }
    if (!existingIds.has(mutation.row_id)) {
      throw badRequest('Historical sheet row not found', 'HISTORICAL_SHEET_ROW_NOT_FOUND');
    }
    if (!Object.keys(mutation.cells).length) continue;
    const { error } = await supabaseAdmin.from(CELLS_TABLE).upsert(
      Object.entries(mutation.cells).map(([column_key, value_text]) => ({
        organization_id: input.organizationId,
        operational_period_key: input.operationalPeriodKey,
        row_id: mutation.row_id,
        column_key,
        value_text,
        updated_at: nowIso,
        updated_by: input.actorUserId,
      })),
      { onConflict: 'organization_id,row_id,column_key' },
    );
    throwIfStoreMissing(error);
    assertQueryError(error, 'Failed to save historical sheet cells');
  }
}

export async function saveClientOperationsHistoricalSheet(input: {
  ctx: RequestContext;
  organizationId: string;
  operationalPeriodKey: string;
  expectedSheetRevision: unknown;
  mutations: unknown;
  workStartPeriodKey: string | null;
  protectedWorkingPeriodKeys: readonly string[];
}): Promise<ClientOperationsHistoricalSheetAggregate> {
  if (!input.ctx.membership?.permissions?.includes('client_operations.edit')) {
    throw forbidden('client_operations.edit permission required');
  }
  if (!isOperationalPeriodKey(input.operationalPeriodKey)) {
    throw badRequest('operational_period_key is invalid', 'PERIOD_KEY_INVALID');
  }
  if (
    resolveClientOperationsPeriodSheetKind({
      periodKey: input.operationalPeriodKey,
      workStartPeriodKey: input.workStartPeriodKey,
      protectedWorkingPeriodKeys: input.protectedWorkingPeriodKeys,
    }) !== 'historical'
  ) {
    throw badRequest(
      'Period is not a historical Excel workspace',
      'HISTORICAL_SHEET_PERIOD_NOT_HISTORICAL',
    );
  }
  let expected: number;
  let mutations: ClientOperationsHistoricalSheetMutation[];
  try {
    expected = parseExpectedSheetRevision(input.expectedSheetRevision);
    mutations = parseHistoricalSheetMutations(input.mutations);
  } catch (error) {
    const code = error instanceof Error ? error.message : 'HISTORICAL_SHEET_MUTATION_INVALID';
    throw badRequest('Historical sheet mutation is invalid', code);
  }
  const current = await loadClientOperationsHistoricalSheet({
    organizationId: input.organizationId,
    operationalPeriodKey: input.operationalPeriodKey,
    canEdit: true,
  });
  if (current.sheet_revision !== expected) {
    throw conflict('Historical sheet was updated by another editor', 'HISTORICAL_SHEET_REVISION_CONFLICT', {
      historical_sheet: current,
    });
  }
  if (!mutations.length) return current;

  const inverse = inverseMutations(mutations, current);
  await applyMutations({
    organizationId: input.organizationId,
    operationalPeriodKey: input.operationalPeriodKey,
    actorUserId: input.ctx.user.id,
    mutations,
    current,
  });
  const nextRevision = current.sheet_revision + 1;
  await persistSheetRevision({
    organizationId: input.organizationId,
    operationalPeriodKey: input.operationalPeriodKey,
    nextRevision,
    actorUserId: input.ctx.user.id,
  });
  const { error: logError } = await supabaseAdmin.from(CHANGE_LOG_TABLE).insert({
    id: randomUUID(),
    organization_id: input.organizationId,
    operational_period_key: input.operationalPeriodKey,
    sheet_revision: nextRevision,
    actor_user_id: input.ctx.user.id,
    mutation: mutations,
    inverse_mutation: inverse,
  });
  throwIfStoreMissing(logError);
  assertQueryError(logError, 'Failed to write historical sheet change log');
  await writeAudit({
    organizationId: input.organizationId,
    actorUserId: input.ctx.user.id,
    moduleCode: 'client-operations',
    entityType: 'client_operations_historical_sheet',
    entityId: `${input.organizationId}:${input.operationalPeriodKey}`,
    action: AUDIT_ACTIONS.CLIENT_OPERATIONS_HISTORICAL_SHEET_SAVED,
    payload: {
      operational_period_key: input.operationalPeriodKey,
      sheet_revision: nextRevision,
      mutation_count: mutations.length,
    },
  });
  return loadClientOperationsHistoricalSheet({
    organizationId: input.organizationId,
    operationalPeriodKey: input.operationalPeriodKey,
    canEdit: true,
  });
}

export async function undoClientOperationsHistoricalSheet(input: {
  ctx: RequestContext;
  organizationId: string;
  operationalPeriodKey: string;
  expectedSheetRevision: unknown;
  workStartPeriodKey: string | null;
  protectedWorkingPeriodKeys: readonly string[];
}): Promise<ClientOperationsHistoricalSheetAggregate> {
  if (!input.ctx.membership?.permissions?.includes('client_operations.edit')) {
    throw forbidden('client_operations.edit permission required');
  }
  if (!isOperationalPeriodKey(input.operationalPeriodKey)) {
    throw badRequest('operational_period_key is invalid', 'PERIOD_KEY_INVALID');
  }
  if (
    resolveClientOperationsPeriodSheetKind({
      periodKey: input.operationalPeriodKey,
      workStartPeriodKey: input.workStartPeriodKey,
      protectedWorkingPeriodKeys: input.protectedWorkingPeriodKeys,
    }) !== 'historical'
  ) {
    throw badRequest(
      'Period is not a historical Excel workspace',
      'HISTORICAL_SHEET_PERIOD_NOT_HISTORICAL',
    );
  }
  let expected: number;
  try {
    expected = parseExpectedSheetRevision(input.expectedSheetRevision);
  } catch {
    throw badRequest('Historical sheet revision is invalid', 'HISTORICAL_SHEET_REVISION_INVALID');
  }
  const currentRevision = await loadSheetRevision(input.organizationId, input.operationalPeriodKey);
  if (currentRevision !== expected) {
    const current = await loadClientOperationsHistoricalSheet({
      organizationId: input.organizationId,
      operationalPeriodKey: input.operationalPeriodKey,
      canEdit: true,
    });
    throw conflict('Historical sheet was updated by another editor', 'HISTORICAL_SHEET_REVISION_CONFLICT', {
      historical_sheet: current,
    });
  }
  const { data, error } = await supabaseAdmin
    .from(CHANGE_LOG_TABLE)
    .select('id, inverse_mutation, actor_user_id')
    .eq('organization_id', input.organizationId)
    .eq('operational_period_key', input.operationalPeriodKey)
    .eq('sheet_revision', currentRevision)
    .maybeSingle();
  throwIfStoreMissing(error);
  assertQueryError(error, 'Failed to load historical sheet undo');
  if (!data) {
    return loadClientOperationsHistoricalSheet({
      organizationId: input.organizationId,
      operationalPeriodKey: input.operationalPeriodKey,
      canEdit: true,
    });
  }
  let inverse: ClientOperationsHistoricalSheetMutation[];
  try {
    inverse = parseHistoricalSheetMutations((data as { inverse_mutation?: unknown }).inverse_mutation);
  } catch {
    throw badRequest('Historical sheet undo payload is invalid', 'HISTORICAL_SHEET_UNDO_INVALID');
  }
  return saveClientOperationsHistoricalSheet({
    ctx: input.ctx,
    organizationId: input.organizationId,
    operationalPeriodKey: input.operationalPeriodKey,
    expectedSheetRevision: currentRevision,
    mutations: inverse,
    workStartPeriodKey: input.workStartPeriodKey,
    protectedWorkingPeriodKeys: input.protectedWorkingPeriodKeys,
  });
}
