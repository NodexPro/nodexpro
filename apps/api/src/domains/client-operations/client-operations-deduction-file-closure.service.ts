/**
 * Named-command persistence for תיק ניכויים close / reopen.
 * Writes only selected-period intervals. Reads overlay onto the registry aggregate.
 */

import { supabaseAdmin } from '../../db/client.js';
import { AUDIT_ACTIONS, writeAudit } from '../../shared/audit-events.js';
import type { RequestContext } from '../../shared/context.js';
import { AppError, badRequest, forbidden } from '../../shared/errors.js';
import { isSupabaseMissingRpcError, isSupabaseMissingTableError } from '../../shared/supabase-errors.js';
import { assertCanAccessClientFromContext } from './organization-client-access.js';
import {
  deductionFileKindForCommand,
  isDeductionFileKind,
  nextDeductionFileClosureIntervals,
  type DeductionFileClosureInterval,
  type DeductionFileKind,
} from './client-operations-deduction-file-closure.pure.js';
import { officeInactivityIntervalsEqual } from './client-operations-office-status.pure.js';
import { isOperationalPeriodKey } from './client-operations-operational-period.pure.js';
import { recomputeClientObligationsAndTasks } from './client-obligations-tasks-core.service.js';

const TABLE = 'client_operations_deduction_file_closure_periods';
const APPLY_RPC = 'apply_client_operations_deduction_file_closure';
const SCHEMA_REQUIRED = 'CLIENT_OPERATIONS_DEDUCTION_FILE_CLOSURE_SCHEMA_REQUIRED';

export type DeductionFileClosureByClient = Map<
  string,
  Record<DeductionFileKind, DeductionFileClosureInterval[]>
>;

function emptyKinds(): Record<DeductionFileKind, DeductionFileClosureInterval[]> {
  return {
    income_tax_deductions: [],
    national_insurance_deductions: [],
  };
}

function assertOrg(ctx: RequestContext): string {
  if (!ctx.organizationId) throw forbidden('Active organization required');
  return ctx.organizationId;
}

function assertEdit(ctx: RequestContext): void {
  if (!ctx.membership?.permissions?.includes('client_operations.edit')) {
    throw forbidden('client_operations.edit permission required');
  }
}

export async function loadDeductionFileClosureIntervals(input: {
  organizationId: string;
  clientIds: string[];
}): Promise<DeductionFileClosureByClient> {
  const byId: DeductionFileClosureByClient = new Map();
  if (input.clientIds.length === 0) return byId;
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select('client_id, file_kind, from_period_key, to_period_key')
    .eq('organization_id', input.organizationId)
    .in('client_id', input.clientIds);
  if (error) {
    if (!isSupabaseMissingTableError(error, TABLE)) {
      console.error('[client-operations] deduction file closure load failed', error.message);
    }
    return byId;
  }
  for (const row of data ?? []) {
    const clientId = String((row as { client_id?: string }).client_id ?? '');
    const kind = String((row as { file_kind?: string }).file_kind ?? '');
    const from = String((row as { from_period_key?: string }).from_period_key ?? '');
    if (!clientId || !isDeductionFileKind(kind) || !from) continue;
    const current = byId.get(clientId) ?? emptyKinds();
    current[kind].push({
      from_period_key: from,
      to_period_key: (row as { to_period_key?: string | null }).to_period_key ?? null,
    });
    byId.set(clientId, current);
  }
  return byId;
}

export function deductionFileClosureForClient(
  byClient: DeductionFileClosureByClient | undefined,
  clientId: string,
  kind: DeductionFileKind,
): DeductionFileClosureInterval[] {
  return byClient?.get(clientId)?.[kind] ?? [];
}

function mapApplyRpcError(error: { message?: string; code?: string }): never {
  const message = error.message || 'Failed to update deduction file closure';
  if (error.code === '42501' || /not an active member/i.test(message)) {
    throw forbidden('Deduction file closure write was rejected by tenant checks');
  }
  if (
    error.code === '22023' ||
    error.code === '23505' ||
    error.code === '23P01' ||
    /invalid|required|not found|only one open|overlap/i.test(message)
  ) {
    throw badRequest(message);
  }
  throw new AppError(500, message, 'DEDUCTION_FILE_CLOSURE_UPDATE_FAILED');
}

async function applyDeductionFileClosureAtomic(params: {
  organizationId: string;
  actorUserId: string;
  clientId: string;
  fileKind: DeductionFileKind;
  intervals: DeductionFileClosureInterval[];
}): Promise<void> {
  const { error } = await supabaseAdmin.rpc(APPLY_RPC, {
    p_organization_id: params.organizationId,
    p_actor_user_id: params.actorUserId,
    p_client_id: params.clientId,
    p_file_kind: params.fileKind,
    p_intervals: params.intervals,
  });
  if (!error) return;
  if (isSupabaseMissingTableError(error, TABLE) || isSupabaseMissingRpcError(error, APPLY_RPC)) {
    throw new AppError(409, 'Deduction file closure schema is required', SCHEMA_REQUIRED);
  }
  mapApplyRpcError(error);
}

export async function setClientOperationsDeductionFileInactive(
  ctx: RequestContext,
  input: {
    clientId: string;
    fileKind: DeductionFileKind;
    inactive: boolean;
    operationalPeriodKey: string;
  },
): Promise<{ wrote: boolean }> {
  assertEdit(ctx);
  const orgId = assertOrg(ctx);
  await assertCanAccessClientFromContext(ctx, input.clientId);
  const periodKey = String(input.operationalPeriodKey ?? '').trim();
  if (!isOperationalPeriodKey(periodKey)) {
    throw badRequest('operational_period_key must be YYYY-MM', 'OPERATIONAL_PERIOD_KEY_REQUIRED');
  }
  const existingByClient = await loadDeductionFileClosureIntervals({
    organizationId: orgId,
    clientIds: [input.clientId],
  });
  const existing = deductionFileClosureForClient(existingByClient, input.clientId, input.fileKind);
  const next = nextDeductionFileClosureIntervals({
    inactive: input.inactive,
    existing,
    selectedPeriodKey: periodKey,
  });
  if (officeInactivityIntervalsEqual(existing, next)) {
    return { wrote: false };
  }
  await applyDeductionFileClosureAtomic({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    clientId: input.clientId,
    fileKind: input.fileKind,
    intervals: next,
  });
  await recomputeClientObligationsAndTasks(ctx, input.clientId, new Date(), periodKey);
  await writeAudit({
    organizationId: orgId,
    actorUserId: ctx.user.id,
    moduleCode: 'client-operations',
    entityType: 'client_operations_deduction_file_closure',
    entityId: input.clientId,
    action: AUDIT_ACTIONS.CLIENT_OPERATIONS_DEDUCTION_FILE_INACTIVE_SET,
    payload: {
      client_id: input.clientId,
      file_kind: input.fileKind,
      inactive: input.inactive,
      operational_period_key: periodKey,
      intervals: next,
    },
  });
  return { wrote: true };
}

export async function setClientOperationsDeductionFileInactiveFromCommand(
  ctx: RequestContext,
  command: string,
  body: Record<string, unknown>,
): Promise<{ wrote: boolean; clientId: string; operationalPeriodKey: string }> {
  const fileKind = deductionFileKindForCommand(command);
  if (!fileKind) throw badRequest(`Unknown deduction file command: ${command}`);
  const clientId = String(body.client_id ?? '').trim();
  if (!clientId) throw badRequest('client_id required');
  const periodKey = String(
    body.operational_period_key ??
      (body.query as { operational_period_key?: unknown } | undefined)?.operational_period_key ??
      '',
  ).trim();
  const inactiveRaw = body.inactive ?? body.closed ?? body.value;
  if (typeof inactiveRaw !== 'boolean') {
    throw badRequest('inactive must be boolean');
  }
  const result = await setClientOperationsDeductionFileInactive(ctx, {
    clientId,
    fileKind,
    inactive: inactiveRaw,
    operationalPeriodKey: periodKey,
  });
  return { wrote: result.wrote, clientId, operationalPeriodKey: periodKey };
}
