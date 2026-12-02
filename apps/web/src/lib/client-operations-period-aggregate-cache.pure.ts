/**
 * Period aggregate paint guards. Business data is never cached on the frontend.
 */

export type ClientOperationsRegistryCacheQuery = {
  q?: string | null;
  filter_operational_reporting?: string | null;
  filter_material?: string | null;
  filter_payroll?: string | null;
  filter_reporting_type?: string | null;
  filter_business_type?: string | null;
  filter_handler?: string | null;
  filter_reporting_kpi?: string | null;
  sort_by?: string | null;
  workspace_scope?: string | null;
  workspace_subject_user_id?: string | null;
};

export function hasActiveClientOperationsBusinessFilters(
  query?: ClientOperationsRegistryCacheQuery | null,
): boolean {
  return Boolean(
    String(query?.filter_operational_reporting ?? '').trim() ||
      String(query?.filter_material ?? '').trim() ||
      String(query?.filter_payroll ?? '').trim() ||
      String(query?.filter_reporting_type ?? '').trim() ||
      String(query?.filter_business_type ?? '').trim() ||
      String(query?.filter_handler ?? '').trim() ||
      String(query?.filter_reporting_kpi ?? '').trim(),
  );
}

/** Explicit period identity from a registry/command aggregate (no row inference). */
export function resolveRegistryAggregatePeriodKey(
  data:
    | {
        period?: { selected_period_key?: string | null } | null;
        query?: { operational_period_key?: string | null } | null;
      }
    | null
    | undefined,
): string | null {
  const fromPeriod = String(data?.period?.selected_period_key ?? '').trim();
  if (fromPeriod) return fromPeriod;
  const fromQuery = String(data?.query?.operational_period_key ?? '').trim();
  return fromQuery || null;
}

/**
 * Paint guard for registry aggregates.
 *
 * Default (explicit view): response paints only when it has an explicit period
 * that equals the currently viewed/selected period. Missing either ⇒ reject.
 *
 * Initial unresolved bootstrap (`allowUnresolvedBootstrap: true`):
 * when viewed is still null/empty (fresh entry with operational_period_key=null),
 * a response with explicit selected period may establish that period as the view.
 * Do NOT enable this for commands, prefetch, or quiet stale paths.
 */
export function shouldApplyPeriodAggregateResponse(input: {
  responsePeriodKey: string | null | undefined;
  viewedPeriodKey: string | null | undefined;
  /** Only the initial registry GET with unresolved viewed period may set this. */
  allowUnresolvedBootstrap?: boolean;
}): boolean {
  const response = String(input.responsePeriodKey ?? '').trim();
  if (!response) return false;
  const viewed = String(input.viewedPeriodKey ?? '').trim();
  if (!viewed) {
    return input.allowUnresolvedBootstrap === true;
  }
  return response === viewed;
}

/**
 * Period-bound rows render only when the aggregate currently painted matches
 * the selected tab. Otherwise show a period-safe transition state.
 */
export function canRenderPeriodBoundRows(input: {
  selectedPeriodKey: string | null | undefined;
  renderedAggregatePeriodKey: string | null | undefined;
}): boolean {
  const selected = String(input.selectedPeriodKey ?? '').trim();
  const rendered = String(input.renderedAggregatePeriodKey ?? '').trim();
  if (!selected || !rendered) return false;
  return selected === rendered;
}
