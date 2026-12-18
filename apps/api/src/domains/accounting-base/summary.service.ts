import { supabaseAdmin } from '../../db/client.js';
import type { RequestContext } from '../../shared/context.js';
import { assertOrgInContext } from './accounting-base.guards.js';
import type { AccountingSummaryRow } from './accounting-base.types.js';

type UpsertSummaryInput = {
  period_id: string;
  summary_scope: string;
  summary_key: string;
  amount_total: number;
  currency: string;
  calculated_at?: string;
};

/**
 * Internal-only service for future command handlers.
 * Summary is derived data and must not become source of truth.
 */
export async function forCommandUpsertDerivedSummary(
  ctx: RequestContext,
  organizationId: string,
  input: UpsertSummaryInput
): Promise<AccountingSummaryRow> {
  assertOrgInContext(ctx, organizationId);

  const payload = {
    organization_id: organizationId,
    period_id: input.period_id,
    summary_scope: input.summary_scope,
    summary_key: input.summary_key,
    amount_total: input.amount_total,
    currency: input.currency,
    calculated_at: input.calculated_at ?? new Date().toISOString(),
  };

  const { data, error } = await supabaseAdmin
    .from('accounting_summaries')
    .upsert(payload, { onConflict: 'organization_id,period_id,summary_scope,summary_key,currency' })
    .select('*')
    .single();
  if (error) throw error;
  return data as AccountingSummaryRow;
}

export async function forCommandListSummariesByPeriod(
  ctx: RequestContext,
  organizationId: string,
  periodId: string
): Promise<AccountingSummaryRow[]> {
  assertOrgInContext(ctx, organizationId);

  const { data, error } = await supabaseAdmin
    .from('accounting_summaries')
    .select('*')
    .eq('organization_id', organizationId)
    .eq('period_id', periodId)
    .order('summary_scope', { ascending: true })
    .order('summary_key', { ascending: true });
  if (error) throw error;
  return (data ?? []) as AccountingSummaryRow[];
}

export async function forCommandClearSummariesByPeriod(
  ctx: RequestContext,
  organizationId: string,
  periodId: string
): Promise<{ deleted: number }> {
  assertOrgInContext(ctx, organizationId);

  const { data, error } = await supabaseAdmin
    .from('accounting_summaries')
    .delete()
    .eq('organization_id', organizationId)
    .eq('period_id', periodId)
    .select('id');
  if (error) throw error;
  return { deleted: (data ?? []).length };
}

export type RecomputeSummaryResult = {
  periods: number;
  rows_written: number;
  totals_by_period: number;
  totals_by_type: number;
  totals_by_category: number;
};

/**
 * Recomputes derived summary rows from accounting_entries.
 * Source of truth remains accounting_entries; summaries are projections only.
 * Delete + insert commit in one SECURITY DEFINER RPC.
 */
export async function forSystemRecomputeDerivedSummaries(
  ctx: RequestContext,
  organizationId: string,
  input?: { period_id?: string }
): Promise<RecomputeSummaryResult> {
  assertOrgInContext(ctx, organizationId);

  const targetPeriodId = input?.period_id?.trim() || null;
  const { data, error } = await supabaseAdmin.rpc('accounting_base_recompute_summaries', {
    p_organization_id: organizationId,
    p_period_id: targetPeriodId,
  });
  if (error) throw error;
  const row = (data ?? {}) as { periods?: number; rows_written?: number };
  const periods = Number(row.periods ?? 0);
  const rowsWritten = Number(row.rows_written ?? 0);
  return {
    periods,
    rows_written: rowsWritten,
    totals_by_period: periods,
    totals_by_type: rowsWritten,
    totals_by_category: rowsWritten,
  };
}
