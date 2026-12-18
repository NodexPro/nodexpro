import { supabaseAdmin } from '../../db/client.js';
import type { RequestContext } from '../../shared/context.js';
import { assertOrgInContext } from './accounting-base.guards.js';
import type {
  AccountingCategoryRow,
  AccountingEntryLinkRow,
  AccountingEntryRow,
  AccountingPeriodRow,
  AccountingSummaryRow,
} from './accounting-base.types.js';

export const ACCOUNTING_BASE_REFRESHED_AGGREGATE_RPC = 'accounting_base_refreshed_aggregate' as const;
export const ACCOUNTING_BASE_SUMMARY_TOTALS_RPC = 'accounting_base_summary_totals' as const;
export const ACCOUNTING_JOURNAL_ENTRY_LIMIT = 200;

export type AccountingBaseSummaryTotals = {
  totals_by_direction: Array<{ direction: string; amount_total: number; currency: string }>;
  totals_by_period: Array<{ period_id: string; amount_total: number; currency: string }>;
  totals_by_category: Array<{ category_id: string; amount_total: number; currency: string }>;
  entry_count: number;
  last_calculated_at: string | null;
  summary_rows: number;
};

export type AccountingBaseEntryCounts = {
  total: number;
  draft: number;
  finalized: number;
  archived: number;
};

export type AccountingBaseRefreshedAggregate = {
  organization_id: string;
  periods: AccountingPeriodRow[];
  categories: AccountingCategoryRow[];
  entries: AccountingEntryRow[];
  entry_links: AccountingEntryLinkRow[];
  summaries: AccountingSummaryRow[];
  financial_totals: AccountingBaseSummaryTotals | null;
  entry_counts: AccountingBaseEntryCounts;
  period_entry_counts: Array<{ period_id: string; count: number }>;
  category_usage_counts: Array<{ category_id: string; count: number }>;
  entries_limit: number;
  entries_offset: number;
  entries_has_more: boolean;
};

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

function asSummaryTotals(value: unknown): AccountingBaseSummaryTotals | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!('totals_by_direction' in row) && !('entry_count' in row)) return null;
  return {
    totals_by_direction: asArray(row.totals_by_direction),
    totals_by_period: asArray(row.totals_by_period),
    totals_by_category: asArray(row.totals_by_category),
    entry_count: Number(row.entry_count ?? 0),
    last_calculated_at: row.last_calculated_at ? String(row.last_calculated_at) : null,
    summary_rows: Number(row.summary_rows ?? 0),
  };
}

function asEntryCounts(value: unknown, fallbackTotal: number): AccountingBaseEntryCounts {
  const row = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  return {
    total: Number(row.total ?? fallbackTotal),
    draft: Number(row.draft ?? 0),
    finalized: Number(row.finalized ?? 0),
    archived: Number(row.archived ?? 0),
  };
}

/**
 * Internal aggregate refresh for command / workspace flow.
 * One RPC so PostgREST max-rows cannot silently truncate the journal page or links.
 * Journal rows are display-bounded. Financial totals are SQL-complete over the tenant.
 */
export async function getAccountingBaseRefreshedAggregate(
  ctx: RequestContext,
  organizationId: string,
  opts?: { entryLimit?: number; entryOffset?: number; focusEntryId?: string | null },
): Promise<AccountingBaseRefreshedAggregate> {
  assertOrgInContext(ctx, organizationId);

  const entryLimit = Math.max(Number(opts?.entryLimit ?? ACCOUNTING_JOURNAL_ENTRY_LIMIT) || 0, 0);
  const entryOffset = Math.max(Number(opts?.entryOffset ?? 0) || 0, 0);
  const focus = String(opts?.focusEntryId ?? '').trim() || null;
  const { data, error } = await supabaseAdmin.rpc(ACCOUNTING_BASE_REFRESHED_AGGREGATE_RPC, {
    p_organization_id: organizationId,
    p_entry_limit: entryLimit,
    p_focus_entry_id: focus,
    p_entry_offset: entryOffset,
  });
  if (error) throw error;
  const row = (data ?? {}) as Record<string, unknown>;
  const entries = asArray<AccountingEntryRow>(row.entries);
  return {
    organization_id: organizationId,
    periods: asArray<AccountingPeriodRow>(row.periods),
    categories: asArray<AccountingCategoryRow>(row.categories),
    entries,
    entry_links: asArray<AccountingEntryLinkRow>(row.entry_links),
    summaries: asArray<AccountingSummaryRow>(row.summaries),
    financial_totals: asSummaryTotals(row.financial_totals),
    entry_counts: asEntryCounts(row.entry_counts, entries.length),
    period_entry_counts: asArray(row.period_entry_counts).map((item) => ({
      period_id: String((item as { period_id?: string }).period_id ?? ''),
      count: Number((item as { count?: number }).count ?? 0),
    })),
    category_usage_counts: asArray(row.category_usage_counts).map((item) => ({
      category_id: String((item as { category_id?: string }).category_id ?? ''),
      count: Number((item as { count?: number }).count ?? 0),
    })),
    entries_limit: Number(row.entries_limit ?? entryLimit),
    entries_offset: Number(row.entries_offset ?? entryOffset),
    entries_has_more: Boolean(row.entries_has_more),
  };
}

export async function getAccountingBaseSummaryTotals(
  ctx: RequestContext,
  organizationId: string,
): Promise<AccountingBaseSummaryTotals> {
  assertOrgInContext(ctx, organizationId);
  const { data, error } = await supabaseAdmin.rpc(ACCOUNTING_BASE_SUMMARY_TOTALS_RPC, {
    p_organization_id: organizationId,
  });
  if (error) throw error;
  const row = (data ?? {}) as Record<string, unknown>;
  return {
    totals_by_direction: asArray(row.totals_by_direction),
    totals_by_period: asArray(row.totals_by_period),
    totals_by_category: asArray(row.totals_by_category),
    entry_count: Number(row.entry_count ?? 0),
    last_calculated_at: row.last_calculated_at ? String(row.last_calculated_at) : null,
    summary_rows: Number(row.summary_rows ?? 0),
  };
}
