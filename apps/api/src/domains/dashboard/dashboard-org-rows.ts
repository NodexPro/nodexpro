import { supabaseAdmin } from '../../db/client.js';
import { DASHBOARD_ORG_ROW_PAGE, planOrgRowFollowUpPages } from './dashboard-org-rows.pure.js';

async function fetchOrgRowPage<T>(
  table: string,
  columns: string,
  orgCol: string,
  orgId: string,
  from: number,
): Promise<T[]> {
  const { data, error } = await supabaseAdmin
    .from(table)
    .select(columns)
    .eq(orgCol, orgId)
    .range(from, from + DASHBOARD_ORG_ROW_PAGE - 1);
  if (error) throw new Error(error.message);
  return (data ?? []) as T[];
}

/**
 * Load every org-scoped row. First page asks PostgREST for an exact count so remaining
 * pages can run in parallel. Falls back to sequential drain when count is unavailable.
 */
export async function fetchAllOrgRows<T>(
  table: string,
  columns: string,
  orgCol: string,
  orgId: string,
): Promise<T[]> {
  const { data, error, count } = await supabaseAdmin
    .from(table)
    .select(columns, { count: 'exact' })
    .eq(orgCol, orgId)
    .range(0, DASHBOARD_ORG_ROW_PAGE - 1);
  if (error) throw new Error(error.message);
  const first = (data ?? []) as T[];
  const plan = planOrgRowFollowUpPages({
    pageSize: DASHBOARD_ORG_ROW_PAGE,
    firstPageLength: first.length,
    totalCount: typeof count === 'number' ? count : null,
  });
  if (plan.offsets.length === 0) return first;
  if (plan.drainSequentially) {
    const out = [...first];
    let from = DASHBOARD_ORG_ROW_PAGE;
    for (;;) {
      const rows = await fetchOrgRowPage<T>(table, columns, orgCol, orgId, from);
      out.push(...rows);
      if (rows.length < DASHBOARD_ORG_ROW_PAGE) break;
      from += DASHBOARD_ORG_ROW_PAGE;
    }
    return out;
  }
  const rest = await Promise.all(
    plan.offsets.map((from) => fetchOrgRowPage<T>(table, columns, orgCol, orgId, from)),
  );
  return first.concat(...rest);
}
