/**
 * Period aggregate paint guards. Business data is never cached on the frontend.
 */

export type ClientOperationsRegistryCacheQuery = {
  q?: string | null;
  sort_by?: string | null;
  sort_dir?: string | null;
  operational_period_key?: string | null;
  filter_operational_reporting?: string | null;
  filter_material?: string | null;
  filter_payroll?: string | null;
  filter_reporting_type?: string | null;
  filter_business_type?: string | null;
  filter_handler?: string | null;
  filter_reporting_kpi?: string | null;
  annual_kpi_tax_year?: number | string | null;
  workspace_scope?: string | null;
  workspace_subject_user_id?: string | null;
};

function fingerprintPart(value: unknown): string {
  return String(value ?? '').trim();
}

/** Identity of the painted registry view: period + filters + workspace. Never a data cache key. */
export function clientOperationsRegistryViewFingerprint(
  query?: ClientOperationsRegistryCacheQuery | null,
): string {
  return [
    fingerprintPart(query?.operational_period_key),
    fingerprintPart(query?.q),
    fingerprintPart(query?.sort_by),
    fingerprintPart(query?.sort_dir),
    fingerprintPart(query?.filter_operational_reporting),
    fingerprintPart(query?.filter_material),
    fingerprintPart(query?.filter_payroll),
    fingerprintPart(query?.filter_reporting_type),
    fingerprintPart(query?.filter_business_type),
    fingerprintPart(query?.filter_handler),
    fingerprintPart(query?.filter_reporting_kpi),
    fingerprintPart(query?.annual_kpi_tax_year),
    fingerprintPart(query?.workspace_scope),
    fingerprintPart(query?.workspace_subject_user_id),
  ].join('\0');
}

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
 * Same-period stale command/GET must not overwrite a newer view (filters,
 * workspace, or a superseded load generation).
 */
export function shouldApplyRegistryViewAggregate(input: {
  responsePeriodKey: string | null | undefined;
  viewedPeriodKey: string | null | undefined;
  allowUnresolvedBootstrap?: boolean;
  capturedLoadSeq?: number | null;
  currentLoadSeq?: number | null;
  capturedViewFingerprint?: string | null;
  viewedViewFingerprint?: string | null;
}): boolean {
  if (
    !shouldApplyPeriodAggregateResponse({
      responsePeriodKey: input.responsePeriodKey,
      viewedPeriodKey: input.viewedPeriodKey,
      allowUnresolvedBootstrap: input.allowUnresolvedBootstrap,
    })
  ) {
    return false;
  }
  if (
    input.capturedLoadSeq != null &&
    input.currentLoadSeq != null &&
    input.capturedLoadSeq !== input.currentLoadSeq
  ) {
    return false;
  }
  const capturedFp = String(input.capturedViewFingerprint ?? '').trim();
  const viewedFp = String(input.viewedViewFingerprint ?? '').trim();
  if (capturedFp && viewedFp && capturedFp !== viewedFp) return false;
  return true;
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
